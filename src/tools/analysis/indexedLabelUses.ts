/**
 * The label uses the symbol index holds (label_uses), for find_references.
 *
 * The cross-reference database stays the first source: it comes from the compiler. It does
 * not record every use though, so an answer from it alone called used labels unused. The
 * reply lists the uses only the index has in a section of their own. Without the database
 * the index is the only source.
 */

import type { BridgeReferenceInfo } from '../../bridge/bridgeTypes.js';
import type { ReferencedFrom } from '../../bridge/bridgeAdapter.js';
import type { LabelUse, LabelUseKind } from '../../metadata/labelUses.js';
import { LABEL_USES_META } from '../../metadata/symbolIndex.js';
import { isCustomModel } from '../../utils/modelClassifier.js';
import { isOutOfScope, modelScopeNote } from '../../utils/modelScope.js';
import { normalizeLabelToken } from './labelDiskReferences.js';
import { fitRows, MAX_ROW_CHARS, shownOf } from './replyRows.js';

export interface IndexedLabelUse extends Omit<LabelUse, 'label'> {
  type: string;
  object: string;
  model: string;
}

export interface IndexedLabelUses {
  uses: IndexedLabelUse[];
  /** Uses in custom models outside MODEL_SCOPE. */
  hidden: IndexedLabelUse[];
  /** False when the index holds custom models only. */
  standardModels: boolean;
  /** Objects without XML in the index, so not read for labels, and their models. */
  unread: number;
  unreadModels: string[];
  /** Uses that may be in the database too: it returned only part of its references. */
  notCompared: number;
}

/** Characters withIndexedLabelUses adds besides the section. */
export const LABEL_TOTAL_CHARS = 200;

const NOT_INDEXED =
  'The index has no menus, cues, info parts, configuration key groups, aggregate objects or workflow providers.';

const IN_CODE: ReadonlySet<LabelUseKind> = new Set(['literal', 'attribute', 'code']);
const PLACE: Partial<Record<LabelUseKind, string>> = {
  literal: 'literalStr()',
  attribute: 'attribute',
  code: 'X++ code',
  report: 'report expression',
};

/** An index with objects: a write-only server has an empty one. */
function hasObjects(db: any): boolean {
  try {
    return !!db?.prepare('SELECT 1 FROM symbols LIMIT 1').get();
  } catch {
    return false;
  }
}

/** Seeks one model after the other in the index on symbols.model, until one is not custom. */
function hasStandardModel(db: any): boolean {
  const next = db.prepare('SELECT MIN(model) AS model FROM symbols WHERE model > ?');
  let model = next.get('')?.model;
  while (model && isCustomModel(model)) model = next.get(model)?.model;
  return !!model;
}

/** Every use the index has, or null when it cannot say (whyNotIndexed). */
export function findIndexedLabelUses(db: any, target: string): IndexedLabelUses | null {
  try {
    if (!hasObjects(db) || !db.prepare('SELECT 1 FROM _index_meta WHERE key = ?').get(LABEL_USES_META)) return null;
    const rows = db
      .prepare(
        `SELECT kind, object_type AS type, object_name AS object, member, property, uses, model FROM label_uses
         WHERE label = ? COLLATE NOCASE ORDER BY model, object_name, id`,
      )
      .all(normalizeLabelToken(target)) as IndexedLabelUse[];
    const noXml = db
      .prepare(
        `SELECT model, COUNT(*) AS n FROM label_uses WHERE label = '' COLLATE NOCASE GROUP BY model ORDER BY n DESC`,
      )
      .all() as Array<{ model: string; n: number }>;
    const unread = noXml.reduce((sum, m) => sum + m.n, 0);
    const kept = rows.filter(r => !isOutOfScope(r.model));
    const hidden = rows.filter(r => isOutOfScope(r.model));
    // Custom models first: a list that is cut must not lose the caller's own objects.
    const uses = [...kept.filter(u => isCustomModel(u.model)), ...kept.filter(u => !isCustomModel(u.model))];
    const unreadModels = noXml.map(m => m.model);
    return { uses, hidden, standardModels: hasStandardModel(db), unread, unreadModels, notCompared: 0 };
  } catch {
    return null;
  }
}

/**
 * Without the uses the database returned. `complete`: it returned all its references; of a
 * part, a property or a string that is missing says nothing, so those are only counted.
 *
 * Compared by object name and property: the two name the member and the type differently. A
 * use can so be taken for the same property of another member, or of another type's object.
 */
export function withoutRecorded(
  found: IndexedLabelUses,
  references: BridgeReferenceInfo[],
  complete: boolean,
): IndexedLabelUses {
  const recorded = new Set<string>();
  for (const { sourcePath } of references) {
    const object = (sourcePath.split('/').filter(Boolean)[1] ?? '').split('?')[0];
    const property = sourcePath.includes('?') ? sourcePath.slice(sourcePath.lastIndexOf('?') + 1) : '';
    recorded.add(`${object}?${property}`.toLowerCase());
  }
  // The compiler writes no reference for a literal, an attribute or a report expression.
  // By object for code: the database names a nested function differently than its method.
  const isRecorded = (u: IndexedLabelUse): boolean =>
    (u.kind === 'property' || u.kind === 'code') && recorded.has(`${u.object}?${u.property}`.toLowerCase());
  const isKnown = (u: IndexedLabelUse): boolean => complete || (u.kind !== 'property' && u.kind !== 'code');
  const missing = found.uses.filter(u => !isRecorded(u));
  const uses = missing.filter(isKnown);
  const hidden = found.hidden.filter(u => !isRecorded(u) && isKnown(u));
  return { ...found, uses, hidden, notCompared: missing.length - uses.length };
}

