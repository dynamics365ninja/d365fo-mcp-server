/**
 * Class and method headers that do not compile. Each message was read from xppc
 * 7.0.8358.21 with a probe (scripts/oracles/probes/compiler-messages-2026-12.ts), and no
 * file shipped with 10.0.50 has any of these shapes.
 *
 *   MOD002  modifiers that exclude each other; what an interface member cannot be
 *   MTH001  a required parameter after an optional one, the same name twice, a void parameter;
 *           a field declared twice
 *   MTH002  a constructor that is static or returns a value; a typeNew that is not static
 *   MTH003  `this` in a static method; an instance member of a static class; an abstract method
 *           with a body or in a class that is not abstract
 *   MTH005  a method name of more than 81 characters
 *   MTH004  a display or edit method with parameters the form cannot fill
 *   RET001  a return that does not match the return type, or none at all
 *   ATTR004 [DataMember] on a method that is no parm method; [Replaceable] on a private or final one
 */
import { lineNumber } from '../../utils/lineNumber.js';
import { type XppClass, type XppMembers, type XppMethod, methodsWithOwner, splitTopLevel, withoutLocalFunctions } from '../../utils/xppMembers.js';
import type { ValidationViolation } from './validateXpp.js';

export type Report = (rule: string, offset: number, fix: string, severity?: ValidationViolation['severity']) => void;

/** Collects findings of one source; the excerpt is the line the finding is on. */
export function reporter(code: string, out: ValidationViolation[]): Report {
  return (rule, offset, fix, severity = 'error') => {
    const line = lineNumber(code, offset);
    out.push({ rule, severity, line, excerpt: (code.split('\n')[line - 1] ?? '').trim().slice(0, 160), fix });
  };
}

const PRIMITIVE = /^(?:str(?:\s+\d+)?|int|int64|real|date|utcdatetime|guid|container|anytype)$/i;

function conflictingModifiers(modifiers: string[]): [string, string] | null {
  const has = (m: string): boolean => modifiers.includes(m);
  const access = modifiers.filter((m, i) => /^(?:public|protected|private|internal)$/.test(m) && modifiers.indexOf(m) === i);
  if (access.length > 2) return [access[0], access[1]];
  if (access.length === 2 && !(has('protected') && has('internal'))) return [access[0], access[1]];
  for (const other of ['final', 'private', 'static']) {
    if (has('abstract') && has(other)) return ['abstract', other];
  }
  return null;
}

/** An extension method is static and gets the record first, also when it is a display or edit method. */
function isExtensionMethod(method: XppMethod, owner?: XppClass): boolean {
  return method.modifiers.includes('static') && (!owner || /_Extension$/i.test(owner.name));
}

function checkModifiers({ method, owner }: { method: XppMethod; owner?: XppClass }, report: Report): void {
  const shown = method.modifiers.find(m => m === 'display' || m === 'edit');
  const conflict = conflictingModifiers(method.modifiers)
    ?? (shown && method.modifiers.includes('static') && !isExtensionMethod(method, owner) ? [shown, 'static'] : null);
  if (conflict) {
    report('MOD002', method.offset, `"${conflict[0]}" and "${conflict[1]}" exclude each other on ${method.name}(): keep one. ` +
      (conflict.includes('display') || conflict.includes('edit')
        ? 'A display or edit method runs on a buffer or a form, so it is an instance method.'
        : 'The only pair of access modifiers X++ has is "protected internal".'));
    return;
  }
  const twice = method.modifiers.find((m, i) => method.modifiers.indexOf(m) !== i);
  if (twice) report('MOD002', method.offset, `"${twice}" stands twice on ${method.name}(): remove one.`, 'warning');
  if (method.name.length > MAX_METHOD_NAME) {
    report('MTH005', method.offset, `The name of a method has at most ${MAX_METHOD_NAME} characters, and this one has ${method.name.length}.`);
  }
  if (owner?.kind !== 'interface') return;
  if (method.name.toLowerCase() === 'new') {
    report('MOD002', method.offset, 'An interface has no constructor ("Constructors are not allowed in interfaces"): remove new().');
    return;
  }
  const illegal = method.modifiers.find(m => /^(?:private|protected|static|final)$/.test(m));
  if (illegal) {
    report('MOD002', method.offset, `An interface method cannot be ${illegal}: write "public ${method.returnType || 'void'} ${method.name}(…) { }".`);
  }
}

/** "Method names must be no more than 81 characters." */
const MAX_METHOD_NAME = 81;

function checkParameters(method: XppMethod, report: Report): void {
  if (!method.params) return;
  const seen = new Set<string>();
  let optional = '';
  for (const p of method.params) {
    if (/^void$/i.test(p.type)) {
      report('MTH001', method.offset, `void is only a return type, so ${p.name} of ${method.name}() needs a real type.`);
      return;
    }
    if (seen.has(p.name.toLowerCase())) {
      report('MTH001', method.offset, `${method.name}() has two parameters named ${p.name}; X++ names are not case-sensitive.`);
      return;
    }
    seen.add(p.name.toLowerCase());
    if (optional && !p.optional) {
      report('MTH001', method.offset, `${p.name} of ${method.name}() is required but follows the optional ${optional} ` +
        `("Non-default parameter cannot follow default parameters"): move it in front, or give it a default value.`);
      return;
    }
    if (p.optional) optional = p.name;
  }
}

