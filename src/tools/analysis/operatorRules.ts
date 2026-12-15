/**
 * Operators carried over from C#, Java or JavaScript that X++ does not have in
 * that form. Both shapes below were rejected by xppc 7.0.8358.21 (platform
 * 10.0.2919.42), and Microsoft's shipped code, which all compiles, has none of
 * them, so the rule is an error: reporting it saves a build round trip.
 *
 *   OP002  `%` or `%=` (X++ writes mod), and `++`/`--` used as a value inside an
 *          expression (in X++ they are statements only)
 */
import { maskXpp } from '../../utils/xppLexer.js';
import type { ValidationViolation } from './validateXpp.js';

const LEARN_REF = 'https://learn.microsoft.com/dynamics365/fin-ops-core/dev-itpro/dev-ref/';

function lineNumber(code: string, index: number): number {
  return code.slice(0, index).split('\n').length;
}

/**
 * Blank the regions where `%` is macro syntax rather than an operator: #define
 * lines and #localmacro/#globalmacro … #endmacro bodies, whose %1, %2 are the
 * macro's parameters. Length and newlines are kept, so offsets stay valid.
 */
function blankMacroText(masked: string): string {
  const blank = (s: string) => s.replace(/[^\n]/g, ' ');
  return masked
    .replace(/#(?:localmacro|globalmacro|macro)\b[\s\S]*?(?:#endmacro\b|$)/gi, blank)
    .replace(/^[ \t]*#define\b.*$/gim, blank);
}

/** Start of the operand that ends just before `end` (identifier, member access, index). */
function operandStartBefore(text: string, end: number): number {
  let i = end;
  for (;;) {
    while (i > 0 && /\s/.test(text[i - 1])) i--;
    if (text[i - 1] === ']' || text[i - 1] === ')') {
      const close = text[i - 1];
      const open = close === ']' ? '[' : '(';
      let depth = 0;
      for (i--; i >= 0; i--) {
        if (text[i] === close) depth++;
        else if (text[i] === open && --depth === 0) break;
      }
      continue;
    }
    const before = i;
    while (i > 0 && /\w/.test(text[i - 1])) i--;
    if (i === before) return i;
    let j = i;
    while (j > 0 && /\s/.test(text[j - 1])) j--;
    if (text[j - 1] === '.') { i = j - 1; continue; }
    return i;
  }
}

/** End of the operand that starts at `start` (identifier, member access, index). */
function operandEndAfter(text: string, start: number): number {
  let i = start;
  for (;;) {
    while (i < text.length && /\s/.test(text[i])) i++;
    const before = i;
    while (i < text.length && /\w/.test(text[i])) i++;
    if (i === before) return before;
    while (i < text.length && /\s/.test(text[i])) i++;
    if (text[i] === '[') {
      let depth = 0;
      for (; i < text.length; i++) {
        if (text[i] === '[') depth++;
        else if (text[i] === ']' && --depth === 0) { i++; break; }
      }
    }
    let j = i;
    while (j < text.length && /\s/.test(text[j])) j++;
    if (text[j] === '.') { i = j + 1; continue; }
    return i;
  }
}

/** Is offset `at` inside the parentheses of a for (…) header? */
function insideForHeader(text: string, at: number): boolean {
  let depth = 0;
  for (let i = at - 1; i >= 0; i--) {
    const ch = text[i];
    if (ch === ')') depth++;
    else if (ch === '(') {
      if (depth > 0) { depth--; continue; }
      return /\bfor\s*$/i.test(text.slice(Math.max(0, i - 10), i));
    } else if ((ch === '{' || ch === '}') && depth === 0) return false;
  }
  return false;
}

/**
 * Does the `++`/`--` whose operand spans [from, to) stand as a whole statement?
 * It does when it is bounded by statement edges — `;`, `{`, `}`, the `)` of an
 * if/while header, `else`, `do`, a case label — or sits in the clauses of a for
 * header.
 */
function isStatement(text: string, from: number, to: number): boolean {
  let b = from;
  while (b > 0 && /\s/.test(text[b - 1])) b--;
  let a = to;
  while (a < text.length && /\s/.test(text[a])) a++;
  const prev = b > 0 ? text[b - 1] : '';
  const next = a < text.length ? text[a] : '';
  if (insideForHeader(text, from)) return /^[;(,]$/.test(prev) && /^[;),]$/.test(next);
  if (next !== ';' && next !== '') return false;
  if (prev === '' || prev === ';' || prev === '{' || prev === '}' || prev === ':') return true;
  if (/\b(?:else|do)$/i.test(text.slice(Math.max(0, b - 4), b))) return true;
  if (prev === ')') {
    // The ) must close an if/while/for header: find its ( and read the keyword before it.
    let depth = 0;
    for (let i = b - 1; i >= 0; i--) {
      if (text[i] === ')') depth++;
      else if (text[i] === '(' && --depth === 0) {
        return /\b(?:if|while|for)\s*$/i.test(text.slice(Math.max(0, i - 8), i));
      }
    }
  }
  return false;
}

/**
 * OP002 — `%` / `%=`, and `++`/`--` used as a value.
 *
 * X++ spells the remainder `mod` (and integer division `div`): `%` is "Invalid
 * token '%'" and there is no `%=`. `++` and `--` exist only as statements
 * (`i++;`, `++i;`, the step of a for header), so `x = y++`, `f(y++)` and
 * `if (i++ > 3)` do not compile. A `%` followed by a digit is macro-parameter
 * syntax (%1) and is never reported; neither is anything in a #define line or a
 * macro body.
 */
export function checkOperators(code: string): ValidationViolation[] {
  // The masker keeps comment delimiters: blank them so `// note` before `i++;` is not an edge.
  const masked = blankMacroText(maskXpp(code)).replace(/\/\/|\/\*|\*\//g, '  ');
  const violations: ValidationViolation[] = [];

  for (const m of masked.matchAll(/%(=?)(?!\d)/g)) {
    const at = m.index ?? 0;
    // A binary operator: something that ends an operand comes before it.
    if (!/[\w)\]]\s*$/.test(masked.slice(Math.max(0, at - 40), at))) continue;
    violations.push({
      rule: 'OP002',
      severity: 'error',
      line: lineNumber(code, at),
      excerpt: code.slice(Math.max(0, at - 20), at + 20).split('\n').find(l => l.includes('%'))?.trim() ?? `%${m[1]}`,
      fix:
        (m[1]
          ? 'X++ has no %= operator ("Invalid token \'%\'"). Write x = x mod y. '
          : 'X++ has no % operator ("Invalid token \'%\'"). The remainder is mod (12 mod 7 == 5), and integer ' +
            'division is div. ') + `See ${LEARN_REF}xpp-operators#arithmetic-operators.`,
    });
  }

  for (const m of masked.matchAll(/\+\+|--/g)) {
    const at = m.index ?? 0;
    // Postfix when an operand ends right before it, prefix otherwise.
    const lead = masked.slice(Math.max(0, at - 40), at);
    const postfix = /[\w\]]\s*$/.test(lead) && !/\b(?:return|else|do|case)\s*$/i.test(lead);
    const from = postfix ? operandStartBefore(masked, at) : at;
    const to = postfix ? at + 2 : operandEndAfter(masked, at + 2);
    if (!postfix && to === at + 2) continue; // not an increment at all (e.g. `- -1`)
    if (isStatement(masked, from, to)) continue;
    violations.push({
      rule: 'OP002',
      severity: 'error',
      line: lineNumber(code, at),
      excerpt: code.slice(from, to).replace(/\s+/g, ''),
      fix:
        `${m[0]} is a statement in X++, not an operator that returns a value: "x = y${m[0]}", "f(y${m[0]})" and ` +
        `a ${m[0]} inside a condition do not compile. Put it on its own line (y${m[0]};) before or after the ` +
        `expression that uses the value. See ${LEARN_REF}xpp-cs-comparison#comparison-operators.`,
    });
  }
  return violations;
}
