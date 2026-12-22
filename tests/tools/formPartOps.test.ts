/**
 * add-part through the d365fo_file modify surface: the published schema, the dispatch gate and the
 * reply, on a form and on a form extension. The XML shapes are tested in formPartReferenceXml.test.ts.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { modifyD365FileTool } from '../../src/tools/write/modifyD365File';
import { canBridgeModify } from '../../src/bridge/bridgeAdapter';
import { getRequiredParams } from '../../src/tools/specs/d365foFileOpSpecs';
import { d365foFileTool } from '../../src/server/toolSchemas/d365foFile';
import type { XppServerContext } from '../../src/types/context';

vi.mock('../../src/bridge/bridgeAdapter', async (orig) => {
  const actual = await orig<typeof import('../../src/bridge/bridgeAdapter')>();
  return { ...actual, bridgeValidateAfterWrite: vi.fn(async () => null) };
});

const { mockWriteFile, file } = vi.hoisted(() => ({
  mockWriteFile: vi.fn(async (..._args: unknown[]) => {}),
  file: { xml: '' },
}));

vi.mock('fs/promises', () => {
  const fsMock = {
    readFile: vi.fn(async (p: string) => {
      if (String(p).endsWith('.xml')) return file.xml;
      if (String(p).endsWith('.rnrproj')) return '<Project><ItemGroup></ItemGroup></Project>';
      throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    }),
    writeFile: mockWriteFile,
    mkdir: vi.fn(async () => {}),
    access: vi.fn(async () => {}),
    stat: vi.fn(async () => ({ isFile: () => true, isDirectory: () => false, size: 10 })),
    readdir: vi.fn(async () => []),
    copyFile: vi.fn(async () => {}),
    rename: vi.fn(async () => {}),
    rm: vi.fn(async () => {}),
  };
  return { ...fsMock, default: fsMock };
});

vi.mock('../../src/utils/configManager', () => ({
  getConfigManager: vi.fn(() => ({
    ensureLoaded: vi.fn(async () => {}),
    getPackagePath: vi.fn(() => 'K:\\PackagesLocalDirectory'),
    getModelName: vi.fn(() => 'ContosoExt'),
    getWriteAnchorModel: vi.fn(() => 'ContosoExt'),
    getToolProjectSwitch: vi.fn(() => null),
    getPackageNameFromWorkspacePath: vi.fn(() => 'ContosoExt'),
    getProjectPath: vi.fn(async () => null),
    getSolutionPath: vi.fn(async () => null),
    getDevEnvironmentType: vi.fn(async () => 'traditional'),
    getCustomPackagesPath: vi.fn(async () => null),
    getMicrosoftPackagesPath: vi.fn(async () => null),
  })),
  fallbackPackagePath: vi.fn(() => 'C:\\AosService\\PackagesLocalDirectory'),
  extractModelFromFilePath: vi.fn(() => null),
}));

const FORM = [
  '<?xml version="1.0" encoding="utf-8"?>',
  '<AxForm xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V6">',
  '\t<Name>ContosoRentTable</Name>',
  '\t<SourceCode>',
  '\t\t<Methods xmlns="" />',
  '\t\t<DataControls xmlns="" />',
  '\t</SourceCode>',
  '\t<DataSources>',
  '\t\t<AxFormDataSource xmlns="">',
  '\t\t\t<Name>ContosoRentTable</Name>',
  '\t\t\t<Table>ContosoRentTable</Table>',
  '\t\t\t<Fields />',
  '\t\t</AxFormDataSource>',
  '\t</DataSources>',
  '\t<Design />',
  '\t<Parts>',
  '\t\t<AxFormPartReference xmlns="">',
  '\t\t\t<Name>ContosoRentStatistics</Name>',
  '\t\t\t<DataSource>ContosoRentTable</DataSource>',
  '\t\t\t<ElementPosition>1073741823</ElementPosition>',
  '\t\t\t<MenuItemName>ContosoRentStatistics</MenuItemName>',
  '\t\t</AxFormPartReference>',
  '\t</Parts>',
  '</AxForm>',
].join('\r\n');

const EXTENSION = [
  '<?xml version="1.0" encoding="utf-8"?>',
  '<AxFormExtension xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V6">',
  '\t<Name>CustTable.ContosoExt</Name>',
  '\t<ControlModifications />',
  '\t<Controls />',
  '\t<DataSourceModifications />',
  '\t<DataSourceReferences />',
  '\t<DataSources />',
  '\t<Parts />',
  '\t<PropertyModifications />',
  '</AxFormExtension>',
].join('\r\n');

const FORM_PATH = 'K:\\PackagesLocalDirectory\\ContosoExt\\ContosoExt\\AxForm\\ContosoRentTable.xml';
const EXT_PATH = 'K:\\PackagesLocalDirectory\\ContosoExt\\ContosoExt\\AxFormExtension\\CustTable.ContosoExt.xml';

const context = (): XppServerContext => ({
  symbolIndex: {
    searchSymbols: vi.fn(() => []),
    getSymbolByName: vi.fn(() => undefined),
    getCustomModels: vi.fn(() => ['ContosoExt']),
    db: { prepare: vi.fn(() => ({ all: vi.fn(() => []), get: vi.fn(() => undefined), run: vi.fn() })) },
    getReadDb: vi.fn(function (this: any) { return this.db; }),
  } as any,
  parser: {} as any,
  workspaceScanner: {} as any,
  hybridSearch: {} as any,
  bridge: { isReady: true, metadataAvailable: true } as any,
});

async function modify(objectType: string, objectName: string, filePath: string, params: Record<string, unknown>) {
  const result: any = await modifyD365FileTool({
    method: 'tools/call',
    params: { name: 'modify_d365fo_file', arguments: { objectType, objectName, filePath, operation: 'add-part', ...params } },
  } as any, context());
  return { isError: !!result.isError, text: result.content.map((c: any) => c.text ?? '').join('\n') as string };
}
const onForm = (params: Record<string, unknown>) => modify('form', 'ContosoRentTable', FORM_PATH, params);
const onExtension = (params: Record<string, unknown>) => modify('form-extension', 'CustTable.ContosoExt', EXT_PATH, params);

const written = () => mockWriteFile.mock.calls.map(c => String(c[1])).find(xml => xml.includes('<Parts'));

beforeEach(() => {
  mockWriteFile.mockClear();
  file.xml = FORM;
});

describe('add-part through d365fo_file modify', () => {
  it('is published, needs partName and clears the gate for forms and form extensions', () => {
    expect((d365foFileTool.inputSchema.properties as any).operation.enum).toContain('add-part');
    expect(getRequiredParams('add-part')).toEqual(['partName']);
    expect(canBridgeModify('form', 'add-part')).toBe(true);
    expect(canBridgeModify('form-extension', 'add-part')).toBe(true);
  });

  it('adds a FactBox to a form after the parts it has, and credits the XML writer', async () => {
    const r = await onForm({ partName: 'ContosoRentFactBox', dataSource: 'ContosoRentTable', isLinked: 'Yes' });
    expect(r.isError, r.text).toBe(false);
    expect(r.text).not.toMatch(/IMetadataProvider/);
    expect(r.text).toContain("Part 'ContosoRentFactBox'");
    const xml = written()!;
    expect(xml).toContain('<MenuItemName>ContosoRentFactBox</MenuItemName>');
    expect(xml.indexOf('ContosoRentStatistics')).toBeLessThan(xml.indexOf('ContosoRentFactBox'));
    expect(xml).toContain('\r\n'); // the file's CRLF is kept
  });

  it('refuses a data source the form does not have, and writes nothing', async () => {
    const r = await onForm({ partName: 'ContosoRentFactBox', dataSource: 'CustTable' });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("no data source 'CustTable'");
    expect(written()).toBeUndefined();
  });

  it('a part that is there with the same menu item writes nothing and succeeds', async () => {
    const r = await onForm({ partName: 'contosorentstatistics' });
    expect(r.isError, r.text).toBe(false);
    expect(written()).toBeUndefined();
  });

  it('adds a part to a form extension after a part of the base form', async () => {
    file.xml = EXTENSION;
    const r = await onExtension({ partName: 'ContosoRentFactBox', dataSource: 'CustTable', previousSibling: 'CustStatisticsStatistics' });
    expect(r.isError, r.text).toBe(false);
    const xml = written()!;
    expect(xml).toContain('<AxFormExtensionPartReference xmlns="">');
    expect(xml).toContain('<PositionType>AfterItem</PositionType>');
    expect(xml).toContain('<PreviousSibling>CustStatisticsStatistics</PreviousSibling>');
    expect(xml).toMatch(/<\/Parts>\r\n\t<PropertyModifications \/>/);
  });

  it('is refused on another object type', async () => {
    const r = await modify('table', 'ContosoRentTable', FORM_PATH.replace('AxForm', 'AxTable'), { partName: 'ContosoRentFactBox' });
    expect(r.isError).toBe(true);
    expect(written()).toBeUndefined();
  });
});
