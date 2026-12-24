/**
 * Which object security_info(mode="coverage") is asked about, given a name and an objectType.
 *
 * Menu items open an object, not an extension of it, so for an extension the reply points
 * to the object it extends. Only a class extension can be opened itself, through its own
 * main method; with such a menu item it is answered as a class.
 */

import { lookupExtensions } from '../../utils/extensionLookup.js';
import { type DbLike, lookupSymbolNocase, lookupSymbolsNocase } from '../../utils/symbolLookup.js';

const MENU_ITEM_TYPES = ['menu-item-display', 'menu-item-action', 'menu-item-output'];
const CLASS_EXTENSION_BASES = ['form', 'table', 'class'];
const COVERED_TYPES = [...CLASS_EXTENSION_BASES, ...MENU_ITEM_TYPES];

interface NamedObject {
  /** Spelled as in the index when it is there. */
  name: string;
  /** An objectType value; 'auto' when the index does not settle it. */
  type: string;
}

interface AskedObject extends NamedObject {
  /** False when the index holds no such object: its coverage is unknown. */
  indexed: boolean;
  extension?: undefined;
}

/** The base object of the extension the caller named. */
interface ExtendedObject extends NamedObject {
  /** `covered` is false for a kind that coverage does not trace, e.g. an enum extension. */
  extension: { name: string; kind: string; covered: boolean };
}

/** Symbol types a given objectType could resolve to. */
function candidateTypes(objectType: string): string[] {
  if (objectType === 'menu-item') return MENU_ITEM_TYPES;
  if (objectType === 'auto') return COVERED_TYPES;
  return [objectType];
}

const objectTypeOf = (symbolType: string) => (MENU_ITEM_TYPES.includes(symbolType) ? 'menu-item' : symbolType);

export function resolveCoverageSubject(db: DbLike, name: string, objectType: string): AskedObject | ExtendedObject {
  const asked = lookupSymbolNocase(db, name, candidateTypes(objectType));
  // A class extension is indexed as a class too, so a class may still be an extension.
  if (!asked || asked.type === 'class') {
    const extended = extendedObject(db, name, objectType);
    if (extended) return extended;
  }
  if (asked) return { name: asked.name, type: objectType, indexed: true };

  // Indexed under another type than the one asked for: answered as what it is.
  const other = lookupSymbolNocase(db, name, COVERED_TYPES) ?? lookupSymbolNocase(db, name);
  return other ? { name: other.name, type: 'auto', indexed: true } : { name, type: objectType, indexed: false };
}

function opensFromMenuItem(db: DbLike, className: string): boolean {
  try {
    return db.prepare('SELECT 1 FROM menu_item_targets WHERE target_object = ? LIMIT 1').get(className) !== undefined;
  } catch {
    return false; // Databases built before the table existed.
  }
}

/** The object that the extension called `name` extends; undefined when it is no extension. */
function extendedObject(db: DbLike, name: string, objectType: string): AskedObject | ExtendedObject | undefined {
  const found = lookupExtensions(db, name);
  const ext =
    found.find(e => objectTypeOf(e.kind) === objectType) ??
    COVERED_TYPES.flatMap(type => found.filter(e => e.kind === type))[0] ??
    found[0];
  if (!ext) return undefined;
  if (ext.kind === 'class' && opensFromMenuItem(db, ext.name)) {
    return { name: ext.name, type: 'class', indexed: true };
  }

  const extension = { name: ext.name, kind: ext.kind, covered: COVERED_TYPES.includes(ext.kind) };
  if (ext.kind !== 'class') {
    const base = lookupSymbolNocase(db, ext.base, [ext.kind]);
    return { name: base?.name ?? ext.base, type: objectTypeOf(ext.kind), extension };
  }

  // [ExtensionOf] can name a table, a form, a class or another kind, such as a view, and
  // the index does not keep which. objectType settles it, but 'class' may mean the extension.
  const bases = lookupSymbolsNocase(db, ext.base, { types: CLASS_EXTENSION_BASES, limit: 5 });
  const kinds = [...new Set(bases.map(b => b.type))];
  const base = bases[0] ?? lookupSymbolNocase(db, ext.base);
  const type =
    kinds.length === 1 ? kinds[0] : objectType !== 'class' && kinds.includes(objectType) ? objectType : 'auto';
  return { name: base?.name ?? ext.base, type, extension };
}
