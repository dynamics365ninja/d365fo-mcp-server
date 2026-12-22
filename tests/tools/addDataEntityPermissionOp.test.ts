/**
 * add-duty, remove-duty, add-privilege and remove-privilege through the modify
 * surface: the dispatch gate, the wrong-objectType refusal, the checks against the
 * symbol index and the base object, and a missing extension.
 *
 * The XML logic is tested where it lives (securityDutyRoleXml.test.ts). Mock shape
 * follows removalOps.test.ts, the entry-point sibling.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { modifyD365FileTool, ModifyD365FileArgsSchema } from '../../src/tools/write/modifyD365File';
import { canBridgeModify } from '../../src/bridge/bridgeAdapter';
import { D365FO_FILE_OP_SPECS, getRequiredParams } from '../../src/tools/specs/d365foFileOpSpecs';
import { d365foFileTool } from '../../src/server/toolSchemas/d365foFile';
import { buildAxSecurityPrivilegeXml } from '../../src/tools/xml/securityPrivilegeXml';
import {
  buildAxSecurityDutyExtensionXml,
  buildAxSecurityDutyXml,
  buildAxSecurityRoleExtensionXml,
  buildAxSecurityRoleXml,
} from '../../src/tools/xml/securityDutyRoleXml';
import type { XppServerContext } from '../../src/types/context';
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';

vi.mock('../../src/bridge/bridgeAdapter', async (orig) => {
  const actual = await orig<typeof import('../../src/bridge/bridgeAdapter')>();
  return { ...actual, bridgeValidateAfterWrite: vi.fn(async () => null) };
});

const { mockResolveLabel } = vi.hoisted(() => ({ mockResolveLabel: vi.fn(async (): Promise<unknown> => null) }));

vi.mock('../../src/tools/write/createLabel', async (orig) => {
  const actual = await orig<typeof import('../../src/tools/write/createLabel')>();
  return { ...actual, resolveOrCreateLabelRef: mockResolveLabel };
});

const { mockWriteFile, mockAccess, mockCopyFile, files } = vi.hoisted(() => ({
  mockWriteFile: vi.fn(async () => {}),
  mockAccess: vi.fn(async () => {}),
  mockCopyFile: vi.fn(async () => {}),
  /** Content per AOT folder, which is what tells a base object from its extension. */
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
  access: mockAccess,
  stat: vi.fn(async () => ({ isFile: () => true, isDirectory: () => false, size: 10 })),
  readdir: vi.fn(async () => []),
  copyFile: mockCopyFile,
  rename: vi.fn(async () => {}),
  rm: vi.fn(async () => {}),
};
  // tagsApply imports the default export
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
const ROLE_PATH = `${ROOT}\\AxSecurityRole\\ContosoRentClerk.xml`;

const req = (args: Record<string, unknown>): CallToolRequest => ({
  method: 'tools/call',
  params: { name: 'modify_d365fo_file', arguments: args },
});

/** Index rows the fake answers from. Case-sensitive, as the exact-case probe is. */
let symbols: Array<{ name: string; type: string; file_path?: string }>;

const buildContext = (): XppServerContext => {
  const prepare = vi.fn((sql: string) => ({
    all: vi.fn((name: string, ...types: string[]) =>
      /symbols_fts/.test(sql)
        ? []
        : symbols
            .filter(s => s.name === name && types.includes(s.type))
            .map(s => ({ ...s, model: 'ApplicationCommon', extends_class: null, file_path: s.file_path ?? null }))),
    get: vi.fn((first: string, second?: string) => {
      if (/SELECT 1 FROM symbols/.test(sql)) return symbols.some(s => s.type === first) ? { 1: 1 } : undefined;
      if (/SELECT file_path FROM symbols/.test(sql)) return symbols.find(s => s.type === first && s.name === second);
      return undefined;
    }),
    run: vi.fn(),
  }));
  return {
    symbolIndex: {
      searchSymbols: vi.fn(() => []),
      getSymbolByName: vi.fn(() => undefined),
      getCustomModels: vi.fn(() => ['ContosoExt']),
      db: { prepare },
      getReadDb: vi.fn(function (this: any) { return this.db; }),
    } as any,
    parser: {} as any,
    workspaceScanner: {} as any,
    hybridSearch: {} as any,
    bridge: { isReady: true, metadataAvailable: true } as any,
  };
};

