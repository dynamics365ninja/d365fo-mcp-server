/**
 * Reads heal after changes made outside this server.
 *
 * 1. The class, form and EDT readers look in the model folder on an index miss, index that
 *    one file and answer from it (as the table and enum readers already looked on disk).
 * 2. Start-up re-indexes the files of the workspace models that changed while the server
 *    was not running, and leaves a model untouched when nothing changed.
 */

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { XppServerContext } from '../../src/types/context';

vi.mock('../../src/bridge/bridgeAdapter', () => ({
  tryBridgeClass: vi.fn(async () => null),
  tryBridgeEdt: vi.fn(async () => null),
  tryBridgeForm: vi.fn(async () => null),
}));

const lookup = vi.hoisted(() => ({ paths: {} as Record<string, string> }));
vi.mock('../../src/utils/objectFileLookup', async (orig) => {
  const actual = await orig<typeof import('../../src/utils/objectFileLookup')>();
  return {
    ...actual,
    findD365FileOnDisk: vi.fn(async (type: string, name: string) => lookup.paths[`${type}:${name}`] ?? null),
  };
});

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

vi.mock('../../src/bridge/index', async (orig) => {
  const actual = await orig<typeof import('../../src/bridge/index')>();
  return { ...actual, bridgeRefreshProvider: vi.fn(async () => null) };
});

vi.mock('../../src/utils/metadataResolver', async (orig) => {
  const actual = await orig<typeof import('../../src/utils/metadataResolver')>();
  return { ...actual, buildObjectTypeMismatchMessage: vi.fn(() => '') };
});

import { classInfoTool } from '../../src/tools/readers/classInfo';
import { getEdtInfoTool } from '../../src/tools/readers/edtInfo';
import { getFormInfoTool as formInfoTool } from '../../src/tools/readers/formInfo';
import { reindexChangedModels, workspaceCustomModels } from '../../src/tools/sdlc/modelReindex';
import { clearAutoDetectedModels, registerCustomModel } from '../../src/utils/modelClassifier';

let root: string;

function writeFile(rel: string, text: string): string {
  const full = path.join(root, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, text);
  return full;
}

const req = (name: string, args: Record<string, unknown>): CallToolRequest =>
  ({ method: 'tools/call', params: { name, arguments: args } }) as CallToolRequest;

/** An index that knows nothing until indexOneFile "indexes" a file. */
function emptyIndexContext(onIndex: (p: string) => Record<string, unknown> | undefined): XppServerContext {
  const symbols = new Map<string, Record<string, unknown>>();
  indexed.onIndex = (p) => {
    const sym = onIndex(p);
    if (sym) symbols.set(String(sym.name), sym);
  };
  const db = {
    prepare: () => ({
      get: () => undefined,
      all: () => [],
    }),
  };
  return {
    symbolIndex: {
      getSymbolByName: (name: string) => symbols.get(name),
      getClassMethods: () => [{ name: 'run', signature: 'public void run()' }],
      getReadDb: () => db,
    },
    parser: {},
  } as unknown as XppServerContext;
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'reads-heal-'));
  lookup.paths = {};
  indexed.files = [];
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
  clearAutoDetectedModels();
});

describe('class reader: index miss → model folder', () => {
  it('indexes the file it finds and answers from the index, saying so', async () => {
    const file = writeFile('ContosoExt/ContosoExt/AxClass/ContosoRentCalculator.xml', '<AxClass/>');
    lookup.paths['class:ContosoRentCalculator'] = file;
    const ctx = emptyIndexContext(() => ({ name: 'ContosoRentCalculator', model: 'ContosoExt', filePath: file }));

    const res: any = await classInfoTool(req('get_object_info', { className: 'ContosoRentCalculator' }), ctx);

    expect(res.isError).toBeFalsy();
    expect(indexed.files).toEqual([file]);
    expect(res.content[0].text).toContain(`read from ${file} and indexed now`);
    expect(res.content[0].text).toContain('# Class: ContosoRentCalculator');
    expect(res.content[0].text).toContain('public void run()');
  });

  it('still says not found when the model folder has no such file', async () => {
    const ctx = emptyIndexContext(() => undefined);
    const res: any = await classInfoTool(req('get_object_info', { className: 'ContosoMissing' }), ctx);
    expect(res.isError).toBe(true);
    expect(indexed.files).toEqual([]);
  });
});

