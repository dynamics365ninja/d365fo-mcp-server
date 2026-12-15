/**
 * add-data-source on a form extension whose base form takes its data sources
 * from a query (<DataSourceQuery>, every list page).
 *
 * The form data source the bridge used to write there builds, and the form then
 * fails when it opens: "The required QueryBuildDataSource was not found in the
 * associated query of FormDataSource …". It is refused before anything is
 * written; a base form that cannot be read is written as before, with a warning.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { d365foFileTool } from '../../src/tools/d365foFile';
import { formDataSourceQuery } from '../../src/tools/write/formDataSourceQueryGate';
import type { XppServerContext } from '../../src/types/context';
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';

const { mockBridgeAddDataSource, baseForms, otherPackages } = vi.hoisted(() => ({
  mockBridgeAddDataSource: vi.fn(),
  /** Base forms findBaseFormXml finds (index, or the configured model). */
  baseForms: {} as Record<string, string>,
  /** Base forms only on disk in another package's AxForm folder, by path. */
  otherPackages: {} as Record<string, string>,
}));

vi.mock('../../src/bridge/bridgeAdapter', async (orig) => {
  const actual = await orig<typeof import('../../src/bridge/bridgeAdapter')>();
  return {
    ...actual,
    bridgeAddDataSource: mockBridgeAddDataSource,
    bridgeRefreshProvider: vi.fn(async () => ({ success: true, elapsedMs: 1 })),
    bridgeValidateAfterWrite: vi.fn(async () => null),
  };
});

vi.mock('../../src/utils/baseObjectXml', async (orig) => {
  const actual = await orig<typeof import('../../src/utils/baseObjectXml')>();
  return {
    ...actual,
    findBaseFormXml: vi.fn(async (name: string) => baseForms[name] ?? null),
  };
});

vi.mock('../../src/utils/objectFileLookup', async (orig) => {
  const actual = await orig<typeof import('../../src/utils/objectFileLookup')>();
  return {
    ...actual,
    findAotFilesInAllPackages: vi.fn(async (folder: string, match: (n: string) => boolean) =>
      Object.keys(otherPackages).filter(p => p.includes(`\\${folder}\\`) && match(p.split('\\').pop()!))),
  };
});

/** The form extension on disk before the call. */
const EXTENSION_XML = [
  '<?xml version="1.0" encoding="utf-8"?>',
  '<AxFormExtension xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V6">',
  '\t<Name>EcoResProductListPage.ContosoExt</Name>',
  '\t<ControlModifications />',
  '\t<Controls />',
  '\t<DataSourceModifications />',
  '\t<DataSourceReferences />',
  '\t<DataSources />',
  '\t<Parts />',
  '\t<PropertyModifications />',
  '</AxFormExtension>',
].join('\r\n');

/** A base form: the root data source, and optionally a DataSourceQuery before it (as list pages have). */
const baseForm = (name: string, query?: string, methods = ''): string => [
  '<?xml version="1.0" encoding="utf-8"?>',
  '<AxForm xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V6">',
  `\t<Name>${name}</Name>`,
  '\t<SourceCode>',
  '\t\t<Methods>',
  `\t\t\t<Method><Name>init</Name><Source><![CDATA[${methods}]]></Source></Method>`,
  '\t\t</Methods>',
  '\t</SourceCode>',
  ...(query === undefined ? [] : [query ? `\t<DataSourceQuery>${query}</DataSourceQuery>` : '\t<DataSourceQuery />']),
  '\t<DataSources>',
  '\t\t<AxFormDataSource xmlns="">',
  '\t\t\t<Name>EcoResProduct</Name>',
  '\t\t\t<Table>EcoResProduct</Table>',
  '\t\t</AxFormDataSource>',
  '\t</DataSources>',
  '</AxForm>',
].join('\r\n');

const { fixture, mockWriteFile, mockCopyFile } = vi.hoisted(() => ({
  fixture: { xml: '' },
  mockWriteFile: vi.fn(async () => {}),
  mockCopyFile: vi.fn(async () => {}),
}));

vi.mock('fs/promises', () => ({
  readFile: vi.fn(async (p: string) => {
    if (typeof p === 'string' && otherPackages[p]) return otherPackages[p];
    if (typeof p === 'string' && p.endsWith('.xml')) return fixture.xml;
    throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
  }),
  writeFile: mockWriteFile,
  mkdir: vi.fn(async () => {}),
  access: vi.fn(async () => {}),
  stat: vi.fn(async () => ({ isFile: () => true, isDirectory: () => false, size: 100 })),
  readdir: vi.fn(async () => []),
  copyFile: mockCopyFile,
  rename: vi.fn(async () => {}),
  rm: vi.fn(async () => {}),
}));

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

