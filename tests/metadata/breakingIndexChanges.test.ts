/**
 * A server must not use a symbol index that has a breaking change it does not know: it would
 * answer "nothing found" from tables that moved, and write to the old ones.
 */

import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isCorruptDatabaseError } from '../../src/database/corruption';
import { downloadDatabaseFromBlob } from '../../src/database/download';
import Database from '../../src/database/sqlite';
import {
  BREAKING_INDEX_CHANGES,
  recordIndexChanges,
  UnknownIndexChangeError,
  unknownIndexChanges,
} from '../../src/metadata/breakingIndexChanges';
import { XppSymbolIndex } from '../../src/metadata/symbolIndex';
import { INDEX_TABLES } from '../fixtures/indexTables';

const blob = vi.hoisted(() => ({ source: '', downloads: 0 }));
vi.mock('@azure/storage-blob', () => ({
  BlobServiceClient: {
    fromConnectionString: () => ({
      getContainerClient: () => ({
        getBlobClient: (name: string) => ({
          exists: async () => !name.includes('labels'),
          getProperties: async () => ({ contentLength: 1 }),
          downloadToFile: async (target: string) => {
            blob.downloads++;
            (await import('fs')).copyFileSync(blob.source, target);
          },
        }),
      }),
    }),
  },
}));

let dir: string;
let dbPath: string;
let labelsPath: string;
const open: { close(): void }[] = [];

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'd365fo-index-changes-'));
  dbPath = path.join(dir, 'xpp.db');
  labelsPath = path.join(dir, 'labels.db');
  blob.downloads = 0;
});

