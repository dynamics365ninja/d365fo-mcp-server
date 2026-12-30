/**
 * find_references for a menu item also reports the menus and menu extensions that
 * place it. The xref database did not (a menu extension's element names the item in
 * <MenuItemName>), so the where-used said "0" for an item that was in a menu. The same
 * section ends get_object_info for a menu item.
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
import { menuItemInfoTool } from '../../src/tools/readers/menuItemInfo';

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
    '</AxMenuExtensionElement><AxMenuExtensionElement><Parent>Modules</Parent><MenuElement i:type="AxMenuElementMenuReference">' +
    '<Name>ContosoRentals</Name><MenuName>ContosoRentMenu</MenuName></MenuElement>' +
    '</AxMenuExtensionElement></Elements></AxMenuExtension>');
});
afterAll(async () => { await fs.rm(path.dirname(path.dirname(path.dirname(fixture.file))), { recursive: true, force: true }); });

describe('find_references targetType menu-item', () => {
  it('lists the menu extension that holds the item although the xref DB found 0', async () => {
    const out = (await call({ targetName: 'ContosoOrderHeader', targetType: 'menu-item' })).content[0].text;
    expect(out).toContain('## Placed in menus (1)');
    expect(out).toContain('menu extension `ContosoMain.ContosoExt` (model ContosoExt): top level');
    expect(out).toContain('the count above can include the same ones');
  });

  it('adds nothing for another target type', async () => {
    const out = (await call({ targetName: 'ContosoOrderHeader', targetType: 'class' })).content[0].text;
    expect(out).not.toContain('Placed in menus');
  });
});

describe('find_references targetType menu', () => {
  it('asks the cross-references for the menu and lists the menus that include it', async () => {
    bridge.findReferences.mockClear();
    const out = (await call({ targetName: 'contosorentmenu', targetType: 'menu' })).content[0].text;
    expect(bridge.findReferences.mock.calls.map(c => c[0])).toEqual(['/Menus/contosorentmenu']);
    expect(out).toContain('## Placed in menus (1)');
    expect(out).toContain('menu extension `ContosoMain.ContosoExt` (model ContosoExt): under **Modules**');
    expect(out).toContain('menu reference `ContosoRentals`');
    expect(out).toContain('covers X++ code only');
    expect(out).toContain('confirm the name is written exactly as stored');
  });

  it('does not take a menu item of the same name for the menu', async () => {
    const out = (await call({ targetName: 'ContosoOrderHeader', targetType: 'menu' })).content[0].text;
    expect(out).toContain('## Placed in menus (0)');
  });

  it('does not claim there are no metadata references', async () => {
    const out = (await call({ targetName: 'ContosoRentMenu', targetType: 'menu', referencedFrom: 'metadata' })).content[0].text;
    expect(out).toContain('covers X++ code only');
    expect(out).not.toContain('from metadata or from X++ code');
    expect(out).toContain('## Placed in menus (1)');
  });

  it('leaves the menus out of a code-only answer', async () => {
    const out = (await call({ targetName: 'ContosoRentMenu', targetType: 'menu', referencedFrom: 'code' })).content[0].text;
    expect(out).not.toContain('Placed in menus');
  });
});

describe('get_object_info menu-item', () => {
  const info = async (name: string) => ((await menuItemInfoTool(
    { method: 'tools/call', params: { name: 'get_menu_item_info', arguments: { name } } } as any,
    { symbolIndex: { getReadDb: () => emptyDb } } as any,
  )) as any).content[0].text as string;

  it('adds the placement even when the index does not know the item', async () => {
    const out = await info('ContosoOrderHeader');
    expect(out).toContain('Menu item not found');
    expect(out).toContain('menu extension `ContosoMain.ContosoExt` (model ContosoExt): top level');
  });

  it('adds nothing to a not-found result when no menu holds the name', async () => {
    const out = await info('ContosoNoSuchItem');
    expect(out).toContain('Menu item not found');
    expect(out).not.toContain('Placed in menus');
  });
});
