/**
 * generate_object(scaffold, form) with formPattern=DetailsTransaction and no linesTable.
 *
 * Found by the document-slice eval task (2026-12-01): the template made up the lines table
 * from the header's name — ContosoEvalRentHeader became ContosoEvalRentHeaderLine — wrote the
 * form on it with an empty lines grid, said "DataSources: 1" about a form holding two, and
 * the build then failed on the table that never existed. `linesTable` was a real parameter
 * but the op-spec did not list it, so a caller following the documented parameters could not
 * avoid any of it.
 *
 * VM-free: the scaffold runs in its "return the XML as text" mode and the index is a double.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { handleGenerateSmartForm } from '../../src/tools/smart/generateSmartForm';
import { FormPatternTemplates } from '../../src/utils/formPatternTemplates';
import { countFormDataSources } from '../../src/validation/formControlElementOrder';
import {
  conventionalLinesNames,
  findTablesRelatedTo,
  pickLinesTable,
} from '../../src/utils/formLinesTable';
import { renderGenerateObjectSpec } from '../../src/tools/specs/generateObjectOpSpecs';

interface Row { name: string; type: string }

/**
 * A symbol index that knows some tables, their fields and which tables relate to which. It
 * answers the three queries the scaffold makes: the exact-name lookup, the field list of a
 * table, and `table_relations`.
 */
function indexWith(opts: {
  tables: string[];
  fields?: Record<string, string[]>;
  relations?: Array<{ source: string; target: string }>;
}) {
  const rows: Row[] = opts.tables.map(name => ({ name, type: 'table' }));
  const db = {
    prepare: (sql: string) => ({
      get: () => undefined,
      all: (...params: unknown[]) => {
        if (sql.includes('table_relations')) {
          return (opts.relations ?? [])
            .filter(r => r.target === params[0])
            .map(r => ({ source_table: r.source }));
        }
        if (sql.includes("type = 'field'")) {
          return (opts.fields?.[String(params[0])] ?? []).map(name => ({ name }));
        }
        const isFts = sql.includes('symbols_fts');
        const name = String(params[isFts ? 1 : 0]);
        const types = params.slice(isFts ? 2 : 1, -1).map(String);
        return rows
          .filter(r => (isFts ? r.name.toLowerCase() === name.toLowerCase() : r.name === name))
          .filter(r => types.length === 0 || types.includes(r.type))
          .map(r => ({ model: 'MyModel', extends_class: null, file_path: null, ...r }));
      },
    }),
  };
  return {
    searchSymbols: vi.fn(() => []),
    getSymbolByName: vi.fn(() => undefined),
    getTableFields: vi.fn(() => []),
    getCustomModels: vi.fn(() => ['MyModel']),
    db,
    getReadDb: vi.fn(function (this: any) { return this.db; }),
  } as any;
}

const text = (r: any): string => (r?.content?.[0]?.text as string) ?? '';

