/**
 * add-relation / remove-relation on an AxDataEntityView (pure string in / string out).
 *
 * The bridge writes relations on tables and table extensions only; an entity relation is a
 * different element (AxDataEntityViewRelation) in the entity's top-level <Relations>.
 *
 * Shape and element order were read from shipped entities (ApplicationSuite, ~3,250 entities):
 *
 *   <AxDataEntityViewRelation [xmlns="" i:type="AxDataEntityViewRelationForeignKey"]>
 *     Name, Cardinality, RelatedDataEntity, RelatedDataEntityCardinality,
 *     RelatedDataEntityRole, RelationshipType, Role, UseDefaultRoleNames, Validate,
 *     Constraints, (Key)
 *
 * - The element carries i:type="AxDataEntityViewRelationForeignKey" on about 2,200 relations
 *   (almost all Association) and is the plain AxDataEntityViewRelation on the rest, e.g. the
 *   Composition from a charges entity to its sales order header entity.
 * - Each constraint is an AxDataEntityViewRelationConstraintField: Name, Field (field of THIS
 *   entity), RelatedField (field of the related entity).
 * - Role is the name of the navigation property the relation adds to the RELATED entity (the
 *   other end), RelatedDataEntityRole the name of the property it adds to this entity. A
 *   child's Composition to its parent therefore gives the parent a collection navigation
 *   property named by Role, which is what OData $expand uses.
 *
 * Indentation follows the file's indent unit, like the other entity edits.
 */

import { escapeXml } from '../../utils/xmlEscape.js';
import { detectIndentUnit } from './tableFieldPropertyEdit.js';
import type { EditResult as BaseEditResult } from './dataEntityViewEdit.js';

/** `skipped`: the relation was already there (same definition), nothing was written. */
export type EditResult = BaseEditResult & { skipped?: boolean };
const fail = (message: string): EditResult => ({ ok: false, message });

/** A relation's text without its <Tags> lines (the relation's and its constraints'): tags do not make a definition differ. */
const withoutTags = (text: string): string => text.replace(/^[ \t]*<Tags>[^<]*<\/Tags>\n/gm, '').replace(/\s+/g, ' ').trim();

export const ENTITY_RELATION_CARDINALITIES = ['ZeroMore', 'ZeroOne', 'ExactlyOne', 'OneMore'] as const;
/** The related end is a RelatedTableCardinality in the platform metadata: no "many" values, which fail the build. */
export const ENTITY_RELATED_CARDINALITIES = ['ZeroOne', 'ExactlyOne'] as const;
/** RelationshipType values seen in shipped entities; ForeignKey is the i:type, written with Association. */
export const ENTITY_RELATION_TYPES = ['Association', 'Composition', 'Aggregation', 'Link', 'Specialization', 'ForeignKey'] as const;

export interface EntityRelationSpec {
  name: string;
  relatedEntity: string;
  constraints: Array<{ field: string; relatedField: string }>;
  /** Default ZeroMore. */
  cardinality?: string;
  /** Default ExactlyOne. */
  relatedCardinality?: string;
  /** Association (default) | Composition | Aggregation | Link | Specialization | ForeignKey. */
  relationshipType?: string;
  /** Navigation property this relation adds to the related entity. */
  role?: string;
  /** Navigation property this relation adds to this entity (default: the relation name, when a role is set). */
  relatedEntityRole?: string;
  /** Written as given; default No when a role is set, else not written. */
  useDefaultRoleNames?: boolean;
  /** Written only when given (the platform default applies otherwise). */
  validate?: boolean;
}

/** Entity-facing field names of an entity's top-level <Fields>. */
export function entityFieldNames(xml: string): string[] {
  return [...xml.matchAll(/<AxDataEntityViewField\b[^>]*>\s*<Name>([^<]+)<\/Name>/g)].map(m => m[1]);
}

const pick = <T extends string>(allowed: readonly T[], value: string | undefined, fallback: T): T | null =>
  value === undefined || value === '' ? fallback : (allowed.find(a => a.toLowerCase() === value.trim().toLowerCase()) ?? null);

/** Top-level <Relations>: the empty form or the open/close pair, by exact indentation. */
function relationsSpan(xml: string, u: string): { start: number; end: number; empty: boolean; innerStart: number; innerEnd: number } | null {
  const empty = new RegExp(`^${u}<Relations\\s*/>`, 'm').exec(xml);
  if (empty) return { start: empty.index, end: empty.index + empty[0].length, empty: true, innerStart: empty.index, innerEnd: empty.index };
  const open = new RegExp(`^${u}<Relations>\\n`, 'm').exec(xml);
  if (!open) return null;
  const close = new RegExp(`^${u}</Relations>`, 'm').exec(xml.slice(open.index));
  if (!close) return null;
  const end = open.index + close.index + close[0].length;
  return { start: open.index, end, empty: false, innerStart: open.index + open[0].length, innerEnd: open.index + close.index };
}