afterEach(() => {
  for (const c of open.splice(0)) {
    try {
      c.close();
    } catch {
      /* closed by the test */
    }
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

function openIndex(): XppSymbolIndex {
  const index = new XppSymbolIndex(dbPath, labelsPath, { backgroundIndexBuilds: false, lockWaitMs: 50 });
  open.push(index);
  return index;
}

function openRaw(file = dbPath): Database {
  const db = new Database(file);
  open.push(db);
  return db;
}

const namesIn = (db: Database): string[] =>
  (
    db.prepare(`SELECT key FROM _index_meta WHERE key LIKE 'index-change:%' ORDER BY key`).all() as { key: string }[]
  ).map(r => r.key.replace('index-change:', ''));

/** An index file that a server with one more change has opened. */
function createIndexWithUnknownChange(file = dbPath): void {
  const db = openRaw(file);
  db.exec(`
    CREATE TABLE _index_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    INSERT INTO _index_meta VALUES ('index-change:contoso-later-change', '2026-01-01');
  `);
  db.close();
}

function errorOf(action: () => unknown): Error {
  try {
    action();
  } catch (e) {
    return e as Error;
  }
  throw new Error('expected an error');
}

describe('names of breaking index changes', () => {
  it('stores the names in a new index and keeps them in a rebuild', () => {
    const index = openIndex();
    expect(namesIn(index.db)).toEqual([...BREAKING_INDEX_CHANGES].sort());
    index.clear();
    expect(namesIn(index.db)).toEqual([...BREAKING_INDEX_CHANGES].sort());
  });

  it('adds the missing names to an index from before, and opens it again', () => {
    openRaw().exec('CREATE TABLE unrelated (x)');
    openIndex().close();
    expect(namesIn(openIndex().db)).toEqual([...BREAKING_INDEX_CHANGES].sort());
  });

  it('refuses an index with an unknown change and leaves the files alone', () => {
    createIndexWithUnknownChange();
    const before = fs.readFileSync(dbPath);

    const error = errorOf(openIndex);

    expect(error).toBeInstanceOf(UnknownIndexChangeError);
    expect(error.message).toContain(dbPath);
    expect(error.message).toMatch(/contoso-later-change.*Update this server.*DB_PATH/s);
    // index.ts deletes the database when this says true.
    expect(isCorruptDatabaseError(error)).toBe(false);
    expect(fs.readFileSync(dbPath).equals(before)).toBe(true);
    expect(fs.existsSync(labelsPath)).toBe(false);
  });

  it('is not taken for a damaged file because of a word in its path or name', () => {
    // index.ts deletes a damaged database.
    expect(isCorruptDatabaseError(new UnknownIndexChangeError(['malformed-paths'], '/malformed/xpp.db'))).toBe(false);
    expect(isCorruptDatabaseError(new Error('The symbol index is locked (/malformed/xpp.db)'))).toBe(false);
    expect(isCorruptDatabaseError(new Error('database disk image is malformed'))).toBe(true);
    expect(isCorruptDatabaseError(new Error('malformed database schema (symbols)'))).toBe(true);
  });

  it('does not write a leftover WAL into the file it refuses', () => {
    const writer = openRaw(path.join(dir, 'writer.db'));
    writer.pragma('journal_mode = WAL');
    writer.exec(`
      CREATE TABLE _index_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      INSERT INTO _index_meta VALUES ('index-change:contoso-later-change', '2026-01-01');
    `);
    for (const suffix of ['', '-wal']) fs.copyFileSync(path.join(dir, `writer.db${suffix}`), `${dbPath}${suffix}`);
    const before = ['', '-wal'].map(suffix => fs.readFileSync(`${dbPath}${suffix}`));

    expect(errorOf(openIndex)).toBeInstanceOf(UnknownIndexChangeError);

    expect(['', '-wal'].map((suffix, i) => fs.readFileSync(`${dbPath}${suffix}`).equals(before[i]))).toEqual([
      true,
      true,
    ]);
  });

  it('refuses under the write lock when another server added a change after the first check', () => {
    createIndexWithUnknownChange();
    const db = openRaw();
    expect(errorOf(() => recordIndexChanges(db))).toBeInstanceOf(UnknownIndexChangeError);
    expect(namesIn(db)).toEqual(['contoso-later-change']);
    db.exec('BEGIN'); // no transaction left open
    db.exec('ROLLBACK');
  });

  it('refuses an index that another server changes while this one opens it', () => {
    const prototype = XppSymbolIndex.prototype as unknown as {
      initializeDatabase(): void;
      ensureDeferredIndexes(): void;
    };
    const indexBuild = vi.spyOn(prototype, 'ensureDeferredIndexes');
    const initialize = prototype.initializeDatabase;
    const spy = vi.spyOn(prototype, 'initializeDatabase').mockImplementation(function (this: XppSymbolIndex) {
      const other = openRaw();
      other.exec(`INSERT INTO _index_meta VALUES ('index-change:contoso-later-change', '2026-01-01')`);
      other.close();
      initialize.call(this);
    });
    try {
      expect(errorOf(openIndex)).toBeInstanceOf(UnknownIndexChangeError);
      expect(indexBuild).not.toHaveBeenCalled(); // it can start a worker that writes to the file
    } finally {
      indexBuild.mockRestore();
      spy.mockRestore();
    }
  });

  it('leaves a missing, empty, damaged or locked file to the normal open', () => {
    expect(unknownIndexChanges(dbPath)).toEqual([]);
    expect(fs.existsSync(dbPath)).toBe(false);

    fs.writeFileSync(dbPath, '');
    expect(unknownIndexChanges(dbPath)).toEqual([]);

    fs.writeFileSync(dbPath, Buffer.alloc(8192, 7));
    expect(unknownIndexChanges(dbPath)).toEqual([]);

    fs.rmSync(dbPath);
    const holder = openRaw();
    holder.exec('CREATE TABLE unrelated (x); BEGIN EXCLUSIVE');
    expect(errorOf(openIndex).message).toMatch(/symbol index is locked/);
  });
});

describe('a downloaded index with an unknown change', () => {
  const options = () => ({ connectionString: 'test', localPath: dbPath, maxRetries: 3 });

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    blob.source = path.join(dir, 'published.db');
    fs.writeFileSync(dbPath, 'LOCAL INDEX');
  });
  afterEach(() => vi.restoreAllMocks());

  it('does not replace the local index and is not downloaded again', async () => {
    createIndexWithUnknownChange(blob.source);
    await expect(downloadDatabaseFromBlob(options())).rejects.toThrow(
      /published index.*contoso-later-change.*Update this server/s,
    );
    expect(blob.downloads).toBe(1);
    expect(fs.readFileSync(dbPath, 'utf-8')).toBe('LOCAL INDEX');
    expect(fs.existsSync(`${dbPath}.tmp`)).toBe(false);
  });

  it('replaces the local index when all changes are known', async () => {
    const published = openRaw(blob.source);
    recordIndexChanges(published);
    published.close();
    await downloadDatabaseFromBlob(options());
    expect(namesIn(openRaw())).toEqual([...BREAKING_INDEX_CHANGES].sort());
  });
});

it('repair-dump keeps the names', () => {
  openIndex().close();
  const added = openRaw();
  added.exec(`INSERT INTO _index_meta VALUES ('index-change:contoso-later-change', '2026-01-01')`);
  added.close();
  const run = spawnSync(
    process.execPath,
    ['--import', 'tsx/esm', 'scripts/db-maintenance.mjs', 'repair-dump', '--db-path', dbPath],
    { encoding: 'utf-8' },
  );
  expect(run.status, run.stderr).toBe(0);
  expect(namesIn(openRaw())).toEqual([...BREAKING_INDEX_CHANGES, 'contoso-later-change'].sort());
}, 60_000);

describe('the tables of the index', () => {
  /** "table.column" for each column, and "table" for each table. */
  const flat = (tables: Record<string, string>) =>
    Object.entries(tables).flatMap(([table, columns]) => [table, ...columns.split(' ').map(c => `${table}.${c}`)]);

  const index = new XppSymbolIndex(':memory:', ':memory:', { methodSourceFts: true });
  const list = index.db.pragma('table_list') as { schema: string; name: string; type: string }[];
  const current: Record<string, string> = {};
  for (const { schema, name, type } of list) {
    if (schema !== 'main' || type === 'shadow' || name.startsWith('sqlite_')) continue;
    current[name] = (index.db.pragma(`table_info(${name})`) as { name: string }[]).map(c => c.name).join(' ');
  }
  index.close();

  it('lose nothing that other servers read without a name for the change', () => {
    const now = new Set(flat(current));
    expect(
      flat(INDEX_TABLES).filter(x => !now.has(x)),
      'Removed or renamed: servers without this change read it. Add a line to BREAKING_INDEX_CHANGES ' +
        '(src/metadata/breakingIndexChanges.ts), then update tests/fixtures/indexTables.ts.',
    ).toEqual([]);
  });

  it('are all listed, so that a later removal is noticed', () => {
    const listed = new Set(flat(INDEX_TABLES));
    expect(
      flat(current).filter(x => !listed.has(x)),
      'New: add it to tests/fixtures/indexTables.ts. It is not a breaking change.',
    ).toEqual([]);
  });

  it('keeps the names that released files can have', () => {
    expect(BREAKING_INDEX_CHANGES).toContain('security-grants-one-table');
    expect(new Set(BREAKING_INDEX_CHANGES).size).toBe(BREAKING_INDEX_CHANGES.length);
  });
});