describe('form reader: index miss → model folder', () => {
  it('reads and indexes the form file', async () => {
    const file = writeFile(
      'ContosoExt/ContosoExt/AxForm/ContosoRentForm.xml',
      '<?xml version="1.0"?><AxForm><Name>ContosoRentForm</Name><DataSources><AxFormDataSource>' +
        '<Name>ContosoRentTable</Name><Table>ContosoRentTable</Table></AxFormDataSource></DataSources></AxForm>',
    );
    lookup.paths['form:ContosoRentForm'] = file;
    const ctx = emptyIndexContext(() => undefined);

    const res: any = await formInfoTool(req('get_object_info', { formName: 'ContosoRentForm' }), ctx);

    expect(res.isError).toBeFalsy();
    expect(indexed.files).toEqual([file]);
    expect(res.content[0].text).toContain(`read from ${file} and indexed now`);
    expect(res.content[0].text).toContain('ContosoRentTable');
  });
});

describe('EDT reader: index miss → model folder', () => {
  it('answers from the index once the file is indexed', async () => {
    const file = writeFile('ContosoExt/ContosoExt/AxEdt/ContosoRentId.xml', '<AxEdt/>');
    lookup.paths['edt:ContosoRentId'] = file;
    let row: Record<string, unknown> | undefined;
    indexed.onIndex = () => {
      row = { edt_name: 'ContosoRentId', extends: 'Num', model: 'ContosoExt', string_size: '20' };
    };
    const db = {
      prepare: (sql: string) => ({
        get: () => (sql.includes('edt_metadata') ? row : undefined),
        all: () => [],
      }),
    };
    const ctx = { symbolIndex: { getReadDb: () => db } } as unknown as XppServerContext;

    const res: any = await getEdtInfoTool(req('get_object_info', { edtName: 'ContosoRentId' }), ctx);

    expect(res.isError).toBeFalsy();
    expect(indexed.files).toEqual([file]);
    expect(res.content[0].text).toContain(`read from ${file} and indexed now`);
    expect(res.content[0].text).toContain('ContosoRentId');
  });
});

describe('start-up re-index of changed models', () => {
  function reindexContext(model: string, folder: string, lastIndexedAt: number, recorded = new Map<string, number>()) {
    return {
      symbolIndex: {
        getLastIndexedAt: () => new Date(lastIndexedAt).toISOString(),
        getIndexedFileMtimes: (m: string) => (m === model ? recorded : new Map()),
        getModelFilePaths: (m: string) => (m === model ? [path.join(folder, 'AxClass', 'ContosoOld.xml')] : []),
        getIndexedFilePaths: () => [],
        getAllLabelFilePaths: () => [],
      },
    } as unknown as XppServerContext;
  }

  it('indexes only the files newer than the last index update, not the whole model', async () => {
    registerCustomModel('ContosoExt');
    const folder = path.join(root, 'ContosoExt', 'ContosoExt');
    const old = writeFile('ContosoExt/ContosoExt/AxClass/ContosoOld.xml', '<AxClass/>');
    const fresh = writeFile('ContosoExt/ContosoExt/AxClass/ContosoNew.xml', '<AxClass/>');
    const lastIndexedAt = Date.now() - 10 * 60_000;
    const before = new Date(lastIndexedAt - 60 * 60_000);
    fs.utimesSync(old, before, before);

    const lines = await reindexChangedModels(['ContosoExt'], reindexContext('ContosoExt', folder, lastIndexedAt));

    expect(indexed.files).toEqual([fresh]);
    expect(lines).toEqual(['ContosoExt: 1 changed or new, 0 deleted']);
  });

  it('reports nothing and indexes nothing when no file changed', async () => {
    registerCustomModel('ContosoExt');
    const folder = path.join(root, 'ContosoExt', 'ContosoExt');
    const file = writeFile('ContosoExt/ContosoExt/AxClass/ContosoOld.xml', '<AxClass/>');
    const before = new Date(Date.now() - 60 * 60_000);
    fs.utimesSync(file, before, before);

    const lines = await reindexChangedModels(['ContosoExt'], reindexContext('ContosoExt', folder, Date.now()));

    expect(indexed.files).toEqual([]);
    expect(lines).toEqual([]);
  });

  it('does nothing without a last-indexed stamp', async () => {
    const ctx = { symbolIndex: { getLastIndexedAt: () => null } } as unknown as XppServerContext;
    expect(await reindexChangedModels(['ContosoExt'], ctx)).toEqual([]);
    expect(indexed.files).toEqual([]);
  });

  it('lists the configured and registered custom models once each, and no masks', () => {
    registerCustomModel('ContosoExt');
    registerCustomModel('ContosoCore');
    const models = workspaceCustomModels('ContosoExt');
    expect(models).toEqual(['ContosoExt', 'ContosoCore']);
  });
});