/** The relation elements inside the span: name, offsets and text. */
function relationElements(xml: string, u: string, span: { innerStart: number; innerEnd: number }) {
  const inner = xml.slice(span.innerStart, span.innerEnd);
  const out: Array<{ name: string; start: number; end: number; text: string }> = [];
  const re = new RegExp(`^${u}${u}<AxDataEntityViewRelation\\b[^>]*>\\n[\\s\\S]*?^${u}${u}</AxDataEntityViewRelation>\\n?`, 'gm');
  let m: RegExpExecArray | null;
  while ((m = re.exec(inner))) {
    const name = /<Name>([^<]+)<\/Name>/.exec(m[0])?.[1] ?? '';
    out.push({ name, start: span.innerStart + m.index, end: span.innerStart + m.index + m[0].length, text: m[0] });
  }
  return out;
}

function buildRelationXml(spec: EntityRelationSpec, cardinality: string, relatedCardinality: string, type: string): string {
  const foreignKey = type === 'ForeignKey';
  const relType = foreignKey ? 'Association' : type;
  const hasRole = !!spec.role || !!spec.relatedEntityRole;
  const relatedRole = spec.relatedEntityRole || (spec.role ? spec.name : undefined);
  const useDefault = spec.useDefaultRoleNames ?? (hasRole ? false : undefined);
  const yn = (b: boolean) => (b ? 'Yes' : 'No');
  const L: string[] = [];
  L.push(foreignKey
    ? '\t\t<AxDataEntityViewRelation xmlns=""\n\t\t\ti:type="AxDataEntityViewRelationForeignKey">'
    : '\t\t<AxDataEntityViewRelation>');
  L.push(`\t\t\t<Name>${escapeXml(spec.name)}</Name>`);
  L.push(`\t\t\t<Cardinality>${cardinality}</Cardinality>`);
  L.push(`\t\t\t<RelatedDataEntity>${escapeXml(spec.relatedEntity)}</RelatedDataEntity>`);
  L.push(`\t\t\t<RelatedDataEntityCardinality>${relatedCardinality}</RelatedDataEntityCardinality>`);
  if (relatedRole) L.push(`\t\t\t<RelatedDataEntityRole>${escapeXml(relatedRole)}</RelatedDataEntityRole>`);
  L.push(`\t\t\t<RelationshipType>${relType}</RelationshipType>`);
  if (spec.role) L.push(`\t\t\t<Role>${escapeXml(spec.role)}</Role>`);
  if (useDefault !== undefined) L.push(`\t\t\t<UseDefaultRoleNames>${yn(useDefault)}</UseDefaultRoleNames>`);
  if (spec.validate !== undefined) L.push(`\t\t\t<Validate>${yn(spec.validate)}</Validate>`);
  L.push('\t\t\t<Constraints>');
  spec.constraints.forEach((c, i) => {
    L.push('\t\t\t\t<AxDataEntityViewRelationConstraint xmlns=""\n\t\t\t\t\ti:type="AxDataEntityViewRelationConstraintField">');
    L.push(`\t\t\t\t\t<Name>RelationConstraintField${i + 1}</Name>`);
    L.push(`\t\t\t\t\t<Field>${escapeXml(c.field)}</Field>`);
    L.push(`\t\t\t\t\t<RelatedField>${escapeXml(c.relatedField)}</RelatedField>`);
    L.push('\t\t\t\t</AxDataEntityViewRelationConstraint>');
  });
  L.push('\t\t\t</Constraints>');
  L.push('\t\t</AxDataEntityViewRelation>');
  return L.join('\n');
}

/**
 * Add one relation to an entity. `relatedFields` are the field names of the related entity
 * (null when it could not be read: refused, the relation would name nothing).
 */
