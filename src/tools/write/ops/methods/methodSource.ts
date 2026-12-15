/**
 * Structural scans of X++ method source: how many top-level methods a payload
 * holds, splitting it into them, and the name of a method from its signature.
 *
 * Moved unchanged from modifyD365File.ts with the method operations. The
 * dispatcher still uses them for its pre-steps and read-back, and re-exports them.
 */

import { scanXpp } from '../../../../utils/xppLexer.js';

/** X++ source with comments and string-literal content blanked, so their braces
 *  and parens don't skew structural scans. Built on the shared lexer (maskXpp's
 *  scan): this used to be its own scanner that knew only double-quoted strings,
 *  so the '{' in strScan(message, '{4:', ...) opened a block and add-method
 *  merged every method after it into one. Unlike maskXpp, the `//` of a line
 *  comment is blanked too, so `public void a() // note` still ends in ')'.
 *  Same length as the source, so offsets address the original. */
function maskXppForStructure(s: string): string {
  const { masked, spans } = scanXpp(s);
  const out = masked.split('');
  for (const span of spans) {
    if (span.kind === 'line-comment') out[span.start] = out[span.start + 1] = ' ';
  }
  return out.join('');
}

/** Count top-level X++ method bodies: a `{` opened at brace-depth 0 immediately
 *  after a `)` (a method signature). Nested blocks (if/for/switch) are inside the
 *  body (depth > 0) and a class wrapper opens after an identifier, so neither is
 *  miscounted. */
export function countTopLevelMethodBodies(source: string): number {
  const cleaned = maskXppForStructure(source);
  let depth = 0;
  let count = 0;
  let prevSignificant = '';
  for (const ch of cleaned) {
    if (ch === '{') {
      if (depth === 0 && prevSignificant === ')') count++;
      depth++;
    } else if (ch === '}') {
      if (depth > 0) depth--;
    }
    if (!/\s/.test(ch)) prevSignificant = ch;
  }
  return count;
}

/** Split a source string containing one or more top-level X++ methods into the
 *  individual method sources (each including any leading doc comments / attributes
 *  and its full body). Mirrors countTopLevelMethodBodies' brace/comment/string
 *  handling. Used to let add-method accept several methods in one call and add them
 *  one <Method> at a time. */
export function splitTopLevelMethodBodies(source: string): string[] {
  const s = source;
  // Braces are read from the masked copy, the slices are cut from the original.
  const masked = maskXppForStructure(s);
  const methods: string[] = [];
  let depth = 0;
  let methodStart = -1;
  for (let i = 0; i < s.length; i++) {
    // Start a method slice at the first significant char (incl. leading /// doc
    // comments and [Attribute] blocks) after the previous method closed. Checked
    // on the original, where a comment is not blank.
    if (methodStart === -1 && !/\s/.test(s[i])) methodStart = i;

    const ch = masked[i];
    if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      if (depth > 0) depth--;
      if (depth === 0 && methodStart !== -1) {
        methods.push(s.slice(methodStart, i + 1).trim());
        methodStart = -1;
      }
    }
  }
  // Trailing brace-less content (e.g. an interface/abstract method declaration).
  if (methodStart !== -1) {
    const tail = s.slice(methodStart).trim();
    if (tail) methods.push(tail);
  }
  return methods.filter(Boolean);
}

/**
 * Reject an add-method payload that contains more than one method. Each add-method
 * call emits a single <Method>; passing two methods drops the second outside the
 * class scope and yields invalid X++ ("Unexpected token 'public' specified outside
 * the scope of any class or model element"). Splitting into separate calls is the fix.
 */
export function assertSingleMethodSource(source: string | undefined): void {
  if (!source) return;
  const count = countTopLevelMethodBodies(source);
  if (count > 1) {
    throw new Error(
      `⛔ add-method expects exactly ONE method, but ${count} method bodies were detected in the source.\n\n` +
      `Each add-method call adds a single <Method> element. Passing multiple methods puts all but ` +
      `the first OUTSIDE the class scope, producing invalid X++ ("Unexpected token 'public' specified ` +
      `outside the scope of any class or model element").\n\n` +
      `Add each method with its own add-method call — one method per call.`
    );
  }
}

/**
 * Derive the method name from a full X++ method source: the identifier immediately
 * before the first '(' of the signature, after stripping comments, strings and
 * attribute blocks (e.g. [ExtensionOf(...)]). Lets add-method callers omit methodName
 * when they already pass the complete source (e.g. "public static X find(...)").
 * Returns null when no signature can be found.
 */
export function extractMethodNameFromSource(source: string | undefined): string | null {
  if (!source) return null;
  const cleaned = maskXppForStructure(source).replace(/\[[^\]]*\]/g, ' ');
  const m = cleaned.match(/\b([A-Za-z_]\w*)\s*\(/);
  return m ? m[1] : null;
}
