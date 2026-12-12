/**
 * Type errors in operands that read like valid X++, decided from the local
 * declarations of one method only. Each shape below was rejected by xppc
 * 7.0.8358.21 (platform 10.0.2919.42), and Microsoft's shipped code, which all
 * compiles, has none of them, so the rule is an error: reporting it saves a
 * build round trip.
 *
 *   TYP001  utcdatetime + int (either order), or date + date
 *
 * An object in a container (TYP003 in the proposal) is not here: shipped code puts
 * X++ and .NET objects in container literals (EInvoice_IT, WHSTests) and compiles.
 *
 * Only names declared in the same method with one type count. A parameter, a
 * class member, a field or anything declared twice with different types is left
 * alone: without the declaration in view the type is a guess, and a guess is not
 * an error.
 */
import { maskXpp } from '../../utils/xppLexer.js';
import type { ValidationViolation } from './validateXpp.js';

const LEARN_REF = 'https://learn.microsoft.com/dynamics365/fin-ops-core/dev-itpro/dev-ref/';

function lineNumber(code: string, index: number): number {
  return code.slice(0, index).split('\n').length;
}

/**
 * Method bodies of masked source with their offsets: the top-level brace blocks,
 * or the members of a class/interface block when a whole class is given.
 */
function methodBodies(masked: string, base = 0): Array<{ text: string; offset: number }> {
  const out: Array<{ text: string; offset: number }> = [];
  let depth = 0;
  let start = -1;
  let headerStart = 0;
  for (let i = 0; i < masked.length; i++) {
    const ch = masked[i];
    if (ch === '{') {
      if (depth === 0) start = i;
      depth++;
    } else if (ch === '}' && depth > 0) {
      depth--;
      if (depth > 0) continue;
      const header = masked.slice(headerStart, start);
      const inner = masked.slice(start + 1, i);
      if (/\b(?:class|interface)\s+[A-Za-z_]\w*/i.test(header) && inner.includes('{')) {
        out.push(...methodBodies(inner, base + start + 1));
      } else {
        // The header holds the parameter list: parameters are declarations too.
        out.push({ text: masked.slice(headerStart, i + 1), offset: base + headerStart });
      }
      headerStart = i + 1;
    }
  }
  if (out.length === 0) out.push({ text: masked, offset: base });
  return out;
}

/** Words that can sit where a type sits in `Type name` and declare nothing. */
const NOT_A_TYPE = new Set([
  'return', 'new', 'case', 'else', 'next', 'select', 'join', 'from', 'where', 'in', 'like',
  'is', 'as', 'throw', 'print', 'void', 'public', 'private', 'protected', 'static', 'final',
  'internal', 'display', 'edit', 'server', 'client', 'const', 'readonly', 'var', 'delete_from',
  'update_recordset', 'insert_recordset', 'outer', 'exists', 'notexists', 'by', 'asc', 'desc',
]);

/**
 * name → declared type (lower case) for every name declared exactly once, or always
 * with the same type, in `text`. A name declared with two types maps to ''.
 */
function localTypes(text: string): Map<string, string> {
  const types = new Map<string, string>();
  const re = /(?<![.\w])([A-Za-z_][\w.]*)(\s*\[\s*\d*\s*\])?\s+([A-Za-z_]\w*)\s*(?=[;,=)])(?!==)/g;
  for (const m of text.matchAll(re)) {
    const type = m[1].toLowerCase();
    if (NOT_A_TYPE.has(type) || m[2]) continue;
    const name = m[3].toLowerCase();
    const seen = types.get(name);
    if (seen === undefined) types.set(name, type);
    else if (seen !== type) types.set(name, '');
  }
  return types;
}

/** A bare operand: not a field access, call, array element or part of a dotted name. */
const OPERAND = String.raw`(?<![.\w#@$])([A-Za-z_]\w*|\d+)(?![\w.(\[])`;

/**
 * TYP001 — `utcdatetime + int` (either order) and `date + date`.
 *
 * A utcdatetime has no arithmetic with plain numbers: add seconds, days or months
 * with DateTimeUtil::addSeconds/addDays/addMonths. Two dates do not add (date -
 * date gives the days between them and is fine; date + int is fine).
 * `utcdatetime - int` is very likely the same error but was not probed, so it
 * is not reported.
 */
export function checkDateArithmetic(code: string): ValidationViolation[] {
  const masked = maskXpp(code);
  if (!/\b(?:utcdatetime|date)\b/i.test(masked)) return [];
  const violations: ValidationViolation[] = [];
  const re = new RegExp(`${OPERAND}\\s*([+-])(?![+=-])\\s*${OPERAND}`, 'g');
  for (const body of methodBodies(masked)) {
    const types = localTypes(body.text);
    if (![...types.values()].some(t => t === 'utcdatetime' || t === 'date')) continue;
    const typeOf = (operand: string): string =>
      /^\d+$/.test(operand) ? 'int' : (types.get(operand.toLowerCase()) ?? '');
    // Overlapping pairs (a + b + c) are read with a lookahead loop.
    for (let i = 0; i < body.text.length; ) {
      re.lastIndex = i;
      const m = re.exec(body.text);
      if (!m) break;
      i = m.index + 1;
      const [left, op, right] = [m[1], m[2], m[3]];
      const lt = typeOf(left);
      const rt = typeOf(right);
      let problem = '';
      const isInt = (t: string) => t === 'int' || t === 'int64';
      if (op === '+' && ((lt === 'utcdatetime' && isInt(rt)) || (rt === 'utcdatetime' && isInt(lt)))) {
        problem =
          'A number cannot be added to a utcdatetime. Use DateTimeUtil::addSeconds, addMinutes, addHours, ' +
          'addDays or addMonths. ';
      } else if (op === '+' && lt === 'date' && rt === 'date') {
        problem =
          'Two dates cannot be added. date - date gives the number of days between them, and date + int ' +
          'moves a date by days. ';
      }
      if (!problem) continue;
      const at = body.offset + m.index;
      violations.push({
        rule: 'TYP001',
        severity: 'error',
        line: lineNumber(code, at),
        excerpt: code.slice(at, at + m[0].length).replace(/\s+/g, ' '),
        fix: `${problem}xppc rejects this expression. See ${LEARN_REF}xpp-data-primitive.`,
      });
    }
  }
  return violations;
}
