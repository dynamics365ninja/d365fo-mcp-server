/**
 * Set the plain-value element that a property path names, e.g. "Fields.AccountNum.Label".
 *
 * The path is resolved against the tree, every part of it. Using the last part alone and the only
 * element of that name changed another field, or a control, under a reported success (H-076).
 */
import { placeRootElement, removeRootElement } from './rootElementEdit.js';
import { rootElementOrder, rootScalarNames } from './rootElementOrder.js';
import { escapeXml } from './xmlEscape.js';
import { createXmlTokenScanner } from './xmlScan.js';

export type ElementPathEdit =
  | { ok: true; xml: string; changed: boolean; where: string }
  | { ok: false; error: string };

interface Node {
  tag: string;
  attributes: string;
  parent?: Node;
  children: Node[];
  /** Text of its <Name>, which says which member of a collection it is. */
  label?: string;
  start: number;
  end: number;
  contentAt: number;
  contentEnd: number;
}

function parseTree(xml: string): Node | undefined {
  const scanner = createXmlTokenScanner();
  let root: Node | undefined;
  let open: Node | undefined;
  let token: RegExpExecArray | null;
  while ((token = scanner.exec(xml)) !== null) {
    const [text, closing, tag, attributes, selfClosing] = token;
    const end = token.index + text.length;
    if (closing) {
      if (!open) return root;
      open.contentEnd = token.index;
      open.end = end;
      if (open.tag === 'Name' && open.parent) open.parent.label ??= xml.slice(open.contentAt, token.index).trim();
      open = open.parent;
      if (!open) return root;
    } else if (tag) {
      const node: Node = { tag, attributes, parent: open, children: [], start: token.index, end, contentAt: end, contentEnd: end };
      open?.children.push(node);
      root ??= node;
      if (selfClosing !== '/') open = node;
    }
  }
  return undefined; // the root does not close
}

const same = (a: string | undefined, b: string): boolean => a?.toLowerCase() === b.toLowerCase();

/** A member of a collection goes by its name, anything else by its element. */
const named = (node: Node, part: string): boolean =>
  same(node.label ?? node.tag, part) || (!node.parent && same(node.tag, part));

/** Whether the last of `parts` names `node` and each part before it the next element up, without a gap. */
function reaches(node: Node, parts: readonly string[]): boolean {
  let at: Node | undefined = node;
  for (let i = parts.length - 1; i >= 0; i--, at = at.parent) if (!at || !named(at, parts[i])) return false;
  return true;
}

/** The elements `parts` name read from the root down, else those they name further in. */
function ownersAt(root: Node, parts: readonly string[]): Node[] {
  const rest = named(root, parts[0]) ? parts.slice(1) : parts;
  let level = [root];
  for (const part of rest) level = level.flatMap(n => n.children.filter(c => named(c, part)));
  return level.length > 0 ? level : [...walk(root)].filter(n => reaches(n, parts));
}

function* walk(node: Node): Generator<Node> {
  yield node;
  for (const child of node.children) yield* walk(child);
}

/** "Fields.AccountNum.Label": the element or member, and up to two levels above it. */
function pathOf(node: Node): string {
  const parts = [node.label ?? node.tag];
  for (let at = node.parent; at?.parent && parts.length < 3; at = at.parent) parts.unshift(at.label ?? at.tag);
  return parts.join('.');
}

const list = (nodes: Node[]): string =>
  nodes.slice(0, 5).map(pathOf).join(', ') + (nodes.length > 5 ? ` and ${nodes.length - 5} more` : '');

/** The metamodel type of an element: `i:type` says which of several it is. */
const typeOf = (node: Node): string => /\bi:type="(?:\w+:)?(\w+)"/.exec(node.attributes)?.[1] ?? node.tag;

/** Hold text, so a "No" that stands there is a word. Any other element stating Yes or No takes only those. */
const TEXT = /^(Label|HelpText|Help|GroupPrompt|Caption|Text|Title|Description|DeveloperDocumentation|CollectionLabel|Value)$/i;

/** `value` as the metamodel spells it for a property of `type`, or why it is none; undefined when there is nothing to check. */
export type ValueCheck = (type: string, property: string, value: string) => { value: string; isDefault?: boolean } | { refusal: string } | undefined;

/** What the path cannot be taken for; null when its owner is one element. */
function ownerOf(root: Node, parts: readonly string[], property: string): Node | string {
  if (parts.length === 0) {
    const design = root.tag === 'AxForm' ? root.children.find(c => c.tag === 'Design') : undefined;
    const states = (n: Node): boolean => n.children.some(c => same(c.tag, property));
    return design && !states(root) && states(design) ? design : root;
  }
  const owners = ownersAt(root, parts);
  if (owners.length === 1) return owners[0];
  return owners.length === 0
    ? `no element '${parts.join('.')}' in the file`
    : `'${parts.join('.')}' names ${owners.length} elements: ${list(owners)}`;
}

