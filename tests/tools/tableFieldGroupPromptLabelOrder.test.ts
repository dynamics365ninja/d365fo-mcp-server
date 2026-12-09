/**
 * fieldGroupPrompt refusals ("nothing was written") must not leave a label behind.
 *
 * The raw-text → label auto-resolve in modifyD365File runs before the operation is dispatched, so a
 * refusal that comes later (a base-table field of a table extension, a view, add-field-modification)
 * would already have created the label. Driven end to end through modifyD365FileTool.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { modifyD365FileTool } from '../../src/tools/write/modifyD365File';
import type { XppServerContext } from '../../src/types/context';
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';

vi.mock('../../src/bridge/bridgeAdapter', async (orig) => {
  const actual = await orig<typeof import('../../src/bridge/bridgeAdapter')>();
  return { ...actual, bridgeValidateAfterWrite: vi.fn(async () => null) };
});

const { mockResolveLabel } = vi.hoisted(() => ({
  mockResolveLabel: vi.fn(async (): Promise<unknown> => ({ ref: '@ContosoExt:Created', note: 'label created' })),
}));

vi.mock('../../src/tools/write/createLabel', async (orig) => {
  const actual = await orig<typeof import('../../src/tools/write/createLabel')>();
  return { ...actual, resolveOrCreateLabelRef: mockResolveLabel };
});

const { mockWriteFile, files } = vi.hoisted(() => ({
  mockWriteFile: vi.fn(async () => {}),
  files: { value: {} as Record<string, string> },
}));

vi.mock('fs/promises', () => {
  const fsMock = {
    readFile: vi.fn(async (p: string) => {
      const folder = String(p).split(/[\\/]/).at(-2) ?? '';
      if (String(p).endsWith('.xml') && folder in files.value) return files.value[folder];
      if (String(p).endsWith('.rnrproj')) return `<Project><ItemGroup></ItemGroup></Project>`;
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

vi.mock('../../src/utils/packageResolver', () => ({
  PackageResolver: vi.fn().mockImplementation(() => ({
    resolve: vi.fn(async (m: string) => ({ packageName: m, modelName: m, rootPath: 'K:\\PackagesLocalDirectory' })),
    resolveWithPackage: vi.fn((m: string, p: string) => ({ packageName: p, modelName: m, rootPath: 'K:\\PackagesLocalDirectory' })),
  })),
}));

vi.mock('../../src/utils/modelClassifier', () => ({
  registerCustomModel: vi.fn(),
  isAsGivenNamingMode: vi.fn(() => false),
  resolveObjectPrefix: vi.fn(() => ''),
  applyObjectPrefix: vi.fn((name: string) => name),
  getObjectSuffix: vi.fn(() => ''),
  applyObjectSuffix: vi.fn((name: string) => name),
  isCustomModel: vi.fn(() => true),
  isStandardModel: vi.fn(() => false),
  getExtensionNamingStyle: vi.fn(() => 'prefix'),
  getExtensionClassNamingStyle: vi.fn(() => 'prefix'),
}));

const ROOT = 'K:\\PackagesLocalDirectory\\ContosoExt\\ContosoExt';

const req = (args: Record<string, unknown>): CallToolRequest => ({
  method: 'tools/call',
  params: { name: 'modify_d365fo_file', arguments: args },
});

const ctx = (): XppServerContext => ({
  symbolIndex: {
    searchSymbols: vi.fn(() => []),
    getSymbolByName: vi.fn(() => undefined),
    getCustomModels: vi.fn(() => ['ContosoExt']),
    db: { prepare: vi.fn(() => ({ all: vi.fn(() => []), get: vi.fn(() => undefined), run: vi.fn() })) },
    getReadDb: vi.fn(function (this: any) { return this.db; }),
  } as any,
  parser: {} as any,
  cache: { get: vi.fn(async () => null), set: vi.fn(async () => {}), generateSearchKey: vi.fn((q: string) => `k:${q}`) } as any,
  workspaceScanner: {} as any,
  hybridSearch: {} as any,
  bridge: { isReady: true, metadataAvailable: true } as any,
});

const tableExtension =
  '<?xml version="1.0" encoding="utf-8"?>\n<AxTableExtension xmlns:i="http://www.w3.org/2001/XMLSchema-instance">\n' +
  '\t<Name>ContosoRentTable.ContosoExtension</Name>\n\t<FieldGroupExtensions />\n\t<FieldGroups />\n' +
  '\t<FieldModifications />\n\t<Fields>\n\t\t<AxTableField xmlns=""\n\t\t\ti:type="AxTableFieldString">\n' +
  '\t\t\t<Name>ContosoOwnField</Name>\n\t\t</AxTableField>\n\t</Fields>\n</AxTableExtension>\n';

const view =
  '<?xml version="1.0" encoding="utf-8"?>\n<AxView xmlns:i="http://www.w3.org/2001/XMLSchema-instance">\n' +
  '\t<Name>ContosoRentView</Name>\n\t<Fields />\n</AxView>\n';

const text = (r: { content: Array<{ text?: string }> }) => r.content[0].text ?? '';

beforeEach(() => {
  files.value = { AxTableExtension: tableExtension, AxView: view };
  mockWriteFile.mockClear();
  mockResolveLabel.mockClear();
});

describe('a refused fieldGroupPrompt leaves no label behind', () => {
  it('modify-field on a base-table field of a table extension', async () => {
    const r = await modifyD365FileTool(req({
      objectType: 'table-extension', objectName: 'ContosoRentTable.ContosoExtension',
      filePath: `${ROOT}\\AxTableExtension\\ContosoRentTable.ContosoExtension.xml`,
      operation: 'modify-field', fieldName: 'ContosoBaseField', fieldGroupPrompt: 'Rental period',
    }), ctx());

    expect(text(r)).toContain('cannot be set');
    expect(mockResolveLabel).not.toHaveBeenCalled();
  });

  it('add-field-modification', async () => {
    const r = await modifyD365FileTool(req({
      objectType: 'table-extension', objectName: 'ContosoRentTable.ContosoExtension',
      filePath: `${ROOT}\\AxTableExtension\\ContosoRentTable.ContosoExtension.xml`,
      operation: 'add-field-modification', fieldName: 'ContosoBaseField', fieldGroupPrompt: 'Rental period',
    }), ctx());

    expect(r.isError).toBe(true);
    expect(mockResolveLabel).not.toHaveBeenCalled();
  });

  it('add-field on a view', async () => {
    const r = await modifyD365FileTool(req({
      objectType: 'view', objectName: 'ContosoRentView',
      filePath: `${ROOT}\\AxView\\ContosoRentView.xml`,
      operation: 'add-field', fieldName: 'ContosoRentDate', dataSource: 'ContosoRentTable', fieldGroupPrompt: 'Rental period',
    }), ctx());

    expect(text(r)).toContain('table and table-extension fields only');
    expect(mockResolveLabel).not.toHaveBeenCalled();
  });

  it('control: a field the extension defines itself still gets its label resolved', async () => {
    await modifyD365FileTool(req({
      objectType: 'table-extension', objectName: 'ContosoRentTable.ContosoExtension',
      filePath: `${ROOT}\\AxTableExtension\\ContosoRentTable.ContosoExtension.xml`,
      operation: 'modify-field', fieldName: 'ContosoOwnField', fieldGroupPrompt: 'Rental period',
    }), ctx());

    expect(mockResolveLabel).toHaveBeenCalledTimes(1);
  });
});
