/**
 * The rule for reply limits (replyList.ts) for a finished text answer: a header, sections of
 * rows and a summary. When it is over its budget, whole rows go, the last ones first, and the
 * answer says how many it lists. Headings with their counts and the summary at the end stay.
 */

import { factsText, listFacts } from './replyList.js';
import { truncateOnBlockBoundary } from './payloadBudget.js';

const cutNote = (text: string, cap: number, advice: string) =>
  `\n\n> ✂️ Response truncated at ${cap} chars (${text.length} in all). ${advice}`;

/** `cap` characters of `text`, cut at a block boundary and never inside an XML element, then the advice. */
export function cutText(text: string, cap: number, advice: string): string {
  return text.length <= cap ? text : truncateOnBlockBoundary(text, cap) + cutNote(text, cap, advice);
}

/** A row: a bullet, a numbered entry or a table row, or a line indented as a row of its section. */
const ROW = /^\s*(?:[-*•✓✗⚡↔🔒]\s|\[\d+\]\s|\d+\.\s|\|)|^\s{2,}[^\s<]/u;
/** An object's XML file is one piece: a line taken out of it would read as another file. */
const XML = /^\s*<\/?Ax[A-Z]\w*/m;
const SUMMARY = /^(?:#+ )?(?:Summary|Effective Schema)\b/;
const TABLE_RULE = /^\s*\|[\s:|-]+\|\s*$/;
const indentOf = (line: string) => line.length - line.trimStart().length;

/** The lines of each row: its own, and the deeper indented ones under it. */
function rowsOf(lines: string[]): Array<{ from: number; to: number }> {
  const rows: Array<{ from: number; to: number }> = [];
  let inCode = false;
  for (let i = 0; i < lines.length; i++) {
    // Totals are not entries of the list, however they are indented.
    if (SUMMARY.test(lines[i])) break;
    if (lines[i].trimStart().startsWith('```')) inCode = !inCode;
    if (inCode || !ROW.test(lines[i]) || TABLE_RULE.test(lines[i]) || TABLE_RULE.test(lines[i + 1] ?? '')) continue;
    // A line that ends with a colon opens a group of deeper rows, as a heading does.
    const opensGroup = /:\s*$/.test(lines[i]) && indentOf(lines[i + 1] ?? '') > indentOf(lines[i]);
    if (opensGroup) continue;
    let to = i;
    while (to + 1 < lines.length && lines[to + 1].trim() && indentOf(lines[to + 1]) > indentOf(lines[i])
      && !lines[to + 1].trimStart().startsWith('```')) to++;
    rows.push({ from: i, to });
    i = to;
  }
  return rows;
}

/**
 * `text` within `budget`: with fewer rows and a line that says so, or cut at a block boundary
 * when it is one piece (source, XML) rather than a list.
 */
export function fitText(text: string, budget: number, advice: string): string {
  if (text.length <= budget) return text;
  const lines = text.split('\n');
  const rows = rowsOf(lines);
  let size = text.length;
  let listed = rows.length;
  const note = (n: number) =>
    `> ✂️ ${factsText(listFacts({ total: rows.length, listed: n, advice: { size: advice } }), 'rows')}`.replace(/\n/g, '\n> ');
  // A shorter number of rows can only make the note shorter.
  const room = budget - note(rows.length - 1).length - 4;
  while (listed > 1 && size > room) {
    const { from, to } = rows[--listed];
    for (let i = from; i <= to; i++) size -= lines[i].length + 1;
  }
  if (size > room || XML.test(text)) {
    return cutText(text, Math.max(0, budget - cutNote(text, budget, advice).length), advice);
  }
  const dropped = new Set(rows.slice(listed).flatMap(r => Array.from({ length: r.to - r.from + 1 }, (_, k) => r.from + k)));
  // Under the first line, where a reader meets it before the rows.
  return [lines[0], '', note(listed), ...lines.slice(1).filter((_, i) => !dropped.has(i + 1))].join('\n');
}
