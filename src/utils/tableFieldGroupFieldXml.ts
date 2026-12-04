/**
 * remove-field-from-field-group: take one field out of a field group on a table or table extension.
 *
 * add-field-to-field-group has two destinations on a table extension, and this is the undo for both:
 *
 *   <FieldGroups>                      the extension's OWN groups (AxTableFieldGroup)
 *   <FieldGroupExtensions>             entries that extend a BASE-table group (AxTableFieldGroupExtension)
 *
 * remove-field-group cannot be that undo for the second: a base group belongs to the base table, so
 * removing it is refused (correctly), and until now there was no way to take back a single field
 * entry written into <FieldGroupExtensions>. An entry left with no fields is dropped altogether —
 * an <AxTableFieldGroupExtension> that extends a group by nothing means nothing and only clutters
 * the file — and an emptied <FieldGroupExtensions> collapses to <FieldGroupExtensions />, the
 * spelling the serializer uses.
 *
 * Pure and offset-preserving, like the other metadata writers: every byte that is not part of the
 * removed element is left exactly as it was.
 */

import { type XmlNode, parseNodes, firstChild, textValueOf } from './xmlNodeTree.js';

export type RemoveFieldFromFieldGroupResult =
  | { kind: 'removed'; xml: string; detail: string }
  /** The field is not in the group (or the group has no such entry): nothing to undo. */
  | { kind: 'absent'; detail: string }
  | { kind: 'group-not-found'; present: string[] }
  | { kind: 'refused'; message: string }
  | { kind: 'unsupported' };

interface GroupHit {
  node: XmlNode;
  /** 'own' = <FieldGroups>/<AxTableFieldGroup>, 'extension' = <FieldGroupExtensions>/<AxTableFieldGroupExtension> */
  where: 'own' | 'extension';
}

/** Remove [start, end) together with the line it sat on, when it sat alone on it. */
function removeElementLine(xml: string, node: XmlNode): string {
  let from = node.start;
  while (from > 0 && (xml[from - 1] === '\t' || xml[from - 1] === ' ')) from--;
  if (from > 0 && xml[from - 1] === '\n') from--;
  else from = node.start;
  return xml.slice(0, from) + xml.slice(node.end);
}

/** `<Name>…</Name>` collection holding no children → `<Name />`, keeping any attributes on the open tag. */
function collapseCollection(xml: string, collectionStart: number, name: string): string {
  const open = new RegExp(`<${name}((?:\\s[^>]*?)?)>\\s*</${name}>`, 'y');
  open.lastIndex = collectionStart;
  const m = open.exec(xml);
  if (!m) return xml;
  const attrs = m[1].replace(/\s*\/$/, '');
  return xml.slice(0, collectionStart) + `<${name}${attrs} />` + xml.slice(collectionStart + m[0].length);
}

