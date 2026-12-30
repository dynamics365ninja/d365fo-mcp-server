/**
 * remove-menu-element: takes one element out of a menu or menu extension, and refuses when
 * another entry of the menu would lose the submenu it is placed in.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'fs/promises';
import * as os from 'os';
import path from 'path';

/** `disk` = menu files in the package folders, `others` = extensions the index knows. */
const files = vi.hoisted(() => ({
  others: [] as Array<{ name: string; xml: string }>,
  disk: [] as Array<{ name: string; baseMenu: string; xml: string }>,
}));
vi.mock('../../src/utils/menuFiles.js', () => ({
  readMenuExtensions: vi.fn(async () => files.others),
}));
vi.mock('../../src/tools/readers/menuPlacement.js', () => ({ readAllMenuFiles: vi.fn(async () => files.disk) }));

import { canBridgeModify } from '../../src/bridge/bridgeAdapter';
import { menuElements, removeMenuElement } from '../../src/tools/xml/menuElementRemove';
import { removeMenuElementFromFile, removeMenuElementOperation } from '../../src/tools/write/ops/menu/removeElement';

const item = (name: string, opens = name) =>
  `\t\t<AxMenuElement xmlns=""\n\t\t\ti:type="AxMenuElementMenuItem">\n\t\t\t<Name>${name}</Name>\n\t\t\t<MenuItemName>${opens}</MenuItemName>\n\t\t</AxMenuElement>\n`;
const menu = (elements: string) =>
  `<?xml version="1.0" encoding="utf-8"?>\n<AxMenu xmlns:i="http://www.w3.org/2001/XMLSchema-instance">\n\t<Name>ContosoMain</Name>\n\t<Elements>\n${elements}\t</Elements>\n</AxMenu>`;
const submenu = (name: string, inner = '') =>
  `\t\t<AxMenuElement xmlns=""\n\t\t\ti:type="AxMenuElementSubMenu">\n\t\t\t<Name>${name}</Name>\n` +
  `${inner ? `\t\t\t<Elements>\n${inner}\t\t\t</Elements>` : '\t\t\t<Elements />'}\n\t\t</AxMenuElement>\n`;
const entry = (name: string, extra = '', type = 'MenuItem', body = `<MenuItemName>${name}</MenuItemName>`) =>
  `\t\t<AxMenuExtensionElement xmlns="">\n${extra}\t\t\t<MenuElement xmlns=""\n\t\t\t\ti:type="AxMenuElement${type}">\n\t\t\t\t<Name>${name}</Name>\n\t\t\t\t${body}\n\t\t\t</MenuElement>\n\t\t</AxMenuExtensionElement>\n`;
const extension = (entries: string, name = 'ContosoMain.ContosoExt') =>
  `<?xml version="1.0" encoding="utf-8"?>\n<AxMenuExtension xmlns:i="http://www.w3.org/2001/XMLSchema-instance">\n\t<Name>${name}</Name>\n\t<Elements>\n${entries}\t</Elements>\n</AxMenuExtension>`;

