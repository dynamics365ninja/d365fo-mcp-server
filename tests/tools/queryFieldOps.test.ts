/**
 * add-query-field — append a field to the explicit <Fields> list of a query data source.
 *
 * The writer splices text into the file instead of re-serializing it, so these tests run
 * against real temp files and compare bytes: a BOM, CRLF line endings, indentation and
 * every other element must survive untouched.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  directXmlAddQueryField,
  insertQueryDataSourceField,
} from '../../src/tools/write/directXmlWriters';

const field = (name: string, ind: string) =>
  `${ind}<AxQuerySimpleDataSourceField>\n${ind}\t<Name>${name}</Name>\n${ind}\t<Field>${name}</Field>\n${ind}</AxQuerySimpleDataSourceField>\n`;

/** A union query: three root data sources, one with a joined embedded data source. */
const UNION_XML =
  `<?xml version="1.0" encoding="utf-8"?>\n` +
  `<AxQuery xmlns:i="http://www.w3.org/2001/XMLSchema-instance">\n` +
  `\t<Name>ContosoUnionQuery</Name>\n` +
  `\t<QueryType>Union</QueryType>\n` +
  `\t<DataSources>\n` +
  [['BranchA', 'MyTableA'], ['BranchB', 'MyViewB'], ['BranchC', 'MyTableC']].map(([n, t], i) =>
    `\t\t<AxQuerySimpleRootDataSource>\n` +
    `\t\t\t<Name>${n}</Name>\n` +
    `\t\t\t<Table>${t}</Table>\n` +
    `\t\t\t<DataSources>\n` +
    (i === 0
      ? `\t\t\t\t<AxQuerySimpleEmbeddedDataSource>\n` +
        `\t\t\t\t\t<Name>MyJoined</Name>\n` +
        `\t\t\t\t\t<Table>MyJoinedTable</Table>\n` +
        `\t\t\t\t\t<Fields>\n` + field('JoinedField', '\t\t\t\t\t\t') + `\t\t\t\t\t</Fields>\n` +
        `\t\t\t\t\t<Ranges />\n` +
        `\t\t\t\t</AxQuerySimpleEmbeddedDataSource>\n`
      : '') +
    `\t\t\t</DataSources>\n` +
    `\t\t\t<Fields>\n` + field('MyField', '\t\t\t\t') + field('Other', '\t\t\t\t') + `\t\t\t</Fields>\n` +
    `\t\t\t<Ranges />\n` +
    `\t\t</AxQuerySimpleRootDataSource>\n`).join('') +
  `\t</DataSources>\n` +
  `</AxQuery>`;

const DYNAMIC_XML =
  `<AxQuery>\n\t<Name>ContosoQuery</Name>\n\t<DataSources>\n\t\t<AxQuerySimpleRootDataSource>\n` +
  `\t\t\t<Name>MyTable</Name>\n\t\t\t<DynamicFields>Yes</DynamicFields>\n\t\t\t<Table>MyTable</Table>\n` +
  `\t\t\t<Fields />\n\t\t</AxQuerySimpleRootDataSource>\n\t</DataSources>\n</AxQuery>`;

const ok = (r: ReturnType<typeof insertQueryDataSourceField>) => {
  if (!r.ok) throw new Error(r.message);
  return r;
};