describe('DetailsTransaction scaffold without linesTable', () => {
  beforeEach(() => {
    Object.defineProperty(process, 'platform', { value: 'linux', configurable: true });
    vi.stubEnv('EXTENSION_PREFIX', '');
  });
  afterEach(() => {
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
    vi.unstubAllEnvs();
  });

  const call = (index: any, params: Record<string, unknown> = {}) =>
    handleGenerateSmartForm(
      { name: 'ConDemoRentForm', modelName: 'MyModel', formPattern: 'DetailsTransaction', dataSource: 'ConDemoRentHeader', ...params } as any,
      index,
    );

  it('refuses to invent <Header>Line when nothing relates to the header, and writes no form', async () => {
    const result = await call(indexWith({ tables: ['ConDemoRentHeader'] }));
    expect(result.isError).toBe(true);
    const out = text(result);
    expect(out).toContain('needs a lines table');
    expect(out).toContain('Nothing was written');
    expect(out).toContain('linesTable');
    expect(out).not.toContain('<AxForm');
    expect(out).not.toContain('ConDemoRentHeaderLine');
  });

  it('refuses a "<Header>Line" that exists but has no relation to the header', async () => {
    // Existing is not enough: without the relation the Delayed join filters nothing.
    const result = await call(indexWith({ tables: ['ConDemoRentHeader', 'ConDemoRentHeaderLine'] }));
    expect(result.isError).toBe(true);
    expect(text(result)).not.toContain('<AxForm');
  });

  it('takes the only table that has a relation to the header, joins it, fills its grid and says so', async () => {
    const result = await call(indexWith({
      tables: ['ConDemoRentHeader', 'ConDemoRentLine'],
      fields: { ConDemoRentHeader: ['RentId'], ConDemoRentLine: ['ItemName', 'LineNum'] },
      relations: [{ source: 'ConDemoRentLine', target: 'ConDemoRentHeader' }],
    }));
    expect(result.isError).toBeFalsy();
    const out = text(result);
    expect(out).toContain('<Table>ConDemoRentLine</Table>');
    expect(out).toContain('<JoinSource>ConDemoRentHeader</JoinSource>');
    expect(out).not.toContain('ConDemoRentHeaderLine');
    // The grid is no longer empty: both line fields became controls on the lines data source.
    expect(out).toContain('<DataField>ItemName</DataField>');
    expect(out).toContain('<DataField>LineNum</DataField>');
    expect(out).toContain('"ConDemoRentLine" is the only table with a relation to "ConDemoRentHeader"');
  });

  it('counts the data sources the document holds — two, not the one it started with', async () => {
    const result = await call(indexWith({
      tables: ['ConDemoRentHeader', 'ConDemoRentLine'],
      relations: [{ source: 'ConDemoRentLine', target: 'ConDemoRentHeader' }],
    }));
    expect(text(result)).toContain('DataSources: 2,');
  });

  it('with several related tables, picks the one that follows the naming of the header', async () => {
    const result = await call(indexWith({
      tables: ['ConDemoRentHeader', 'ConDemoRentLine', 'ConDemoRentNote'],
      relations: [
        { source: 'ConDemoRentNote', target: 'ConDemoRentHeader' },
        { source: 'ConDemoRentLine', target: 'ConDemoRentHeader' },
      ],
    }));
    expect(result.isError).toBeFalsy();
    expect(text(result)).toContain('<Table>ConDemoRentLine</Table>');
    expect(text(result)).toContain('follows the lines-table naming');
  });

  it('with several related tables and no naming to go by, lists them and asks', async () => {
    const result = await call(indexWith({
      tables: ['ConDemoRentHeader', 'ConDemoRentNote', 'ConDemoRentTag'],
      relations: [
        { source: 'ConDemoRentTag', target: 'ConDemoRentHeader' },
        { source: 'ConDemoRentNote', target: 'ConDemoRentHeader' },
      ],
    }));
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('ConDemoRentNote, ConDemoRentTag');
    expect(text(result)).not.toContain('<AxForm');
  });

  it('forgets a relation row of a table that is no longer in the index (table_relations is not cleaned on delete)', async () => {
    const result = await call(indexWith({
      tables: ['ConDemoRentHeader'],
      relations: [{ source: 'ConDemoRentGone', target: 'ConDemoRentHeader' }],
    }));
    expect(result.isError).toBe(true);
  });

  it('an explicit linesTable is used as given, without a relation lookup', async () => {
    const result = await call(
      indexWith({ tables: ['ConDemoRentHeader', 'ConDemoRentRows'], fields: { ConDemoRentRows: ['Qty'] } }),
      { linesTable: 'ConDemoRentRows' },
    );
    expect(result.isError).toBeFalsy();
    const out = text(result);
    expect(out).toContain('<Table>ConDemoRentRows</Table>');
    expect(out).toContain('<DataField>Qty</DataField>');
    expect(out).toContain('DataSources: 2,');
  });

  it('leaves the other patterns alone: a SimpleList over the same header needs no lines table', async () => {
    const result = await call(indexWith({ tables: ['ConDemoRentHeader'] }), { formPattern: 'SimpleList' });
    expect(result.isError).toBeFalsy();
    expect(text(result)).toContain('DataSources: 1,');
  });
});

