/**
 * add-part: a part reference (FactBox, info part, form part) in the <Parts> of a form or a form extension.
 *
 * Nothing wrote <Parts> before: an agent that needed a FactBox on a form had to hand-edit XML.
 * The shapes are the ones the platform serializer writes (Microsoft.Dynamics.AX.Metadata.dll):
 *
 *   AxForm:          <Parts><AxFormPartReference xmlns="">{Name, DataSource, DataSourceRelation,
 *                    ElementPosition, IsLinked, MenuItemName, PartLocation, RunMode}</AxFormPartReference></Parts>
 *   AxFormExtension: <Parts><AxFormExtensionPartReference xmlns="">{Name, FormPartReference{…the same…},
 *                    PositionType, PreviousSibling}</AxFormExtensionPartReference></Parts>
 *
 * Elements in alphabetical order after Name, and values equal to the type's default left out
 * (IsLinked Auto, RunMode Local, PartLocation Auto), as the serializer does. Every shipped form
 * has <Parts> as its last element; an extension has it between <DataSources> and
 * <PropertyModifications>. A missing collection is created there.
 *
 * Input is LF text: the caller normalizes the file and writes it back with normalizeD365Xml.
 */

import { type XmlNode, parseNodes, firstChild, textValueOf, lineIndentOf } from '../../utils/xmlNodeTree.js';
import { escapeXml } from '../../utils/xmlEscape.js';

export interface FormPartSpec {
  partName: string;
  /** Display menu item that opens the part. Defaults to partName, as in nearly every shipped reference. */
  menuItemName?: string;
  dataSource?: string;
  dataSourceRelation?: string;
  isLinked?: string | boolean;
  runMode?: string;
  partLocation?: string;
  previousSibling?: string;
  positionType?: string;
}

export type AddFormPartOutcome =
  | { kind: 'unsupported' }
  | { kind: 'refused'; reason: string }
  | { kind: 'already-present'; menuItemName: string }
  | { kind: 'added'; xml: string; placement: string; menuItemName: string };

const UNIT = '\t';
const MAX_POSITION = 2147483647;

const ENUMS = {
  isLinked: { values: ['No', 'Yes', 'Auto'], fallback: 'Auto' },
  runMode: { values: ['Remote', 'Local'], fallback: 'Local' },
  partLocation: { values: ['Auto', 'PreviewPane'], fallback: 'Auto' },
} as const;

const eq = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const isIdentifier = (s: string) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(s);

/** The value as the metadata spells it, undefined when omitted or the default, or an error text. */
function enumValue(name: keyof typeof ENUMS, raw: unknown): { value?: string; error?: string } {
  if (raw === undefined || raw === null || raw === '') return {};
  const text = typeof raw === 'boolean' && name === 'isLinked' ? (raw ? 'Yes' : 'No') : String(raw).trim();
  const { values, fallback } = ENUMS[name];
  const hit = values.find(v => eq(v, text));
  if (!hit) return { error: `${name} '${text}' is not a value of the property. Use one of: ${values.join(', ')}.` };
  return hit === fallback ? {} : { value: hit };
}

const childText = (xml: string, n: XmlNode, name: string): string => {
  const c = firstChild(n, name);
  return c ? textValueOf(xml, c).trim() : '';
};

/** The <Name> a part entry is known by: the reference itself on a form, the wrapper on an extension. */
const entryName = (xml: string, entry: XmlNode): string => childText(xml, entry, 'Name');

/** The menu item of a part entry, wherever its reference sits. */
function entryMenuItem(xml: string, entry: XmlNode): string {
  const ref = entry.name === 'AxFormExtensionPartReference' ? firstChild(entry, 'FormPartReference') : entry;
  return ref ? childText(xml, ref, 'MenuItemName') : '';
}

