/**
 * remove-menu-element on a menu or a menu extension.
 *
 * XML only: the C# bridge has no operation that takes an element out of a menu. The other
 * files of the same menu are read first, because an extension names a submenu of the menu in
 * <Parent> and an element in <PreviousSibling>. A build may accept both when they name
 * nothing, so it is no safety net: a submenu that a <Parent> still names is not removed, a
 * <PreviousSibling> is only reported.
 */

import * as fs from 'fs/promises';
import path from 'path';
import { withFileLock, writeFileAtomic } from '../../../../utils/atomicFileWrite.js';
import { normalizeD365Xml } from '../../../../utils/d365XmlNormalizer.js';
import { readMenuExtensions } from '../../../../utils/menuFiles.js';
import { escapeXml } from '../../../../utils/xmlEscape.js';
import {
  menuElements,
  removeMenuElement,
  type MenuElementEntry,
  type RemoveMenuElementResult,
} from '../../../xml/menuElementRemove.js';
import { readAllMenuFiles } from '../../../readers/menuPlacement.js';
import { same } from '../../../xml/menuExtensionXml.js';
import { fromXmlText, viaXmlFallback } from '../../directXmlWriters.js';
import type { ModifyBridgeResult, ModifyOperation } from '../operation.js';
import { MENU_OP_SPECS } from './specs.js';

const ELEMENT_KIND_LABEL: Record<string, string> = {
  MenuItem: 'Menu item',
  SubMenu: 'Submenu',
  MenuReference: 'Menu reference',
  Tile: 'Tile',
  Separator: 'Separator',
};
const MAX_LISTED = 40;

const location = (e: MenuElementEntry) => (e.parent ? `under submenu '${fromXmlText(e.parent)}'` : 'on the top level');
const describe = (e: MenuElementEntry) => {
  const item = e.menuItem && !same(e.menuItem, e.name) ? `, opens '${fromXmlText(e.menuItem)}'` : '';
  return `'${fromXmlText(e.name)}' (${location(e)}${item})`;
};
const listed = (names: string[]) =>
  names.slice(0, MAX_LISTED).map(fromXmlText).join(', ') +
  (names.length > MAX_LISTED ? `, … ${names.length - MAX_LISTED} more` : '');

const refused = (message: string): ModifyBridgeResult => ({
  success: false,
  message: `${message} — nothing was written.`,
});

/**
 * The other files of the menu: the base menu and its extensions. From the package folders,
 * because an extension the index does not have yet can hold a <Parent> that names the
 * submenu; from the index for the extensions those folders lack.
 */
async function otherFiles(self: string, symbolIndex: unknown): Promise<Array<{ name: string; xml: string }>> {
  const menu = self.split('.')[0];
  const onDisk = (await readAllMenuFiles().catch(() => [])).filter(f => same(f.baseMenu, menu));
  const indexed = await readMenuExtensions(menu, symbolIndex);
  const missing = indexed.filter(i => !onDisk.some(f => same(f.name, i.name)));
  return [...onDisk, ...missing].filter(f => !same(f.name, self));
}

/** Why nothing is removed, as far as the file itself tells. */
function refusalFor(
  outcome: Exclude<RemoveMenuElementResult, { kind: 'not-found' | 'removed' }>,
  self: string,
  args: { menuElementName: string; parentMenuElement?: string },
): string {
  switch (outcome.kind) {
    case 'unsupported':
      return `${self} is no menu or menu extension with an <Elements> collection`;
    case 'ambiguous':
      return (
        `${outcome.matches.length} elements of ${self} match '${args.menuElementName}': ` +
        `${outcome.matches.map(describe).join(', ')}. Pass the element's own name, or parentMenuElement`
      );
    case 'other-parent':
      return `${describe(outcome.entry)} is not under submenu '${args.parentMenuElement}' in ${self}`;
    case 'not-empty':
      return (
        `Submenu '${fromXmlText(outcome.entry.name)}' of ${self} still holds ${outcome.entry.children.length} ` +
        `element(s): ${listed(outcome.entry.children)}. Remove those first`
      );
  }
}

export async function removeMenuElementFromFile(
  filePath: string,
  args: { menuElementName: string; parentMenuElement?: string },
  symbolIndex: unknown,
): Promise<ModifyBridgeResult> {
  return withFileLock(filePath, async () => {
    const xml = (await fs.readFile(filePath, 'utf-8')).replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
    const name = args.menuElementName.trim();
    const self = path.basename(filePath, '.xml');
    const outcome = removeMenuElement(xml, { name, parent: args.parentMenuElement });
    if (outcome.kind !== 'not-found' && outcome.kind !== 'removed') return refused(refusalFor(outcome, self, args));

    const others = (await otherFiles(self, symbolIndex)).map(f => ({
      name: f.name,
      elements: menuElements(f.xml) ?? [],
    }));
    if (outcome.kind === 'not-found') {
      const escaped = escapeXml(name);
      const owner = others.find(f => f.elements.some(e => same(e.name, escaped) || same(e.menuItem, escaped)));
      return refused(
        owner
          ? `'${name}' is not in ${self} but in ${owner.name}: an operation removes only what its own file adds`
          : `${self} has no element '${name}'. Its elements: ${listed(outcome.elements.map(e => e.name)) || '(none)'}`,
      );
    }

    // Entries that stay, in this file and the others, and point at the removed element.
    const { entry } = outcome;
    const remaining = [{ name: self, elements: menuElements(outcome.xml) ?? [] }, ...others].flatMap(f =>
      f.elements.map(e => ({ file: f.name, e })),
    );
    const inside = entry.type === 'SubMenu' ? remaining.filter(r => same(r.e.parent, entry.name)) : [];
    if (inside.length) {
      return refused(
        `Submenu '${fromXmlText(entry.name)}' still holds elements that other entries place there: ` +
          `${inside
            .slice(0, MAX_LISTED)
            .map(r => `'${fromXmlText(r.e.name)}' (${r.file})`)
            .join(', ')}. ` +
          'Without the submenu they are missing from the menu, and the build may not report it. Remove those first',
      );
    }
    const after = remaining.filter(r => same(r.e.previousSibling, entry.name));
    await writeFileAtomic(filePath, normalizeD365Xml(outcome.xml));
    return {
      success: true,
      message:
        `✅ ${ELEMENT_KIND_LABEL[entry.type] ?? 'Element'} ${describe(entry)} removed from ${self}. File: ${filePath}` +
        (after.length
          ? `\n⚠️ Placed after the removed element: ${after.map(r => `'${fromXmlText(r.e.name)}' (${r.file})`).join(', ')}. ` +
            'Check their <PreviousSibling>: a build can pass without reporting a missing one, and the element is then shown at another position.'
          : ''),
    };
  });
}

export const removeMenuElementOperation: ModifyOperation = {
  name: 'remove-menu-element',
  spec: MENU_OP_SPECS['remove-menu-element'],
  async run({ actualFilePath, args, symbolIndex }) {
    const a = args as { menuElementName?: string; parentMenuElement?: string };
    if (!a.menuElementName?.trim()) return { bridgeResult: null };
    return {
      bridgeResult: viaXmlFallback(
        await removeMenuElementFromFile(
          actualFilePath,
          { menuElementName: a.menuElementName, parentMenuElement: a.parentMenuElement },
          symbolIndex,
        ),
      ),
    };
  },
};
