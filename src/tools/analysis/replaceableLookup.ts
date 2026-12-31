/**
 * Is a class or table method [Replaceable]? COC004 asks, because the compiler does
 * not enforce an unconditional `next` in a wrapper of a Replaceable method
 * (https://learn.microsoft.com/dynamics365/fin-ops-core/dev-itpro/extensibility/method-wrapping-coc).
 *
 * The answer comes from the symbol index: the method's source on the type or the
 * nearest ancestor that declares it, read for a `[Replaceable]` attribute
 * (`Replaceable(false)` and `Replaceable(true)` honoured). The source column holds
 * the attributes; the 10-line snippet is the fallback.
 *
 * true / false when the index knows the type, undefined when it does not, so the
 * caller can tell "not replaceable" from "cannot say".
 */

import { inheritanceAncestors } from '../../utils/inheritanceChain.js';
import { canonicalSymbolName, type DbLike } from '../../utils/symbolLookup.js';
import type { ReplaceableLookup } from './validateXpp.js';

const OWNER_TYPES = ['class', 'table'] as const;

/** True when the attribute block above the method header marks it Replaceable. */
export function sourceDeclaresReplaceable(source: string): boolean {
  // Attributes precede the header; only that part counts, not a call in the body.
  const header = source.split('{', 1)[0];
  for (const block of header.matchAll(/\[([^\]]*)\]/g)) {
    const attr = /\bReplaceable\b\s*(?:\(\s*(\w+)\s*\))?/i.exec(block[1]);
    if (attr) return (attr[1] ?? 'true').toLowerCase() !== 'false';
  }
  return false;
}

export function replaceableLookup(db: DbLike): ReplaceableLookup {
  const cache = new Map<string, boolean | undefined>();
  return (owner, method) => {
    const key = `${owner}\0${method}`.toLowerCase();
    if (cache.has(key)) return cache.get(key);
    let answer: boolean | undefined;
    try {
      const canonical = canonicalSymbolName(db, owner, OWNER_TYPES);
      if (canonical) {
        answer = false;
        const stmt = db.prepare(
          `SELECT source, source_snippet FROM symbols
           WHERE type = 'method' AND parent_name = ? AND name = ? COLLATE NOCASE
           LIMIT 1`,
        );
        for (const type of [canonical, ...inheritanceAncestors(db, canonical)]) {
          const row = stmt.get(type, method) as { source?: string | null; source_snippet?: string | null } | undefined;
          if (!row) continue;
          // The nearest declaration decides: an override is a method of its own.
          answer = sourceDeclaresReplaceable(row.source || row.source_snippet || '');
          break;
        }
      }
    } catch {
      answer = undefined; // index unavailable: cannot say
    }
    cache.set(key, answer);
    return answer;
  };
}

/**
 * Does the class or table, or an ancestor, declare the method? COC004 asks before it
 * reports a missing `next`: a method the target does not have is a new one and needs none.
 * Private methods do not count: a wrapper with that name is a new method as well.
 */
export function declaredMethodLookup(db: DbLike): ReplaceableLookup {
  return (owner, method) => {
    try {
      const canonical = canonicalSymbolName(db, owner, OWNER_TYPES);
      if (!canonical) return undefined;
      const stmt = db.prepare(
        `SELECT source, source_snippet FROM symbols
         WHERE type = 'method' AND parent_name = ? AND name = ? COLLATE NOCASE
         LIMIT 1`,
      );
      for (const type of [canonical, ...inheritanceAncestors(db, canonical)]) {
        const row = stmt.get(type, method) as { source?: string | null; source_snippet?: string | null } | undefined;
        if (row) return !/\bprivate\b/i.test((row.source || row.source_snippet || '').split('{', 1)[0]);
      }
      return false;
    } catch {
      return undefined; // index unavailable: cannot say
    }
  };
}
