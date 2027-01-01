/**
 * The reply line for a data entity with the label of another one. xppbp reports it
 * (DataEntityDuplicateLabelCheck); 256 labels are shared like this among 5,717 shipped entities,
 * so it is a note, not a refusal.
 *
 * The rule (DataEntityLabelUsage in Microsoft.Dynamics.AX.Framework.DataEntityRules.dll)
 * compares the en-US TEXT, not the label id, and only with entities that have
 * DataManagementEnabled=Yes: @SYS333909 and @SYS11307 both say "Customers".
 */
import { readFileSync } from 'fs';
import type { XppSymbolIndex } from '../../metadata/symbolIndex.js';
import { resolveIndexedFilePath } from '../../utils/indexedFilePath.js';
import { rootChild } from '../../utils/rootElementEdit.js';
import { rootElementOf } from './serializerOmittedDefaults.js';

const rootText = (xml: string, name: string): string => {
  const at = rootChild(xml, name);
  return at ? />([^<]*)</.exec(xml.slice(at.start, at.end))?.[1].trim() ?? '' : '';
};

/** Every label reference with the en-US text of `label`, itself included. */
function labelsOfSameText(label: string, symbolIndex: XppSymbolIndex): { refs: string[]; text?: string } {
  const text = symbolIndex.getLabelById(label).find(l => l.language.toLowerCase() === 'en-us')?.text;
  if (!text?.trim()) return { refs: [label] };
  const same = symbolIndex.findLabelsByExactText(text, { maxMatches: 0 }).matches.filter(l => l.text === text);
  return { text, refs: [label, ...same.map(l => (l.labelId.startsWith('@') ? l.labelId : `@${l.labelFileId}:${l.labelId}`))] };
}

/** False only for an entity whose file says so: one that cannot be read may count. */
function inDataManagement(filePath: string): boolean {
  try {
    return rootText(readFileSync(resolveIndexedFilePath(filePath), 'utf-8'), 'DataManagementEnabled') === 'Yes';
  } catch {
    return true;
  }
}

export function entityLabelNote(xml: string, name: string, symbolIndex: XppSymbolIndex | undefined): string {
  if (!symbolIndex || rootElementOf(xml) !== 'AxDataEntityView') return '';
  const label = rootText(xml, 'Label');
  if (!label) return '';
  try {
    const { refs, text } = labelsOfSameText(label, symbolIndex);
    // The index keeps an entity among the views: its label is the description.
    const rows = (symbolIndex.getReadDb()
      .prepare(`SELECT DISTINCT name, file_path FROM symbols WHERE type = 'view' AND signature = 'data-entity' AND description COLLATE NOCASE IN (SELECT value FROM json_each(?)) AND name <> ? COLLATE NOCASE ORDER BY name`)
      .all(JSON.stringify(refs), name) as { name: string; file_path: string }[])
      .filter(r => inDataManagement(r.file_path));
    if (rows.length === 0) return '';
    const more = rows.length > 3 ? ` and ${rows.length - 3} more` : '';
    return `\n⚠️ Label ${label}${text ? ` ("${text}")` : ''} has the text of data entity ${rows.slice(0, 3).map(r => r.name).join(', ')}${more}; ` +
      'xppbp reports DataEntityDuplicateLabelCheck. Give this entity a label with a text of its own.';
  } catch {
    return ''; // an advisory: the entity is written
  }
}
