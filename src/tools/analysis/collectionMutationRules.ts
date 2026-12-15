/**
 * Collections changed while they are being enumerated.
 *
 *   COL002  inside `while (en.moveNext())`, an add or remove on the collection
 *           `en` was obtained from (`list.addEnd`, `set.add`, `set.remove`,
 *           `map.remove`, …)
 *
 * An enumerator is valid only while its collection keeps its elements: Learn
 * says a Set iterator cannot be used after an add or remove, a Map iterator after
 * a remove, and that an enumerator is invalid once the item count changes. The
 * code compiles; the loop then skips elements, revisits them or stops with an
 * error, depending on the collection.
 *
 * Map.insert is not reported: Learn documents a MapIterator as staying valid
 * after an insert (warning that CIL may differ), and an insert on an existing key
 * only replaces the value. Only the same variable in the same method counts, and
 * a change that is followed by break or return (the loop ends there) is fine.
 */
import { maskXpp } from '../../utils/xppLexer.js';
import type { ValidationViolation } from './validateXpp.js';

const LEARN_COLLECTIONS =
  'https://learn.microsoft.com/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-data-collection';

function lineNumber(code: string, index: number): number {
  return code.slice(0, index).split('\n').length;
}

function closingBrace(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) return i;
  }
  return -1;
}

/** Method bodies: top-level brace blocks, or the members of a class block. */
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
 * Does the block holding offset `at` end the loop after it: a break or return at
 * that block's own level, later in the block?
 */
function leavesLoopAfter(loopBody: string, at: number): boolean {
  let depth = 0;
  for (let i = at; i < loopBody.length; i++) {
    const ch = loopBody[i];
    if (ch === '{') depth++;
    else if (ch === '}') {
      if (depth === 0) return false;
      depth--;
    } else if (depth === 0 && /^(?:break|return)\b/i.test(loopBody.slice(i, i + 7)) && /[^\w]/.test(loopBody[i - 1] ?? ' ')) {
      return true;
    }
  }
  return false;
}

/** Methods that change which elements a List, Set or Map holds. */
const MUTATORS = /^(?:addEnd|addStart|add|remove|removeAll|removeAt)$/i;

/**
 * COL002 — a collection changed inside the loop that enumerates it.
 */
export function checkCollectionChangedWhileEnumerating(code: string): ValidationViolation[] {
  const masked = maskXpp(code);
  if (!/\bgetEnumerator\s*\(/i.test(masked) || !/\bmoveNext\s*\(/i.test(masked)) return [];
  const violations: ValidationViolation[] = [];
  for (const body of methodBodies(masked)) {
    if (!/\bmoveNext\s*\(/i.test(body.text)) continue;
    for (const loop of body.text.matchAll(/\bwhile\s*\(\s*([A-Za-z_]\w*)\s*\.\s*moveNext\s*\(\s*\)\s*\)\s*\{/gi)) {
      // The collection is the one the LAST assignment before the loop took the
      // enumerator from; any other source (Set::create(…), a call chain) ends the search.
      const before = body.text.slice(0, loop.index ?? 0);
      const assigns = [...before.matchAll(new RegExp(String.raw`(?<![.\w])${loop[1]}\s*=(?!=)([^;]*);`, 'gi'))];
      const last = assigns[assigns.length - 1];
      const from = last && /^\s*([A-Za-z_]\w*)\s*\.\s*getEnumerator\s*\(\s*\)\s*$/i.exec(last[1]);
      if (!from) continue;
      const coll = from[1].toLowerCase();
      const open = (loop.index ?? 0) + loop[0].length - 1;
      const close = closingBrace(body.text, open);
      if (close < 0) continue;
      const inner = body.text.slice(open, close + 1);
      // A fresh enumerator inside the loop restarts the walk on purpose.
      if (new RegExp(String.raw`(?<![.\w])${loop[1]}\s*=(?!=)`, 'i').test(inner)) continue;
      const call = new RegExp(String.raw`(?<![.\w])(${coll})\s*\.\s*([A-Za-z_]\w*)\s*\(`, 'gi');
      for (const c of inner.matchAll(call)) {
        if (!MUTATORS.test(c[2])) continue;
        // The block that makes the change then leaves the loop (break or return):
        // the enumerator is never used again.
        if (leavesLoopAfter(inner, c.index ?? 0)) continue;
        const at = body.offset + open + (c.index ?? 0);
        violations.push({
          rule: 'COL002',
          severity: 'warning',
          line: lineNumber(code, at),
          excerpt: `${code.slice(at, at + c[0].length)}…) inside while (${loop[1]}.moveNext())`,
          fix:
            `${c[1]}.${c[2]}() changes ${c[1]} while ${loop[1]} is enumerating it. An enumerator is invalid once ` +
            'its collection gains or loses elements: the loop can skip or repeat elements, or fail. Collect the ' +
            'changes in a second collection and apply them after the loop (or, for a Map or a List, remove ' +
            `through an iterator's delete()). See ${LEARN_COLLECTIONS}.`,
        });
      }
    }
  }
  return violations;
}
