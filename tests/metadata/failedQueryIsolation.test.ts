/**
 * node:sqlite leaves a statement that failed inside iterate() un-reset, and the next
 * call on it throws the earlier error again. Search statements are cached, so a query
 * with a stray quote used to break the search after it: that one silently fell back to
 * matching names only.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import Database from '../../src/database/sqlite';
import { XppSymbolIndex } from '../../src/metadata/symbolIndex';

afterEach(() => vi.unstubAllEnvs());

const BAD_QUERY = 'a"b';

function index() {
  vi.stubEnv('CUSTOM_MODELS', 'ContosoExt');
  const ix = new XppSymbolIndex(':memory:', ':memory:');
  // Found through its description only, so the name-only fallback cannot find it.
  ix.addSymbol({
    name: 'ContosoRental',
    type: 'class',
    model: 'ContosoExt',
    filePath: 'AxClass/ContosoRental.xml',
    description: 'Equipment hire',
  });
  return ix;
}

describe('a failed query does not affect the next one', () => {
  it('in searchSymbols', () => {
    const ix = index();
    ix.searchSymbols(BAD_QUERY);
    expect(ix.searchSymbols('hire').map(s => s.name)).toEqual(['ContosoRental']);
    ix.close();
  });

  it('in searchCustomModelSymbols', () => {
    const ix = index();
    ix.searchCustomModelSymbols(BAD_QUERY);
    expect(ix.searchCustomModelSymbols('hire').map(s => s.name)).toEqual(['ContosoRental']);
    ix.close();
  });

  it('in Statement.iterate, which still reports the error once', () => {
    const db = new Database(':memory:');
    db.exec("CREATE VIRTUAL TABLE t USING fts5(x); INSERT INTO t VALUES ('hire')");
    const stmt = db.prepare('SELECT x FROM t WHERE t MATCH ?');
    expect(() => [...stmt.iterate('"')]).toThrow(/unterminated string/);
    expect([...stmt.iterate('hire')]).toEqual([{ x: 'hire' }]);
    db.close();
  });
});
