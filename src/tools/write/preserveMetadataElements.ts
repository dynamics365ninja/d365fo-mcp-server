/**
 * A write may not silently delete what it was not asked to touch.
 *
 * The bridge's write path is Read → mutate → `IMetadataProvider.Update()`. That
 * round trip goes through the metamodel, so anything the deserializer failed to
 * read — a misordered element, a property this server patched onto the file
 * after the provider's last rebuild — is simply absent from the object it
 * serialises back. Both writes report success. The file is quietly poorer than
 * it was, and "Verified: on disk" only ever asked whether a file exists.
 *
 * The 2026-08-31 capture run of L4-headerlines-document-slice hit it twice in
 * one session (CacheLookup=None, then DeleteAction=Cascade) and neither the
 * 5,779-test suite nor the golden diff could see it: the metadata built with 0
 * errors and read back as plausible.
 *
 * Both root causes are fixed at source — the delete-action element order in
 * directXmlWriters.ts, the refresh ordering in createD365File.ts. This module is
 * the guard that makes the CLASS of defect non-silent, including the instances
 * nobody has found yet:
 *
 *   • compare the file before and after the write;
 *   • an element the operation did not target and that lost its value is put
 *     back, in the position it held;
 *   • what happened is reported in the write's own response.
 *
 * Deliberately narrow, because a wrong restore is worse than a missing one:
 *   • only TOP-LEVEL LEAF elements (`<CacheLookup>None</CacheLookup>`) — never a
 *     collection, whose contents an operation legitimately rewrites;
 *   • never for a `remove-*` operation, and never for the property a
 *     modify-property call names — those are asked-for deletions;
 *   • never for an element the operation ADDED or CHANGED, only for one that
 *     vanished outright.
 */

import { classHeaderProperty } from './classHeaderEdit.js';
import { scanXmlLeaves } from '../../utils/xmlScan.js';
import { holdsScalarValue, isOmittedDefault, noYesSpelling, rootElementOf } from './serializerOmittedDefaults.js';
import { SUBSCRIBER_PERMISSIONS, subscriberAccessLevelValue } from '../../utils/subscriberAccessLevel.js';

/**
 * Top-level leaf elements of the root, in document order: name → raw text.
 *
 * Structure, not indentation, and certainly not "the document with the comments
 * deleted" — that strip is the bug xmlScan.ts exists to stop, and it was flagged
 * here as js/incomplete-multi-character-sanitization on this module's first CI
 * run. A property inside a comment is not a property, and a property nested in a
 * collection is not top-level; scanXmlLeaves distinguishes both.
 */
export function readTopLevelLeaves(xml: string): Map<string, string> {
  const leaves = new Map<string, string>();
  for (const leaf of scanXmlLeaves(xml)) {
    if (leaf.depth === 1 && !leaves.has(leaf.name)) leaves.set(leaf.name, leaf.text);
  }
  return leaves;
}

export interface PreservationResult {
  /** The document to write, with anything restored put back. */
  xml: string;
  /** Elements restored, as `Name=value`. */
  restored: string[];
}

/**
 * Operations whose whole point is to remove something. A missing element after
 * one of these is the caller's intent, not a defect.
 */
const REMOVING_OPERATIONS = new Set([
  'remove-method', 'remove-field', 'remove-index', 'remove-relation',
  'remove-delete-action', 'remove-field-group', 'remove-control',
  'remove-entry-point', 'remove-enum-value', 'remove-query-range',
  'remove-table-mapping', 'remove-full-text-index', 'remove-diagnostic-suppression',
  'remove-module-reference', 'remove-duty', 'remove-privilege',
  'remove-field-from-field-group', 'rename-control', 'remove-part', 'remove-menu-element',
  'replace-all-fields', 'rename-field', 'replace-code',
]);

/**
 * Put back the top-level properties the write dropped without being asked to.
 *
 * `targetedProperty` is the element the operation itself is about (the
 * propertyPath of a modify-property) — that one is the caller's to change or
 * clear, so it is never restored.
 */