export function removeFieldFromFieldGroup(
  xml: string,
  spec: { groupName: string; fieldName: string },
): RemoveFieldFromFieldGroupResult {
  const root = parseNodes(xml);
  if (!root || (root.name !== 'AxTableExtension' && root.name !== 'AxTable')) return { kind: 'unsupported' };

  const groupKey = spec.groupName.toLowerCase();
  const fieldKey = spec.fieldName.toLowerCase();

  const hits: GroupHit[] = [];
  const present: string[] = [];
  const scan = (collectionName: string, itemName: string, where: GroupHit['where']): void => {
    const collection = firstChild(root, collectionName);
    if (!collection || collection.selfClosing) return;
    for (const item of collection.children) {
      if (item.name !== itemName) continue;
      const nameNode = firstChild(item, 'Name');
      const name = nameNode ? textValueOf(xml, nameNode) : '';
      present.push(where === 'extension' ? `${name} (extends a base group)` : name);
      if (name.toLowerCase() === groupKey) hits.push({ node: item, where });
    }
  };
  scan('FieldGroups', 'AxTableFieldGroup', 'own');
  if (root.name === 'AxTableExtension') scan('FieldGroupExtensions', 'AxTableFieldGroupExtension', 'extension');

  if (hits.length === 0) return { kind: 'group-not-found', present };
  if (hits.length > 1) {
    return {
      kind: 'refused',
      message:
        `Field group '${spec.groupName}' appears in both <FieldGroups> and <FieldGroupExtensions> of this file — ` +
        `refusing to guess which entry to take '${spec.fieldName}' out of. Nothing was written.`,
    };
  }
  const { node: group, where } = hits[0];

  const fields = firstChild(group, 'Fields');
  const entries = (fields && !fields.selfClosing ? fields.children : [])
    .filter(f => f.name === 'AxTableFieldGroupField');
  const dataFieldOf = (entry: XmlNode): string => {
    const df = firstChild(entry, 'DataField');
    return df ? textValueOf(xml, df) : '';
  };
  const matches = entries.filter(e => dataFieldOf(e).toLowerCase() === fieldKey);
  if (matches.length === 0) {
    const members = entries.map(dataFieldOf).filter(Boolean);
    return {
      kind: 'absent',
      detail:
        `'${spec.fieldName}' is not in field group '${spec.groupName}' of this ${root.name === 'AxTable' ? 'table' : 'extension'}` +
        `${where === 'extension' ? ' (its <FieldGroupExtensions> entry)' : ''} — nothing to remove` +
        `${members.length ? `. Fields listed there: ${members.join(', ')}` : '; the group lists no fields'}.`,
    };
  }

  const remaining = entries.length - matches.length;
  let updated: string;
  let detail: string;
  const label = where === 'extension' ? `<FieldGroupExtensions> entry '${spec.groupName}'` : `field group '${spec.groupName}'`;

  if (remaining > 0 || where === 'own') {
    // Remove the field entries back to front so the earlier offsets stay valid.
    updated = xml;
    for (const m of [...matches].sort((a, b) => b.start - a.start)) updated = removeElementLine(updated, m);
    if (remaining === 0) {
      // An own group keeps existing — remove-field-group is what deletes it.
      const reGroup = findGroup(updated, 'FieldGroups', 'AxTableFieldGroup', groupKey);
      const reFields = reGroup && firstChild(reGroup, 'Fields');
      if (reFields) updated = collapseCollection(updated, reFields.start, 'Fields');
      detail = `removed '${spec.fieldName}' from ${label}; the group is now empty and still exists (remove-field-group deletes it)`;
    } else {
      detail = `removed '${spec.fieldName}' from ${label} (${remaining} field(s) remain)`;
    }
  } else {
    // The extension entry's last field: the entry goes with it.
    updated = removeElementLine(xml, group);
    const re = parseNodes(updated);
    const coll = re && firstChild(re, 'FieldGroupExtensions');
    const emptied = !!coll && !coll.selfClosing && coll.children.length === 0;
    if (coll && emptied) updated = collapseCollection(updated, coll.start, 'FieldGroupExtensions');
    detail =
      `removed '${spec.fieldName}' from ${label}; it was the last field, so the whole entry was removed` +
      `${emptied ? ' and <FieldGroupExtensions> is now empty' : ''}`;
  }

  const check = parseNodes(updated);
  if (!check || check.name !== root.name) {
    return {
      kind: 'refused',
      message:
        `Internal check failed: removing '${spec.fieldName}' from '${spec.groupName}' produced XML that no longer ` +
        `parses. The file was left unchanged. Please report this with the table extension XML.`,
    };
  }
  return { kind: 'removed', xml: updated, detail };
}

function findGroup(xml: string, collectionName: string, itemName: string, groupKey: string): XmlNode | undefined {
  const root = parseNodes(xml);
  const collection = root && firstChild(root, collectionName);
  return collection?.children.find(c => {
    if (c.name !== itemName) return false;
    const n = firstChild(c, 'Name');
    return !!n && textValueOf(xml, n).toLowerCase() === groupKey;
  });
}
