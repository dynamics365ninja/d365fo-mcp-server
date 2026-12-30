import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Database from '../../src/database/sqlite';
import { XppSymbolIndex, type XppSymbolIndexOptions } from '../../src/metadata/symbolIndex';

const opened: Array<{ close(): void }> = [];
let dir: string | undefined;
function open(options?: XppSymbolIndexOptions) {
  const index = new XppSymbolIndex(dir ? join(dir, 'symbols.db') : ':memory:', ':memory:', options);
  opened.push(index);
  return index;
}
afterEach(() => {
  for (const db of opened.splice(0)) db.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
  vi.unstubAllEnvs();
});

const symbol = (name: string, model = 'ContosoExt') => ({
  name,
  model,
  type: 'class' as const,
  filePath: `AxClass/${name}.xml`,
});

describe('name fragments', () => {
  it('checks the full literal and type before applying the limit', () => {
    const index = open();
    index.addSymbol(symbol('ContosoAbcOtherDef'));
    index.addSymbol({ ...symbol('ContosoAbcDefA'), type: 'table' });
    index.addSymbol(symbol('ContosoAbcDefB'));
    const prepare = vi.spyOn(index.db, 'prepare');
    expect(index.searchSymbols('abcDEF', 1, ['class']).map(s => s.name)).toEqual(['ContosoAbcDefB']);
    // Inspect the real verification query. A type filter must not scan every class.
    const sql = prepare.mock.calls.find(([q]) => q.includes('json_each'))?.[0];
    expect(sql).toBeTruthy();
    const plan = index.db.prepare<{ detail: string }>(`EXPLAIN QUERY PLAN ${sql}`).all();
    expect(plan.map(r => r.detail).join(' ')).toContain('SEARCH s USING INTEGER PRIMARY KEY');
  });

  it.each(['abc_def', 'abc%def', 'abc\\def', 'abc"def', 'ab中😀ef', 'Přístup'])(
    'agrees with the scan for a literal fragment %s',
    term => {
      const index = open({ deferFilePathIndexes: true });
      const name = `Contoso${term}Helper`;
      index.addSymbol(symbol(name));
      index.addSymbol(symbol('ContosoabcXdefHelper'));
      const before = index.searchSymbols(term);
      expect(before.map(s => s.name)).toEqual([name]);
      index.ensureDeferredIndexes();
      const prepare = vi.spyOn(index.db, 'prepare');
      expect(index.searchSymbols(term)).toEqual(before);
      expect(prepare.mock.calls.some(([sql]) => sql.includes('symbols_name_fts MATCH'))).toBe(true);
    },
  );

  it('falls back to a covering scan instead of truncating a common fragment', () => {
    const index = open();
    index.db.exec(`
      WITH RECURSIVE nums(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM nums WHERE n < 1050)
      INSERT INTO symbols(name, type, model, file_path)
      SELECT 'ContosoRentHelper' || n, 'class', 'ContosoExt', 'AxClass/Contoso.xml' FROM nums
    `);
    // The first alphabetical hit is beyond the candidate budget in rowid order.
    index.addSymbol(symbol('ContosoRentAccount'));
    expect(index.searchSymbols('Rent', 1)[0].name).toBe('ContosoRentAccount');
  });

  it('keeps the same tied members at the limit before and after backfill', () => {
    const index = open({ deferFilePathIndexes: true });
    for (const type of ['method', 'field', 'class'] as const) {
      index.addSymbol({ ...symbol('ContosoRent'), type });
    }
    const read = () => index.searchSymbols('Rent', 2, ['method', 'field', 'class']).map(s => s.type);
    const before = read();
    expect(before).toHaveLength(2);
    index.ensureDeferredIndexes();
    expect(read()).toEqual(before);
  });

  it('does not leave orphaned postings when a symbol is replaced or rebuilt', () => {
    const index = open({ deferFilePathIndexes: true });
    index.addSymbol(symbol('ContosoRental'));
    index.ensureDeferredIndexes();
    index.addSymbol({ ...symbol('ContosoRental'), description: 'Updated' });
    expect(index.searchSymbols('Rent').map(s => s.description)).toEqual(['Updated']);
    index.db.exec("INSERT INTO symbols_name_fts(symbols_name_fts, rank) VALUES('integrity-check', 1)");
    index.clear();
    index.addSymbol(symbol('ContosoRentAccount'));
    index.ensureDeferredIndexes();
    expect(index.searchSymbols('Rent').map(s => s.name)).toEqual(['ContosoRentAccount']);
    index.db.exec("INSERT INTO symbols_name_fts(symbols_name_fts, rank) VALUES('integrity-check', 1)");
  });

  it('backfills a pre-existing database, and maintains names on insert, rename and delete', () => {
    dir = mkdtempSync(join(tmpdir(), 'd365fo-name-index-'));
    const old = open({ deferFilePathIndexes: true });
    old.addSymbol(symbol('ContosoRental'));
    old.close();
    const index = open();
    const hits = (term: string) => index.searchSymbols(term).map(s => s.name);
    expect(hits('Rent')).toEqual(['ContosoRental']);
    index.addSymbol(symbol('ContosoRentAccount'));
    expect(hits('Rent')).toEqual(['ContosoRentAccount', 'ContosoRental']);
    index.db.exec("UPDATE symbols SET name='ContosoEquipment' WHERE name='ContosoRental'");
    expect(hits('Rent')).toEqual(['ContosoRentAccount']);
    expect(hits('Equip')).toEqual(['ContosoEquipment']);
    index.removeSymbolsByFile('AxClass/ContosoRentAccount.xml');
    expect(hits('Rent')).toEqual([]);
    index.db.exec("INSERT INTO symbols_name_fts(symbols_name_fts, rank) VALUES('integrity-check', 1)");
  });
});

