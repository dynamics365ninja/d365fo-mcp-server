/**
 * First-build best-practice findings of the document-slice eval task: a table or enum
 * created with no label, a DetailsTransaction lines tab page bound to a Delayed data
 * source, a FormRef nobody asked about, and an EDT relation left next to the table's own.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { defaultObjectLabelText } from '../../src/tools/write/createD365File';
import { buildAxTableXml } from '../../src/tools/xml/tableXml';
import { XmlTemplateGenerator } from '../../src/tools/xml/xmlTemplateGenerator';
import { FormPatternTemplates } from '../../src/utils/formPatternTemplates';
import { menuItemFormRefHint } from '../../src/tools/xml/formDataSourceDomain';

vi.mock('../../src/tools/xml/edtRelationResolver', async orig => ({
  ...(await orig<typeof import('../../src/tools/xml/edtRelationResolver')>()),
  resolveEdtRelations: vi.fn(async (edts: string[]) =>
    Object.fromEntries(edts.filter(e => e === 'CustAccount').map(e => [e, { table: 'CustTable', relatedField: 'AccountNum' }]))),
}));

const dirs: string[] = [];
async function tmp(): Promise<string> {
  const d = await fs.mkdtemp(path.join(os.tmpdir(), 'fbbp-'));
  dirs.push(d);
  return d;
}
afterEach(async () => {
  for (const d of dirs.splice(0)) await fs.rm(d, { recursive: true, force: true });
});

describe('a table or enum created with no label', () => {
  it('derives label text from the name only for table and enum without a label', () => {
    expect(defaultObjectLabelText('table', undefined, 'ContosoRentHeader')).toBe('Contoso rent header');
    expect(defaultObjectLabelText('enum', {}, 'ContosoRentStatus')).toBe('Contoso rent status');
    expect(defaultObjectLabelText('table', { label: '@MyModel:Rent' }, 'ContosoRentHeader')).toBeUndefined();
    expect(defaultObjectLabelText('class', undefined, 'ContosoRent')).toBeUndefined();
    // the model's object prefix is not part of what a user reads
    expect(defaultObjectLabelText('table', undefined, 'ConRentHeader', 'Con')).toBe('Rent header');
    expect(defaultObjectLabelText('enum', {}, 'Con_RentStatus', 'Con')).toBe('Rent status');
    expect(defaultObjectLabelText('table', undefined, 'ContosoRentHeader', 'Con')).toBe('Contoso rent header');
    expect(defaultObjectLabelText('table', undefined, 'Con', 'Con')).toBe('Con');
  });

  it('never writes the object name as its label', () => {
    const table = buildAxTableXml('ContosoRentHeader', {});
    expect(table).not.toMatch(/<Label>/);
    const enumXml = XmlTemplateGenerator.generateAxEnumXml('ContosoRentStatus', { enumValues: [{ name: 'Open' }] });
    expect(enumXml).not.toMatch(/<Label>/);
    expect(buildAxTableXml('ContosoRentHeader', { label: '@MyModel:Rent' })).toContain('<Label>@MyModel:Rent</Label>');
  });
});

describe('DetailsTransaction lines data source', () => {
  it('keeps the header-driven link and does not bind the line details tab page to it', () => {
    const xml = FormPatternTemplates.buildDetailsTransaction({
      formName: 'ContosoRentForm', dsName: 'ContosoRentHeader', dsTable: 'ContosoRentHeader',
      linesDsName: 'ContosoRentLine', linesDsTable: 'ContosoRentLine', gridFields: ['RentId'], linesFields: ['LineNum'],
    });
    expect(xml).toContain('<LinkType>Delayed</LinkType>');
    // BPCheckPassiveJoinUse: "tab pages bound to their own data source must be a passive join".
    const page = /<Name>LineViewLineDetails<\/Name>[\s\S]*?<Caption>[^<]*<\/Caption>([\s\S]*?)<\/AxFormControl>/.exec(xml)!;
    expect(page[1]).not.toContain('<DataSource>');
    expect(xml).toContain('<Name>LinesGrid</Name>');
  });
});

describe('menuItemFormRefHint', () => {
  async function model(tableXml: string): Promise<string> {
    const root = await tmp();
    for (const d of ['AxMenuItemDisplay', 'AxForm', 'AxTable']) await fs.mkdir(path.join(root, d));
    await fs.writeFile(path.join(root, 'AxMenuItemDisplay', 'ContosoRentMI.xml'),
      '<AxMenuItemDisplay>\n\t<Name>ContosoRentMI</Name>\n\t<Object>ContosoRentForm</Object>\n\t<ObjectType>Form</ObjectType>\n</AxMenuItemDisplay>');
    await fs.writeFile(path.join(root, 'AxForm', 'ContosoRentForm.xml'),
      '<AxForm><DataSources><AxFormDataSource xmlns="">\n<Name>ContosoRentHeader</Name>\n<Table>ContosoRentHeader</Table>\n<Fields />\n</AxFormDataSource></DataSources></AxForm>');
    await fs.writeFile(path.join(root, 'AxTable', 'ContosoRentHeader.xml'), tableXml);
    return path.join(root, 'AxMenuItemDisplay', 'ContosoRentMI.xml');
  }

  it('names the exact modify-property call when the table has no FormRef', async () => {
    const hint = await menuItemFormRefHint(await model('<AxTable>\n\t<Name>ContosoRentHeader</Name>\n</AxTable>'));
    expect(hint).toContain('objectName="ContosoRentHeader"');
    expect(hint).toContain('propertyPath:"FormRef", propertyValue:"ContosoRentMI"');
    expect(hint).toContain('Nothing was written');
  });

  it('is silent when FormRef is set, or the table is not in the model', async () => {
    expect(await menuItemFormRefHint(await model('<AxTable>\n\t<FormRef>Other</FormRef>\n</AxTable>'))).toBe('');
    const mi = await model('<AxTable/>');
    await fs.rm(path.join(path.dirname(path.dirname(mi)), 'AxTable', 'ContosoRentHeader.xml'));
    expect(await menuItemFormRefHint(mi)).toBe('');
  });
});

describe('add-relation on a field whose EDT has a relation', () => {
  const table = (extra: string) =>
    '<AxTable>\n\t<Name>ContosoRentHeader</Name>\n\t<Fields>\n\t\t<AxTableField xmlns=""\n\t\t\ti:type="AxTableFieldString">\n' +
    `\t\t\t<Name>CustAccount</Name>\n\t\t\t<ExtendedDataType>CustAccount</ExtendedDataType>\n${extra}\t\t</AxTableField>\n\t</Fields>\n</AxTable>\n`;

  it('writes IgnoreEDTRelation=Yes once and says so', async () => {
    const { ignoreEdtRelationOnConstrainedFields } = await import('../../src/tools/write/relationEdtIgnore');
    const f = path.join(await tmp(), 'ContosoRentHeader.xml');
    await fs.writeFile(f, table(''));
    const note = await ignoreEdtRelationOnConstrainedFields(f, ['CustAccount'], {});
    expect(note).toContain('CustAccount');
    expect(await fs.readFile(f, 'utf-8')).toContain('<IgnoreEDTRelation>Yes</IgnoreEDTRelation>');
    expect(await ignoreEdtRelationOnConstrainedFields(f, ['CustAccount'], {})).toBe('');
  });
});