/** Insert `block` (complete lines, no trailing newline) as children of `parent`, before `beforeChild` or at the end. */
function insertInto(xml: string, parent: XmlNode, block: string, beforeChild: XmlNode | undefined): string {
  if (parent.selfClosing) {
    const indent = lineIndentOf(xml, parent.start);
    const openTag = xml.slice(parent.start, parent.end).replace(/\s*\/>$/, '>');
    return `${xml.slice(0, parent.start)}${openTag}\n${block}\n${indent}</${parent.name}>${xml.slice(parent.end)}`;
  }
  if (beforeChild) {
    const lineStart = xml.lastIndexOf('\n', beforeChild.start) + 1;
    return `${xml.slice(0, lineStart)}${block}\n${xml.slice(lineStart)}`;
  }
  const children = parent.children;
  const after = children.length ? children[children.length - 1].end : parent.openEnd;
  const tail = children.length ? '' : `\n${lineIndentOf(xml, parent.start)}`;
  return `${xml.slice(0, after)}\n${block}${tail}${xml.slice(children.length ? after : parent.closeStart)}`;
}

/** The <AxFormPartReference> body lines at `depth`. */
function referenceBody(spec: Required<Pick<FormPartSpec, 'partName' | 'menuItemName'>> & {
  dataSource?: string; dataSourceRelation?: string; elementPosition?: number;
  isLinked?: string; runMode?: string; partLocation?: string;
}, depth: number): string[] {
  const at = UNIT.repeat(depth);
  const line = (tag: string, value: string | number | undefined) =>
    value === undefined || value === '' ? [] : [`${at}<${tag}>${escapeXml(String(value))}</${tag}>`];
  return [
    ...line('Name', spec.partName),
    ...line('DataSource', spec.dataSource),
    ...line('DataSourceRelation', spec.dataSourceRelation),
    ...line('ElementPosition', spec.elementPosition),
    ...line('IsLinked', spec.isLinked),
    ...line('MenuItemName', spec.menuItemName),
    ...line('PartLocation', spec.partLocation),
    ...line('RunMode', spec.runMode),
  ];
}

