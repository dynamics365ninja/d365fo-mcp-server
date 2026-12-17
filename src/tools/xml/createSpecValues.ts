/**
 * The typed values inside `properties` of a create, brought to the type both writers expect.
 *
 * The published schema leaves `properties` open, so "Yes"/"No" (the spelling of the XML, and
 * one add-index accepts) reaches the writers as text. They failed in opposite ways: the bridge
 * types these members bool/int and throws on text, and the XML template it falls back to tests
 * them for truthiness, where "No" counts as true and was written as Yes. Converted once here,
 * before either writer runs; text that is not readable as the type is refused, not guessed.
 */

import { EDT_TYPE_NAMES, edtITypeOf } from './edtTypes.js';
import { RELATED_TABLE_CARDINALITIES, RELATION_CARDINALITIES, RELATIONSHIP_TYPES } from '../../utils/axEnumProperties.js';
import { coerceNoYesFlag } from '../write/directXmlWriters.js';
import { createProperty } from './metamodelScalars.js';
import { normalizeCreateLists } from './createListSpecs.js';
import { ON_DELETE_VALUES } from './tableBpDefaults.js';

type Rec = Record<string, unknown>;

const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
/** An enum's two flags have their own conversion to a boolean below, and their own message. */
const isEnumFlag = (objectType: unknown, key: string): boolean =>
  objectType === 'enum' && (key === 'isExtensible' || key === 'useEnumValue');
const isAbsent = (v: unknown): boolean => v === undefined || v === null || v === '';

/** `rec` with `keys` as booleans; a key without a value is left out, so the writer's default applies. */
function withFlags(rec: Rec, keys: readonly string[], where: string, problems: string[]): Rec {
  const out: Rec = { ...rec };
  for (const key of keys) {
    if (!(key in out)) continue;
    const raw = out[key];
    if (isAbsent(raw)) { delete out[key]; continue; }
    const flag = coerceNoYesFlag(typeof raw === 'number' ? String(raw) : raw);
    if (flag === undefined) problems.push(`${where}${key} must be true/false (or "Yes"/"No"), got ${JSON.stringify(raw)}`);
    else out[key] = flag;
  }
  return out;
}

/** `rec` with `key` as an integer, same rules as withFlags. */
function withInteger(rec: Rec, key: string, where: string, problems: string[]): Rec {
  if (!(key in rec)) return rec;
  const { [key]: raw, ...rest } = rec;
  if (isAbsent(raw)) return rest;
  const n = typeof raw === 'string' && /^\s*-?\d+\s*$/.test(raw) ? Number(raw) : raw;
  if (!Number.isInteger(n)) {
    problems.push(`${where}${key} must be a whole number, got ${JSON.stringify(raw)}`);
    return rec;
  }
  return { ...rec, [key]: n };
}

/**
 * One index spec as `{name, fields: [{fieldName, includedColumn?}]}`. Both writers took a
 * different subset of the spellings: the template skipped an index named by `indexName`, the
 * bridge payload lost a field given as `{name}` or `{dataField}`.
 */
function indexSpec(raw: Rec, at: string, problems: string[]): Rec {
  const { indexName, indexFields, ...rest } = raw;
  const name = rest.name ?? indexName;
  const where = `${at}${typeof name === 'string' && name ? ` '${name}'` : ''}: `;
  if (typeof name !== 'string' || !name.trim()) problems.push(`${at} has no name`);

  const out = withFlags({ ...rest, name }, ['allowDuplicates', 'alternateKey', 'enabled', 'validTimeStateKey'], where, problems);
  if (isAbsent(out.validTimeStateMode)) delete out.validTimeStateMode;
  else if (out.validTimeStateMode !== 'Gap' && out.validTimeStateMode !== 'NoGap') {
    problems.push(`${where}validTimeStateMode must be "Gap" or "NoGap", got ${JSON.stringify(out.validTimeStateMode)}`);
  }

  const fields = rest.fields ?? indexFields;
  if (!Array.isArray(fields)) return out;
  out.fields = fields.map((f: unknown, i) => {
    if (typeof f === 'string' && f.trim()) return f;
    const { fieldName, name: alias, dataField, direction, ...more } = isRec(f) ? f : {};
    const field = fieldName ?? alias ?? dataField;
    if (typeof field !== 'string' || !field.trim()) {
      problems.push(`${where}fields[${i}] names no field, got ${JSON.stringify(f)}`);
      return f;
    }
    // An AxTableIndexField has no direction; ascending is what every index key is anyway.
    if (typeof direction === 'string' && /^desc/i.test(direction.trim())) {
      problems.push(`${where}direction ${JSON.stringify(direction)} on '${field}' cannot be written: every index key is ascending. Sort with "order by … desc" in the select`);
    }
    return withFlags({ ...more, fieldName: field }, ['includedColumn'], `${where}'${field}' `, problems);
  });
  return out;
}

