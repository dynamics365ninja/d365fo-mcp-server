/**
 * What a create was asked for and its writer left out: the object's own plain-value properties
 * (every type), and what stands INSIDE the lists of a table, table-extension or enum, against
 * the XML that was written.
 *
 * Both writers read a fixed set of keys per entry and skip the rest without a word: the bridge
 * has no member for a relation's cardinality, an index's Enabled or a field's AllowEdit, the XML
 * template none for StringSize. A value the metamodel has is written here, in serializer order,
 * whichever writer ran; a key nothing reads is named in the reply.
 */

import { findIndexBlock } from '../../utils/tableIndexFieldsXml.js';
import { applyFieldPropertyPatches, detectIndentUnit, fieldPropertiesFromSpecs } from './tableFieldPropertyEdit.js';
import { findDroppedTableCollections } from './createTablePropertyHonesty.js';
import { addMissingRootScalars } from './rootScalarWrite.js';
import { setRelationChild } from './tableBpDefaults.js';
import { setIndexProperty } from './tableIndexProperties.js';

type Rec = Record<string, unknown>;

/** The keys of one list entry that some writer, or this module, honours. Compared as spelled. */
const READ_KEYS: Record<string, readonly string[]> = {
  fields: [
    'name', 'type', 'fieldType', 'edt', 'extendedDataType', 'enumType', 'enumValues', 'label', 'groupPrompt', 'mandatory',
    'allowEdit', 'allowEditOnCreate', 'ignoreEdtRelation', 'ignoreEDTRelation', 'stringSize', 'helpText',
  ],
  fieldGroups: ['name', 'label', 'fields'],
  fieldGroupExtensions: ['name', 'fields'],
  indexes: ['name', 'fields', 'allowDuplicates', 'alternateKey', 'enabled', 'validTimeStateKey', 'validTimeStateMode'],
  relations: ['name', 'relatedTable', 'constraints', 'cardinality', 'relatedTableCardinality', 'relationshipType', 'onDelete', 'OnDelete'],
  methods: ['name', 'source'],
  enumValues: ['name', 'value', 'label', 'countryRegionCodes'],
};

/** The same for the entries one level down. */
const READ_CHILD_KEYS: Record<string, { list: string; keys: readonly string[] }> = {
  indexes: { list: 'fields', keys: ['fieldName', 'includedColumn'] },
  relations: { list: 'constraints', keys: ['field', 'relatedField'] },
  fields: { list: 'enumValues', keys: ['name', 'value', 'label', 'countryRegionCodes'] },
};

const LISTS_OF: Record<string, readonly string[]> = {
  table: ['fields', 'fieldGroups', 'indexes', 'relations', 'methods'],
  'table-extension': ['fields', 'fieldGroups', 'fieldGroupExtensions', 'indexes', 'relations', 'methods'],
  enum: ['enumValues'],
  'enum-extension': ['enumValues'],
};

const entries = (list: unknown): Rec[] =>
  (Array.isArray(list) ? list.filter((e): e is Rec => typeof e === 'object' && e !== null && !Array.isArray(e)) : []);

const unreadKeys = (entry: Rec, keys: readonly string[]): string[] =>
  Object.keys(entry).filter(k => !keys.includes(k) && entry[k] !== undefined && entry[k] !== null);

/** `fields 'A': visible, scale` for every entry with a key no writer reads. */
function findUnread(objectType: string, properties: Rec): string[] {
  const out: string[] = [];
  for (const list of LISTS_OF[objectType]) {
    for (const entry of entries(properties[list])) {
      const where = `${list} '${entry.name}'`;
      // An index is unique unless it allows duplicates: `unique: true` is in the file.
      const own = unreadKeys(entry, READ_KEYS[list]).filter(k => !(list === 'indexes' && k === 'unique' && entry.unique === true && entry.allowDuplicates !== true));
      if (own.length > 0) out.push(`${where}: ${own.join(', ')}`);
      const child = READ_CHILD_KEYS[list];
      const below = new Set(child ? entries(entry[child.list]).flatMap(c => unreadKeys(c, child.keys)) : []);
      if (below.size > 0) out.push(`${where}, in ${child.list}: ${[...below].join(', ')}`);
    }
  }
  return out;
}

/**
 * Write the nested values the writer left out of `xml` (LF line endings) and describe, in
 * `note`, what is not in the file. `note` is '' when everything asked for is there.
 */
export function applyNestedCreateValues(
  xml: string,
  objectType: string,
  properties: unknown,
  /** Name the list members missing from a table too. The create leaves that to its reconcile. */
  nameMissing = objectType === 'table-extension',
): { xml: string; note: string } {
  if (typeof properties !== 'object' || properties === null) return { xml, note: '' };
  const props = properties as Rec;
  // A table's go through its reconcile, which also names what it cannot place.
  if (objectType !== 'table') xml = addMissingRootScalars(xml, props);
  if (!LISTS_OF[objectType]) return { xml, note: '' };
  const lines: string[] = [];

  if (objectType === 'table' || objectType === 'table-extension') {
    const patched = applyFieldPropertyPatches(xml, fieldPropertiesFromSpecs(entries(props.fields)));
    xml = patched.xml;
    lines.push(...patched.failed);

    for (const ix of entries(props.indexes)) {
      const found = typeof ix.enabled === 'boolean' ? findIndexBlock(xml, String(ix.name)) : null;
      if (!found) continue; // an index that is not in the file is reported as a whole
      xml = xml.slice(0, found.start) + setIndexProperty(found.block, 'Enabled', ix.enabled ? 'Yes' : 'No').block + xml.slice(found.end);
    }

    const unit = detectIndentUnit(xml);
    for (const r of entries(props.relations)) {
      const wanted: Array<[string, unknown]> = [
        ['Cardinality', r.cardinality], ['OnDelete', r.onDelete ?? r.OnDelete],
        ['RelatedTableCardinality', r.relatedTableCardinality], ['RelationshipType', r.relationshipType],
      ];
      for (const [element, value] of wanted) {
        if (typeof value === 'string') xml = setRelationChild(xml, unit, String(r.name), element, value);
      }
    }
  }
  if (nameMissing) {
    for (const d of findDroppedTableCollections(xml, props)) {
      lines.push(`${d.plural} ${d.missing.join(', ')}: add with operation="${d.repair}"`);
    }
  }
  if (objectType === 'table-extension' && entries(props.methods).length > 0) {
    lines.push(`methods ${entries(props.methods).map(m => m.name).join(', ')}: a table extension holds none, create a class-extension of the table`);
  }
  lines.push(...findUnread(objectType, props));

  return { xml, note: lines.length ? `\n⚠️ NOT written (the create has no place for it):\n${lines.map(l => `   • ${l}`).join('\n')}` : '' };
}