describe('removeMenuElement', () => {
  it('leaves every other byte of a menu as it was', () => {
    const r = removeMenuElement(menu(item('ContosoA') + item('ContosoB') + item('ContosoC')), { name: 'contosob' });
    expect(r.kind === 'removed' && r.xml).toBe(menu(item('ContosoA') + item('ContosoC')));
  });

  it('removes the whole entry of an extension, its parent and position included', () => {
    const placed = entry(
      'ContosoB',
      '\t\t\t<Parent>Setup</Parent>\n\t\t\t<PositionType>AfterItem</PositionType>\n\t\t\t<PreviousSibling>X</PreviousSibling>\n',
    );
    const r = removeMenuElement(extension(entry('ContosoA') + placed), { name: 'ContosoB' });
    expect(r.kind === 'removed' && r.xml).toBe(extension(entry('ContosoA')));
  });

  it('writes an emptied collection as <Elements />, also inside a submenu', () => {
    const r = removeMenuElement(menu(submenu('ContosoSetup', item('ContosoA'))), { name: 'ContosoA' });
    expect(r.kind === 'removed' && r.xml).toBe(menu(submenu('ContosoSetup')));
  });

  it('removes an empty submenu, a tile and a menu reference', () => {
    const xml = extension(
      entry('ContosoSub', '', 'SubMenu', '<Elements />') +
        entry('ContosoTile', '', 'Tile', '<Tile>ContosoTile</Tile>') +
        entry('ContosoRef', '', 'MenuReference', '<MenuName>ContosoOther</MenuName>'),
    );
    for (const name of ['ContosoSub', 'ContosoTile', 'ContosoRef']) {
      const r = removeMenuElement(xml, { name });
      expect(r.kind, name).toBe('removed');
      expect(menuElements((r as { xml: string }).xml)!.map(e => e.name)).not.toContain(name);
    }
  });

  it('takes the menu item for an element with another name, and asks when several open it', () => {
    const once = menu(item('ContosoA1', 'ContosoA'));
    expect(removeMenuElement(once, { name: 'ContosoA' })).toMatchObject({
      kind: 'removed',
      entry: { name: 'ContosoA1' },
    });
    const twice = menu(item('ContosoA1', 'ContosoA') + submenu('ContosoSetup', item('ContosoA2', 'ContosoA')));
    expect(removeMenuElement(twice, { name: 'ContosoA' })).toMatchObject({ kind: 'ambiguous' });
    expect(removeMenuElement(twice, { name: 'ContosoA', parent: 'ContosoSetup' })).toMatchObject({
      kind: 'removed',
      entry: { name: 'ContosoA2' },
    });
  });
});

describe('removeMenuElement on odd files', () => {
  it('does not take a commented-out element for one', () => {
    const xml = menu(`\t\t<!-- ${item('ContosoOld').trim()} -->\n${item('ContosoA')}`);
    expect(removeMenuElement(xml, { name: 'ContosoOld' }).kind).toBe('not-found');
    const r = removeMenuElement(xml, { name: 'ContosoA' });
    expect(r.kind === 'removed' && r.xml).toContain('<Name>ContosoOld</Name>');
  });

  it('asks which one when two elements have the name', () => {
    expect(removeMenuElement(menu(item('ContosoA') + item('ContosoA')), { name: 'ContosoA' }).kind).toBe('ambiguous');
  });
});

