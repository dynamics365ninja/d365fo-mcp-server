/**
 * Where a menu item is placed (tools/readers/menuPlacement.ts) and the menu-extension lookups
 * built on the same files: a model's extensions, and suggestions after a wrong name.
 *
 * A menu extension's element names its item in <MenuItemName>, which the xref database
 * did not report, so where-used on the item came back empty. The fixtures are small
 * Contoso menus in a temp package folder.
 */
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import * as fs from 'fs/promises';
import * as os from 'os';
import path from 'path';

const root = { dir: '' };
vi.mock('../../src/utils/objectFileLookup.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/utils/objectFileLookup.js')>()),
  findD365FileOnDisk: vi.fn(async () => null),
  // <root>/<Package>/<Model>/<aotFolder>/<file>
  findAotFilesInAllPackages: vi.fn(async (folder: string, match: (n: string) => boolean) => {
    const out: string[] = [];
    for (const pkg of await fs.readdir(root.dir)) {
      for (const model of await fs.readdir(path.join(root.dir, pkg))) {
        const dir = path.join(root.dir, pkg, model, folder);
        for (const f of await fs.readdir(dir).catch(() => [] as string[])) if (match(f)) out.push(path.join(dir, f));
      }
    }
    return out;
  }),
}));
vi.mock('../../src/utils/menuFiles.js', () => ({
  indexedMenuExtensions: vi.fn(() => []),
  readMenuXml: vi.fn(async () => null),
  // As the real one does without an index: every extension of the base menu, from the package folders.
  readMenuExtensions: vi.fn(async (base: string) =>
    (await (await import('../../src/tools/readers/menuPlacement.js')).readAllMenuFiles())
      .filter(f => f.kind === 'menu-extension' && f.baseMenu.toLowerCase() === base.toLowerCase())),
}));

import { findMenuItemPlacements, placementsInFiles, renderPlacements } from '../../src/tools/readers/menuPlacement.js';
import { menuExtensionInfoTool } from '../../src/tools/readers/menuInfo.js';
import { readObjectXml } from '../../src/tools/readers/objectXml.js';

const itemBody = (name: string, target: string, type = '') =>
  `<Name>${name}</Name><MenuItemName>${target}</MenuItemName>${type ? `<MenuItemType>${type}</MenuItemType>` : ''}`;
/** An AxMenuElement (menu file) holding a menu item. */
const item = (name: string, target: string, type = '') =>
  `<AxMenuElement xmlns="" i:type="AxMenuElementMenuItem">${itemBody(name, target, type)}</AxMenuElement>`;
const submenu = (name: string, inner: string) =>
  `<AxMenuElement xmlns="" i:type="AxMenuElementSubMenu"><Name>${name}</Name><Elements>${inner}</Elements></AxMenuElement>`;
const MENU = (name: string, inner: string) =>
  `<AxMenu xmlns:i="http://www.w3.org/2001/XMLSchema-instance"><Name>${name}</Name><Elements>${inner}</Elements></AxMenu>`;
/** An AxMenuExtensionElement (extension file) holding a menu item under `parent`. */
const extItem = (parent: string, name: string, target: string, type = '') =>
  `<AxMenuExtensionElement><MenuElement xmlns="" i:type="AxMenuElementMenuItem">${itemBody(name, target, type)}</MenuElement>` +
  `${parent ? `<Parent>${parent}</Parent>` : ''}</AxMenuExtensionElement>`;
const EXT = (name: string, inner: string) =>
  `<AxMenuExtension xmlns:i="http://www.w3.org/2001/XMLSchema-instance"><Name>${name}</Name><Elements>${inner}</Elements></AxMenuExtension>`;

async function put(pkg: string, model: string, folder: string, file: string, xml: string) {
  const dir = path.join(root.dir, pkg, model, folder);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, `${file}.xml`), xml);
}

