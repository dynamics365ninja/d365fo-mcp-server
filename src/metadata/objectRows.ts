/**
 * The rows the index keeps for one AOT object: its symbols and the detail tables behind
 * them (relations, entry points, menu item targets, …).
 *
 * The full build and the one-file index both write and clear through here, so they store
 * the same. tests/metadata/reindexMatchesBuild.test.ts compares the two for every kind.
 * Forms are written by XppSymbolIndex.writeFormSymbols, which both call too.
 */

import { gunzipSync } from 'node:zlib';
import type { Statement } from '../database/sqlite.js';
import type { XppSymbol } from './types.js';
import { renderMethodSignature } from './xppDeclaration.js';
import { integerText } from '../utils/integerText.js';
import { labelUses, type LabelUse } from './labelUses.js';
import { STORED_SOURCE_TYPES } from './symbolIndex.js';

/** What the writers need of the symbol index. */
export interface ObjectRowStore {
  db: { prepare(sql: string): any };
  addSymbol(symbol: XppSymbol): void;
  writeObjectSource?(objectType: string, name: string, model: string, xml: unknown): void;
}

export interface ObjectRowInput {
  type: XppSymbol['type'];
  name: string;
  model: string;
  filePath: string;
  /** The parsed object: the extracted JSON, or what the parser returned for the file. */
  data: any;
  /** The original XML, stored in object_source. */
  xml?: unknown;
}

/** Statements per connection: the build runs them for tens of thousands of objects. */
const statements = new WeakMap<object, Map<string, Statement>>();

function run(db: ObjectRowStore['db'], sql: string, params: unknown[]): number {
  let cache = statements.get(db);
  if (!cache) statements.set(db, (cache = new Map()));
  let stmt = cache.get(sql);
  if (!stmt) cache.set(sql, (stmt = db.prepare(sql) as Statement));
  return Number(stmt.run(...(params as any[]))?.changes ?? 0);
}

/** Writes the rows of one object and counts its symbols. */
class RowWriter {
  symbols = 0;
  constructor(
    private readonly store: ObjectRowStore,
    readonly input: ObjectRowInput,
  ) {}

  symbol(fields: Partial<XppSymbol>): void {
    const { name, type, model, filePath } = this.input;
    this.store.addSymbol({ name, type, filePath, model, ...fields });
    this.symbols++;
  }

  row(sql: string, ...params: unknown[]): void {
    run(this.store.db, sql, params);
  }
}

const list = (value: unknown): any[] => (Array.isArray(value) ? value : []);
const json = (value: unknown): string | undefined => (value ? JSON.stringify(value) : undefined);

function writeMethods(w: RowWriter, more: (method: any) => Partial<XppSymbol> = () => ({})): void {
  for (const method of list(w.input.data.methods)) {
    w.symbol({
      name: method.name,
      type: 'method',
      parentName: w.input.name,
      signature: renderMethodSignature(method),
      description: method.documentation,
      tags: method.tags?.join(', '),
      sourceSnippet: method.sourceSnippet,
      source: method.source,
      complexity: method.complexity,
      usedTypes: method.usedTypes?.join(', '),
      methodCalls: method.methodCalls?.join(', '),
      inlineComments: method.inlineComments,
      ...more(method),
    });
  }
}

function writeClass(w: RowWriter): void {
  const { data } = w.input;
  w.symbol({
    signature: data.extends ? `extends ${data.extends}` : undefined,
    description: data.description || data.documentation,
    tags: data.tags?.join(', '),
    extendsClass: data.extends,
    implementsInterfaces: data.implements?.join(', '),
    visibility: data.visibility,
    usedTypes: data.usedTypes?.join(', '),
    patternType: data.patternType,
    typicalUsages: json(data.typicalUsages),
    relatedMethods: json(data.relatedMethods),
    apiPatterns: json(data.apiPatterns),
  });
  writeMethods(w, method => ({
    usageExample: method.usageExample,
    typicalUsages: json(method.typicalUsages),
    relatedMethods: json(method.relatedMethods),
  }));
}

/** What the report uses and the cross-reference database does not record. */
function writeReport(w: RowWriter): void {
  const { name, model, data } = w.input;
  w.symbol({});
  // JSON from an older extract, or a file that could not be read: no row, so the report
  // counts as not read.
  if (!Array.isArray(data.reportReferences)) return;
  // A report that uses nothing of the kind gets one row without a target: it was read.
  const references = data.reportReferences.length > 0 ? data.reportReferences : [{ kind: '', target: '', place: '' }];
  for (const { kind, target, place, uses } of references) {
    w.row(
      'INSERT INTO report_references (report_name, target_kind, target, place, uses, model) VALUES (?, ?, ?, ?, ?, ?)',
      name,
      kind,
      target,
      place,
      uses ?? null,
      model,
    );
  }
}