/** `rec` with `key` spelled as one of `allowed`, same rules as withFlags. */
function withMember(rec: Rec, key: string, allowed: readonly string[], where: string, problems: string[]): Rec {
  if (!(key in rec)) return rec;
  const { [key]: raw, ...rest } = rec;
  if (isAbsent(raw)) return rest;
  const match = allowed.find(a => a.toLowerCase() === String(raw).trim().toLowerCase());
  if (!match) problems.push(`${where}${key} must be one of ${allowed.join(', ')}, got ${JSON.stringify(raw)}`);
  return { ...rec, [key]: match ?? raw };
}

/** The metamodel's members, by reflection from Microsoft.Dynamics.AX.Metadata.dll. */
const VIEW_AGGREGATIONS = ['None', 'Min', 'Max', 'Avg', 'Count', 'Sum'] as const;
const RANGE_STATUSES = ['Open', 'Locked', 'Hidden'] as const;
const ACCESS_MODIFIERS = ['Private', 'Public', 'Internal'] as const;
const ENTITY_FIELD_FLAGS = ['mandatory', 'allowEdit', 'allowEditOnCreate', 'unmapped'] as const;

/** A data entity's field, or one its extension adds. "Auto" is what no element means. */
function entityFieldSpec(f: Rec, at: string, problems: string[]): Rec {
  const out: Rec = { ...f };
  for (const key of ENTITY_FIELD_FLAGS) if (typeof out[key] === 'string' && /^auto$/i.test(String(out[key]).trim())) delete out[key];
  return withMember(withFlags(out, ENTITY_FIELD_FLAGS, at, problems), 'accessModifier', ACCESS_MODIFIERS, at, problems);
}

/** A policy's constrained tables, at every level. */
const constrainedSpecs = (list: unknown, at: string, problems: string[]): unknown =>
  mapRecords(list, (t, i) => {
    const out = withFlags(t, ['constrained'], `${at}[${i}] '${t.name}': `, problems);
    return out.constrainedTables === undefined ? out
      : { ...out, constrainedTables: constrainedSpecs(out.constrainedTables, `${at}[${i}].constrainedTables`, problems) };
  });

/** The metamodel enums of a relation, with the spellings a create takes. */
const RELATION_ENUMS: ReadonlyArray<[string, readonly string[]]> = [
  ['cardinality', RELATION_CARDINALITIES], ['relatedTableCardinality', RELATED_TABLE_CARDINALITIES],
  ['relationshipType', RELATIONSHIP_TYPES], ['onDelete', ON_DELETE_VALUES], ['OnDelete', ON_DELETE_VALUES],
];

