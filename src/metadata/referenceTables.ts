/**
 * The reference tables of the symbol index: which object names which other object.
 *
 * X++ names are case-insensitive, and a reference is often spelled differently from the
 * object it names (`contosoORDER` for `ContosoOrder`). Every column here that holds the
 * name of an AOT object is therefore COLLATE NOCASE. Its indexes take over that collation,
 * so a plain `= ?` or `IN (…)` finds every spelling and stays on an index.
 *
 * `symbols` keeps its case-sensitive columns: its lookups resolve the caller's spelling
 * first (utils/symbolLookup.ts). Never join a name column of these tables to it: with the
 * NOCASE column on the left the join cannot use the index on symbols and scans the table.
 *
 * These are the definitions of today. schemaUpgrades.ts brings an older database to them.
 */

import type Database from '../database/sqlite.js';

/** The type of a column that holds the name of an AOT object. */
export const NAME = 'TEXT COLLATE NOCASE';

export interface ReferenceTable {
  name: string;
  /** Column definitions, one per line. */
  columns: string;
  /** Index name → indexed columns. */
  indexes: Record<string, string>;
  /** The unique index, when a second row for the same key replaces the first. */
  unique?: { index: string; columns: string };
}

export const REFERENCE_TABLES: readonly ReferenceTable[] = [
  {
    // A table's relations to other tables.
    name: 'table_relations',
    columns: `
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source_table ${NAME} NOT NULL,
      target_table ${NAME} NOT NULL,
      relation_name TEXT NOT NULL,
      constraint_fields TEXT,
      model TEXT NOT NULL`,
    indexes: {
      idx_table_relations_model: 'model',
      idx_table_relations_source: 'source_table',
      idx_table_relations_target: 'target_table',
    },
  },
  {
    // Table indexes, so get_object_info can list them without the bridge.
    name: 'table_indexes',
    columns: `
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      table_name ${NAME} NOT NULL,
      index_name TEXT NOT NULL,
      fields TEXT,
      is_unique INTEGER NOT NULL DEFAULT 0,
      is_primary INTEGER NOT NULL DEFAULT 0,
      is_clustered INTEGER NOT NULL DEFAULT 0,
      model TEXT NOT NULL`,
    indexes: {
      idx_table_indexes_model: 'model',
      idx_table_indexes_table: 'table_name',
    },
  },
  {
    // The tables a form reads, for form patterns and "forms that use this table".
    name: 'form_datasources',
    columns: `
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      form_name ${NAME} NOT NULL,
      datasource_name TEXT NOT NULL,
      table_name ${NAME} NOT NULL,
      allow_edit INTEGER DEFAULT 1,
      allow_create INTEGER DEFAULT 1,
      allow_delete INTEGER DEFAULT 1,
      model TEXT NOT NULL`,
    indexes: {
      idx_form_datasources_form: 'form_name',
      idx_form_datasources_model: 'model',
      idx_form_datasources_table: 'table_name',
    },
  },
  {
    // EDT properties, for EDT suggestion and validation.
    name: 'edt_metadata',
    columns: `
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      edt_name ${NAME} NOT NULL,
      extends ${NAME},
      enum_type ${NAME},
      reference_table ${NAME},
      relation_type TEXT,
      string_size TEXT,
      database_string_size TEXT,
      display_length TEXT,
      label TEXT,
      model TEXT NOT NULL`,
    indexes: {
      idx_edt_metadata_enum: 'enum_type',
      idx_edt_metadata_extends: 'extends',
      idx_edt_metadata_model: 'model',
      idx_edt_metadata_name: 'edt_name',
      idx_edt_metadata_ref_table: 'reference_table',
    },
    unique: { index: 'idx_edt_metadata_unique', columns: 'edt_name, model' },
  },
  {
    // Privilege → entry point (menu item or service).
    name: 'security_privilege_entries',
    columns: `
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      privilege_name ${NAME} NOT NULL,
      entry_point_name ${NAME} NOT NULL,
      object_type TEXT NOT NULL,
      access_level TEXT NOT NULL,
      model TEXT NOT NULL`,
    indexes: {
      idx_spe_entry: 'entry_point_name',
      idx_spe_model: 'model',
      idx_spe_privilege: 'privilege_name',
    },
  },
  {
    // Duty → privilege. With extension_name: added to the duty by that duty extension.
    name: 'security_duty_privileges',
    columns: `
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      duty_name ${NAME} NOT NULL,
      privilege_name ${NAME} NOT NULL,
      model TEXT NOT NULL,
      extension_name ${NAME}`,
    indexes: {
      idx_sdp_duty: 'duty_name',
      idx_sdp_extension: 'extension_name',
      idx_sdp_model: 'model',
      idx_sdp_privilege: 'privilege_name',
    },
  },
  {
    // Role → duty. With extension_name: added to the role by that role extension.
    name: 'security_role_duties',
    columns: `
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      role_name ${NAME} NOT NULL,
      duty_name ${NAME} NOT NULL,
      model TEXT NOT NULL,
      extension_name ${NAME}`,
    indexes: {
      idx_srd_duty: 'duty_name',
      idx_srd_extension: 'extension_name',
      idx_srd_model: 'model',
      idx_srd_role: 'role_name',
    },
  },
  {
    // Menu item → the object it opens.
    name: 'menu_item_targets',
    columns: `
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      menu_item_name ${NAME} NOT NULL,
      menu_item_type TEXT NOT NULL,
      target_object ${NAME},
      target_type TEXT,
      security_privilege TEXT,
      label TEXT,
      model TEXT NOT NULL`,
    indexes: {
      idx_mit_model: 'model',
      idx_mit_name: 'menu_item_name',
      idx_mit_target: 'target_object',
    },
  },
  {
    // Extension → the object it extends, and what it adds or wraps.
    name: 'extension_metadata',
    columns: `
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      extension_name ${NAME} NOT NULL,
      extension_type TEXT NOT NULL,
      base_object_name ${NAME} NOT NULL,
      added_fields TEXT,
      added_methods TEXT,
      added_indexes TEXT,
      coc_methods TEXT,
      event_subscriptions TEXT,
      model TEXT NOT NULL`,
    indexes: {
      idx_em_base: 'base_object_name',
      idx_em_model: 'model',
      idx_em_name: 'extension_name',
      idx_em_type: 'extension_type',
    },
  },
  {
    // AxService → its operations, each a public method of the class.
    name: 'service_operations',
    columns: `
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      service_name ${NAME} NOT NULL,
      operation_name TEXT NOT NULL,
      method_name TEXT NOT NULL,
      idempotent INTEGER NOT NULL DEFAULT 0,
      model TEXT NOT NULL`,
    indexes: {
      idx_so_model: 'model',
      idx_so_service: 'service_name',
    },
  },
  {
    // AxServiceGroup → its services: the group in /api/services/<group>/<service>/<operation>.
    name: 'service_group_members',
    columns: `
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      group_name ${NAME} NOT NULL,
      service_name ${NAME} NOT NULL,
      model TEXT NOT NULL`,
    indexes: {
      idx_sgm_group: 'group_name',
      idx_sgm_model: 'model',
      idx_sgm_service: 'service_name',
    },
  },
  {
    // AxMap → the tables it maps onto, with field-connection counts.
    name: 'map_mappings',
    columns: `
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      map_name ${NAME} NOT NULL,
      mapping_table ${NAME} NOT NULL,
      field_connections INTEGER NOT NULL DEFAULT 0,
      model TEXT NOT NULL`,
    indexes: {
      idx_mm_map: 'map_name',
      idx_mm_model: 'model',
      idx_mm_table: 'mapping_table',
    },
    unique: { index: 'idx_mm_binding', columns: 'map_name, mapping_table, model' },
  },
  {
    // Row-level security policies, by the table they constrain.
    name: 'security_policies',
    columns: `
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      policy_name ${NAME} NOT NULL,
      primary_table ${NAME},
      query_name TEXT,
      operation TEXT,
      constrained_table INTEGER NOT NULL DEFAULT 0,
      label TEXT,
      model TEXT NOT NULL`,
    indexes: {
      idx_sp_model: 'model',
      idx_sp_policy: 'policy_name',
      idx_sp_table: 'primary_table',
    },
  },
];

/** The statements that create the indexes of a table. */
export const indexSql = (t: ReferenceTable): string =>
  [
    ...Object.entries(t.indexes).map(
      ([index, columns]) => `CREATE INDEX IF NOT EXISTS ${index} ON ${t.name}(${columns});`,
    ),
    ...(t.unique ? [`CREATE UNIQUE INDEX IF NOT EXISTS ${t.unique.index} ON ${t.name}(${t.unique.columns});`] : []),
  ].join('\n');

/** Create the reference tables that do not exist yet. */
export function createReferenceTables(db: Database): void {
  for (const t of REFERENCE_TABLES) db.exec(`CREATE TABLE IF NOT EXISTS ${t.name} (${t.columns}\n);`);
}

/** Create the missing indexes of the reference tables. */
export function createReferenceIndexes(db: Database): void {
  for (const t of REFERENCE_TABLES) db.exec(indexSql(t));
}

/** The columns of a table that hold the name of an AOT object. */
export const nameColumnsOf = (t: ReferenceTable): string[] =>
  t.columns
    .split('\n')
    .filter(line => line.includes(NAME))
    .map(line => line.trim().split(' ')[0]);
