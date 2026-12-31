/**
 * Opt-in re-indexing while the server runs: of a changed file when it is read
 * (REINDEX_ON_READ), and of the custom model folders as files change (WATCH_CUSTOM_MODELS).
 */

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { XppSymbolIndex } from '../../src/metadata/symbolIndex';

const indexed = vi.hoisted(() => ({ files: [] as string[], index: null as any }));
vi.mock('../../src/tools/sdlc/updateSymbolIndex', async (orig) => ({
  ...(await orig<typeof import('../../src/tools/sdlc/updateSymbolIndex')>()),
  // What indexOneFile records, without parsing anything.
  indexOneFile: vi.fn(async (p: string) => {
    indexed.files.push(p);
    try { indexed.index?.recordIndexedFile(p, fs.statSync(p).mtimeMs, 'ContosoExt'); } catch { /* deleted */ }
    return { text: 'ok', isError: false };
  }),
}));

vi.mock('../../src/utils/packagesRoot', async (orig) => {
  const actual = await orig<typeof import('../../src/utils/packagesRoot')>();
  return { ...actual, resolveIndexedFilePath: (p: string) => actual.resolveIndexedFilePath(p, { roots: [path.join(root, 'Packages')] }) };
});

import {
  fileChangedSinceIndexed, isIndexablePath, reindexIfChangedOnRead, watchModelFolders,
} from '../../src/tools/sdlc/reindexOnRead';
import { clearAutoDetectedModels, registerCustomModel } from '../../src/utils/modelClassifier';

const HOUR = 60 * 60_000;
let root: string;
let folder: string;
let index: XppSymbolIndex;
const context = () => ({ symbolIndex: index, parser: {} }) as any;

function writeClass(name: string, modifiedAgo: number, model = 'ContosoExt'): string {
  const file = path.join(root, 'Packages', model, model, 'AxClass', `${name}.xml`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '<AxClass/>');
  const at = new Date(Date.now() - modifiedAgo);
  fs.utimesSync(file, at, at);
  index.addSymbol({ name, type: 'class', filePath: file, model });
  return file;
}

function touch(file: string) {
  const now = new Date();
  fs.utimesSync(file, now, now);
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'reindex-on-read-'));
  folder = path.join(root, 'Packages', 'ContosoExt', 'ContosoExt');
  index = new XppSymbolIndex(path.join(root, 's.db'), path.join(root, 'l.db'));
  indexed.files = [];
  indexed.index = index;
  registerCustomModel('ContosoExt');
  vi.stubEnv('REINDEX_ON_READ', 'true');
});

afterEach(() => {
  vi.unstubAllEnvs();
  index.close();
  clearAutoDetectedModels();
  fs.rmSync(root, { recursive: true, force: true });
});

describe('re-index on read', () => {
  it('is off by default', async () => {
    vi.stubEnv('REINDEX_ON_READ', '');
    const file = writeClass('ContosoRentalHelper', HOUR);
    index.recordIndexedFile(file, 1, 'ContosoExt');
    expect(await reindexIfChangedOnRead('class', 'ContosoRentalHelper', context())).toBeNull();
    expect(indexed.files).toEqual([]);
  });

  it('re-indexes a file whose mtime differs from the recorded one, once', async () => {
    const file = writeClass('ContosoRentalHelper', HOUR);
    index.recordIndexedFile(file, fs.statSync(file).mtimeMs, 'ContosoExt');
    expect(await reindexIfChangedOnRead('class', 'ContosoRentalHelper', context())).toBeNull();

    touch(file);
    const note = await reindexIfChangedOnRead('class', 'contosorentalhelper', context());
    expect(note).toContain('ContosoRentalHelper.xml changed on disk since it was indexed');
    expect(indexed.files).toEqual([file]);

    expect(await reindexIfChangedOnRead('class', 'ContosoRentalHelper', context())).toBeNull();
    expect(indexed.files).toHaveLength(1);
  });

  it('compares a file with no recorded mtime with the model\'s last sync', async () => {
    const older = writeClass('ContosoOld', 2 * HOUR);
    const newer = writeClass('ContosoNew', 0);
    index.setModelSyncedAt('ContosoExt', new Date(Date.now() - HOUR).toISOString());
    expect(fileChangedSinceIndexed(index, older, 'ContosoExt')).toBe(false);
    expect(fileChangedSinceIndexed(index, newer, 'ContosoExt')).toBe(true);
    expect(await reindexIfChangedOnRead('class', 'ContosoNew', context())).not.toBeNull();
    expect(indexed.files).toEqual([newer]);
  });

  it('finds the file of a path that a full build stored relative to the packages folder', async () => {
    const file = writeClass('ContosoRentalHelper', HOUR);
    index.removeSymbolsByFile(file);
    index.addSymbol({
      name: 'ContosoRentalHelper', type: 'class', filePath: 'ContosoExt/ContosoExt/AxClass/ContosoRentalHelper.xml', model: 'ContosoExt',
    });
    index.recordIndexedFile(file, 1, 'ContosoExt');
    expect(await reindexIfChangedOnRead('class', 'ContosoRentalHelper', context())).not.toBeNull();
    expect(indexed.files.map(f => path.normalize(f))).toEqual([file]);
  });

  it('leaves standard models, extensions and missing files alone', async () => {
    const std = writeClass('CustTable', 0, 'ApplicationSuite');
    index.recordIndexedFile(std, 1, 'ApplicationSuite');
    expect(await reindexIfChangedOnRead('class', 'CustTable', context())).toBeNull();

    const gone = writeClass('ContosoGone', HOUR);
    index.recordIndexedFile(gone, 1, 'ContosoExt');
    fs.rmSync(gone);
    expect(await reindexIfChangedOnRead('class', 'ContosoGone', context())).toBeNull();

    expect(await reindexIfChangedOnRead('table-extension', 'CustTable.ContosoExt', context())).toBeNull();
    expect(indexed.files).toEqual([]);
  });
});

describe('watching custom model folders', () => {
  it('knows which paths the index reads', () => {
    expect(isIndexablePath('AxClass\\ContosoRentalHelper.xml')).toBe(true);
    expect(isIndexablePath('AxLabelFile/LabelResources/en-US/ContosoExt.en-US.label.txt')).toBe(true);
    expect(isIndexablePath('Descriptor\\ContosoExt.xml')).toBe(false);
    expect(isIndexablePath('bin\\AxClass\\X.xml')).toBe(false);
    expect(isIndexablePath('AxClass\\ContosoRentalHelper.xpp')).toBe(false);
  });

  it('re-indexes a changed file after the debounce and skips one already indexed', async () => {
    const file = writeClass('ContosoRentalHelper', HOUR);
    const same = writeClass('ContosoUnchanged', HOUR);
    index.recordIndexedFile(file, fs.statSync(file).mtimeMs, 'ContosoExt');
    index.recordIndexedFile(same, fs.statSync(same).mtimeMs, 'ContosoExt');
    const lines: string[] = [];
    const watcher = watchModelFolders([{ model: 'ContosoExt', folder }], context(), l => lines.push(l), 50);
    try {
      fs.writeFileSync(file, '<AxClass><Name>ContosoRentalHelper</Name></AxClass>');
      const until = Date.now() + 5_000;
      while (indexed.files.length === 0 && Date.now() < until) await new Promise(r => setTimeout(r, 50));
      await watcher.flush();
      expect(indexed.files).toEqual([file]);
      expect(lines.join('\n')).toContain('Watcher re-indexed 1 changed file(s): ContosoRentalHelper');
    } finally {
      watcher.close();
    }
  });
});
