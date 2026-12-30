/**
 * The reports that use a field, table method, enum, label or report, for find_references.
 *
 * The cross-reference database does not record these uses (src/metadata/reportReferences.ts
 * says which), so a field that only a report shows looked unused. The index holds them in
 * report_references.
 */

import type { ReportReference } from '../../metadata/reportReferences.js';
import { detectObjectTypeInDb } from '../../utils/metadataResolver.js';
import { isCustomModel } from '../../utils/modelClassifier.js';
import { applyModelScope, modelScopeNote, type ScopedList } from '../../utils/modelScope.js';
import { normalizeLabelToken } from './labelDiskReferences.js';

type Kind = ReportReference['kind'];

export interface ReportTarget {
  kinds: Kind[];
  name: string;
}

export interface ReportUses extends Pick<ScopedList<unknown>, 'hidden' | 'hiddenModels'> {
  uses: Array<{ report: string; model: string; places: string[] }>;
  /** Reports the index knows but has not read, or null when it cannot tell. */
  unread: number | null;
  /** False for a table, a class or a class method: report_references has no rows for those. */
  reportsCanUse: boolean;
}

/** The rows share the reply with those of the cross-reference database. */
const MAX_ROW_CHARS = 5000;
const MAX_PLACES = 3;
/** Characters withReportUses adds besides the section, in the text or in structuredContent. */
export const REPORT_TOTAL_CHARS = 200;

/**
 * What a find_references target can be to a report, or null when a report cannot use it
 * (or the database records that use).
 */
