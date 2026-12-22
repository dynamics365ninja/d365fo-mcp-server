/**
 * A data entity's joined data source that selects named fields only: add-data-source
 * dynamicFields=false, add-query-field on a data-entity, and add-field adding the matching
 * query field itself. Real temp files, so BOM / CRLF / indentation are compared as bytes.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { buildAxDataEntityXml } from '../../src/tools/xml/dataEntityXml';
import { directXmlAddQueryField } from '../../src/tools/write/directXmlWriters';
import { entityAddDataSource, entityAddField, entityRemoveField } from '../../src/tools/write/dataEntityOps';
import { D365FO_FILE_OP_SPECS } from '../../src/tools/specs/d365foFileOpSpecs';

let dir: string;
let file: string;

const entityXml = () => buildAxDataEntityXml('ContosoMyEntity', {
  label: '@X:Y', primaryTable: 'ContosoItem', dynamicFields: true,
  fields: [{ name: 'ItemId' }], isReadOnly: true,
});
const read = () => fs.readFileSync(file, 'utf-8');
const joinArgs = { dataSourceName: 'Header', dataSourceTable: 'ContosoHeader', joinField: 'HeaderId', relatedField: 'HeaderId' };
const queryFields = (xml: string, ds: string) => {
  const block = new RegExp(`<AxQuerySimple(?:Root|Embedded)DataSource>\\s*<Name>${ds}</Name>[\\s\\S]*?</AxQuerySimple(?:Root|Embedded)DataSource>`).exec(xml);
  const fields = block && /<Fields>([\s\S]*?)<\/Fields>/.exec(block[0]);
  return fields ? [...fields[1].matchAll(/<Field>([^<]+)<\/Field>/g)].map(m => m[1]) : [];
};

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-qf-'));
  file = path.join(dir, 'ContosoMyEntity.xml');
  fs.writeFileSync(file, entityXml());
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('add-data-source dynamicFields=false on a data-entity', () => {
  it('omits DynamicFields and says how to select columns', async () => {
    const r = await entityAddDataSource(file, { ...joinArgs, dynamicFields: false });
    expect(r?.success).toBe(true);
    expect(r?.message).toContain('add-query-field');
    const joined = /<AxQuerySimpleEmbeddedDataSource>[\s\S]*<\/AxQuerySimpleEmbeddedDataSource>/.exec(read())![0];
    expect(joined).not.toContain('DynamicFields');
    expect(joined).toContain('<Fields />');
  });
  it('still defaults to DynamicFields=Yes', async () => {
    await entityAddDataSource(file, joinArgs);
    expect(/<AxQuerySimpleEmbeddedDataSource>[\s\S]*<\/AxQuerySimpleEmbeddedDataSource>/.exec(read())![0]).toContain('<DynamicFields>Yes</DynamicFields>');
  });
});

describe('add-query-field on a data-entity', () => {
  beforeEach(async () => { await entityAddDataSource(file, { ...joinArgs, dynamicFields: false }); });

  it('appends the field to the joined data source, idempotently', async () => {
    const r = await directXmlAddQueryField(file, [{ dataSource: 'Header', fieldName: 'Status' }]);
    expect(r?.success).toBe(true);
    expect(queryFields(read(), 'Header')).toEqual(['Status']);
    const once = read();
    const again = await directXmlAddQueryField(file, [{ dataSource: 'Header', fieldName: 'Status' }]);
    expect(again?.message).toContain('idempotent');
    expect(read()).toBe(once);
    await directXmlAddQueryField(file, [{ dataSource: 'Header', fieldName: 'Amount' }]);
    expect(queryFields(read(), 'Header')).toEqual(['Status', 'Amount']);
  });

  it('writes nothing when the data source is DynamicFields=Yes (the root)', async () => {
    const before = read();
    const r = await directXmlAddQueryField(file, [{ dataSource: 'ContosoItem', fieldName: 'ItemId' }]);
    expect(r?.success).toBe(true);
    expect(r?.message).toContain('DynamicFields=Yes');
    expect(read()).toBe(before);
  });

  it('keeps BOM and CRLF', async () => {
    fs.writeFileSync(file, '\uFEFF' + read().replace(/\n/g, '\r\n'));
    await directXmlAddQueryField(file, [{ dataSource: 'Header', fieldName: 'Status' }]);
    const out = fs.readFileSync(file, 'utf-8');
    expect(out.charCodeAt(0)).toBe(0xFEFF);
    expect(out.replace(/\r\n/g, '')).not.toContain('\n');
    expect(out).toContain('<Field>Status</Field>');
  });

  it('lists the data sources when the name is unknown', async () => {
    const before = read();
    const r = await directXmlAddQueryField(file, [{ dataSource: 'Nope', fieldName: 'Status' }]);
    expect(r?.success).toBe(false);
    expect(r?.message).toContain('ContosoItem');
    expect(r?.message).toContain('Header');
    expect(read()).toBe(before);
  });

  it('rejects a field the probe rules out and lists nothing written', async () => {
    const before = read();
    const r = await directXmlAddQueryField(file, [{ dataSource: 'Header', fieldName: 'Bogus' }], () => false);
    expect(r?.success).toBe(false);
    expect(r?.message).toContain("'ContosoHeader'");
    expect(read()).toBe(before);
  });
});

describe('add-field / remove-field on an entity with a DynamicFields=No data source', () => {
  beforeEach(async () => { await entityAddDataSource(file, { ...joinArgs, dynamicFields: false }); });

  it('add-field adds the matching query field; remove-field takes it away again', async () => {
    const r = await entityAddField(file, { fieldName: 'HeaderStatus', dataField: 'Status', dataSource: 'Header' });
    expect(r?.success).toBe(true);
    expect(queryFields(read(), 'Header')).toEqual(['Status']);
    expect(read()).toContain('<Name>HeaderStatus</Name>');

    const rm = await entityRemoveField(file, { fieldName: 'HeaderStatus' });
    expect(rm?.success).toBe(true);
    expect(queryFields(read(), 'Header')).toEqual([]);
  });

  it('add-field on a DynamicFields=Yes data source adds no query field', async () => {
    const before = (read().match(/<AxQuerySimpleDataSourceField>/g) ?? []).length;
    await entityAddField(file, { fieldName: 'ItemName', dataField: 'ItemName', dataSource: 'ContosoItem' });
    expect((read().match(/<AxQuerySimpleDataSourceField>/g) ?? []).length).toBe(before);
  });
});

describe('op-spec', () => {
  it('documents the data-entity path of add-query-field and dynamicFields', () => {
    expect(D365FO_FILE_OP_SPECS['add-query-field'].note).toContain('objectType="data-entity"');
    expect(D365FO_FILE_OP_SPECS['add-query-field'].note).not.toContain('is not covered by this operation');
  });
});

describe('add-field whose query field cannot be added', () => {
  it('fails loudly, names the written field and the fix, and passes tags to the query field', async () => {
    await entityAddDataSource(file, { ...joinArgs, dynamicFields: false });
    await directXmlAddQueryField(file, [{ dataSource: 'Header', fieldName: 'Other', fieldAlias: 'Status' }]);
    const r = await entityAddField(file, { fieldName: 'HeaderStatus', dataField: 'Status', dataSource: 'Header' });
    expect(r?.success).toBe(false);
    expect(r?.message).toContain('entity field was written');
    expect(r?.message).toContain('add-query-field');

    const t = await entityAddField(file, { fieldName: 'HeaderAmount', dataField: 'Amount', dataSource: 'Header', tags: 'C-001' });
    expect(t?.success).toBe(true);
    expect(read()).toMatch(/<Name>Amount<\/Name>\s*<Tags>C-001<\/Tags>\s*<Field>Amount<\/Field>/);
  });
});