export function addDataEntityRelation(xml: string, spec: EntityRelationSpec, relatedFields: string[] | null): EditResult {
  if (!/<AxDataEntityView[\s>]/.test(xml)) return fail('not an AxDataEntityView document');
  const cardinality = pick(ENTITY_RELATION_CARDINALITIES, spec.cardinality, 'ZeroMore');
  if (!cardinality) return fail(`relationCardinality '${spec.cardinality}' is not one of ${ENTITY_RELATION_CARDINALITIES.join(', ')}`);
  // A child's relation to its parent: exactly one parent. Other relations default the same way (the table default).
  const relatedCardinality = pick(ENTITY_RELATED_CARDINALITIES, spec.relatedCardinality, 'ExactlyOne');
  if (!relatedCardinality) {
    return fail(`relatedTableCardinality '${spec.relatedCardinality}' is not one of ${ENTITY_RELATED_CARDINALITIES.join(', ')} ` +
      '(the "many" end of an entity relation is relationCardinality)');
  }
  const type = pick(ENTITY_RELATION_TYPES, spec.relationshipType, 'Association');
  if (!type) return fail(`relationshipType '${spec.relationshipType}' is not one of ${ENTITY_RELATION_TYPES.join(', ')}`);
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(spec.name)) return fail(`relation name '${spec.name}' is not a valid identifier`);
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(spec.relatedEntity)) return fail(`relatedTable '${spec.relatedEntity}' is not an entity name`);
  for (const [label, v] of [['role', spec.role], ['relatedEntityRole', spec.relatedEntityRole]] as const) {
    if (v && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(v)) return fail(`${label} '${v}' is not a valid identifier (it becomes an OData navigation property name)`);
  }
  if (!spec.constraints.length) return fail('an entity relation needs at least one constraint: pass relationConstraints [{fieldName, relatedFieldName}]');
  if (relatedFields === null) {
    return fail(`related entity '${spec.relatedEntity}' was not found (checked next to this file, the index and the configured packages)`);
  }

  const own = entityFieldNames(xml);
  const resolved: Array<{ field: string; relatedField: string }> = [];
  for (const c of spec.constraints) {
    const f = own.find(n => n.toLowerCase() === c.field.toLowerCase());
    const r = relatedFields.find(n => n.toLowerCase() === c.relatedField.toLowerCase());
    if (!f) return fail(`constraint field '${c.field}' is not a field of this entity (have: ${own.join(', ') || 'none'})`);
    if (!r) return fail(`constraint relatedField '${c.relatedField}' is not a field of ${spec.relatedEntity} (have: ${relatedFields.join(', ') || 'none'})`);
    resolved.push({ field: f, relatedField: r });
  }
  const full = { ...spec, constraints: resolved };

  const u = detectIndentUnit(xml);
  const span = relationsSpan(xml, u);
  if (!span) return fail('the entity has no top-level <Relations> collection');
  const element = buildRelationXml(full, cardinality, relatedCardinality, type).replace(/^\t+/gm, t => u.repeat(t.length));

  const existing = span.empty ? [] : relationElements(xml, u, span);
  const dup = existing.find(e => e.name.toLowerCase() === spec.name.toLowerCase());
  if (dup) {
    if (withoutTags(dup.text) === withoutTags(element)) {
      return { ok: true, xml, skipped: true, message: `relation ${dup.name} already exists with this definition; nothing changed (tags untouched; use modify-property / tagsMode to retag)` };
    }
    return fail(`relation '${dup.name}' already exists on this entity with a different definition; remove-relation it first or pick another relationName`);
  }

  const updated = span.empty
    ? `${xml.slice(0, span.start)}${u}<Relations>\n${element}\n${u}</Relations>${xml.slice(span.end)}`
    : `${xml.slice(0, span.innerEnd)}${element}\n${xml.slice(span.innerEnd)}`;
  return { ok: true, xml: updated, message: `relation ${spec.name} added` };
}

/** Remove one relation by name; the last one leaves `<Relations />`. */
export function removeDataEntityRelation(xml: string, name: string): EditResult {
  if (!/<AxDataEntityView[\s>]/.test(xml)) return fail('not an AxDataEntityView document');
  const u = detectIndentUnit(xml);
  const span = relationsSpan(xml, u);
  if (!span || span.empty) return fail(`relation '${name}' not found: the entity has no relations`);
  const els = relationElements(xml, u, span);
  const hit = els.find(e => e.name.toLowerCase() === name.toLowerCase());
  if (!hit) return fail(`relation '${name}' not found (have: ${els.map(e => e.name).join(', ') || 'none'})`);
  if (els.length === 1) {
    return { ok: true, xml: `${xml.slice(0, span.start)}${u}<Relations />${xml.slice(span.end)}`, message: `relation ${hit.name} removed` };
  }
  return { ok: true, xml: xml.slice(0, hit.start) + xml.slice(hit.end), message: `relation ${hit.name} removed` };
}
