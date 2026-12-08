/** add-query-field through the modify dispatcher (the writer itself is covered in queryFieldOps.test.ts). */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { modifyD365FileTool } from '../../src/tools/write/modifyD365File';
import type { XppServerContext } from '../../src/types/context';
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';

vi.mock('../../src/bridge/bridgeAdapter', async (orig) => {
  const actual = await orig<typeof import('../../src/bridge/bridgeAdapter')>();
  return { ...actual, bridgeValidateAfterWrite: vi.fn(async () => null) };
});

const QUERY_XML = [
  '<?xml version="1.0" encoding="utf-8"?>',
  '<AxQuery xmlns:i="http://www.w3.org/2001/XMLSchema-instance">',
  '	<Name>ContosoQuery</Name>',
  '	<QueryType>Union</QueryType>',
  '	<DataSources>',
  ...['BranchA:MyTableA', 'BranchB:MyTableB'].flatMap(x => { const [n, t] = x.split(':'); return [
    '		<AxQuerySimpleRootDataSource>', '			<Name>' + n + '</Name>', '			<Table>' + t + '</Table>',
    '			<Fields>', '				<AxQuerySimpleDataSourceField>', '					<Name>MyField</Name>',
    '					<Field>MyField</Field>', '				</AxQuerySimpleDataSourceField>', '			</Fields>',
    '		</AxQuerySimpleRootDataSource>']; }),
  '	</DataSources>',
  '</AxQuery>',
].join('\n');

const { mockWriteFile, currentXml } = vi.hoisted(() => ({
  mockWriteFile: vi.fn(async () => {}),
  currentXml: { value: '' },
}));

vi.mock('fs/promises', () => ({
  readFile: vi.fn(async (p: string) => {
    if (typeof p === 'string' && p.endsWith('.xml')) return currentXml.value;
    if (typeof p === 'string' && p.endsWith('.rnrproj')) return `<Project><ItemGroup></ItemGroup></Project>`;
    throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
  }),
  writeFile: mockWriteFile,
  mkdir: vi.fn(async () => {}),
  access: vi.fn(async () => {}),
  stat: vi.fn(async () => ({ isFile: () => true, isDirectory: () => false })),
  readdir: vi.fn(async () => []),
  copyFile: vi.fn(async () => {}),
  // Direct-XML writes go through writeFileAtomic: a temp sibling written with
  // writeFile, then renamed over the target.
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
  getObjectSuffix: vi.fn(() => ''),
  applyObjectSuffix: vi.fn((name: string) => name),
  isCustomModel: vi.fn(() => true),
  isStandardModel: vi.fn(() => false),
}));

const FILE_PATH = 'K:\\PackagesLocalDirectory\\MyPackage\\MyModel\\AxDataEntityView\\ConDemoEntity.xml';

const req = (args: Record<string, unknown>): CallToolRequest => ({
  method: 'tools/call',
  params: {
    name: 'modify_d365fo_file',
    arguments: { objectType: 'query', objectName: 'ContosoQuery', filePath: FILE_PATH, ...args },
  },
});

const buildContext = (): XppServerContext => {
  const stmt = { all: vi.fn(() => []), get: vi.fn(() => undefined), run: vi.fn() };
  return {
    symbolIndex: {
      searchSymbols: vi.fn(() => []),
      getSymbolByName: vi.fn(() => undefined),
      getCustomModels: vi.fn(() => ['MyModel']),
      db: { prepare: vi.fn(() => stmt) },
      getReadDb: vi.fn(function (this: any) { return this.db; }),
    } as any,
    parser: {} as any,
    cache: { get: vi.fn(async () => null), set: vi.fn(async () => {}), generateSearchKey: vi.fn((q: string) => `k:${q}`) } as any,
    workspaceScanner: {} as any,
    hybridSearch: {} as any,
    bridge: { isReady: true, metadataAvailable: true } as any,
  };
};

const written = (): string | undefined => {
  const call = mockWriteFile.mock.calls.find((c: any[]) => typeof c[1] === 'string' && c[1].includes('<AxQuery'));
  return call ? (call[1] as string) : undefined;
};

describe('add-query-field via the modify surface', () => {
  let ctx: XppServerContext;
  beforeEach(() => { ctx = buildContext(); currentXml.value = QUERY_XML; mockWriteFile.mockClear(); });

  it('adds the field to every data source in dataSources[] in one call', async () => {
    const result = await modifyD365FileTool(
      req({ operation: 'add-query-field', dataSources: ['BranchA', 'BranchB'], fieldName: 'NewField' }), ctx);
    expect(result.isError).toBeFalsy();
    expect((written() ?? '').match(/<Field>NewField<\/Field>/g)).toHaveLength(2);
  });

  it('accepts a single dataSource and reports a skip when the field is already there', async () => {
    const result = await modifyD365FileTool(
      req({ operation: 'add-query-field', dataSource: 'BranchA', fieldName: 'MyField' }), ctx);
    expect(result.isError).toBeFalsy();
    expect(written()).toBeUndefined();
    expect(result.content[0].text as string).toMatch(/already selected/);
  });

  it('names the available data sources for an unknown one', async () => {
    const result = await modifyD365FileTool(
      req({ operation: 'add-query-field', dataSource: 'Nope', fieldName: 'NewField' }), ctx);
    expect(result.isError).toBe(true);
    expect(result.content[0].text as string).toContain('BranchA');
    expect(written()).toBeUndefined();
  });
});
