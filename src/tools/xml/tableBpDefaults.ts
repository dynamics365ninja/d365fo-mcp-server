/**
 * Structural best-practice defaults for a NEW AxTable, applied to the XML a
 * create wrote (bridge, smart builder or template). A table that already existed
 * gets the much smaller set of applyNewMemberDefaults.
 *
 * Every rule here is one xppbp reported on tables this server created, with the
 * checker's own message:
 *
 *   BPErrorTableFieldNotInFieldGroup      "The table's field is not a member of a field group."
 *   BPErrorTableMissingGroupAutoReport    "The table has no fields in the AutoReport field group."
 *   BPErrorTablePrimaryKeyEditable        "The primary key must not be editable."
 *   BPErrorTablePrimaryKeyNotMandatory    "The primary key must be mandatory."
 *   BPErrorEDTNotMigrated                 "The relation under the extended data type (EDT) 'ItemId'
 *                                          must be migrated to table relation."
 *   BPUpgradeMetadataEDTRelation          "EDT relation found in field ItemId of table … It should be
 *                                          migrated to a regular table relation."
 *   BPCheckMissingDeleteActions           "Delete actions missing in table … which is related to
 *                                          table UnitOfMeasure with relation name UnitOfMeasure"
 *   BPUpgradeMetadataDeleteAction         "DeleteAction InventTable has no explicit relation set."
 *   BPErrorTableRelationshipPropertiesCompleteness
 *                                         "Relation properties [RelationshipType,
 *                                          RelatedTableCardinality, Cardinality] … are not set."
 *
 * What each fix writes, and where the shape comes from:
 *
 *   • Key fields (the PrimaryIndex's and every AlternateKey index's) get
 *     <AllowEdit>No</AllowEdit> and <Mandatory>Yes</Mandatory>, as on the
 *     shipped staging tables (AbbreviationsStaging.StagingIdx: DefinitionGroup,
 *     ExecutionId, …). A field whose XML already says AllowEdit=Yes or
 *     Mandatory=No is a choice somebody made and is left alone.
 *   • A field in no group joins AutoReport; when every field already sits in a
 *     custom group, AutoReport gets the first five so it is not empty.
 *   • A field whose EDT carries a relation gets the table relation that EDT
 *     describes (its AxEdtRelation / AxEdtTableReference), unless it sets
 *     IgnoreEDTRelation=Yes or a relation already constrains it. TempDB tables
 *     included: the checker reports them too.
 *   • A field or relation marked IsSystemGenerated=Yes is the platform's own
 *     (the fields and the DataEntity relation of a data entity's staging table)
 *     and gets no relation and no OnDelete. The shipped staging tables carry
 *     neither, and Restricted there would block deleting the referenced record
 *     while imported rows wait in staging.
 *   • Every relation without <OnDelete> gets Restricted — the relation is
 *     where the platform keeps delete behaviour now. A relation with only a
 *     Name and RelatedTable (what the bridge's AddRelation writes) also gets
 *     Cardinality ZeroMore, RelatedTableCardinality ZeroOne (ExactlyOne when
 *     every constrained field is mandatory) and RelationshipType Association,
 *     the values the shipped SalesQuotationLine → InventTable relation uses.
 *   • With `dropWriterDeleteActions`, a delete action this server's own smart
 *     writers added for a relation target (Table = RelatedTable, no Relation)
 *     is removed. It sat on the CHILD table pointing at the parent, so
 *     "Restricted" blocked deleting the child's own rows whenever the parent
 *     row existed, and xppbp flagged it as having no explicit relation. The
 *     relation's OnDelete=Restricted states the intended rule the right way
 *     round. Only set this for XML a writer produced, never for caller XML.
 */

import { upsertTableFieldProperty, detectIndentUnit } from './tableFieldPropertyEdit.js';
import { upsertAxTableProperty } from '../../utils/axTablePropertyOrder.js';
import { escapeXml } from '../../utils/xmlEscape.js';

/** Where a field's EDT relation points. */
export interface EdtRelationTarget {
  table: string;
  relatedField: string;
  /** The EDT's own XML has `<AxEdtRelation>`: xppbp holds the field not migrated until it ignores that. */
  legacy?: boolean;
}

export interface TableBpDefaultsOptions {
  /** EDT name (any case) → the relation that EDT declares. */
  edtRelations?: Record<string, EdtRelationTarget>;
  /** Relation name (any case) → the OnDelete the caller asked for. */
  relationOnDelete?: Record<string, string>;
  /**
   * Fields (any case) the CALLER's own relations constrain. When such a field's EDT also carries a
   * relation it gets IgnoreEDTRelation=Yes: the table relation replaces the EDT's (xppbp otherwise
   * reports BPErrorEDTNotMigrated). A relation this module writes itself sets it as it is written, for
   * an EDT marked `legacy`; those fields are not listed, so a second pass changes nothing.
   */
  callerRelatedFields?: readonly string[];
  /** Fields the caller asked to be optional (mandatory: false): not made mandatory as key fields. */
  optionalFields?: readonly string[];
  /** Remove the parent-pointing delete actions the smart writers add (see above). */
  dropWriterDeleteActions?: boolean;
}

export interface TableBpDefaultsResult {
  xml: string;
  /** One line per fix, for the create response. */
  notes: string[];
}

/** Fields the platform adds, never declared under <Fields>. */
const SYSTEM_FIELDS = new Set([
  'recid', 'recversion', 'dataareaid', 'partition', 'tableid',
  'createdby', 'createddatetime', 'createdtransactionid',
  'modifiedby', 'modifieddatetime', 'modifiedtransactionid',
]);

/** AxTableRelation children in serialised order (shipped relations, e.g. SalesQuotationLine). */
const RELATION_ELEMENT_ORDER = [
  'Name', 'Cardinality', 'CreateNavigationPropertyMethods', 'EDTReplacement', 'EntityRelationshipRole',
  'NavigationPropertyMethodNameOverride', 'OnDelete', 'RelatedTable', 'RelatedTableCardinality',
  'RelatedTableRole', 'RelationshipType', 'Role', 'UseDefaultRoleNames', 'Validate', 'Constraints', 'Index',
];