const WRITE_MAP_BINDING = `
  INSERT INTO map_mappings (map_name, mapping_table, field_connections, model)
  VALUES (?, ?, ?, ?) ON CONFLICT(map_name, mapping_table, model) DO UPDATE SET field_connections = excluded.field_connections`;

function writeTable(w: RowWriter): void {
  const { data, name, model } = w.input;
  w.symbol({ signature: data.label || undefined });
  // The signature is the field's EDT/EnumType, falling back to the base type only when it
  // has neither. The bare base type would throw the EDT away, and with it the only route
  // to the field's length when the bridge is absent: DirPartyTable.Name indexed as
  // "String" instead of DirPartyName (160).
  for (const field of list(data.fields)) {
    w.symbol({
      name: field.name,
      type: 'field',
      parentName: name,
      signature: field.extendedDataType || field.enumType || field.type,
    });
  }
  writeMethods(w);

  for (const relation of list(data.relations)) {
    if (!relation.name || !relation.relatedTable) continue;
    w.row(
      `INSERT OR IGNORE INTO table_relations (source_table, target_table, relation_name, constraint_fields, model)
       VALUES (?, ?, ?, ?, ?)`,
      name,
      relation.relatedTable,
      relation.name,
      json(relation.constraints) ?? null,
      model,
    );
  }
  // Primary and clustered are table-level properties, and the binary dump only sets an
  // index's own `clustered` by name.
  for (const index of list(data.indexes)) {
    if (!index?.name) continue;
    w.row(
      `INSERT INTO table_indexes (table_name, index_name, fields, is_unique, is_primary, is_clustered, model)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      name,
      index.name,
      JSON.stringify(list(index.fields)),
      index.unique ? 1 : 0,
      data.primaryIndex && index.name === data.primaryIndex ? 1 : 0,
      index.clustered || (data.clusteredIndex && index.name === data.clusteredIndex) ? 1 : 0,
      model,
    );
  }
  // Most table-map bindings are declared on the table's side (1,913 shipped, against 147
  // in maps' own XML, which writeMap stores), so without this most maps listed no tables.
  for (const mapping of list(data.mapMappings)) {
    if (mapping.map) w.row(WRITE_MAP_BINDING, mapping.map, name, mapping.fieldConnections || 0, model);
  }
}

function writeView(w: RowWriter): void {
  const { data, name } = w.input;
  w.symbol({ signature: data.type || undefined, description: data.label || data.type });
  for (const field of list(data.fields)) {
    w.symbol({
      name: field.name,
      type: 'field',
      parentName: name,
      signature: field.dataMethod || field.dataField || undefined,
    });
  }
  writeMethods(w);
}

function writeEdt(w: RowWriter): void {
  const { data, name, model, xml } = w.input;
  let base: string | undefined = data.extends || data.enumType;
  if (!base && typeof xml === 'string') {
    // JSON extracted by older versions has neither property, only the XML.
    base =
      xml.match(/<Extends>([^<]+)<\/Extends>/i)?.[1]?.trim() ||
      xml.match(/<EnumType>([^<]+)<\/EnumType>/i)?.[1]?.trim();
  }
  w.symbol({ signature: base });

  if (
    data.extends ||
    data.enumType ||
    data.referenceTable ||
    data.stringSize ||
    data.displayLength ||
    data.label ||
    data.databaseStringSize
  ) {
    w.row(
      `INSERT OR REPLACE INTO edt_metadata (
         edt_name, extends, enum_type, reference_table, relation_type,
         string_size, database_string_size, display_length, label, model
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      name,
      data.extends || null,
      data.enumType || null,
      data.referenceTable || null,
      data.relationType || null,
      // As text: a binary ISV import wrote numbers here, which SQLite stored as '15.0'.
      integerText(data.stringSize),
      integerText(data.databaseStringSize),
      integerText(data.displayLength),
      data.label || null,
      model,
    );
  }
}

function writePrivilege(w: RowWriter): void {
  const { data, name, model } = w.input;
  const entryPoints = list(data.entryPoints);
  w.symbol({
    description: data.label || undefined,
    signature: entryPoints.length > 0 ? `${entryPoints.length} entry point(s)` : undefined,
  });
  for (const ep of entryPoints) {
    // The grant belongs to the object the reference points at (ObjectName), not to the
    // reference's own Name, which can differ. A JSON without objectName keeps Name.
    const target = ep.objectName || ep.name;
    // A missing name causes a bind error in node:sqlite.
    if (!target) continue;
    // JSON extracted before the parser normalised it can hold an object here.
    const access =
      ep.accessLevel == null
        ? null
        : typeof ep.accessLevel === 'object'
          ? Object.entries(ep.accessLevel as Record<string, string>)
              .map(([k, v]) => `${k}:${v}`)
              .join(',')
          : String(ep.accessLevel);
    w.row(
      `INSERT OR IGNORE INTO security_privilege_entries
         (privilege_name, entry_point_name, object_type, access_level, model)
       VALUES (?, ?, ?, ?, ?)`,
      name,
      target,
      ep.objectType ?? null,
      access,
      model,
    );
  }
}

function writeDuty(w: RowWriter): void {
  const { data, name, model } = w.input;
  const privileges = list(data.privileges);
  w.symbol({
    description: data.label || undefined,
    signature: privileges.length > 0 ? `${privileges.length} privilege(s)` : undefined,
  });
  for (const privilege of privileges) {
    w.row(
      'INSERT OR IGNORE INTO security_duty_privileges (duty_name, privilege_name, model) VALUES (?, ?, ?)',
      name,
      privilege,
      model,
    );
  }
}

function writeRole(w: RowWriter): void {
  const { data, name, model } = w.input;
  const duties = list(data.duties);
  w.symbol({
    description: data.description || data.label || undefined,
    signature: duties.length > 0 ? `${duties.length} duty(ies)` : undefined,
  });
  for (const duty of duties) {
    w.row(
      'INSERT OR IGNORE INTO security_role_duties (role_name, duty_name, model) VALUES (?, ?, ?)',
      name,
      duty,
      model,
    );
  }
}

/** menu_item_targets holds the short type: `display`, not `menu-item-display`. */
const menuItemKind = (type: string) => type.replace('menu-item-', '');

function writeMenuItem(w: RowWriter): void {
  const { data, name, model, type } = w.input;
  const target = data.targetObject || data.object;
  w.symbol({ description: data.label || undefined, signature: target || undefined });
  w.row(
    `INSERT INTO menu_item_targets
       (menu_item_name, menu_item_type, target_object, target_type, security_privilege, label, model)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    name,
    menuItemKind(type),
    target || null,
    data.targetType || data.objectType || null,
    data.securityPrivilege || null,
    data.label || null,
    model,
  );
}

function writeService(w: RowWriter): void {
  const { data, name, model } = w.input;
  // The backing class rides in signature and the external name in description, so both
  // surface in search without an extra lookup.
  w.symbol({ signature: data.serviceClass || undefined, description: data.externalName || undefined });
  for (const op of list(data.operations)) {
    if (!op?.name) continue;
    w.row(
      'INSERT INTO service_operations (service_name, operation_name, method_name, idempotent, model) VALUES (?, ?, ?, ?, ?)',
      name,
      op.name,
      op.method || op.name,
      op.idempotent ? 1 : 0,
      model,
    );
  }
}

function writeServiceGroup(w: RowWriter): void {
  const { data, name, model } = w.input;
  w.symbol({ description: data.description || undefined });
  for (const service of list(data.services)) {
    if (!service) continue;
    w.row('INSERT INTO service_group_members (group_name, service_name, model) VALUES (?, ?, ?)', name, service, model);
  }
}

function writeMap(w: RowWriter): void {
  const { data, name, model } = w.input;
  w.symbol({ extendsClass: data.extends || undefined });
  // Like class methods (type 'method', parent = the map), so search and the reader that
  // falls back to the index see them.
  for (const method of list(data.methods)) {
    if (!method?.name) continue;
    w.symbol({
      name: method.name,
      type: 'method',
      parentName: name,
      signature: renderMethodSignature(method),
      description: method.documentation,
      sourceSnippet: method.sourceSnippet,
      source: method.source,
    });
  }
  for (const mapping of list(data.mappings)) {
    if (mapping?.table) w.row(WRITE_MAP_BINDING, name, mapping.table, mapping.fieldConnections || 0, model);
  }
}

function writeSecurityPolicy(w: RowWriter): void {
  const { data, name, model } = w.input;
  w.symbol({ description: data.label || undefined, signature: data.primaryTable || undefined });
  w.row(
    `INSERT INTO security_policies
       (policy_name, primary_table, query_name, operation, constrained_table, label, model)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    name,
    data.primaryTable || null,
    data.query || null,
    data.operation || null,
    data.constrainedTable ? 1 : 0,
    data.label || null,
    model,
  );
}

function writeMacro(w: RowWriter): void {
  const { data, name, model } = w.input;
  w.symbol({});
  for (const define of list(data.defines)) {
    if (!define?.name) continue;
    w.row(
      'INSERT INTO macro_defines (macro_name, define_name, define_value, model) VALUES (?, ?, ?, ?)',
      name,
      define.name,
      define.value ?? '',
      model,
    );
  }
}

function writeExtension(w: RowWriter): void {
  const { data, name, model, type } = w.input;
  const base: string = data.baseObjectName || data.extends || '';
  w.symbol({ parentName: base || undefined, extendsClass: base || undefined, signature: base || undefined });
  w.row(
    `INSERT INTO extension_metadata
       (extension_name, extension_type, base_object_name, added_fields, added_methods,
        added_indexes, coc_methods, event_subscriptions, model)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    name,
    type,
    base,
    json(data.addedFields) ?? null,
    json(data.addedMethods) ?? null,
    json(data.addedIndexes) ?? null,
    json(data.cocMethods) ?? null,
    json(data.eventSubscriptions) ?? null,
    model,
  );
  // Stored under the duty or role it extends, so that every reader of the chain finds them.
  if (type === 'security-duty-extension') {
    for (const privilege of list(data.privileges)) {
      w.row(
        'INSERT OR IGNORE INTO security_duty_privileges (duty_name, privilege_name, model, extension_name) VALUES (?, ?, ?, ?)',
        base,
        privilege,
        model,
        name,
      );
    }
  }
  if (type === 'security-role-extension') {
    for (const duty of list(data.duties)) {
      w.row(
        'INSERT OR IGNORE INTO security_role_duties (role_name, duty_name, model, extension_name) VALUES (?, ?, ?, ?)',
        base,
        duty,
        model,
        name,
      );
    }
  }
}

const WRITERS: Partial<Record<XppSymbol['type'], (w: RowWriter) => void>> = {
  class: writeClass,
  table: writeTable,
  view: writeView,
  edt: writeEdt,
  enum: w => w.symbol({}),
  report: writeReport,
  query: w => w.symbol({ description: w.input.data.title || w.input.data.label }),
  'security-privilege': writePrivilege,
  'security-duty': writeDuty,
  'security-role': writeRole,
  'menu-item-display': writeMenuItem,
  'menu-item-action': writeMenuItem,
  'menu-item-output': writeMenuItem,
  service: writeService,
  'service-group': writeServiceGroup,
  map: writeMap,
  // The parent key, so the gating tree is queryable from search.
  'configuration-key': w =>
    w.symbol({ description: w.input.data.label || undefined, signature: w.input.data.parentKey || undefined }),
  'license-code': w =>
    w.symbol({
      description: w.input.data.label || undefined,
      signature: [w.input.data.group, w.input.data.licenseType].filter(Boolean).join(' / ') || undefined,
    }),
  'security-policy': writeSecurityPolicy,
  macro: writeMacro,
};

const isExtensionType = (type: string) => type.endsWith('-extension');

/**
 * Write the rows of one object. Returns how many symbols. Does not clear old rows: the build
 * starts from an empty model, a re-index calls clearObjectRows first.
 *
 * A type without its own writer (tile, workflow kinds, …) gets one row, with a label and a
 * signature when its data has them.
 */
export function writeObjectRows(store: ObjectRowStore, input: ObjectRowInput): number {
  const w = new RowWriter(store, input);
  const write = WRITERS[input.type] ?? (isExtensionType(input.type) ? writeExtension : undefined);
  if (write) write(w);
  else w.symbol({ description: input.data.label || undefined, signature: input.data.signature || undefined });
  writeLabelUses(store.db, input.type, input.name, input.model, input.xml, input.data.labelUses);
  store.writeObjectSource?.(input.type, input.name, input.model, input.xml);
  return w.symbols;
}

/**
 * The labels the object uses, read from its XML, or by the extractor when the JSON has no XML
 * (extensions). An object with neither gets one row without a label: it was not searched.
 */
export function writeLabelUses(
  db: ObjectRowStore['db'],
  type: string,
  name: string,
  model: string,
  xml: unknown,
  extracted?: LabelUse[],
): void {
  // The same file as its class, which has the rows.
  if (type === 'class-extension') return;
  // A re-index also takes a kind that the build leaves out (a cue); its rows would go with the next build.
  if (!STORED_SOURCE_TYPES.has(type) && !type.endsWith('-extension')) return;
  const uses = typeof xml === 'string' && xml ? labelUses(xml) : extracted;
  for (const u of uses ?? [{ label: '', kind: 'unread', member: '', property: '', uses: 0 }]) {
    run(
      db,
      `INSERT INTO label_uses (label, kind, object_type, object_name, member, property, uses, model)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [u.label, u.kind, type, name, u.member, u.property, u.uses, model],
    );
  }
}

