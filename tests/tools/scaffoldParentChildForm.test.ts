/**
 * Scaffold of a parent/child (header + lines) list form from two tables:
 * generate_object(mode="scaffold", objectType="form", formPattern="TaskParentChild",
 *   dataSource=<parent table>, childDataSource=<child table>, readOnly=true).
 *
 * The regression: the scaffold made ONE data source and bound BOTH grids to the parent table, so the
 * child grid showed the header's fields and the form needed about forty follow-up operations.
 * VM-free: two generic tables are written as XML in a temp directory and reached through a fake index.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { handleGenerateSmartForm } from '../../src/tools/smart/generateSmartForm';
import { validateFormPatternXml } from '../../src/validation/formPatternValidator';
import { parseNodes, firstChild, textValueOf, type XmlNode } from '../../src/utils/xmlNodeTree';
import { findControlElementOrderViolations } from '../../src/validation/formControlElementOrder';
import { applyReadOnlyDataSources, relationToParent, parentFormInitStub, systemFieldExists } from '../../src/utils/parentChildForm';

const field = (iType: string, name: string, extra = '') =>
  `<AxTableField xmlns="" i:type="${iType}"><Name>${name}</Name>${extra}</AxTableField>`;

const HEADER_FIELDS = [
  field('AxTableFieldString', 'HeaderId'),
  field('AxTableFieldString', 'Description'),
  field('AxTableFieldDate', 'DueOn'),
  // A root Real EDT: the index cannot type it, the field's own i:type can.
  field('AxTableFieldReal', 'Total', '<ExtendedDataType>ContosoTotal</ExtendedDataType>'),
  field('AxTableFieldInt64', 'RecId'),
  field('AxTableFieldInt', 'TableId'),
  field('AxTableFieldString', 'Partition'),
];
const LINE_FIELDS = [
  field('AxTableFieldString', 'HeaderId'),
  field('AxTableFieldReal', 'LineNum', '<ExtendedDataType>ContosoLineNum</ExtendedDataType>'),
  field('AxTableFieldString', 'ItemId'),
  field('AxTableFieldReal', 'Qty'),
  field('AxTableFieldInt64', 'RecId'),
];
const tableXml = (name: string, fields: string[], relation = '') =>
  `<AxTable xmlns:i="http://www.w3.org/2001/XMLSchema-instance"><Name>${name}</Name><Fields>${fields.join('')}</Fields>${relation}</AxTable>`;
const RELATION =
  `<Relations><AxTableRelation><Name>ContosoHeader</Name><RelatedTable>ContosoHeader</RelatedTable></AxTableRelation></Relations>`;

/** EDTs behind some fields: ContosoNote has no DisplayHeight of its own and extends ContosoFreeText (5 lines). */
const EDT_OF: Record<string, string> = { 'ContosoHeader.Description': 'ContosoNote', 'ContosoLine.ItemId': 'ContosoCode' };
const edtXml = (name: string, extendsEdt: string | null, height: number | null) =>
  `<AxEdt><Name>${name}</Name>${extendsEdt ? `<Extends>${extendsEdt}</Extends>` : ''}${height !== null ? `<DisplayHeight>${height}</DisplayHeight>` : ''}</AxEdt>`;
let edtFiles: Record<string, string> = {};

let dir: string;
let headerFile: string;
let lineFile: string;