/**
 * The document with the named element set to `value`; an empty value removes it. Undefined when
 * a path of one part names nothing in the file at all: it may be a property at its default.
 */
export function setElementAtPath(xml: string, path: string, value: string, check?: ValueCheck): ElementPathEdit | undefined {
  const parts = path.split(/[./]/).map(p => p.trim());
  const property = parts.pop()!;
  const refuse = (why: string): ElementPathEdit => ({ ok: false, error: `'${path}': ${why}.` });
  if (!property || parts.includes('')) return refuse('a part of the path is empty');
  const root = parseTree(xml);
  if (!root) return refuse('the file is not well-formed XML');

  const elsewhere = (): string => {
    const found = [...walk(root)].filter(n => same(n.tag, property));
    return found.length ? `. <${found[0].tag}> stands at: ${list(found)}` : '';
  };
  const owner = ownerOf(root, parts, property);
  if (typeof owner === 'string') return refuse(owner + (owner.startsWith('no ') ? elsewhere() : ''));

  /** The property put where the platform reads it from, for a member whose type is known. */
  const addTo = (member: Node): ElementPathEdit => {
    const type = typeOf(member);
    const order = rootElementOrder(type);
    const states = `. It states: ${member.children.map(c => c.tag).join(', ') || 'nothing'}`;
    if (!order) return refuse(`${pathOf(member)} does not state <${property}>${states}`);
    const name = order.find(n => same(n, property));
    const scalars = rootScalarNames(type)!;
    if (!name) return refuse(`'${property}' is not a property of ${type}. Properties: ${[...scalars].filter(n => n !== 'Name' && n !== 'Tags').join(', ')}`);
    if (!scalars.has(name)) return refuse(`<${name}> of ${type} contains child elements, not a text value`);
    const checked = check?.(type, name, value);
    if (checked && 'refusal' in checked) return refuse(checked.refusal.replace(/\.$/, ''));
    const where = `${pathOf(member)}.${name}`;
    if (checked?.isDefault) return { ok: true, changed: false, where, xml };
    const placed = placeRootElement(xml.slice(member.start, member.end), order, name, `<${name}>${escapeXml(checked?.value ?? value)}</${name}>`);
    if (placed === null) return refuse(`${pathOf(member)} is not closed`);
    return { ok: true, changed: true, where, xml: xml.slice(0, member.start) + placed + xml.slice(member.end) };
  };

  const found = owner.children.filter(c => same(c.tag, property));
  if (found.length === 0) {
    if (parts.length === 0) {
      const other = elsewhere();
      return other ? refuse(`the object itself has no such element${other}`) : undefined;
    }
    if (owner === root) return refuse(`a property of the object itself. Pass "${property}" alone`);
    if (value.trim() === '') return { ok: true, changed: false, where: `${pathOf(owner)}.${property}`, xml };
    return addTo(owner);
  }
  if (found.length > 1) return refuse(`${pathOf(owner)} has ${found.length} <${found[0].tag}> elements`);

  const node = found[0];
  if (node.tag === 'Name') return refuse('a name is not a property. Use a rename operation');
  const old = xml.slice(node.contentAt, node.contentEnd);
  if (node.children.length > 0) return refuse(`<${node.tag}> contains child elements, not a text value`);
  const ownerType = typeOf(owner);
  if (rootElementOrder(ownerType)?.includes(node.tag) && !rootScalarNames(ownerType)?.has(node.tag)) {
    return refuse(`<${node.tag}> contains child elements, not a text value`);
  }
  if (old.includes('<![CDATA[')) return refuse(`<${node.tag}> holds source code. Use operation="replace-code"`);
  const where = pathOf(node);
  if (value.trim() === '') return { ok: true, changed: true, where, xml: removeRootElement(xml, { name: node.tag, start: node.start, end: node.end }) };

  const checked = check?.(typeOf(owner), node.tag, value);
  if (checked && 'refusal' in checked) return refuse(checked.refusal.replace(/\.$/, ''));
  let text = checked?.value ?? value;
  if (!checked && /^(Yes|No)$/.test(old.trim()) && !TEXT.test(node.tag)) {
    if (/^(true|yes)$/i.test(value.trim())) text = 'Yes';
    else if (/^(false|no)$/i.test(value.trim())) text = 'No';
    else return refuse(`'${value}' is not a value of it. Valid values: Yes, No`);
  }
  const attributes = node.attributes.replace(/\s+i:nil="[^"]*"/, '').trimEnd();
  const written = `<${node.tag}${attributes}>${escapeXml(text)}</${node.tag}>`;
  const updated = xml.slice(0, node.start) + written + xml.slice(node.end);
  return { ok: true, changed: old !== escapeXml(text), where, xml: updated };
}