export const ON_DELETE_VALUES = ['None', 'Restricted', 'Cascade', 'CascadeRestricted'];

function esc(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

interface Block {
  start: number;
  end: number;
  text: string;
}

/** A table-level collection (`<Fields>`, `<Relations>`, …) at indent `u`, or null. */
function section(xml: string, u: string, name: string): Block | null {
  const open = new RegExp(`^${esc(u)}<${name}(\\s*/>|>)[ \\t]*\\n`, 'm').exec(xml);
  if (!open) return null;
  if (open[1].endsWith('/>')) return { start: open.index, end: open.index + open[0].length, text: open[0] };
  const close = new RegExp(`^${esc(u)}</${name}>[ \\t]*\\n`, 'm');
  const rest = xml.slice(open.index);
  const c = close.exec(rest);
  if (!c) return null;
  const end = open.index + c.index + c[0].length;
  return { start: open.index, end, text: xml.slice(open.index, end) };
}

/** The member blocks of a collection: each `<Tag …>` … `</Tag>` at indent `u2`. */
function members(sectionText: string, u2: string, tag: string): Block[] {
  const out: Block[] = [];
  const re = new RegExp(`^${esc(u2)}<${tag}\\b[^\\n]*\\n(?:[\\s\\S]*?)^${esc(u2)}</${tag}>[ \\t]*\\n`, 'gm');
  for (const m of sectionText.matchAll(re)) out.push({ start: m.index!, end: m.index! + m[0].length, text: m[0] });
  return out;
}

function child(blockText: string, u3: string, name: string): string | undefined {
  return new RegExp(`^${esc(u3)}<${name}>\\s*([^<]*?)\\s*</${name}>`, 'm').exec(blockText)?.[1];
}

interface FieldInfo {
  name: string;
  edt?: string;
  allowEdit?: string;
  mandatory?: string;
  ignoreEdtRelation?: string;
  systemGenerated?: boolean;
}

function readFields(xml: string, u: string): FieldInfo[] {
  const s = section(xml, u, 'Fields');
  if (!s) return [];
  const u3 = u.repeat(3);
  return members(s.text, u.repeat(2), 'AxTableField').map(b => ({
    name: child(b.text, u3, 'Name') ?? '',
    edt: child(b.text, u3, 'ExtendedDataType'),
    allowEdit: child(b.text, u3, 'AllowEdit'),
    mandatory: child(b.text, u3, 'Mandatory'),
    ignoreEdtRelation: child(b.text, u3, 'IgnoreEDTRelation'),
    systemGenerated: /^yes$/i.test(child(b.text, u3, 'IsSystemGenerated') ?? ''),
  })).filter(f => f.name.length > 0);
}

/** The table's own <Name> and its top-level property (outside every collection). */
function topLevel(xml: string, u: string, name: string): string | undefined {
  return new RegExp(`^${esc(u)}<${name}>\\s*([^<]*?)\\s*</${name}>`, 'm').exec(xml)?.[1];
}

// ── Key fields ──────────────────────────────────────────────────────────────

function keyFieldNames(xml: string, u: string): string[] {
  const s = section(xml, u, 'Indexes');
  if (!s) return [];
  const u3 = u.repeat(3);
  const primary = topLevel(xml, u, 'PrimaryIndex')?.toLowerCase();
  const names = new Set<string>();
  for (const ix of members(s.text, u.repeat(2), 'AxTableIndex')) {
    const ixName = child(ix.text, u3, 'Name')?.toLowerCase();
    const isKey = /^yes$/i.test(child(ix.text, u3, 'AlternateKey') ?? '') || (!!primary && ixName === primary);
    if (!isKey) continue;
    for (const m of ix.text.matchAll(/<DataField>\s*([^<]*?)\s*<\/DataField>/g)) names.add(m[1]);
  }
  return [...names];
}

function applyKeyFields(xml: string, u: string, optionalFields: readonly string[], notes: string[]): string {
  const optional = new Set(optionalFields.map(n => n.toLowerCase()));
  const left: string[] = [];
  const fields = readFields(xml, u);
  const byName = new Map(fields.map(f => [f.name.toLowerCase(), f]));
  const done: string[] = [];
  for (const key of keyFieldNames(xml, u)) {
    if (SYSTEM_FIELDS.has(key.toLowerCase())) continue;
    const f = byName.get(key.toLowerCase());
    if (!f) continue;
    if (f.allowEdit === undefined) {
      const r = upsertTableFieldProperty(xml, f.name, 'AllowEdit', 'No');
      if (r.ok) xml = r.xml!;
    }
    if (optional.has(key.toLowerCase())) {
      left.push(f.name);
      continue;
    }
    if (f.mandatory === undefined) {
      const r = upsertTableFieldProperty(xml, f.name, 'Mandatory', 'Yes');
      if (r.ok) xml = r.xml!;
    }
    if (f.allowEdit === undefined || f.mandatory === undefined) done.push(f.name);
  }
  if (done.length > 0) notes.push(`key fields AllowEdit=No, Mandatory=Yes: ${done.join(', ')}`);
  if (left.length > 0) notes.push(`key fields AllowEdit=No, left optional as asked (mandatory: false): ${left.join(', ')}`);
  return xml;
}

// ── Field groups ────────────────────────────────────────────────────────────

function renderGroupField(u: string, field: string): string {
  return `${u.repeat(4)}<AxTableFieldGroupField>\n${u.repeat(5)}<DataField>${escapeXml(field)}</DataField>\n${u.repeat(4)}</AxTableFieldGroupField>\n`;
}

/** Append `fields` to the group `groupName`, creating the group (first) when missing. */
function addToGroup(xml: string, u: string, groupName: string, fields: string[]): string {
  const u2 = u.repeat(2);
  const u3 = u.repeat(3);
  const rendered = fields.map(f => renderGroupField(u, f)).join('');
  let s = section(xml, u, 'FieldGroups');
  if (!s) return xml;
  if (s.text.trimEnd().endsWith('/>')) {
    const expanded = `${u}<FieldGroups>\n${u}</FieldGroups>\n`;
    xml = xml.slice(0, s.start) + expanded + xml.slice(s.end);
    s = section(xml, u, 'FieldGroups')!;
  }
  const group = members(s.text, u2, 'AxTableFieldGroup').find(
    g => child(g.text, u3, 'Name')?.toLowerCase() === groupName.toLowerCase(),
  );
  if (!group) {
    const block = `${u2}<AxTableFieldGroup>\n${u3}<Name>${groupName}</Name>\n${u3}<Fields>\n${rendered}${u3}</Fields>\n${u2}</AxTableFieldGroup>\n`;
    const at = s.start + s.text.indexOf('\n') + 1;
    return xml.slice(0, at) + block + xml.slice(at);
  }
  const gStart = s.start + group.start;
  let text = group.text;
  const empty = new RegExp(`^${esc(u3)}<Fields\\s*/>[ \\t]*\\n`, 'm');
  const close = new RegExp(`^${esc(u3)}</Fields>[ \\t]*\\n`, 'm');
  if (empty.test(text)) {
    text = text.replace(empty, () => `${u3}<Fields>\n${rendered}${u3}</Fields>\n`);
  } else if (close.test(text)) {
    text = text.replace(close, m => rendered + m);
  } else {
    text = text.replace(new RegExp(`^${esc(u2)}</AxTableFieldGroup>`, 'm'), m => `${u3}<Fields>\n${rendered}${u3}</Fields>\n${m}`);
  }
  return xml.slice(0, gStart) + text + xml.slice(gStart + group.text.length);
}

function groupedFieldNames(xml: string, u: string): Set<string> {
  const s = section(xml, u, 'FieldGroups');
  const set = new Set<string>();
  if (!s) return set;
  for (const m of s.text.matchAll(/<DataField>\s*([^<]*?)\s*<\/DataField>/g)) set.add(m[1].toLowerCase());
  return set;
}

function autoReportFields(xml: string, u: string): string[] {
  const s = section(xml, u, 'FieldGroups');
  if (!s) return [];
  const u3 = u.repeat(3);
  const g = members(s.text, u.repeat(2), 'AxTableFieldGroup').find(x => child(x.text, u3, 'Name') === 'AutoReport');
  return g ? [...g.text.matchAll(/<DataField>\s*([^<]*?)\s*<\/DataField>/g)].map(m => m[1]) : [];
}

function applyFieldGroups(xml: string, u: string, notes: string[]): string {
  const fields = readFields(xml, u).filter(f => !SYSTEM_FIELDS.has(f.name.toLowerCase()));
  if (fields.length === 0 || !section(xml, u, 'FieldGroups')) return xml;
  const grouped = groupedFieldNames(xml, u);
  const missing = fields.map(f => f.name).filter(n => !grouped.has(n.toLowerCase()));
  if (missing.length > 0) {
    xml = addToGroup(xml, u, 'AutoReport', missing);
    notes.push(`added to field group AutoReport (every field needs a group): ${missing.join(', ')}`);
  }
  if (autoReportFields(xml, u).length === 0) {
    const first = fields.slice(0, 5).map(f => f.name);
    xml = addToGroup(xml, u, 'AutoReport', first);
    notes.push(`AutoReport filled so it is not empty: ${first.join(', ')}`);
  }
  return xml;
}

// ── Relations ───────────────────────────────────────────────────────────────

interface RelationInfo {
  block: Block;
  name: string;
  relatedTable?: string;
  constrainedFields: string[];
}

function readRelations(xml: string, u: string): { section: Block | null; relations: RelationInfo[] } {
  const s = section(xml, u, 'Relations');
  if (!s) return { section: null, relations: [] };
  const u3 = u.repeat(3);
  const relations = members(s.text, u.repeat(2), 'AxTableRelation').map(b => ({
    block: b,
    name: child(b.text, u3, 'Name') ?? '',
    relatedTable: child(b.text, u3, 'RelatedTable'),
    constrainedFields: [...b.text.matchAll(/<Field>\s*([^<]*?)\s*<\/Field>/g)].map(m => m[1]),
  }));
  return { section: s, relations };
}

function renderRelation(u: string, name: string, target: EdtRelationTarget, field: string, mandatory: boolean): string {
  const u2 = u.repeat(2);
  const u3 = u.repeat(3);
  const u4 = u.repeat(4);
  const u5 = u.repeat(5);
  return (
    `${u2}<AxTableRelation>\n` +
    `${u3}<Name>${escapeXml(name)}</Name>\n` +
    `${u3}<Cardinality>ZeroMore</Cardinality>\n` +
    `${u3}<OnDelete>Restricted</OnDelete>\n` +
    `${u3}<RelatedTable>${escapeXml(target.table)}</RelatedTable>\n` +
    `${u3}<RelatedTableCardinality>${mandatory ? 'ExactlyOne' : 'ZeroOne'}</RelatedTableCardinality>\n` +
    `${u3}<RelationshipType>Association</RelationshipType>\n` +
    `${u3}<Constraints>\n` +
    `${u4}<AxTableRelationConstraint xmlns=""\n${u5}i:type="AxTableRelationConstraintField">\n` +
    `${u5}<Name>${escapeXml(field)}</Name>\n` +
    `${u5}<Field>${escapeXml(field)}</Field>\n` +
    `${u5}<RelatedField>${escapeXml(target.relatedField)}</RelatedField>\n` +
    `${u4}</AxTableRelationConstraint>\n` +
    `${u3}</Constraints>\n` +
    `${u2}</AxTableRelation>\n`
  );
}

/**
 * Whether a relation would tie a field to itself: the EDT of a table's key usually points at
 * that key (CustAccount on CustTable.AccountNum), and a relation from a key to itself says
 * nothing, while OnDelete=Restricted on it can only get in the way of deleting the row. Of 962
 * shipped fields in this position, 933 have no such relation. Another field of the same table with that EDT is a real hierarchy
 * (a parent pointer) and is not this case.
 */
export function isOwnKeyEdtRelation(table: string, field: string, target: EdtRelationTarget): boolean {
  return target.table.toLowerCase() === table.toLowerCase() && target.relatedField.toLowerCase() === field.toLowerCase();
}

function applyEdtRelations(
  xml: string,
  u: string,
  edtRelations: Record<string, EdtRelationTarget>,
  notes: string[],
  callerRelatedFields: readonly string[] = [],
): string {
  const callerRelated = new Set(callerRelatedFields.map(f => f.toLowerCase()));
  const lookup = new Map(Object.entries(edtRelations).map(([k, v]) => [k.toLowerCase(), v]));
  if (lookup.size === 0) return xml;
  const { relations } = readRelations(xml, u);
  const covered = new Set(relations.flatMap(r => r.constrainedFields.map(f => f.toLowerCase())));
  const usedNames = new Set(relations.map(r => r.name.toLowerCase()));
  const added: string[] = [];
  const ignored: string[] = [];
  let rendered = '';
  const ownTable = topLevel(xml, u, 'Name') ?? '';
  for (const f of readFields(xml, u)) {
    if (!f.edt || f.systemGenerated || /^yes$/i.test(f.ignoreEdtRelation ?? '')) continue;
    const target = lookup.get(f.edt.toLowerCase());
    if (!target || isOwnKeyEdtRelation(ownTable, f.name, target)) continue;
    if (covered.has(f.name.toLowerCase())) {
      if (!callerRelated.has(f.name.toLowerCase())) continue;
      // The table already relates this field itself, but the EDT still carries its own
      // relation: xppbp reports it as not migrated (BPErrorEDTNotMigrated,
      // BPUpgradeMetadataEDTRelation) until the field says it is ignored.
      const r = upsertTableFieldProperty(xml, f.name, 'IgnoreEDTRelation', 'Yes');
      if (r.ok) { xml = r.xml!; ignored.push(f.name); }
      continue;
    }
    const name = [target.table, f.name, `${target.table}_${f.name}`].find(n => !usedNames.has(n.toLowerCase()));
    if (!name) continue;
    usedNames.add(name.toLowerCase());
    covered.add(f.name.toLowerCase());
    rendered += renderRelation(u, name, target, f.name, /^yes$/i.test(f.mandatory ?? ''));
    added.push(`${f.name} → ${target.table}.${target.relatedField}`);
    if (target.legacy) {
      const r = upsertTableFieldProperty(xml, f.name, 'IgnoreEDTRelation', 'Yes');
      if (r.ok) { xml = r.xml!; ignored.push(f.name); }
    }
  }
  if (ignored.length > 0) notes.push(`IgnoreEDTRelation=Yes (the table relation replaces the EDT's): ${ignored.join(', ')}`);
  if (!rendered) return xml;
  const s = section(xml, u, 'Relations');
  if (!s) return xml;
  if (s.text.trimEnd().endsWith('/>')) {
    xml = xml.slice(0, s.start) + `${u}<Relations>\n${rendered}${u}</Relations>\n` + xml.slice(s.end);
  } else {
    const closeAt = s.start + s.text.lastIndexOf(`${u}</Relations>`);
    xml = xml.slice(0, closeAt) + rendered + xml.slice(closeAt);
  }
  notes.push(`table relations for EDT relations: ${added.join(', ')}`);
  return xml;
}

/** Insert `<name>value</name>` into a relation block at its canonical position. */
function upsertRelationChild(text: string, u3: string, name: string, value: string): string {
  const existing = new RegExp(`^${esc(u3)}<${name}>[^<]*</${name}>`, 'm');
  if (existing.test(text)) return text;
  const rank = RELATION_ELEMENT_ORDER.indexOf(name);
  const line = `${u3}<${name}>${value}</${name}>\n`;
  for (const m of text.matchAll(new RegExp(`^${esc(u3)}<(\\w+)[\\s/>]`, 'gm'))) {
    const r = RELATION_ELEMENT_ORDER.indexOf(m[1]);
    if (r > rank) return text.slice(0, m.index) + line + text.slice(m.index);
  }
  return text;
}

function applyRelationProperties(
  xml: string,
  u: string,
  onDelete: Record<string, string>,
  notes: string[],
  /** Relations (lower case) that were in the file before: left as they are. */
  existing: ReadonlySet<string> = new Set(),
): string {
  const { section: s, relations } = readRelations(xml, u);
  if (!s || relations.length === 0) return xml;
  const u3 = u.repeat(3);
  const wanted = new Map(Object.entries(onDelete).map(([k, v]) => [k.toLowerCase(), v]));
  const mandatory = new Set(readFields(xml, u).filter(f => /^yes$/i.test(f.mandatory ?? '')).map(f => f.name.toLowerCase()));
  const onDeleteSet: string[] = [];
  const completed: string[] = [];
  // Back to front, so earlier offsets stay valid.
  for (const r of [...relations].reverse()) {
    if (existing.has(r.name.toLowerCase())) continue;
    let text = r.block.text;
    if (/^yes$/i.test(child(text, u3, 'IsSystemGenerated') ?? '')) continue;
    const asked = wanted.get(r.name.toLowerCase());
    const value = ON_DELETE_VALUES.find(v => v.toLowerCase() === (asked ?? 'Restricted').toLowerCase()) ?? 'Restricted';
    if (child(text, u3, 'OnDelete') === undefined) {
      text = upsertRelationChild(text, u3, 'OnDelete', value);
      onDeleteSet.push(`${r.name}=${value}`);
    }
    const before = text;
    text = upsertRelationChild(text, u3, 'Cardinality', 'ZeroMore');
    const allMandatory = r.constrainedFields.length > 0 && r.constrainedFields.every(f => mandatory.has(f.toLowerCase()));
    text = upsertRelationChild(text, u3, 'RelatedTableCardinality', allMandatory ? 'ExactlyOne' : 'ZeroOne');
    text = upsertRelationChild(text, u3, 'RelationshipType', 'Association');
    if (text !== before) completed.push(r.name);
    if (text !== r.block.text) {
      const at = s.start + r.block.start;
      xml = xml.slice(0, at) + text + xml.slice(at + r.block.text.length);
    }
  }
  if (onDeleteSet.length > 0) notes.push(`relation OnDelete: ${onDeleteSet.reverse().join(', ')}`);
  if (completed.length > 0) {
    notes.push(`relation Cardinality/RelatedTableCardinality/RelationshipType completed: ${completed.reverse().join(', ')}`);
  }
  return xml;
}

/** Set `<element>` of the relation `name` to `value`, in serialised order; no such relation, no change. */
export function setRelationChild(xml: string, u: string, name: string, element: string, value: string): string {
  const { section: s, relations } = readRelations(xml, u);
  const r = relations.find(x => x.name.toLowerCase() === name.toLowerCase());
  if (!s || !r) return xml;
  const u3 = u.repeat(3);
  const without = r.block.text.replace(new RegExp(`^${esc(u3)}<${element}>[^<]*</${element}>[ \\t]*\\n`, 'm'), '');
  const at = s.start + r.block.start;
  return xml.slice(0, at) + upsertRelationChild(without, u3, element, value) + xml.slice(at + r.block.text.length);
}

function dropWriterDeleteActions(xml: string, u: string, notes: string[]): string {
  const s = section(xml, u, 'DeleteActions');
  if (!s || s.text.trimEnd().endsWith('/>')) return xml;
  const targets = new Set(readRelations(xml, u).relations.map(r => (r.relatedTable ?? '').toLowerCase()));
  const u3 = u.repeat(3);
  const all = members(s.text, u.repeat(2), 'AxTableDeleteAction');
  const drop = all.filter(d =>
    child(d.text, u3, 'Relation') === undefined && targets.has((child(d.text, u3, 'Table') ?? '').toLowerCase()));
  if (drop.length === 0) return xml;
  let text = s.text;
  for (const d of [...drop].reverse()) text = text.slice(0, d.start) + text.slice(d.end);
  if (drop.length === all.length) text = `${u}<DeleteActions />\n`;
  // Say what the relation really carries. This text used to claim "OnDelete=Restricted" whatever
  // the relation held, so a table created with onDelete:"Cascade" was reported as Restricted.
  const dropped = new Set(drop.map(d => (child(d.text, u3, 'Table') ?? '').toLowerCase()));
  const carried = readRelations(xml, u).relations
    .filter(r => dropped.has((r.relatedTable ?? '').toLowerCase()))
    .map(r => `${r.name}=${child(r.block.text, u3, 'OnDelete') ?? 'None'}`);
  notes.push(
    `removed ${drop.length} delete action(s) on related parent table(s) (${drop.map(d => child(d.text, u3, 'Table')).join(', ')}) ` +
    `from the new table: they blocked deleting its own rows. The parent tables are unchanged; OnDelete of this table's relations decides` +
    (carried.length > 0 ? ` (${carried.join(', ')})` : ''),
  );
  return xml.slice(0, s.start) + text + xml.slice(s.end);
}

/**
 * Apply every structural BP default to a new AxTable document. Anything that is
 * not an AxTable comes back unchanged. CRLF documents keep their line endings.
 */
/**
 * ReplacementKey on a table with an alternate key (BPTableWithRecIdIndexMissingReplacementKey).
 * The bridge's smart create sets it; the writers it falls back to did not, and said nothing.
 */
function applyReplacementKey(xml: string, u: string, notes: string[]): string {
  const s = section(xml, u, 'Indexes');
  if (!s || topLevel(xml, u, 'ReplacementKey')) return xml;
  const u3 = u.repeat(3);
  const keys = members(s.text, u.repeat(2), 'AxTableIndex')
    .filter(ix => /^yes$/i.test(child(ix.text, u3, 'AlternateKey') ?? '') && !/<DataField>\s*RecId\s*</i.test(ix.text))
    .map(ix => child(ix.text, u3, 'Name') ?? '')
    .filter(Boolean);
  const primary = topLevel(xml, u, 'PrimaryIndex')?.toLowerCase();
  const key = keys.find(k => k.toLowerCase() === primary) ?? keys[0];
  const out = key ? upsertAxTableProperty(xml, 'ReplacementKey', key) : null;
  if (!out) return xml;
  notes.push(`ReplacementKey=${key} (xppbp expects one where an alternate key exists)`);
  return out;
}

export function applyTableBpDefaults(xml: string, options: TableBpDefaultsOptions = {}): TableBpDefaultsResult {
  if (!/<AxTable[\s>]/.test(xml)) return { xml, notes: [] };
  const crlf = /\r\n/.test(xml);
  let x = crlf ? xml.replace(/\r\n/g, '\n') : xml;
  const u = detectIndentUnit(x);
  const notes: string[] = [];

  x = applyKeyFields(x, u, options.optionalFields ?? [], notes);
  x = applyFieldGroups(x, u, notes);
  if (options.edtRelations) x = applyEdtRelations(x, u, options.edtRelations, notes, options.callerRelatedFields);
  x = applyRelationProperties(x, u, options.relationOnDelete ?? {}, notes);
  if (options.dropWriterDeleteActions) {
    x = dropWriterDeleteActions(x, u, notes);
    x = applyReplacementKey(x, u, notes);
  }

  if (notes.length === 0) return { xml, notes };
  return { xml: crlf ? x.replace(/\n/g, '\r\n') : x, notes };
}

/** Lower-case names of the `<tag>` members of a table document, whatever its indentation. */
function memberNames(xml: string, tag: 'AxTableField' | 'AxTableRelation'): Set<string> {
  const blocks = xml.matchAll(new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?</${tag}>`, 'g'));
  return new Set([...blocks].map(b => (/<Name>\s*([^<]*?)\s*<\/Name>/.exec(b[0])?.[1] ?? '').toLowerCase()));
}

/** AutoReport is a system group: a table whose XML leaves out <FieldGroups> gets the section. */
function ensureFieldGroups(xml: string, u: string): string {
  if (section(xml, u, 'FieldGroups')) return xml;
  return xml.replace(new RegExp(`^${esc(u)}<Fields[\\s/>]`, 'm'), m => `${u}<FieldGroups>\n${u}</FieldGroups>\n${m}`);
}

/**
 * The defaults for a table that already existed: only what `after` adds to `before` is touched.
 * A new relation gets the relation properties, and a new field that is in no field group joins
 * AutoReport, as on a new table. Nothing else is written, so an existing table keeps every
 * property nobody asked to change. A table extension comes back unchanged.
 */
export function applyNewMemberDefaults(
  before: string,
  after: string,
  relationOnDelete: Record<string, string> = {},
): TableBpDefaultsResult {
  const unchanged = { xml: after, notes: [] };
  if (!/<AxTable[\s>]/.test(before) || !/<AxTable[\s>]/.test(after)) return unchanged;
  const crlf = /\r\n/.test(after);
  let x = crlf ? after.replace(/\r\n/g, '\n') : after;
  const u = detectIndentUnit(x);
  const notes: string[] = [];

  const leaveAlone = [memberNames(before, 'AxTableField'), groupedFieldNames(x, u), SYSTEM_FIELDS];
  const newFields = readFields(x, u).map(f => f.name)
    .filter(n => !leaveAlone.some(names => names.has(n.toLowerCase())));
  if (newFields.length > 0) {
    x = addToGroup(ensureFieldGroups(x, u), u, 'AutoReport', newFields);
    notes.push(`new fields added to field group AutoReport: ${newFields.join(', ')}`);
  }

  x = applyRelationProperties(x, u, relationOnDelete, notes, memberNames(before, 'AxTableRelation'));

  if (notes.length === 0) return unchanged;
  return { xml: crlf ? x.replace(/\n/g, '\r\n') : x, notes };
}

/**
 * Every property of a new table that the caller did not ask for, as `Name=value`. Read from the
 * finished file, because several writers add defaults and none knows those of the others.
 */
export function unaskedTableProperties(xml: string, asked: Record<string, unknown> | undefined): string[] {
  const known = new Set(['name', ...Object.keys(asked ?? {}).map(k => k.toLowerCase())]);
  return xml.split(/\r?\n/)
    .map(line => /^(?:\t| {2})<(\w+)>([^<]+)<\/(\w+)>$/.exec(line))
    .filter(m => m !== null && m[1] === m[3] && !known.has(m[1].toLowerCase()))
    .map(m => `${m![1]}=${m![2]}`);
}

/** `AutoReport: A, B` for each system field group that holds fields and was not asked for. */
export function unaskedAutoGroups(xml: string, asked: Record<string, unknown> | undefined): string[] {
  const groups = Array.isArray(asked?.fieldGroups) ? (asked.fieldGroups as Array<{ name?: unknown } | null>) : [];
  const known = new Set(groups.map(g => String(g?.name ?? '').toLowerCase()));
  return [...xml.matchAll(/<AxTableFieldGroup>\s*<Name>(Auto\w+)<\/Name>([\s\S]*?)<\/AxTableFieldGroup>/g)]
    .filter(m => !known.has(m[1].toLowerCase()))
    .map(m => ({ name: m[1], fields: [...m[2].matchAll(/<DataField>([^<]+)<\/DataField>/g)].map(f => f[1]) }))
    .filter(g => g.fields.length > 0)
    .map(g => `${g.name}: ${g.fields.join(', ')}`);
}

/** Caller-facing note for the create response, or '' when nothing changed. */
export function renderTableBpDefaultsNote(r: TableBpDefaultsResult): string {
  if (r.notes.length === 0) return '';
  return `\n📋 BP defaults written after the create:\n${r.notes.map(n => `   • ${n}`).join('\n')}`;
}

/** The fields a create's relations[] constrain (constraints[].field, or fieldName). */
export function relationFieldsFromSpecs(relations: unknown): string[] {
  const out: string[] = [];
  if (!Array.isArray(relations)) return out;
  for (const r of relations) {
    const cs = (r as Record<string, unknown> | null)?.constraints;
    if (!Array.isArray(cs)) continue;
    for (const c of cs) {
      const f = (c as Record<string, unknown> | null)?.field ?? (c as Record<string, unknown> | null)?.fieldName;
      if (typeof f === 'string') out.push(f);
    }
  }
  return out;
}

/** relations[].onDelete from a create's properties, keyed by relation name. */
export function relationOnDeleteFromSpecs(relations: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!Array.isArray(relations)) return out;
  for (const r of relations) {
    if (!r || typeof r !== 'object') continue;
    const rec = r as Record<string, unknown>;
    const name = rec.name ?? rec.relationName;
    const on = rec.onDelete ?? rec.OnDelete;
    if (typeof name === 'string' && typeof on === 'string') out[name] = on;
  }
  return out;
}

/**
 * The OnDelete a named relation of a table document carries: the value, `null` when the
 * relation has none, `undefined` when the document holds no relation of that name.
 */
export function readRelationOnDelete(xml: string, relationName: string): string | null | undefined {
  if (!/<AxTable(?:Extension)?[\s>]/.test(xml)) return undefined;
  const x = xml.replace(/\r\n/g, '\n');
  const u = detectIndentUnit(x);
  const wanted = relationName.trim().toLowerCase();
  const rel = readRelations(x, u).relations.find(r => r.name.toLowerCase() === wanted);
  if (!rel) return undefined;
  return child(rel.block.text, u.repeat(3), 'OnDelete') ?? null;
}

/**
 * Whether xppc rejects a delete action that names a relation carrying this OnDelete.
 *
 * Probed with xppc 7.0.7996.33 on tables declaring the relation on the delete action's
 * Table: Restricted, Cascade and CascadeRestricted all fail with "The delete action is
 * specified in both the DeleAction node, and the OnDelete property of the relation", while
 * an absent OnDelete and an explicit None build clean. The 71 shipped delete actions that
 * name such a relation all have none (tests/tools/deleteActionRelation.test.ts keeps the
 * evidence). Say it once here: the create writer's default (Restricted on every relation)
 * is exactly what trips it.
 */
export function onDeleteConflictsWithDeleteAction(onDelete: string | null | undefined): boolean {
  return !!onDelete && onDelete.trim().toLowerCase() !== 'none';
}

export type RelationOnDeleteResult =
  | { ok: true; xml: string; changed: boolean; value: string; previous?: string }
  | { ok: false; error: string };

/**
 * Set `<OnDelete>` on an existing relation of an AxTable or AxTableExtension, in
 * the element order shipped metadata uses (after Cardinality … NavigationProperty…,
 * before RelatedTable), replacing a value already there. The fix for
 * BPCheckMissingDeleteActions on a relation that already exists, which no other
 * operation could write. Undefined when the document has no relation of that
 * name (the caller then adds it).
 */
export function setRelationOnDelete(xml: string, relationName: string, onDelete: string): RelationOnDeleteResult | undefined {
  const value = ON_DELETE_VALUES.find(v => v.toLowerCase() === String(onDelete).trim().toLowerCase());
  if (!value) {
    return { ok: false, error: `Invalid OnDelete ${JSON.stringify(onDelete)}. Use ${ON_DELETE_VALUES.join(', ')}.` };
  }
  if (!/<AxTable(?:Extension)?[\s>]/.test(xml)) return undefined;
  const crlf = /\r\n/.test(xml);
  const x = crlf ? xml.replace(/\r\n/g, '\n') : xml;
  const u = detectIndentUnit(x);
  const u3 = u.repeat(3);
  const { section: s, relations } = readRelations(x, u);
  const rel = relations.find(r => r.name.toLowerCase() === relationName.trim().toLowerCase());
  if (!s || !rel) return undefined;
  const previous = child(rel.block.text, u3, 'OnDelete');
  if (previous === value) return { ok: true, xml, changed: false, value, previous };
  const text =
    previous === undefined
      ? upsertRelationChild(rel.block.text, u3, 'OnDelete', value)
      : rel.block.text.replace(new RegExp(`^(${esc(u3)}<OnDelete>)[^<]*(</OnDelete>)`, 'm'), `$1${value}$2`);
  if (text === rel.block.text) return { ok: false, error: `Could not place OnDelete in relation '${rel.name}'.` };
  const at = s.start + rel.block.start;
  const out = x.slice(0, at) + text + x.slice(at + rel.block.text.length);
  return { ok: true, xml: crlf ? out.replace(/\n/g, '\r\n') : out, changed: true, value, previous };
}

/** `validate` as Yes / No, from a boolean or a Yes/No-ish string; undefined when it is neither. */
export function parseRelationValidate(v: unknown): 'Yes' | 'No' | undefined {
  if (v === true) return 'Yes';
  if (v === false) return 'No';
  const s = String(v ?? '').trim().toLowerCase();
  if (s === 'yes' || s === 'true') return 'Yes';
  if (s === 'no' || s === 'false') return 'No';
  return undefined;
}

export type RelationValidateResult =
  | { ok: true; xml: string; changed: boolean; value: string; previous?: string }
  | { ok: false; error: string };

/**
 * Set `<Validate>` on an existing relation of an AxTable or AxTableExtension, in the element
 * order shipped metadata uses (after Tags / RelationshipType, before Constraints), replacing a
 * value already there and touching nothing else. Undefined when the document has no relation
 * of that name (the caller then adds it).
 */
export function setRelationValidate(xml: string, relationName: string, validate: unknown): RelationValidateResult | undefined {
  const value = parseRelationValidate(validate);
  if (!value) return { ok: false, error: `Invalid validate ${JSON.stringify(validate)}. Use true / false (Yes / No).` };
  if (!/<AxTable(?:Extension)?[\s>]/.test(xml)) return undefined;
  const crlf = /\r\n/.test(xml);
  const x = crlf ? xml.replace(/\r\n/g, '\n') : xml;
  const u = detectIndentUnit(x);
  const u3 = u.repeat(3);
  const { section: s, relations } = readRelations(x, u);
  const rel = relations.find(r => r.name.toLowerCase() === relationName.trim().toLowerCase());
  if (!s || !rel) return undefined;
  const previous = child(rel.block.text, u3, 'Validate');
  if (previous === value) return { ok: true, xml, changed: false, value, previous };
  let text: string;
  if (previous === undefined) {
    // Constraints always follows Validate; a relation without any gets it before its closing tag.
    text = upsertRelationChild(rel.block.text, u3, 'Validate', value);
    if (text === rel.block.text) {
      const close = rel.block.text.lastIndexOf(`${u.repeat(2)}</`);
      if (close < 0) return { ok: false, error: `Could not place Validate in relation '${rel.name}'.` };
      text = rel.block.text.slice(0, close) + `${u3}<Validate>${value}</Validate>\n` + rel.block.text.slice(close);
    }
  } else {
    text = rel.block.text.replace(new RegExp(`^(${esc(u3)}<Validate>)[^<]*(</Validate>)`, 'm'), `$1${value}$2`);
  }
  const at = s.start + rel.block.start;
  const out = x.slice(0, at) + text + x.slice(at + rel.block.text.length);
  return { ok: true, xml: crlf ? out.replace(/\n/g, '\r\n') : out, changed: true, value, previous };
}

/** RelatedTable and the (Field, RelatedField) pairs of a named relation; undefined when it is not there. */
export function readRelationDefinition(xml: string, relationName: string): { relatedTable?: string; pairs: string[] } | undefined {
  if (!/<AxTable(?:Extension)?[\s>]/.test(xml)) return undefined;
  const x = xml.replace(/\r\n/g, '\n');
  const u = detectIndentUnit(x);
  const rel = readRelations(x, u).relations.find(r => r.name.toLowerCase() === relationName.trim().toLowerCase());
  if (!rel) return undefined;
  const pairs = [...rel.block.text.matchAll(/<Field>\s*([^<]*?)\s*<\/Field>\s*<RelatedField>\s*([^<]*?)\s*<\/RelatedField>/g)]
    .map(m => `${m[1]}>${m[2]}`.toLowerCase()).sort();
  return { relatedTable: rel.relatedTable, pairs };
}

/**
 * Why a requested relation definition differs from the one the table already has, or null when it
 * matches (a value the caller did not send is not compared).
 */
export function relationDefinitionMismatch(
  xml: string,
  relationName: string,
  want: { relatedTable?: string; constraints?: Array<{ field?: string; relatedField?: string }> },
): string | null {
  const have = readRelationDefinition(xml, relationName);
  if (!have) return null;
  if (want.relatedTable && have.relatedTable && want.relatedTable.toLowerCase() !== have.relatedTable.toLowerCase()) {
    return `it relates to ${have.relatedTable}, not ${want.relatedTable}`;
  }
  if (want.constraints?.length) {
    const wanted = want.constraints.map(c => `${c.field ?? ''}>${c.relatedField ?? ''}`.toLowerCase()).sort();
    if (wanted.join('|') !== have.pairs.join('|')) return `its constraints are [${have.pairs.join(', ') || 'none'}], not [${wanted.join(', ')}]`;
  }
  return null;
}

/** Spec for inserting a new relation into an AxTable XML string. */
export interface InsertTableRelationSpec {
  name: string;
  relatedTable: string;
  constraints: Array<{ field: string; relatedField: string }>;
  cardinality?: string;
  relatedTableCardinality?: string;
  relationshipType?: string;
}

/**
 * Insert a new `<AxTableRelation>` into an AxTable XML string without the bridge.
 *
 * Used when the bridge cannot find the table in compiled metadata (e.g. it was
 * just created in this session and has not been built yet). Validates that every
 * constraint `field` exists in the table's own `<Fields>` section so a typo is
 * caught before it silently writes a broken relation (the bridge would do the same
 * check through the metadata provider for a compiled table).
 *
 * Returns `{ ok: false, message }` when:
 *   - the XML is not an AxTable document
 *   - no constraints were given
 *   - the relation already exists
 *   - a constraint `field` is not in `<Fields>`
 *   - the table has no `<Relations>` section (create the table first)
 */
export function insertTableRelation(
  xml: string,
  tableName: string,
  spec: InsertTableRelationSpec,
): { ok: true; xml: string } | { ok: false; message: string } {
  if (!/<AxTable[\s>]/.test(xml)) return { ok: false, message: 'not an AxTable document' };
  if (!spec.constraints.length) return { ok: false, message: `relation '${spec.name}' needs at least one constraint` };

  // Normalize CRLF (Windows D365FO files use it) to LF for regex matching; restore on output.
  const crlf = /\r\n/.test(xml);
  const x = crlf ? xml.replace(/\r\n/g, '\n') : xml;

  const u = detectIndentUnit(x);
  const { section: s, relations } = readRelations(x, u);
  if (!s) return { ok: false, message: `table '${tableName}' has no <Relations> section` };

  if (relations.some(r => r.name.toLowerCase() === spec.name.toLowerCase())) {
    return { ok: false, message: `relation '${spec.name}' already exists on '${tableName}'` };
  }

  const tableFields = readFields(x, u);
  const fieldSet = new Set(tableFields.map(f => f.name.toLowerCase()));
  for (const c of spec.constraints) {
    if (!fieldSet.has(c.field.toLowerCase())) {
      return {
        ok: false,
        message:
          `constraint field '${c.field}' is not a field of '${tableName}' ` +
          `(available: ${tableFields.map(f => f.name).join(', ') || 'none'})`,
      };
    }
  }

  const cardinality = spec.cardinality ?? 'ZeroMore';
  const relatedCardinality = spec.relatedTableCardinality ?? 'ExactlyOne';
  const relationshipType = spec.relationshipType ?? 'Association';

  const u2 = u.repeat(2);
  const u3 = u.repeat(3);
  const u4 = u.repeat(4);
  const u5 = u.repeat(5);

  let rel = `${u2}<AxTableRelation>\n`;
  rel += `${u3}<Name>${escapeXml(spec.name)}</Name>\n`;
  rel += `${u3}<Cardinality>${cardinality}</Cardinality>\n`;
  rel += `${u3}<RelatedTable>${escapeXml(spec.relatedTable)}</RelatedTable>\n`;
  rel += `${u3}<RelatedTableCardinality>${relatedCardinality}</RelatedTableCardinality>\n`;
  rel += `${u3}<RelationshipType>${relationshipType}</RelationshipType>\n`;
  rel += `${u3}<Constraints>\n`;
  for (const c of spec.constraints) {
    rel += `${u4}<AxTableRelationConstraint xmlns=""\n${u5}i:type="AxTableRelationConstraintField">\n`;
    rel += `${u5}<Name>${escapeXml(c.field)}</Name>\n`;
    rel += `${u5}<Field>${escapeXml(c.field)}</Field>\n`;
    rel += `${u5}<RelatedField>${escapeXml(c.relatedField)}</RelatedField>\n`;
    rel += `${u4}</AxTableRelationConstraint>\n`;
  }
  rel += `${u3}</Constraints>\n`;
  rel += `${u2}</AxTableRelation>\n`;

  let out: string;
  if (s.text.trimEnd().endsWith('/>')) {
    out = x.slice(0, s.start) + `${u}<Relations>\n${rel}${u}</Relations>\n` + x.slice(s.end);
  } else {
    const closeAt = s.start + s.text.lastIndexOf(`${u}</Relations>`);
    out = x.slice(0, closeAt) + rel + x.slice(closeAt);
  }
  return { ok: true, xml: crlf ? out.replace(/\n/g, '\r\n') : out };
}