/** The uses on the side that `referencedFrom` asks for. */
function onSide(found: IndexedLabelUses, from: ReferencedFrom): IndexedLabelUse[] {
  return from === 'all' ? found.uses : found.uses.filter(u => IN_CODE.has(u.kind) === (from === 'code'));
}

function useText({ type, object, member, property, kind, uses, model }: IndexedLabelUse): string {
  const place = [member, property].filter(Boolean).join(' › ');
  const how = PLACE[kind] ? ` (${PLACE[kind]})` : '';
  return `- ${type} **${object}**${place ? ` › ${place}` : ''}${how}${uses > 1 ? ` ×${uses}` : ''} [${model}]`;
}

/** What the answer does not cover. */
function gapsText(found: IndexedLabelUses, from: ReferencedFrom): string {
  const others = found.uses.length - onSide(found, from).length;
  const notes = [
    others > 0 ? `${others} more use(s) on the other side are not listed (referencedFrom: ${from}).` : '',
    found.notCompared > 0
      ? `${found.notCompared} use(s) in the symbol index could not be compared: the database returned only part of its references.`
      : '',
    found.unread > 0
      ? `${found.unread} object(s) of ${found.unreadModels.slice(0, 3).join(', ')}${found.unreadModels.length > 3 ? ', …' : ''} ` +
        'were not searched for labels: the index has no XML of them (extracted by an older version, or shipped without source).'
      : '',
  ].filter(Boolean);
  return (
    notes.map(n => `\n> ${n}\n`).join('') +
    modelScopeNote({ hidden: found.hidden.length, hiddenModels: [...new Set(found.hidden.map(u => u.model))] })
  );
}

/** The note when findIndexedLabelUses has no answer. */
export function whyNotIndexed(db: any): string {
  const missing =
    'The database does not record every use of a label (`literalStr()`, attributes, report expressions, some properties)';
  return hasObjects(db)
    ? `\n> ${missing}. This index was built before it stored them: extract the metadata again and rebuild the whole index (EXTRACT_MODE=all).\n`
    : `\n> ${missing}, and this server has no symbol index to look them up in. A server with an index can list them.\n`;
}

/** The section after the database's own answer. */
export function indexedLabelUsesText(found: IndexedLabelUses, from: ReferencedFrom, limit: number): string {
  const uses = onSide(found, from);
  if (uses.length === 0) return gapsText(found, from);
  const { rows, more } = fitRows(uses.map(useText), limit, 'uses');
  const count = shownOf(rows.length, uses.length);
  return (
    `\n## Not in the cross-reference database (${count})\n\n` +
    `_Read from the object files into the symbol index. ${NOT_INDEXED}_\n\n${rows.join('\n')}\n${more}` +
    gapsText(found, from)
  );
}

/** The database's answer with these uses named under its total, which does not count them. */
export function withIndexedLabelUses(result: any, found: IndexedLabelUses, from: ReferencedFrom, limit: number): any {
  const [first, ...rest] = result.content;
  const count = onSide(found, from).length;
  const text =
    count === 0
      ? first.text
      : first.text.replace(
          /^\*\*Total:\*\*.*$/m,
          (total: string) => `${total}\n**Not in the database:** ${count} more use(s), listed at the end`,
        );
  return {
    ...result,
    content: [{ ...first, text: text + indexedLabelUsesText(found, from, limit) }, ...rest],
    structuredContent: { ...result.structuredContent, unrecordedUses: count },
  };
}

/** Characters of the index's own answer besides its rows. */
const FRAME_CHARS = 1500;

/** "table 12, form 3" */
function countsByType(uses: IndexedLabelUse[]): string {
  const counts = new Map<string, number>();
  for (const { type } of uses) counts.set(type, (counts.get(type) ?? 0) + 1);
  return [...counts]
    .sort((a, b) => b[1] - a[1])
    .map(([type, n]) => `${type} ${n}`)
    .join(', ');
}

/** The whole answer when the database has no reference, or there is no database: its total is of the index. */
export function labelAnswerFromIndex(
  target: string,
  found: IndexedLabelUses,
  options: { from: ReferencedFrom; limit: number; source: string; note?: string; budget: number },
): { content: Array<{ type: 'text'; text: string }> } {
  const { from, limit, source, note = '', budget } = options;
  const uses = onSide(found, from);
  const customOnly = found.standardModels
    ? ''
    : '\n> The index holds custom models only: uses in standard models are not listed.\n';
  const after = customOnly + gapsText(found, from) + note;
  const room = Math.max(MAX_ROW_CHARS, budget - after.length - FRAME_CHARS);
  const { rows, more } = fitRows(uses.map(useText), limit, 'uses', room);
  const body =
    uses.length > 0
      ? `**By type:** ${countsByType(uses)}\n\n## Uses (${shownOf(rows.length, uses.length)})\n\n${rows.join('\n')}\n${more}`
      : 'No references found. Verify the label id is written exactly as stored — ' +
        '`@WAX2194` (old format) or `@LabelFile:LabelId` (new format, e.g. `@ApplicationPlatform:AbortButtonText`). ' +
        'Use labels(action="search") to find the exact id from label text.\n';
  const text =
    `# References to label \`${target}\`\n\n**Total References Found:** ${uses.length}\n` +
    `_Source: ${source}. ${NOT_INDEXED}_\n\n${body}${after}`;
  return { content: [{ type: 'text', text }] };
}
