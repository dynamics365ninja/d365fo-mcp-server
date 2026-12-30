/**
 * Several servers can open the same database before any of them has built the name
 * fragment index. Each one queues a build, and the backfill is not idempotent: every
 * repeat reads all symbols again under the write lock, while everyday writes give up
 * after 5 s with "database is locked". Only the first build may do the work.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { buildSync } from 'esbuild';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Worker } from 'node:worker_threads';
import Database from '../../src/database/sqlite';
import { runDeferredIndexBuild } from '../../src/metadata/deferredIndexBuild';
import { XppSymbolIndex } from '../../src/metadata/symbolIndex';
import { BUILD_NAME_INDEX, NAME_INDEX_READY } from '../../src/metadata/symbolNameIndex';

const opened: Array<{ close(): void }> = [];
const dirs: string[] = [];
afterEach(() => {
  for (const db of opened.splice(0)) db.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A database file with symbols in it and no name index yet, as left by an older version. */
function databaseWithoutNameIndex() {
  const dir = mkdtempSync(join(tmpdir(), 'd365fo-deferred-build-'));
  dirs.push(dir);
  const dbPath = join(dir, 'symbols.db');
  const index = new XppSymbolIndex(dbPath, join(dir, 'labels.db'), { deferFilePathIndexes: true });
  index.addSymbol({ name: 'ContosoRental', type: 'class', model: 'ContosoExt', filePath: 'AxClass/ContosoRental.xml' });
  index.close();
  return { dir, dbPath };
}

function connect(dbPath: string) {
  const db = new Database(dbPath);
  opened.push(db);
  return db;
}

const writes = (db: Database) => (db.prepare('SELECT total_changes() AS n').get() as { n: number }).n;
const integrityCheck = (db: Database) =>
  db.exec("INSERT INTO symbols_name_fts(symbols_name_fts, rank) VALUES('integrity-check', 1)");

describe('a name index build queued by more than one server', () => {
  it('is skipped by the server that gets the write lock second', () => {
    const { dbPath } = databaseWithoutNameIndex();
    const [first, second] = [connect(dbPath), connect(dbPath)];
    // Both looked before either had built it.
    for (const db of [first, second]) expect(db.prepare(NAME_INDEX_READY).get()).toBeUndefined();

    expect(runDeferredIndexBuild(first, BUILD_NAME_INDEX, NAME_INDEX_READY)).toBe(true);
    expect(runDeferredIndexBuild(second, BUILD_NAME_INDEX, NAME_INDEX_READY)).toBe(false);
    expect(writes(second)).toBe(0);
    integrityCheck(second);
  });

  it('still repairs a table that lost its triggers', () => {
    const { dbPath } = databaseWithoutNameIndex();
    const db = connect(dbPath);
    runDeferredIndexBuild(db, BUILD_NAME_INDEX, NAME_INDEX_READY);
    db.exec('DROP TRIGGER symbols_name_ai');
    db.exec("INSERT INTO symbols(name, type, model, file_path) VALUES ('ContosoLate', 'class', 'ContosoExt', 'x')");

    expect(runDeferredIndexBuild(db, BUILD_NAME_INDEX, NAME_INDEX_READY)).toBe(true);
    integrityCheck(db);
  });

  it('runs once across concurrent worker threads', async () => {
    const { dir, dbPath } = databaseWithoutNameIndex();
    // The published worker is a bundle, and a .ts worker cannot be started directly.
    buildSync({
      entryPoints: [resolve('src/metadata/buildIndexWorker.ts')],
      bundle: true,
      platform: 'node',
      format: 'esm',
      packages: 'external',
      outdir: dir,
      logLevel: 'error',
    });
    writeFileSync(join(dir, 'package.json'), '{"type":"module"}');

    const replies = await Promise.all(
      Array.from(
        { length: 4 },
        () =>
          new Promise<any>((done, fail) => {
            const worker = new Worker(join(dir, 'buildIndexWorker.js'), {
              workerData: { dbPath, sql: BUILD_NAME_INDEX, readySql: NAME_INDEX_READY, indexName: 'symbols_name_fts' },
            });
            let reply: unknown;
            worker.once('message', message => {
              reply = message;
            });
            worker.once('error', fail);
            worker.once('exit', () => done(reply));
          }),
      ),
    );

    expect(replies.map(r => r.ok)).toEqual([true, true, true, true]);
    expect(replies.filter(r => r.built)).toHaveLength(1);
    integrityCheck(connect(dbPath));
  });

  it('tells the worker how to recognise a finished build', () => {
    const { dir, dbPath } = databaseWithoutNameIndex();
    const index = new XppSymbolIndex(dbPath, join(dir, 'labels.db'), {
      deferFilePathIndexes: true,
      largeDbThresholdBytes: 0,
    });
    opened.push(index);
    const items: Array<{ name: string; readySql?: string }> = [];
    (index as any).buildIndexInWorker = (item: any) => {
      items.push(item);
    };
    index.ensureDeferredIndexes();
    expect(items.find(i => i.name === 'symbols_name_fts')?.readySql).toBe(NAME_INDEX_READY);
  });
});
