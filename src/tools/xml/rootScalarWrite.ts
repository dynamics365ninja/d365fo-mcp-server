/**
 * Set one plain-value property of an object, in the place the platform reads it from.
 *
 * Serves every type rootElementOrder.ts lists. The metadata bridge has a case for a handful of
 * names per type (an enum's Label, IsExtensible and UseEnumValue, say) and the create templates
 * read their own handful; the rest of the metamodel was refused or left out of the file.
 */
import { escapeXml } from '../../utils/xmlEscape.js';
import { rootElementOrder, rootScalarNames } from '../../utils/rootElementOrder.js';
import { placeRootElement, removeRootElement, rootChild } from '../../utils/rootElementEdit.js';
import { isOmittedDefault, rootElementOf } from '../write/serializerOmittedDefaults.js';
import { checkScalarValue } from './metamodelScalars.js';

export type RootScalarResult =
  | { ok: true; xml: string; changed: boolean; name: string; detail: string }
  | { ok: false; error: string };

/** Names a caller uses for a property the type has under another one. */
const ALIASES: Record<string, Record<string, string>> = { AxEnum: { helptext: 'Help' } };

/** Written elsewhere: the name is a rename, Tags has its own editor with its own modes. */
const NOT_HERE = new Set(['Name', 'Tags']);

const MENU_ITEM_CASES = 'label helptext object objecttype openmode normalimage configurationkey countryregioncodes';

/** objectType → the properties the bridge's setters have a case for (MetadataWriteService.cs, SetAx…Property). */
const BRIDGE_CASES: Record<string, string> = {
  table:
    'label developerdocumentation configurationkey formref tablegroup cachelookup clusteredindex primaryindex ' +
    'replacementkey savedatapercompany allowrowversionchangetracking subscriberaccesslevel createdby createddatetime ' +
    'createdtransactionid modifiedby modifieddatetime modifiedtransactionid tabletype supportinheritance ' +
    'instancerelationtype extends titlefield1 titlefield2',
  enum: 'label isextensible useenumvalue',
  edt: 'edttype basetype label helptext extends stringsize referencetable enumtype',
  query: 'title description allowcrosscompany',
  view: 'label developerdocumentation',
  'data-entity':
    'label developerdocumentation primarykey ispublic publicentityname publiccollectionname datamanagementenabled ' +
    'datamanagementstagingtable entitycategory allowrowversionchangetracking allowretention',
  'menu-item-display': MENU_ITEM_CASES, 'menu-item-action': MENU_ITEM_CASES, 'menu-item-output': MENU_ITEM_CASES,
};

/** The types whose property the bridge can set (MetadataWriteService.cs, SetProperty); for any other it throws.
 * Not class: it sets what the file does not hold (classHeaderEdit.ts). */
const BRIDGE_SETS = new Set([
  ...Object.keys(BRIDGE_CASES), 'table-extension', 'form-extension', 'enum-extension', 'edt-extension',
]);

/** Whether to ask the bridge at all. It takes a path for a relation of a table extension only. */
export const bridgeHasSetter = (objectType: string, path: string): boolean =>
  BRIDGE_SETS.has(objectType) && (objectType === 'table-extension' || !/[./]/.test(path));

/** Whether the metadata bridge can set `name` on this object type; undefined for a type not listed. */
export function bridgeSetsProperty(objectType: string, name: string): boolean | undefined {
  return Object.hasOwn(BRIDGE_CASES, objectType) ? BRIDGE_CASES[objectType].split(' ').includes(name.trim().toLowerCase()) : undefined;
}

/** The property of a `root` document that `name` (any case) means. */
export function rootScalarName(root: string | null, name: string): string | undefined {
  const lower = name.trim().toLowerCase();
  const alias = root && Object.hasOwn(ALIASES, root) ? ALIASES[root][lower] : undefined;
  if (alias) return alias;
  const found = [...rootScalarNames(root) ?? []].find(n => n.toLowerCase() === lower);
  return found && !NOT_HERE.has(found) ? found : undefined;
}

/**
 * Set property `name` of the document's root to `value`. An empty value, or the one the
 * platform writes no element for, removes the element. Undefined when the document is of no
 * type listed, or the type has no such property.
 */
export function upsertRootScalar(xml: string, name: string, value: string): RootScalarResult | undefined {
  const root = rootElementOf(xml);
  const property = rootScalarName(root, name);
  if (!root || !property) return undefined;

  const checked = checkScalarValue(root, property, value);
  if (checked && 'refusal' in checked) return { ok: false, error: checked.refusal };
  const text = checked?.value ?? value;
  const existing = rootChild(xml, property);
  if (text.trim() === '' || isOmittedDefault(root, property, text)) {
    return existing
      ? { ok: true, changed: true, name: property, detail: 'element removed: absence is the default', xml: removeRootElement(xml, existing) }
      : { ok: true, changed: false, name: property, detail: 'the default, which the file does not state; nothing written', xml };
  }

  const placed = placeRootElement(xml, rootElementOrder(root)!, property, `<${property}>${escapeXml(text)}</${property}>`);
  if (placed === null) return { ok: false, error: `The file does not close its <${root}> element.` };
  const changed = placed !== xml;
  return {
    ok: true, changed, name: property, xml: placed,
    detail: !changed ? 'already in that state, nothing written'
      : existing ? 'existing element replaced' : 'the element did not exist, inserted in metamodel order',
  };
}

/**
 * Add the plain-value properties a create was asked for and its writer left out. An element
 * that is there stays: the writer's value for it is checked by the read-back.
 */
export function addMissingRootScalars(xml: string, properties: Record<string, unknown>): string {
  const root = rootElementOf(xml);
  let out = xml;
  for (const [key, value] of Object.entries(properties)) {
    if (!['string', 'number', 'boolean'].includes(typeof value) || String(value).trim() === '') continue;
    const name = rootScalarName(root, key);
    if (!name || rootChild(out, name)) continue;
    const edit = upsertRootScalar(out, name, String(value));
    if (edit?.ok) out = edit.xml;
  }
  return out;
}
