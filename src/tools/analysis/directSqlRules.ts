/**
 * Direct SQL built from strings.
 *
 *   SEL018  Statement.executeQuery / executeUpdate given SQL text that is built
 *           with + or strFmt from parts that are not literals
 *
 * The X++ select statement cannot be injected: values travel as parameters.
 * Direct SQL through the Statement class sends the string as it is, so a value
 * concatenated into it can end the statement and start another. Since platform
 * update 10.0.17 the Statement class has executeQueryWithParameters and
 * executeUpdateWithParameters, which bind values by name; Microsoft marks the
 * methods without parameters obsolete.
 *
 * Parts that are escaped (sqlLiteral, comparisonLiteral), dictionary names
 * (DbBackend::Sql, getPhysicalTableName, tableStr, fieldStr) or numbers turned
 * into text count as fixed. Warning, not error: it compiles, and a concatenated
 * variable is often a name built elsewhere rather than user input — a text scan
 * cannot tell the two apart, a reviewer can.
 */
import { maskXpp } from '../../utils/xppLexer.js';
import type { ValidationViolation } from './validateXpp.js';

const LEARN_QUERY_WITH_PARAMETERS =
  'https://learn.microsoft.com/dynamics365/fin-ops-core/dev-itpro/dev-ref/query-with-parameters';

function lineNumber(code: string, index: number): number {
  return code.slice(0, index).split('\n').length;
}

function closingParen(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '(') depth++;
    else if (text[i] === ')' && --depth === 0) return i;
  }
  return -1;
}

/** Top-level items of `text` split on `sep` (a single character), outside brackets. */
function splitTop(text: string, sep: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth--;
    else if (ch === sep && depth === 0) {
      out.push(text.slice(from, i).trim());
      from = i + 1;
    }
  }
  out.push(text.slice(from).trim());
  return out;
}

/** A string literal (content blanked by the masker), a number or a macro: fixed text. */
const FIXED_PART = /^(?:@?"[^"]*"|@?'[^']*'|-?\d+(?:\.\d+)?|#\w+(?:\([^)]*\))?)$/;

/**
 * A part that cannot carry a value into the statement: one escaped by
 * SqlSystem.sqlLiteral or SysComputedColumnBase::comparisonLiteral, a table or
 * field name from the dictionary (DbBackend::Sql, getPhysicalTableName, tableStr,
 * fieldStr), or a number turned into text. Shipped code builds most of its direct
 * SQL this way.
 */
const SAFE_PART =
  /(?:\bsqlLiteral|\bcomparisonLiteral|\bgetPhysicalTableName)\s*\(|\bDbBackend\s*::\s*Sql\b|^(?:int2str|int642str|enum2int|tableStr|fieldStr|tableId2Name|fieldId2Name)\s*\(/i;

function isFixedPart(part: string): boolean {
  return FIXED_PART.test(part) || SAFE_PART.test(part);
}

/**
 * Is the masked expression built from a part that is not fixed text? True for
 * `a + b` with a non-literal operand and for strFmt(...) with a non-literal
 * argument after the format.
 */
function builtFromVariableParts(expr: string): boolean {
  const e = expr.trim();
  const plus = splitTop(e, '+');
  if (plus.length > 1) return plus.some(p => !isFixedPart(p));
  const fmt = /^strFmt\s*\(/i.exec(e);
  if (fmt) {
    const close = closingParen(e, fmt[0].length - 1);
    if (close !== e.length - 1) return false;
    const args = splitTop(e.slice(fmt[0].length, close), ',');
    return args.slice(1).some(a => !isFixedPart(a));
  }
  return false;
}

/**
 * The method bodies of masked source with their offsets: top-level brace blocks,
 * or the members of a class block when a whole class is given.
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
        out.push({ text: masked.slice(start, i + 1), offset: base + start });
      }
      headerStart = i + 1;
    }
  }
  if (out.length === 0) out.push({ text: masked, offset: base });
  return out;
}

/**
 * SEL018 — executeQuery / executeUpdate on SQL text built from variable parts.
 *
 * Reported when the argument itself is built with + or strFmt, or is a local
 * whose assignments in the same method build it that way (`sql = 'select … ' +
 * name;`, `sql += name;`). The *WithParameters methods are not reported: they are
 * the fix.
 */
export function checkDirectSqlConcatenation(code: string): ValidationViolation[] {
  const masked = maskXpp(code);
  if (!/\.\s*execute(?:Query|Update)\s*\(/i.test(masked)) return [];
  const violations: ValidationViolation[] = [];
  for (const body of methodBodies(masked)) {
    for (const m of body.text.matchAll(/\.\s*(execute(?:Query|Update))\s*\(/gi)) {
      const open = (m.index ?? 0) + m[0].length - 1;
      const close = closingParen(body.text, open);
      if (close < 0) continue;
      const args = splitTop(body.text.slice(open + 1, close), ',');
      if (args.length !== 1 || !args[0]) continue; // form data source executeQuery(), other APIs
      const arg = args[0];
      let built = builtFromVariableParts(arg);
      if (!built && /^[A-Za-z_]\w*$/.test(arg)) {
        // A local: read what it is assigned in this method.
        const assign = new RegExp(String.raw`(?<![.\w])${arg}\s*(\+?=)(?!=)`, 'gi');
        for (const a of body.text.matchAll(assign)) {
          const from = (a.index ?? 0) + a[0].length;
          const end = body.text.indexOf(';', from);
          const rhs = body.text.slice(from, end < 0 ? body.text.length : end);
          if (a[1] === '+=' ? !isFixedPart(rhs.trim()) : builtFromVariableParts(rhs)) {
            built = true;
            break;
          }
        }
      }
      if (!built) continue;
      const at = body.offset + (m.index ?? 0) + 1;
      violations.push({
        rule: 'SEL018',
        severity: 'warning',
        line: lineNumber(code, at),
        excerpt: code.slice(at, body.offset + close + 1).replace(/\s+/g, ' ').trim().slice(0, 120),
        fix:
          `${m[1]} sends this SQL text to the database as it is, and the text is built from variable parts: ` +
          'a value concatenated into it can end the statement and run another (SQL injection). Put @names in ' +
          `the SQL and pass the values in a Map to ${m[1]}WithParameters. Table and field names from the ` +
          'dictionary are not user input, so when only those are concatenated the risk is low. Prefer a ' +
          `select statement, a query or a view where one will do. See ${LEARN_QUERY_WITH_PARAMETERS}.`,
      });
    }
  }
  return violations;
}