beforeAll(async () => {
  root.dir = await fs.mkdtemp(path.join(os.tmpdir(), 'menu-placement-'));
  // Base menu: Setup > Rent, with an item in Rent.
  await put('ContosoApp', 'ContosoApp', 'AxMenu', 'ContosoMain',
    MENU('ContosoMain', submenu('Setup', submenu('Rent', item('ContosoRentView', 'ContosoRentView')))));
  // One extension adds the item at the top level, another under the nested submenu Rent.
  await put('ContosoExt', 'ContosoExt', 'AxMenuExtension', 'ContosoMain.ContosoExt',
    EXT('ContosoMain.ContosoExt', extItem('', 'ContosoOrderHeader', 'ContosoOrderHeader')));
  await put('ContosoExt', 'ContosoExt', 'AxMenuExtension', 'ContosoMain.ContosoRent',
    EXT('ContosoMain.ContosoRent', extItem('Rent', 'ContosoOrderHeaderRent', 'ContosoOrderHeader', 'Output')));
  await put('ContosoOther', 'ContosoOther', 'AxMenuExtension', 'ContosoMain.ContosoOther', EXT('ContosoMain.ContosoOther', ''));
  // The same model reached under a second root (a junction): the same file must count once.
  await put('ContosoDup', 'ContosoExt', 'AxMenuExtension', 'ContosoMain.ContosoExt',
    EXT('ContosoMain.ContosoExt', extItem('', 'ContosoOrderHeader', 'ContosoOrderHeader')));
  // A submenu that opens an item itself (a workspace), and a menu that does.
  await put('ContosoApp', 'ContosoApp', 'AxMenu', 'ContosoWork',
    '<AxMenu xmlns:i="x"><Name>ContosoWork</Name><MenuItemName>ContosoMenuOpened</MenuItemName><Elements>' +
    '<AxMenuElement xmlns="" i:type="AxMenuElementSubMenu"><Name>Wks</Name><MenuItemName>ContosoWorkspaceItem</MenuItemName>' +
    '<Elements></Elements></AxMenuElement></Elements></AxMenu>');
  // An extension whose base menu file is not among the files read: its Parent cannot be resolved.
  await put('ContosoExt', 'ContosoExt', 'AxMenuExtension', 'ContosoLost.ContosoExt',
    EXT('ContosoLost.ContosoExt', extItem('Gone', 'ContosoLostItem', 'ContosoLostItem')));
});
afterAll(async () => { await fs.rm(root.dir, { recursive: true, force: true }); });

describe('findMenuItemPlacements', () => {
  it('finds an item placed at the top level of a menu extension', async () => {
    const r = await findMenuItemPlacements('ContosoOrderHeader', {}, 'Display');
    expect(r.placements).toHaveLength(1);
    expect(r.placements[0]).toMatchObject({
      container: 'menu-extension', name: 'ContosoMain.ContosoExt', baseMenu: 'ContosoMain',
      model: 'ContosoExt', elementName: 'ContosoOrderHeader', parentPath: [],
    });
  });

  it('reports the full parent path, resolved through the base menu, and the item type', async () => {
    const r = await findMenuItemPlacements('contosoorderheader', {});
    const nested = r.placements.find(p => p.name === 'ContosoMain.ContosoRent')!;
    expect(nested.parentPath).toEqual(['Setup', 'Rent']);
    expect(nested.menuItemType).toBe('Output');
    expect(r.placements).toHaveLength(2);
  });

  it('finds an item in the base menu itself', async () => {
    const r = await findMenuItemPlacements('ContosoRentView', {});
    expect(r.placements).toEqual([expect.objectContaining({ container: 'menu', name: 'ContosoMain', parentPath: ['Setup', 'Rent'] })]);
  });

  it('does not match a longer name that merely contains the item name', async () => {
    expect((await findMenuItemPlacements('ContosoOrder', {})).placements).toEqual([]);
  });

  it('lists index-known extensions it has no file for as not read', async () => {
    const index = { getReadDb: () => ({ prepare: () => ({ all: () => [{ name: 'ContosoMain.NoFileHere', model: 'Elsewhere' }] }) }) };
    const r = await findMenuItemPlacements('ContosoOrderHeader', index);
    expect(r.notRead).toEqual([{ name: 'ContosoMain.NoFileHere', model: 'Elsewhere' }]);
    expect(renderPlacements('ContosoOrderHeader', r).join('\n')).toContain('Not read (1)');
  });
});