function checkConstructor(method: XppMethod, report: Report): void {
  const name = method.name.toLowerCase();
  if (name === 'new') {
    if (method.modifiers.includes('static')) {
      report('MTH002', method.offset, 'new() cannot be static. The static constructor of X++ is "static void typeNew()"; ' +
        'a factory is a static method named construct().');
    } else if (method.returnType && !/^void$/i.test(method.returnType)) {
      report('MTH002', method.offset, `new() returns void, not ${method.returnType}: write "void new(…)".`);
    }
  } else if (name === 'typenew') {
    if (!method.modifiers.includes('static')) {
      report('MTH002', method.offset, 'typeNew() is the static constructor: write "static void typeNew()".');
    } else if (method.params?.length) {
      report('MTH002', method.offset, 'typeNew() takes no parameters: the runtime calls it.');
    }
  }
}

function checkStaticAndAbstract({ method, owner }: { method: XppMethod; owner?: XppClass }, report: Report): void {
  const isStatic = method.modifiers.includes('static');
  // An _Extension class is EXT001's.
  if (owner?.modifiers.includes('static') && !isStatic && !/_Extension$/i.test(owner.name)) {
    report('MTH003', method.offset, `${owner.name} is a static class, so ${method.name}() must be static too.`);
  }
  if (isStatic) {
    const at = withoutLocalFunctions(method.body).search(/\bthis\b/i);
    if (at >= 0) {
      report('MTH003', method.bodyOffset + 1 + at, `There is no "this" in the static method ${method.name}(): ` +
        'pass the object as a parameter, or make the method an instance method.');
    }
  }
  if (!method.modifiers.includes('abstract') || owner?.kind === 'interface') return;
  // Shipped abstract methods keep old code in "#if.never", which the compiler skips.
  if (/[^\s;]/.test(method.body.split('#', 1)[0])) {
    report('MTH003', method.offset, `${method.name}() is abstract, so its body stays empty: "{ }". The code belongs in the subclasses.`);
  } else if (owner && !owner.modifiers.includes('abstract')) {
    report('MTH003', method.offset, `${method.name}() is abstract, so the class must be too: "abstract class ${owner.name}".`);
  }
}

function checkDisplayAndEdit({ method, owner }: { method: XppMethod; owner?: XppClass }, report: Report): void {
  if (!method.params || isExtensionMethod(method, owner)) return;
  if (method.modifiers.includes('display')) {
    const [first, ...rest] = method.params;
    // The first parameter may be a table, and only the index can tell a table from an EDT.
    if ((first && !first.optional && PRIMITIVE.test(first.type)) || rest.some(p => !p.optional)) {
      report('MTH004', method.offset, `The form calls the display method ${method.name}() without arguments: only the first ` +
        'parameter may be required, and only when it is a table. Give the others default values.');
    }
  } else if (method.modifiers.includes('edit')) {
    const count = method.params.length;
    if (count < 2 || count > 3 || (PRIMITIVE.test(method.params[0].type))) {
      report('MTH004', method.offset, `The edit method ${method.name}() needs (boolean _set, <type> _value), and on a form data ` +
        'source (boolean _set, <Table> _record, <type> _value). The type of _value is the return type.');
    }
  }
}

