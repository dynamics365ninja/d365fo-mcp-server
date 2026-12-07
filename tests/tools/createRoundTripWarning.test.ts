/**
 * A create with raw xmlContent reports the elements the platform's metadata reader
 * skips (roundTripDrops.ts), through the bridge's roundTripXml. The bridge here
 * answers with recorded real round trips (tests/fixtures/roundTrip).
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { handleCreateD365File } from '../../src/tools/write/createD365File';
import { registerCustomModel } from '../../src/utils/modelClassifier';
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';

const { files } = vi.hoisted(() => ({ files: new Map<string, string>() }));

vi.mock('fs/promises', () => ({
  readFile: vi.fn(async (p: string) => {
    if (files.has(p)) return files.get(p)!;
    if (p.endsWith('.rnrproj')) return `<Project><ItemGroup /></Project>`;
    throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
  }),
  writeFile: vi.fn(async (p: string, content: string) => { files.set(p, content); }),
  copyFile: vi.fn(async () => {}),
  // writeFileAtomic writes a temp sibling and renames it over the target, so the
  // rename has to MOVE the entry — a no-op leaves the bytes under the temp path.
  rename: vi.fn(async (from: string, to: string) => {
    const content = files.get(from);
    if (content === undefined) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    files.set(to, content);
    files.delete(from);
  }),
  rm: vi.fn(async (p: string) => { files.delete(p); }),
  mkdir: vi.fn(async () => {}),
  access: vi.fn(async (p: string) => {
    if (/^[A-Za-z]:[\\/]?$/.test(p) || p === '/') return;
    throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
  }),
  stat: vi.fn(async () => ({ isFile: () => true, isDirectory: () => false, size: 1024 })),
  readdir: vi.fn(async () => []),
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

const createObject = vi.fn(async (request: { objectName: string }) => ({
  success: true,
  filePath: `K:\\PackagesLocalDirectory\\ContosoExt\\ContosoExt\\AxClass\\${request.objectName}.xml`,
  api: 'IMetadataProvider',
  message: 'IMetadataProvider.Create',
}));

const buildContext = () => ({
  bridge: {
    isReady: true,
    metadataAvailable: true,
    createObject,
    validateObject: vi.fn(async () => null),
    refreshProvider: vi.fn(async () => ({ refreshed: true, elapsedMs: 1 })),
  },
  symbolIndex: {
    searchSymbols: vi.fn(() => []),
    getSymbolByName: vi.fn(() => undefined),
    getCustomModels: vi.fn(() => ['ContosoExt']),
    db: { prepare: vi.fn(() => ({ all: vi.fn(() => []), get: vi.fn(() => undefined), run: vi.fn() })) },
    getReadDb: vi.fn(function (this: any) { return this.db; }),
  },
} as any);

const req = (objectType: string, objectName: string, rest: Record<string, unknown> = {}): CallToolRequest => ({
  method: 'tools/call',
  params: {
    name: 'create_d365fo_file',
    arguments: {
      objectType,
      objectName,
      modelName: 'ContosoExt',
      packageName: 'ContosoExt',
      packagePath: 'K:\\PackagesLocalDirectory',
      addToProject: false,
      ...rest,
    },
  },
});

const FIXTURES = join(__dirname, '..', 'fixtures', 'roundTrip');
const fixture = (name: string): string => readFileSync(join(FIXTURES, name), 'utf8').replace(/\r\n/g, '\n');
const PRIVILEGE = fixture('privilegeGrantOutOfOrder.xml');
const ANSWERS = new Map<string, unknown>(
  (JSON.parse(fixture('bridgeRoundTrips.json')).roundTrips as { input: string; output: unknown }[])
    .map(r => [r.input.replace(/\r\n/g, '\n').trimEnd(), r.output]),
);
// The create prefixes the name with the model's (ContosoPriv -> ContosoExtContosoPriv)
// and writes CRLF with no final newline: undo all three to find the recorded answer.
const recorded = (doc: string) => doc.replace(/\r\n/g, '\n').replace(/ContosoExtContosoPriv/g, 'ContosoPriv').trimEnd();
const roundTripXml = vi.fn(async (docs: string[]) => ({
  results: docs.map(d => ANSWERS.get(recorded(d)) ?? { ok: false, error: 'not recorded' }),
}));

beforeEach(() => {
  files.clear();
  vi.clearAllMocks();
  registerCustomModel('ContosoExt');
});

const createPrivilege = async (bridgeExtras: Record<string, unknown>, rest: Record<string, unknown>) => {
  const ctx = buildContext();
  Object.assign(ctx.bridge, bridgeExtras);
  const r = await handleCreateD365File(req('security-privilege', 'ContosoPriv', rest), ctx);
  return { text: String(r.content[0].text), isError: r.isError };
};

describe('create with xmlContent: elements the metadata reader skips', () => {
  it('warns about grant flags written out of order and still reports the create', async () => {
    const { text, isError } = await createPrivilege({ roundTripXml }, { xmlContent: PRIVILEGE });
    expect(isError).toBeFalsy();
    expect(text).toContain('✅ Created security-privilege ContosoExtContosoPriv');
    expect(text).toContain("the platform's metadata reader skips 2 element(s)");
    expect(text).toContain('Grant/Create = Allow');
    expect(text).toContain('Grant/Delete = Allow');
    expect(text).not.toContain('IsObsolete');
  });

  it('says nothing when the bridge is older and has no roundTripXml', async () => {
    const { text, isError } = await createPrivilege({}, { xmlContent: PRIVILEGE });
    expect(isError).toBeFalsy();
    expect(text).not.toContain('metadata reader skips');
  });

  it('does not round-trip a create from properties (the server writes canonical order)', async () => {
    await createPrivilege({ roundTripXml }, { properties: { label: '@ContosoExt:Priv', accessLevel: 'maintain' } });
    expect(roundTripXml).not.toHaveBeenCalled();
  });
});
