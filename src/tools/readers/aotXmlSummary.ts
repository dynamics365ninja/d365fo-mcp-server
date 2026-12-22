/**
 * A plain outline of one AOT XML file: its properties, then each child collection
 * with one line per entry.
 *
 * Tiles, KPIs, the workflow kinds, service groups and the query, view and menu-item
 * extensions have no reader of their own, and their XML is small and flat: a few
 * properties (`<MenuItemName>`, `<Category>`, `<Measurement>`) and a few lists
 * (`<SupportedElements>`, `<Services>`, `<Fields>`). Rendering that structure
 * generically gives every one of them a readable answer without a bespoke parser
 * per kind, and a kind Microsoft extends later still renders.
 */

export interface AxXmlNode {
  tag: string;
  /** Attributes, without the xmlns ones. `i:type` is the one that matters. */
  attrs: Record<string, string>;
  /** Text of a leaf (entities decoded, CDATA kept as is), undefined for a branch. */
  text?: string;
  children: AxXmlNode[];
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decode(s: string): string {
  return s.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);/gi, (_m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : _m;
    }
    return ENTITIES[e.toLowerCase()] ?? _m;
  });
}

function parseAttrs(src: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  for (const m of src.matchAll(/([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) {
    if (m[1] === 'xmlns' || m[1].startsWith('xmlns:')) continue;
    attrs[m[1]] = decode(m[3] ?? m[4] ?? '');
  }
  return attrs;
}

/**
 * Parse AOT XML into a tree. Tolerant: an unbalanced document returns what was
 * read so far rather than throwing, and the root is null only when there is no
 * element at all.
 */
export function parseAxXml(xml: string): AxXmlNode | null {
  const stack: AxXmlNode[] = [];
  let root: AxXmlNode | null = null;
  let text = '';
  const re = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!(?!\[CDATA\[)[^>]*>|<\/\s*([\w:.-]+)\s*>|<([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  for (const m of xml.replace(/^\uFEFF/, '').matchAll(re)) {
    if (m[1] !== undefined) { text += m[1]; continue; }
    if (m[6] !== undefined) { text += decode(m[6]); continue; }
    if (m[2] !== undefined) {
      const node = stack.pop();
      if (node && node.children.length === 0 && text.trim() !== '') node.text = text.trim();
      text = '';
      continue;
    }
    if (m[3] !== undefined) {
      const node: AxXmlNode = { tag: m[3], attrs: parseAttrs(m[4] ?? ''), children: [] };
      const parent = stack[stack.length - 1];
      if (parent) parent.children.push(node);
      else if (!root) root = node;
      text = '';
      if (m[5] !== '/') stack.push(node);
    }
  }
  return root;
}

/** The text of a direct child, or undefined. */
export function childText(node: AxXmlNode, tag: string): string | undefined {
  return node.children.find(c => c.tag === tag)?.text;
}

const isLeaf = (n: AxXmlNode) => n.children.length === 0;
const isEmpty = (n: AxXmlNode) => n.children.length === 0 && (n.text === undefined || n.text === '');

/** A list (every child is itself a branch) rather than a group of properties. */
function isCollection(n: AxXmlNode): boolean {
  return n.children.length > 0 && n.children.every(c => !isLeaf(c));
}

const MAX_VALUE = 160;
const clip = (s: string) => {
  const one = s.replace(/\s+/g, ' ').trim();
  return one.length > MAX_VALUE ? `${one.slice(0, MAX_VALUE - 1)}…` : one;
};

/** `Parent.Child=value` pairs for every non-empty leaf below a node. */
function flatten(node: AxXmlNode, prefix = '', out: Array<[string, string]> = []): Array<[string, string]> {
  for (const c of node.children) {
    if (isEmpty(c)) continue;
    const key = prefix ? `${prefix}.${c.tag}` : c.tag;
    if (isLeaf(c)) out.push([key, c.text ?? '']);
    else if (isCollection(c)) out.push([key, `${c.children.length} item(s)`]);
    else flatten(c, key, out);
  }
  return out;
}

/** One line for a collection entry: its Name first, then the rest. */
function entryLine(item: AxXmlNode, resolve: LabelResolver): string {
  const pairs = flatten(item);
  const nameIdx = pairs.findIndex(([k]) => k === 'Name');
  const head = nameIdx >= 0 ? `\`${pairs[nameIdx][1]}\`` : '';
  const type = item.attrs['i:type'] ? ` [${item.attrs['i:type']}]` : '';
  const rest = pairs
    .filter((_, i) => i !== nameIdx)
    .map(([k, v]) => `${k}=${clip(withLabel(v, resolve))}`);
  return `- ${head}${type}${rest.length ? `${head || type ? ' — ' : ''}${rest.join(', ')}` : ''}`;
}

/** Text for a label reference, or null. Supplied by the caller (it needs the index). */
export type LabelResolver = (ref: string) => string | null;

function withLabel(value: string, resolve: LabelResolver): string {
  if (!/^@[\w]+(:[\w.]+)?$/.test(value)) return value;
  const text = resolve(value);
  return text ? `${value} ("${clip(text)}")` : value;
}

export interface SummaryOptions {
  /** Entries shown per collection. */
  maxItems?: number;
  resolveLabel?: LabelResolver;
  /** Child tags left out (the root's SourceCode, say, which has its own reader). */
  skip?: string[];
}

/**
 * Markdown body for one parsed object: the root's properties, then its groups and
 * collections. Empty elements (`<Ranges />`) are left out, so an extension shows
 * only what it changes.
 */
export function renderAxXmlBody(root: AxXmlNode, options: SummaryOptions = {}): string {
  const maxItems = options.maxItems ?? 50;
  const resolve = options.resolveLabel ?? (() => null);
  const skip = new Set(['Name', ...(options.skip ?? [])]);
  const props: string[] = [];
  const sections: string[] = [];
  for (const c of root.children) {
    if (skip.has(c.tag) || isEmpty(c)) continue;
    if (isLeaf(c)) {
      props.push(`- ${c.tag}: ${clip(withLabel(c.text ?? '', resolve))}`);
    } else if (isCollection(c)) {
      const lines = c.children.slice(0, maxItems).map(i => entryLine(i, resolve));
      const more = c.children.length > maxItems ? `\n- … ${c.children.length - maxItems} more` : '';
      sections.push(`## ${c.tag} (${c.children.length})\n${lines.join('\n')}${more}`);
    } else {
      const pairs = flatten(c).map(([k, v]) => `- ${k}: ${clip(withLabel(v, resolve))}`);
      if (pairs.length) sections.push(`## ${c.tag}\n${pairs.join('\n')}`);
    }
  }
  const parts: string[] = [];
  if (props.length) parts.push(props.join('\n'));
  parts.push(...sections);
  return parts.join('\n\n');
}
