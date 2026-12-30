/**
 * One rule for lists in replies, for the text and for `structuredContent` (#1569).
 *
 * A tool picks the entries once: as many as `limit` allows and the reply budget holds. The
 * text and the JSON list the same ones, and both state the same facts: how many entries
 * exist, how many are listed, what stopped the list and how to get the rest.
 *
 * The cap in tools/responseCaps.ts stays as a safety net above these budgets.
 */

/** Characters a reply may take. */
export const REPLY_BUDGET = {
  /** A list in a text-only reply. */
  text: 12_000,
  /** A list with structuredContent, measured on the larger part (normally the JSON, about twice the text). */
  structured: 16_000,
  /** A whole batch reply. Claude Code moves a reply over 50,000 characters to a file. */
  batch: 40_000,
} as const;

/** `limit`: the entry limit. `size`: the reply budget. `source`: the lookup itself returns only a part. */
export type LimitedBy = 'limit' | 'size' | 'source';

export interface ListFacts {
  /** How many entries exist; a lower bound with `totalIsLowerBound`. */
  total: number;
  totalIsLowerBound?: true;
  /** How many entries this reply lists. */
  listed: number;
  /** The entry limit used, for a tool that has one. */
  limit?: number;
  /** What stopped the list. Absent when it is complete. */
  limitedBy?: LimitedBy;
  /** How to get the rest. */
  notes?: string[];
}

export interface ListInput {
  total: number;
  listed: number;
  limit?: number;
  /** The lookup stopped early, so there can be more than `total`. */
  totalIsLowerBound?: boolean;
  /** Advice per reason. It may name only parameters the tool has. */
  advice?: Partial<Record<LimitedBy, string>>;
}

/** The facts of a list; the reason for a cut follows from the numbers. */
export function listFacts({ total, listed, limit, totalIsLowerBound, advice }: ListInput): ListFacts {
  const limitedBy: LimitedBy | undefined =
    listed < Math.min(total, limit ?? Number.POSITIVE_INFINITY) ? 'size'
    : limit !== undefined && listed >= limit && (listed < total || totalIsLowerBound) ? 'limit'
    : listed < total ? 'size'
    : totalIsLowerBound ? 'source'
    : undefined;
  const note = limitedBy && advice?.[limitedBy];
  return {
    total,
    ...(totalIsLowerBound ? { totalIsLowerBound: true as const } : {}),
    listed,
    ...(limit !== undefined ? { limit } : {}),
    ...(limitedBy ? { limitedBy } : {}),
    ...(note ? { notes: [note] } : {}),
  };
}

const REASON: Record<LimitedBy, string> = {
  limit: 'stopped by limit',
  size: 'stopped by reply size',
  source: 'the lookup returns only a part',
};

const count = (n: number) => n.toLocaleString('en-US');

/** The same facts as text: "Listed 53 of 56,403 (limit 1000, stopped by reply size)." and the advice. */
export function factsText(f: ListFacts, what = ''): string {
  const inBrackets = [
    ...(f.limit !== undefined && f.limitedBy ? [`limit ${f.limit}`] : []),
    ...(f.limitedBy ? [REASON[f.limitedBy]] : []),
  ].join(', ');
  return `Listed ${count(f.listed)} of ${f.totalIsLowerBound ? 'at least ' : ''}${count(f.total)}${what ? ` ${what}` : ''}` +
    `${inBrackets ? ` (${inBrackets})` : ''}.` +
    (f.notes ?? []).map(n => `\n${n}`).join('');
}

/**
 * The most entries, up to `max`, for which `size` stays within `budget`. `size` must not
 * shrink when an entry is added. At least one entry is kept when there is any: a list that
 * names nothing helps nobody, and the safety cap bounds a single huge entry.
 */
export function fitCount(max: number, budget: number, size: (entries: number) => number): number {
  if (max <= 0) return 0;
  if (size(max) <= budget) return max;
  let lo = 1;
  let hi = max - 1;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (size(mid) <= budget) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/**
 * Run the parts of a batch, each within `budget`. When together they take more than `ceiling`,
 * the longest are run again with the smaller budget that is left for them, so that a long
 * answer lists fewer entries and no part is dropped.
 */
export async function fitBatch<T>(
  parts: Array<(budget: number) => Promise<T>>,
  size: (result: T) => number,
  budget: number = REPLY_BUDGET.text,
  ceiling: number = REPLY_BUDGET.batch,
): Promise<T[]> {
  const results = await Promise.all(parts.map(run => run(budget)));
  const sizes = results.map(size);
  const share = shareBudget(sizes, ceiling);
  return Promise.all(results.map((r, i) => (share[i] < sizes[i] ? parts[i](share[i]) : r)));
}

/**
 * Characters each part of a batch may take so that together they stay within `ceiling`: the
 * longest parts are shortened first, all to the same length, and a short part keeps its size.
 */
export function shareBudget(sizes: number[], ceiling: number): number[] {
  if (sizes.reduce((a, b) => a + b, 0) <= ceiling) return [...sizes];
  const order = sizes.map((_, i) => i).sort((a, b) => sizes[a] - sizes[b]);
  const share = new Array<number>(sizes.length).fill(0);
  let left = ceiling;
  order.forEach((i, k) => {
    share[i] = Math.min(sizes[i], Math.floor(left / (sizes.length - k)));
    left -= share[i];
  });
  return share;
}
