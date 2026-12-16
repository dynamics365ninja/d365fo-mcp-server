/**
 * The typed values inside `properties` of a create, brought to the type both writers expect.
 *
 * The published schema leaves `properties` open, so "Yes"/"No" (the spelling of the XML, and
 * one add-index accepts) reaches the writers as text. They failed in opposite ways: the bridge
 * types these members bool/int and throws on text, and the XML template it falls back to tests
 * them for truthiness, where "No" counts as true and was written as Yes. Converted once here,
 * before either writer runs; text that is not readable as the type is refused, not guessed.
 */

import { coerceNoYesFlag } from '../write/directXmlWriters.js';

type Rec = Record<string, unknown>;

const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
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

  const out = withFlags({ ...rest, name }, ['allowDuplicates', 'alternateKey', 'validTimeStateKey'], where, problems);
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

/** The values of an enum spec list; also of an enum created along with the field that uses it. */
function enumValueSpecs(list: unknown, at: string, problems: string[]): unknown {
  return mapRecords(list, (v, i) =>
    withInteger(v, 'value', `${at}[${i}]${typeof v.name === 'string' ? ` '${v.name}'` : ''}: `, problems));
}

const reportFields = (list: unknown, at: string, problems: string[]): unknown =>
  mapRecords(list, (f, i) => withFlags(f, ['disableAutoCreate'], `${at}[${i}]: `, problems));

const mapRecords = (list: unknown, fn: (rec: Rec, i: number) => Rec): unknown =>
  Array.isArray(list) ? list.map((item, i) => (isRec(item) ? fn(item, i) : item)) : list;

/**
 * `properties` with its typed values converted, or the refusal naming every value that cannot
 * be. The input is not changed. Object types without such values pass through.
 */
export function normalizeCreateSpecValues<T>(
  objectType: unknown,
  properties: T,
): { properties: T; refusal?: undefined } | { properties: T; refusal: string } {
  if (!isRec(properties)) return { properties };
  const problems: string[] = [];
  let out: Rec = { ...properties };

  if (objectType === 'table' || objectType === 'table-extension') {
    if (out.fields !== undefined) {
      out.fields = mapRecords(out.fields, (f, i) => {
        const where = `fields[${i}]${typeof f.name === 'string' ? ` '${f.name}'` : ''}: `;
        const field = withInteger(withFlags(f, ['mandatory'], where, problems), 'stringSize', where, problems);
        return field.enumValues === undefined ? field
          : { ...field, enumValues: enumValueSpecs(field.enumValues, `${where}enumValues`, problems) };
      });
    }
    if (out.indexes !== undefined) {
      out.indexes = mapRecords(out.indexes, (ix, i) => indexSpec(ix, `indexes[${i}]`, problems));
    }
  } else if (objectType === 'enum' || objectType === 'enum-extension') {
    out = withFlags(out, ['isExtensible', 'useEnumValue'], '', problems);
    for (const key of ['enumValues', 'values']) {
      if (out[key] !== undefined) out[key] = enumValueSpecs(out[key], key, problems);
    }
  } else if (objectType === 'security-policy') {
    out = withFlags(out, ['enabled', 'constrainedTable'], '', problems);
  } else if (objectType === 'report') {
    if (out.fields !== undefined) out.fields = reportFields(out.fields, 'fields', problems);
    if (out.datasets !== undefined) {
      out.datasets = mapRecords(out.datasets, (ds, i) =>
        (ds.fields === undefined ? ds : { ...ds, fields: reportFields(ds.fields, `datasets[${i}].fields`, problems) }));
    }
  } else {
    return { properties };
  }

  return problems.length
    ? { properties, refusal: `❌ ${problems.join('; ')}. Nothing was written.` }
    : { properties: out as T };
}