describe('findMenuItemPlacements: more cases', () => {
  it('counts a file reached under two package roots once', async () => {
    const r = await findMenuItemPlacements('ContosoOrderHeader', {});
    expect(r.placements.filter(p => p.name === 'ContosoMain.ContosoExt')).toHaveLength(1);
  });

  it('finds a submenu that opens the item, and a menu that opens it', async () => {
    const sub = (await findMenuItemPlacements('ContosoWorkspaceItem', {})).placements;
    expect(sub).toEqual([expect.objectContaining({ container: 'menu', name: 'ContosoWork', via: 'submenu', elementName: 'Wks' })]);
    const menu = (await findMenuItemPlacements('ContosoMenuOpened', {})).placements;
    expect(menu).toEqual([expect.objectContaining({ container: 'menu', name: 'ContosoWork', via: 'menu' })]);
    expect(renderPlacements('x', { placements: sub, filesRead: 1, notRead: [] }).join('\n')).toContain('opened by submenu `Wks`');
  });

  it('marks a parent path as partial when the base menu that defines it was not read', async () => {
    const [p] = (await findMenuItemPlacements('ContosoLostItem', {})).placements;
    expect(p).toMatchObject({ parentPath: ['Gone'], parentResolved: false });
    expect(renderPlacements('x', { placements: [p], filesRead: 1, notRead: [] }).join('\n')).toContain('partial path');
  });

  it('does not report a placement whose item type differs from the one asked for', async () => {
    expect((await findMenuItemPlacements('ContosoOrderHeader', {}, 'Action')).placements).toEqual([]);
  });

  it('reads the folders once for concurrent lookups', async () => {
    const { findAotFilesInAllPackages } = await import('../../src/utils/objectFileLookup.js');
    const { resetMenuFileCache } = await import('../../src/tools/readers/menuPlacement.js');
    resetMenuFileCache();
    (findAotFilesInAllPackages as any).mockClear();
    await Promise.all(Array.from({ length: 5 }, () => findMenuItemPlacements('ContosoOrderHeader', {})));
    expect((findAotFilesInAllPackages as any).mock.calls.length).toBe(2); // AxMenu + AxMenuExtension, once
  });
});

describe('renderPlacements', () => {
  it('says the server has no menu files, rather than "placed nowhere", when none were read', () => {
    const text = renderPlacements('x', { placements: [], filesRead: 0, notRead: [{ name: 'A.B', model: 'M' }] }).join('\n');
    expect(text).toContain('has no AxMenu / AxMenuExtension files');
    expect(text).not.toContain('Not read');
  });

  it('names the menu extension, its model, the parent path and the menu it extends', async () => {
    const text = renderPlacements('ContosoOrderHeader', await findMenuItemPlacements('ContosoOrderHeader', {})).join('\n');
    expect(text).toContain('menu extension `ContosoMain.ContosoExt` (model ContosoExt): top level');
    expect(text).toContain('under **Setup** › **Rent**');
    expect(text).toContain('extends menu `ContosoMain`');
  });

  it('says plainly when nothing places the item', () => {
    expect(renderPlacements('Nope', { placements: placementsInFiles([], 'Nope'), filesRead: 3, notRead: [] }).join('\n'))
      .toContain('No menu or menu extension');
  });
});

describe('menu-extension readers', () => {
  const ctx = { symbolIndex: {} } as any;
  const call = (args: Record<string, unknown>) =>
    menuExtensionInfoTool({ method: 'tools/call', params: { name: 'get_menu_extension_info', arguments: args } } as any, ctx);

  it('lists the extensions of one model, whatever menu they extend', async () => {
    const res: any = await call({ name: '*', modelName: 'ContosoExt' });
    const text = res.content[0].text;
    expect(text).toContain('ContosoMain.ContosoExt');
    expect(text).toContain('ContosoMain.ContosoRent');
    expect(text).not.toContain('ContosoMain.ContosoOther');
  });

  it('suggests the extensions of the same menu after a wrong name', async () => {
    const res: any = await call({ name: 'ContosoMain.Wrong' });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain('Extensions of menu "ContosoMain"');
  });

  it('adds the same suggestions to the raw-XML "no file on disk" error', async () => {
    const res = await readObjectXml('menu-extension', 'ContosoMain.Wrong', {});
    expect(res.isError).toBe(true);
    expect(res.text).toContain('no file on disk');
    expect(res.text).toContain('ContosoMain.ContosoExt (model ContosoExt)');
  });

it('treats modelName as a model listing only for "*" or a base menu, not for a full extension name', async () => {
    const res: any = await call({ name: 'ContosoMain.ContosoRent', modelName: 'ContosoExt' });
    const text = res.content[0].text;
    expect(text).toContain('AxMenuExtension: `ContosoMain.ContosoRent`');
    expect(text).toContain('under **Rent**');
  });

  it('says modelName is needed when name is "*" alone', async () => {
    const res: any = await call({ name: '*' });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain('modelName');
  });

  it('does not list the requested extension itself among the ones that "exist"', async () => {
    const res = await readObjectXml('menu-extension', 'ContosoMain.ContosoExt', { modelName: 'NoSuchModel' });
    expect(res.isError).toBe(true);
    expect(res.text).toContain('ContosoMain.ContosoRent (model ContosoExt)');
    expect(res.text).not.toContain('- ContosoMain.ContosoExt (model');
  });
});