const written = (root: string): string | undefined =>
  mockWriteFile.mock.calls.map(c => String((c as unknown[])[1])).find(xml => xml.includes(`<${root} `));

const text = (r: { content: Array<{ text?: string }> }) => r.content[0].text ?? '';

let ctx: XppServerContext;

beforeEach(() => {
  ctx = buildContext();
  symbols = [
    { name: 'ContosoRentDuty', type: 'security-duty' },
    { name: 'ContosoRentMaintain', type: 'security-privilege' },
  ];
  files.value = {
    AxSecurityRole: buildAxSecurityRoleXml('ContosoRentClerk', { duties: ['ContosoOtherDuty'] }),
    AxSecurityPrivilege: buildAxSecurityPrivilegeXml('ContosoRentMaintain'),
    AxSecurityDuty: buildAxSecurityDutyXml('ContosoRentDuty'),
    AxSecurityRoleExtension: buildAxSecurityRoleExtensionXml('SystemUser.ContosoExtension'),
    AxSecurityDutyExtension: buildAxSecurityDutyExtensionXml('BatchJobMaintain.ContosoExtension'),
  };
  mockWriteFile.mockClear();
  mockCopyFile.mockClear();
  mockAccess.mockReset();
  mockAccess.mockImplementation(async () => {});
});

const PRIV_PATH = `${ROOT}\\AxSecurityPrivilege\\ContosoRentMaintain.xml`;

describe('add-data-entity-permission through the modify surface', () => {
  it('is published, has a spec, and clears the gate for security-privilege only', () => {
    expect((d365foFileTool.inputSchema.properties as any).operation.enum).toContain('add-data-entity-permission');
    expect(D365FO_FILE_OP_SPECS['add-data-entity-permission']).toBeDefined();
    expect(getRequiredParams('add-data-entity-permission')).toEqual(['dataEntityName']);
    expect(canBridgeModify('security-privilege', 'add-data-entity-permission')).toBe(true);
    for (const t of ['security-role', 'security-duty', 'security-role-extension', 'report']) {
      expect(canBridgeModify(t, 'add-data-entity-permission'), t).toBe(false);
    }
    // Zod strips what it does not declare: both params must survive the schema.
    expect(ModifyD365FileArgsSchema.parse({
      objectType: 'security-privilege', operation: 'add-data-entity-permission',
      dataEntityName: 'ContosoRentEntity', accessLevel: 'maintain',
    })).toMatchObject({ dataEntityName: 'ContosoRentEntity', accessLevel: 'maintain' });
  });

  it('writes a second entity onto a privilege that already has one', async () => {
    files.value.AxSecurityPrivilege = buildAxSecurityPrivilegeXml('ContosoRentMaintain', { dataEntity: 'ContosoFirstEntity' });
    const r = await modifyD365FileTool(req({
      objectType: 'security-privilege', objectName: 'ContosoRentMaintain', filePath: PRIV_PATH,
      operation: 'add-data-entity-permission', dataEntityName: 'ContosoSecondEntity', accessLevel: 'maintain',
    }), ctx);

    expect(r.isError).toBeFalsy();
    const xml = written('AxSecurityPrivilege') ?? '';
    expect(xml).toContain('<Name>ContosoFirstEntity</Name>');
    expect(xml).toContain('<Name>ContosoSecondEntity</Name>');
    expect(xml.match(/<AxSecurityDataEntityPermission>/g)).toHaveLength(2);
  });

  it('refuses an accessLevel outside view | read | maintain and writes nothing', async () => {
    const r = await modifyD365FileTool(req({
      objectType: 'security-privilege', objectName: 'ContosoRentMaintain', filePath: PRIV_PATH,
      operation: 'add-data-entity-permission', dataEntityName: 'ContosoRentEntity', accessLevel: 'full',
    }), ctx);

    expect(r.isError).toBe(true);
    expect(text(r)).toContain('not supported');
    expect(written('AxSecurityPrivilege')).toBeUndefined();
  });

  it('is idempotent: a second add of the same entity (other case) writes nothing', async () => {
    files.value.AxSecurityPrivilege = buildAxSecurityPrivilegeXml('ContosoRentMaintain', { dataEntity: 'ContosoFirstEntity' });
    const r = await modifyD365FileTool(req({
      objectType: 'security-privilege', objectName: 'ContosoRentMaintain', filePath: PRIV_PATH,
      operation: 'add-data-entity-permission', dataEntityName: 'contosofirstentity',
    }), ctx);

    expect(r.isError).toBeFalsy();
    expect(written('AxSecurityPrivilege')).toBeUndefined();
  });

  it('is refused on a security role', async () => {
    const r = await modifyD365FileTool(req({
      objectType: 'security-role', objectName: 'ContosoRentClerk', filePath: ROLE_PATH,
      operation: 'add-data-entity-permission', dataEntityName: 'ContosoRentEntity',
    }), ctx);

    expect(r.isError).toBe(true);
    expect(written('AxSecurityRole')).toBeUndefined();
  });
});