export function reportTarget(target: string, targetType?: string, ownerName?: string): ReportTarget | null {
  const label = target.startsWith('@') || /^\/Labels\//i.test(target) || targetType === 'label';
  if (label) return { kinds: ['label'], name: normalizeLabelToken(target) };

  const path = /^\/(\w+)\/(\w+)(?:\/(Fields|Methods)\/(\w+))?$/i.exec(target);
  if (path) {
    const [, container, object, segment, member] = path;
    if (member)
      return { kinds: [segment.toLowerCase() === 'fields' ? 'field' : 'method'], name: `${object}.${member}` };
    if (/^Enums$/i.test(container)) return { kinds: ['enum'], name: object };
    if (/^Reports$/i.test(container)) return { kinds: ['report'], name: object };
    return null;
  }

  const untyped = !targetType || targetType === 'all';
  const bare = target.replace(/\(.*$/, '').trim();
  const name = ownerName?.trim() && !bare.includes('.') ? `${ownerName.trim()}.${bare}` : bare;
  if (/^\w+\.\w+$/.test(name)) {
    const kinds = (['field', 'method'] as const).filter(kind => untyped || targetType === kind);
    return kinds.length > 0 ? { kinds, name } : null;
  }
  if (!/^\w+$/.test(name)) return null;
  const kinds = (['enum', 'report'] as const).filter(kind => untyped || targetType === kind);
  return kinds.length > 0 ? { kinds, name } : null;
}

export function findReportUses(db: any, target: ReportTarget): ReportUses {
  const reportsCanUse = canBeInReport(db, target);
  let rows: Array<ReportReference & { report: string; model: string }>;
  let unread: number;
  try {
    rows = db
      .prepare(
        `SELECT report_name AS report, model, target_kind AS kind, place, uses FROM report_references
         WHERE target = ? COLLATE NOCASE AND target_kind IN (${target.kinds.map(() => '?').join(', ')})
         ORDER BY model, report_name, id`,
      )
      .all(target.name, ...target.kinds);
    unread = unreadReports(db);
  } catch {
    // An index from before report_references.
    return { uses: [], hidden: 0, hiddenModels: [], unread: null, reportsCanUse };
  }
  const reports = new Map<string, ReportUses['uses'][number]>();
  for (const row of rows) {
    const key = `${row.model}/${row.report}`;
    const known = reports.get(key);
    if (known) known.places.push(placeText(row));
    else reports.set(key, { report: row.report, model: row.model, places: [placeText(row)] });
  }
  const { kept, hidden, hiddenModels } = applyModelScope([...reports.values()], u => u.model);
  // Custom models first: a list that is cut must not lose the caller's own reports.
  const uses = [...kept.filter(u => isCustomModel(u.model)), ...kept.filter(u => !isCustomModel(u.model))];
  return { uses, hidden, hiddenModels, unread, reportsCanUse };
}

function placeText({ kind, place, uses }: Pick<ReportReference, 'kind' | 'place' | 'uses'>): string {
  if (kind === 'label' || kind === 'report') return uses === 1 ? place : `${place} (${uses})`;
  if (uses === null) return `${place}, in the design under a name that several data sets have`;
  return uses === 0 ? `${place}, not used in the design` : `${place}, used ${uses}x in the design`;
}

/** Not on every where-used of a class or its methods: a report cannot use those. */
function canBeInReport(db: any, { kinds, name }: ReportTarget): boolean {
  if (kinds.length === 1 && kinds[0] !== 'method') return true;
  const [object, member] = name.split('.');
  const types = member ? ['table', 'view'] : ['enum', 'report'];
  return detectObjectTypeInDb(db, object).some(t => types.includes(t.type));
}

function unreadReports(db: any): number {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS n FROM symbols s WHERE s.type = 'report' AND NOT EXISTS (
         SELECT 1 FROM report_references r WHERE r.report_name = s.name AND r.model = s.model)`,
    )
    .get() as { n: number };
  return row.n;
}

/** The section that lists the reports, and what could not be searched. */
export function reportUsesText(found: ReportUses, limit: number): string {
  const total = found.uses.length;
  const shown: string[] = [];
  let size = 0;
  for (const { report, model, places } of found.uses.slice(0, limit)) {
    const more = places.length > MAX_PLACES ? `; and ${places.length - MAX_PLACES} more` : '';
    const row = `- ${report} [${model}]: ${places.slice(0, MAX_PLACES).join('; ')}${more}`;
    size += row.length + 1;
    if (size > MAX_ROW_CHARS) break;
    shown.push(row);
  }
  const cut =
    size > MAX_ROW_CHARS
      ? '\n_The other reports do not fit in the reply._\n'
      : shown.length < total
        ? '\n_Raise `limit` to see the other reports._\n'
        : '';
  const list =
    total === 0
      ? ''
      : `\n## Reports (${shown.length < total ? `${shown.length} of ${total}` : total})\n\n` +
        '_Not recorded in the cross-reference database. Read from the report files into the symbol index._\n\n' +
        `${shown.join('\n')}\n${cut}`;
  const unread =
    found.unread === 0 || !found.reportsCanUse
      ? ''
      : `\n> ${found.unread ?? 'The'} report(s) were not searched: ` +
        'extract the metadata again and rebuild the index to add them.\n';
  return list + unread + modelScopeNote(found);
}

/** Sentences of a reply without references that are wrong when a report uses the target. */
const NOTHING_FOUND = [
  /^No references found\. Verify the label id .*$/m,
  /^No callers found for this specific member\.$/m,
  /^The cross-reference database was queried and matched no rows\. For a `(?:report|enum)` .*$/m,
];

/**
 * The reply with the reports named under its total, which does not count them, as `reports`
 * in structuredContent, and listed at the end. `listedModels`: the models whose reports the
 * reply lists already.
 */
export function withReportUses(result: any, all: ReportUses, limit: number, listedModels: string[] = []): any {
  const [first, ...rest] = result?.content ?? [];
  if (typeof first?.text !== 'string') return result;
  const found = { ...all, uses: all.uses.filter(u => !listedModels.includes(u.model)) };
  const reports = found.uses.length;
  if (reports === 0 && result.isError) return result;
  const section = reportUsesText(found, limit);
  let text: string = first.text;
  if (reports > 0) {
    const line = `**In reports:** ${reports} report(s), not part of the total, listed at the end`;
    text = text.replace(/^\*\*Total(?: References Found)?:\*\*.*$/m, total => `${total}\n${line}`);
    for (const sentence of NOTHING_FOUND) {
      text = text.replace(sentence, 'The cross-reference database has no reference; the reports below use it.');
    }
  }
  return {
    ...result,
    content: [{ ...first, text: text + section }, ...rest],
    // No number when it is not known: some reports were not read, or the target is of a kind
    // that report_references does not have.
    ...(reports > 0 || (found.unread === 0 && found.reportsCanUse)
      ? { structuredContent: { ...result.structuredContent, reports } }
      : {}),
  };
}
