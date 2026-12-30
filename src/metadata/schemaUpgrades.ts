/**
 * Upgrades of a symbol index that an earlier version created.
 *
 * The initialization creates what is missing, in today's form (referenceTables.ts). It
 * leaves existing tables alone, so every change to a table that shipped before needs a step
 * here. A step looks at the database itself to see whether there is work, not at a version
 * stamp, so a restored or downloaded older file is covered too. It must do nothing on a
 * database that is up to date: all steps run at every open.
 *
 * A step that removes, renames or reinterprets what older servers read also needs a line in
 * BREAKING_INDEX_CHANGES (breakingIndexChanges.ts). It must cope with an empty old table next
 * to the new one: an older server that starts at the same moment can create it again.
 */

import { isCorruptDatabaseError } from '../database/corruption.js';
import type Database from '../database/sqlite.js';
import { log } from '../utils/terminalUi.js';
import { indexSql, NAME, nameColumnsOf, REFERENCE_TABLES, type ReferenceTable } from './referenceTables.js';

const columnsOf = (db: Database, table: string): string[] =>
  (db.pragma(`table_info(${table})`) as Array<{ name: string }>).map(c => c.name);

/** Bring the reference tables of an existing database to their current definition. */
export function upgradeReferenceTables(db: Database): void {
  addDatabaseStringSize(db);
  makeMapBindingsUnique(db);
  upgradeNameColumns(db);
}

/** `edt_metadata.database_string_size` was added later. */
function addDatabaseStringSize(db: Database): void {
  if (columnsOf(db, 'edt_metadata').includes('database_string_size')) return;
  db.exec('ALTER TABLE edt_metadata ADD COLUMN database_string_size TEXT;');
}

/** A database older than idx_mm_binding can hold a map binding twice: keep the latest. */
function makeMapBindingsUnique(db: Database): void {
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'idx_mm_binding'").get()) return;
  db.transaction(() => {
    db.exec(`
      DELETE FROM map_mappings WHERE id NOT IN (
        SELECT MAX(id) FROM map_mappings GROUP BY map_name, mapping_table, model
      );
      CREATE UNIQUE INDEX idx_mm_binding ON map_mappings(map_name, mapping_table, model);
    `);
  })();
}

