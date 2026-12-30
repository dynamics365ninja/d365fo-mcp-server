/**
 * What the search routes (index, bridge, workspace, extensions) share to follow the one rule
 * for reply limits (utils/replyList.ts).
 */

import type { LimitedBy } from './replyList.js';

/** The highest `limit` search accepts. */
export const SEARCH_MAX_LIMIT = 100;

/** How to get the matches a search did not list. */
export function searchAdvice(limit: number, typed: boolean): Partial<Record<LimitedBy, string>> {
  const narrow = typed ? 'make the query more specific' : 'pass `type` or make the query more specific';
  return {
    limit: limit < SEARCH_MAX_LIMIT
      ? `Raise \`limit\` (max ${SEARCH_MAX_LIMIT}), or ${narrow}.`
      : `This is the highest \`limit\`: ${narrow}.`,
    size: `A higher \`limit\` lists no more rows: ${narrow}.`,
    source: `There can be more: ${narrow}.`,
  };
}

/**
 * The first `limit` of the ranked rows. Custom rows rank first and can fill the whole list, so
 * they get at most half of it while other rows are waiting; no standard object is then hidden
 * by a custom model with many similar names.
 */
export function withinLimit<T>(ranked: T[], limit: number, isCustom: (row: T) => boolean): T[] {
  if (ranked.length <= limit) return ranked;
  const others = ranked.filter(r => !isCustom(r)).length;
  let customLeft = Math.max(Math.ceil(limit / 2), limit - others);
  return ranked.filter(r => !isCustom(r) || customLeft-- > 0).slice(0, limit);
}
