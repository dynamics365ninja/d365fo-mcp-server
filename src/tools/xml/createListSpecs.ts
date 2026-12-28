/**
 * The lists inside `properties` of a create: each must be a list, and each entry must name
 * what it is.
 *
 * Both writers test a list with Array.isArray and skip what is not one, so
 * `enumValues: "A,B"` or `fields: {name: "A"}` gave an empty object answered "Created". An
 * entry without a name was written as `<Name>undefined</Name>`, and a name list took
 * `{name: "A"}` as `[object Object]` (H-054). The shapes are declared once here and checked
 * before either writer runs. What can only mean one thing is converted, the rest is refused.
 */
import { checkScalarValue } from './metamodelScalars.js';
import { extensionPropertyName } from './extensionPropertyName.js';

type Rec = Record<string, unknown>;

interface ListShape {
  /** An entry is identified by one of these keys. */
  id: readonly string[];
  /** A plain string entry: kept as it is, or written as `{name}`. Refused when not given. */
  text?: 'keep' | 'wrap';
  /** A list of plain names: an object entry is reduced to its name. */
  names?: true;
  /** "A,B" means the two names. */
  split?: true;
  /** One entry may come without the list around it. */
  single?: true;
  /** An empty text is a value here: it blanks the property of the base. */
  blankOk?: true;
  /** An entry that names nothing is refused further on, in words of its own. */
  checkedLater?: true;
  /** Keys every entry needs; "a|b" is satisfied by either. */
  needs?: readonly string[];
  lists?: Record<string, ListShape>;
}

const NAMES: ListShape = { id: ['name', 'fieldName', 'dataField', 'field'], text: 'keep', names: true, split: true };
const ENUM_VALUES: ListShape = { id: ['name'], text: 'wrap' };
const METHODS: ListShape = { id: ['name'], needs: ['source|sourceCode'] };
const GROUPS: ListShape = { id: ['name'], lists: { fields: NAMES } };
const INDEX_FIELDS: ListShape = { id: ['fieldName', 'name', 'dataField'], text: 'keep', split: true, checkedLater: true };
const CONSTRAINTS: ListShape = { id: ['field', 'fieldName'] };
const MODIFICATIONS: ListShape = { id: ['name'], needs: ['value'] };
const QUERY_FIELDS: ListShape = { id: ['field', 'name'], text: 'keep', split: true, checkedLater: true };
const REPORT_FIELDS: ListShape = { id: ['name'] };

const TABLE: Record<string, ListShape> = {
  fields: { id: ['name', 'fieldName'], lists: { enumValues: ENUM_VALUES } },
  fieldGroups: GROUPS,
  indexes: { id: ['name', 'indexName'], checkedLater: true, needs: ['fields|indexFields'], lists: { fields: INDEX_FIELDS, indexFields: INDEX_FIELDS } },
  relations: {
    id: ['name', 'relationName'], needs: ['relatedTable', 'constraints|relationConstraints'], lists: { constraints: CONSTRAINTS, relationConstraints: CONSTRAINTS },
  },
  methods: METHODS,
};
/** A constrained table may hold the tables constrained through it. */
const CONSTRAINED_TABLES: ListShape = { id: ['name'], text: 'wrap', split: true };
CONSTRAINED_TABLES.lists = { constrainedTables: CONSTRAINED_TABLES };
const MENU_ITEM_EXTENSION = { propertyModifications: MODIFICATIONS };

