/**
 * What the two where-used answers of bridgeAdapter.ts (default and label) share: how many
 * rows fit in a reply, the counts of a label lookup, the footers, and the data form of an
 * answer. No bridge calls here, only rows and counts already looked up.
 */

import { structuredSize } from '../utils/structuredOutput.js';
import type { ReferencedFrom, ToolResult } from './bridgeAdapter.js';

/** How the rows of an answer relate to the reply size. */
export interface Fit {
  /** Fewer rows are listed than `limit` asked for, because no more fit. */
  fitted: boolean;
  /** The most rows a reply can list, whatever `limit` says. */
  max: number;
}

/**
 * The answer for `limit` of the `available` rows, or for as many as keep it within
 * `budget` (the characters the caller has for it: the find_references reply cap less what
 * it appends). Measured on the larger of the two forms a client may show the model: usually
 * structuredContent, but the text when a few callers make most of the references.
 */
export function fitAnswer(answer: (rows: number, fit: Fit) => ToolResult, limit: number, available: number, budget: number): ToolResult {
  const wanted = Math.min(limit, available);
  if (budget === Number.POSITIVE_INFINITY) return answer(wanted, { fitted: false, max: available });
  const fits = (r: ToolResult) =>
    Math.max(r.content[0].text.length, structuredSize('find_references', r)) <= budget;
  const mostUpTo = (top: number): number => {
    let lo = 0;
    let hi = top;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (fits(answer(mid, { fitted: true, max: mid }))) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };
  // The complete answer is tried first: it has no footer and can leave out Top Callers, so
  // it can be shorter than one with a row fewer, and the search would miss it.
  const complete = answer(available, { fitted: false, max: available });
  const max = fits(complete) ? available : mostUpTo(available - 1);
  if (wanted <= max) {
    // Its footer is not the one the search measured, so it is measured itself.
    const asRequested = wanted === available ? complete : answer(wanted, { fitted: false, max });
    if (fits(asRequested)) return asRequested;
  }
  const rows = Math.min(max, wanted);
  return answer(rows, { fitted: true, max: rows });
}

/** Numbers of rows, told apart by where the reference is made. */
interface SideCounts {
  code: number;
  metadata: number;
}

export interface XrefTotals {
  total: number;
  /** Undefined when the sides were not counted apart. */
  metadataTotal?: number;
  /** The totals were counted up to a cap: there are at least this many. */
  lowerBound: boolean;
}

/** One reference: a row of the text. As data the rows go out as {@link XrefEntry}. */
export interface XrefRow {
  from: 'code' | 'metadata';
  caller: string;
  path: string;
  line?: number;
  model?: string;
  referenceType?: string;
}

/** Every reference one caller makes, as `structuredContent.references` carries them. */
export interface XrefEntry {
  from: 'code' | 'metadata';
  caller: string;
  path: string;
  model?: string;
  /** Lines by reference type, one per reference: `{ call: [12, 40] }`. */
  uses?: Record<string, number[]>;
  /** Instead of `uses` where a reference has no line (metadata). */
  referenceType?: string;
  /** References without a line that are otherwise the same, when more than one. */
  count?: number;
}

/**
 * One entry per caller, in the order of the rows. A row per reference repeated the caller,
 * path and model for each line of one method.
 */
export function groupByCaller(rows: XrefRow[]): XrefEntry[] {
  const entries = new Map<string, XrefEntry>();
  for (const r of rows) {
    const hasLine = r.line !== undefined;
    const key = JSON.stringify([r.from, r.caller, r.path, r.model, hasLine || r.referenceType]);
    const entry = entries.get(key);
    if (!entry) {
      entries.set(key, {
        from: r.from,
        caller: r.caller,
        path: r.path,
        ...(r.model ? { model: r.model } : {}),
        ...(r.line !== undefined ? { uses: { [r.referenceType ?? 'reference']: [r.line] } }
          : r.referenceType ? { referenceType: r.referenceType } : {}),
      });
    } else if (entry.uses && r.line !== undefined) {
      (entry.uses[r.referenceType ?? 'reference'] ??= []).push(r.line);
    } else {
      entry.count = (entry.count ?? 1) + 1;
    }
  }
  return [...entries.values()];
}

const sideTotal = (total: number | undefined) => (total === undefined ? {} : { total });

/** The rows returned, summarized: more of them than the answer lists. */
export interface ReturnedSummary {
  byType: Map<string, number>;
  /** Callers with their number of rows, most first. */
  topCallers?: Array<[string, number]>;
}

/** structuredContent of an xref answer: the counts, the summary, and every row its text lists. */
export function xrefData(
  target: string, rows: XrefRow[], from: ReferencedFrom, t: XrefTotals, { byType, topCallers = [] }: ReturnedSummary,
): Record<string, unknown> {
  const metadataListed = rows.filter(r => r.from === 'metadata').length;
  // With every row listed, or one row per caller, the callers say nothing the rows do not.
  const callersAddSomething = rows.length !== t.total && topCallers.some(([, count]) => count > 1);
  return {
    source: 'xref',
    target,
    searched: true,
    total: t.total,
    ...(t.lowerBound ? { totalIsLowerBound: true } : {}),
    // References, not entries: every row the text lists, so `notes` can leave them out (answerNotes).
    listed: rows.length,
    bySide: [
      ...(from === 'code' ? [] : [{ from: 'metadata', ...sideTotal(t.metadataTotal), listed: metadataListed }]),
      ...(from === 'metadata' ? [] : [{
        from: 'code', ...sideTotal(t.metadataTotal === undefined ? undefined : t.total - t.metadataTotal), listed: rows.length - metadataListed,
      }]),
    ],
    returnedByType: Object.fromEntries([...byType].sort((a, b) => b[1] - a[1])),
    ...(callersAddSomething ? { topCallers: topCallers.map(([caller, count]) => ({ caller, count })) } : {}),
    references: groupByCaller(rows),
  };
}

