/**
 * Where the fields end and a method starts, in the text between two blocks of a class body.
 *
 * Read by statement, not by line. The line rule kept a line as a field only when it ended in
 * ';' and held no '(', and dropped the rest without a word: `const str X = '(none)';`,
 * `Map m = new Map(…);`, `int x; // why`, a declaration on two lines, every comment above a
 * field. The create reported success and the build said 'X' is not declared.
 */

/** Blank macro directives, so their braces and semicolons are no X++; the length stays. */
export function maskMacros(masked: string): string {
  return masked
    .replace(/^[ \t]*#localmacro\b[\s\S]*?#endmacro\b[^\n]*/gim, m => m.replace(/[^\n]/g, '\u0001'))
    .replace(/^[ \t]*#[^\n]*/gm, m => '\u0001'.repeat(m.length));
}

/**
 * Length of the part of `masked` (maskXpp + maskMacros) that belongs to the class itself: up to
 * the last ';' outside brackets or the last macro directive, with a comment behind it on the
 * same line. What follows is the documentation, attributes and signature of the next method.
 */
export function memberLength(source: string, masked: string): number {
  let end = 0;
  let depth = 0;
  for (let i = 0; i < masked.length; i++) {
    const c = masked[i];
    if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    else if (c === '\u0001' || (c === ';' && depth <= 0)) end = i + 1;
  }
  if (end === 0) return 0;
  const eol = masked.indexOf('\n', end);
  const stop = eol === -1 ? masked.length : eol;
  // Only a comment there: blank in the masked copy. It explains the field, not the method.
  return /^[ \t\r/*]*$/.test(masked.slice(end, stop)) && source.slice(end, stop).trim() ? stop : end;
}

/** `text` without its blank ends, its common indentation replaced by `indent`. */
export function reindentMembers(text: string, indent = '    '): string {
  const lines = text.replace(/\r\n/g, '\n').replace(/^(?:[ \t]*\n)+/, '').trimEnd().split('\n');
  const widths = lines.filter(l => l.trim()).map(l => /^[ \t]*/.exec(l)![0].length);
  const common = Math.min(...widths);
  return lines.map(l => (l.trim() ? indent + l.slice(common).trimEnd() : '')).join('\n');
}
