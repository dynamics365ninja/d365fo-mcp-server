/**
 * Values of the wrong type, where both sides are in view: a literal, a local or parameter
 * of a primitive type, or a method of the same class. An EDT, a field and every other call
 * count as unknown, and an unknown type decides nothing. Messages read from xppc
 * 7.0.8358.21; the shapes are measured against every file shipped with 10.0.50.
 *
 *   TYP003  an assignment, comparison, concatenation, case, like, is/as or unary minus with
 *           types that do not convert; the result of a void method used as a value; a catch
 *           of something that is no exception; a company that is no string
 *   TYP004  (warning) a conversion that loses something: real to int, date to utcdatetime
 *           and back, a division by the constant 0
 */
import { type XppMembers, type XppMethod, closingBracketOf, methodsWithOwner, splitTopLevel } from '../../utils/xppMembers.js';
import { type XppStatement, everyStatement, statementsOf } from '../../utils/xppStatements.js';
import type { Report } from './memberShapeRules.js';
import { caseLabels } from './statementShapeRules.js';

const PRIMITIVE = /^(?:str|int|int64|real|date|utcdatetime|guid|container|boolean)$/;

const plain = (type: string): string => type.toLowerCase().replace(/^(str)\s+\d+$/, '$1');

interface Env {
  /** name → primitive type; '' when the name means different things in this method. */
  names: Map<string, string>;
  /** Methods of the same class: name → return type, only when it is void or primitive. */
  own: Map<string, string>;
}

