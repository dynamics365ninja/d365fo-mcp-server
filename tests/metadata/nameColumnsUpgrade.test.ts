/**
 * X++ names are case-insensitive, and a reference is often spelled differently from the
 * object it names. The name columns of the reference tables therefore ignore case. A
 * database built before that is upgraded when it is opened, without a re-index.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { isCorruptDatabaseError } from '../../src/database/corruption';
import { Database } from '../../src/database/sqlite';
import { XppSymbolIndex } from '../../src/metadata/symbolIndex';

const OLD_SCHEMA = fs.readFileSync(path.join(__dirname, '../fixtures/schema/referenceTablesCaseSensitive.sql'), 'utf8');

/** Every column that holds the name of an AOT object, per reference table. */
const NAME_COLUMNS: Record<string, string[]> = {
  extension_metadata: ['extension_name', 'base_object_name'],
  security_privilege_entries: ['privilege_name', 'entry_point_name'],
  security_duty_privileges: ['duty_name', 'privilege_name', 'extension_name'],
  security_role_duties: ['role_name', 'duty_name', 'extension_name'],
  menu_item_targets: ['menu_item_name', 'target_object'],
  form_datasources: ['form_name', 'table_name'],
  table_relations: ['source_table', 'target_table'],
  table_indexes: ['table_name'],
  edt_metadata: ['edt_name', 'extends', 'enum_type', 'reference_table'],
  service_operations: ['service_name'],
  service_group_members: ['group_name', 'service_name'],
  map_mappings: ['map_name', 'mapping_table'],
  security_policies: ['policy_name', 'primary_table'],
};
const TABLES = Object.keys(NAME_COLUMNS);

let dir: string;
let dbPath: string;
const open: Array<{ close(): void }> = [];

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'name-columns-'));
  dbPath = path.join(dir, 'xpp.db');
});