/** One relation spec: enum values in the metamodel's spelling, constraints as {field, relatedField}. */
function relationSpec(raw: Rec, at: string, problems: string[]): Rec {
  const { relationName, relationConstraints, ...rest } = raw;
  const out: Rec = { ...rest, name: rest.name ?? relationName };
  const where = `${at}${typeof out.name === 'string' ? ` '${out.name}'` : ''}: `;
  for (const [key, allowed] of RELATION_ENUMS) {
    if (!(key in out)) continue;
    if (isAbsent(out[key])) { delete out[key]; continue; }
    const match = allowed.find(a => a.toLowerCase() === String(out[key]).trim().toLowerCase());
    if (match) out[key] = match;
    else problems.push(`${where}${key} must be one of ${allowed.join(', ')}, got ${JSON.stringify(out[key])}`);
  }
  const constraints = rest.constraints ?? relationConstraints;
  if (constraints === undefined) return out;
  out.constraints = mapRecords(constraints, (c, i) => {
    const { fieldName, relatedFieldName, ...more } = c;
    const pair: Rec = { ...more, field: more.field ?? fieldName, relatedField: more.relatedField ?? relatedFieldName };
    if (isAbsent(pair.field) || isAbsent(pair.relatedField)) {
      problems.push(`${where}constraints[${i}] needs field and relatedField, got ${JSON.stringify(c)}`);
    }
    return pair;
  });
  return out;
}

/** The values of an enum spec list; also of an enum created along with the field that uses it. */
function enumValueSpecs(list: unknown, at: string, problems: string[]): unknown {
  return mapRecords(list, (v, i) =>
    withInteger(v, 'value', `${at}[${i}]${typeof v.name === 'string' ? ` '${v.name}'` : ''}: `, problems));
}

const reportFields = (list: unknown, at: string, problems: string[]): unknown =>
  mapRecords(list, (f, i) => withFlags(f, ['disableAutoCreate'], `${at}[${i}]: `, problems));

const FIELD_FLAGS = ['mandatory', 'allowEdit', 'allowEditOnCreate', 'ignoreEdtRelation', 'ignoreEDTRelation'] as const;

const mapRecords = (list: unknown, fn: (rec: Rec, i: number) => Rec): unknown =>
  Array.isArray(list) ? list.map((item, i) => (isRec(item) ? fn(item, i) : item)) : list;

/**
 * `properties` with its typed values converted, or the refusal naming every value that cannot
 * be. The input is not changed.
 */