/**
 * Detail tables per object type: the column that names the object and, when other objects
 * write rows under the same name, the condition for its own.
 */
const DETAIL_TABLES: Partial<
  Record<XppSymbol['type'], ReadonlyArray<readonly [table: string, nameColumn: string, ownRows?: string]>>
> = {
  table: [
    ['table_relations', 'source_table'],
    ['table_indexes', 'table_name'],
  ],
  edt: [['edt_metadata', 'edt_name']],
  'security-privilege': [['security_privilege_entries', 'privilege_name']],
  'security-duty': [['security_duty_privileges', 'duty_name', 'extension_name IS NULL']],
  'security-duty-extension': [['security_duty_privileges', 'extension_name']],
  'security-role': [['security_role_duties', 'role_name', 'extension_name IS NULL']],
  'security-role-extension': [['security_role_duties', 'extension_name']],
  service: [['service_operations', 'service_name']],
  'service-group': [['service_group_members', 'group_name']],
  'security-policy': [['security_policies', 'policy_name']],
  macro: [['macro_defines', 'macro_name']],
  report: [['report_references', 'report_name']],
};

/**
 * Remove the detail rows of one object (not its symbols, which go by file path). Returns
 * how many. Call it before the object's row in object_source is deleted: a table's and a
 * map's bindings are read from it.
 */