afterEach(() => {
  for (const c of open.splice(0)) {
    try {
      c.close();
    } catch {
      /* already closed */
    }
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

function openIndex(): XppSymbolIndex {
  const index = new XppSymbolIndex(dbPath, path.join(dir, 'labels.db'), { backgroundIndexBuilds: false });
  open.push(index);
  return index;
}

function openRaw(): Database {
  const db = new Database(dbPath);
  open.push(db);
  return db;
}

/** One row per reference table, plus a gap in the ids so that renumbering shows. */
function createOldDatabase(schema = OLD_SCHEMA): void {
  const db = new Database(dbPath);
  db.exec(schema);
  db.exec(`
    INSERT INTO extension_metadata (id, extension_name, extension_type, base_object_name, added_methods, model) VALUES
      (3, 'ContosoOrder_Extension', 'class-extension', 'ContosoOrder', '["first"]', 'ContosoExt'),
      (7, 'ContosoOrderB_Extension', 'class-extension', 'contosoORDER', '["second"]', 'ContosoExt');
    INSERT INTO security_privilege_entries VALUES (5, 'ContosoView', 'contosoORDER', 'MenuItemDisplay', 'Read:Allow', 'ContosoExt');
    INSERT INTO security_duty_privileges VALUES (5, 'ContosoDuty', 'contosoVIEW', 'ContosoExt');
    INSERT INTO security_role_duties VALUES (5, 'ContosoRole', 'contosoDUTY', 'ContosoExt');
    INSERT INTO menu_item_targets (id, menu_item_name, menu_item_type, target_object, model) VALUES (5, 'ContosoOrder', 'display', 'contosoORDER', 'ContosoExt');
    INSERT INTO form_datasources (id, form_name, datasource_name, table_name, model) VALUES (5, 'ContosoOrder', 'Ds', 'contosoTABLE', 'ContosoExt');
    INSERT INTO table_relations (id, source_table, target_table, relation_name, model) VALUES (5, 'ContosoTable', 'custTABLE', 'Cust', 'ContosoExt');
    INSERT INTO table_indexes (id, table_name, index_name, model) VALUES (5, 'ContosoTable', 'Idx', 'ContosoExt');
    INSERT INTO edt_metadata (id, edt_name, extends, model) VALUES (5, 'ContosoId', 'recID', 'ContosoExt');
    INSERT INTO service_operations (id, service_name, operation_name, method_name, model) VALUES (5, 'ContosoService', 'run', 'run', 'ContosoExt');
    INSERT INTO service_group_members VALUES (5, 'ContosoGroup', 'contosoSERVICE', 'ContosoExt');
    INSERT INTO map_mappings (id, map_name, mapping_table, model) VALUES (5, 'ContosoMap', 'contosoTABLE', 'ContosoExt');
    INSERT INTO security_policies (id, policy_name, primary_table, model) VALUES (5, 'ContosoPolicy', 'contosoTABLE', 'ContosoExt');
  `);
  db.close();
}

type Db = Pick<Database, 'prepare'>;
const rowsOf = (db: Db, table: string) => db.prepare(`SELECT * FROM ${table} ORDER BY id`).all();
const allRows = (db: Db) => Object.fromEntries(TABLES.map(t => [t, rowsOf(db, t)]));

/** The columns of `table` that still tell two spellings of a name apart. */
function caseSensitiveColumns(db: Db, table: string): string[] {
  const { sql } = db.prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?`).get(table) as {
    sql: string;
  };
  return sql
    .split('\n')
    .map(l => /^\s*(\w+)\s+TEXT\b(.*)$/i.exec(l))
    .filter((m): m is RegExpExecArray => !!m && !/COLLATE\s+NOCASE/i.test(m[2]))
    .map(m => m[1]);
}
/** Name columns that a later version added: a database from before does not have them. */
const ADDED_LATER = ['security_duty_privileges', 'security_role_duties'];
const hasColumn = (db: Db, table: string, column: string) =>
  (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).some(c => c.name === column);
const stillOld = (db: Db) =>
  TABLES.flatMap(t =>
    caseSensitiveColumns(db, t)
      .filter(c => NAME_COLUMNS[t].includes(c))
      .map(c => `${t}.${c}`),
  );

describe('name columns of a new database', () => {
  it('ignore case in every reference table', () => {
    expect(stillOld(openIndex().getReadDb())).toEqual([]);
  });

  it('leaves no new text column undecided', () => {
    // A text column added to one of these tables is either the name of an AOT object
    // (add it to NAME_COLUMNS and make it COLLATE NOCASE) or listed here.
    const notObjectNames = new Set([
      'extension_type',
      'added_fields',
      'added_methods',
      'added_indexes',
      'coc_methods',
      'event_subscriptions',
      'object_type',
      'access_level',
      'menu_item_type',
      'target_type',
      'security_privilege',
      'label',
      'datasource_name',
      'relation_name',
      'constraint_fields',
      'index_name',
      'fields',
      'relation_type',
      'string_size',
      'database_string_size',
      'display_length',
      'operation_name',
      'method_name',
      'query_name',
      'operation',
      'model',
    ]);
    const db = openIndex().getReadDb();
    const undecided = TABLES.flatMap(t =>
      (db.prepare(`PRAGMA table_info(${t})`).all() as Array<{ name: string; type: string }>)
        .filter(c => c.type === 'TEXT' && !NAME_COLUMNS[t].includes(c.name) && !notObjectNames.has(c.name))
        .map(c => `${t}.${c.name}`),
    );
    expect(undecided).toEqual([]);
  });

  it('belong to tables that no trigger, view or foreign key refers to', () => {
    // The upgrade replaces the tables: a trigger would be lost, a view would make it fail.
    const db = openIndex().getReadDb();
    const names = new RegExp(`\\b(${TABLES.join('|')})\\b`);
    const objects = db
      .prepare(`SELECT type, name, sql FROM sqlite_master WHERE type IN ('trigger', 'view', 'table')`)
      .all() as Array<{ type: string; name: string; sql: string | null }>;
    const referring = objects.filter(o =>
      names.test(o.type === 'table' ? (/\bREFERENCES\b.*/is.exec(o.sql ?? '')?.[0] ?? '') : (o.sql ?? '')),
    );
    expect(referring.map(o => o.name)).toEqual([]);
    expect(objects.some(o => o.type === 'trigger')).toBe(true); // the query does see triggers
  });

  it('are never joined to symbols, whose case-sensitive index such a join cannot use', () => {
    const joined: string[] = [];
    const tables = TABLES.join('|');
    const sql = new RegExp(
      `(FROM|JOIN)\\s+(${tables})\\b[^\`;]*JOIN\\s+symbols\\b|FROM\\s+symbols\\b[^\`;]*JOIN\\s+(${tables})\\b`,
      'i',
    );
    for (const f of fs.readdirSync(path.join(__dirname, '../../src'), { recursive: true }) as string[]) {
      if (f.endsWith('.ts') && sql.test(fs.readFileSync(path.join(__dirname, '../../src', f), 'utf8'))) joined.push(f);
    }
    expect(joined).toEqual([]);
  });
});

