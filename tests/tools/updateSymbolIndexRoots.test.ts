/**
 * update_symbol_index as a client calls it indexes only files under a configured
 * package root.
 */

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { XppSymbolIndex } from '../../src/metadata/symbolIndex';

const roots = vi.hoisted(() => ({ packages: '', custom: null as string | null }));
const refresh = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('../../src/bridge/index', async (orig) => ({
  ...(await orig<typeof import('../../src/bridge/index')>()),
  bridgeRefreshProvider: refresh,
}));
vi.mock('../../src/utils/configManager', async (orig) => ({
  ...(await orig<typeof import('../../src/utils/configManager')>()),
  getConfigManager: () => ({
    ensureLoaded: async () => undefined,
    getContext: () => null,
    getPackagePath: () => roots.packages,
    getCustomPackagesPath: async () => roots.custom,
    getMicrosoftPackagesPath: async () => null,
  }),
}));

import { updateSymbolIndexRequest } from '../../src/tools/sdlc/updateSymbolIndex';

let root: string;
let index: XppSymbolIndex;

function classFile(folder: string, name: string): string {
  const file = path.join(folder, 'ContosoExt', 'ContosoExt', 'AxClass', `${name}.xml`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `<?xml version="1.0" encoding="utf-8"?>\n<AxClass><Name>${name}</Name></AxClass>`);
  return file;
}

const run = (filePath: string | string[]) =>
  updateSymbolIndexRequest({ filePath }, { symbolIndex: index } as any) as Promise<any>;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'index-roots-'));
  roots.packages = path.join(root, 'PackagesLocalDirectory');
  roots.custom = null;
  fs.mkdirSync(roots.packages);
  index = new XppSymbolIndex(path.join(root, 's.db'), path.join(root, 'l.db'));
  refresh.mockClear();
});

afterEach(() => {
  index.close();
  fs.rmSync(root, { recursive: true, force: true });
});

describe('update_symbol_index file roots', () => {
  it('indexes a file under the packages root', async () => {
    const res = await run(classFile(roots.packages, 'ContosoInside'));

    expect(res.isError).toBeFalsy();
    expect(index.getSymbolByName('ContosoInside', 'class')).toBeTruthy();
  });

  it('indexes a file under the custom packages root', async () => {
    roots.custom = path.join(root, 'checkout');
    const res = await run(classFile(roots.custom, 'ContosoCheckedOut'));

    expect(res.isError).toBeFalsy();
    expect(index.getSymbolByName('ContosoCheckedOut', 'class')).toBeTruthy();
  });

  it('refuses a whole batch that names a file outside every root, before the bridge is touched', async () => {
    const inside = classFile(roots.packages, 'ContosoInside');
    const outside = classFile(path.join(root, 'elsewhere'), 'ContosoElsewhere');

    const res = await run([inside, outside]);

    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain('filePath rejected');
    expect(index.getSymbolByName('ContosoElsewhere', 'class')).toBeNull();
    expect(index.getSymbolByName('ContosoInside', 'class')).toBeNull();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('refuses a label file outside every root', async () => {
    const labels = path.join(root, 'elsewhere', 'ContosoElsewhere.en-US.label.txt');
    fs.mkdirSync(path.dirname(labels), { recursive: true });
    fs.writeFileSync(labels, 'ContosoLabel=Elsewhere\n');

    expect((await run(labels)).isError).toBe(true);
  });
});