/** A fake index that knows the two tables, their field rows and their XML files. */
function index() {
  const tables = [
    { name: 'ContosoHeader', file: headerFile, fields: ['HeaderId', 'Description', 'DueOn', 'Total', 'RecId', 'TableId', 'Partition'] },
    { name: 'ContosoLine', file: lineFile, fields: ['HeaderId', 'LineNum', 'ItemId', 'Qty', 'RecId'] },
  ];
  const db = {
    prepare: (sql: string) => ({
      get: (...params: unknown[]) => {
        if (sql.includes('signature')) {
          const edt = EDT_OF[`${params[0]}.${params[1]}`];
          return edt ? { signature: edt } : undefined;
        }
        if (sql.includes('FROM symbols WHERE type = ? AND name = ?')) {
          return edtFiles[String(params[1])] ? { file_path: edtFiles[String(params[1])] } : undefined;
        }
        if (sql.includes("type = 'field'")) {
          const t = tables.find(x => x.name === String(params[0]));
          return t ? { file_path: t.file } : undefined;
        }
        return undefined;
      },
      all: (...params: unknown[]) => {
        if (sql.includes("type = 'field'")) {
          const t = tables.find(x => x.name === String(params[0]));
          return [...(t?.fields ?? [])].sort().map(name => ({ name }));
        }
        const isFts = sql.includes('symbols_fts');
        const name = String(params[isFts ? 1 : 0]);
        const types = params.slice(isFts ? 2 : 1, -1).map(String);
        return tables
          .filter(t => t.name.toLowerCase() === name.toLowerCase())
          .filter(() => types.length === 0 || types.includes('table'))
          .map(t => ({ name: t.name, type: 'table', model: 'MyModel', extends_class: null, file_path: t.file }));
      },
    }),
  };
  return {
    searchSymbols: vi.fn(() => []),
    getSymbolByName: vi.fn(() => undefined),
    getTableFields: vi.fn(() => []),
    getCustomModels: vi.fn(() => ['MyModel']),
    getReadDb: () => db,
    db,
  } as any;
}

/** The form XML out of the scaffold's text reply. */
const formXml = (text: string): string => {
  const at = text.indexOf('<?xml');
  const end = text.indexOf('</AxForm>');
  expect(at).toBeGreaterThanOrEqual(0);
  return text.slice(at, end + '</AxForm>'.length);
};

