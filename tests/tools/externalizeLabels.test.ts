/**
 * labels(action="create", params={externalize}) — hard-coded strings of one object into labels.
 * A scratch package folder, a real in-memory index, Contoso names.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import { XppSymbolIndex } from '../../src/metadata/symbolIndex';
import { labelsTool } from '../../src/tools/labels';
import { findRawTexts } from '../../src/tools/write/externalizeLabels';

vi.mock('../../src/utils/configManager', () => ({
  getConfigManager: () => ({
    ensureLoaded: async () => {},
    getProjectPath: async () => null,
    getModelName: () => 'ContosoExt',
    getPackagePath: () => null,
    getCustomPackagesPath: async () => root,
    getDevEnvironmentType: async () => 'traditional',
    getWriteAnchorModel: () => 'ContosoExt',
    getToolProjectSwitch: () => null,
  }),
}));
vi.mock('../../src/utils/modelClassifier', async (orig) => ({
  ...(await orig<typeof import('../../src/utils/modelClassifier')>()),
  isCustomModel: (m: string) => m.startsWith('Contoso'),
}));

const TABLE = [
  '\uFEFF<?xml version="1.0" encoding="utf-8"?>',
  '<AxTable xmlns:i="http://www.w3.org/2001/XMLSchema-instance">',
  '\t<Name>ContosoRentTable</Name>',
  '\t<SourceCode>',
  '\t\t<Methods>',
  '\t\t\t<Method>',
  '\t\t\t\t<Name>validateWrite</Name>',
  '\t\t\t\t<Source><![CDATA[',
  'public boolean validateWrite()',
  '{',
  '    if (!this.RentId) return checkFailed("Rental id is missing");',
  '    info(\'not translated\');',
  '    warning("@ContosoExt:Existing");',
  '    return true;',
  '}',
  ']]></Source>',
  '\t\t\t</Method>',
  '\t\t</Methods>',
  '\t</SourceCode>',
  '\t<Label>Rental equipment</Label>',
  '\t<Fields>',
  '\t\t<AxTableField>',
  '\t\t\t<Name>RentId</Name>',
  '\t\t\t<HelpText>Rental &amp; lease id</HelpText>',
  '\t\t\t<Label>@ContosoExt:RentId</Label>',
  '\t\t</AxTableField>',
  '\t\t<AxTableField>',
  '\t\t\t<Name>Code</Name>',
  '\t\t\t<Label>Rental equipment</Label>',
  '\t\t</AxTableField>',
  '\t</Fields>',
  '</AxTable>',
].join('\r\n');

let root = '';
let index: XppSymbolIndex;
const tableFile = () => path.join(root, 'ContosoExt', 'ContosoExt', 'AxTable', 'ContosoRentTable.xml');
const txt = (lang: string) =>
  path.join(root, 'ContosoExt', 'ContosoExt', 'AxLabelFile', 'LabelResources', lang, `ContosoExt.${lang}.label.txt`);

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'externalize-'));
  await fs.mkdir(path.dirname(tableFile()), { recursive: true });
  await fs.writeFile(tableFile(), TABLE, 'utf-8');
  await fs.mkdir(path.dirname(txt('en-US')), { recursive: true });
  await fs.writeFile(txt('en-US'), 'RentId=Rental id\nRentalEquipment=Something else\n', 'utf-8');
  index = new XppSymbolIndex(':memory:', ':memory:');
  index.bulkAddLabels([
    { labelId: 'RentId', labelFileId: 'ContosoExt', model: 'ContosoExt', language: 'en-US', text: 'Rental id', filePath: txt('en-US') },
    { labelId: 'RentalEquipment', labelFileId: 'ContosoExt', model: 'ContosoExt', language: 'en-US', text: 'Something else', filePath: txt('en-US') },
    { labelId: 'RentalIdMissing', labelFileId: 'ContosoExt', model: 'ContosoExt', language: 'en-US', text: 'Rental id is missing', filePath: txt('en-US') },
  ]);
});

afterEach(async () => { index.close(); await fs.rm(root, { recursive: true, force: true }); });

const call = (params: Record<string, unknown>) => labelsTool(
  { method: 'tools/call', params: { name: 'labels', arguments: { action: 'create', params } } } as CallToolRequest,
  { symbolIndex: index } as any,
);
const out = (r: any) => r.content[0].text as string;

describe('findRawTexts', () => {
  it('finds raw label properties and double-quoted message texts, nothing else', () => {
    const found = findRawTexts(TABLE).map(t => `${t.kind}:${t.where}:${t.text}`);
    expect(found).toEqual([
      'property:Label:Rental equipment',
      'property:HelpText:Rental & lease id',
      'property:Label:Rental equipment',
      'code:checkFailed():Rental id is missing',
    ]);
  });
});

describe('findRawTexts leaves code alone', () => {
  it('skips SSRS expressions, padded message fragments and commented-out calls', () => {
    const report = [
      '<AxReport>',
      '\t<Name>ContosoRentReport</Name>',
      '\t<Caption>=Labels!@SYS7399</Caption>',
      '\t<Label>=Fields!CompanyId.Value</Label>',
      '\t<Caption>Rental date</Caption>',
      '\t<Source><![CDATA[void run() { info("Total: " + int2Str(1)); info("Rental posted");',
      '    // error("Old check");',
      '}]]></Source>',
      '</AxReport>',
    ].join('\r\n');
    expect(findRawTexts(report).map(t => `${t.kind}:${t.where}:${t.text}`)).toEqual([
      'property:Caption:Rental date',
      'code:info():Rental posted',
    ]);
  });
});

describe('labels externalize', () => {
  it('is a dry run by default: reports the plan and writes nothing', async () => {
    const text = out(await call({ externalize: tableFile() }));
    expect(text).toContain('4 occurrence(s), 3 distinct text(s). Label file: ContosoExt.');
    // The derived id is taken by another text, so the next free one is planned.
    expect(text).toContain('- "Rental equipment" (Label, Label) → create @ContosoExt:RentalEquipmentField');
    expect(text).toContain('- "Rental & lease id" (HelpText) → create @ContosoExt:RentalLeaseId');
    expect(text).toContain('- "Rental id is missing" (checkFailed()) → reuse @ContosoExt:RentalIdMissing');
    expect(text).toContain('Dry run: nothing written');
    expect(await fs.readFile(tableFile(), 'utf-8')).toBe(TABLE);
    expect(await fs.readFile(txt('en-US'), 'utf-8')).not.toContain('RentalLeaseId');
  });

  it('writes the labels and the references with dryRun=false, keeping BOM and line endings', async () => {
    const r: any = await call({ externalize: tableFile(), dryRun: false });
    expect(out(r)).toContain('Replaced 4 of 4 occurrence(s)');
    const xml = await fs.readFile(tableFile(), 'utf-8');
    expect(xml.startsWith('\uFEFF<?xml')).toBe(true);
    expect(xml).toContain('\t<Label>@ContosoExt:RentalEquipmentField</Label>\r\n');
    expect(xml).toContain('\t\t\t<Label>@ContosoExt:RentalEquipmentField</Label>\r\n');
    expect(xml).toContain('<HelpText>@ContosoExt:RentalLeaseId</HelpText>');
    expect(xml).toContain('return checkFailed("@ContosoExt:RentalIdMissing");');
    expect(xml).toContain("info('not translated');");
    expect(xml.split('\r\n').length).toBe(TABLE.split('\r\n').length);
    const en = await fs.readFile(txt('en-US'), 'utf-8');
    expect(en).toContain('RentalEquipmentField=Rental equipment');
    expect(en).toContain('RentalLeaseId=Rental & lease id');
    expect(en).toContain('RentalEquipment=Something else');
  });

  it('refuses an object of a model that is not custom', async () => {
    const std = path.join(root, 'ApplicationSuite', 'Foundation', 'AxTable', 'CustTable.xml');
    await fs.mkdir(path.dirname(std), { recursive: true });
    await fs.writeFile(std, '<AxTable><Label>Customers</Label></AxTable>');
    const r: any = await call({ externalize: std, dryRun: false });
    expect(r.isError).toBe(true);
    expect(out(r)).toContain('not a custom model');
    expect(await fs.readFile(std, 'utf-8')).toContain('<Label>Customers</Label>');
  });

  it('replaces the live call when the same call stands in a comment above it', async () => {
    const file = path.join(root, 'ContosoExt', 'ContosoExt', 'AxClass', 'ContosoRentPost.xml');
    const source = (live: string) => '<AxClass>\r\n\t<Name>ContosoRentPost</Name>\r\n\t<SourceCode><Methods><Method><Name>run</Name>' +
      '<Source><![CDATA[\r\nvoid run()\r\n{\r\n    // info("Rental posted");\r\n    /*\r\n    info("Rental posted");\r\n    */\r\n' +
      `    str url = "https://contoso.example"; info("${live}");\r\n}\r\n]]></Source></Method></Methods></SourceCode>\r\n</AxClass>`;
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, source('Rental posted'), 'utf-8');
    expect(out(await call({ externalize: file, dryRun: false }))).toContain('Replaced 1 of 1 occurrence(s)');
    expect(await fs.readFile(file, 'utf-8')).toBe(source('@ContosoExt:RentalPosted'));
  });

  it('refuses a model the workspace does not develop, also when every label exists', async () => {
    const other = path.join(root, 'ContosoCore', 'ContosoCore', 'AxTable', 'ContosoShared.xml');
    const xml = '<AxTable><Name>ContosoShared</Name><Label>Rental equipment</Label></AxTable>';
    await fs.mkdir(path.dirname(other), { recursive: true });
    await fs.writeFile(other, xml);
    index.bulkAddLabels([{
      labelId: 'Equipment', labelFileId: 'ContosoCore', model: 'ContosoCore', language: 'en-US', text: 'Rental equipment', filePath: other,
    }]);
    const r: any = await call({ externalize: other, dryRun: false, labelFileId: 'ContosoCore' });
    expect(r.isError).toBe(true);
    expect(out(r)).toContain('ContosoCore');
    expect(await fs.readFile(other, 'utf-8')).toBe(xml);
  });

  it('refuses a file outside the package folders', async () => {
    const outside = await fs.mkdtemp(path.join(os.tmpdir(), 'externalize-outside-'));
    try {
      const file = path.join(outside, 'ContosoExt', 'ContosoExt', 'AxTable', 'ContosoRentTable.xml');
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, TABLE, 'utf-8');
      const r: any = await call({ externalize: file, dryRun: false });
      expect(r.isError).toBe(true);
      expect(out(r)).toContain('outside configured D365FO package roots');
      expect(await fs.readFile(file, 'utf-8')).toBe(TABLE);
    } finally {
      await fs.rm(outside, { recursive: true, force: true });
    }
  });

  it('asks for a file or an object type', async () => {
    const r: any = await call({ externalize: 'ContosoRentTable' });
    expect(r.isError).toBe(true);
    expect(out(r)).toContain('objectType');
  });
});