const SHAPES: Record<string, Record<string, ListShape>> = {
  table: TABLE,
  // Its methods are reported as a whole: an extension holds none (createNestedValues.ts).
  'table-extension': { ...TABLE, methods: { id: ['name'] }, fieldGroupExtensions: { ...GROUPS, needs: ['fields'] } },
  enum: { enumValues: ENUM_VALUES, values: ENUM_VALUES },
  'enum-extension': { enumValues: ENUM_VALUES, values: ENUM_VALUES },
  map: { fields: { id: ['name'] }, mappings: { id: ['mapField'], needs: ['mapFieldTo'] } },
  query: { fields: QUERY_FIELDS, ranges: QUERY_FIELDS },
  view: { fields: { ...QUERY_FIELDS, id: ['name', 'dataField'] } },
  'data-entity': { fields: { id: ['name'], text: 'wrap', split: true }, fieldGroups: GROUPS, methods: METHODS, primaryKeyFields: NAMES },
  'data-entity-extension': {
    fields: { id: ['name'], text: 'wrap' }, fieldGroupExtensions: { ...GROUPS, needs: ['fields'] }, propertyModifications: { ...MODIFICATIONS, blankOk: true },
  },
  'edt-extension': { propertyModifications: MODIFICATIONS },
  'menu-item-display-extension': MENU_ITEM_EXTENSION,
  'menu-item-action-extension': MENU_ITEM_EXTENSION,
  'menu-item-output-extension': MENU_ITEM_EXTENSION,
  'security-policy': { constrainedTables: CONSTRAINED_TABLES },
  'security-duty': { privileges: NAMES },
  'security-role': { duties: NAMES, privileges: NAMES },
  'security-duty-extension': { privileges: NAMES },
  'security-role-extension': { duties: NAMES, privileges: NAMES },
  'aggregate-measurement': {
    measureGroups: { id: ['name'], needs: ['table'], lists: { attributes: { id: ['name'] }, measures: { id: ['name'], needs: ['field'] } } },
  },
  service: { operations: { id: ['name', 'method'], text: 'keep', split: true } },
  'service-group': { services: { id: ['name', 'service'], text: 'keep', split: true } },
  report: {
    fields: REPORT_FIELDS,
    contractParams: REPORT_FIELDS,
    datasets: { id: ['name'], needs: ['dpClassName', 'tmpTableName'], lists: { fields: REPORT_FIELDS, contractParams: REPORT_FIELDS } },
  },
  form: { gridFields: NAMES, sections: { id: ['name'], needs: ['caption'] } },
  'workflow-type': { supportedElements: { id: ['elementName', 'element'], text: 'keep', split: true, single: true } },
  'workflow-participant-provider': { workflowTypes: NAMES },
  'workflow-hierarchy-provider': { workflowTypes: NAMES },
  'workflow-queue-provider': { workflowTypes: NAMES },
  'workflow-due-date-provider': { workflowTypes: NAMES },
};

/** A list that has no effect unless another property is given too. */
const DEPENDS_ON: Record<string, Record<string, readonly string[]>> = {
  map: { mappings: ['mappingTable'] },
  query: { fields: ['dataSource', 'table'], ranges: ['dataSource', 'table'] },
  view: { fields: ['query'] },
};

