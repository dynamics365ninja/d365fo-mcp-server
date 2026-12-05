/**
 * The disk fallback of the readers looks in every custom model of the workspace.
 *
 * findD365FileOnDisk looks in one model: the explicit one, else the configured one. In a
 * workspace that develops two models, an object written outside the server into the second
 * one was "not found" until update_symbol_index ran. With no explicit model the fallback now
 * tries the other custom models too. An explicit model is still the only one looked in.
 */

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { XppServerContext } from '../../src/types/context';

const cfg = vi.hoisted(() => ({ root: '', model: 'ContosoExt' as string | null }));
vi.mock('../../src/utils/configManager', async (orig) => {
  const actual = await orig<typeof import('../../src/utils/configManager')>();
  const manager = {
    ensureLoaded: async () => {},
    getModelName: () => cfg.model,
    getAutoDetectedModelName: async () => null,
    getPackagePath: () => cfg.root,
    getCustomPackagesPath: async () => null,
    getMicrosoftPackagesPath: async () => null,
    getDevEnvironmentType: async () => 'traditional',
  };
  return { ...actual, getConfigManager: () => manager };
});

vi.mock('../../src/bridge/bridgeAdapter', () => ({
  tryBridgeClass: vi.fn(async () => null),
}));

const indexed = vi.hoisted(() => ({ files: [] as string[], onIndex: (_p: string) => {} }));
vi.mock('../../src/tools/sdlc/updateSymbolIndex', async (orig) => {
  const actual = await orig<typeof import('../../src/tools/sdlc/updateSymbolIndex')>();
  return {
    ...actual,
    indexOneFile: vi.fn(async (p: string) => {
      indexed.files.push(p);
      indexed.onIndex(p);
      return { text: 'ok', isError: false };
    }),
  };
});

vi.mock('../../src/utils/metadataResolver', async (orig) => {
  const actual = await orig<typeof import('../../src/utils/metadataResolver')>();
  return { ...actual, buildObjectTypeMismatchMessage: vi.fn(() => '') };
});

import { classInfoTool } from '../../src/tools/readers/classInfo';
import { findOnDiskInWorkspace } from '../../src/tools/readers/diskFallback';
import { clearAutoDetectedModels, registerCustomModel } from '../../src/utils/modelClassifier';
import { clearSharedPackageMaps } from '../../src/utils/packageResolver';

function writeObject(model: string, folder: string, name: string): string {
  const full = path.join(cfg.root, model, model, folder, `${name}.xml`);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, `<${folder}><Name>${name}</Name></${folder}>`);
  return full;
}

const req = (args: Record<string, unknown>): CallToolRequest =>
  ({ method: 'tools/call', params: { name: 'get_object_info', arguments: args } }) as CallToolRequest;

beforeEach(() => {
  cfg.root = fs.mkdtempSync(path.join(os.tmpdir(), 'disk-fallback-models-'));
  cfg.model = 'ContosoExt';
  indexed.files = [];
  clearSharedPackageMaps();
  registerCustomModel('ContosoExt');
  registerCustomModel('ContosoCore');
});

afterEach(() => {
  fs.rmSync(cfg.root, { recursive: true, force: true });
  clearAutoDetectedModels();
  clearSharedPackageMaps();
});

describe('findOnDiskInWorkspace', () => {
  it('finds an object that exists only in another custom model of the workspace', async () => {
    writeObject('ContosoExt', 'AxTable', 'ContosoRentTable');
    const file = writeObject('ContosoCore', 'AxTable', 'ContosoCoreParameters');

    expect(await findOnDiskInWorkspace('table', 'ContosoCoreParameters')).toBe(file);
  });

  it('prefers the configured model when both models have the file', async () => {
    const own = writeObject('ContosoExt', 'AxEnum', 'ContosoRentStatus');
    writeObject('ContosoCore', 'AxEnum', 'ContosoRentStatus');

    expect(await findOnDiskInWorkspace('enum', 'ContosoRentStatus')).toBe(own);
  });

  it('looks only in an explicit model', async () => {
    writeObject('ContosoExt', 'AxQuery', 'ContosoRentQuery');
    writeObject('ContosoCore', 'AxQuery', 'ContosoCoreQuery');

    expect(await findOnDiskInWorkspace('query', 'ContosoCoreQuery', 'ContosoExt')).toBeNull();
    expect(await findOnDiskInWorkspace('query', 'ContosoCoreQuery', 'ContosoCore')).not.toBeNull();
  });

  it('does not look in a model that is not a custom model of the workspace', async () => {
    writeObject('ContosoExt', 'AxView', 'ContosoRentView');
    writeObject('ContosoOther', 'AxView', 'ContosoOtherView');

    expect(await findOnDiskInWorkspace('view', 'ContosoOtherView')).toBeNull();
  });
});

describe('class reader on an index miss', () => {
  it('reads and indexes a class written into the second workspace model', async () => {
    writeObject('ContosoExt', 'AxClass', 'ContosoRentCalculator');
    const file = writeObject('ContosoCore', 'AxClass', 'ContosoCoreHelper');
    const symbols = new Map<string, Record<string, unknown>>();
    indexed.onIndex = (p) => {
      if (p === file) symbols.set('ContosoCoreHelper', { name: 'ContosoCoreHelper', model: 'ContosoCore', filePath: p });
    };
    const db = { prepare: () => ({ get: () => undefined, all: () => [] }) };
    const ctx = {
      symbolIndex: {
        getSymbolByName: (name: string) => symbols.get(name),
        getClassMethods: () => [{ name: 'run', signature: 'public void run()' }],
        getReadDb: () => db,
      },
      parser: {},
    } as unknown as XppServerContext;

    const res: any = await classInfoTool(req({ className: 'ContosoCoreHelper' }), ctx);

    expect(res.isError).toBeFalsy();
    expect(indexed.files).toEqual([file]);
    expect(res.content[0].text).toContain(`read from ${file} and indexed now`);
    expect(res.content[0].text).toContain('# Class: ContosoCoreHelper');
  });
});