export function preserveDroppedProperties(
  before: string,
  after: string,
  operation: string,
  targetedProperty?: string,
): PreservationResult {
  if (REMOVING_OPERATIONS.has(operation)) return { xml: after, restored: [] };

  const beforeLeaves = readTopLevelLeaves(before);
  const afterLeaves = readTopLevelLeaves(after);
  const target = targetedProperty?.toLowerCase();
  const root = rootElementOf(before);

  const missing = [...beforeLeaves].filter(([name, value]) =>
    value.trim().length > 0 &&
    !afterLeaves.has(name) &&
    name.toLowerCase() !== target &&
    // Identity is not a "property": a document that lost its <Name> is broken in
    // a way this module must not paper over.
    name !== 'Name' &&
    // An element whose value IS the serializer's omitted default was not lost —
    // its absence says exactly the same thing, and putting it back starts a
    // tug-of-war this guard would win on every write while reporting a defect
    // that did not happen. The first live run of this guard fired on
    // <CacheLookup>None</CacheLookup> for precisely that reason.
    !isOmittedDefault(root, name, value),
  );
  if (missing.length === 0) return { xml: after, restored: [] };

  // Re-insert each one directly after the element that preceded it in the
  // ORIGINAL document and still exists in the new one — that keeps the canonical
  // order the serialiser is sensitive about, without this module having to own a
  // second copy of the order table.
  const beforeNames = [...beforeLeaves.keys()];
  let xml = after;
  const restored: string[] = [];
  for (const [name, value] of missing) {
    const element = `\t<${name}>${value}</${name}>\n`;
    const idx = beforeNames.indexOf(name);
    let anchored = false;
    for (let i = idx - 1; i >= 0; i--) {
      const prev = beforeNames[i];
      if (!afterLeaves.has(prev)) continue;
      const prevElement = new RegExp(`^\\t<${prev}>[^<]*</${prev}>\\n`, 'm');
      const hit = prevElement.exec(xml);
      if (hit) {
        xml = xml.slice(0, hit.index + hit[0].length) + element + xml.slice(hit.index + hit[0].length);
        anchored = true;
        break;
      }
    }
    if (!anchored) {
      // Nothing to anchor to: put it directly after the root start tag, which is
      // where the first property belongs anyway.
      const rootEnd = /^<Ax\w+[^>]*>\n/m.exec(xml);
      if (!rootEnd) continue;
      const at = rootEnd.index + rootEnd[0].length;
      xml = xml.slice(0, at) + element + xml.slice(at);
    }
    restored.push(`${name}=${value}`);
  }
  return { xml, restored };
}

/** The note a restore earns in the write's response. Empty when nothing moved. */
export function renderPreservationNote(restored: readonly string[]): string {
  if (restored.length === 0) return '';
  return (
    `\n\n🔧 Restored after the write: ${restored.join(', ')}.\n` +
    `The metadata round trip dropped ${restored.length === 1 ? 'it' : 'them'} — ` +
    `${restored.length === 1 ? 'an element' : 'elements'} this operation never touched. ` +
    `Put back from the pre-write file rather than left to disappear silently; ` +
    `re-read the object if you need to be sure of its current shape.`
  );
}

/**
 * Did the value the operation CLAIMED to write actually survive to disk?
 *
 * "✅ Verified: on disk (2,143 bytes)" answers a question nobody was asking. The
 * file existed before the write too. Both silent corruptions in the 2026-08-31
 * capture run were reported with that line under them, and it was true both
 * times — the bytes were on disk, just not the ones the caller asked for.
 *
 * Only operations whose result is a single unambiguous element are checked. A
 * marker that cannot be derived returns null, and a check that cannot be made is
 * not reported as one that passed.
 */
export interface ClaimMarker {
  label: string;
  pattern: RegExp;
  /**
   * The top-level property a modify-property claims to have set. Lets the check
   * accept an ABSENT element when the value is the one the serializer omits.
   */
  property?: { name: string; value: string };
}

