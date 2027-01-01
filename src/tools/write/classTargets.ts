/**
 * What a class and the calls in it bind to, checked against the indexed declaration:
 * the base class and interfaces it names, the methods it overrides, and every
 * `variable.member`, `Type::method()` and `new Type()` whose type is in view.
 *
 * Every ERROR is a message of xppc 7.0.8358.21 (npm run oracle:recall), and the shapes are
 * measured against the X++ shipped with 10.0.50, where they must not occur. Silent whenever
 * the index cannot answer: a kernel class, a base class outside the index, a member that an
 * extension contributes, a variable with two types in one method, a body with macros in it,
 * an object whose XML is neither stored in the index nor readable as a file.
 */
import { parseXppDeclaration, type XppDeclaration } from '../../metadata/xppDeclaration.js';
import { isUnknownFunction, intrinsicInfo, runtimeFunctionInfo } from '../../knowledge/compilerFacts.js';
import { readStoredOrFileXml } from '../../utils/indexedXmlLookup.js';
import { lineNumber } from '../../utils/lineNumber.js';
import { distinctSymbolTypesNocase, lookupSymbolNocase, type DbLike, type SymbolHit } from '../../utils/symbolLookup.js';
import { maskXpp } from '../../utils/xppLexer.js';
import {
  type XppClass, type XppMethod, closingBracketOf, methodsWithOwner, readMembers, splitTopLevel,
} from '../../utils/xppMembers.js';
import { everyStatement, statementsOf } from '../../utils/xppStatements.js';
import { fieldNames } from '../analysis/memberShapeRules.js';
import { clausesOf, sourceOf } from '../analysis/selectListRules.js';
import {
  compareParameters, hasModifier, lookupMember, readMethodHeader, render, typeMismatchSeverity, type KernelMethodSets,
} from './extensionTargets.js';
import { extractDeclaration } from './inlineXppValidation.js';
import type { ReferenceViolation } from './resolveReferences.js';

type Add = (kind: 'class-target' | 'call-target', offset: number, identifier: string, detail: string, severity?: 'error' | 'warning') => void;

interface ClassInfo { name: string; cls: XppClass; base: string | null; isExtension: boolean; declaration: string }

const MAX_CHAIN = 15;