describe('remove-menu-element', () => {
  let dir = '';
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'menu-remove-'));
    files.others = [];
    files.disk = [];
  });
  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });
  const run = async (xml: string, name: string, args: Record<string, string>) => {
    const f = path.join(dir, `${name}.xml`);
    await fs.writeFile(f, xml.replace(/\n/g, '\r\n'), 'utf-8');
    const before = await fs.readFile(f, 'utf-8');
    const r = await removeMenuElementFromFile(f, args as { menuElementName: string }, {});
    return { r, before, after: await fs.readFile(f, 'utf-8') };
  };
  const expectRefused = (x: Awaited<ReturnType<typeof run>>, text: string) => {
    expect(x.r.success).toBe(false);
    expect(x.r.message).toContain(text);
    expect(x.r.message).toContain('nothing was written');
    expect(x.after).toBe(x.before);
  };

  it('removes the element and says what it was and where', async () => {
    const x = await run(
      extension(entry('ContosoA', '\t\t\t<Parent>Setup</Parent>\n') + entry('ContosoB')),
      'ContosoMain.ContosoExt',
      { menuElementName: 'ContosoA' },
    );
    expect(x.r.message).toContain("Menu item 'ContosoA' (under submenu 'Setup') removed from ContosoMain.ContosoExt");
    expect(x.after).not.toContain('ContosoA');
    expect(x.after).toContain('<Name>ContosoB</Name>');
  });

  it('refuses a submenu that holds elements', async () => {
    expectRefused(
      await run(menu(submenu('ContosoSetup', item('ContosoA'))), 'ContosoMain', { menuElementName: 'ContosoSetup' }),
      'still holds 1 element(s): ContosoA',
    );
  });

  it('refuses a submenu that another extension places an element in', async () => {
    files.others = [
      {
        name: 'ContosoMain.ContosoCore',
        xml: extension(entry('ContosoB', '\t\t\t<Parent>contososetup</Parent>\n'), 'ContosoMain.ContosoCore'),
      },
    ];
    const x = await run(menu(submenu('ContosoSetup')), 'ContosoMain', { menuElementName: 'ContosoSetup' });
    expectRefused(x, "'ContosoB' (ContosoMain.ContosoCore)");
    // A build can pass with a <Parent> that names nothing, so the reply must not promise an error.
    expect(x.r.message).toContain('missing from the menu, and the build may not report it');
  });

  it('refuses it too when the index does not have that extension yet', async () => {
    const xml = extension(entry('ContosoB', '\t\t\t<Parent>ContosoSetup</Parent>\n'), 'ContosoMain.ContosoNew');
    files.disk = [
      { name: 'ContosoMain.ContosoNew', baseMenu: 'ContosoMain', xml },
      { name: 'ContosoOther.ContosoNew', baseMenu: 'ContosoOther', xml },
    ];
    const x = await run(menu(submenu('ContosoSetup')), 'ContosoMain', { menuElementName: 'ContosoSetup' });
    expectRefused(x, "'ContosoB' (ContosoMain.ContosoNew)");
    expect(x.r.message).not.toContain('ContosoOther');
  });

  it('warns about an element placed after the removed one', async () => {
    files.others = [
      {
        name: 'ContosoMain.ContosoCore',
        xml: extension(
          entry(
            'ContosoB',
            '\t\t\t<PositionType>AfterItem</PositionType>\n\t\t\t<PreviousSibling>ContosoA</PreviousSibling>\n',
          ),
          'ContosoMain.ContosoCore',
        ),
      },
    ];
    const x = await run(menu(item('ContosoA')), 'ContosoMain', { menuElementName: 'ContosoA' });
    expect(x.r.success).toBe(true);
    expect(x.r.message).toContain("⚠️ Placed after the removed element: 'ContosoB' (ContosoMain.ContosoCore)");
    expect(x.r.message).toContain('a build can pass without reporting a missing one, and the element is then shown at another position');
  });

  it('names the file that holds an element this one does not', async () => {
    files.disk = [{ name: 'ContosoMain', baseMenu: 'ContosoMain', xml: menu(item('ContosoBase')) }];
    expectRefused(
      await run(extension(entry('ContosoA')), 'ContosoMain.ContosoExt', { menuElementName: 'ContosoBase' }),
      'is not in ContosoMain.ContosoExt but in ContosoMain:',
    );
  });

  it('lists the elements when the name is nowhere, and checks the parent', async () => {
    expectRefused(
      await run(extension(entry('ContosoA')), 'ContosoMain.ContosoExt', { menuElementName: 'ContosoX' }),
      'Its elements: ContosoA',
    );
    expectRefused(
      await run(extension(entry('ContosoA')), 'ContosoMain.ContosoExt', {
        menuElementName: 'ContosoA',
        parentMenuElement: 'Setup',
      }),
      "is not under submenu 'Setup'",
    );
  });

  it('is accepted on menus and menu extensions, and needs a name', async () => {
    expect(canBridgeModify('menu', 'remove-menu-element')).toBe(true);
    expect(canBridgeModify('menu-extension', 'remove-menu-element')).toBe(true);
    expect(canBridgeModify('security-role', 'remove-menu-element')).toBe(false);
    expect(await removeMenuElementOperation.run({ actualFilePath: 'x', args: {} } as any)).toEqual({
      bridgeResult: null,
    });
  });
});