export function addFormPartReference(xml: string, spec: FormPartSpec): AddFormPartOutcome {
  const root = parseNodes(xml);
  if (!root || (root.name !== 'AxForm' && root.name !== 'AxFormExtension')) return { kind: 'unsupported' };
  const isExtension = root.name === 'AxFormExtension';

  // ── Parameters ─────────────────────────────────────────────────────────────
  const partName = (spec.partName ?? '').trim();
  const menuItemName = (spec.menuItemName ?? '').trim() || partName;
  if (!isIdentifier(partName)) return { kind: 'refused', reason: `partName '${partName}' is not a valid AOT name.` };
  if (!isIdentifier(menuItemName)) return { kind: 'refused', reason: `menuItemName '${menuItemName}' is not a valid AOT name.` };
  const enums: Record<string, string | undefined> = {};
  for (const name of Object.keys(ENUMS) as Array<keyof typeof ENUMS>) {
    const { value, error } = enumValue(name, spec[name]);
    if (error) return { kind: 'refused', reason: error };
    enums[name] = value;
  }
  const previousSibling = (spec.previousSibling ?? '').trim();
  let positionType = (spec.positionType ?? '').trim();
  if (positionType) {
    const hit = ['Begin', 'End', 'AfterItem'].find(v => eq(v, positionType));
    if (!hit) return { kind: 'refused', reason: `positionType '${positionType}' is not Begin, End or AfterItem.` };
    positionType = hit;
  }
  if (positionType === 'AfterItem' && !previousSibling) {
    return { kind: 'refused', reason: 'positionType AfterItem needs previousSibling: the part to place this one after.' };
  }
  if (previousSibling && positionType && positionType !== 'AfterItem') {
    return { kind: 'refused', reason: `previousSibling places the part after another one, positionType ${positionType} somewhere else. Pass one of the two.` };
  }
  const dataSource = (spec.dataSource ?? '').trim();
  const dataSourceRelation = (spec.dataSourceRelation ?? '').trim();
  if (dataSourceRelation && !dataSource) {
    return { kind: 'refused', reason: 'dataSourceRelation needs dataSource: the relation is looked up from that data source.' };
  }

  // ── The data source, where the file can tell ──────────────────────────────
  // A form lists all its data sources. An extension sees only its own: the base form's are not in this file.
  if (dataSource && !isExtension) {
    const names = (firstChild(root, 'DataSources')?.children ?? [])
      .filter(n => /^AxForm\w*DataSource\w*$/.test(n.name))
      .map(n => childText(xml, n, 'Name'))
      .filter(Boolean);
    if (!names.some(n => eq(n, dataSource))) {
      return {
        kind: 'refused',
        reason: `the form has no data source '${dataSource}'` + (names.length ? ` (it has: ${names.join(', ')}).` : ' (it has none).'),
      };
    }
  }

  // ── Existing parts ────────────────────────────────────────────────────────
  const parts = firstChild(root, 'Parts');
  const entryTag = isExtension ? 'AxFormExtensionPartReference' : 'AxFormPartReference';
  const entries = (parts?.children ?? []).filter(n => n.name === entryTag);
  const existing = entries.find(e => eq(entryName(xml, e), partName));
  if (existing) {
    const has = entryMenuItem(xml, existing);
    if (eq(has, menuItemName)) return { kind: 'already-present', menuItemName: has };
    return {
      kind: 'refused',
      reason: `the ${isExtension ? 'extension' : 'form'} already has a part '${partName}', opening '${has || '(no menu item)'}', ` +
        `not '${menuItemName}'. Pick another partName.`,
    };
  }

  // ── Where it goes ─────────────────────────────────────────────────────────
  let before: XmlNode | undefined;
  let afterEntry: XmlNode | undefined;
  let placement: string;
  if (!isExtension && previousSibling) {
    const index = entries.findIndex(e => eq(entryName(xml, e), previousSibling));
    if (index < 0) {
      const names = entries.map(e => entryName(xml, e));
      return {
        kind: 'refused',
        reason: `the form has no part '${previousSibling}' to place this one after` +
          (names.length ? ` (it has: ${names.join(', ')}).` : ' (it has none).'),
      };
    }
    afterEntry = entries[index];
    before = entries[index + 1];
    placement = `after part '${entryName(xml, afterEntry)}'`;
  } else if (!isExtension && positionType === 'Begin') {
    before = entries[0];
    placement = 'first';
  } else if (!isExtension) {
    afterEntry = entries[entries.length - 1];
    placement = 'last';
  } else {
    placement = previousSibling ? `after part '${previousSibling}' of the base form` : positionType === 'Begin' ? 'first' : 'last';
  }

  // A form whose parts all carry ElementPosition gets one between its neighbours; otherwise none,
  // like the shipped forms that order their parts by file position alone.
  let elementPosition: number | undefined;
  if (!isExtension && entries.length > 0) {
    const positions = entries.map(e => childText(xml, e, 'ElementPosition'));
    if (positions.every(p => /^\d+$/.test(p))) {
      const low = afterEntry ? Number(childText(xml, afterEntry, 'ElementPosition')) : 0;
      const high = before ? Number(childText(xml, before, 'ElementPosition')) : MAX_POSITION;
      if (high - low >= 2) elementPosition = Math.floor((low + high) / 2);
    }
  }

  // ── The entry ─────────────────────────────────────────────────────────────
  const reference = {
    partName, menuItemName, dataSource: dataSource || undefined, dataSourceRelation: dataSourceRelation || undefined,
    elementPosition, isLinked: enums.isLinked, runMode: enums.runMode, partLocation: enums.partLocation,
  };
  let block: string;
  if (isExtension) {
    const extPosition = previousSibling ? 'AfterItem' : positionType || 'End';
    block = [
      `${UNIT.repeat(2)}<${entryTag} xmlns="">`,
      `${UNIT.repeat(3)}<Name>${escapeXml(partName)}</Name>`,
      `${UNIT.repeat(3)}<FormPartReference>`,
      ...referenceBody(reference, 4),
      `${UNIT.repeat(3)}</FormPartReference>`,
      // End is the type's default (a new AxFormExtensionPartReference has PositionType End): the
      // serializer leaves it out, and an omitted PositionType reads back as End. Begin is written,
      // as the shipped extensions that add a part at the top do.
      ...(extPosition === 'End' ? [] : [`${UNIT.repeat(3)}<PositionType>${extPosition}</PositionType>`]),
      ...(previousSibling ? [`${UNIT.repeat(3)}<PreviousSibling>${escapeXml(previousSibling)}</PreviousSibling>`] : []),
      `${UNIT.repeat(2)}</${entryTag}>`,
    ].join('\n');
  } else {
    block = [`${UNIT.repeat(2)}<${entryTag} xmlns="">`, ...referenceBody(reference, 3), `${UNIT.repeat(2)}</${entryTag}>`].join('\n');
  }

  // ── Write ─────────────────────────────────────────────────────────────────
  let updated: string;
  if (parts) {
    updated = insertInto(xml, parts, block, isExtension ? (positionType === 'Begin' ? entries[0] : undefined) : before);
  } else {
    const holder = `${UNIT}<Parts>\n${block}\n${UNIT}</Parts>`;
    const anchor = isExtension ? firstChild(root, 'PropertyModifications') : undefined;
    const at = anchor ? xml.lastIndexOf('\n', anchor.start) + 1 : xml.lastIndexOf('\n', root.closeStart) + 1;
    updated = `${xml.slice(0, at)}${holder}\n${xml.slice(at)}`;
  }
  return { kind: 'added', xml: updated, placement, menuItemName };
}