/** The type of an expression that is one literal, one name or one call; '' when unknown. */
function typeOf(expression: string, env: Env): string {
  const e = expression.trim();
  if (/^"[^"]*"$|^'[^']*'$/.test(e)) return 'str';
  if (/^\d+$/.test(e)) return 'int';
  if (/^\d+\.\d+$/.test(e)) return 'real';
  if (/^(?:true|false)$/i.test(e)) return 'boolean';
  if (/^\d{1,2}\\\d{1,2}\\\d{4}$/.test(e)) return 'date';
  if (/^[A-Za-z_]\w*$/.test(e)) return env.names.get(e.toLowerCase()) ?? '';
  const call = /^(?:(this)\s*\.\s*|DateTimeUtil\s*::\s*)?([A-Za-z_]\w*)\s*(\()/i.exec(e);
  if (!call || closingBracketOf(e, call[0].length - 1) !== e.length - 1) return '';
  if (/^DateTimeUtil/i.test(e)) return /^(?:utcNow|getSystemDateTime)$/i.test(call[2]) ? 'utcdatetime' : '';
  if (call[1]) return env.own.get(call[2].toLowerCase()) ?? '';
  return /^systemDateGet$/i.test(call[2]) ? 'date' : '';
}

const NUMBER = /^(?:int|int64|real)$/;

/** What the compiler says about putting a value of type `from` where `to` is wanted. */
function conversion(from: string, to: string): 'error' | 'warning' | undefined {
  if (!from || !to || from === to) return undefined;
  if (from === 'void') return 'error';
  if (from === 'str') return NUMBER.test(to) || to === 'date' || to === 'utcdatetime' || to === 'container' ? 'error' : undefined;
  if (to === 'str') return NUMBER.test(from) || from === 'date' || from === 'utcdatetime' || from === 'container' ? 'error' : undefined;
  if (to === 'container' || from === 'container') return 'error';
  if (from === 'real' && (to === 'int' || to === 'int64')) return 'warning';
  if ((from === 'date' && to === 'utcdatetime') || (from === 'utcdatetime' && to === 'date')) return 'warning';
  return undefined;
}

const HOW: Array<[RegExp, string]> = [
  [/^str>(?:int)$/, 'str2Int()'], [/^str>int64$/, 'str2Int64()'], [/^str>real$/, 'str2Num()'], [/^str>date$/, 'str2Date(text, 321)'],
  [/^str>utcdatetime$/, 'DateTimeUtil::parse()'], [/^int>str$/, 'int2Str()'], [/^int64>str$/, 'int642Str()'],
  [/^real>str$/, 'num2Str(value, 0, 2, 1, 0)'], [/^date>str$/, 'date2Str() or strFmt("%1", value)'], [/^utcdatetime>str$/, 'DateTimeUtil::toStr()'],
  [/^real>int/, 'real2Int does not exist; write any2Int(value) or use trunc(), round() or decRound()'],
  [/^date>utcdatetime$/, 'DateTimeUtil::newDateTime(value, 0)'], [/^utcdatetime>date$/, 'DateTimeUtil::date()'],
];

const how = (from: string, to: string): string => {
  const text = HOW.find(([re]) => re.test(`${from}>${to}`))?.[1];
  return text ? ` Convert it: ${text}.` : '';
};

function environment(method: XppMethod, statements: XppStatement[], own: Map<string, string>): Env {
  const names = new Map<string, string>();
  const add = (name: string, type: string): void => {
    const key = name.toLowerCase();
    const t = PRIMITIVE.test(plain(type)) ? plain(type) : '';
    names.set(key, names.has(key) && names.get(key) !== t ? '' : t);
  };
  for (const p of method.params ?? []) add(p.name, p.type);
  for (const s of everyStatement(statements)) {
    if (s.kind === 'declaration') for (const n of s.names) add(n.name, s.type);
    // `int values[10]` is an array, and the parameters of a local function hide the outer names.
    else if (s.kind === 'function') for (const p of splitTopLevel(s.params)) {
      const m = /([A-Za-z_]\w*)\s*(?:=.*)?$/.exec(p);
      if (m) names.set(m[1].toLowerCase(), '');
    }
  }
  for (const m of method.body.matchAll(/(?<![\w.])[A-Za-z_]\w*\s+([A-Za-z_]\w*)\s*\[/g)) names.set(m[1].toLowerCase(), '');
  return { names, own };
}

function checkAssignments(statements: XppStatement[], env: Env, at: number, report: Report): void {
  const judge = (offset: number, name: string, to: string, value: string): void => {
    const from = typeOf(value, env);
    // var takes any type, but not "no value at all".
    if (from === 'void') {
      report('TYP003', offset, `${value.trim()} returns nothing, so it cannot be assigned to ${name}: call it as a statement, or let it return a value.`);
      return;
    }
    const verdict = conversion(from, to);
    if (verdict === 'error') {
      report('TYP003', offset, `${name} is ${to}, and ${value.trim().replace(/\s+/g, ' ')} is ${from}: "Cannot implicitly convert".${how(from, to)}`);
    } else if (verdict) {
      report('TYP004', offset, `${name} is ${to}, and the value is ${from}: the compiler warns, because ${from === 'real' ? 'the decimals are lost' : 'this conversion is not supported'}.${how(from, to)}`, 'warning');
    }
  };
  for (const s of everyStatement(statements)) {
    if (s.kind === 'declaration') {
      const to = PRIMITIVE.test(plain(s.type)) ? plain(s.type) : '';
      for (const n of s.names) if (n.value && env.names.get(n.name.toLowerCase()) === to) judge(at + n.offset, n.name, to, n.value);
    } else if (s.kind === 'other') {
      const m = /^\s*([A-Za-z_]\w*)\s*=(?!=)([\s\S]*)$/.exec(s.text);
      if (m) judge(at + s.offset, m[1], env.names.get(m[1].toLowerCase()) ?? '', m[2]);
      const list = /^\s*\[[^\]]*\]\s*=(?!=)([\s\S]*)$/.exec(s.text);
      const from = list ? typeOf(list[1], env) : '';
      if (from && from !== 'container') report('TYP003', at + s.offset, `[a, b] = … takes a container apart, and this value is ${from}.`);
    }
  }
}

const OPERATOR = /==|!=|<=|>=|<|>|\+(?![+=])|\blike\b/gi;
/** One literal or one name next to the operator, with nothing further out that would bind it first. */
const LEFT = /(?:^|[(,=?;{}]|&&|\|\||\breturn)\s*("[^"]*"|'[^']*'|[A-Za-z_]\w*|\d+(?:\.\d+)?)\s*$/i;
const RIGHT = /^\s*("[^"]*"|'[^']*'|[A-Za-z_]\w*|\d+(?:\.\d+)?)\s*(?:$|[);,?:]|&&|\|\|)/;
/** Text looked at on each side: enough for a literal and a name. */
const REACH = 200;

function checkOperators(method: XppMethod, env: Env, report: Report): void {
  const at = method.bodyOffset + 1;
  for (const m of method.body.matchAll(OPERATOR)) {
    const before = LEFT.exec(method.body.slice(Math.max(0, m.index - REACH), m.index));
    if (!before) continue;
    const after = RIGHT.exec(method.body.slice(m.index + m[0].length, m.index + m[0].length + REACH));
    if (!after) continue;
    const [left, right] = [typeOf(before[1], env), typeOf(after[1], env)];
    if (!left || !right || left === 'void' || right === 'void') continue;
    const op = m[0].toLowerCase();
    const mixed = left !== right && (left === 'str' || right === 'str') && (NUMBER.test(left) || NUMBER.test(right));
    const wrong = op === 'like' ? left !== 'str' || right !== 'str' : mixed;
    if (!wrong) continue;
    report('TYP003', at + m.index, `"${op}" does not work on ${left} and ${right}` + (op === 'like'
      ? ': like compares strings only.'
      : `: X++ converts neither side by itself.${how(NUMBER.test(left) ? left : right, 'str')} strFmt("%1", …) takes any type.`));
  }
  for (const m of method.body.matchAll(/[=(,]\s*-\s*(?:"[^"]*"|'[^']*')/g)) {
    report('TYP003', at + m.index, 'The unary minus works on numbers only, and this is a string.');
  }
  for (const m of method.body.matchAll(/(?<![\w.])(?:\d+|"[^"]*"|'[^']*')\s+(is|as)\s+[A-Za-z_]\w*/gi)) {
    report('TYP003', at + m.index, `Left of "${m[1]}" stands an object: a table, class or form, not a value.`);
  }
  for (const m of method.body.matchAll(/\/\s*0(?![\w.])/g)) {
    report('TYP004', at + m.index, 'This divides by the constant 0, which fails at run time.', 'warning');
  }
  for (const m of method.body.matchAll(/(?<![\w.:])catch\s*\(\s*([A-Za-z_]\w*)\s*::\s*\w+\s*[),]/gi)) {
    if (/^Exception$/i.test(m[1])) continue;
    report('TYP003', at + m.index, `catch takes a value of the enum Exception, such as Exception::Error, or a .NET exception variable; ${m[1]} is neither.`);
  }
  for (const m of method.body.matchAll(/(?<![\w.:])changecompany\s*\(\s*\d+\s*\)/gi)) {
    report('TYP003', at + m.index, 'changecompany takes the ID of a company as a string: changecompany(\'USMF\').');
  }
  for (const m of method.body.matchAll(/(?<![\w.:])crosscompany\s*:\s*(?:"[^"]*"|'[^']*'|\d+)/gi)) {
    report('TYP003', at + m.index, 'crosscompany takes a container variable with the companies: container companies = [\'USMF\', \'DEMF\']; select crosscompany : companies ….');
  }
}

function checkCases(method: XppMethod, env: Env, report: Report): void {
  for (const m of method.body.matchAll(/(?<![\w.:])switch\s*\(\s*([A-Za-z_]\w*)\s*\)\s*(\{)/gi)) {
    const type = typeOf(m[1], env);
    if (!type) continue;
    const open = m.index + m[0].length - 1;
    const close = closingBracketOf(method.body, open);
    if (close < 0 || method.body.slice(open, close).includes('#')) continue;
    for (const label of caseLabels(method.body, open, close)) {
      const wrong = splitTopLevel(label.text).find(item => {
        const t = typeOf(item, env);
        return t !== '' && (t === 'str') !== (type === 'str') && (NUMBER.test(t) || t === 'str') && (NUMBER.test(type) || type === 'str');
      });
      if (!wrong) continue;
      report('TYP003', method.bodyOffset + 1 + label.offset, `The switch is on ${m[1]}, which is ${type}, and this case is ${typeOf(wrong, env)}.`);
      break;
    }
  }
}

export function checkTypes(members: XppMembers, report: Report): void {
  for (const { method, owner } of methodsWithOwner(members)) {
    if (!method.body.trim()) continue;
    const statements = statementsOf(method);
    if (!statements) continue;
    const own = new Map<string, string>();
    // Without a base class nothing else can answer to this.name(); an extension method could not hide it either.
    if (owner) for (const m of owner.methods) own.set(m.name.toLowerCase(), /^void$/i.test(m.returnType) ? 'void' : '');
    const env = environment(method, statements, own);
    checkAssignments(statements, env, method.bodyOffset + 1, report);
    checkOperators(method, env, report);
    checkCases(method, env, report);
  }
}