const definedIn = (masked: string): string[] =>
  [...masked.matchAll(/#(?:define|localmacro|globalmacro|globaldefine|macro)\s*\.\s*(\w+)/gi)].map(m => m[1].toLowerCase());

type StoredType = 'class' | 'edt' | 'enum' | 'macro';

/** Answers from the index, each asked once per call. */
class Index {
  private readonly classes = new Map<string, ClassInfo | null>();
  private readonly kinds = new Map<string, string[]>();
  private readonly hits = new Map<string, SymbolHit | null>();
  private readonly xml = new Map<string, string | null>();
  constructor(readonly db: DbLike, readonly kernel: KernelMethodSets) {}

  private hitOf(type: StoredType, name: string): SymbolHit | null {
    const key = `${type}:${name.toLowerCase()}`;
    let hit = this.hits.get(key);
    if (hit === undefined) {
      hit = lookupSymbolNocase(this.db, name, [type]) ?? null;
      this.hits.set(key, hit);
    }
    return hit;
  }

  /** The XML of an object; null when it is not in the index or cannot be read. */
  private xmlOf(type: StoredType, name: string): string | null {
    const key = `${type}:${name.toLowerCase()}`;
    let xml = this.xml.get(key);
    if (xml === undefined) {
      const hit = this.hitOf(type, name);
      xml = hit ? readStoredOrFileXml(this.db, hit) : null;
      this.xml.set(key, xml);
    }
    return xml;
  }

  /** In the index, but neither stored nor readable as a file: what it holds is unknown. */
  isUnread(type: StoredType, name: string): boolean {
    return !!this.hitOf(type, name) && this.xmlOf(type, name) === null;
  }

  /** The declaration of a class or interface; null for a kernel class and everything unread. */
  classInfo(name: string): ClassInfo | null {
    const key = name.toLowerCase();
    let info = this.classes.get(key);
    if (info === undefined) {
      info = null;
      const hit = this.hitOf('class', name);
      const xml = this.xmlOf('class', name);
      const declaration = xml ? extractDeclaration(xml) : null;
      const cls = declaration ? readMembers(maskXpp(declaration)).classes[0] : undefined;
      if (hit && cls) {
        info = {
          name: hit.name, cls, base: /\bextends\s+(\w+)/i.exec(cls.tail)?.[1] ?? null,
          isExtension: /\bExtensionOf\b/i.test(cls.attributes), declaration: maskXpp(declaration!),
        };
      }
      this.classes.set(key, info);
    }
    return info;
  }

  kindsOf(name: string): string[] {
    const key = name.toLowerCase();
    let kinds = this.kinds.get(key);
    if (!kinds) {
      try { kinds = distinctSymbolTypesNocase(this.db, name).filter(k => k !== 'method' && k !== 'field'); } catch { kinds = []; }
      this.kinds.set(key, kinds);
    }
    return kinds;
  }

  isClass(name: string): boolean {
    const kinds = this.kindsOf(name);
    return kinds.includes('class') && !kinds.some(k => /^(?:table|view|map|data-entity|enum|edt)$/.test(k));
  }

  /**
   * The class and its base classes; `complete` when the chain ends inside the index.
   * `unread`: it stops at a class whose XML cannot be read (isUnread).
   */
  chain(name: string): { list: ClassInfo[]; complete: boolean; unread: boolean } {
    const list: ClassInfo[] = [];
    let next: string | null = name;
    while (next && next.toLowerCase() !== 'object') {
      const info: ClassInfo | null = list.length < MAX_CHAIN ? this.classInfo(next) : null;
      if (!info || list.includes(info)) return { list, complete: false, unread: this.isUnread('class', next) };
      list.push(info);
      next = info.base;
    }
    return { list, complete: true, unread: false };
  }

  /** str, int, … of an EDT; '' when it is none or its root is not in the index. */
  primitiveOf(type: string): string {
    const plain = type.toLowerCase().replace(/^str\s+\d+$/, 'str');
    if (/^(?:str|int|int64|real|date|utcdatetime|guid|container|boolean)$/.test(plain)) return plain;
    let name = type;
    try {
      for (let i = 0; i < MAX_CHAIN; i++) {
        const row = this.db.prepare('SELECT edt_name, extends, model FROM edt_metadata WHERE edt_name = ? LIMIT 1')
          .get(name) as { edt_name: string; extends: string | null; model: string } | undefined;
        if (!row) return '';
        if (row.extends) { name = row.extends; continue; }
        const xml = this.xmlOf('edt', row.edt_name) ?? '';
        const kind = /<AxEdt\b[^>]*\btype="AxEdt(\w+)"/.exec(xml)?.[1]?.toLowerCase() ?? '';
        return kind === 'string' ? 'str' : kind === 'int' || kind === 'int64' || kind === 'real' ? kind : '';
      }
    } catch { /* unknown */ }
    return '';
  }

  /** An EDT, or one it extends, whose XML says so; null when one of them cannot be read. */
  edtHas(type: string, pattern: RegExp): boolean | null {
    let name = type;
    for (let i = 0; i < MAX_CHAIN; i++) {
      const xml = this.xmlOf('edt', name);
      if (xml === null) return null;
      if (pattern.test(xml)) return true;
      const base = /<Extends>\s*(\w+)\s*<\/Extends>/.exec(xml)?.[1];
      if (!base) return false;
      name = base;
    }
    return false;
  }

  isExtensibleEnum(name: string): boolean {
    return /<IsExtensible>\s*true\s*</i.test(this.xmlOf('enum', name) ?? '');
  }

  /**
   * The classes that extend this one with [ExtensionOf]: their fields belong to it too.
   * `unread`: one of them cannot be read.
   */
  extensionsOf(name: string): { list: ClassInfo[]; unread: boolean } {
    try {
      const rows = this.db.prepare("SELECT extension_name AS name FROM extension_metadata WHERE base_object_name = ? AND extension_type = 'class-extension'")
        .all(name) as Array<{ name: string }>;
      return { list: rows.flatMap(r => this.classInfo(r.name) ?? []), unread: rows.some(r => this.isUnread('class', r.name)) };
    } catch { return { list: [], unread: false }; }
  }

  /** The text of a macro library; null when there is none of this name or it cannot be read. */
  macroLibrary(name: string): string | null {
    return this.xmlOf('macro', name);
  }

  isEnum(name: string): boolean {
    const kinds = this.kindsOf(name);
    if (!kinds.length) {
      try { return !!this.db.prepare('SELECT 1 FROM system_enums WHERE name = ?').get(name); } catch { return false; }
    }
    return kinds.includes('enum') && !kinds.some(k => k === 'class' || k === 'table' || k === 'edt');
  }
}

/** 4 public … 1 private. An override may turn public into internal, not into protected or private. */
function openness(modifiers: readonly string[]): number {
  const m = modifiers.map(x => x.toLowerCase());
  if (m.includes('private')) return 1;
  return m.includes('protected') ? 2 : 4;
}

// ── The class header and what it overrides ───────────────────────────────────

function checkHeader(cls: XppClass, index: Index, add: Add): void {
  const base = /\bextends\s+(\w+)/i.exec(cls.tail)?.[1];
  const interfaces = splitTopLevel(/\bimplements\s+([\w\s,.]+)/i.exec(cls.tail)?.[1] ?? '').filter(n => /^\w+$/.test(n));
  if (cls.kind === 'interface') return;
  const info = base && index.isClass(base) ? index.classInfo(base) : null;
  if (info) {
    const id = `${cls.name} extends ${info.name}`;
    if (info.cls.kind === 'interface') add('class-target', cls.offset, id, `${info.name} is an interface: write "implements ${info.name}".`);
    else if (info.cls.modifiers.includes('static')) add('class-target', cls.offset, id, `${info.name} is a static class, and nothing can extend it: call its methods with ${info.name}::.`);
    else if (info.cls.modifiers.includes('final') && !info.isExtension) {
      add('class-target', cls.offset, id, `${info.name} is final ("Cannot derive from"). To change its behaviour write an [ExtensionOf(classStr(${info.name}))] class, ` +
        'to reuse it hold an object of it in a field.');
    }
  }
  for (const name of interfaces) {
    const target = index.isClass(name) ? index.classInfo(name) : null;
    if (target && target.cls.kind !== 'interface') {
      add('class-target', cls.offset, `${cls.name} implements ${target.name}`, `${target.name} is a class, not an interface: write "extends ${target.name}".`);
    }
  }
}

const paramsOf = (method: XppMethod): XppDeclaration => ({
  name: method.name, modifiers: method.modifiers, returnType: method.returnType || 'void',
  parameters: (method.params ?? []).map(p => ({ type: p.type, name: p.name, ...(p.optional ? { defaultValue: '' } : {}) })) as XppDeclaration['parameters'],
});

/** An override may add parameters, as long as they are optional: those are left out. */
function comparable(method: XppMethod, theirs: XppDeclaration): XppDeclaration {
  const mine = paramsOf(method);
  if (mine.parameters.slice(theirs.parameters.length).every(p => p.defaultValue !== undefined)) {
    mine.parameters = mine.parameters.slice(0, theirs.parameters.length);
  }
  return mine;
}

/** Classes of the kernel whose X++ declaration is only a stub, with other parameters than the real one. */
const STUBS = /^(?:FormRun|ObjectRun|QueryRun|SysQueryRun)$/i;

function checkOverrides(cls: XppClass, index: Index, add: Add): void {
  const base = /\bextends\s+(\w+)/i.exec(cls.tail)?.[1];
  if (!base || !index.isClass(base)) return;
  for (const method of cls.methods) {
    if (/^new$/i.test(method.name) && !/(?<![\w.:])super\s*\(/i.test(method.body) && !method.body.includes('#')) {
      const found = lookupMember(index.db, base, 'new', index.kernel, 'class');
      const theirs = found.state === 'found' && found.source ? parseXppDeclaration(found.source, found.name) : null;
      if (theirs && found.state === 'found' && theirs.parameters.some(p => p.defaultValue === undefined)) {
        add('class-target', method.offset, `${cls.name}.new`, `The constructor of ${found.owner} needs arguments, so this one should call it: super(${theirs.parameters.map(p => p.name).join(', ')}). Without it the compiler warns, and the base class is not initialised.`, 'warning');
      }
    }
    if (/^(?:new|typenew|finalize)$/i.test(method.name) || !method.params) continue;
    const found = lookupMember(index.db, base, method.name, index.kernel, 'class');
    if (found.state !== 'found' || !found.source) continue;
    const theirs = parseXppDeclaration(found.source, found.name);
    if (!theirs || STUBS.test(found.owner)) continue;
    const id = `${cls.name}.${method.name}`;
    const where = `${found.owner}.${found.name}()`;
    if (hasModifier(theirs, 'static')) {
      if (!method.modifiers.includes('static')) add('class-target', method.offset, id, `${where} is static, so a method of this name must be static too: add static, or rename yours.`, 'warning');
      continue;
    }
    if (hasModifier(theirs, 'private')) {
      if (/(?<![\w.:])super\s*\(/i.test(method.body)) add('class-target', method.offset, id, `${where} is private, so it cannot be overridden and has no super() here: rename your method, or remove the call.`);
      continue;
    }
    // A static method hides an instance method of the base class; the compiler accepts it.
    if (method.modifiers.includes('static')) continue;
    const reasons: string[] = [];
    if (hasModifier(theirs, 'final')) reasons.push('it is final there');
    // Without an access modifier the compiler lets an override choose one.
    if (theirs.modifiers.some(m => /^(?:public|protected|internal)$/i.test(m)) && openness(method.modifiers) < openness(theirs.modifiers)) reasons.push('it is more restricted than there: use the same access modifier');
    const mine = comparable(method, theirs);
    reasons.push(...compareParameters(index.db, mine, theirs).filter(c => c.severity === 'error').map(c => c.reason));
    if (mine.parameters.length === theirs.parameters.length) {
      const i = theirs.parameters.findIndex((p, k) => p.defaultValue !== undefined && !method.params![k].optional);
      if (i >= 0) reasons.push(`parameter ${i + 1} (${method.params[i].name}) must be optional, as it is there`);
    }
    if (method.returnType && typeMismatchSeverity(index.db, mine.returnType, theirs.returnType) === 'error') {
      reasons.push(`it returns ${mine.returnType}, and there ${theirs.returnType}`);
    }
    if (reasons.length) add('class-target', method.offset, id, `This does not override ${where}: ${reasons.join('; ')}. It is declared as \`${render(theirs)}\`.`);
  }
}

function declaredMethods(db: DbLike, owner: string): Array<{ name: string; source: string | null }> {
  try {
    return db.prepare("SELECT name, source FROM symbols WHERE parent_name = ? AND type = 'method'").all(owner) as Array<{ name: string; source: string | null }>;
  } catch { return []; }
}

/** Abstract methods and interface methods nobody implements. A warning: the methods may follow in the next call. */
function checkImplements(cls: XppClass, index: Index, add: Add): void {
  if (cls.kind === 'interface' || cls.modifiers.includes('abstract') || cls.modifiers.includes('static')) return;
  const base = /\bextends\s+(\w+)/i.exec(cls.tail)?.[1];
  const twice = new Set(cls.methods.map(m => m.name.toLowerCase()).filter((n, i, all) => all.indexOf(n) !== i));
  // The rest of the class may be in the index already, or in an extension class.
  const elsewhere = (name: string): boolean => ['found', 'extension'].includes(lookupMember(index.db, cls.name, name, index.kernel, 'class').state);
  const have = new Map(cls.methods.map(m => [m.name.toLowerCase(), m]));
  const chain = base ? index.chain(base) : { list: [], complete: true };
  const inherited = new Set<string>();
  const missing: string[] = [];
  for (const ancestor of chain.list) {
    if (!ancestor.cls.modifiers.includes('abstract')) break;
    for (const m of declaredMethods(index.db, ancestor.name)) {
      const key = m.name.toLowerCase();
      if (have.has(key) || inherited.has(key)) continue;
      inherited.add(key);
      const declaration = m.source ? parseXppDeclaration(m.source, m.name) : null;
      if (declaration && hasModifier(declaration, 'abstract') && !hasModifier(declaration, 'internal')) missing.push(`\`${render(declaration)}\` of ${ancestor.name}`);
    }
  }
  if (missing.length) {
    add('class-target', cls.offset, cls.name, `${cls.name} is not abstract and leaves out ${missing.length} abstract method(s): ${missing.slice(0, 5).join(', ')}` +
      `${missing.length > 5 ? ', …' : ''}. The build fails until they are there.`, 'warning');
  }

  const interfaces = splitTopLevel(/\bimplements\s+([\w\s,.]+)/i.exec(cls.tail)?.[1] ?? '').filter(n => /^\w+$/.test(n));
  for (const name of interfaces) {
    const target = index.classInfo(name);
    if (!target || target.cls.kind !== 'interface') continue;
    const absent: string[] = [];
    for (const m of declaredMethods(index.db, target.name)) {
      const theirs = m.source ? parseXppDeclaration(m.source, m.name) : null;
      if (!theirs) continue;
      const own = have.get(m.name.toLowerCase());
      if (twice.has(m.name.toLowerCase())) continue;
      if (!own) {
        if (elsewhere(m.name)) continue;
        if (chain.complete && (!base || lookupMember(index.db, base, m.name, index.kernel, 'class').state === 'missing')) absent.push(`\`${render(theirs)}\``);
        continue;
      }
      const reasons = own.params ? compareParameters(index.db, comparable(own, theirs), theirs).filter(c => c.severity === 'error').map(c => c.reason) : [];
      if (openness(own.modifiers) < 4) reasons.push('it must be public');
      if (reasons.length) add('class-target', own.offset, `${cls.name}.${own.name}`, `This does not implement ${target.name}.${m.name}(): ${reasons.join('; ')}. It is declared as \`${render(theirs)}\`.`);
    }
    if (absent.length) {
      add('class-target', cls.offset, cls.name, `${cls.name} implements ${target.name} and leaves out ${absent.slice(0, 5).join(', ')}${absent.length > 5 ? ', …' : ''}. ` +
        'The build fails until they are there.', 'warning');
    }
  }
}

// ── The calls ────────────────────────────────────────────────────────────────

interface Scope {
  /** The source has a using directive, so a class name can also mean a .NET type. */
  usings: boolean;
  /** name → declared type; '' when a name has two types in this method. */
  types: Map<string, string>;
  /** The class being written with the classes whose protected members it may use; null for a loose method. */
  family: Set<string> | null;
  /** A base class in the index could not be read, so `family` may be incomplete. */
  familyUnread: boolean;
  self: string;
  /** What the class extends, by extends or [ExtensionOf]. */
  target: string;
}

function scopeOf(method: XppMethod, owner: XppClass | undefined, index: Index, usings: boolean): Scope | null {
  const statements = statementsOf(method);
  if (!statements) return null;
  const types = new Map<string, string>();
  for (const field of owner?.fields ?? []) {
    const names = fieldNames(field.text);
    const type = /([A-Za-z_][\w.]*)\s+\w+\s*(?:[=,[]|$)/.exec(field.text)?.[1] ?? '';
    for (const n of names) types.set(n.toLowerCase(), type);
  }
  const local = new Map<string, string>();
  const add = (name: string, type: string): void => {
    const key = name.toLowerCase();
    local.set(key, local.has(key) && local.get(key)?.toLowerCase() !== type.toLowerCase() ? '' : type);
  };
  for (const p of method.params ?? []) add(p.name, p.type);
  for (const s of everyStatement(statements)) {
    if (s.kind === 'declaration') for (const n of s.names) add(n.name, s.type);
    else if (s.kind === 'function') for (const p of splitTopLevel(s.params)) {
      const m = /([A-Za-z_]\w*)\s*(?:=.*)?$/.exec(p);
      if (m) local.set(m[1].toLowerCase(), '');
    }
  }
  for (const [name, type] of local) types.set(name, type);
  let family: Set<string> | null = null;
  let familyUnread = false;
  let extended = '';
  if (owner) {
    const target = /\bExtensionOf\s*\(\s*classStr\s*\(\s*(\w+)/i.exec(owner.attributes)?.[1] ?? /\bextends\s+(\w+)/i.exec(owner.tail)?.[1];
    extended = target?.toLowerCase() ?? '';
    const chain = target ? index.chain(target) : null;
    familyUnread = chain?.unread ?? false;
    family = new Set([owner.name.toLowerCase(), ...(target ? [target.toLowerCase()] : []), ...(chain?.list ?? []).map(c => c.name.toLowerCase())]);
  }
  return { usings, types, family, familyUnread, self: owner?.name.toLowerCase() ?? '', target: extended };
}

const literalType = (argument: string): string =>
  /^(?:"[^"]*"|'[^']*')$/.test(argument) ? 'str' : /^-?\d+$/.test(argument) ? 'int' : /^-?\d+\.\d+$/.test(argument) ? 'real' : '';

/** Number and literal types of the arguments against the declaration. */
function argumentProblem(args: string[], theirs: XppDeclaration, index: Index): string {
  const required = theirs.parameters.filter(p => p.defaultValue === undefined).length;
  if (args.length < required || args.length > theirs.parameters.length) {
    return `it gets ${args.length} argument(s) and takes ${required === theirs.parameters.length ? required : `${required} to ${theirs.parameters.length}`}`;
  }
  for (const [i, argument] of args.entries()) {
    const from = literalType(argument);
    const to = from ? index.primitiveOf(theirs.parameters[i].type) : '';
    if (!to) continue;
    const number = (t: string): boolean => /^(?:int|int64|real)$/.test(t);
    if ((from === 'str' && number(to)) || (number(from) && to === 'str')) {
      return `argument ${i + 1} is ${from === 'str' ? 'a string' : 'a number'}, and ${theirs.parameters[i].name} is ${theirs.parameters[i].type}`;
    }
  }
  return '';
}

function checkCalls(method: XppMethod, scope: Scope, index: Index, add: Add): void {
  const body = method.body;
  const at = method.bodyOffset + 1;
  const mayUse = (access: readonly string[], owner: string, type = owner): string => {
    // A base class, and an extension of it, may use what a subclass declares.
    const { list, unread } = index.chain(type);
    if (!scope.family || scope.usings || unread || list.some(c => [scope.self, scope.target].includes(c.name.toLowerCase()))) return '';
    const lower = access.map(a => a.toLowerCase());
    if (lower.includes('private') && scope.self !== owner.toLowerCase()) return 'private';
    if (lower.includes('protected') && !lower.includes('internal') && !scope.familyUnread && !scope.family.has(owner.toLowerCase())) return 'protected';
    return '';
  };
  const argsAt = (open: number): string[] | null => {
    const close = closingBracketOf(body, open);
    return close < 0 || body.slice(open, close).includes('#') ? null : splitTopLevel(body.slice(open + 1, close)).filter((a, _i, all) => a || all.length > 1);
  };

  for (const m of body.matchAll(/(?<![\w.:#])([A-Za-z_]\w*)\s*\.\s*([A-Za-z_]\w*)\s*(\()?/g)) {
    const type = scope.types.get(m[1].toLowerCase());
    if (!type || !/^\w+$/.test(type) || !index.isClass(type)) continue;
    const id = `${m[1]}.${m[2]}${m[3] ? '()' : ''}`;
    if (m[3] && m[2].toLowerCase() === 'new') {
      add('call-target', at + m.index, id, `A constructor is not called on an object: write ${m[1]} = new ${type}(…).`);
      continue;
    }
    if (!m[3]) {
      if (/\beventhandler\s*\(\s*$/i.test(body.slice(0, m.index))) continue;
      const chain = index.chain(type);
      const field = chain.list.flatMap(c => c.cls.fields.filter(f => fieldNames(f.text).some(n => n.toLowerCase() === m[2].toLowerCase()))
        .map(f => ({ owner: c, text: f.text })))[0];
      if (field && !field.owner.cls.conditional && !scope.usings) {
        const modifiers = /^(?:(?:public|protected|private|internal|static|const|readonly)\s+)*/i.exec(field.text)?.[0].trim().toLowerCase().split(/\s+/) ?? [];
        const closed = mayUse(modifiers, field.owner.name);
        if (closed) add('call-target', at + m.index, id, `The field ${m[2]} of ${field.owner.name} is ${closed}: use its parm method.`);
        else if (modifiers.includes('static') || modifiers.includes('const')) {
          add('call-target', at + m.index, id, `${m[2]} belongs to the class, not to an object: write ${field.owner.name}::${m[2]}.`);
        }
      } else if (!field && chain.complete && !/^\s*(?:\(|\[)/.test(body.slice(m.index + m[0].length))) {
        const found = lookupMember(index.db, type, m[2], index.kernel, 'class');
        const isDelegate = found.state === 'found' && !!found.source && readMethodHeader(found.source).isDelegate;
        if (found.state === 'found' && !isDelegate) add('call-target', at + m.index, id, `${m[2]} is a method of ${found.owner}, so it needs its brackets: ${m[1]}.${m[2]}().`);
      }
      continue;
    }
    const found = lookupMember(index.db, type, m[2], index.kernel, 'class');
    if (found.state !== 'found' || !found.source) continue;
    const theirs = parseXppDeclaration(found.source, found.name);
    if (!theirs || readMethodHeader(found.source).isDelegate) continue;
    if (hasModifier(theirs, 'static')) {
      if (found.owner.toLowerCase() === scope.self) continue;
      add('call-target', at + m.index, id, `${found.owner}.${found.name}() is static: write ${found.owner}::${found.name}(…).`);
      continue;
    }
    const closed = mayUse(theirs.modifiers, found.owner, type);
    if (closed) {
      add('call-target', at + m.index, id, `${found.owner}.${found.name}() is ${closed}, so it can be called only ${closed === 'private' ? `inside ${found.owner}` : `from ${found.owner} and its subclasses`}. Look for a public method that uses it.`);
      continue;
    }
    const args = argsAt(m.index + m[0].length - 1);
    const problem = args ? argumentProblem(args, theirs, index) : '';
    if (problem) add('call-target', at + m.index, id, `Wrong arguments for ${found.owner}.${found.name}(): ${problem}. It is declared as \`${render(theirs)}\`.`);
  }

  for (const m of body.matchAll(/(?<![\w.:#])([A-Za-z_]\w*)\s*::\s*([A-Za-z_]\w*)\s*\(/g)) {
    if (!index.isClass(m[1])) continue;
    const found = lookupMember(index.db, m[1], m[2], index.kernel, 'class');
    const theirs = found.state === 'found' && found.source ? parseXppDeclaration(found.source, found.name) : null;
    if (!theirs || found.state !== 'found') continue;
    const id = `${m[1]}::${m[2]}()`;
    if (!hasModifier(theirs, 'static')) {
      add('call-target', at + m.index, id, `${found.owner}.${found.name}() is not static: call it on an object, object.${found.name}(…).`);
      continue;
    }
    const closed = mayUse(theirs.modifiers, found.owner);
    if (closed) add('call-target', at + m.index, id, `${found.owner}::${found.name}() is ${closed}. Look for a public method that uses it.`);
  }

  for (const m of body.matchAll(/(?<![\w.:#])new\s+([A-Za-z_]\w*)\s*\(/gi)) {
    const info = index.isClass(m[1]) ? index.classInfo(m[1]) : null;
    if (!info) continue;
    const id = `new ${m[1]}()`;
    const why = info.isExtension ? 'an extension class: create the class it extends'
      : info.cls.kind === 'interface' ? 'an interface: create a class that implements it'
        : info.cls.modifiers.includes('abstract') ? 'abstract: create one of its subclasses, or use its construct() method'
          : info.cls.modifiers.includes('static') && info.name.toLowerCase() !== scope.self ? 'static and has no objects' : '';
    if (why) {
      add('call-target', at + m.index, id, `${info.name} is ${why}.`);
      continue;
    }
    const found = lookupMember(index.db, info.name, 'new', index.kernel, 'class');
    const theirs = found.state === 'found' && found.source ? parseXppDeclaration(found.source, found.name) : null;
    if (!theirs || found.state !== 'found') continue;
    const closed = mayUse(theirs.modifiers, found.owner);
    if (closed) {
      add('call-target', at + m.index, id, `The constructor of ${found.owner} is ${closed}: use a static method of it such as construct() or newFrom….`);
      continue;
    }
    const args = argsAt(m.index + m[0].length - 1);
    const problem = args ? argumentProblem(args, theirs, index) : '';
    if (problem) add('call-target', at + m.index, id, `Wrong arguments for the constructor of ${found.owner}: ${problem}. It is declared as \`${render(theirs)}\`.`);
  }

  // A string is not an array, whatever its EDT is called.
  for (const s of everyStatement(statementsOf(method) ?? [])) {
    if (s.kind !== 'declaration' || !/^\w+$/.test(s.type)) continue;
    for (const n of s.names) {
      if (/^\s*\[/.test(body.slice(n.offset + n.name.length)) || scope.types.get(n.name.toLowerCase()) !== s.type) continue;
      const use = [...body.matchAll(/(?<![\w.:#])([A-Za-z_]\w*)\[/g)].find(u => u[1].toLowerCase() === n.name.toLowerCase());
      if (use && index.primitiveOf(s.type) === 'str' && s.type.toLowerCase() !== 'str' && index.edtHas(s.type, /<AxEdtArrayElement\b/) === false) {
        add('call-target', at + use.index, `${use[1]}[`, `${s.type} is one string, not an array: read a character with subStr(${use[1]}, pos, 1).`);
      }
    }
  }

  // Two classes of which neither extends the other. An interface can be implemented by any subclass.
  const unrelated = (a: string, b: string): boolean => {
    const [x, y] = [index.isClass(a) ? index.chain(a) : null, index.isClass(b) ? index.chain(b) : null];
    if (!x?.complete || !y?.complete || !x.list[0] || !y.list[0]) return false;
    if (x.list[0].cls.kind === 'interface' || y.list[0].cls.kind === 'interface') return false;
    return !x.list.includes(y.list[0]) && !y.list.includes(x.list[0]);
  };
  for (const s of everyStatement(statementsOf(method) ?? [])) {
    if (s.kind !== 'declaration') continue;
    for (const n of s.names) {
      const created = /^new\s+([A-Za-z_]\w*)\s*\(/i.exec(n.value);
      const made = created && closingBracketOf(n.value, created[0].length - 1) === n.value.length - 1 ? created[1] : undefined;
      const cast = /^([A-Za-z_]\w*)\s+as\s+([A-Za-z_]\w*)$/i.exec(n.value);
      const from = cast ? scope.types.get(cast[1].toLowerCase()) : made;
      const to = cast ? cast[2] : s.type;
      if (from && /^\w+$/.test(from) && /^\w+$/.test(to) && unrelated(from, to)) {
        add('call-target', at + n.offset, n.value.trim(), `${from} and ${to} have nothing in common: neither extends the other, so this never gives a ${to}.`);
      }
      // Two enums never convert, whatever their values are called.
      const value = /^([A-Za-z_]\w*)\s*::\s*\w+$/.exec(n.value)?.[1];
      if (value && value.toLowerCase() !== s.type.toLowerCase() && index.isEnum(value) && index.isEnum(s.type)) {
        add('call-target', at + n.offset, n.value.trim(), `${n.name} is of the enum ${s.type}, and the value is of ${value}: map the values with a switch.`);
      }
    }
  }
}

/** Words that read like a call: a statement, an aggregate in a select, a cast. */
const NOT_A_CALL = /^(?:if|while|for|switch|catch|using|return|throw|super|next|new|void|changecompany|unchecked|count|sum|avg|minof|maxof|in|like|and|or|not|div|mod|as|is|case|else|do|until|where|on|setting|by|from|select|print|asc|desc|crosscompany|validtimestate|index|hint|retry|join|exists|notexists|outer|prmisdefault|eventhandler)$/i;

/** Functions the compiler knows and its captured table (compilerFacts.ts) lacks: shipped code calls them. */
const MORE_FUNCTIONS = /^getCurrent(?:SessionId|UserLanguage|UserId|CustomerId)$/i;

/** Global objects of the kernel, which can be assigned. */
const GLOBALS = /^(?:infolog|appl|classFactory|this|next|super)$/i;

/** A bare call and a bare assignment, whose names must exist. */
function checkNames(method: XppMethod, owner: XppClass | undefined, scope: Scope, index: Index, add: Add): void {
  if (method.body.includes('#')) return;
  // What a base class outside the index has is unknown.
  const parent = /\bextends\s+(\w+)/i.exec(owner?.tail ?? '')?.[1];
  const chain = parent ? index.chain(parent) : { list: [], complete: true };
  if (!chain.complete) return;
  const at = method.bodyOffset + 1;
  const statements = [...everyStatement(statementsOf(method) ?? [])];
  const local = new Set(statements.flatMap(s => s.kind === 'function' ? [s.name.toLowerCase()] : []));
  for (const m of method.body.matchAll(/(?<![\w.:#])(?<!\bnew\s+)([A-Za-z_]\w*)\s*\(/g)) {
    if (/[.:]\s*$/.test(method.body.slice(Math.max(0, m.index - 200), m.index))) continue;
    if (NOT_A_CALL.test(m[1]) || local.has(m[1].toLowerCase()) || isUnknownFunction(m[1]) || MORE_FUNCTIONS.test(m[1])) continue;
    if (intrinsicInfo(m[1]) || runtimeFunctionInfo(m[1])) continue;
    if (/\w\s+$/.test(method.body.slice(0, m.index)) && !/\b(?:return|case|else|throw|in|like|and|or|not|div|mod|do|where|setting|by)\s+$/i.test(method.body.slice(0, m.index))) continue;
    if (lookupMember(index.db, 'Global', m[1], index.kernel, 'class').state !== 'missing') continue;
    add('call-target', at + m.index, `${m[1]}()`, `X++ has no function ${m[1]}, and neither has the class Global. A method of this class needs "this." or "${owner?.name ?? 'ClassName'}::" before it.`);
  }
  if (!owner || owner.kind !== 'class' || owner.conditional || /\bExtensionOf\b/i.test(owner.attributes)) return;
  if (chain.list.some(c => c.cls.conditional)) return;
  // A field this cannot read, like "System.Int32[,] matrix", is a field all the same.
  if ([owner, ...chain.list.map(c => c.cls)].some(c => c.fields.some(f => !fieldNames(f.text).length))) return;
  const extensions = chain.list.map(c => index.extensionsOf(c.name));
  if (extensions.some(e => e.unread)) return;
  const fields = new Set([...chain.list, ...extensions.flatMap(e => e.list)].flatMap(c => c.cls.fields.flatMap(f => fieldNames(f.text).map(n => n.toLowerCase()))));
  for (const s of statements) {
    if (s.kind !== 'other') continue;
    const name = /^([A-Za-z_]\w*)\s*(?:\[[^\]]*\]\s*)?(?:=(?!=)|\+=|-=)/.exec(s.text)?.[1];
    if (!name || scope.types.has(name.toLowerCase()) || fields.has(name.toLowerCase())) continue;
    if (GLOBALS.test(name)) continue;
    add('call-target', at + s.offset, name, `The variable ${name} is not declared in this method, in ${owner.name} or in its base classes.`);
  }
}

// ── Enums, select statements and macros ──────────────────────────────────────

const ENUM_SIDE = /(?:^|[(,=;{}]|&&|\|\||\breturn)\s*([A-Za-z_]\w*)(?:\s*::\s*\w+)?\s*$/i;

function checkEnums(method: XppMethod, scope: Scope, index: Index, add: Add): void {
  const at = method.bodyOffset + 1;
  const enumOf = (name: string): string => {
    const type = scope.types.get(name.toLowerCase()) ?? name;
    return /^\w+$/.test(type) && index.isEnum(type) && index.isExtensibleEnum(type) ? type : '';
  };
  for (const m of method.body.matchAll(/(<=|>=|<|>|==|!=|\+(?![+=])|=)\s*(?:(\d+)|([A-Za-z_]\w*)\s*::\s*\w+)\s*(?=$|[);,?:]|&&|\|\|)/g)) {
    if (/[<>=!+*/-]$/.test(method.body.slice(0, m.index))) continue;
    const left = ENUM_SIDE.exec(method.body.slice(Math.max(0, m.index - 120), m.index))?.[1];
    const type = left ? enumOf(left) : '';
    if (!type) continue;
    const id = `${type} ${m[1]}`;
    const values = `The numbers of the extensible enum ${type} differ between environments`;
    if (/^[<>]/.test(m[1])) add('call-target', at + m.index, id, `${values}, so "${m[1]}" does not compile on it: compare with == and name each value.`);
    else if (m[1] === '+') add('call-target', at + m.index, id, `${values}, so it cannot be used in arithmetic: map the values with a switch.`);
    else if (m[2] !== undefined && m[2] !== '0') {
      add('call-target', at + m.index, id, `${values}, so ${m[2]} may mean another value there: write ${type}::<value>.`, 'warning');
    }
  }
  for (const s of everyStatement(statementsOf(method) ?? [])) {
    if (s.kind !== 'declaration' || !/^int(?:64)?$/i.test(s.type)) continue;
    for (const n of s.names) {
      const type = /^[A-Za-z_]\w*$/.test(n.value) && scope.types.has(n.value.toLowerCase()) ? enumOf(n.value) : '';
      if (type) add('call-target', at + n.offset, `${n.name} = ${n.value}`, `The numbers of the extensible enum ${type} differ between environments: keep the enum value, or store its name with enum2Symbol().`, 'warning');
    }
  }
}

function fieldType(db: DbLike, table: string, field: string): string {
  const hit = lookupSymbolNocase(db, table, ['table']);
  const row = hit && db.prepare("SELECT signature FROM symbols WHERE parent_name = ? AND type = 'field' AND name = ? COLLATE NOCASE LIMIT 1")
    .get(hit.name, field) as { signature: string | null } | undefined;
  return row?.signature?.trim() ?? '';
}

function checkSelects(method: XppMethod, scope: Scope, index: Index, add: Add): void {
  const at = method.bodyOffset + 1;
  const tableOf = (name: string): string => {
    const type = scope.types.get(name.toLowerCase()) ?? '';
    return index.kindsOf(type).includes('table') ? type : '';
  };
  for (const m of method.body.matchAll(/(?<![\w.:#])insert_recordset\s+([A-Za-z_]\w*)/gi)) {
    const type = scope.types.get(m[1].toLowerCase()) ?? '';
    if (type && index.kindsOf(type).length > 0 && index.kindsOf(type).every(k => k === 'map')) {
      add('call-target', at + m.index, `insert_recordset ${m[1]}`, `${type} is a map, and set-based statements work on tables only ("Maps cannot be updated"): use a buffer of the table.`);
    }
  }
  for (const m of method.body.matchAll(/(?<![\w.:#])select\b([^;{}]*)/gi)) {
    if (/#|\b(?:join|crosscompany|validtimestate)\b/i.test(m[1])) continue;
    const clauses = clausesOf(m[1]);
    const source = clauses.length ? sourceOf(clauses[0].text) : null;
    const table = source ? tableOf(source.table) : '';
    if (!source || !table) continue;
    for (const c of clauses) {
      const name = /^index/.test(c.word) ? /^\s*([A-Za-z_]\w*)\s*$/.exec(c.text)?.[1] : undefined;
      if (!name) continue;
      const rows = index.db.prepare('SELECT index_name AS name FROM table_indexes WHERE table_name = ?').all(table) as Array<{ name: string }>;
      const added = index.db.prepare('SELECT added_indexes AS list FROM extension_metadata WHERE base_object_name = ?').all(table) as Array<{ list: string | null }>;
      if (added.some(a => a.list?.toLowerCase().includes(`"${name.toLowerCase()}"`))) continue;
      if (rows.length && !/^(?:recid|surrogatekey)/i.test(name) && !rows.some(r => r.name.toLowerCase() === name.toLowerCase()) && !fieldType(index.db, table, name)) {
        add('call-target', at + m.index, `${table} index ${name}`, `${table} has no index ${name}. Its indexes: ${rows.map(r => r.name).slice(0, 10).join(', ')}.`, 'warning');
      }
    }
    for (const c of clauses) {
      if (!/^(?:order|group) by$/.test(c.word)) continue;
      for (const item of splitTopLevel(c.text)) {
        const name = /^(?:[A-Za-z_]\w*\s*\.\s*)?([A-Za-z_]\w*)(?:\s+(?:asc|desc)\w*)?$/i.exec(item.trim())?.[1];
        const type = name ? fieldType(index.db, table, name) : '';
        if (type && index.primitiveOf(type) === 'str' && index.edtHas(type, /<StringSize>\s*-1\s*</)) {
          add('call-target', at + m.index, `${c.word} ${name}`, `${name} of ${table} is a text without a length limit, and the database cannot sort by it: use another field.`);
        }
      }
    }
    for (const f of source.fields ?? []) {
      const aggregate = /^(sum|avg)\s*\(\s*(\w+)\s*\)$/i.exec(f);
      if (aggregate && index.primitiveOf(fieldType(index.db, table, aggregate[2])) === 'str') {
        add('call-target', at + m.index, f, `${aggregate[2]} of ${table} is a string, and ${aggregate[1]} adds numbers: use count, minof or maxof.`);
      }
    }
  }
}

const DIRECTIVE = /^(?:define|if|ifnot|endif|localmacro|globalmacro|globaldefine|macrolib|endmacro|undef|definc|defdec|linenumber|else|macro|elseif)$/i;

/** A macro nobody defines: not this source, its base classes or a macro library either of them names. */
function checkMacros(masked: string, classes: XppClass[], index: Index, add: Add): void {
  if (!masked.includes('#') || !classes.length) return;
  const texts = [masked];
  // What a macro body names is looked up where the macro is used.
  const bodies = [...masked.matchAll(/#(?:localmacro|globalmacro|macro)\s*\.[\s\S]*?(?:#endmacro\b|$)/gi)].map(m => [m.index, m.index + m[0].length]);
  const inMacro = (at: number): boolean => bodies.some(([from, to]) => at >= from && at < to);
  // A class has the macros of its base classes, and an extension class those of its target.
  for (const cls of classes) {
    const base = /\bExtensionOf\s*\(\s*\w+\s*\(\s*(\w+)/i.exec(cls.attributes)?.[1] ?? /\bextends\s+(\w+)/i.exec(cls.tail)?.[1];
    const chain = base ? index.chain(base) : { list: [], complete: true };
    if (!chain.complete) return;
    texts.push(...chain.list.map(c => c.declaration));
  }
  const defined = new Set<string>();
  const libraries = new Set<string>();
  const used = new Map<string, { name: string; offset: number }>();
  for (let i = 0; i < texts.length && i < 200; i++) {
    for (const name of definedIn(texts[i])) defined.add(name);
    for (const m of texts[i].matchAll(/#\s?(?:macrolib\s*\.\s*)?([A-Za-z_]\w*)/gi)) {
      const key = m[1].toLowerCase();
      if (DIRECTIVE.test(m[1])) continue;
      if (i === 0 && !used.has(key) && !inMacro(m.index)) used.set(key, { name: m[1], offset: m.index });
      if (libraries.has(key) || defined.has(key)) continue;
      // Any macro may be in a library that cannot be read.
      if (index.isUnread('macro', m[1])) return;
      const library = index.macroLibrary(m[1]);
      if (library === null) continue;
      libraries.add(key);
      texts.push(library);
    }
  }
  for (const [key, { name, offset }] of used) {
    if (defined.has(key) || libraries.has(key)) continue;
    add('call-target', offset, `#${name}`, `No macro and no macro library in view is called ${name}. Check the spelling, name the library that has it, or declare it: #define.${name}(…).`, 'warning');
  }
}

/** Everything this file checks, for one snippet. */
export function checkClassTargets(code: string, db: DbLike, kernel: KernelMethodSets): ReferenceViolation[] {
  const violations: ReferenceViolation[] = [];
  const seen = new Set<string>();
  const add: Add = (kind, offset, identifier, detail, severity = 'error') => {
    const line = lineNumber(code, offset);
    const key = `${line}\0${identifier}\0${detail}`;
    if (seen.has(key)) return;
    seen.add(key);
    violations.push({ kind, severity, line, identifier, detail });
  };
  const masked = maskXpp(code);
  const members = readMembers(masked);
  const index = new Index(db, kernel);
  const usings = /^\s*using\s+[\w.@]+\s*;/m.test(masked);
  try {
    checkMacros(masked, members.classes, index, add);
    for (const cls of members.classes) {
      if (/\bExtensionOf\b/i.test(cls.attributes)) continue;
      checkHeader(cls, index, add);
      checkOverrides(cls, index, add);
      checkImplements(cls, index, add);
    }
    for (const { method, owner } of methodsWithOwner(members)) {
      if (!method.body.trim()) continue;
      const scope = scopeOf(method, owner, index, usings);
      if (!scope) continue;
      checkCalls(method, scope, index, add);
      checkNames(method, owner, scope, index, add);
      checkEnums(method, scope, index, add);
      checkSelects(method, scope, index, add);
    }
  } catch {
    // The index could not be read: what was found so far still holds.
  }
  return violations;
}