/** The counts of a label lookup, as data and as the wording its answer uses. */
export interface LabelCounts {
  from: ReferencedFrom;
  /** Every reference to the label, whatever `referencedFrom` says: "1469", or "500+". */
  labelTotalText: string;
  /** The references asked for: "1469", "500+" or "at least 5". */
  totalText: string;
  /** The same as a sentence, with the range when only part of one side is known. */
  totalLine: string;
  /** What `referencedFrom` left out; undefined when it keeps both sides. */
  leftOutNote?: string;
  /** Set when not every reference came back: the rows cover only part of them. */
  partialNote?: string;
  totals: XrefTotals;
}

/**
 * A label has one target path, so the bridge's metadataTotal (which tells the sides apart
 * by the shape of the TARGET path) is always 0 for it, and the bridge's row cap bounds all
 * its rows together. The sides are told apart by the rows `returned`: exact when every
 * reference came back, otherwise only a lower bound.
 */
export function labelCounts(returned: SideCounts, from: ReferencedFrom, labelTotal: number, lowerBound: boolean): LabelCounts {
  const all = returned.code + returned.metadata;
  const partial = labelTotal > all || lowerBound;
  const labelTotalText = `${labelTotal}${lowerBound ? '+' : ''}`;
  const partialNote = partial
    ? `ℹ️ The lookup returned ${all} of the label's ${labelTotalText} references` +
      `${from === 'all' ? '' : `, from code and metadata together, before the ${from}-only filter`}: ` +
      `the counts by type and the rows below cover only those.`
    : undefined;
  const common = { from, labelTotalText, partialNote };
  if (from === 'all') {
    return {
      ...common,
      totalText: labelTotalText,
      totalLine: `${labelTotalText} reference(s) found`,
      totals: { total: labelTotal, metadataTotal: partial ? undefined : returned.metadata, lowerBound },
    };
  }

  const kept = returned[from];
  const others = all - kept;
  const notListed = (count: string) =>
    `${count} ${from === 'code' ? 'from declarative metadata' : 'from X++ code'} not listed (referencedFrom: ${from}).`;
  const totals = { total: kept, metadataTotal: from === 'metadata' ? kept : 0, lowerBound: partial };
  if (!partial) {
    return { ...common, totalText: `${kept}`, totalLine: `${kept} reference(s) found`, leftOutNote: notListed(`${others}`), totals };
  }
  // Each side has at least its returned rows and, when the label's total is exact, at most
  // all but the rows of the other. "At least 5", not "5+", which reads as rows held back.
  const atMost = lowerBound ? '' : `, at most ${labelTotal - others}`;
  return {
    ...common,
    totalText: `at least ${kept}`,
    totalLine: `at least ${kept} reference(s) found (${kept} in the ${all} rows returned${atMost})`,
    leftOutNote: notListed(lowerBound ? `At least ${others}` : `Between ${others} and ${labelTotal - kept}`),
    totals,
  };
}

/** Footer advice when a reply cannot list every row, whatever `limit` says. */
function noMoreFit(fit: Fit, listed: number): string {
  return fit.max > listed ? `\`limit\` can list up to ${fit.max}, no more fit in a reply` : 'No more fit in a reply';
}

/** The footer of a label answer that lists `listed` of the `available` rows; '' when it lists all. */
export function labelFooter(listed: number, available: number, counts: LabelCounts, fit: Fit): string {
  const oneSide = counts.from === 'all' ? 'pass `referencedFrom` ("code" or "metadata") to list one side only' : '';
  if (fit.fitted) {
    return `> ⚠️ ${listed} of the ${available} rows returned fit in this reply. There is no paging${oneSide ? `: ${oneSide}` : ''}.\n`;
  }
  if (listed >= available) return '';
  const advice = fit.max < available
    ? `${noMoreFit(fit, listed)}${oneSide ? `; ${oneSide}` : ''}.`
    : 'Raise `limit` to see more.';
  return `> ⚠️ Showing first ${listed} of ${counts.totalText} references. ${advice}\n`;
}

/** The footer of any other answer that lists `listed` of the rows `returned`; '' when it lists all. */
export function targetFooter(listed: number, returned: SideCounts, fit: Fit): string {
  const available = returned.code + returned.metadata;
  // "50 of the 1000 rows returned" alone read as if 1000 were the `limit`.
  const rowsReturned = `${available} rows returned` +
    (returned.code > 0 && returned.metadata > 0 ? ` (${returned.code} from code, ${returned.metadata} from metadata)` : '');
  const howToSeeOthers = 'pass `referencedFrom` ("code" or "metadata") or narrow the target (`Owner.member`)';
  if (fit.fitted) {
    return `> ⚠️ ${listed} of the ${rowsReturned} fit in this reply. There is no paging: to see ` +
      `others, ${howToSeeOthers}. A lower \`limit\` only shortens this list.\n`;
  }
  if (listed >= available) return '';
  const advice = fit.max < available
    ? `${noMoreFit(fit, listed)}; to see others, ${howToSeeOthers}.`
    : `Raise \`limit\` (up to ${available} here) to list more.`;
  return `> ⚠️ ${listed} of the ${rowsReturned} are listed. ${advice}\n`;
}
