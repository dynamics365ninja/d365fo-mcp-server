/**
 * Defects that need the statements of a method, not only its tokens: which paths return,
 * what can never run, and which names a block declares. Messages read from xppc
 * 7.0.8358.21; the shapes are measured against every file shipped with 10.0.50.
 *
 *   RET001  a method with a return type that can reach its end without a return
 *   STM005  return in a finally block
 *   STM006  a statement right after return or throw (warning); a declaration as the only
 *           statement of an if or a loop
 *   VAR003  a local declared again in the same block or in one inside it; a const that is
 *           assigned; an assignment to this
 *   MTH005  super() in a method of a class that extends nothing; a second local function
 *           with the same name; prmIsDefault() with something that is no optional parameter
 */
import { type XppClass, type XppMembers, type XppMethod, methodsWithOwner } from '../../utils/xppMembers.js';
import { type XppStatement, childStatements, everyStatement, statementsOf } from '../../utils/xppStatements.js';
import { fieldNames, type Report } from './memberShapeRules.js';

/** Can control run past the end of these statements? Generous: any doubt counts as "no". */
function runsPast(list: XppStatement[]): boolean {
  return list.every(completes);
}

/** A break that leaves this statement, not one of a loop or switch inside it. */
function breaksOut(s: XppStatement): boolean {
  if (s.kind === 'jump') return s.word === 'break';
  if (s.kind === 'loop' || s.kind === 'switch' || s.kind === 'function') return false;
  return s.kind === 'block' ? listBreaksOut(s.body) : childStatements(s).some(breaksOut);
}

/** The break in "return x; break;" is never reached, so it opens no way out. */
function listBreaksOut(list: XppStatement[]): boolean {
  for (const s of list) {
    if (breaksOut(s)) return true;
    if (!completes(s)) return false;
  }
  return false;
}

function completes(s: XppStatement): boolean {
  switch (s.kind) {
    case 'jump': return false;
    case 'block': return runsPast(s.body);
    case 'if': return !s.otherwise || completes(s.then) || completes(s.otherwise);
    case 'switch': {
      if (!s.sections.some(section => section.isDefault)) return true;
      const last = s.sections[s.sections.length - 1];
      return runsPast(last.body) || s.sections.some(section => listBreaksOut(section.body));
    }
    case 'try': return !(s.last && !completes(s.last)) && [s.body, ...s.catches].some(completes);
    case 'wrapped': return completes(s.body);
    default: return true;
  }
}

/** Every list of statements in the body, the lists of local functions included. */
function* lists(list: XppStatement[]): Generator<XppStatement[]> {
  yield list;
  for (const s of list) {
    if (s.kind === 'switch') for (const section of s.sections) yield* lists(section.body);
    else if (s.kind === 'block' || s.kind === 'function') yield* lists(s.body);
    else for (const child of childStatements(s)) yield* lists(child.kind === 'block' ? child.body : [child]);
  }
}

function checkUnreachable(statements: XppStatement[], at: number, report: Report): void {
  for (const list of lists(statements)) {
    const i = list.findIndex(s => s.kind === 'jump' && (s.word === 'return' || s.word === 'throw'));
    const next = i < 0 ? undefined : list[i + 1];
    // "return x; break;" in a case is a habit, and a local function runs from anywhere.
    if (!next || next.kind === 'jump' || next.kind === 'function' || (next.kind === 'other' && !next.text.trim())) continue;
    report('STM006', at + next.offset, 'This statement never runs: the return or throw in front of it always leaves. Remove one of them.', 'warning');
    return;
  }
}

function checkSingleDeclaration(statements: XppStatement[], at: number, report: Report): void {
  for (const s of everyStatement(statements)) {
    const bodies = s.kind === 'if' ? [s.then, s.otherwise] : s.kind === 'loop' ? [s.body] : [];
    const found = bodies.find(b => b?.kind === 'declaration');
    if (found) {
      report('STM006', at + found.offset, 'A declaration cannot be the only statement of an if or a loop: put { } around it, or declare the variable before.');
      return;
    }
  }
}

