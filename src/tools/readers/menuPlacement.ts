/**
 * Where a menu item, or a whole menu, is placed: which menu or menu extension holds an
 * element that points at it, and under which submenu.
 *
 * Where-used in the cross-reference database is no substitute: it came back empty for an
 * item that a menu extension held, it is only as current as the last build with
 * cross-references, and for a menu it asks for the uses in X++ code alone. The AxMenu / AxMenuExtension files
 * are small and there are few of them, so they are read directly — through
 * findAotFilesInAllPackages, so a standard menu and a write-only companion (no
 * index) are covered too. A read-only server has the index rows of extensions it
 * has no file for; those are reported as not read rather than silently skipped.
 */
import * as fs from 'fs/promises';
import path from 'path';
import { child, childText, directChildren, iType, same, type ElementSpan } from '../xml/menuExtensionXml.js';
import { findAotFilesInAllPackages } from '../../utils/objectFileLookup.js';

export interface MenuFile {
  kind: 'menu' | 'menu-extension';
  /** AxMenu name, or "<Base>.<Suffix>" for an extension. */
  name: string;
  /** The menu an extension extends; the menu itself for a menu. */
  baseMenu: string;
  /** The model folder the file lies in. */
  model: string;
  xml: string;
}

export interface MenuPlacement {
  container: 'menu' | 'menu-extension';
  name: string;
  baseMenu: string;
  model: string;
  /** The element's own name inside the menu. */
  elementName: string;
  menuItemType: string;
  /** What names the target: a menu item element, a submenu that opens it, the menu itself, or a reference to a menu. */
  via: 'item' | 'submenu' | 'menu' | 'reference';
  /** Submenus from the top of the menu down to the one holding the item; empty = top level. */
  parentPath: string[];
  /** false when the top of parentPath is a submenu no read file defines (its base menu was not read). */
  parentResolved: boolean;
}

const xmlFile = (f: string) => f.toLowerCase().endsWith('.xml');

async function readFiles(kind: MenuFile['kind'], folder: string): Promise<MenuFile[]> {
  const files = await findAotFilesInAllPackages(folder, xmlFile).catch(() => [] as string[]);
  const xmls = await Promise.all(files.map(f => fs.readFile(f, 'utf-8').catch(() => null)));
  return files.flatMap((f, i) => {
    if (xmls[i] === null) return [];
    const name = path.basename(f, '.xml');
    return [{
      kind,
      name,
      baseMenu: kind === 'menu' ? name : name.split('.')[0],
      model: path.basename(path.dirname(path.dirname(f))),
      xml: xmls[i]!,
    }];
  });
}

/** How long the files read stay valid. Short: a lookup right after a write must see the write. */
const CACHE_MS = 5000;
let cached: { at: number; files: Promise<MenuFile[]> } | null = null;

/** Forget the files read; called after every write that indexes an object. */
export function resetMenuFileCache(): void {
  cached = null;
}

/**
 * Every AxMenu and AxMenuExtension file in the package folders, once per name: the same
 * model reachable under two roots (a source folder and a junction into the packages
 * folder) gives one file, not two. Cached for a few seconds and shared by concurrent
 * callers — a batch of ten menu-item lookups reads the folders once.
 */
