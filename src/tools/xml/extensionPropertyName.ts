/**
 * The name under which an extension records a change of its base object's property.
 *
 * The change is an <AxPropertyModification> with the name as text. The bridge writes any text
 * there, and neither it nor xppc says a word about one the base does not have: "ContosoBogus",
 * "Fields.Name.Mandatory" and "Grid/Visible" were stored and built clean, without effect (H-077).
 */
import { rootScalarNames } from '../../utils/rootElementOrder.js';
import { resolveControlPropertyTarget } from '../../utils/formExtensionControlModifications.js';
import { rootScalarName } from './rootScalarWrite.js';

const EDT_ROOTS = ['String', 'Int', 'Int64', 'Real', 'Enum', 'Date', 'Time', 'UtcDateTime', 'Guid', 'Container'].map(t => `AxEdt${t}`);

/** objectType → the types its base object can have. Every property name in 1,200 shipped extensions of these is one of theirs. */
const BASE_ROOTS: Record<string, readonly string[]> = {
  'table-extension': ['AxTable'], 'enum-extension': ['AxEnum'], 'edt-extension': EDT_ROOTS, 'form-extension': ['AxFormDesign'],
  'menu-item-display-extension': ['AxMenuItemDisplay'], 'menu-item-action-extension': ['AxMenuItemAction'],
  'menu-item-output-extension': ['AxMenuItemOutput'], 'data-entity-extension': ['AxDataEntityView'],
};

/** Whether a document of this root records changes whose names are checked here. */
export const recordsPropertyChanges = (root: string | null): boolean =>
  Object.keys(BASE_ROOTS).some(t => `Ax${t === 'data-entity-extension' ? 'DataEntityView' : t.slice(0, -10).replace(/(?:^|-)(\w)/g, (_, c: string) => c.toUpperCase())}Extension` === root);

/** Where a change inside the base goes instead. */
const INSIDE: Record<string, string> = {
  'table-extension': 'A field of the base table is changed with operation="add-field-modification", one the extension adds with "modify-field", a relation of the base with "Relations.<name>.<property>".',
  'enum-extension': 'operation="modify-enum-value" changes a value the extension adds; a value of the base cannot be changed.',
  'form-extension': 'A control is changed with controlName and the property alone, a data source with dataSourceName.',
};

const nameIn = (roots: readonly string[], name: string): string | undefined => {
  for (const root of roots) {
    const found = rootScalarName(root, name);
    if (found) return found;
  }
  return undefined;
};

/**
 * The property as the metamodel spells it, or why there is none. Undefined when the path is not
 * for this: another object type, or a control of a form.
 */
export function extensionPropertyName(
  objectType: string, propertyPath: string,
): { name: string; root: string } | { refusal: string } | undefined {
  const roots = Object.hasOwn(BASE_ROOTS, objectType) ? BASE_ROOTS[objectType] : undefined;
  if (!roots) return undefined;
  let parts = propertyPath.trim().split(/[./]/);
  const first = parts[0].toLowerCase();

  if (objectType === 'table-extension' && first === 'relations' && parts.length === 3 && parts[1]) {
    const property = rootScalarName('AxTableRelation', parts[2]);
    return property ? { name: `Relations.${parts[1]}.${property}`, root: 'AxTableRelation' }
      : { refusal: notA(parts[2], ['AxTableRelation']) };
  }
  if (objectType === 'form-extension') {
    if (first === 'design' && parts.length === 2) parts = [parts[1]];
    else if (resolveControlPropertyTarget(propertyPath)) return undefined;
  }
  if (parts.length > 1) {
    return { refusal: `'${propertyPath}' is a path into the base object, and only a property of the object itself is recorded here. ${INSIDE[objectType] ?? ''}`.trim() };
  }
  const name = nameIn(roots, parts[0]);
  return name ? { name, root: roots.find(r => rootScalarName(r, name))! } : { refusal: notA(parts[0], roots) };
}

/** The refusal for a property none of `roots` has. */
export function notA(name: string, roots: readonly string[]): string {
  const known = [...new Set(roots.flatMap(r => [...rootScalarNames(r)!]))].filter(n => n !== 'Name' && n !== 'Tags');
  return `'${name}' is not a property of ${roots.length > 1 ? 'AxEdt' : roots[0]}. Properties: ${known.join(', ')}.`;
}
