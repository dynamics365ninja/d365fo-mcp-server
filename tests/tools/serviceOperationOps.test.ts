/**
 * add-service-operation and remove-service-operation through the modify surface:
 * the published schema, the dispatch gate and the reply. The XML logic is tested
 * where it lives (serviceXml.test.ts).
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { modifyD365FileTool } from '../../src/tools/write/modifyD365File';
import { canBridgeModify } from '../../src/bridge/bridgeAdapter';
import { getRequiredParams } from '../../src/tools/specs/d365foFileOpSpecs';
import { d365foFileTool } from '../../src/server/toolSchemas/d365foFile';
import { buildAxServiceXml } from '../../src/tools/xml/serviceXml';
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

const PATH = 'K:\\PackagesLocalDirectory\\ContosoExt\\ContosoExt\\AxService\\ContosoRentService.xml';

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

async function modify(operation: string, params: Record<string, unknown>) {
  const result: any = await modifyD365FileTool({
    method: 'tools/call',
    params: {
      name: 'modify_d365fo_file',
      arguments: { objectType: 'service', objectName: 'ContosoRentService', filePath: PATH, operation, ...params },
    },
  } as any, context());
  return { isError: !!result.isError, text: result.content.map((c: any) => c.text ?? '').join('\n') as string };
}

const written = () => mockWriteFile.mock.calls.map(c => String(c[1])).find(xml => xml.includes('<AxService '));

beforeEach(() => {
  mockWriteFile.mockClear();
  file.xml = buildAxServiceXml('ContosoRentService', { operations: ['getEquipment'] });
});

describe('service operations through d365fo_file modify', () => {
  it.each(['add-service-operation', 'remove-service-operation'])('%s is published, needs operationName and clears the gate', op => {
    expect((d365foFileTool.inputSchema.properties as any).operation.enum).toContain(op);
    expect(getRequiredParams(op)).toEqual(['operationName']);
    expect(canBridgeModify('service', op)).toBe(true);
  });

  it('adds an operation that calls another method, and credits the XML writer', async () => {
    const r = await modify('add-service-operation', { operationName: 'create', methodName: 'createRental' });
    expect(r.isError, r.text).toBe(false);
    expect(r.text).not.toMatch(/IMetadataProvider/);
    expect(written()).toContain('<Name>create</Name>');
    expect(written()).toContain('<Method>createRental</Method>');
    expect(written()).toContain('<Name>getEquipment</Name>');
  });

  it('a name that is there with the same method writes nothing and succeeds', async () => {
    const r = await modify('add-service-operation', { operationName: 'GetEquipment' });
    expect(r.isError, r.text).toBe(false);
    expect(written()).toBeUndefined();
  });

  it('a name that is there with another method is refused, not reported as done', async () => {
    const r = await modify('add-service-operation', { operationName: 'getEquipment', methodName: 'findEquipment' });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("calls method 'getEquipment', not 'findEquipment'");
    expect(written()).toBeUndefined();
  });

  it('removes an operation; a name that is not there lists those that are', async () => {
    const missing = await modify('remove-service-operation', { operationName: 'create' });
    expect(missing.isError).toBe(true);
    expect(missing.text).toContain('getEquipment');
    const r = await modify('remove-service-operation', { operationName: 'getEquipment' });
    expect(r.isError, r.text).toBe(false);
    expect(written()).toContain('<ServiceOperations />');
  });

  it('an operation of another kind on a service is refused', async () => {
    const r = await modify('add-field', { fieldName: 'Foo', fieldType: 'Name' });
    expect(r.isError).toBe(true);
    expect(written()).toBeUndefined();
  });
});