function checkFinally(statements: XppStatement[], at: number, report: Report): void {
  for (const s of everyStatement(statements)) {
    if (s.kind !== 'try' || !s.last) continue;
    const jump = [...everyStatement([s.last])].find(inner => inner.kind === 'jump' && inner.word === 'return');
    if (jump) report('STM005', at + jump.offset, '"Control cannot leave a finally block": remove the return, and return after the try statement.');
  }
}

interface Scope { names: Map<string, boolean>; parent?: Scope }

const declaredIn = (scope: Scope | undefined, name: string): boolean =>
  scope !== undefined && (scope.names.has(name) || declaredIn(scope.parent, name));

/** Declarations by block, as the compiler reads them: a name is free again after its block. */
function checkScopes(statements: XppStatement[], method: XppMethod, at: number, report: Report): void {
  const consts = new Set<string>();
  let reported = false;
  const declare = (scope: Scope, name: string, offset: number, isConst: boolean): void => {
    const key = name.toLowerCase();
    if (!reported && declaredIn(scope, key)) {
      reported = true;
      report('VAR003', at + offset, `${name} is declared already in this method, and X++ has no shadowing ("would give a different ` +
        `meaning to '${name}'"): rename one of them, or use the first.`);
    }
    scope.names.set(key, isConst);
    if (isConst) consts.add(key);
  };
  const walk = (list: XppStatement[], scope: Scope): void => {
    for (const s of list) {
      if (s.kind === 'declaration') {
        for (const n of s.names) declare(scope, n.name, n.offset, s.isConst);
      } else if (s.kind === 'function') {
        // A local function has its own scope and sees nothing that a rule could rely on.
        continue;
      } else if (s.kind === 'switch') {
        const inner: Scope = { names: new Map(), parent: scope };
        for (const section of s.sections) walk(section.body, inner);
      } else {
        const inner: Scope = { names: new Map(), parent: scope };
        for (const child of childStatements(s)) {
          // The head of a for belongs to its body; the branches of an if have a scope each.
          if (s.kind === 'loop' || s.kind === 'wrapped' || s.kind === 'block') walk([child], inner);
          else walk([child], { names: new Map(), parent: scope });
        }
      }
    }
  };
  walk(statements, { names: new Map((method.params ?? []).map(p => [p.name.toLowerCase(), false])) });

  for (const s of everyStatement(statements)) {
    if (s.kind !== 'other') continue;
    const target = /^\s*([A-Za-z_]\w*)\s*(?:[-+*/]?=(?!=)|\+\+|--)/.exec(s.text)?.[1];
    if (!target) continue;
    if (target.toLowerCase() === 'this') {
      report('VAR003', at + s.offset, 'this cannot be assigned: it is always the object the method runs on. Use a variable of your own.');
    } else if (consts.has(target.toLowerCase())) {
      report('VAR003', at + s.offset, `${target} is const, so it keeps the value it is declared with: remove const, or use another variable.`);
    }
  }
}

function checkLocalFunctions(statements: XppStatement[], at: number, report: Report): void {
  const seen = new Set<string>();
  for (const s of statements) {
    if (s.kind !== 'function') continue;
    if (seen.has(s.name.toLowerCase())) report('MTH005', at + s.offset, `The method already has a local function ${s.name}(): rename the second one.`);
    seen.add(s.name.toLowerCase());
  }
}

/** What every class, and every table (which may be written without its `extends common`), inherits. */
const KERNEL_METHODS = /^(?:new|typenew|finalize|toString|equal|insert|update|delete|write|init\w*|validate\w*|modified\w*|default\w*|aosValidate\w*|postLoad|caption|clear|load|merge|reread|renamePrimaryKey|helpField|toolTip\w*|canSubmitToWorkflow|concurrencyModel|getFieldValue|setFieldValue|\w*FieldId)$/i;