beforeEach(() => {
  Object.defineProperty(process, 'platform', { value: 'linux', configurable: true });
  vi.stubEnv('EXTENSION_PREFIX', '');
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'parentchild-'));
  headerFile = path.join(dir, 'ContosoHeader.xml');
  lineFile = path.join(dir, 'ContosoLine.xml');
  fs.writeFileSync(headerFile, tableXml('ContosoHeader', HEADER_FIELDS));
  fs.writeFileSync(lineFile, tableXml('ContosoLine', LINE_FIELDS, RELATION));
  edtFiles = {};
  for (const [name, ext, height] of [['ContosoNote', 'ContosoFreeText', null], ['ContosoFreeText', null, 5], ['ContosoCode', null, 1]] as const) {
    edtFiles[name] = path.join(dir, `${name}.xml`);
    fs.writeFileSync(edtFiles[name], edtXml(name, ext, height));
  }
});
afterEach(() => {
  Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
  vi.unstubAllEnvs();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('generate_object(scaffold, form, TaskParentChild) with a child table', () => {
  const scaffold = async (extra: Record<string, unknown> = {}) => {
    const result = await handleGenerateSmartForm(
      {
        name: 'ContosoHeaderList', modelName: 'MyModel', formPattern: 'TaskParentChild',
        dataSource: 'ContosoHeader', childDataSource: 'ContosoLine', ...extra,
      } as any,
      index(),
    );
    return (result?.content[0].text as string) ?? '';
  };

  /** The text of each grid control, found by walking the element tree. */
  const gridNodes = (xml: string): XmlNode[] => {
    const out: XmlNode[] = [];
    const walk = (n: XmlNode): void => {
      if (n.name === 'AxFormControl' && /i:type="AxFormGridControl"/.test(xml.slice(n.start, n.openEnd))) out.push(n);
      n.children.forEach(walk);
    };
    walk(parseNodes(xml)!);
    return out;
  };
  const gridBlocks = (xml: string): string[] => gridNodes(xml).map(n => xml.slice(n.start, n.end));

  it('creates both data sources, the child joined to the parent as shipped header/lines forms do', async () => {
    const xml = formXml(await scaffold());
    expect(xml.match(/<AxFormDataSource /g)).toHaveLength(2);
    const line = xml.match(/<AxFormDataSource xmlns="">\s*<Name>ContosoLine<\/Name>[\s\S]*?<\/AxFormDataSource>/)![0];
    expect(line).toContain('<Table>ContosoLine</Table>');
    expect(line).toContain('<JoinSource>ContosoHeader</JoinSource>');
    // As on shipped TaskParentChild forms: no LinkType, no explicit link; the table relation links them.
    expect(line).not.toContain('<LinkType>');
    expect(line).toContain('<InsertIfEmpty>No</InsertIfEmpty>');
    expect(line).toContain('<DataSourceLinks />');
    const header = xml.match(/<AxFormDataSource xmlns="">\s*<Name>ContosoHeader<\/Name>[\s\S]*?<\/AxFormDataSource>/)![0];
    expect(header).toContain('<Table>ContosoHeader</Table>');
    expect(header).not.toContain('<JoinSource>');
  });

  it('binds the parent grid to the parent and the child grid to the child, with no control on the wrong table', async () => {
    const xml = formXml(await scaffold());
    const grids = gridBlocks(xml);
    expect(grids).toHaveLength(2);
    const [parentGrid, childGrid] = grids;
    expect(parentGrid).toContain('<DataSource>ContosoHeader</DataSource>');
    expect(parentGrid).not.toContain('<DataSource>ContosoLine</DataSource>');
    expect(childGrid).toContain('<DataSource>ContosoLine</DataSource>');
    expect(childGrid).not.toContain('<DataSource>ContosoHeader</DataSource>');
    // One column per field, system fields skipped.
    for (const f of ['HeaderId', 'Description', 'DueOn', 'Total']) expect(parentGrid).toContain(`<DataField>${f}</DataField>`);
    for (const f of ['HeaderId', 'LineNum', 'ItemId', 'Qty']) expect(childGrid).toContain(`<DataField>${f}</DataField>`);
    for (const f of ['RecId', 'TableId', 'Partition']) {
      expect(parentGrid).not.toContain(`<DataField>${f}</DataField>`);
      expect(childGrid).not.toContain(`<DataField>${f}</DataField>`);
    }
    // Every control bound to a field names the data source of the table that field belongs to.
    let bound = 0;
    for (const m of xml.matchAll(/<DataField>([^<]+)<\/DataField>\s*<DataSource>([^<]+)<\/DataSource>/g)) {
      const [, f, ds] = m;
      const owner = ds === 'ContosoHeader' ? HEADER_FIELDS : LINE_FIELDS;
      expect(owner.join('')).toContain(`<Name>${f}</Name>`);
      bound++;
    }
    expect(bound).toBe(8); // 4 columns per grid
  });

  it('puts the columns directly in each grid, named after the grid', async () => {
    const xml = formXml(await scaffold());
    const grids = gridNodes(xml);
    expect(grids).toHaveLength(2);
    grids.forEach((grid) => {
      const columns = firstChild(grid, 'Controls')!.children;
      expect(columns).toHaveLength(4);
      // No wrapper group: every child of the grid is a field control.
      for (const c of columns) expect(xml.slice(c.start, c.openEnd)).not.toContain('AxFormGroupControl');
      const gridName = textValueOf(xml, firstChild(grid, 'Name')!);
      for (const c of columns) expect(textValueOf(xml, firstChild(c, 'Name')!).startsWith(`${gridName}_`)).toBe(true);
    });
  });

  it('sets DisplayHeight=1 / Fixed on a String column whose EDT chain has a DisplayHeight above 1, and says so', async () => {
    const text = await scaffold();
    const xml = formXml(text);
    const description = xml.match(/<Name>Grid_Description<\/Name>[\s\S]*?<\/AxFormControl>/)![0];
    expect(description).toContain('<DisplayHeight>1</DisplayHeight>');
    expect(description).toContain('<DisplayHeightMode>Fixed</DisplayHeightMode>');
    // DisplayHeight 1 on the EDT, and columns with no EDT, are left alone.
    const itemId = xml.match(/<Name>Grid2_ItemId<\/Name>[\s\S]*?<\/AxFormControl>/)![0];
    expect(itemId).not.toContain('DisplayHeight');
    expect(xml.match(/<DisplayHeight>/g)).toHaveLength(1);
    expect(text).toContain('DisplayHeight=1 and DisplayHeightMode=Fixed were set on Grid_Description');
    expect(findControlElementOrderViolations(xml)).toEqual([]);
  });

  it('types a Real-based field as Real without any explicit control type', async () => {
    const xml = formXml(await scaffold());
    expect(xml).toMatch(/AxFormRealControl">\s*<Name>[^<]*LineNum<\/Name>/);
    expect(xml).toMatch(/AxFormRealControl">\s*<Name>[^<]*Total<\/Name>/);
    expect(xml).toMatch(/AxFormDateControl">\s*<Name>[^<]*DueOn<\/Name>/);
  });

  it('passes the existing form-pattern validator with no error', async () => {
    const xml = formXml(await scaffold({ readOnly: true, sortField: 'Description' }));
    const report = await validateFormPatternXml(xml);
    expect(report.violations.filter(v => v.severity === 'error')).toEqual([]);
    expect(xml).toContain('<Pattern xmlns="">TaskParentChild</Pattern>');
    expect(xml).toContain('SplitterHorizontalContainer');
  });

  it('readOnly sets AllowCreate/AllowDelete/AllowEdit to No on both data sources, in platform order', async () => {
    const xml = formXml(await scaffold({ readOnly: true }));
    const blocks = [...xml.matchAll(/<AxFormDataSource xmlns="">[\s\S]*?<\/AxFormDataSource>/g)].map(m => m[0]);
    expect(blocks).toHaveLength(2);
    for (const b of blocks) {
      expect(b).toMatch(/<AllowCreate>No<\/AllowCreate>\s*<AllowDelete>No<\/AllowDelete>\s*<AllowEdit>No<\/AllowEdit>\s*<InsertIfEmpty>No/);
    }
    expect(blocks[1]).toMatch(/<JoinSource>ContosoHeader<\/JoinSource>\s*<AllowCreate>/);
  });

  it('leaves the data sources writable without readOnly', async () => {
    const xml = formXml(await scaffold());
    expect(xml).not.toContain('<AllowEdit>');
  });

  it("puts the caller's label ids on the first tab page of the parent and of the child", async () => {
    const xml = formXml(await scaffold({ parentCaption: '@MyModel:Headers', childCaption: '@MyModel:Lines' }));
    expect(xml).toContain('<Caption>@MyModel:Headers</Caption>');
    expect(xml).toContain('<Caption>@MyModel:Lines</Caption>');
    expect(xml.indexOf('@MyModel:Headers')).toBeLessThan(xml.indexOf('@MyModel:Lines'));
  });

  it("sortField / sortDescending / callerRangeField write the form's own init(), once, and refuse an unknown field", async () => {
    const text = await scaffold({ sortField: 'Description', sortDescending: true, callerRangeField: 'HeaderId', includeMethodStubs: true });
    const xml = formXml(text);
    const formMethods = xml.match(/<SourceCode>\s*<Methods xmlns="">([\s\S]*?)<\/Methods>/)![1];
    expect(formMethods.match(/<Name>init<\/Name>/g)).toHaveLength(1);
    expect(formMethods).toContain('element.args().record()');
    expect(formMethods).toContain('.addRange(fieldNum(ContosoHeader, HeaderId))');
    expect(formMethods).toContain('.value(queryValue(element.args().record().RecId))');
    expect(formMethods).toContain('ContosoHeader_ds.queryBuildDataSource().addSortField(fieldNum(ContosoHeader, Description), SortOrder::Descending);');
    const bad = await scaffold({ sortField: 'Nope' });
    expect(bad).toContain('sortField "Nope" is not a field of ContosoHeader');
    expect(formXml(bad)).not.toContain('addSortField');
  });

  it('accepts a system field (CreatedDateTime) only when the table carries it', async () => {
    expect(await scaffold({ sortField: 'CreatedDateTime' })).toContain('is not a field of ContosoHeader');
    fs.writeFileSync(headerFile, tableXml('ContosoHeader', HEADER_FIELDS).replace('</AxTable>', '<CreatedDateTime>Yes</CreatedDateTime></AxTable>'));
    const xml = formXml(await scaffold({ sortField: 'CreatedDateTime', sortDescending: true }));
    expect(xml).toContain('fieldNum(ContosoHeader, CreatedDateTime), SortOrder::Descending');
    expect(systemFieldExists(null, 'RecId')).toBe(true);
    expect(systemFieldExists('<AxTable />', 'Description')).toBeUndefined();
  });

  it('lists the fields the grids bind in each data source, as the form designer does', async () => {
    const xml = formXml(await scaffold());
    const blocks = [...xml.matchAll(/<AxFormDataSource xmlns="">[\s\S]*?<\/AxFormDataSource>/g)].map(m => m[0]);
    const fieldsOf = (b: string) => [...b.matchAll(/<AxFormDataSourceField>\s*<DataField>([^<]+)<\/DataField>/g)].map(m => m[1]);
    expect(fieldsOf(blocks[0]).sort()).toEqual(['Description', 'DueOn', 'HeaderId', 'Total']);
    expect(fieldsOf(blocks[1]).sort()).toEqual(['HeaderId', 'ItemId', 'LineNum', 'Qty']);
  });

  it('says so when the child table has no relation to the parent', async () => {
    fs.writeFileSync(lineFile, tableXml('ContosoLine', LINE_FIELDS));
    expect(await scaffold()).toContain('ContosoLine has no relation to ContosoHeader');
    fs.writeFileSync(lineFile, tableXml('ContosoLine', LINE_FIELDS, RELATION));
    expect(await scaffold()).not.toContain('has no relation');
  });
});

describe('parentChildForm helpers', () => {
  it('relationToParent matches the related table case-insensitively', () => {
    expect(relationToParent(tableXml('ContosoLine', [], RELATION), 'contosoheader')).toBe('ContosoHeader');
    expect(relationToParent(tableXml('ContosoLine', []), 'ContosoHeader')).toBeUndefined();
  });

  it('applyReadOnlyDataSources keeps a value a data source already has and only touches data sources', () => {
    const xml =
      `<AxForm><SourceCode><DataSources xmlns="" /></SourceCode><DataSources>` +
      `<AxFormDataSource xmlns=""><Name>A</Name><AllowEdit>No</AllowEdit><InsertIfEmpty>No</InsertIfEmpty></AxFormDataSource></DataSources></AxForm>`;
    const out = applyReadOnlyDataSources(xml);
    expect(out.match(/<AllowEdit>/g)).toHaveLength(1);
    expect(out).toContain('<AllowCreate>No</AllowCreate>');
    expect(parentFormInitStub('T', 'T', { sortField: 'F' }).source).toContain('fieldNum(T, F)');
  });
});

describe('the scaffold matches the reference parent/child form', () => {
  // tests/fixtures/scaffold/ParentChildReadOnly.xml is the structure of a parent/child list form that was
  // checked in the browser: header grid on top, splitter, line grid below, lines following the selected
  // header. Compared whole, so a change to any control, property or data source shows here.
  it('produces exactly the reference structure and properties', async () => {
    fs.writeFileSync(headerFile, tableXml('ContosoHeader', HEADER_FIELDS).replace('</AxTable>', '<CreatedDateTime>Yes</CreatedDateTime></AxTable>'));
    const result = await handleGenerateSmartForm(
      {
        name: 'ContosoHeaderList', modelName: 'MyModel', formPattern: 'TaskParentChild', dataSource: 'ContosoHeader',
        childDataSource: 'ContosoLine', readOnly: true, sortField: 'CreatedDateTime', sortDescending: true,
        callerRangeField: 'HeaderId', parentCaption: '@MyModel:Headers', childCaption: '@MyModel:Lines',
        label: '@MyModel:HeaderList',
      } as any,
      index(),
    );
    const reference = fs.readFileSync(path.join(__dirname, '../fixtures/scaffold/ParentChildReadOnly.xml'), 'utf-8');
    const norm = (x: string): string => x.replace(/\r\n/g, '\n').trim();
    expect(norm(formXml(result?.content[0].text as string))).toBe(norm(reference));
  });

  it('does not write ExtendedStyle on the grid: none of the shipped TaskParentChild forms checked sets one', async () => {
    const reference = fs.readFileSync(path.join(__dirname, '../fixtures/scaffold/ParentChildReadOnly.xml'), 'utf-8');
    expect(reference).not.toContain('grid_autoSizeHeight');
  });
});
