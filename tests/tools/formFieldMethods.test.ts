/**
 * Methods of a form data source FIELD ("ContosoRentHeader.RentDate.modified") through d365fo_file modify.
 *
 * remove-method refused them, add-method on one that exists sent it to the bridge (which adds, it does
 * not update, a field method), and replace-code scoped to one found nothing because its scope locator
 * split the name at the first dot. They are now updated in place, removed and scoped on the XML, and a
 * new one is written to the XML when no bridge is there. A new one with a bridge stays with the bridge.
 *
 * Harness (stateful XML mock, config and package mocks) from addFormControlMethod.test.ts.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { modifyD365FileTool } from '../../src/tools/write/modifyD365File';
import type { XppServerContext } from '../../src/types/context';
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';

// The XML mock is STATEFUL: writeFile keeps what was written and readFile hands it
// back, so the writer's read-back check sees its own write.
const { mockBridgeAddMethod, mockBridgeReplaceCode, mockWriteFile, fsState } = vi.hoisted(() => {
  const fsState = { xml: '' };
  return {
    fsState,
    mockBridgeAddMethod: vi.fn(),
    mockBridgeReplaceCode: vi.fn(),
    mockWriteFile: vi.fn(async (_p: string, content: string) => {
      if (typeof content === 'string' && content.includes('<AxForm')) fsState.xml = content;
    }),
  };
});

vi.mock('../../src/bridge/bridgeAdapter', async (orig) => {
  const actual = await orig<typeof import('../../src/bridge/bridgeAdapter')>();
  return {
    ...actual,
    bridgeAddMethod: mockBridgeAddMethod,
    bridgeReplaceCode: mockBridgeReplaceCode,
    bridgeRefreshProvider: vi.fn(async () => ({ success: true, elapsedMs: 1 })),
    bridgeValidateAfterWrite: vi.fn(async () => null),
  };
});

const MODIFIED = [
  '\t\t\t\t\t\t\t\t<Method>',
  '\t\t\t\t\t\t\t\t\t<Name>modified</Name>',
  '\t\t\t\t\t\t\t\t\t<Source><![CDATA[',
  '        public void modified()',
  '        {',
  '            super();',
  '            info("old");',
  '        }',
  '',
  ']]></Source>',
  '\t\t\t\t\t\t\t\t</Method>',
];

/** A form whose ContosoRentHeader data source lists three fields; RentDate has a modified() override. */
const FORM_XML = [
  '<?xml version="1.0" encoding="utf-8"?>',
  '<AxForm xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V6">',
  '\t<Name>ContosoRentDialog</Name>',
  '\t<SourceCode>',
  '\t\t<Methods xmlns="">',
  '\t\t\t<Method>',
  '\t\t\t\t<Name>classDeclaration</Name>',
  '\t\t\t\t<Source><![CDATA[',
  '[Form]',
  'public class ContosoRentDialog extends FormRun',
  '{',
  '}',
  ']]></Source>',
  '\t\t\t</Method>',
  '\t\t</Methods>',
  '\t\t<DataSources xmlns="">',
  '\t\t\t<DataSource>',
  '\t\t\t\t<Name>ContosoRentHeader</Name>',
  '\t\t\t\t<Methods />',
  '\t\t\t\t<Fields>',
  '\t\t\t\t\t<Field>',
  '\t\t\t\t\t\t<DataField>RentDate</DataField>',
  '\t\t\t\t\t\t<Methods>',
  ...MODIFIED,
  '\t\t\t\t\t\t</Methods>',
  '\t\t\t\t\t</Field>',
  '\t\t\t\t</Fields>',
  '\t\t\t</DataSource>',
  '\t\t</DataSources>',
  '\t\t<DataControls xmlns="" />',
  '\t\t<Members xmlns="" />',
  '\t</SourceCode>',
  '\t<DataSources>',
  '\t\t<AxFormDataSource xmlns="">',
  '\t\t\t<Name>ContosoRentHeader</Name>',
  '\t\t\t<Table>ContosoRentHeader</Table>',
  '\t\t\t<Fields>',
  '\t\t\t\t<AxFormDataSourceField>',
  '\t\t\t\t\t<DataField>RentDate</DataField>',
  '\t\t\t\t</AxFormDataSourceField>',
  '\t\t\t\t<AxFormDataSourceField>',
  '\t\t\t\t\t<DataField>RentAmount</DataField>',
  '\t\t\t\t</AxFormDataSourceField>',
  '\t\t\t\t<AxFormDataSourceField>',
  '\t\t\t\t\t<DataField>CustAccount</DataField>',
  '\t\t\t\t</AxFormDataSourceField>',
  '\t\t\t</Fields>',
  '\t\t\t<ReferencedDataSources />',
  '\t\t\t<DataSourceLinks />',
  '\t\t\t<DerivedDataSources />',
  '\t\t</AxFormDataSource>',
  '\t</DataSources>',
  '\t<Design />',
  '\t<Parts />',
  '</AxForm>',
].join('\r\n');