const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';
const isAbsent = (v: unknown): boolean => v === undefined || v === null || v === '';
/** No AOT name holds these: the text is a list, an assignment or markup, not one name. */
const NOT_A_NAME = /[\s,;={}"<>]/;
const shown = (v: unknown): string => {
  const text = JSON.stringify(v) ?? String(v);
  return text.length > 80 ? `${text.slice(0, 77)}...` : text;
};

function example(shape: ListShape): string {
  if (shape.names) return '["A", "B"]';
  const keys = [shape.id[0], ...(shape.needs ?? []).map(n => n.split('|')[0])];
  return `[{${keys.map(k => `${k}: "..."`).join(', ')}}]`;
}

/** `raw` as the list `shape` describes. What cannot be read as one goes to `problems`. */
function asList(raw: unknown, shape: ListShape, at: string, problems: string[]): unknown {
  let list = raw;
  if (isText(raw)) {
    if (/^[[{]/.test(raw.trim())) {
      // Some clients send a nested value as its JSON text.
      try { list = JSON.parse(raw); } catch { /* reported below, as the text it is */ }
    } else if (shape.split) {
      list = raw.split(/[,;\n]+/).map(s => s.trim()).filter(Boolean);
    }
  }
  if (shape.single && isRec(list)) list = [list];
  if (!Array.isArray(list)) {
    problems.push(`${at} must be a list like ${example(shape)}, got ${shown(raw)}`);
    return raw;
  }
  return list.filter(entry => !(shape.names && entry === '')).map((entry, i) => {
    if (isText(entry) && shape.text) {
      if (!shape.checkedLater && NOT_A_NAME.test(entry.trim())) problems.push(`${at}[${i}] = ${shown(entry)} is not one name`);
      return shape.text === 'wrap' ? { name: entry.trim() } : entry.trim();
    }
    const id = isRec(entry) ? shape.id.map(k => entry[k]).find(isText) : undefined;
    if (shape.checkedLater && id === undefined && (shape.text || isRec(entry))) return entry;
    if (!isRec(entry) || id === undefined) {
      problems.push(`${at}[${i}] needs ${shape.id[0]}, like ${example(shape)}, got ${shown(entry)}`);
      return entry;
    }
    if (NOT_A_NAME.test(id.trim())) problems.push(`${at}[${i}]: ${shown(id)} is not one name`);
    if (shape.names) {
      const more = Object.keys(entry).filter(k => !shape.id.includes(k) && !isAbsent(entry[k]));
      if (more.length) problems.push(`${at}[${i}] '${id}' is a plain name here, ${more.join(', ')} cannot be set on it`);
      return id.trim();
    }
    const where = `${at}[${i}] '${id}'`;
    for (const need of shape.needs ?? []) {
      const given = need.split('|').map(k => entry[k]).filter(v => v !== undefined && v !== null);
      if (given.length === 0) problems.push(`${where} needs ${need.split('|')[0]}`);
      else if (!shape.blankOk && given.every(v => v === '' || (Array.isArray(v) && v.length === 0))) {
        problems.push(`${where}: ${need.split('|')[0]} is empty`);
      }
    }
    const out: Rec = { ...entry };
    for (const [key, child] of Object.entries(shape.lists ?? {})) {
      if (!isAbsent(out[key])) out[key] = asList(out[key], child, `${where}: ${key}`, problems);
    }
    return out;
  });
}

/** `properties` with every list of `objectType` in the shape the writers read. The input is not changed. */
export function normalizeCreateLists(objectType: string, properties: Rec, problems: string[]): Rec {
  const out: Rec = { ...properties };
  for (const [key, shape] of Object.entries(SHAPES[objectType] ?? {})) {
    if (!isAbsent(out[key])) out[key] = asList(out[key], shape, key, problems);
  }
  if (Array.isArray(out.propertyModifications)) {
    out.propertyModifications = out.propertyModifications.map(m => {
      const known = isRec(m) && isText(m.name) ? extensionPropertyName(objectType, m.name) : undefined;
      if (known && 'refusal' in known) problems.push(`propertyModifications: ${known.refusal}`);
      if (!known || !('name' in known)) return m;
      const checked = checkScalarValue(known.root, known.name, String((m as Rec).value ?? ''));
      if (checked && 'refusal' in checked) problems.push(`propertyModifications: ${checked.refusal.replace(/\.$/, '')}`);
      return { ...m, name: known.name, ...(checked && 'value' in checked ? { value: checked.value } : {}) };
    });
  }
  for (const [key, needed] of Object.entries(DEPENDS_ON[objectType] ?? {})) {
    if (Array.isArray(out[key]) && out[key].length > 0 && needed.every(k => isAbsent(out[k]))) {
      problems.push(`${key} has no effect without ${needed[0]}`);
    }
  }
  if (objectType === 'report' && Array.isArray(out.datasets) && out.datasets.length === 0) problems.push('datasets is empty');
  if (objectType === 'data-entity-extension' && Array.isArray(out.fields) && isAbsent(out.dataSource)) {
    for (const f of out.fields) {
      if (isRec(f) && isText(f.name) && isAbsent(f.dataSource)) problems.push(`field '${f.name}' needs dataSource, its own or properties.dataSource`);
    }
  }
  return out;
}

/**
 * A table's fields given as JSON in `sourceCode`, moved into `properties` (which win where
 * they say something). Only the XML template read them there: through the bridge the table was
 * created without fields. No other type reads JSON from sourceCode, so there it is refused.
 */
export function foldJsonTableSource<T extends { objectType?: unknown; sourceCode?: unknown; properties?: unknown }>(args: T): T | { refusal: string } {
  const text = args.sourceCode;
  // A macro is free text. X++ can start with "[" too, an attribute, but then it is no JSON.
  if (args.objectType === 'macro' || !isText(text) || !/^[[{]/.test(text.trim())) return args;
  const isTable = args.objectType === 'table' || args.objectType === 'table-extension';
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { parsed = undefined; }
  if (isTable && isRec(parsed)) {
    // `properties` sent as text is the schema's to refuse.
    if (!isAbsent(args.properties) && !isRec(args.properties)) return args;
    const own = Object.entries((args.properties ?? {}) as Rec).filter(([, v]) => !isAbsent(v) && !(Array.isArray(v) && v.length === 0));
    return { ...args, sourceCode: undefined, properties: { ...parsed, ...Object.fromEntries(own) } };
  }
  if (parsed === undefined && !(isTable && text.trim().startsWith('{'))) return args;
  return { refusal: `❌ sourceCode holds ${parsed === undefined ? 'neither JSON nor X++' : 'JSON, not X++'}. Pass these values in properties. Nothing was written.` };
}
