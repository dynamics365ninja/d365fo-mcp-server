/**
 * Where-used without a cross-reference database: search the whole method, opt in.
 *
 * find_references fell back to symbols_fts, which indexes source_snippet: the first ten
 * lines of each method. A call further down was invisible. Measured on an installation
 * with several custom repositories: 0 of 4 callers of one class and 1 of 19 uses of one
 * field. The complete body was already stored (symbols.source) but not searchable.
 *
 * index.methodSourceFts (METHOD_SOURCE_FTS=true) adds symbols_source_fts over that
 * column, in its own table so name searches over symbols_fts keep their size.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { XppSymbolIndex } from '../../src/metadata/symbolIndex.js';
import { findReferencesTool, methodSourceFtsReady } from '../../src/tools/analysis/findReferences.js';

const open: any[] = [];
afterEach(() => { for (const i of open.splice(0)) i.close?.(); });

// A caller whose use of ContosoRateCalc sits on line 14, past the ten-line preview.
const LONG = ['public void runPosting()', '{'].concat(
  Array.from({ length: 11 }, (_, i) => `    info("step ${i}");`),
  ['    ContosoRateCalc::construct().calc();', '}'],
).join('\n');

function build(methodSourceFts: boolean) {
  const ix: any = new XppSymbolIndex(':memory:', ':memory:', { methodSourceFts });
  open.push(ix);
  ix.addSymbol({ name: 'ContosoPostingJob', type: 'class', model: 'ContosoExt', filePath: 'K:\\ContosoPostingJob.xml' });
  ix.addSymbol({
    name: 'runPosting', type: 'method', parentName: 'ContosoPostingJob', model: 'ContosoExt',
    filePath: 'K:\\ContosoPostingJob.xml', source: LONG, sourceSnippet: LONG.split('\n').slice(0, 10).join('\n'),
  });
  ix.rebuildFTS();
  return ix;
}

const ctx = (ix: any) => ({ symbolIndex: ix }) as any;
const req = (args: Record<string, unknown>) => ({ params: { name: 'find_references', arguments: args } }) as any;

describe('index.methodSourceFts', () => {
  it('off (default): the call past line 10 is not found, and the answer says how to change that', async () => {
    const ix = build(false);
    expect(methodSourceFtsReady(ix.getReadDb())).toBe(false);
    const text = (await findReferencesTool(req({ targetName: 'ContosoRateCalc', targetType: 'class' }), ctx(ix))).content[0].text;
    expect(text).not.toContain('ContosoPostingJob');
    expect(text).toContain('METHOD_SOURCE_FTS=true');
  });

  it('on: the whole method is searched after a build', async () => {
    const ix = build(true);
    expect(methodSourceFtsReady(ix.getReadDb())).toBe(true);
    const text = (await findReferencesTool(req({ targetName: 'ContosoRateCalc', targetType: 'class' }), ctx(ix))).content[0].text;
    expect(text).toContain('ContosoPostingJob');
    expect(text).toContain('Searched the complete method source');
  });

  it('counts a preview and body hit once and only spends the limit on methods', async () => {
    const ix = build(true);
    const source = 'info(custTable.AccountNum);';
    const base = { model: 'ContosoExt', filePath: 'K:\\ContosoPostingJob.xml', source, sourceSnippet: source };
    ix.addSymbol({ ...base, type: 'class', name: 'ContosoOtherClass' });
    ix.addSymbol({ ...base, type: 'method', parentName: 'ContosoPostingJob', name: 'post' });
    ix.addSymbol({ ...base, type: 'form-method', parentName: 'ContosoPostingForm', name: 'init', sourceSnippet: 'void init()' });
    const result = await findReferencesTool(req({ targetName: 'AccountNum', targetType: 'field', limit: 2 }), ctx(ix));
    expect(result.content[0].text).toContain('**Caller:** ContosoPostingJob.post');
    expect(result.content[0].text).toContain('**Caller:** ContosoPostingForm.init');
  });

  it.each([false, true])('streams FTS hits into rowid lookups with methodSourceFts=%s', async fullSource => {
    const ix = build(fullSource);
    // On a table of a few rows a scan is as cheap as a rowid lookup, and SQLite 3.50 (Node 24.13)
    // picks it after ANALYZE. Enough rows make the plan the one a real index gets.
    ix.db.transaction(() => {
      for (let i = 0; i < 300; i++) {
        ix.addSymbol({ name: `filler${i}`, type: 'method', parentName: 'ContosoFiller', model: 'ContosoExt',
          filePath: 'K:\\ContosoFiller.xml', source: 'x++;', sourceSnippet: 'x++;' });
      }
    })();
    const db = ix.getReadDb();
    let query = '';
    const reader = {
      prepare(sql: string) {
        if (sql.includes('symbols_fts MATCH')) query = sql;
        return db.prepare(sql);
      },
    };
    await findReferencesTool(req({ targetName: 'AccountNum', targetType: 'field' }), ctx({ getReadDb: () => reader }));
    expect(query).toBeTruthy();
    for (const analyze of [false, true]) {
      if (analyze) db.exec('ANALYZE');
      const plan = db.prepare(`EXPLAIN QUERY PLAN ${query}`).all().map((r: any) => r.detail).join('\n');
      expect(plan).toContain('SEARCH s USING INTEGER PRIMARY KEY');
      expect(plan).not.toMatch(/LIST SUBQUERY|USE TEMP B-TREE|MATERIALIZE/);
      // Older SQLite removes the duplicates in a B-tree of rowids instead of merging both cursors.
      if (fullSource) expect(plan).toMatch(/MERGE \(UNION\)|UNION USING TEMP B-TREE/);
    }
  });

  it('keeps the table in step after the build, through its triggers', async () => {
    const ix = build(true);
    const body = ['void later()', '{'].concat(Array(12).fill('    x++;'), ['    ContosoLateRef::run();', '}']).join('\n');
    ix.addSymbol({ name: 'later', type: 'method', parentName: 'ContosoPostingJob', model: 'ContosoExt',
      filePath: 'K:\\ContosoPostingJob.xml', source: body, sourceSnippet: body.split('\n').slice(0, 10).join('\n') });
    const hit = () => ix.getReadDb().prepare("SELECT rowid FROM symbols_source_fts WHERE symbols_source_fts MATCH '\"ContosoLateRef\"'").all();
    expect(hit()).toHaveLength(1);
    ix.removeSymbolsByFile('K:\\ContosoPostingJob.xml');
    expect(hit()).toHaveLength(0);
  });

  it('a build with the setting off drops the table again', () => {
    const ix = build(true);
    ix.methodSourceFts = false;
    ix.rebuildFTS();
    expect(ix.getReadDb().prepare("SELECT name FROM sqlite_master WHERE name = 'symbols_source_fts'").get()).toBeUndefined();
    expect(methodSourceFtsReady(ix.getReadDb())).toBe(false);
  });

  it('turning the setting on does not break re-indexing before the next build', () => {
    const ix = build(false);
    ix.methodSourceFts = true;
    ix.createSourceFtsTable();
    ix.createFTSTriggers();
    expect(() => ix.removeSymbolsByFile('K:\\ContosoPostingJob.xml')).not.toThrow();
  });

  it('a created but unfilled table is not searched', () => {
    const ix: any = new XppSymbolIndex(':memory:', ':memory:', { methodSourceFts: true });
    open.push(ix);
    expect(methodSourceFtsReady(ix.getReadDb())).toBe(false);
  });
});