describe('search result freshness', () => {
  it('reuses label file locations only while the labels database is unchanged', () => {
    const index = open();
    const read = () => index.getLabelFilePaths('ContosoExt', 'ContosoExt');
    expect(read()).toEqual([]);
    const label = { labelId: 'Equipment', labelFileId: 'ContosoExt', model: 'ContosoExt', text: 'Equipment' };
    const filePath = 'ContosoExt.en-US.label.txt';
    index.addLabel({ ...label, filePath, language: 'en-US' });
    const paths = read();
    expect(paths[0].filePath).toEqual(filePath);
    paths[0].filePath = 'ContosoOther';
    expect(read()[0].filePath).toEqual(filePath);
    index.addLabel({ ...label, filePath: 'ContosoExt.fr.label.txt', language: 'fr' });
    expect(read().map(p => p.language)).toEqual(['en-US', 'fr']);
    expect(index.getLabelFilePaths('ContosoExt', 'ContosoCore')).toEqual([]);
    index.removeLabelsByFile(filePath);
    expect(read().map(p => p.language)).toEqual(['fr']);
  });

  it('isolates mutations, options and limits, and discards misses after writes', () => {
    const index = open();
    expect(index.searchSymbols('Rent')).toEqual([]);
    index.addSymbol(symbol('ContosoRental'));
    index.addSymbol(symbol('ContosoRentAccount'));
    const rows = index.searchSymbols('Rent');
    rows[0].name = 'ContosoChanged';
    rows.pop();
    expect(index.searchSymbols('Rent').map(s => s.name)).toEqual(['ContosoRentAccount', 'ContosoRental']);
    expect(index.searchSymbols('Rent', 1)).toHaveLength(1);
    expect(index.searchSymbols('Rent', 20, ['table'])).toEqual([]);
    expect(index.searchSymbols('Rent', 20, undefined, { substringFallback: false })).toEqual([]);
    expect(index.searchSymbols('Contoso')).toHaveLength(2);
    index.clearModels(['ContosoExt']);
    expect(index.searchSymbols('Contoso')).toEqual([]);
  });

  it('observes committed writes from other connections and configuration changes', () => {
    vi.stubEnv('READ_POOL_SIZE', '1');
    vi.stubEnv('CUSTOM_MODELS', 'ContosoExt');
    vi.stubEnv('EXTENSION_PREFIX', '');
    vi.stubEnv('D365FO_MODEL_NAME', '');
    dir = mkdtempSync(join(tmpdir(), 'd365fo-snapshot-'));
    const index = open();
    index.addSymbol(symbol('ContosoRentAccount'));
    const read = () => index.searchCustomModelSymbols('Contoso').map(s => s.name);
    expect(read()).toEqual(['ContosoRentAccount']);
    expect(index.searchSymbols('Contoso')).toHaveLength(1);
    const other = new Database(join(dir, 'symbols.db'));
    opened.push(other);
    other.exec(
      "INSERT INTO symbols(name, type, model, file_path) VALUES ('ContosoRental','class','ContosoCore','AxClass/ContosoRental.xml')",
    );
    expect(index.searchSymbols('Contoso')).toHaveLength(2);
    expect(read()).toEqual(['ContosoRentAccount']);
    vi.stubEnv('CUSTOM_MODELS', 'ContosoCore');
    expect(read()).toEqual(['ContosoRental']);
    expect(index.getModelNames()).toEqual(['ContosoCore', 'ContosoExt']);
    expect(index.getModelFilePaths('contosocore')).toEqual(['AxClass/ContosoRental.xml']);
  });

  it('does not cache data read inside a transaction that rolls back', () => {
    const index = open();
    expect(() =>
      index.db.transaction(() => {
        index.addSymbol(symbol('ContosoRental'));
        expect(index.searchSymbols('Rent')).toHaveLength(1);
        expect(index.getModelNames()).toEqual(['ContosoExt']);
        throw new Error('rollback');
      })(),
    ).toThrow('rollback');
    expect(index.searchSymbols('Rent')).toEqual([]);
    expect(index.getModelNames()).toEqual([]);
  });
});