function checkSuper(method: XppMethod, owner: XppClass | undefined, report: Report): void {
  // The kernel gives a class its base methods too, so only names of our own decide.
  if (!owner || owner.kind !== 'class' || /\bextends\b/i.test(owner.tail) || /[[#]/.test(owner.attributes)) return;
  if (KERNEL_METHODS.test(method.name)) return;
  const m = /(?<![\w.:])super\s*\(/i.exec(method.body);
  if (m) {
    report('MTH005', method.bodyOffset + 1 + m.index, `${owner.name} extends nothing, so ${method.name}() has no super() to call: ` +
      'remove the call, or add the extends clause.');
  }
}

/** An instance field that a static method assigns or reads through a dot. */
function checkFieldFromStatic(statements: XppStatement[], method: XppMethod, owner: XppClass | undefined, at: number, report: Report): void {
  if (!owner || !method.modifiers.includes('static')) return;
  const fields = new Set(owner.fields.filter(f => !/\b(?:static|const)\b/i.test(f.text)).flatMap(f => fieldNames(f.text)).map(n => n.toLowerCase()));
  if (!fields.size) return;
  for (const p of method.params ?? []) fields.delete(p.name.toLowerCase());
  const all = [...everyStatement(statements)];
  // Local functions bring parameters of their own.
  if (all.some(s => s.kind === 'function')) return;
  for (const s of all) if (s.kind === 'declaration') for (const n of s.names) fields.delete(n.name.toLowerCase());
  for (const s of all) {
    const name = s.kind === 'other' ? /^\s*([A-Za-z_]\w*)\s*(?:=(?!=)|\.|\+\+|--)/.exec(s.text)?.[1] : undefined;
    if (!name || !fields.has(name.toLowerCase())) continue;
    report('MTH003', at + s.offset, `${name} belongs to an object, and ${method.name}() is static: pass the object or the value as a parameter, or make the field static.`);
    return;
  }
}

function checkPrmIsDefault(statements: XppStatement[] | null, method: XppMethod, report: Report): void {
  // A local function has parameters of its own.
  if (!method.params || !statements || [...everyStatement(statements)].some(s => s.kind === 'function')) return;
  const optional = new Set(method.params.filter(p => p.optional).map(p => p.name.toLowerCase()));
  for (const m of method.body.matchAll(/(?<![\w.:])prmIsDefault\s*\(\s*([A-Za-z_]\w*)\s*\)/gi)) {
    if (optional.has(m[1].toLowerCase())) continue;
    report('MTH005', method.bodyOffset + 1 + m.index, `prmIsDefault() asks about an optional parameter of ${method.name}(), and ${m[1]} is not one.`);
    return;
  }
}

export function checkFlow(members: XppMembers, report: Report): void {
  for (const { method, owner } of methodsWithOwner(members)) {
    checkSuper(method, owner, report);
    if (owner?.kind === 'interface' || !method.body.trim()) continue;
    const statements = statementsOf(method);
    checkPrmIsDefault(statements, method, report);
    if (!statements) continue;
    const at = method.bodyOffset + 1;
    checkUnreachable(statements, at, report);
    checkSingleDeclaration(statements, at, report);
    checkFinally(statements, at, report);
    checkScopes(statements, method, at, report);
    checkLocalFunctions(statements, at, report);
    checkFieldFromStatic(statements, method, owner, at, report);
    const returns = method.returnType && !/^void$/i.test(method.returnType) && !/^(?:new|typenew)$/i.test(method.name)
      && !method.modifiers.includes('abstract') && !method.modifiers.includes('delegate');
    // Without any return RET001 has said so already.
    if (returns && /\b(?:return|throw)\b/i.test(method.body) && runsPast(statements)) {
      report('RET001', method.offset, `${method.name}() can reach its end without a return ("Not all paths return a value"): ` +
        'add one after the last statement. An if without else and a switch without default can both be passed by.');
    }
  }
}

