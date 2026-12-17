/**
 * Edit the elements directly under a document's root. Walked token by token: a name like
 * Label or Visible stands on the object and on its fields, and a text match takes either.
 */
import { createXmlTokenScanner } from './xmlScan.js';

export interface RootChild { name: string; start: number; end: number }

/** The elements directly under the root, and where the root closes (-1: it does not). */
function rootChildren(xml: string): { list: RootChild[]; close: number } {
  const list: RootChild[] = [];
  const scanner = createXmlTokenScanner();
  let depth = 0;
  let open: RootChild | undefined;
  let token: RegExpExecArray | null;
  while ((token = scanner.exec(xml)) !== null) {
    const [text, closing, starting, , selfClosing] = token;
    if (closing) {
      depth--;
      if (depth === 1 && open) open.end = token.index + text.length;
      if (depth === 0) return { list, close: token.index };
    } else if (starting) {
      if (depth === 1) list.push(open = { name: starting, start: token.index, end: token.index + text.length });
      if (selfClosing !== '/') depth++;
    }
  }
  return { list, close: -1 };
}

/** `at` moved back over the indentation in front of it. */
function lineStart(xml: string, at: number): number {
  let from = at;
  while (from > 0 && (xml[from - 1] === ' ' || xml[from - 1] === '\t')) from--;
  return from;
}

export function rootChild(xml: string, name: string): RootChild | undefined {
  return rootChildren(xml).list.find(c => c.name === name);
}

/** `xml` without `child` and the line it stood on. */
export function removeRootElement(xml: string, child: RootChild): string {
  const rest = /^[ \t]*\r?\n/.exec(xml.slice(child.end))?.[0].length ?? 0;
  return xml.slice(0, lineStart(xml, child.start)) + xml.slice(child.end + rest);
}

/**
 * `element` in place of the root's `name`, or in front of the first element that `order` puts
 * after it. Null when the root does not close.
 */
export function placeRootElement(xml: string, order: readonly string[], name: string, element: string): string | null {
  const { list, close } = rootChildren(xml);
  if (close < 0) return null;
  const existing = list.find(c => c.name === name);
  if (existing) return xml.slice(0, existing.start) + element + xml.slice(existing.end);
  const mine = order.indexOf(name);
  const next = list.find(c => order.indexOf(c.name) > mine);
  const at = lineStart(xml, next?.start ?? close);
  const indent = list.length ? xml.slice(lineStart(xml, list[0].start), list[0].start) : '\t';
  return `${xml.slice(0, at)}${indent}${element}${/\r\n/.test(xml) ? '\r\n' : '\n'}${xml.slice(at)}`;
}