export type RemoveFormPartOutcome =
  | { kind: 'unsupported' }
  | { kind: 'refused'; reason: string }
  | { kind: 'removed'; xml: string; menuItemName: string; left: number };

/**
 * remove-part: take a part reference out of the <Parts> of a form or a form extension, the
 * counterpart of add-part. On an extension only the parts the extension itself adds are in the
 * file: a part of the base form cannot be removed from an extension, and the refusal says so.
 * A <Parts> left empty is written as `<Parts />`, the shape shipped forms without parts carry.
 */
export function removeFormPartReference(xml: string, partNameRaw: string): RemoveFormPartOutcome {
  const root = parseNodes(xml);
  if (!root || (root.name !== 'AxForm' && root.name !== 'AxFormExtension')) return { kind: 'unsupported' };
  const isExtension = root.name === 'AxFormExtension';
  const partName = (partNameRaw ?? '').trim();
  if (!isIdentifier(partName)) return { kind: 'refused', reason: `partName '${partName}' is not a valid AOT name.` };

  const parts = firstChild(root, 'Parts');
  const entryTag = isExtension ? 'AxFormExtensionPartReference' : 'AxFormPartReference';
  const entries = (parts?.children ?? []).filter(n => n.name === entryTag);
  const entry = entries.find(e => eq(entryName(xml, e), partName));
  if (!parts || !entry) {
    const names = entries.map(e => entryName(xml, e));
    const listed = names.length ? ` (it has: ${names.join(', ')})` : ' (it has none)';
    const baseNote = isExtension
      ? ' An extension lists only the parts it adds. A part of the base form cannot be removed through an extension.'
      : '';
    return { kind: 'refused', reason: `the ${isExtension ? 'extension' : 'form'} has no part '${partName}'${listed}.${baseNote}` };
  }

  const menuItemName = entryMenuItem(xml, entry);
  let updated: string;
  if (entries.length === 1 && parts.children.length === 1) {
    const lineStart = xml.lastIndexOf('\n', parts.start) + 1;
    const lineEnd = xml.indexOf('\n', parts.end);
    updated = `${xml.slice(0, lineStart)}${lineIndentOf(xml, parts.start)}<Parts />${lineEnd < 0 ? '' : xml.slice(lineEnd)}`;
  } else {
    const lineStart = xml.lastIndexOf('\n', entry.start) + 1;
    const lineEnd = xml.indexOf('\n', entry.end);
    updated = xml.slice(0, lineStart) + (lineEnd < 0 ? '' : xml.slice(lineEnd + 1));
  }
  return { kind: 'removed', xml: updated, menuItemName, left: entries.length - 1 };
}
