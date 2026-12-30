/**
 * Taking one element out of an AxMenu or AxMenuExtension: a menu item, tile, menu
 * reference, separator or an empty submenu. Pure text edits; the file access and the
 * check against the other extensions are in write/ops/menu/removeElement.ts.
 *
 * In an extension a root entry is an <AxMenuExtensionElement> around the element, with
 * its <Parent> and position: the whole entry goes, not the element inside it.
 */
import { escapeXml } from '../../utils/xmlEscape.js';
import { type ElementSpan, child, childText, directChildren, iType, same } from './menuExtensionXml.js';

/** One element of a menu file. Names are as written in the file (XML-escaped). */
export interface MenuElementEntry {
  name: string;
  /** i:type without "AxMenuElement": MenuItem, SubMenu, MenuReference, Tile, Separator. */
  type: string;
  /** The menu item it opens, '' for none. */
  menuItem: string;
  /** Name of the submenu that holds it, '' = top level. */
  parent: string;
  /** Extension entries only: the element it is placed after. */
  previousSibling: string;
  /** Names of the elements directly inside a submenu. */
  children: string[];
  /** What to cut: the element, or the extension entry around it. */
  span: ElementSpan;
  collection: ElementSpan;
}

export type RemoveMenuElementResult =
  | { kind: 'removed'; xml: string; entry: MenuElementEntry }
  | { kind: 'not-found'; elements: MenuElementEntry[] }
  /** Several elements have the name, or none has it and several open the menu item of that name. */
  | { kind: 'ambiguous'; matches: MenuElementEntry[] }
  | { kind: 'other-parent'; entry: MenuElementEntry }
  | { kind: 'not-empty'; entry: MenuElementEntry }
  | { kind: 'unsupported' };

/** Every element of the file, at any depth. Null when it is no menu file with a collection. */
export function menuElements(source: string): MenuElementEntry[] | null {
  // A commented-out element is no element. Same length, so the spans fit the source.
  const xml = source.replace(/<!--[\s\S]*?-->/g, c => c.replace(/[<>]/g, ' '));
  const m = /<(AxMenu|AxMenuExtension)\b[^>]*>/.exec(xml);
  if (!m) return null;
  const root = { tag: m[1], open: m.index, openEnd: m.index + m[0].length, close: 0, end: 0, selfClosed: false };
  const elements = child(xml, root, 'Elements');
  if (!elements) return null;
  const out: MenuElementEntry[] = [];
  const walk = (collection: ElementSpan, parent: string) => {
    if (collection.selfClosed) return;
    for (const span of directChildren(xml, collection.openEnd)) {
      const wrapped = span.tag === 'AxMenuExtensionElement';
      const el = wrapped ? child(xml, span, 'MenuElement') : span;
      if (!el) continue;
      const name = childText(xml, el, 'Name') ?? '';
      const inner = child(xml, el, 'Elements');
      out.push({
        name,
        type: (iType(xml, el) ?? '').replace(/^AxMenuElement/, ''),
        menuItem: childText(xml, el, 'MenuItemName') ?? '',
        parent: wrapped ? (childText(xml, span, 'Parent') ?? '') : parent,
        previousSibling: wrapped ? (childText(xml, span, 'PreviousSibling') ?? '') : '',
        children:
          inner && !inner.selfClosed
            ? [...directChildren(xml, inner.openEnd)].map(c => childText(xml, c, 'Name') ?? '')
            : [],
        span,
        collection,
      });
      if (inner) walk(inner, name);
    }
  };
  walk(elements, '');
  return out;
}

/** Cut the element with its line, and write a collection it was the last one of as `<Elements />`. */
function cut(xml: string, { span, collection }: MenuElementEntry): string {
  const before = xml.slice(collection.openEnd, span.open);
  const after = xml.slice(span.end, collection.close);
  if (!before.trim() && !after.trim()) {
    return `${xml.slice(0, collection.open)}<${collection.tag} />${xml.slice(collection.end)}`;
  }
  return xml.slice(0, collection.openEnd) + before.replace(/\s*$/, '') + after + xml.slice(collection.close);
}

/**
 * Remove the element named `name`. When no element has that name, it may be the menu item an
 * element opens: an item placed twice in a menu has another element name the second time.
 */
export function removeMenuElement(xml: string, spec: { name: string; parent?: string }): RemoveMenuElementResult {
  const elements = menuElements(xml);
  if (!elements) return { kind: 'unsupported' };
  const name = escapeXml(spec.name.trim());
  const parent = spec.parent?.trim() ? escapeXml(spec.parent.trim()) : '';
  const byName = elements.filter(e => same(e.name, name));
  const all = byName.length ? byName : elements.filter(e => e.menuItem && same(e.menuItem, name));
  if (all.length === 0) return { kind: 'not-found', elements };
  const matches = parent ? all.filter(e => same(e.parent, parent)) : all;
  if (matches.length === 0) return { kind: 'other-parent', entry: all[0] };
  if (matches.length > 1) return { kind: 'ambiguous', matches };
  const [entry] = matches;
  if (entry.children.length) return { kind: 'not-empty', entry };
  return { kind: 'removed', xml: cut(xml, entry), entry };
}
