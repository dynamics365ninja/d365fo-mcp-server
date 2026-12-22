/**
 * modify-field on a DATA-ENTITY edits the mapped field in the file. The bridge's ModifyField only
 * looks up tables and failed with "Table or table-extension '<entity>' not found".
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { modifyD365FileTool } from '../../src/tools/write/modifyD365File';
import type { XppServerContext } from '../../src/types/context';
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';

const { mockBridgeAddField, mockBridgeModifyField } = vi.hoisted(() => ({ mockBridgeAddField: vi.fn(), mockBridgeModifyField: vi.fn() }));

vi.mock('../../src/bridge/bridgeAdapter', async (orig) => {
  const actual = await orig<typeof import('../../src/bridge/bridgeAdapter')>();
  return {
    ...actual,
    bridgeAddField: mockBridgeAddField,
    bridgeModifyField: mockBridgeModifyField,
    bridgeRefreshProvider: vi.fn(async () => ({ success: true, elapsedMs: 1 })),
    bridgeValidateAfterWrite: vi.fn(async () => null),
  };
});
const { fixture, mockWriteFile } = vi.hoisted(() => ({
  fixture: { xml: '' },
  mockWriteFile: vi.fn(async (..._args: any[]) => {}),
}));

vi.mock('fs/promises', () => ({
  readFile: vi.fn(async (p: string) => {
    if (typeof p === 'string' && p.endsWith('.xml')) return fixture.xml;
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
    getModelName: vi.fn(() => 'MyModel'),
    getWriteAnchorModel: vi.fn(() => 'MyModel'),
    getToolProjectSwitch: vi.fn(() => null),
    getPackageNameFromWorkspacePath: vi.fn(() => 'MyPackage'),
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

const buildContext = (): XppServerContext => {
  const stmt = { all: vi.fn(() => []), get: vi.fn(() => undefined), run: vi.fn() };
  return {
    symbolIndex: {
      searchSymbols: vi.fn(() => []),
      getSymbolByName: vi.fn(() => undefined),
      getCustomModels: vi.fn(() => ['MyModel']),
      db: { prepare: vi.fn((..._args: any[]) => stmt) },
      getReadDb: vi.fn(function (this: any) { return this.db; }),
    } as any,
    parser: {} as any,
    workspaceScanner: {} as any,
    hybridSearch: {} as any,
    bridge: { isReady: true, metadataAvailable: true } as any,
  };
};

const textOf = (r: any): string => r.content.map((c: any) => c.text).join('\n');

const FILE_PATH = 'K:\\PackagesLocalDirectory\\MyPackage\\MyModel\\AxDataEntityView\\ContosoMyEntity.xml';

const ENTITY_XML = [
  '<?xml version="1.0" encoding="utf-8"?>',
  '<AxDataEntityView xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V6">',
  '\t<Name>ContosoMyEntity</Name>',
  '\t<Label>@MyModel:EntityLabel</Label>',
  '\t<Fields>',
  '\t\t<AxDataEntityViewField xmlns=""',
  '\t\t\ti:type="AxDataEntityViewMappedField">',
  '\t\t\t<Name>ContosoDateField</Name>',
  '\t\t\t<Label>@MyModel:OldLabel</Label>',
  '\t\t\t<DataField>ContosoDate</DataField>',
  '\t\t\t<DataSource>ContosoTable</DataSource>',
  '\t\t</AxDataEntityViewField>',
  '\t\t<AxDataEntityViewField xmlns=""',
  '\t\t\ti:type="AxDataEntityViewMappedField">',
  '\t\t\t<Name>Other</Name>',
  '\t\t\t<Label>@MyModel:Keep</Label>',
  '\t\t\t<DataField>Other</DataField>',
  '\t\t\t<DataSource>ContosoTable</DataSource>',
  '\t\t</AxDataEntityViewField>',
  '\t</Fields>',
  '</AxDataEntityView>',
].join('\r\n');

const call = (params: Record<string, unknown>): CallToolRequest => ({
  method: 'tools/call',
  params: {
    name: 'modify_d365fo_file',
    arguments: { objectType: 'data-entity', objectName: 'ContosoMyEntity', operation: 'modify-field', filePath: FILE_PATH, ...params },
  },
});

const writtenXml = (): string | undefined =>
  mockWriteFile.mock.calls.find((c: any[]) => typeof c[1] === 'string' && c[1].includes('<AxDataEntityView '))?.[1] as string | undefined;

beforeEach(() => {
  fixture.xml = ENTITY_XML;
  mockWriteFile.mockClear();
  mockBridgeAddField.mockReset();
  mockBridgeModifyField.mockReset();
});

describe('modify-field on a data-entity', () => {
  it('replaces a label without calling the bridge, touching only that field', async () => {
    const r = await modifyD365FileTool(call({ fieldName: 'ContosoDateField', fieldLabel: '@MyModel:NewLabel' }), buildContext());
    expect(r.isError, textOf(r)).toBeFalsy();
    expect(mockBridgeModifyField).not.toHaveBeenCalled();
    expect(writtenXml()).toBe(ENTITY_XML.replace('@MyModel:OldLabel', '@MyModel:NewLabel'));
  });

  it('clears the label with an empty fieldLabel', async () => {
    const r = await modifyD365FileTool(call({ fieldName: 'ContosoDateField', fieldLabel: '' }), buildContext());
    expect(r.isError, textOf(r)).toBeFalsy();
    expect(mockBridgeModifyField).not.toHaveBeenCalled();
    const xml = writtenXml()!;
    expect(xml).toBe(ENTITY_XML.replace('\r\n\t\t\t<Label>@MyModel:OldLabel</Label>', ''));
    expect(xml).toContain('<Label>@MyModel:EntityLabel</Label>');
    expect(xml).toContain('<Label>@MyModel:Keep</Label>');
  });

  it('inserts Mandatory after the label', async () => {
    await modifyD365FileTool(call({ fieldName: 'Other', fieldMandatory: true }), buildContext());
    expect(writtenXml()).toMatch(/<Label>@MyModel:Keep<\/Label>\r\n\t\t\t<Mandatory>Yes<\/Mandatory>\r\n\t\t\t<DataField>Other/);
  });

  it('reports an unknown field', async () => {
    const r = await modifyD365FileTool(call({ fieldName: 'Nope', fieldLabel: '@MyModel:X' }), buildContext());
    expect(r.isError).toBe(true);
    expect(textOf(r)).toContain("the entity has no field 'Nope'");
    expect(writtenXml()).toBeUndefined();
  });

  it('refuses a type change and names the remove-field + add-field workaround', async () => {
    const r = await modifyD365FileTool(call({ fieldName: 'Other', fieldType: 'SomeEdt' }), buildContext());
    expect(r.isError).toBe(true);
    expect(textOf(r)).toContain('fieldType');
    expect(textOf(r)).toContain('remove-field and add-field');
    expect(writtenXml()).toBeUndefined();
  });
});

describe('modify-field on a data-entity: blank and single-line input', () => {
  it('treats a whitespace-only label as a clear', async () => {
    await modifyD365FileTool(call({ fieldName: 'ContosoDateField', fieldLabel: '  ' }), buildContext());
    expect(writtenXml()).not.toContain('OldLabel');
  });

  it('clears a label on a single-line field', async () => {
    fixture.xml = ENTITY_XML.replace('<Name>ContosoDateField</Name>\r\n\t\t\t<Label>@MyModel:OldLabel</Label>', '<Name>ContosoDateField</Name><Label>@MyModel:OldLabel</Label>');
    await modifyD365FileTool(call({ fieldName: 'ContosoDateField', fieldLabel: '' }), buildContext());
    expect(writtenXml()).not.toContain('OldLabel');
  });
});
