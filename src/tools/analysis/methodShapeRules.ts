/**
 * Method headers the compiler rejects, or stopped accepting in a newer version.
 *
 *   INT002  an abstract method or a delegate that ends with ";" instead of an empty body
 *   MOD001  the client or server modifier on a method
 *
 * xppc 7.0.7996.33 stops at INT002 with a fatal "'{' expected", so the rest of the class is
 * not compiled either. MOD001 is a warning on that version ("The 'Server' keyword has been
 * deprecated, please remove it from the method definition") and an error from 10.0.50 on:
 * https://learn.microsoft.com/dynamics365/fin-ops-core/fin-ops/get-started/whats-new-platform-updates-10-0-50
 */
import { maskXpp } from '../../utils/xppLexer.js';
import type { ValidationViolation } from './validateXpp.js';

const MODIFIERS = '(?:public|protected|private|internal|static|final|abstract|delegate|display|edit|client|server)';

/** A method header at the start of a line: its modifiers, its name and the parenthesis. */
const HEADER = new RegExp(
  `^[ \\t]*((?:${MODIFIERS}[ \\t]+)+)[A-Za-z_][\\w.]*(?:[ \\t]+\\d+)?(?:\\[\\])?[ \\t]+([A-Za-z_]\\w*)[ \\t]*\\(`,
  'gim',
);

function lineNumber(code: string, index: number): number {
  return code.slice(0, index).split('\n').length;
}

/** Offset after the `)` that closes the `(` before `from`, or -1. */
function afterParameterList(masked: string, from: number): number {
  let depth = 1;
  for (let i = from; i < masked.length; i++) {
    if (masked[i] === '(') depth++;
    else if (masked[i] === ')' && --depth === 0) return i + 1;
  }
  return -1;
}

export function checkMethodHeaders(code: string): ValidationViolation[] {
  const masked = maskXpp(code);
  const isInterface = /\binterface\s+[A-Za-z_]/i.test(masked);   // INT001 covers those
  const violations: ValidationViolation[] = [];
  for (const m of masked.matchAll(HEADER)) {
    const modifiers = m[1].toLowerCase().trim().split(/\s+/);
    const line = lineNumber(code, m.index + m[0].search(/\S/));
    const excerpt = code.split('\n')[line - 1]?.trim() ?? m[2];

    const removed = modifiers.filter(w => w === 'client' || w === 'server');
    if (removed.length) {
      violations.push({
        rule: 'MOD001',
        severity: 'warning',
        line,
        excerpt,
        fix: `Remove "${removed.join(' ')}" from ${m[2]}(): all X++ runs on the server. The compiler ` +
          'warns about the modifier in 10.0.48 and 10.0.49 and rejects it from 10.0.50 on.',
      });
    }

    const kind = modifiers.includes('abstract') ? 'abstract method' : modifiers.includes('delegate') ? 'delegate' : undefined;
    if (!kind || isInterface) continue;
    const after = afterParameterList(masked, m.index + m[0].length);
    if (after < 0 || !/^\s*;/.test(masked.slice(after))) continue;
    violations.push({
      rule: 'INT002',
      severity: 'error',
      line,
      excerpt,
      fix: `An X++ ${kind} has an empty body, not a semicolon: write "{ }" after the parameter list of ` +
        `${m[2]}(). With ";" the compiler stops with "'{' expected" and the class is not compiled.`,
    });
  }
  return violations;
}
