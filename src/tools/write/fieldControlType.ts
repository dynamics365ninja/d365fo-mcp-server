/**
 * Field type lookups shared by add-control (the control type a field binds to) and
 * add-table-method (the parameter type of a generated find/exist). Moved out of
 * modifyD365File.ts so the operation modules under ops/ can use them without
 * importing the write tool.
 */

import { heuristicEdtBaseType, resolveEdtBaseType, isEnumName, resolveEdtEnumType } from '../smart/generateSmartTable.js';
import { getFieldControlMap } from '../../utils/fieldControlTypes.js';
import { lookupSymbolNocase } from '../../utils/symbolLookup.js';

/**
 * Resolve the EDT/type of a table field from the symbol index so generated
 * find/exist signatures use the correct parameter type. The field's `signature`
 * column stores its EDT name. Returns null when the field is not indexed.
 */
/** Metadata base-type keywords (the stripped i:type, e.g. AxTableFieldString → "String").
 *  These are NOT valid X++ parameter types — a field's signature in the index stores
 *  the base type, not its EDT, so a resolved value matching one of these must be
 *  discarded in favour of the field name (D365 fields are conventionally named after
 *  their EDT, e.g. field ItemId uses EDT ItemId). */
const METADATA_BASE_TYPE_KEYWORDS = new Set([
  'string', 'integer', 'int', 'int64', 'real', 'date', 'time', 'datetime',
  'utcdatetime', 'guid', 'container', 'enum', 'boolean', 'memo',
]);

function isMetadataBaseTypeKeyword(t: string): boolean {
  return METADATA_BASE_TYPE_KEYWORDS.has(t.trim().toLowerCase());
}

/**
 * The form control type to bind to a table field: ComboBox for an enum, the
 * EDT's base type otherwise.
 *
 * This used to be `heuristicEdtBaseType(fieldName)` — a guess from the field's
 * NAME, with a comment saying an index lookup was out of scope because it would
 * mean resolving the data source back to its table. It costs one query:
 * resolveFieldEdt() already answers "what type is field F of table T", and a
 * form data source is conventionally named after its table, which is the case
 * the fallbacks below cover when it is not.
 *
 * The gap it left was enums. A name heuristic has nothing to match on, so an
 * enum field got the String default and became an AxFormStringControl — a text
 * box over an enum. Recovering from that took an undo, a re-create and a
 * re-modify, because a control's type cannot be changed in place.
 */
export function resolveControlTypeForField(
  dataSource: string | undefined,
  dataField: string | undefined,
  db: any,
): string | undefined {
  if (!dataField) return undefined;

  // The field's own AxTableField type is the one thing that cannot be wrong. The EDT chain cannot tell a
  // root Real/Date EDT from a String one (the index stores no primitive for it), so a Real-based EDT used
  // to fall through to the String default and fail the build with "Data type mismatch". Strings and enums
  // stay with the paths below (an enum's control depends on WHICH enum).
  const own = dataSource && db ? getFieldControlMap(db, dataSource).get(dataField.toLowerCase()) : undefined;
  if (own && own.typeValue !== 'String' && own.typeValue !== 'ComboBox' && own.typeValue !== 'CheckBox') return own.typeValue;

  // The field's declared EDT or enum type, via the data source's table. Form
  // data sources are conventionally named after the table they bind.
  const declared = dataSource && db ? resolveFieldEdt(dataSource, dataField, db) : null;

  // resolveEdtBaseType answers "Enum" for an enum-backed EDT, and "Enum" is not
  // a form control type — left as-is it falls through to the String default and
  // reintroduces the text-box-over-an-enum this function exists to stop.
  const asControlType = (baseType: string | undefined): string | undefined =>
    baseType === 'Enum' ? 'ComboBox' : baseType;

  if (declared && db) {
    if (isEnumName(declared, db)) return enumControlType(declared);
    // Which enum, not just "an enum": a NoYes-backed EDT (the overwhelmingly
    // common flag field) is a CheckBox everywhere in the product, and a ComboBox
    // over it compiles fine but reads as a two-item dropdown the designer would
    // never have produced.
    const enumType = resolveEdtEnumType(declared, db);
    if (enumType) return enumControlType(enumType);
    const base = asControlType(resolveEdtBaseType(declared, db));
    if (base) return base;
  }

  // No data source, no index, or an unindexed field: the field name itself is
  // conventionally the EDT or enum name in X++, so try it directly before
  // falling back to the pure name heuristic.
  if (db) {
    if (isEnumName(dataField, db)) return enumControlType(dataField);
    const enumType = resolveEdtEnumType(dataField, db);
    if (enumType) return enumControlType(enumType);
    const base = asControlType(resolveEdtBaseType(dataField, db));
    if (base) return base;
  }
  return asControlType(heuristicEdtBaseType(dataField));
}

/**
 * The form control an enum binds to. Every enum is a ComboBox EXCEPT the boolean
 * ones: D365FO renders NoYes / NoYesId as a CheckBox, and the VS designer emits
 * AxFormCheckBoxControl for such a field. NoYesCombo is deliberately absent — it
 * is the enum you pick precisely when you DO want the dropdown.
 */
const BOOLEAN_ENUMS = new Set(['noyes', 'noyesid']);

function enumControlType(enumName: string): string {
  return BOOLEAN_ENUMS.has(enumName.toLowerCase()) ? 'CheckBox' : 'ComboBox';
}

export function resolveFieldEdt(tableName: string, fieldName: string, db: any): string | null {
  try {
    // Canonicalize the parent — `parent_name = ? COLLATE NOCASE` cannot use
    // idx_parent_type_name and scans all 360k field rows (180 s cold). NOCASE
    // on the field name is fine inside the indexed parent+type range.
    const canonical = lookupSymbolNocase(db, tableName)?.name ?? tableName;
    const row = db.prepare(
      `SELECT signature FROM symbols WHERE type = 'field' AND parent_name = ? AND name = ? COLLATE NOCASE LIMIT 1`
    ).get(canonical, fieldName) as { signature: string | null } | undefined;
    const sig = row?.signature?.trim();
    // The signature is the field's EDT/EnumType, but it is a BASE TYPE (e.g. "String") for
    // a field that has neither, and for every field in an index built before the full build
    // stored the EDT. A base-type keyword is not a usable X++ parameter type, so treat it as
    // unresolved — the caller then falls back to the field name, which is conventionally the EDT.
    if (!sig || isMetadataBaseTypeKeyword(sig)) return null;
    return sig;
  } catch {
    return null;
  }
}