describe('what picks the lines table', () => {
  it('names the conventions for a Header or a Table suffix', () => {
    expect(conventionalLinesNames('ContosoRentHeader')).toContain('ContosoRentLine');
    expect(conventionalLinesNames('SalesTable')).toContain('SalesLine');
  });

  it('pickLinesTable: none, one, several by name, several without', () => {
    expect(pickLinesTable('SalesTable', [])).toEqual({ why: 'none' });
    expect(pickLinesTable('SalesTable', ['SalesTable'])).toEqual({ why: 'none' }); // the header relating to itself
    expect(pickLinesTable('SalesTable', ['Anything', 'anything'])).toEqual({ table: 'Anything', why: 'only-related' });
    expect(pickLinesTable('SalesTable', ['SalesLine', 'CustTable'])).toEqual({ table: 'SalesLine', why: 'naming' });
    expect(pickLinesTable('SalesTable', ['B', 'A'])).toEqual({ why: 'ambiguous', candidates: ['A', 'B'] });
  });

  describe('findTablesRelatedTo reads the tables of the model on disk', () => {
    // A table created moments ago is indexed in place WITHOUT its relations, and the lines table
    // of a form's own model is exactly that.
    let dir: string;
    beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-table-')); });
    afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

    const table = (name: string, related?: string) =>
      `<?xml version="1.0" encoding="utf-8"?>\n<AxTable>\n\t<Name>${name}</Name>\n` +
      (related ? `\t<Relations>\n\t\t<AxTableRelation>\n\t\t\t<Name>${related}</Name>\n\t\t\t<RelatedTable>${related}</RelatedTable>\n\t\t</AxTableRelation>\n\t</Relations>\n` : '') +
      `</AxTable>\n`;

    it('finds the table whose relation points at the header, whatever the index says', () => {
      fs.writeFileSync(path.join(dir, 'ConDemoRentHeader.xml'), table('ConDemoRentHeader'));
      fs.writeFileSync(path.join(dir, 'ConDemoRentLine.xml'), table('ConDemoRentLine', 'ConDemoRentHeader'));
      fs.writeFileSync(path.join(dir, 'ConDemoOther.xml'), table('ConDemoOther', 'CustTable'));
      const db = indexWith({ tables: [] }).db;
      expect(findTablesRelatedTo(db, 'ConDemoRentHeader', dir)).toEqual(['ConDemoRentLine']);
    });

    it('tolerates a missing folder', () => {
      const db = indexWith({ tables: [] }).db;
      expect(findTablesRelatedTo(db, 'ConDemoRentHeader', path.join(dir, 'nope'))).toEqual([]);
    });
  });
});

describe('the pieces of the scaffold reply', () => {
  it('countFormDataSources counts what the XML declares, not references to data sources', () => {
    const xml = FormPatternTemplates.buildDetailsTransaction({
      formName: 'ConDemoRentForm', dsName: 'H', dsTable: 'H', linesDsName: 'L', linesDsTable: 'L',
    });
    expect(countFormDataSources(xml)).toBe(2);
    expect(countFormDataSources(FormPatternTemplates.buildSimpleList({ formName: 'F', dsName: 'T', dsTable: 'T' }))).toBe(1);
  });

  it('the header title binds to the table\'s TitleField1, not the alphabetically first field', () => {
    const xml = FormPatternTemplates.buildDetailsTransaction({
      formName: 'ConDemoRentForm', dsName: 'H', dsTable: 'H', linesDsName: 'L', linesDsTable: 'L',
      gridFields: ['CustAccount', 'RentId'], titleField: 'RentId',
    });
    const title = xml.slice(xml.indexOf('<Name>HeaderTitle</Name>'));
    expect(title.slice(0, title.indexOf('</AxFormControl>'))).toContain('<DataField>RentId</DataField>');
  });

  it('linesTable and linesDataSource are in the scaffold:form op-spec, with their meaning', () => {
    const spec = renderGenerateObjectSpec('scaffold:form');
    expect(spec).toMatch(/optional linesTable \(string\): .*LINES table/);
    expect(spec).toMatch(/optional linesDataSource \(string\)/);
  });
});