describe('insertQueryDataSourceField', () => {
  it('appends to an embedded data source, leaving the parent list alone', () => {
    const r = ok(insertQueryDataSourceField(UNION_XML, { dataSource: 'MyJoined', fieldName: 'NewField' }));
    expect(r.changed).toBe(true);
    expect(r.content).toBe(
      UNION_XML.replace(
        field('JoinedField', '\t\t\t\t\t\t') + '\t\t\t\t\t</Fields>',
        field('JoinedField', '\t\t\t\t\t\t') + field('NewField', '\t\t\t\t\t\t') + '\t\t\t\t\t</Fields>',
      ),
    );
  });

  it('appends last to the root data source of a union branch, not to a nested one', () => {
    const r = ok(insertQueryDataSourceField(UNION_XML, { dataSource: 'BranchA', fieldName: 'NewField' }));
    const expectedTail = field('Other', '\t\t\t\t') + field('NewField', '\t\t\t\t') + '\t\t\t</Fields>';
    expect(r.content).toContain(expectedTail);
    // The embedded list and the other branches are untouched.
    expect(r.content.match(/<Name>NewField<\/Name>/g)).toHaveLength(1);
    expect(r.content.indexOf('<Name>NewField</Name>')).toBeGreaterThan(r.content.indexOf('<Name>MyJoined</Name>'));
  });

  it('writes the alias as <Name> and the field as <Field>', () => {
    const r = ok(insertQueryDataSourceField(UNION_XML, { dataSource: 'BranchB', fieldName: 'NewField', fieldAlias: 'StoreId' }));
    expect(r.content).toContain('<Name>StoreId</Name>\n\t\t\t\t\t<Field>NewField</Field>');
  });

  it('is idempotent: a field already selected is skipped without a change', () => {
    const r = ok(insertQueryDataSourceField(UNION_XML, { dataSource: 'BranchA', fieldName: 'MyField' }));
    expect(r.changed).toBe(false);
    expect(r.content).toBe(UNION_XML);
    expect(r.message).toMatch(/already selected/);
  });

  it('refuses an alias that is already used for a different field', () => {
    const r = insertQueryDataSourceField(UNION_XML, { dataSource: 'BranchA', fieldName: 'NewField', fieldAlias: 'Other' });
    expect(r.ok).toBe(false);
  });

  it('lists the available data sources for an unknown one', () => {
    const r = insertQueryDataSourceField(UNION_XML, { dataSource: 'Nope', fieldName: 'NewField' });
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/not found/);
    for (const n of ['BranchA', 'BranchB', 'BranchC', 'MyJoined']) expect(r.message).toContain(n);
  });

  it('refuses an ambiguous data source name and lists the names', () => {
    const dup = UNION_XML.replace('<Name>BranchB</Name>', '<Name>BranchA</Name>');
    const r = insertQueryDataSourceField(dup, { dataSource: 'BranchA', fieldName: 'NewField' });
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/more than one/);
  });

  it('reports DynamicFields=Yes and writes nothing', () => {
    const r = ok(insertQueryDataSourceField(DYNAMIC_XML, { dataSource: 'MyTable', fieldName: 'NewField' }));
    expect(r.changed).toBe(false);
    expect(r.content).toBe(DYNAMIC_XML);
    expect(r.message).toMatch(/selected dynamically/);
  });

  it('expands a self-closing <Fields />', () => {
    const xml = DYNAMIC_XML.replace('<DynamicFields>Yes</DynamicFields>', '<DynamicFields>No</DynamicFields>');
    const r = ok(insertQueryDataSourceField(xml, { dataSource: 'MyTable', fieldName: 'NewField' }));
    expect(r.content).toContain(
      '\t\t\t<Fields>\n\t\t\t\t<AxQuerySimpleDataSourceField>\n\t\t\t\t\t<Name>NewField</Name>\n' +
      '\t\t\t\t\t<Field>NewField</Field>\n\t\t\t\t</AxQuerySimpleDataSourceField>\n\t\t\t</Fields>',
    );
  });

  it('refuses when the table probe says the field is not on the table', () => {
    const seen: string[] = [];
    const r = insertQueryDataSourceField(
      UNION_XML, { dataSource: 'BranchB', fieldName: 'NewField' }, (t, f) => { seen.push(`${t}.${f}`); return false; },
    );
    expect(r.ok).toBe(false);
    expect(seen).toEqual(['MyViewB.NewField']);
    expect(r.message).toMatch(/not a field of 'MyViewB'/);
  });

  it('rejects names that are not AOT identifiers', () => {
    expect(insertQueryDataSourceField(UNION_XML, { dataSource: 'BranchA', fieldName: 'a<b' }).ok).toBe(false);
  });
});

describe('directXmlAddQueryField (real files)', () => {
  let dir: string;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qf-')); });
  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

  const write = (content: string): string => {
    const p = path.join(dir, 'ContosoQuery.xml');
    fs.writeFileSync(p, content, 'utf-8');
    return p;
  };

  it('adds the field to every listed branch of a union in one write, last in each list', async () => {
    const p = write(UNION_XML);
    const r = await directXmlAddQueryField(p, ['BranchA', 'BranchB', 'BranchC'].map(dataSource => ({ dataSource, fieldName: 'NewField' })));
    expect(r?.success).toBe(true);
    const out = fs.readFileSync(p, 'utf-8');
    const lists = out.match(/<Fields>[\s\S]*?<\/Fields>/g)!.filter(l => l.includes('Other'));
    expect(lists).toHaveLength(3);
    for (const l of lists) expect(l.lastIndexOf('NewField')).toBeGreaterThan(l.lastIndexOf('Other'));
    // A second run changes nothing.
    const again = await directXmlAddQueryField(p, ['BranchA', 'BranchB', 'BranchC'].map(dataSource => ({ dataSource, fieldName: 'NewField' })));
    expect(again?.success).toBe(true);
    expect(fs.readFileSync(p, 'utf-8')).toBe(out);
    expect(again?.message).toMatch(/already selected/);
  });

  it('is all-or-nothing: one unknown data source leaves the file untouched', async () => {
    const p = write(UNION_XML);
    const r = await directXmlAddQueryField(p, [
      { dataSource: 'BranchA', fieldName: 'NewField' },
      { dataSource: 'Nope', fieldName: 'NewField' },
    ]);
    expect(r?.success).toBe(false);
    expect(fs.readFileSync(p, 'utf-8')).toBe(UNION_XML);
  });

  it('preserves BOM, CRLF line endings and every other byte', async () => {
    const crlf = '﻿' + UNION_XML.replace(/\n/g, '\r\n') + '\r\n';
    const p = write(crlf);
    const before = fs.readFileSync(p);
    expect(before[0]).toBe(0xef);
    const r = await directXmlAddQueryField(p, [{ dataSource: 'BranchB', fieldName: 'NewField' }]);
    expect(r?.success).toBe(true);
    const out = fs.readFileSync(p);
    expect(out.subarray(0, 3)).toEqual(before.subarray(0, 3));
    const text = out.toString('utf-8');
    expect(text.replace(/\r/g, '').includes('\n')).toBe(true);
    expect(/(?<!\r)\n/.test(text)).toBe(false); // no bare LF introduced
    // Removing exactly the inserted block gives back the original, byte for byte.
    const inserted = '\r\n' + field('NewField', '\t\t\t\t').replace(/\n/g, '\r\n').replace(/\r\n$/, '');
    expect(text.replace(inserted, '')).toBe(crlf);
    expect(text.endsWith('\r\n')).toBe(true);
  });

  it('refuses a file that is not an AxQuery', async () => {
    const p = write('<AxTable><Name>MyTable</Name></AxTable>');
    const r = await directXmlAddQueryField(p, [{ dataSource: 'MyTable', fieldName: 'NewField' }]);
    expect(r?.success).toBe(false);
  });
});
