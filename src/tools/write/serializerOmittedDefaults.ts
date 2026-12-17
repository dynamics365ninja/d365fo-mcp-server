/**
 * Property values the metadata serializer leaves out of the file because they are
 * the property's default, per root element type.
 *
 * `IMetadataProvider.Update()` writes a property only when its value differs from
 * the value a new instance of the metamodel class carries. So after a successful
 * `modify-property EntityCategory=Master` on a data entity the file holds NO
 * `<EntityCategory>` element at all — that absence is the value Master. A check
 * that looks for the literal element reads it as a lost write.
 *
 * The defaults come from the metamodel itself (metamodelScalars.ts). They used to be
 * two hand-written tables, AxTable and AxDataEntityView, and every property outside
 * them (an enum's IsExtensible=false, a table's CreatedBy=No, a query's
 * AllowCrossCompany=No, a display menu item's ObjectType=Form) was a false alarm.
 */

import { scanXmlLeaves } from '../../utils/xmlScan.js';
import { canonicalScalarValue, checkScalarValue, scalarProperty } from '../xml/metamodelScalars.js';

/**
 * A NoYes value as the serializer spells it. Callers pass `true`/`false` (the tool
 * schema's own booleans arrive as strings), the file says Yes/No.
 */
export function noYesSpelling(value: string): 'Yes' | 'No' | null {
  const v = value.trim().toLowerCase();
  if (v === 'true' || v === 'yes') return 'Yes';
  if (v === 'false' || v === 'no') return 'No';
  return null;
}

/**
 * The metamodel type of a metadata document: the root element (`AxTable`), or the
 * subtype it names where the element is the abstract one (`<AxEdt i:type="AxEdtString">`).
 */
export function rootElementOf(xml: string): string | null {
  // Behind the prolog, so a comment that names another type is not the root. Walked, because one
  // expression for the whole prolog backtracks exponentially on a run of unclosed comments.
  let at = xml.startsWith('\uFEFF') ? 1 : 0;
  for (;;) {
    while (/\s/.test(xml.charAt(at))) at++;
    const close = xml.startsWith('<?', at) ? '?>' : xml.startsWith('<!--', at) ? '-->' : null;
    if (!close) break;
    const end = xml.indexOf(close, at + (close === '-->' ? 4 : 2));
    if (end < 0) return null;
    at = end + close.length;
  }
  const root = /^<(Ax\w+)([^>]*)>/.exec(xml.slice(at));
  if (!root) return null;
  return /\si:type="(Ax\w+)"/.exec(root[2])?.[1] ?? root[1];
}

/**
 * True when `value` is the default the serializer omits for property `name` of a
 * `root` document, so no element in the file is the expected outcome of writing it.
 */
export function isOmittedDefault(root: string | null, name: string, value: string): boolean {
  const property = scalarProperty(root, name);
  if (!property) return false;
  return canonicalScalarValue(property, value)?.toLowerCase() === property.defaultValue.toLowerCase();
}

/**
 * Whether a document whose `name` element holds `actual` (undefined: no such
 * element) carries the value `wanted`. Undefined when the metamodel has no such
 * property on `root`, so this cannot say. False for a `wanted` that is no value of
 * the property, even when the file holds that text: the metamodel cannot read it.
 */
export function holdsScalarValue(
  root: string | null, name: string, wanted: string, actual: string | undefined,
): boolean | undefined {
  const property = scalarProperty(root, name);
  // A string is judged only where it has a default; its text needs XML unescaping.
  if (!property || (property.type === 'string' && actual !== undefined)) return undefined;
  const canonical = canonicalScalarValue(property, wanted);
  if (canonical === null) return false;
  if (actual === undefined) return isOmittedDefault(root, name, wanted);
  // An int is read whatever its leading zeros; an enum member only in its own spelling.
  return (property.type === 'int' ? canonicalScalarValue(property, actual) : actual.trim()) === canonical;
}

/**
 * The object's own scalar elements whose text the platform cannot read back, each with the
 * values it takes. One is enough to make the file unreadable as a whole. Checked against
 * the 174,300 shipped files of the types in metamodelScalars.ts (136,314 values): none is named.
 */
export function unreadableScalars(xml: string): string[] {
  const root = rootElementOf(xml);
  // <TableGroup /> is as unreadable as <TableGroup></TableGroup>; the scan reports only the latter.
  return scanXmlLeaves(xml.replace(/<(\w+) *\/>/g, '<$1></$1>')).filter(leaf => leaf.depth === 1).flatMap(leaf => {
    const empty = leaf.text.trim() === '' ? scalarProperty(root, leaf.name) : undefined;
    if (empty && empty.type !== 'string') return [`<${leaf.name}> is empty, which is no value the platform reads. Leave the element out.`];
    const checked = checkScalarValue(root, leaf.name, leaf.text);
    if (!checked) return [];
    if ('refusal' in checked) return [checked.refusal];
    const property = scalarProperty(root, leaf.name);
    // An xs:int or xs:boolean has several spellings; an enum member has one.
    if (checked.value === leaf.text.trim() || property?.type === 'int' || (property?.type === 'bool' && /^[01]$/.test(leaf.text.trim()))) return [];
    return [`<${leaf.name}> says '${leaf.text.trim()}', which the platform reads only as '${checked.value}'.`];
  });
}
