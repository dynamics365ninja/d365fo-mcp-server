/**
 * The reply line for a data entity with the label of another one. xppbp reports it
 * (DataEntityDuplicateLabelCheck); 256 labels are shared like this among 5,717 shipped entities,
 * so it is a note, not a refusal.
 */
import type { XppSymbolIndex } from '../../metadata/symbolIndex.js';
import { rootChild } from '../../utils/rootElementEdit.js';
import { rootElementOf } from './serializerOmittedDefaults.js';

export function entityLabelNote(xml: string, name: string, symbolIndex: XppSymbolIndex | undefined): string {
  if (!symbolIndex || rootElementOf(xml) !== 'AxDataEntityView') return '';
  const own = rootChild(xml, 'Label');
  const label = own ? />([^<]*)</.exec(xml.slice(own.start, own.end))?.[1].trim() : '';
  if (!label) return '';
  try {
    // The index keeps an entity among the views: its label is the description.
    const rows = symbolIndex.getReadDb()
      .prepare(`SELECT name FROM symbols WHERE type = 'view' AND signature = 'data-entity' AND description = ? COLLATE NOCASE AND name <> ? COLLATE NOCASE ORDER BY name`)
      .all(label, name) as { name: string }[];
    if (rows.length === 0) return '';
    const more = rows.length > 3 ? ` and ${rows.length - 3} more` : '';
    return `\n⚠️ Label ${label} is also that of data entity ${rows.slice(0, 3).map(r => r.name).join(', ')}${more}; ` +
      'xppbp reports DataEntityDuplicateLabelCheck. Give this entity a label of its own.';
  } catch {
    return ''; // an advisory: the entity is written
  }
}