describe('opening a database with case-sensitive name columns', () => {
  it('upgrades every table and keeps all rows and ids', () => {
    createOldDatabase();
    const before = openRaw();
    const rows = allRows(before);
    before.close();

    const db = openIndex().getReadDb();
    expect(stillOld(db)).toEqual([]);
    for (const t of ADDED_LATER) rows[t] = (rows[t] as object[]).map(r => ({ ...r, extension_name: null }));
    expect(allRows(db)).toEqual(rows);
  });

  it('adds the extension column to a database whose names already ignore case, without copying a table', () => {
    openIndex().close();
    const raw = openRaw();
    for (const [table, index] of [['security_duty_privileges', 'idx_sdp_extension'], ['security_role_duties', 'idx_srd_extension']]) {
      raw.exec(`DROP INDEX ${index}; ALTER TABLE ${table} DROP COLUMN extension_name;`);
    }
    raw.exec(`INSERT INTO security_role_duties (id, role_name, duty_name, model) VALUES (5, 'ContosoRole', 'ContosoDuty', 'ContosoExt')`);
    const rootPages = () =>
      raw.prepare(`SELECT name, rootpage FROM sqlite_master WHERE name IN ('security_duty_privileges', 'security_role_duties') ORDER BY name`).all();
    const before = rootPages();

    openIndex();
    expect(ADDED_LATER.filter(t => !hasColumn(raw, t, 'extension_name'))).toEqual([]);
    expect(rowsOf(raw, 'security_role_duties')).toEqual([
      { id: 5, role_name: 'ContosoRole', duty_name: 'ContosoDuty', model: 'ContosoExt', extension_name: null },
    ]);
    expect(stillOld(raw)).toEqual([]);
    expect(rootPages()).toEqual(before);
  });

  it('finds a reference under any spelling, on an index', () => {
    createOldDatabase();
    const db = openIndex().getReadDb();
    for (const [table, columns] of Object.entries(NAME_COLUMNS)) {
      for (const column of columns) {
        const sql = `SELECT id FROM ${table} WHERE ${column} = ?`;
        const row = db
          .prepare(`SELECT ${column} AS name FROM ${table} WHERE ${column} IS NOT NULL ORDER BY id DESC LIMIT 1`)
          .get() as { name: string } | undefined;
        if (row) expect(db.prepare(sql).all(row.name.toUpperCase()).length, `${table}.${column}`).toBeGreaterThan(0);
        const plan = (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all('x') as Array<{ detail: string }>)
          .map(p => p.detail)
          .join();
        expect(plan, `${table}.${column}`).toMatch(/USING (COVERING )?INDEX/);
      }
    }
  });

  it('keeps the indexes, drops the case-insensitive twins and renews the statistics', () => {
    createOldDatabase();
    const wanted = [...OLD_SCHEMA.matchAll(/CREATE (?:UNIQUE )?INDEX (\w+)/g)]
      .map(m => m[1])
      .filter(n => !n.endsWith('_nocase'))
      .concat('idx_sdp_extension', 'idx_srd_extension')
      .sort();
    const db = openIndex().getReadDb();
    const names = (
      db
        .prepare(
          `SELECT name FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL AND tbl_name IN (${TABLES.map(() => '?').join()}) ORDER BY name`,
        )
        .all(...TABLES) as Array<{ name: string }>
    )
      .map(r => r.name)
      .sort();
    expect(names).toEqual(wanted);
    const analyzed = (db.prepare('SELECT DISTINCT tbl FROM sqlite_stat1').all() as Array<{ tbl: string }>).map(
      r => r.tbl,
    );
    expect(analyzed).toEqual(expect.arrayContaining(TABLES));
  });

  it('does nothing on the next open', () => {
    createOldDatabase();
    openIndex().close();
    const raw = openRaw();
    expect(stillOld(raw)).toEqual([]);
    // A replaced table starts on another page of the file.
    const pages = () =>
      raw
        .prepare(
          `SELECT name, rootpage FROM sqlite_master WHERE tbl_name IN (${TABLES.map(() => '?').join()}) ORDER BY name`,
        )
        .all(...TABLES);
    const before = pages();
    openIndex();
    expect(pages()).toEqual(before);
  });

  it('keeps the newest of two rows that a unique index now sees as one', () => {
    createOldDatabase();
    const raw = openRaw();
    raw.exec(`
      INSERT INTO edt_metadata (id, edt_name, extends, model) VALUES (9, 'CONTOSOid', 'Num', 'ContosoExt');
      INSERT INTO map_mappings (id, map_name, mapping_table, field_connections, model) VALUES (9, 'contosoMAP', 'ContosoTable', 4, 'ContosoExt');
    `);
    raw.close();
    const db = openIndex().getReadDb();
    expect(db.prepare('SELECT id, extends FROM edt_metadata').all()).toEqual([{ id: 9, extends: 'Num' }]);
    expect(db.prepare('SELECT id, field_connections FROM map_mappings').all()).toEqual([
      { id: 9, field_connections: 4 },
    ]);
  });

  it('leaves all tables as they were when one cannot be copied, and refuses to open', () => {
    // A row without a table name does not fit the new definition; that table comes late.
    createOldDatabase(OLD_SCHEMA.replace(/(CREATE TABLE table_relations[\s\S]*?target_table TEXT) NOT NULL/, '$1'));
    const raw = openRaw();
    raw.exec(
      `INSERT INTO table_relations (id, source_table, target_table, relation_name, model) VALUES (9, 'ContosoTable', NULL, 'Bad', 'ContosoExt')`,
    );
    const rows = allRows(raw);
    raw.close();

    expect(openIndex).toThrow(/could not be upgraded.*nothing was changed.*NOT NULL.*Restart.*build it again/s);
    const db = openRaw();
    expect(allRows(db)).toEqual(rows);
    expect(stillOld(db)).toHaveLength(Object.values(NAME_COLUMNS).flat().length - ADDED_LATER.length);
    expect(db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name GLOB '*__*'`).all()).toEqual([]);
  });

  it('keeps a damaged file: it is not one to replace with an empty index', () => {
    createOldDatabase();
    const raw = openRaw();
    const insert = raw.prepare(
      `INSERT INTO extension_metadata (extension_name, extension_type, base_object_name, model) VALUES (?, 'class-extension', 'ContosoOrder', 'ContosoExt')`,
    );
    raw.transaction(() => {
      for (let i = 0; i < 5000; i++) insert.run(`ContosoOrder${i}_Extension`);
    })();
    const pageSize = Number(raw.pragma('page_size', { simple: true }));
    raw.close();
    // Overwrite one leaf page (type 0x0d) that holds rows of the table.
    const bytes = fs.readFileSync(dbPath);
    const pages = Array.from({ length: bytes.length / pageSize }, (_, n) =>
      bytes.subarray(n * pageSize, (n + 1) * pageSize),
    );
    const leaf = pages.reverse().find(page => page[0] === 0x0d && page.includes('class-extension'));
    leaf!.fill(0xff);
    fs.writeFileSync(dbPath, bytes);

    let error: unknown;
    try {
      openIndex();
    } catch (e) {
      error = e;
    }
    expect(String(error)).toMatch(/damaged.*xpp\.db.*build it again/s);
    // index.ts deletes the database when this says true.
    expect(isCorruptDatabaseError(error)).toBe(false);
    expect(isCorruptDatabaseError(new Error('database disk image is malformed'))).toBe(true);
  });

  it('drops a column that the current definition does not have', () => {
    createOldDatabase(`${OLD_SCHEMA}\nALTER TABLE menu_item_targets ADD COLUMN retired TEXT;`);
    const db = openIndex().getReadDb();
    expect(stillOld(db)).toEqual([]);
    expect(db.prepare('SELECT id, menu_item_name FROM menu_item_targets').all()).toEqual([
      { id: 5, menu_item_name: 'ContosoOrder' },
    ]);
  });

  it('names the labels database too when a lock stops the start', () => {
    createOldDatabase();
    openIndex().close();
    const holder = new Database(path.join(dir, 'labels.db'));
    open.push(holder);
    holder.exec('BEGIN IMMEDIATE');
    expect(
      () => new XppSymbolIndex(dbPath, path.join(dir, 'labels.db'), { backgroundIndexBuilds: false, lockWaitMs: 50 }),
    ).toThrow(/labels\.db/);
  });

  it('says which file is locked when another server keeps the write lock, and upgrades later', () => {
    createOldDatabase();
    const holder = openRaw();
    holder.exec('BEGIN IMMEDIATE');
    expect(
      () => new XppSymbolIndex(dbPath, path.join(dir, 'labels.db'), { backgroundIndexBuilds: false, lockWaitMs: 50 }),
    ).toThrow(/xpp\.db.*another server.*Restart/s);
    expect(stillOld(holder)).not.toEqual([]);
    holder.exec('ROLLBACK');

    expect(stillOld(openIndex().getReadDb())).toEqual([]);
  });

  it('does not disturb a server that already has the database open', () => {
    createOldDatabase();
    const other = openRaw();
    const read = other.prepare('SELECT extension_name FROM extension_metadata WHERE base_object_name = ?');
    expect(read.all('ContosoOrder')).toHaveLength(1);

    openIndex();
    expect(read.all('ContosoOrder')).toHaveLength(2);
    other.exec(
      `INSERT INTO extension_metadata (extension_name, extension_type, base_object_name, model) VALUES ('ContosoLate_Extension', 'class-extension', 'ContosoORDER', 'ContosoExt')`,
    );
    expect(read.all('ContosoOrder')).toHaveLength(3);
  });

  it('survives an older version, whose CREATE IF NOT EXISTS changes nothing', () => {
    createOldDatabase();
    openIndex().close();
    const older = openRaw();
    older.exec(OLD_SCHEMA.replace(/CREATE (TABLE|UNIQUE INDEX|INDEX) /g, 'CREATE $1 IF NOT EXISTS '));
    expect(stillOld(older)).toEqual([]);
    expect(rowsOf(older, 'extension_metadata')).toHaveLength(2);
  });
});
