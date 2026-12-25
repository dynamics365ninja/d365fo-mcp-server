/** Which object an extension extends, read from the symbol index. */

import { type DbLike, lookupChildSymbolsNocase } from './symbolLookup.js';

export interface ExtensionHit {
  /** The extension, spelled as in the index. */
  name: string;
  /** Kind of extension without the suffix: 'form' for a form-extension, 'class' for [ExtensionOf]. */
  kind: string;
  /** The extended object, spelled as the extension spells it. */
  base: string;
}

const SUFFIX = '-extension';

/**
 * The extensions with this name, in any case. There can be more than one: a form and a
 * table extension often share a name, e.g. CustTable.Extension.
 */
export function lookupExtensions(db: DbLike, name: string): ExtensionHit[] {
  // An extension row keeps its base object in parent_name and extends_class, so the
  // lookups of top-level objects do not see it.
  return lookupChildSymbolsNocase(db, name, 10)
    .filter(s => s.type.endsWith(SUFFIX) && s.extends_class)
    .map(s => ({ name: s.name, kind: s.type.slice(0, -SUFFIX.length), base: s.extends_class! }));
}