describe('add-data-entity-permission entityMethods', () => {
  it('keeps entityMethods through the schema', () => {
    expect(ModifyD365FileArgsSchema.parse({
      objectType: 'security-privilege', operation: 'add-data-entity-permission',
      dataEntityName: 'ContosoRentEntity', entityMethods: ['postRental'],
    })).toMatchObject({ entityMethods: ['postRental'] });
    expect(D365FO_FILE_OP_SPECS['add-data-entity-permission'].optional).toContain('entityMethods');
  });

  it('writes the entity with an Invoke grant per method', async () => {
    const r = await modifyD365FileTool(req({
      objectType: 'security-privilege', objectName: 'ContosoRentMaintain', filePath: PRIV_PATH,
      operation: 'add-data-entity-permission', dataEntityName: 'ContosoRentEntity',
      entityMethods: ['postRental', 'cancelRental'],
    }), ctx);

    expect(r.isError).toBeFalsy();
    expect(text(r)).toContain('Invoke on postRental, cancelRental');
    const xml = written('AxSecurityPrivilege') ?? '';
    expect(xml.match(/<AxSecurityDataEntityMethodPermission>/g)).toHaveLength(2);
    expect(xml).toContain('<Invoke>Allow</Invoke>');
  });

  it('adds only the missing methods to an entity the privilege already grants', async () => {
    files.value.AxSecurityPrivilege = buildAxSecurityPrivilegeXml('ContosoRentMaintain', {
      dataEntity: 'ContosoRentEntity', entityMethods: ['postRental'],
    });
    const r = await modifyD365FileTool(req({
      objectType: 'security-privilege', objectName: 'ContosoRentMaintain', filePath: PRIV_PATH,
      operation: 'add-data-entity-permission', dataEntityName: 'ContosoRentEntity',
      entityMethods: ['PostRental', 'cancelRental'],
    }), ctx);

    expect(r.isError).toBeFalsy();
    expect(text(r)).toContain('Already granted: PostRental');
    const xml = written('AxSecurityPrivilege') ?? '';
    expect(xml.match(/<AxSecurityDataEntityPermission>/g)).toHaveLength(1);
    expect(xml.match(/<AxSecurityDataEntityMethodPermission>/g)).toHaveLength(2);
    expect(xml).toContain('<Name>cancelRental</Name>');
  });

  it('refuses a method name that is not an identifier and writes nothing', async () => {
    const r = await modifyD365FileTool(req({
      objectType: 'security-privilege', objectName: 'ContosoRentMaintain', filePath: PRIV_PATH,
      operation: 'add-data-entity-permission', dataEntityName: 'ContosoRentEntity',
      entityMethods: ['post Rental'],
    }), ctx);

    expect(r.isError).toBe(true);
    expect(text(r)).toContain('not a method name');
    expect(written('AxSecurityPrivilege')).toBeUndefined();
  });
});