vi.mock('../../src/utils/packageResolver', () => ({
  PackageResolver: vi.fn().mockImplementation(() => ({
    resolve: vi.fn(async (m: string) => ({ packageName: m, modelName: m, rootPath: 'K:\\PackagesLocalDirectory' })),
    resolveWithPackage: vi.fn((m: string, p: string) => ({ packageName: p, modelName: m, rootPath: 'K:\\PackagesLocalDirectory' })),
  })),
}));

vi.mock('../../src/utils/modelClassifier', () => ({
  registerCustomModel: vi.fn(),
  resolveObjectPrefix: vi.fn(() => ''),
  applyObjectPrefix: vi.fn((name: string) => name),
  resolveRegularObjectPrefixToken: vi.fn(() => ''),
  getObjectSuffix: vi.fn(() => ''),
  applyObjectSuffix: vi.fn((name: string) => name),
  isCustomModel: vi.fn(() => true),
  isStandardModel: vi.fn(() => false),
}));

const filePathFor = (extension: string) =>
  `K:\\PackagesLocalDirectory\\ContosoExt\\ContosoExt\\AxFormExtension\\${extension}.xml`;

const addDataSource = (extension: string, params: Record<string, unknown> = {}): CallToolRequest => ({
  method: 'tools/call',
  params: {
    name: 'd365fo_file',
    arguments: {
      action: 'modify', objectType: 'form-extension', objectName: extension, operation: 'add-data-source',
      filePath: filePathFor(extension), dataSourceName: 'InventTable', dataSourceTable: 'InventTable',
      joinSource: 'EcoResProduct', linkType: 'ExistJoin', createBackup: true, ...params,
    },
  },
});

const buildContext = (): XppServerContext => {
  const stmt = { all: vi.fn(() => []), get: vi.fn(() => undefined), run: vi.fn() };
  return {
    symbolIndex: {
      searchSymbols: vi.fn(() => []),
      getSymbolByName: vi.fn(() => undefined),
      getCustomModels: vi.fn(() => ['ContosoExt']),
      db: { prepare: vi.fn(() => stmt) },
      getReadDb: vi.fn(function (this: any) { return this.db; }),
    } as any,
    parser: {} as any,
    cache: {} as any,
    workspaceScanner: {} as any,
    hybridSearch: {} as any,
    bridge: { isReady: true, metadataAvailable: true } as any,
  };
};

const textOf = (r: any): string => r.content.map((c: any) => c.text).join('\n');

beforeEach(() => {
  fixture.xml = EXTENSION_XML;
  for (const k of Object.keys(baseForms)) delete baseForms[k];
  for (const k of Object.keys(otherPackages)) delete otherPackages[k];
  baseForms.EcoResProductListPage = baseForm('EcoResProductListPage', 'EcoResProductListPage');
  baseForms.EcoResProductDetailsExtended = baseForm('EcoResProductDetailsExtended');
  baseForms.EcoResProductVariants = baseForm('EcoResProductVariants', '');
  mockWriteFile.mockClear();
  mockCopyFile.mockClear();
  mockBridgeAddDataSource.mockReset();
  mockBridgeAddDataSource.mockResolvedValue({
    success: true, message: "DataSource 'InventTable' added via IMetaFormExtensionProvider.Update",
  });
});