export function readAllMenuFiles(): Promise<MenuFile[]> {
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.files;
  const files = (async () => {
    const [menus, extensions] = await Promise.all([
      readFiles('menu', 'AxMenu'),
      readFiles('menu-extension', 'AxMenuExtension'),
    ]);
    const seen = new Set<string>();
    return [...menus, ...extensions].filter(f => {
      const key = `${f.kind}:${f.name.toLowerCase()}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  })();
  cached = { at: Date.now(), files };
  files.catch(() => { if (cached?.files === files) cached = null; });
  return files;
}

/** Extensions the index lists, name and model; empty without an index. */
export function indexedExtensionRows(symbolIndex: any, model?: string): Array<{ name: string; model: string }> {
  try {
    const sql = `SELECT DISTINCT name, model FROM symbols WHERE type = 'menu-extension'` +
      (model ? ' AND model = ? COLLATE NOCASE' : '') + ' ORDER BY name';
    const stmt = symbolIndex.getReadDb().prepare(sql);
    return (model ? stmt.all(model) : stmt.all()) as Array<{ name: string; model: string }>;
  } catch {
    return [];
  }
}

/** Submenu name → its parent, over a menu and all its extensions (names are unique per menu). */
function parentMap(files: MenuFile[]): Map<string, string> {
  const parents = new Map<string, string>();
  const walk = (xml: string, collection: ElementSpan | null, parent: string) => {
    if (!collection || collection.selfClosed) return;
    for (const c of directChildren(xml, collection.openEnd)) {
      const wrapped = c.tag === 'AxMenuExtensionElement';
      const el = wrapped ? child(xml, c, 'MenuElement') : c;
      if (!el || iType(xml, el) !== 'AxMenuElementSubMenu') continue;
      const name = childText(xml, el, 'Name') ?? '';
      const p = wrapped ? (childText(xml, c, 'Parent') ?? '') : parent;
      parents.set(name.toLowerCase(), p);
      walk(xml, child(xml, el, 'Elements'), name);
    }
  };
  for (const f of files) {
    const rootTag = f.kind === 'menu' ? 'AxMenu' : 'AxMenuExtension';
    const m = new RegExp(`<${rootTag}\\b[^>]*>`).exec(f.xml);
    if (!m) continue;
    const root: ElementSpan = { tag: rootTag, open: m.index, openEnd: m.index + m[0].length, close: 0, end: 0, selfClosed: false };
    walk(f.xml, child(f.xml, root, 'Elements'), '');
  }
  return parents;
}

/** `submenu` and its ancestors, outermost first; `resolved` false when the chain ends at an unknown submenu. */
function chainTo(submenu: string, parents: Map<string, string>): { chain: string[]; resolved: boolean } {
  const chain: string[] = [];
  const seen = new Set<string>();
  let cur = submenu;
  while (cur && !seen.has(cur.toLowerCase())) {
    seen.add(cur.toLowerCase());
    chain.unshift(cur);
    const next = parents.get(cur.toLowerCase());
    if (next === undefined) return { chain, resolved: false };
    cur = next;
  }
  return { chain, resolved: true };
}

interface RawHit {
  file: MenuFile; elementName: string; menuItemType: string; directParent: string; via: MenuPlacement['via'];
}

/** How an element (`type` = its i:type, null for the menu itself) names the target; null when it does not. */
type Match = (xml: string, el: ElementSpan, type: string | null) => Pick<RawHit, 'menuItemType' | 'via'> | null;

const VIA_OF_TYPE: Record<string, MenuPlacement['via']> = { AxMenuElementMenuItem: 'item', AxMenuElementSubMenu: 'submenu' };

/** Elements that open a menu item. A submenu and a menu can open one too (a workspace). */
const opensItem = (item: string, itemType: string | undefined): Match => (xml, el, type) => {
  const via = type === null ? 'menu' : VIA_OF_TYPE[type];
  if (!via || !same(childText(xml, el, 'MenuItemName'), item)) return null;
  const menuItemType = childText(xml, el, 'MenuItemType') ?? 'Display';
  return itemType && !same(menuItemType, itemType) ? null : { menuItemType, via };
};

/** Elements that include another menu. */
const includesMenu = (menu: string): Match => (xml, el, type) =>
  (type === 'AxMenuElementMenuReference' && same(childText(xml, el, 'MenuName'), menu)
    ? { menuItemType: '', via: 'reference' }
    : null);

function scanCollection(
  file: MenuFile, collection: ElementSpan | null, target: string, match: Match, parent: string, out: RawHit[],
): void {
  if (!collection || collection.selfClosed) return;
  const xml = file.xml;
  for (const c of directChildren(xml, collection.openEnd)) {
    const wrapped = c.tag === 'AxMenuExtensionElement';
    const el = wrapped ? child(xml, c, 'MenuElement') : c;
    if (!el) continue;
    const here = wrapped ? (childText(xml, c, 'Parent') ?? '') : parent;
    const type = iType(xml, el);
    const hit = match(xml, el, type ?? '');
    if (hit) out.push({ file, elementName: childText(xml, el, 'Name') ?? target, directParent: here, ...hit });
    if (type === 'AxMenuElementSubMenu') {
      scanCollection(file, child(xml, el, 'Elements'), target, match, childText(xml, el, 'Name') ?? '', out);
    }
  }
}

/** The placements of `menuItem` among already-read menu files. Pure: no file access. */
export function placementsInFiles(files: MenuFile[], menuItem: string, itemType?: string): MenuPlacement[] {
  return matchesInFiles(files, menuItem, opensItem(menuItem, itemType));
}

/** The elements among already-read menu files that include the menu `menu`. */
export function menuReferencesInFiles(files: MenuFile[], menu: string): MenuPlacement[] {
  return matchesInFiles(files, menu, includesMenu(menu));
}

function matchesInFiles(files: MenuFile[], target: string, match: Match): MenuPlacement[] {
  const hits: RawHit[] = [];
  for (const f of files) {
    if (!f.xml.toLowerCase().includes(target.toLowerCase())) continue; // cheap pre-filter
    const rootTag = f.kind === 'menu' ? 'AxMenu' : 'AxMenuExtension';
    const m = new RegExp(`<${rootTag}\\b[^>]*>`).exec(f.xml);
    if (!m) continue;
    const root: ElementSpan = { tag: rootTag, open: m.index, openEnd: m.index + m[0].length, close: 0, end: 0, selfClosed: false };
    if (f.kind === 'menu') {
      // A menu can itself open an item (<MenuItemName> directly under AxMenu).
      const hit = match(f.xml, root, null);
      if (hit) hits.push({ file: f, elementName: f.name, directParent: '', ...hit });
    }
    scanCollection(f, child(f.xml, root, 'Elements'), target, match, '', hits);
  }
  const byBase = new Map<string, Map<string, string>>();
  return hits.map(h => {
    const key = h.file.baseMenu.toLowerCase();
    let parents = byBase.get(key);
    if (!parents) {
      parents = parentMap(files.filter(f => f.baseMenu.toLowerCase() === key));
      byBase.set(key, parents);
    }
    const { chain, resolved } = chainTo(h.directParent, parents);
    return {
      container: h.file.kind,
      name: h.file.name,
      baseMenu: h.file.baseMenu,
      model: h.file.model,
      elementName: h.elementName,
      menuItemType: h.menuItemType,
      via: h.via,
      parentPath: chain,
      parentResolved: resolved,
    };
  });
}

export interface MenuPlacementResult {
  placements: MenuPlacement[];
  filesRead: number;
  /** Extensions the index lists that no file was read for (name, model). */
  notRead: Array<{ name: string; model: string }>;
}

export async function findMenuItemPlacements(
  menuItem: string, symbolIndex: unknown, itemType?: string,
): Promise<MenuPlacementResult> {
  return placementsOf(files => placementsInFiles(files, menuItem, itemType), symbolIndex);
}

/** The menus and menu extensions that include the menu `menu`. */
export async function findMenuPlacements(menu: string, symbolIndex: unknown): Promise<MenuPlacementResult> {
  return placementsOf(files => menuReferencesInFiles(files, menu), symbolIndex);
}

async function placementsOf(find: (files: MenuFile[]) => MenuPlacement[], symbolIndex: unknown): Promise<MenuPlacementResult> {
  const files = await readAllMenuFiles();
  const have = new Set(files.filter(f => f.kind === 'menu-extension').map(f => f.name.toLowerCase()));
  return {
    placements: find(files),
    filesRead: files.length,
    notRead: indexedExtensionRows(symbolIndex).filter(r => !have.has(r.name.toLowerCase())),
  };
}

const where = (p: MenuPlacement) => {
  if (!p.parentPath.length) return 'top level';
  const path = p.parentPath.map(n => `**${n}**`).join(' › ');
  return `under ${path}${p.parentResolved ? '' : ` (partial path: the menu \`${p.baseMenu}\` that defines it was not read)`}`;
};

const how = (p: MenuPlacement) => {
  if (p.via === 'reference') return `menu reference \`${p.elementName}\``;
  const type = p.menuItemType !== 'Display' ? ` (${p.menuItemType})` : '';
  if (p.via === 'submenu') return `opened by submenu \`${p.elementName}\`${type}`;
  if (p.via === 'menu') return `opened by the menu itself${type}`;
  return `element \`${p.elementName}\`${type}`;
};

/** Markdown for the placements of a menu item or a menu; the same text for find_references and get_object_info. */
export function renderPlacements(target: string, r: MenuPlacementResult): string[] {
  const out = [`## Placed in menus (${r.placements.length})`, ''];
  if (r.filesRead === 0) {
    // Nothing was read, so nothing can be said about a menu: not even "not placed".
    out.push('This server has no AxMenu / AxMenuExtension files, so where menus place this cannot be told here. ' +
      'Ask a server that runs on the dev machine (the local companion).');
  } else if (r.placements.length === 0) {
    out.push(`No menu or menu extension in the ${r.filesRead} AxMenu/AxMenuExtension files read holds an element ` +
      `for \`${target}\`.`);
  } else {
    for (const p of r.placements) {
      out.push(`- ${p.container === 'menu' ? 'menu' : 'menu extension'} \`${p.name}\` (model ${p.model}): ` +
        `${where(p)}, ${how(p)}` +
        (p.container === 'menu-extension' ? ` — extends menu \`${p.baseMenu}\`` : ''));
    }
  }
  if (r.filesRead > 0 && r.notRead.length) {
    out.push('', `**Not read (${r.notRead.length}):** the index lists these menu extensions but this server has no file ` +
      `for them, so a placement in one is not shown: ` +
      r.notRead.slice(0, 20).map(n => `${n.name} (${n.model})`).join(', ') + (r.notRead.length > 20 ? ', …' : ''));
  }
  return out;
}
