/**
 * add-query-field — edge cases: commented-out entries, aggregate entries, renamed entries,
 * derived data sources, union column order, and the index probe for system/inherited fields.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { directXmlAddQueryField, insertQueryDataSourceField } from '../../src/tools/write/directXmlWriters';
import { indexedTableHasField } from '../../src/tools/write/queryFieldOp';

const query = (fields: string, name = 'MyTable', extra = ''): string =>
  `<AxQuery>\n\t<Name>ContosoQuery</Name>\n\t<DataSources>\n\t\t<AxQuerySimpleRootDataSource>\n` +
  `\t\t\t<Name>${name}</Name>\n\t\t\t<Table>${name}</Table>\n${extra}\t\t\t<Fields>\n${fields}\t\t\t</Fields>\n` +
  `\t\t</AxQuerySimpleRootDataSource>\n\t</DataSources>\n</AxQuery>`;

const entry = (name: string, field = name, attrs = ''): string =>
  `\t\t\t\t<AxQuerySimpleDataSourceField${attrs}>\n\t\t\t\t\t<Name>${name}</Name>\n\t\t\t\t\t<Field>${field}</Field>\n\t\t\t\t</AxQuerySimpleDataSourceField>\n`;

describe('insertQueryDataSourceField edge cases', () => {
  it('ignores a commented-out entry: inserts after the live one, not inside the comment', () => {
    const xml = query(entry('Live') + `\t\t\t\t<!--\n${entry('Old')}\t\t\t\t-->\n`);
    const r = insertQueryDataSourceField(xml, { dataSource: 'MyTable', fieldName: 'NewField' });
    if (!r.ok) throw new Error(r.message);
    expect(r.changed).toBe(true);
    expect(r.content.indexOf('<Name>NewField</Name>')).toBeLessThan(r.content.indexOf('<!--'));
  });

  it('does not treat a commented-out entry as already selected', () => {
    const xml = query(entry('Live') + `\t\t\t\t<!--\n${entry('Old')}\t\t\t\t-->\n`);
    const r = insertQueryDataSourceField(xml, { dataSource: 'MyTable', fieldName: 'Old' });
    expect(r.ok && r.changed).toBe(true);
  });

  it('does not treat an aggregate of the column as the plain column being selected', () => {
    const xml = query(entry('MyField', 'MyField', ' xmlns="" i:type="AxQuerySimpleDataSourceFieldMax"'));
    const r = insertQueryDataSourceField(xml, { dataSource: 'MyTable', fieldName: 'MyField', fieldAlias: 'MyFieldPlain' });
    expect(r.ok && r.changed).toBe(true);
    const clash = insertQueryDataSourceField(xml, { dataSource: 'MyTable', fieldName: 'MyField' });
    expect(clash.ok).toBe(false); // same entry name, different select: asks for an alias
  });

  it('skips a column already selected under another name unless an alias is requested', () => {
    const xml = query(entry('Renamed', 'MyField'));
    const skip = insertQueryDataSourceField(xml, { dataSource: 'MyTable', fieldName: 'MyField' });
    expect(skip.ok && skip.changed).toBe(false);
    expect(skip.ok && skip.message).toContain("as 'Renamed'");
    const alias = insertQueryDataSourceField(xml, { dataSource: 'MyTable', fieldName: 'MyField', fieldAlias: 'Second' });
    expect(alias.ok && alias.changed).toBe(true);
  });

  it('finds a derived data source by name', () => {
    const xml =
      `<AxQuery>\n\t<Name>ContosoQuery</Name>\n\t<DataSources>\n\t\t<AxQuerySimpleRootDataSource>\n` +
      `\t\t\t<Name>MyTable</Name>\n\t\t\t<Table>MyTable</Table>\n\t\t\t<DerivedDataSources>\n` +
      `\t\t\t\t<AxQuerySimpleDerivedDataSource>\n\t\t\t\t\t<Name>MyDerived</Name>\n\t\t\t\t\t<Table>MyDerivedTable</Table>\n` +
      `\t\t\t\t\t<Fields />\n\t\t\t\t</AxQuerySimpleDerivedDataSource>\n\t\t\t</DerivedDataSources>\n` +
      `\t\t\t<Fields />\n\t\t</AxQuerySimpleRootDataSource>\n\t</DataSources>\n</AxQuery>`;
    const r = insertQueryDataSourceField(xml, { dataSource: 'MyDerived', fieldName: 'NewField' });
    expect(r.ok && r.changed).toBe(true);
  });
});

describe('union column order', () => {
  let dir: string;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qf-')); });
  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

  const unionOf = (a: string, b: string): string =>
    `<AxQuery>\n\t<Name>ContosoUnionQuery</Name>\n\t<QueryType>Union</QueryType>\n\t<DataSources>\n` +
    `\t\t<AxQuerySimpleRootDataSource>\n\t\t\t<Name>BranchA</Name>\n\t\t\t<Table>MyTableA</Table>\n\t\t\t<Fields>\n${a}\t\t\t</Fields>\n\t\t</AxQuerySimpleRootDataSource>\n` +
    `\t\t<AxQuerySimpleRootDataSource>\n\t\t\t<Name>BranchB</Name>\n\t\t\t<Table>MyTableB</Table>\n\t\t\t<Fields>\n${b}\t\t\t</Fields>\n\t\t</AxQuerySimpleRootDataSource>\n` +
    `\t</DataSources>\n</AxQuery>`;

  it('refuses when some branches already select the field and others would get it appended', async () => {
    const xml = unionOf(entry('NewField') + entry('Last'), entry('Last'));
    const p = path.join(dir, 'ContosoUnionQuery.xml');
    fs.writeFileSync(p, xml, 'utf-8');
    const r = await directXmlAddQueryField(p, [
      { dataSource: 'BranchA', fieldName: 'NewField' },
      { dataSource: 'BranchB', fieldName: 'NewField' },
    ]);
    expect(r?.success).toBe(false);
    expect(r?.message).toMatch(/out of order/);
    expect(fs.readFileSync(p, 'utf-8')).toBe(xml);
  });

  it('still reports an all-present re-run as a clean skip', async () => {
    const xml = unionOf(entry('NewField'), entry('NewField'));
    const p = path.join(dir, 'ContosoUnionQuery.xml');
    fs.writeFileSync(p, xml, 'utf-8');
    const r = await directXmlAddQueryField(p, [
      { dataSource: 'BranchA', fieldName: 'NewField' },
      { dataSource: 'BranchB', fieldName: 'NewField' },
    ]);
    expect(r?.success).toBe(true);
    expect(fs.readFileSync(p, 'utf-8')).toBe(xml);
  });
});

describe('indexedTableHasField', () => {
  /** A fake index: `fields` are declared columns of MyTable, `extendsClass` its base table. */
  const fakeDb = (opts: { fields?: string[]; extendsClass?: string | null; extensionFields?: string[] }) => ({
    prepare: (sql: string) => ({
      get: (...args: unknown[]) => {
        if (sql.includes('COUNT(*)')) return { c: (opts.fields ?? []).length };
        if (sql.includes('extends_class')) return { extends_class: opts.extendsClass ?? null };
        return (opts.fields ?? []).some(f => f.toLowerCase() === String(args[1]).toLowerCase()) ? { 1: 1 } : undefined;
      },
      all: () => (opts.extensionFields ?? []).length ? [{ added_fields: JSON.stringify(opts.extensionFields) }] : [],
    }),
  });

  it('accepts kernel system fields that no table declares', () => {
    expect(indexedTableHasField(fakeDb({ fields: ['MyField'] }), 'MyTable', 'RecId')).toBe(true);
    expect(indexedTableHasField(fakeDb({ fields: ['MyField'] }), 'MyTable', 'dataAreaId')).toBe(true);
  });

  it('never blocks a derived table, whose inherited columns are indexed under its base', () => {
    expect(indexedTableHasField(fakeDb({ fields: ['Own'], extendsClass: 'MyBaseTable' }), 'MyTable', 'Inherited')).toBe(true);
  });

  it('accepts a field added by an extension and refuses an unknown one', () => {
    const db = fakeDb({ fields: ['MyField'], extensionFields: ['ExtField'] });
    expect(indexedTableHasField(db, 'MyTable', 'ExtField')).toBe(true);
    expect(indexedTableHasField(db, 'MyTable', 'Nope')).toBe(false);
  });
});