vi.mock('fs/promises', () => ({
  readFile: vi.fn(async (p: string) => {
    if (typeof p === 'string' && p.endsWith('.xml')) return fsState.xml;
    if (typeof p === 'string' && p.endsWith('.rnrproj')) return `<Project><ItemGroup></ItemGroup></Project>`;
    throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
  }),
  writeFile: mockWriteFile,
  mkdir: vi.fn(async () => {}),
  access: vi.fn(async () => {}),
  stat: vi.fn(async () => ({ isFile: () => true, isDirectory: () => false, size: 100 })),
  readdir: vi.fn(async () => []),
  copyFile: vi.fn(async () => {}),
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

const FILE_PATH = 'K:\\PackagesLocalDirectory\\ContosoExt\\ContosoExt\\AxForm\\ContosoRentDialog.xml';
const MODIFIED_SOURCE = '/// <summary>\n/// Recalculates the amount.\n/// </summary>\npublic void modified()\n{\n    super();\n    info("new");\n}';

const modify = (operation: string, args: Record<string, unknown>): CallToolRequest => ({
  method: 'tools/call',
  params: {
    name: 'modify_d365fo_file',
    arguments: { objectType: 'form', objectName: 'ContosoRentDialog', operation, filePath: FILE_PATH, ...args },
  },
});

const addMethod = (methodName: string, sourceCode = MODIFIED_SOURCE): CallToolRequest => ({
  method: 'tools/call',
  params: {
    name: 'modify_d365fo_file',
    arguments: {
      objectType: 'form', objectName: 'ContosoRentDialog', operation: 'add-method',
      filePath: FILE_PATH, methodName, sourceCode,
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
    workspaceScanner: {} as any,
    hybridSearch: {} as any,
    bridge: { isReady: true, metadataAvailable: true } as any,
  };
};

const textOf = (r: any): string => r.content.map((c: any) => c.text).join('\n');

beforeEach(() => {
  fsState.xml = FORM_XML;
  mockWriteFile.mockClear();
  mockBridgeAddMethod.mockReset();
  mockBridgeAddMethod.mockResolvedValue({ success: true, message: "✅ Method added via IMetaFormProvider.Update" });
  mockBridgeReplaceCode.mockReset();
  // The bridge's ReplaceInMethods reaches control overrides only: a field method is not found there.
  mockBridgeReplaceCode.mockResolvedValue({ success: false, message: 'oldCode not found' });
});


const fieldMethods = (xml: string) => (xml.match(/<Name>modified<\/Name>/g) ?? []).length;

describe('data source field methods', () => {
  it('updates one that exists in place, without the bridge', async () => {
    const r = await modifyD365FileTool(addMethod('ContosoRentHeader.RentDate.modified'), buildContext());
    expect(r.isError, textOf(r)).toBeFalsy();
    expect(mockBridgeAddMethod).not.toHaveBeenCalled();
    expect(fsState.xml).toContain('info("new");');
    expect(fsState.xml).not.toContain('info("old");');
    expect(fieldMethods(fsState.xml)).toBe(1);
  });

  it('removes one, and its <Field> holder with the last method, leaving <Fields />', async () => {
    const r = await modifyD365FileTool(modify('remove-method', { methodName: 'ContosoRentHeader.RentDate.modified' }), buildContext());
    expect(r.isError, textOf(r)).toBeFalsy();
    expect(fieldMethods(fsState.xml)).toBe(0);
    expect(fsState.xml).not.toContain('<Field>');
    expect(fsState.xml).toMatch(/<Name>ContosoRentHeader<\/Name>\r?\n\t+<Methods \/>\r?\n\t+<Fields \/>/);
  });

  it('says which field methods there are when the one named is not', async () => {
    const r = await modifyD365FileTool(modify('remove-method', { methodName: 'ContosoRentHeader.RentAmount.modified' }), buildContext());
    expect(r.isError).toBe(true);
    expect(textOf(r)).toContain('ContosoRentHeader.RentDate');
    expect(fsState.xml).toBe(FORM_XML);
  });

  it('replace-code scoped to a field method edits that method', async () => {
    const r = await modifyD365FileTool(
      modify('replace-code', { methodName: 'ContosoRentHeader.RentDate.modified', oldCode: 'info("old");', newCode: 'info("replaced");' }),
      buildContext(),
    );
    expect(r.isError, textOf(r)).toBeFalsy();
    expect(fsState.xml).toContain('info("replaced");');
  });

  it('leaves a NEW field method to the bridge when there is one', async () => {
    const r = await modifyD365FileTool(addMethod('ContosoRentHeader.RentAmount.modified'), buildContext());
    expect(r.isError, textOf(r)).toBeFalsy();
    expect(mockBridgeAddMethod).toHaveBeenCalledTimes(1);
    expect(fsState.xml).toBe(FORM_XML);
  });

  it('writes a NEW field method to the XML when there is no bridge', async () => {
    mockBridgeAddMethod.mockResolvedValue(null);
    const r = await modifyD365FileTool(addMethod('ContosoRentHeader.RentAmount.validate', 'public boolean validate()\n{\n    return super();\n}'), buildContext());
    expect(r.isError, textOf(r)).toBeFalsy();
    expect(textOf(r)).toContain("added to field 'RentAmount' of data source 'ContosoRentHeader'");
    expect(fsState.xml).toMatch(/<Field>\r?\n\t+<DataField>RentAmount<\/DataField>\r?\n\t+<Methods>\r?\n\t+<Method>\r?\n\t+<Name>validate<\/Name>/);
    expect(fieldMethods(fsState.xml)).toBe(1);
  });

  it('refuses, without a bridge, a field the data source does not list', async () => {
    mockBridgeAddMethod.mockResolvedValue(null);
    const r = await modifyD365FileTool(addMethod('ContosoRentHeader.RentAmout.modified'), buildContext());
    expect(r.isError).toBe(true);
    expect(textOf(r)).toContain("lists no field 'RentAmout'");
    expect(textOf(r)).toContain('RentAmount');
    expect(fsState.xml).toBe(FORM_XML);
  });
});
