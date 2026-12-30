/**
 * The name fragment index has triggers on every write to symbols, so a damaged one
 * makes all of them fail. repair-fts must cover it.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { XppSymbolIndex } from '../../src/metadata/symbolIndex';

let dir: string | undefined;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

describe('db-maintenance and a damaged name fragment index', () => {
  it('repair-fts makes the database writable again', () => {
    dir = mkdtempSync(join(tmpdir(), 'd365fo-db-maintenance-'));
    const dbPath = join(dir, 'symbols.db');
    const open = () => new XppSymbolIndex(dbPath, join(dir!, 'labels.db'));

    let index = open();
    for (let i = 0; i < 300; i++) {
      index.addSymbol({
        name: `ContosoRent${i}`,
        type: 'class',
        model: 'ContosoExt',
        filePath: `AxClass/ContosoRent${i}.xml`,
      });
    }
    index.close();
    // Node 24 opens databases in defensive mode, which protects the FTS5 storage tables.
    const raw = new DatabaseSync(dbPath, { defensive: false });
    // Row 10 is the list of segments, which every write reads first.
    raw.exec("UPDATE symbols_name_fts_data SET block = x'ff' WHERE id = 10");
    raw.close();

    index = open();
    expect(() => index.removeSymbolsByFile('AxClass/ContosoRent1.xml')).toThrow();
    index.close();

    const run = spawnSync(
      process.execPath,
      ['--import', 'tsx/esm', 'scripts/db-maintenance.mjs', 'repair-fts', '--db-path', dbPath],
      { encoding: 'utf8' },
    );
    expect(run.status, run.stderr).toBe(0);

    index = open();
    index.removeSymbolsByFile('AxClass/ContosoRent1.xml');
    expect(index.searchSymbols('ntosoRent29', 20).map(s => s.name)).toContain('ContosoRent299');
    index.db.exec("INSERT INTO symbols_name_fts(symbols_name_fts, rank) VALUES('integrity-check', 1)");
    index.close();
  }, 60_000);
});