describe('add-data-source on a form extension — base form DataSourceQuery', () => {
  it('is refused on a query-backed base form, and nothing is written, backed up or registered', async () => {
    const r = await d365foFileTool(addDataSource('EcoResProductListPage.ContosoExt'), buildContext());

    expect(r.isError).toBe(true);
    const text = textOf(r);
    expect(text).toContain('⛔ add-data-source blocked');
    expect(text).toContain('query "EcoResProductListPage"');
    expect(text).toContain('query extension "EcoResProductListPage.<Suffix>" (AxQuerySimpleExtension)');
    expect(text).toContain('Parent = "EcoResProduct"');
    expect(text).toContain('JoinMode');
    expect(text).toContain('Enabled');
    expect(text).toContain('DataSource="InventTable"');
    expect(text).toMatch(/enable or disable it at runtime/);
    expect(text).toMatch(/Nothing was written\.$/);

    // The extension file is untouched byte for byte: no bridge write, no XML write,
    // no backup copy, no .rnrproj write.
    expect(mockBridgeAddDataSource).not.toHaveBeenCalled();
    expect(mockWriteFile).not.toHaveBeenCalled();
    expect(mockCopyFile).not.toHaveBeenCalled();
    expect(fixture.xml).toBe(EXTENSION_XML);
  });

  it('finds a Microsoft base form in another package when the index has none (no local index)', async () => {
    // findBaseFormXml looks in the configured model only when the index has no row:
    // a dev VM with no local index answered "could not be read" and wrote it.
    delete baseForms.EcoResProductListPage;
    otherPackages['C:\\AosService\\PackagesLocalDirectory\\ApplicationSuite\\Foundation\\AxForm\\EcoResProductListPage.xml'] =
      baseForm('EcoResProductListPage', 'EcoResProductListPage');
    const r = await d365foFileTool(addDataSource('EcoResProductListPage.ContosoExt'), buildContext());
    expect(r.isError).toBe(true);
    expect(textOf(r)).toContain('query "EcoResProductListPage"');
    expect(mockBridgeAddDataSource).not.toHaveBeenCalled();
    expect(mockWriteFile).not.toHaveBeenCalled();
  });

  it('takes the base form from baseFormName when the extension is not named after it', async () => {
    const r = await d365foFileTool(
      addDataSource('ContosoProductListExtension', { baseFormName: 'EcoResProductListPage' }), buildContext());
    expect(r.isError).toBe(true);
    expect(textOf(r)).toContain('base form "EcoResProductListPage"');
    expect(mockBridgeAddDataSource).not.toHaveBeenCalled();
  });

  it('still writes the data source on a base form without DataSourceQuery', async () => {
    const r = await d365foFileTool(addDataSource('EcoResProductDetailsExtended.ContosoExt'), buildContext());
    expect(r.isError, textOf(r)).toBeFalsy();
    expect(mockBridgeAddDataSource).toHaveBeenCalledTimes(1);
    expect(textOf(r)).not.toContain('DataSourceQuery');
  });

  it('still writes it when the base form has an empty DataSourceQuery', async () => {
    const r = await d365foFileTool(addDataSource('EcoResProductVariants.ContosoExt'), buildContext());
    expect(r.isError, textOf(r)).toBeFalsy();
    expect(mockBridgeAddDataSource).toHaveBeenCalledTimes(1);
  });

  it('writes it with a warning when the base form cannot be read', async () => {
    const r = await d365foFileTool(addDataSource('ContosoUnknownForm.ContosoExt'), buildContext());
    expect(r.isError, textOf(r)).toBeFalsy();
    expect(mockBridgeAddDataSource).toHaveBeenCalledTimes(1);
    expect(textOf(r)).toContain('The base form "ContosoUnknownForm" could not be read');
    expect(textOf(r)).toContain('was not checked');
  });

  it('does not check a plain form: its own DataSources are edited there, query or not', async () => {
    fixture.xml = baseForm('ContosoListPage', 'ContosoListPage');
    const r = await d365foFileTool(
      addDataSource('ContosoListPage', { objectType: 'form', filePath: 'K:\\PackagesLocalDirectory\\ContosoExt\\ContosoExt\\AxForm\\ContosoListPage.xml' }),
      buildContext());
    expect(textOf(r)).not.toContain('add-data-source blocked');
    expect(mockBridgeAddDataSource).toHaveBeenCalledTimes(1);
  });
});

describe('formDataSourceQuery', () => {
  it('reads the query name', () => {
    expect(formDataSourceQuery(baseForm('F', 'EcoResProductListPage'))).toBe('EcoResProductListPage');
  });

  it('is null for a missing or empty element', () => {
    expect(formDataSourceQuery(baseForm('F'))).toBeNull();
    expect(formDataSourceQuery(baseForm('F', ''))).toBeNull();
    expect(formDataSourceQuery(baseForm('F').replace('<Name>F</Name>', '<Name>F</Name><DataSourceQuery>  </DataSourceQuery>'))).toBeNull();
  });

  it('ignores markup in X++ method source', () => {
    const xml = baseForm('F', undefined, 'str s = "<DataSourceQuery>SalesTableListPage</DataSourceQuery>";');
    expect(formDataSourceQuery(xml)).toBeNull();
  });
});