export function normalizeCreateSpecValues<T>(
  objectType: unknown,
  properties: T,
): { properties: T; refusal?: undefined } | { properties: T; refusal: string } {
  if (!isRec(properties)) return { properties };
  const problems: string[] = [];
  let out: Rec = normalizeCreateLists(String(objectType), properties, problems);

  // The object's own enum, NoYes and int values. The bridge threw on one that is no member
  // and the template then wrote it as it stood, into a file the platform cannot read.
  for (const [key, raw] of Object.entries(out)) {
    if (isEnumFlag(objectType, key)) continue;
    const property = createProperty(objectType, key, raw);
    if (!property) continue;
    if ('refusal' in property) { problems.push(property.refusal.replace(/\.$/, '')); continue; }
    if (property.key !== key) {
      if (property.key in properties) continue; // given twice: the name the writers read stands
      delete out[key];
    }
    if (property.value === undefined) delete out[property.key];
    else out[property.key] = property.value;
  }

  if (objectType === 'table' || objectType === 'table-extension') {
    if (out.fields !== undefined) {
      out.fields = mapRecords(out.fields, ({ fieldName, extendedDataType, ...rest }, i) => {
        const f: Rec = { ...rest };
        if (isAbsent(f.name) && !isAbsent(fieldName)) f.name = fieldName;
        if (isAbsent(f.edt) && !isAbsent(extendedDataType)) f.edt = extendedDataType;
        const where = `fields[${i}]${typeof f.name === 'string' ? ` '${f.name}'` : ''}: `;
        const field = withInteger(withFlags(f, FIELD_FLAGS, where, problems), 'stringSize', where, problems);
        return field.enumValues === undefined ? field
          : { ...field, enumValues: enumValueSpecs(field.enumValues, `${where}enumValues`, problems) };
      });
    }
    if (out.indexes !== undefined) {
      out.indexes = mapRecords(out.indexes, (ix, i) => indexSpec(ix, `indexes[${i}]`, problems));
    }
    if (out.relations !== undefined) {
      out.relations = mapRecords(out.relations, (r, i) => relationSpec(r, `relations[${i}]`, problems));
    }
    if (out.methods !== undefined) {
      // `source` is the key of both writers; `sourceCode` is what every other call of this tool says.
      out.methods = mapRecords(out.methods, ({ sourceCode, ...m }) => (m.source === undefined ? { ...m, source: sourceCode } : m));
    }
  } else if (objectType === 'data-entity' || objectType === 'data-entity-extension') {
    if (out.fields !== undefined) {
      out.fields = mapRecords(out.fields, (f, i) => entityFieldSpec(f, `fields[${i}] '${f.name}': `, problems));
    }
    if (out.fieldGroups !== undefined) {
      out.fieldGroups = mapRecords(out.fieldGroups, (g, i) => withFlags(g, ['autoPopulate'], `fieldGroups[${i}] '${g.name}': `, problems));
    }
    if (out.methods !== undefined) {
      out.methods = mapRecords(out.methods, ({ sourceCode, ...m }) => (m.source === undefined ? { ...m, source: sourceCode } : m));
    }
  } else if (objectType === 'service') {
    if (out.operations !== undefined) {
      out.operations = mapRecords(out.operations, (o, i) => withFlags(o, ['enableIdempotence'], `operations[${i}]: `, problems));
    }
  } else if (objectType === 'map' || objectType === 'view') {
    if (out.fields !== undefined) {
      out.fields = mapRecords(out.fields, (f, i) =>
        withMember(
          withInteger(f, 'stringSize', `fields[${i}]${typeof f.name === 'string' ? ` '${f.name}'` : ''}: `, problems),
          'aggregation', VIEW_AGGREGATIONS, `fields[${i}]: `, problems));
    }
  } else if (objectType === 'query') {
    if (out.ranges !== undefined) {
      out.ranges = mapRecords(out.ranges, (r, i) =>
        withMember(withFlags(r, ['enabled'], `ranges[${i}]: `, problems), 'status', RANGE_STATUSES, `ranges[${i}]: `, problems));
    }
  } else if (objectType === 'enum' || objectType === 'enum-extension') {
    out = withFlags(out, ['isExtensible', 'useEnumValue'], '', problems);
    for (const key of ['enumValues', 'values']) {
      if (out[key] !== undefined) out[key] = enumValueSpecs(out[key], key, problems);
    }
    if (out.enumValues === undefined && Array.isArray(out.values)) {
      out.enumValues = out.values;
      delete out.values;
    }
  } else if (objectType === 'edt') {
    // baseType is what get_object_info calls it. Nothing read it, so a Real became a string EDT.
    const key = Object.keys(out).find(k => k.toLowerCase() === 'basetype');
    if (key && !isAbsent(out[key]) && (isAbsent(out.edtType) || out.edtType === out[key])) {
      out.edtType = out[key];
      delete out[key];
    }
    // The bridge makes a string EDT of a type it does not know, the template an unreadable file.
    if (!isAbsent(out.edtType)) {
      const type = edtITypeOf(out.edtType);
      if (type) out.edtType = type;
      else problems.push(`edtType '${out.edtType}' is not a base type of an EDT. Valid: ${EDT_TYPE_NAMES}`);
    }
  } else if (objectType === 'security-policy') {
    out = withFlags(out, ['enabled', 'constrainedTable'], '', problems);
    if (out.constrainedTables !== undefined) out.constrainedTables = constrainedSpecs(out.constrainedTables, 'constrainedTables', problems);
  } else if (objectType === 'report') {
    if (out.fields !== undefined) out.fields = reportFields(out.fields, 'fields', problems);
    if (out.datasets !== undefined) {
      out.datasets = mapRecords(out.datasets, (ds, i) =>
        (ds.fields === undefined ? ds : { ...ds, fields: reportFields(ds.fields, `datasets[${i}].fields`, problems) }));
    }
  } else if (!problems.length && Object.keys({ ...properties, ...out }).every(k => out[k] === properties[k])) {
    return { properties };
  }

  return problems.length
    ? { properties, refusal: `❌ ${problems.join('; ')}. Nothing was written.` }
    : { properties: out as T };
}
