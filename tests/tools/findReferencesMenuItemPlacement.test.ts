/**
 * find_references for a menu item also reports the menus and menu extensions that
 * place it. The xref database did not (a menu extension's element names the item in
 * <MenuItemName>), so the where-used said "0" for an item that was in a menu. And
 * search's `types` array, which used to be dropped so the filter was ignored.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as fs from 'fs/promises';
import * as os from 'os';
import path from 'path';

const fixture = { file: '' };
vi.mock('../../src/utils/objectFileLookup.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/utils/objectFileLookup.js')>()),
  // One menu extension of one model; no menus.
  findAotFilesInAllPackages: vi.fn(async (folder: string) => (folder === 'AxMenuExtension' ? [fixture.file] : [])),
}));

import { findReferencesTool } from '../../src/tools/analysis/findReferences';

const emptyDb = { prepare: () => ({ get: () => undefined, all: () => [] }) };
const bridge = {
  isReady: true, metadataAvailable: true, xrefAvailable: true,
  findReferences: vi.fn(async (path: string) => ({ objectPath: path, count: 0, references: [] })),
};
const call = (args: Record<string, unknown>) =>
  findReferencesTool(
    { method: 'tools/call', params: { name: 'find_references', arguments: args } } as any,
    { symbolIndex: { getReadDb: () => emptyDb, db: emptyDb }, bridge } as any,
    'write-only',
  ) as Promise<{ content: Array<{ text: string }> }>;

beforeAll(async () => {
  // <package>/<Model>/AxMenuExtension/<Base>.<Suffix>.xml — the model is the folder two levels up.
  const dir = path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'fr-menu-')), 'ContosoExt', 'ContosoExt', 'AxMenuExtension');
  await fs.mkdir(dir, { recursive: true });
  fixture.file = path.join(dir, 'ContosoMain.ContosoExt.xml');
  await fs.writeFile(fixture.file,
    '<AxMenuExtension xmlns:i="x"><Elements><AxMenuExtensionElement><MenuElement i:type="AxMenuElementMenuItem">' +
    '<Name>ContosoOrderHeader</Name><MenuItemName>ContosoOrderHeader</MenuItemName></MenuElement>' +
    '</AxMenuExtensionElement></Elements></AxMenuExtension>');
});
afterAll(async () => { await fs.rm(path.dirname(path.dirname(path.dirname(fixture.file))), { recursive: true, force: true }); });

describe('find_references targetType menu-item', () => {
  it('lists the menu extension that holds the item although the xref DB found 0', async () => {
    const out = (await call({ targetName: 'ContosoOrderHeader', targetType: 'menu-item' })).content[0].text;
    expect(out).toContain('## Placed in menus (1)');
    expect(out).toContain('menu extension `ContosoMain.ContosoExt` (model ContosoExt): top level');
  });

  it('adds nothing for another target type', async () => {
    const out = (await call({ targetName: 'ContosoOrderHeader', targetType: 'class' })).content[0].text;
    expect(out).not.toContain('Placed in menus');
  });
});