/** The tables whose name columns still tell two spellings of a name apart. */
function caseSensitiveTables(db: Database): ReferenceTable[] {
  const definition = db.prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?`);
  return REFERENCE_TABLES.filter(t => {
    const present = new Set(columnsOf(db, t.name));
    const { sql } = definition.get(t.name) as { sql: string };
    return nameColumnsOf(t).some(c => present.has(c) && !sql.includes(`${c} ${NAME}`));
  });
}

/**
 * Give a database built before the name columns ignored case the current ones. SQLite cannot
 * change a column's collation, so each table is copied, with its row ids, and replaced.
 *
 * All tables change in one transaction: other servers on the same file see the old tables or
 * the new ones. When it fails, everything stays as it was and this throws: the tools rely on
 * the new columns, and would leave out references without a word on the old ones.
 */
function upgradeNameColumns(db: Database): void {
  if (caseSensitiveTables(db).length === 0) return;
  let tables: ReferenceTable[] = [];
  let rows = 0;
  upgradeInOneTransaction(db, 'its name columns must ignore case', () => {
    tables = caseSensitiveTables(db);
    for (const t of tables) rows += replaceTable(db, t);
  });
  if (rows > 0) {
    log.detail(
      `Name columns of ${tables.length} index tables now ignore case (one-off, ${rows.toLocaleString('en-US')} rows). ` +
        'This start or the first write after it can take some ten seconds longer.',
    );
  }
}

/**
 * Run an upgrade completely or not at all. `work` must look again at what is left to do: it
 * runs under the write lock, and another server may have upgraded the file in the meantime.
 */
function upgradeInOneTransaction(db: Database, reason: string, work: () => void): void {
  try {
    db.exec('BEGIN IMMEDIATE');
    work();
    db.exec('COMMIT');
  } catch (e) {
    try {
      db.exec('ROLLBACK');
    } catch {
      /* no transaction, or SQLite already rolled back; report the first error */
    }
    // Not SQLite's wording for a damaged file: index.ts replaces such a database with an
    // empty one, and an index that only its upgrade cannot read is too much to lose.
    if (isCorruptDatabaseError(e)) {
      throw new Error(
        `The symbol index is damaged and could not be upgraded: ${db.name}. ` +
          'The file was not changed. Delete it and build it again (npm run index-metadata).',
        { cause: e },
      );
    }
    throw new Error(
      `The symbol index could not be upgraded (${reason}); nothing was changed: ${e instanceof Error ? e.message : e}. ` +
        `Restart this server. If it fails again, delete ${db.name} and build it again (npm run index-metadata).`,
      { cause: e },
    );
  }
}

/** Copy one table into its current definition. Returns the number of rows. */
function replaceTable(db: Database, t: ReferenceTable): number {
  const copy = `${t.name}__new`;
  db.exec(`CREATE TABLE ${copy} (${t.columns}\n);`);
  const current = new Set(columnsOf(db, copy));
  const columns = columnsOf(db, t.name)
    .filter(c => current.has(c))
    .join(', ');
  // Two rows whose keys differ only in case are one row now; the newest wins.
  const newestOnly = t.unique
    ? `WHERE id IN (SELECT MAX(id) FROM ${t.name} GROUP BY ${t.unique.columns
        .split(', ')
        .map(c => `${c} COLLATE ${nameColumnsOf(t).includes(c) ? 'NOCASE' : 'BINARY'}`)
        .join(', ')})`
    : '';
  db.exec(`
    INSERT INTO ${copy} (${columns}) SELECT ${columns} FROM ${t.name} ${newestOnly} ORDER BY id;
    DROP TABLE ${t.name};
    ALTER TABLE ${copy} RENAME TO ${t.name};
  `);
  db.exec(indexSql(t));
  // DROP TABLE took the statistics along; without them the planner can pick a worse index.
  db.exec(`ANALYZE ${t.name}`);
  return (db.prepare(`SELECT COUNT(*) AS n FROM ${t.name}`).get() as { n: number }).n;
}

/** The tables that held two of the kinds of security grants up to 1.28. */
const OLD_GRANT_TABLES = [
  { table: 'security_duty_privileges', fromType: 'duty', from: 'duty_name', toType: 'privilege', to: 'privilege_name' },
  { table: 'security_role_duties', fromType: 'role', from: 'role_name', toType: 'duty', to: 'duty_name' },
] as const;

/**
 * Move the grants of the old tables to security_grants and drop those tables. Call it after
 * createSecurityGrants.
 *
 * Not a one-off: a version up to 1.28 that opens the file later creates the tables again and
 * writes what it re-indexes there. Its write to `symbols` removed the older grants of that duty
 * or role (see the triggers of security_grants). So old rows are left out when the object has
 * grants of the same kind here, because it was indexed again since, or is not indexed any more.
 * One that was indexed again without any grants is not recognized: its old rows come back.
 */
export function moveOldGrants(db: Database): void {
  const exists = db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`);
  const present = () => OLD_GRANT_TABLES.filter(o => exists.get(o.table));
  if (present().length === 0) return;
  upgradeInOneTransaction(db, 'its security grants move to one table', () => {
    for (const { table, fromType, from, toType, to } of present()) {
      // Added later: a table from before has no grants of extensions.
      const extension = columnsOf(db, table).includes('extension_name') ? 'o.extension_name' : 'NULL';
      db.exec(`
        INSERT INTO security_grants (from_type, from_name, to_type, to_name, model, extension_name)
          SELECT '${fromType}', o.${from}, '${toType}', o.${to}, o.model, ${extension} FROM ${table} o
          WHERE EXISTS (
            SELECT 1 FROM symbols s
            WHERE s.name = COALESCE(${extension}, o.${from}) AND s.model = o.model COLLATE NOCASE
              AND s.type = CASE WHEN ${extension} IS NULL THEN 'security-${fromType}' ELSE 'security-${fromType}-extension' END
          ) AND NOT EXISTS (
            SELECT 1 FROM security_grants g
            WHERE g.from_name = o.${from} AND g.from_type = '${fromType}' AND g.to_type = '${toType}'
              AND g.model = o.model COLLATE NOCASE AND g.extension_name IS ${extension}
          )
          ORDER BY o.id;
        DROP TABLE ${table};
      `);
    }
    // The table can be new; without statistics the planner can pick a worse index.
    db.exec('ANALYZE security_grants');
  });
}
