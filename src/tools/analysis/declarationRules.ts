/**
 * Declaration forms that read like valid X++ and do not compile. Both shapes
 * below were rejected by xppc 7.0.8358.21 (platform 10.0.2919.42), and
 * Microsoft's shipped code, which all compiles, has none of them, so the rule is
 * an error: reporting it saves a build round trip.
 *
 *   VAR001  `var` declared without a value; `const` initialised from a method call
 *
 * A local redeclared in a nested block ("would give a different meaning to 'i'")
 * is a compile error too, but it is left to the compiler: it needs scope, which
 * this regex-based validator does not model (docs/BACKLOG.md, DECL001).
 */
import { maskXpp } from '../../utils/xppLexer.js';
import type { ValidationViolation } from './validateXpp.js';

const LEARN_VARIABLES =
  'https://learn.microsoft.com/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-variables-data-types';

function lineNumber(code: string, index: number): number {
  return code.slice(0, index).split('\n').length;
}

/** The initializer that starts at `from`, up to the `;` or top-level `,` that ends it. */
function initializerFrom(masked: string, from: number): string {
  let depth = 0;
  for (let i = from; i < masked.length; i++) {
    const ch = masked[i];
    if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth--;
    else if ((ch === ';' || (ch === ',' && depth === 0)) && depth <= 0) return masked.slice(from, i);
    else if (ch === '{' || ch === '}') return masked.slice(from, i);
  }
  return masked.slice(from);
}

/**
 * VAR001 — `var x;` (or `var x, y;`), and `const T x = <method call>`.
 *
 * var infers the type from the initializer, so it cannot be declared without
 * one. A const needs a constant expression: a static or instance method call, or
 * a new, is evaluated at run time and is rejected (use readonly, or a plain
 * local). Global and intrinsic functions in a const initializer are not checked:
 * the probe covered method calls only. Nor is a call nested inside a larger
 * initializer: shipped code has `const container c = [a, obj.m()];` in a method,
 * and it compiles.
 */
export function checkVarAndConstDeclarations(code: string): ValidationViolation[] {
  const masked = maskXpp(code);
  if (!/\b(?:var|const)\b/i.test(masked)) return [];
  const violations: ValidationViolation[] = [];

  // `var name;` or `var name,` — a declaration with nothing to infer the type from.
  for (const m of masked.matchAll(/(?<![.\w])var\s+([A-Za-z_]\w*)\s*([;,])/gi)) {
    violations.push({
      rule: 'VAR001',
      severity: 'error',
      line: lineNumber(code, m.index ?? 0),
      excerpt: `var ${m[1]}${m[2]}`,
      fix:
        `var takes its type from the value it is declared with, so "var ${m[1]};" does not compile. ` +
        `Give it a value (var ${m[1]} = …;) or declare the type. See ${LEARN_VARIABLES}#var.`,
    });
  }

  // `const Type name = initializer` — class level or local.
  for (const m of masked.matchAll(/(?<![.\w])const\s+[A-Za-z_][\w.]*\s+([A-Za-z_]\w*)\s*=(?!=)/gi)) {
    const from = (m.index ?? 0) + m[0].length;
    const init = initializerFrom(masked, from);
    // The initializer must BE the call (`Type::m(…)`, `obj.m(…)`, `new T(…)`). A call nested in
    // a container literal is left alone: WHSTests ships `const container c = [a, obj.m(…)];`
    // inside a method, and it compiles.
    const call = /^\s*(?:new\s+[A-Za-z_][\w.]*\s*\(|[A-Za-z_]\w*(?:\s*(?:::|\.)\s*[A-Za-z_]\w*)+\s*\()/.exec(init);
    if (!call) continue;
    violations.push({
      rule: 'VAR001',
      severity: 'error',
      line: lineNumber(code, m.index ?? 0),
      excerpt: code.slice(m.index ?? 0, from + init.length).replace(/\s+/g, ' ').trim().slice(0, 120),
      fix:
        `A const needs a constant expression, and ${m[1]} is initialised by a method call, which runs at run ` +
        'time: xppc rejects it. Use a readonly field (set where declared or in new()), or a plain local. ' +
        `See ${LEARN_VARIABLES}#constants-read-only-variables-and-macros.`,
    });
  }
  return violations;
}