function checkReturns({ method, owner }: { method: XppMethod; owner?: XppClass }, report: Report): void {
  // A macro can hold a return, and an unknown return type decides nothing.
  if (!method.returnType || owner?.kind === 'interface' || /#\w/.test(method.body)) return;
  if (method.modifiers.includes('abstract') || method.modifiers.includes('delegate')) return;
  if (/^(?:new|typenew)$/i.test(method.name)) return;
  const body = withoutLocalFunctions(method.body);
  const isVoid = /^void$/i.test(method.returnType);
  const wrong = isVoid ? /(?<![\w.:])return\b\s*(?=[^\s;])/i.exec(body) : /(?<![\w.:])return\s*;/i.exec(body);
  if (wrong) {
    report('RET001', method.bodyOffset + 1 + wrong.index, isVoid
      ? `${method.name}() is void, so it cannot return a value: change the return type, or write "return;".`
      : `${method.name}() returns ${method.returnType}, so "return;" needs a value.`);
  } else if (!isVoid && !/\b(?:return|throw)\b/i.test(body)) {
    report('RET001', method.offset, `${method.name}() is declared to return ${method.returnType} and has no return ` +
      '("Not all paths return a value"): return a value, or declare it void.');
  }
}

function checkMethodAttributes({ method, owner }: { method: XppMethod; owner?: XppClass }, report: Report): void {
  if (/\bDataMember(?:Attribute)?\b/i.test(method.attributes) && method.params) {
    const [p, ...more] = method.params;
    if (!p || !p.optional || more.length) {
      report('ATTR004', method.offset, `[DataMember] belongs on a parm method: "public ${method.returnType || '<Type>'} ${method.name}` +
        `(${method.returnType || '<Type>'} _value = value) { value = _value; return value; }". Without exactly one optional parameter ` +
        'of the return type the compiler rejects the attribute.');
    } else {
      // Two primitives decide; an EDT may well be the other type under a name of its own.
      const [value, result] = [p.type, method.returnType].map(t => t.toLowerCase().replace(/^str\s+\d+$/, 'str'));
      if (value !== result && PRIMITIVE.test(value) && PRIMITIVE.test(result) && value !== 'anytype' && result !== 'anytype') {
        report('ATTR004', method.offset, `[DataMember] needs one type for both directions, and ${method.name}() takes ${p.type} and returns ${method.returnType}.`);
      }
    }
  }
  if (/\bReplaceable(?:Attribute)?\b(?!\s*\(\s*false)/i.test(method.attributes)) {
    // [Wrappable(true)] opens a final method again, and on a table the compiler accepts final
    // without it (WHSTmpWorkLine ships it), so final needs a class to decide.
    const finalCounts = owner !== undefined && !/\bextends\s+common\b/i.test(owner.tail)
      && !/\bWrappable(?:Attribute)?\s*\(\s*true/i.test(method.attributes);
    const illegal = method.modifiers.find(m => m === 'private' || (m === 'final' && finalCounts));
    if (illegal) {
      report('ATTR004', method.offset, `A ${illegal} method cannot be replaced, so [Replaceable] does not compile on ${method.name}().`);
    }
  }
}

/** `List<Map<str, int>> x = …` without `<…>`. Searched, not matched: a pattern for it backtracks. */
function withoutTypeArguments(text: string): string {
  const assign = text.indexOf('=');
  const end = assign < 0 ? text.length : assign;
  const open = text.indexOf('<');
  const close = text.lastIndexOf('>', end);
  return open >= 0 && open < close && close < end ? text.slice(0, open) + text.slice(close + 1) : text;
}

/** The names a field declaration of a class declares; empty for anything else in the block. */
export function fieldNames(text: string): string[] {
  if (/^using\b/i.test(text)) return [];
  const [first = '', ...more] = splitTopLevel(withoutTypeArguments(text));
  const typed = /^(?:[A-Za-z_][\w.]*(?:\[\s*\])?(?:\s+\d+)?\s+)+(?=[A-Za-z_]\w*\s*(?:$|[=[]))/.exec(first);
  if (!typed) return [];
  const names = [first.slice(typed[0].length), ...more];
  return names.map(n => /^\s*([A-Za-z_]\w*)\s*(?:\[[^\]]*\]\s*)?(?:=[\s\S]*)?$/.exec(n)?.[1] ?? '').filter(Boolean);
}

function checkFields(cls: XppClass, report: Report): void {
  if (cls.conditional) return;
  const seen = new Set<string>();
  for (const field of cls.fields) {
    const names = fieldNames(field.text);
    if (names.length && cls.kind === 'interface') {
      report('MOD002', field.offset, `An interface has methods only, and ${names[0]} is a field: move it to the classes that implement ${cls.name}.`);
      return;
    }
    for (const name of names) {
      if (seen.has(name.toLowerCase())) report('MTH001', field.offset, `${cls.name} declares the field ${name} twice; X++ names are not case-sensitive.`);
      seen.add(name.toLowerCase());
    }
  }
}

function checkClass(cls: XppClass, report: Report): void {
  checkFields(cls, report);
  if (cls.modifiers.includes('final') && cls.modifiers.includes('abstract')) {
    report('MOD002', cls.offset, `${cls.name} cannot be final and abstract: an abstract class exists to be extended.`);
  }
  if (cls.kind === 'class' && cls.modifiers.includes('static') && !/_Extension$/i.test(cls.name)) {
    const field = cls.fields.find(f => /^(?:[A-Za-z_][\w.]*\s+)+[A-Za-z_]\w*/.test(f.text) && !/\b(?:static|const|using)\b/i.test(f.text));
    if (field) report('MTH003', field.offset, `${cls.name} is a static class, so its fields must be static or const.`);
  }
}

export function checkMemberShapes(members: XppMembers, report: Report): void {
  for (const cls of members.classes) checkClass(cls, report);
  for (const entry of methodsWithOwner(members)) {
    checkModifiers(entry, report);
    checkParameters(entry.method, report);
    checkConstructor(entry.method, report);
    checkStaticAndAbstract(entry, report);
    checkDisplayAndEdit(entry, report);
    checkReturns(entry, report);
    checkMethodAttributes(entry, report);
  }
}