export function claimedMarkerFor(
  operation: string,
  args: Record<string, unknown>,
): ClaimMarker | null {
  const str = (v: unknown): string | null =>
    typeof v === 'string' && v.trim() ? v.trim() : null;

  switch (operation) {
    case 'modify-property': {
      const name = str(args.propertyPath);
      const value = str(args.propertyValue) ?? (args.propertyValue != null ? String(args.propertyValue) : null);
      // An empty value removes the property: there is no value to find afterwards.
      if (!name || value === null || value.trim() === '') return null;
      // Only top-level scalar properties: a dotted path addresses something this
      // check cannot see with a regex, and guessing is what got us here.
      if (name.includes('.') || name.includes('/')) return null;
      // A data source's property: the XML writer says itself what it wrote, and a default it takes
      // out leaves nothing to find.
      if (str(args.dataSourceName)) return null;
      // Source text of the class header, which has no element.
      if (classHeaderProperty(args.objectType, name)) return null;
      // SubscriberAccessLevel is written as child elements, one per permission
      // ("NoAccess" → six <X>Deny</X>), never as the text passed in.
      if (name.toLowerCase() === 'subscriberaccesslevel' && !String(args.objectType ?? '').endsWith('-extension')) return subscriberAccessLevelMarker(value);
      // Tags are normalised and combined by tagsMode; tagsApply.ts already reports what it wrote.
      if (name.toLowerCase() === 'tags') return null;
      // An EDT's ReferenceField is the <RelatedField> of its table reference
      // ("Table.Field" names the table too), never a <ReferenceField> element.
      if (name.toLowerCase() === 'referencefield' && args.objectType === 'edt') {
        const field = value.split('.').pop()!.trim();
        return {
          label: `ReferenceField=${value}`,
          pattern: new RegExp(`<AxEdtTableReference>\\s*<RelatedField>\\s*${escapeRe(field)}\\s*</RelatedField>`),
        };
      }
      // A NoYes property passed as true/false is written Yes/No: accept either spelling.
      const noYes = noYesSpelling(value);
      const valueRe = noYes === 'Yes' ? '(?:Yes|true)' : noYes === 'No' ? '(?:No|false)' : xmlTextRe(value);
      // Attributes allowed: a form's Design properties are written <Pattern xmlns="">…</Pattern>.
      const element = `<${escapeRe(name)}(?:\\s[^>]*)?>\\s*${valueRe}\\s*</${escapeRe(name)}>`;
      // An extension stores a change to its base as an <AxPropertyModification> name/value pair.
      // A form extension has both: the element on a control or data source of its own.
      const pair = `<Name>\\s*${escapeRe(name)}\\s*</Name>\\s*<Value>\\s*${valueRe}\\s*</Value>`;
      const type = String(args.objectType ?? '');
      return {
        label: `${name}=${value}`,
        pattern: new RegExp(
          /^(table|enum|edt)-extension$/.test(type) ? pair : type.endsWith('-extension') ? `${element}|${pair}` : element, 'i'),
        property: { name, value },
      };
    }
    case 'add-delete-action': {
      const name = str(args.deleteActionName) ?? str(args.deleteActionTable);
      const type = str(args.deleteActionType) ?? 'Restricted';
      if (!name) return null;
      return {
        label: `delete action ${name} = ${type}`,
        pattern: new RegExp(
          `<Name>${escapeRe(name)}</Name>\\s*<DeleteAction>${escapeRe(type)}</DeleteAction>`, 'i',
        ),
      };
    }
    case 'add-enum-value': {
      const name = str(args.enumValueName);
      if (!name) return null;
      return { label: `enum value ${name}`, pattern: new RegExp(`<Name>${escapeRe(name)}</Name>`) };
    }
    case 'modify-enum-value': {
      // The file holds the new name after a rename, spelled as given; the bridge finds the old one in any case.
      const newName = str(args.enumValueNewName);
      const name = newName ?? str(args.enumValueName);
      const value = args.enumValueInt;
      if (!name || typeof value !== 'number') return null;
      return {
        label: `enum value ${name} = ${value}`,
        // Anchored to the member, because an enum can have one of its own name (Voided).
        // The serializer writes no <Value> for 0: the member's end without one is the claimed 0.
        pattern: new RegExp(
          `<AxEnumValue\\b[^>]*>\\s*<Name>${escapeRe(name)}</Name>(?:(?!<Value>|</AxEnumValue>)[\\s\\S])*` +
          (value === 0 ? '(?:<Value>0</Value>|</AxEnumValue>)' : `<Value>${value}</Value>`), newName ? '' : 'i',
        ),
      };
    }
    default:
      return null;
  }
}

/**
 * The claim for a SubscriberAccessLevel write: every permission the value sets,
 * with its grant, inside the element (menu item children carry xmlns="").
 * Null for an empty level: "None" removes the element, and absence is not
 * something this marker can show.
 */
function subscriberAccessLevelMarker(value: string): { label: string; pattern: RegExp } | null {
  const parsed = subscriberAccessLevelValue(value);
  if (!parsed.ok) return null;
  const set = SUBSCRIBER_PERMISSIONS.filter(p => parsed.level[p]);
  if (set.length === 0) return null;
  const body = '(?:(?!</SubscriberAccessLevel>)[\\s\\S])*?';
  const looks = set.map(p => `(?=${body}<${p}(?:\\s[^>]*)?>\\s*${parsed.level[p]}\\s*</${p}>)`).join('');
  return {
    label: `SubscriberAccessLevel=${parsed.bridgeText}`,
    pattern: new RegExp(`<SubscriberAccessLevel>${looks}`),
  };
}

function escapeRe(v: string): string {
  return v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Matches `v` as XML text: special characters escaped or not, line ends as LF (renderClaimCheck). */
function xmlTextRe(v: string): string {
  const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };
  return escapeRe(v.replace(/\r\n/g, '\n')).replace(/[&<>"']/g, ch => `(?:${entities[ch]}|${ch})`);
}

/** The warning an unfulfilled claim earns. Empty when the claim held (or none was checkable). */
export function renderClaimCheck(
  marker: ClaimMarker | null,
  postImage: string | null,
): string {
  if (!marker || !postImage) return '';
  // The pairs under FieldModifications are about the base's fields, not about the table itself.
  const lf = postImage.replace(/\r\n/g, '\n');
  const xml = marker.property ? lf.replace(/<FieldModifications>[\s\S]*?<\/FieldModifications>/g, '') : lf;
  // A property the metamodel knows is judged by the object's own element alone, so a
  // field's <Visible>No</Visible> does not vouch for the table's. The serializer writes no
  // element for a default value (EntityCategory=Master, SupportsSetBasedSqlOperations=No):
  // absence IS the claimed value. Another value in the element is still a failed write.
  const { name, value } = marker.property ?? {};
  const actual = name === undefined ? undefined
    : [...readTopLevelLeaves(xml)].find(([n]) => n.toLowerCase() === name.toLowerCase())?.[1];
  const held = name === undefined || value === undefined ? undefined
    : holdsScalarValue(rootElementOf(xml), name, value, actual);
  if (held ?? marker.pattern.test(xml)) return '';
  return (
    `\n\n❌ Verification: "${marker.label}" is NOT in the file after a reported success.\n` +
    `Treat this write as failed and re-read the object — a metadata round trip can drop a value it ` +
    `could not deserialize, and it does so without an error.`
  );
}
