/**
 * The parts of the start-up pass and the disk fallback that need a real index: what it
 * costs, what it counts as changed, and names asked for in another casing.
 */

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { XppSymbolIndex } from '../../src/metadata/symbolIndex';

vi.mock('../../src/bridge/bridgeAdapter', () => ({ tryBridgeClass: vi.fn(async () => null) }));
vi.mock('../../src/bridge/index', async (orig) => ({
  ...(await orig<typeof import('../../src/bridge/index')>()),
  bridgeRefreshProvider: vi.fn(async () => null),
}));

const indexed = vi.hoisted(() => ({ files: [] as string[], fail: false }));
vi.mock('../../src/tools/sdlc/updateSymbolIndex', async (orig) => ({
  ...(await orig<typeof import('../../src/tools/sdlc/updateSymbolIndex')>()),
  indexOneFile: vi.fn(async (p: string) => {
    indexed.files.push(p);
    return indexed.fail ? { text: 'broken file', isError: true } : { text: 'ok', isError: false };
  }),
}));

const roots = vi.hoisted(() => ({ packages: '' }));
vi.mock('../../src/utils/configManager', async (orig) => ({
  ...(await orig<typeof import('../../src/utils/configManager')>()),
  getConfigManager: () => ({
    ensureLoaded: async () => undefined,
    getWorkspaceInfoDiagnostics: async () => ({ customPackagesPath: roots.packages, packagePath: null }),
    getModelName: () => 'ContosoExt',
    getAutoDetectedModelName: async () => 'ContosoExt',
    getCustomPackagesPath: async () => null,
    getPackagePath: () => roots.packages,
    getDevEnvironmentType: async () => 'traditional',
    getMicrosoftPackagesPath: async () => null,
  }),
}));

import { classInfoTool } from '../../src/tools/readers/classInfo';
import { reindexChangedModels, resolveModelFolder } from '../../src/tools/sdlc/modelReindex';
import { clearAutoDetectedModels, registerCustomModel } from '../../src/utils/modelClassifier';

const HOUR = 60 * 60_000;
let root: string;
let index: XppSymbolIndex;

function writeClass(name: string, modifiedAgo: number): string {
  const file = path.join(roots.packages, 'ContosoExt', 'ContosoExt', 'AxClass', name + '.xml');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '<AxClass/>');
  const at = new Date(Date.now() - modifiedAgo);
  fs.utimesSync(file, at, at);
  return file;
}

const context = () => ({ symbolIndex: index, parser: {} }) as any;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'reindex-index-'));
  roots.packages = path.join(root, 'PackagesLocalDirectory');
  fs.mkdirSync(roots.packages);
  index = new XppSymbolIndex(path.join(root, 's.db'), path.join(root, 'l.db'));
  indexed.files = [];
  indexed.fail = false;
  registerCustomModel('ContosoExt');
});

afterEach(() => {
  index.close();
  clearAutoDetectedModels();
  fs.rmSync(root, { recursive: true, force: true });
});

describe('listing a model\'s files', () => {
  it('ignores the casing of the model name without scanning the symbols table', () => {
    index.addSymbol({ name: 'ContosoA', type: 'class', filePath: 'a.xml', model: 'ContosoExt' });
    index.addSymbol({ name: 'ContosoB', type: 'class', filePath: 'b.xml', model: 'ContosoCore' });
    const db = index.getReadDb();
    const prepared: string[] = [];
    const original = db.prepare.bind(db);
    const spy = vi.spyOn(db, 'prepare').mockImplementation(((sql: string) => {
      prepared.push(sql);
      return original(sql);
    }) as any);

    expect(index.getModelFilePaths('contosoext')).toEqual(['a.xml']);
    spy.mockRestore();

    for (const sql of prepared) {
      const params = Array(sql.split('?').length - 1).fill('x');
      const plan = (original('EXPLAIN QUERY PLAN ' + sql).all(...params) as Array<{ detail: string }>).map(r => r.detail);
      expect(plan.filter(d => /^SCAN symbols(?! USING)/.test(d)), sql).toEqual([]);
    }
  });
});

describe('what the start-up pass counts as changed', () => {
  it('picks up a file changed before a later, unrelated index write', async () => {
    index.setModelSyncedAt('ContosoExt', ago(3 * HOUR));
    const pulled = writeClass('ContosoPulled', 2 * HOUR);
    index.touchLastIndexed(); // any write after the change

    await reindexChangedModels(['ContosoExt'], context());

    expect(indexed.files).toEqual([pulled]);
    expect(Date.parse(index.getModelSyncedAt('contosoext')!)).toBeGreaterThan(Date.now() - 60_000);
  });

  it('leaves the stamp where it was when a file failed', async () => {
    const before = ago(3 * HOUR);
    index.setModelSyncedAt('ContosoExt', before);
    writeClass('ContosoBroken', 2 * HOUR);
    indexed.fail = true;

    await reindexChangedModels(['ContosoExt'], context());

    expect(index.getModelSyncedAt('ContosoExt')).toBe(before);
  });

  it('finds a model whose package folder is a link', async () => {
    const repo = path.join(root, 'repo', 'ContosoPackage');
    fs.mkdirSync(path.join(repo, 'ContosoExt'), { recursive: true });
    fs.symlinkSync(repo, path.join(roots.packages, 'ContosoPackage'), 'junction');

    expect(await resolveModelFolder('ContosoExt', context())).toBe(
      path.join(roots.packages, 'ContosoPackage', 'ContosoExt'),
    );
  });
});

describe('class reader: another casing', () => {
  it('answers from the indexed class without indexing its file again', async () => {
    const file = writeClass('ContosoRentCalculator', HOUR);
    index.addSymbol({ name: 'ContosoRentCalculator', type: 'class', filePath: file, model: 'ContosoExt' });

    const res: any = await classInfoTool(
      { method: 'tools/call', params: { name: 'get_object_info', arguments: { className: 'contosorentcalculator' } } } as CallToolRequest,
      context(),
    );

    expect(res.isError).toBeFalsy();
    expect(res.content[0].text).toContain('ContosoRentCalculator');
    expect(indexed.files).toEqual([]);
  });
});
