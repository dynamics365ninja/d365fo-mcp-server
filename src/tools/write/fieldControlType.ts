/**
 * The control type a field binds to, for add-control. Moved out of modifyD365File.ts so
 * the operation modules under ops/ can use it without importing the write tool.
 */

import { heuristicEdtBaseType, resolveEdtBaseType, isEnumName, resolveEdtEnumType } from '../smart/generateSmartTable.js';
import { getFieldControlMap } from '../../utils/fieldControlTypes.js';
import { resolveFieldEdt } from './ops/methods/tableMethodSource.js';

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
