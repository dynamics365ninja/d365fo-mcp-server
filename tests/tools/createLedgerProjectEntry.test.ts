/**
 * Undo removes the project entry the created-artifact ledger names, so the ledger
 * may name a project only when THIS create added the entry. It recorded the
 * configured project whatever happened: an entry that was already there (undo then
 * removed a reference the create never made), addToProject=false, or a create that
 * registered in a project found in the solution (undo then left that entry behind).
 *
 * Harness: the in-memory disk and config mocks of dataEntityStagingTableCreate.test.ts.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { handleCreateD365File } from '../../src/tools/write/createD365File';
import { lookupCreatedArtifact, _clearCreatedArtifactLedger } from '../../src/workspace/createdArtifactLedger';
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';

// Keys are Windows paths. Separators are folded so that a path the code joined
// with POSIX separators (Linux CI) finds the same entry.
const { files, key } = vi.hoisted(() => ({
  files: new Map<string, string>(),
  key: (p: string) => p.replaceAll('/', '\\'),
}));

vi.mock('fs/promises', () => ({
  readFile: vi.fn(async (p: string) => {
    if (files.has(key(p))) return files.get(key(p))!;
    throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
  }),
  writeFile: vi.fn(async (p: string, content: string) => { files.set(key(p), content); }),
  copyFile: vi.fn(async () => {}),
  mkdir: vi.fn(async () => {}),
  access: vi.fn(async (p: string) => {
    if (/^[A-Za-z]:[\\/]?$/.test(p) || p === '/' || files.has(key(p))) return;
    throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
  }),
  stat: vi.fn(async () => ({ isFile: () => true, isDirectory: () => false, size: 1024 })),
  readdir: vi.fn(async () => []),
  rename: vi.fn(async (from: string, to: string) => {
    const content = files.get(key(from));
    if (content === undefined) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    files.set(key(to), content);
    files.delete(key(from));
  }),
  rm: vi.fn(async (p: string) => { files.delete(key(p)); }),
}));

vi.mock('../../src/bridge/bridgeAdapter', async (orig) => {
  const actual = await orig<typeof import('../../src/bridge/bridgeAdapter')>();
  return { ...actual, bridgeValidateAfterWrite: vi.fn(async () => null) };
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
    // The solution root project registration is bound to (pathContainment.getProjectRoots).
    getContext: vi.fn(() => ({ solutionPath: 'K:\\VSProjects\\ContosoExt' })),
    getConfiguredProjectPath: vi.fn(() => null),
    getServerDetectedProject: vi.fn(() => null),
  })),
  fallbackPackagePath: vi.fn(() => 'C:\\AosService\\PackagesLocalDirectory'),
  extractModelFromFilePath: vi.fn(() => null),
}));

vi.mock('../../src/utils/packageResolver', () => ({
  PackageResolver: vi.fn().mockImplementation(() => ({
    resolve: vi.fn(async (modelName: string) => ({
      packageName: modelName, modelName, rootPath: 'K:\\PackagesLocalDirectory',
    })),
    resolveWithPackage: vi.fn((m: string, p: string) => ({
      packageName: p, modelName: m, rootPath: 'K:\\PackagesLocalDirectory',
    })),
  })),
}));

vi.mock('../../src/utils/modelClassifier', () => ({
  registerCustomModel: vi.fn(),
  isAsGivenNamingMode: vi.fn(() => false),
  resolveObjectPrefix: vi.fn(() => ''),
  applyObjectPrefix: vi.fn((name: string) => name),
  getObjectSuffix: vi.fn(() => ''),
  applyObjectSuffix: vi.fn((name: string) => name),
  getExtensionNamingStyle: vi.fn(() => 'prefix'),
  getExtensionClassNamingStyle: vi.fn(() => 'prefix'),
  isCustomModel: vi.fn(() => true),
  isStandardModel: vi.fn(() => false),
}));

const ROOT = 'K:\\PackagesLocalDirectory';
const PROJECT = 'K:\\VSProjects\\ContosoExt\\ContosoExt.rnrproj';
const classPath = (name: string) => `${ROOT}\\ContosoExt\\ContosoExt\\AxClass\\${name}.xml`;

const projectXml = (includes: string[]) => [
  '<?xml version="1.0" encoding="utf-8"?>',
  '<Project ToolsVersion="14.0" DefaultTargets="Build" xmlns="http://schemas.microsoft.com/developer/msbuild/2003">',
  '  <ItemGroup>',
  '    <Folder Include="Classes\\" />',
  '  </ItemGroup>',
  '  <ItemGroup>',
  ...includes.map(i => `    <Content Include="${i}">\n      <SubType>Content</SubType>\n      <Name>${i.split('\\')[1]}</Name>\n    </Content>`),
  '  </ItemGroup>',
  '</Project>',
  '',
].join('\n');

const db = { prepare: () => ({ run: () => undefined, all: () => [], get: () => undefined }) };
const context = () => ({
  symbolIndex: {
    searchSymbols: vi.fn(() => []),
    getSymbolByName: vi.fn(() => undefined),
    getCustomModels: vi.fn(() => ['ContosoExt']),
    db,
    getReadDb: vi.fn(() => db),
  },
} as any);

const req = (args: Record<string, unknown>): CallToolRequest => ({
  method: 'tools/call',
  params: { name: 'create_d365fo_file', arguments: args },
});

const classArgs = (name: string, extra: Record<string, unknown> = {}) => ({
  objectType: 'class', objectName: name, modelName: 'ContosoExt', packageName: 'ContosoExt',
  packagePath: ROOT, projectPath: PROJECT, addToProject: true,
  sourceCode: `public class ${name}\n{\n}\n`,
  ...extra,
});

beforeEach(() => {
  files.clear();
  _clearCreatedArtifactLedger();
});

describe('create records the project entry for undo only when it added it', () => {
  it('records the project when the create added the entry', async () => {
    files.set(key(PROJECT), projectXml([]));
    const res = await handleCreateD365File(req(classArgs('ContosoNewClass')), context());
    expect(res.isError).toBeFalsy();
    expect(files.get(key(PROJECT))).toContain('AxClass\\ContosoNewClass');
    expect(lookupCreatedArtifact(classPath('ContosoNewClass'))?.projectPath).toBe(PROJECT);
  });

  it('records no project when the entry was already there', async () => {
    files.set(key(PROJECT), projectXml(['AxClass\\ContosoListedClass']));
    const res = await handleCreateD365File(req(classArgs('ContosoListedClass')), context());
    expect(res.isError).toBeFalsy();
    const entry = lookupCreatedArtifact(classPath('ContosoListedClass'));
    expect(entry).toBeDefined();
    expect(entry?.projectPath).toBeUndefined();
  });

  it('records no project with addToProject=false', async () => {
    files.set(key(PROJECT), projectXml([]));
    const res = await handleCreateD365File(req(classArgs('ContosoLooseClass', { addToProject: false })), context());
    expect(res.isError).toBeFalsy();
    expect(files.get(key(PROJECT))).not.toContain('ContosoLooseClass');
    const entry = lookupCreatedArtifact(classPath('ContosoLooseClass'));
    expect(entry).toBeDefined();
    expect(entry?.projectPath).toBeUndefined();
  });
});
