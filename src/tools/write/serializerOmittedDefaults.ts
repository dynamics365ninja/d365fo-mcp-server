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

import { canonicalScalarValue, scalarProperty } from '../xml/metamodelScalars.js';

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
  // Anchored behind the prolog, so a comment that names another type is not the root.
  const root = /^(?:\s|<\?[\s\S]*?\?>|<!--[\s\S]*?-->)*<(Ax\w+)([^>]*)>/.exec(xml.replace(/^\uFEFF/, ''));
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
