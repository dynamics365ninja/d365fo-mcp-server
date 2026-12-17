/**
 * Canonical element order for AxTable XML.
 *
 * AxTable documents are ORDER-SENSITIVE and the deserializer drops misordered
 * property elements SILENTLY: the property is physically in the file, `validate_code`
 * happily reports "no violations", and xppbp then complains that it is missing
 * (BPErrorTableTitleField1NotDeclared / BPErrorLabelNotDefined /
 * BPErrorDeveloperDocumentationNotDefined) with no clue why.
 * See the 2026-07-21 eval sweep, finding #13.
 *
 * The order comes from the metamodel itself (rootElementOrder.ts). The list kept here by hand
 * had Modules ahead of ModifiedBy and Visible at the end, so writing Modules cost a table its
 * ModifiedBy and ModifiedDateTime, and a written Visible was never read (2026-12-17).
 */

import {
  renderSubscriberAccessLevel,
  setSubscriberAccessLevel,
  type SubscriberAccessLevel,
} from './subscriberAccessLevel.js';
import { escapeXml } from './xmlEscape.js';
import { placeRootElement } from './rootElementEdit.js';
import { rootElementOrder } from './rootElementOrder.js';

/** Full canonical order of everything that follows <SourceCode>. */
export const AX_TABLE_ELEMENT_ORDER: readonly string[] = rootElementOrder('AxTable')!.slice(2);

/**
 * Table-level property names that DO NOT EXIST in the AxTable metadata model and
 * are therefore silently ignored (or worse, make the document unreadable).
 * `AlternateKey` is index-level only — `<AxTableIndex><AlternateKey>Yes</AlternateKey>`
 * — but reads so naturally at table level that both the writer surface and the
 * validator missed it (findings #13).
 */
export const AX_TABLE_NON_EXISTENT_PROPERTIES: Record<string, string> = {
  AlternateKey:
    'AlternateKey is an INDEX property, not a table property. Put <AlternateKey>Yes</AlternateKey> ' +
    'inside the <AxTableIndex> that should act as the alternate key.',
  PrimaryKey:
    'There is no table-level PrimaryKey property. Use <PrimaryIndex> (and <ReplacementKey>) ' +
    'naming an existing index.',
  Index:
    'Indexes are declared as <AxTableIndex> entries inside <Indexes>, not as a table property.',
};

/** Canonical position of an element; unknown names sort last but keep relative order. */
export function axTableElementRank(name: string): number {
  const i = AX_TABLE_ELEMENT_ORDER.indexOf(name);
  return i === -1 ? Number.MAX_SAFE_INTEGER : i;
}

/**
 * Render a property map as canonically ordered `<Tag>value</Tag>` lines.
 * Entries whose value is undefined/null/'' are omitted — an empty
 * `<TitleField1 />` is not the same as an absent one to xppbp, and the shipped
 * tables omit properties they do not set.
 *
 * @param props  property name → value
 * @param indent line prefix (default one tab, matching AxTable XML)
 */
export function renderAxTableProperties(
  props: Record<string, string | number | SubscriberAccessLevel | undefined | null> & {
    SubscriberAccessLevel?: SubscriberAccessLevel;
  },
  indent = '\t',
): string {
  const names = Object.keys(props)
    .filter(n => props[n] !== undefined && props[n] !== null && String(props[n]).length > 0)
    .sort((a, b) => {
      const ra = axTableElementRank(a);
      const rb = axTableElementRank(b);
      return ra !== rb ? ra - rb : a.localeCompare(b);
    });
  return names
    .map(n => {
      const value = props[n];
      if (typeof value === 'object' && value !== null) {
        const element = renderSubscriberAccessLevel(value, indent);
        return element ? `${element}\n` : '';
      }
      return `${indent}<${n}>${value}</${n}>\n`;
    })
    .join('');
}

/**
 * Set (or, with an empty level, remove) the table's SubscriberAccessLevel in
 * canonical position. It has child elements, so it cannot go through
 * upsertAxTableProperty. Null when the document is not an AxTable.
 */
export function upsertAxTableSubscriberAccessLevel(xml: string, level: SubscriberAccessLevel): string | null {
  // Placed after its predecessors, not before the first known successor: real
  // tables put elements this order list does not know between it and TableGroup.
  return setSubscriberAccessLevel(xml, level);
}

/**
 * Insert (or replace) a single table-level property in an AxTable XML document,
 * keeping canonical order. Returns null when the document is not an AxTable or
 * the property is one that does not exist at table level.
 *
 * Used by the modify surface so a missing property (e.g. FormRef, which the C#
 * bridge's setProperty rejects outright — findings #37) can still be written
 * without corrupting the element order.
 */
export function upsertAxTableProperty(
  xml: string,
  property: string,
  value: string,
): string | null {
  if (!/<AxTable[\s>]/.test(xml)) return null;
  if (AX_TABLE_NON_EXISTENT_PROPERTIES[property]) return null;
  // Child elements, not a scalar — see upsertAxTableSubscriberAccessLevel.
  if (property === 'SubscriberAccessLevel') return null;
  if (axTableElementRank(property) === Number.MAX_SAFE_INTEGER) return null;

  return placeRootElement(xml, AX_TABLE_ELEMENT_ORDER, property, `<${property}>${escapeXml(value)}</${property}>`);
}