export function clearObjectRows(db: ObjectRowStore['db'], type: string, name: string, model: string): number {
  // NOCASE on model: a build's model folder and the model read from a path can differ in case.
  const remove = (table: string, where: string, ...params: string[]) =>
    run(db, `DELETE FROM ${table} WHERE ${where} AND model = ? COLLATE NOCASE`, [...params, model]);

  let removed = remove('label_uses', 'object_name = ? AND object_type = ?', name, type);
  for (const [table, column, ownRows] of DETAIL_TABLES[type as XppSymbol['type']] ?? []) {
    removed += remove(table, ownRows ? `${column} = ? AND ${ownRows}` : `${column} = ?`, name);
  }
  if (isExtensionType(type) || type === 'class') {
    // A class extension is an AxClass file, and may have just lost its [ExtensionOf].
    const extensionType = type === 'class' ? 'class-extension' : type;
    removed += remove('extension_metadata', 'extension_name = ? AND extension_type = ?', name, extensionType);
  }
  if (type.startsWith('menu-item-') && !isExtensionType(type)) {
    // Up to 1.28 a re-index stored the long type here.
    removed += remove(
      'menu_item_targets',
      'menu_item_name = ? AND menu_item_type IN (?, ?)',
      name,
      menuItemKind(type),
      type,
    );
  }
  if (type === 'table' || type === 'map') {
    // Either side can declare a binding and the row does not say which one did, so only
    // the bindings the object's previous XML declares are its own to remove. Without a
    // stored copy (index.storeObjectSource off) an old binding stays until the next build.
    const where = type === 'table' ? 'mapping_table = ? AND map_name = ?' : 'map_name = ? AND mapping_table = ?';
    for (const other of previousMapBindings(db, type, name, model))
      removed += remove('map_mappings', where, name, other);
  }
  return removed;
}

/** clearObjectRows, but only when the index holds no such object any more. */
export function clearOrphanedRows(db: ObjectRowStore['db'], type: string, name: string, model: string): number {
  const stillIndexed = db
    .prepare('SELECT 1 FROM symbols WHERE name = ? AND type = ? AND model = ? COLLATE NOCASE LIMIT 1')
    .get?.(name, type, model);
  return stillIndexed ? 0 : clearObjectRows(db, type, name, model);
}

function previousMapBindings(db: ObjectRowStore['db'], type: string, name: string, model: string): string[] {
  const row = db
    .prepare('SELECT xml_gz FROM object_source WHERE object_type = ? AND name = ? AND model = ?')
    .get?.(type, name, model) as { xml_gz: Uint8Array } | undefined;
  if (!row) return [];
  const xml = gunzipSync(row.xml_gz)
    .toString('utf-8')
    .replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '');
  return [...xml.matchAll(/<MappingTable>\s*([^<]+?)\s*<\/MappingTable>/g)].map(m => m[1]);
}
