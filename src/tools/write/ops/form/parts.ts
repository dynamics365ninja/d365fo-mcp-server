/**
 * add-part of d365fo_file modify: a part reference (FactBox, info part, form part) in the
 * <Parts> of a form or a form extension. XML only: the bridge has no write path for <Parts>.
 */

import { directXmlAddFormPart, directXmlRemoveFormPart, viaXmlFallback } from '../../directXmlWriters.js';
import type { ModifyOperation } from '../operation.js';
import { FORM_OP_SPECS } from './specs.js';
import { lookupSymbolNocase, type DbLike } from '../../../../utils/symbolLookup.js';

/**
 * The menu item that opens a part, checked against the symbol index as the security writers
 * check the duty or privilege they reference. A part opens through a DISPLAY menu item: a name
 * that exists only as an action or output menu item is refused. A name the index does not have
 * is written with a warning (it may be created later in the same batch, but a misspelling reads
 * exactly the same), and an index with no display menu items at all proves nothing.
 */
export function partMenuItemCheck(
  symbolIndex: unknown,
  menuItemName: string,
): { refusal?: string; note: string } {
  const name = menuItemName.trim();
  let db: DbLike;
  try {
    db = (symbolIndex as { getReadDb(): DbLike }).getReadDb();
    if (lookupSymbolNocase(db, name, ['menu-item-display'])) return { note: '' };
    const other = lookupSymbolNocase(db, name, ['menu-item-action', 'menu-item-output']);
    if (other) {
      const kind = other.type === 'menu-item-action' ? 'an action' : 'an output';
      return {
        refusal:
          `'${name}' is ${kind} menu item in the symbol index. A part opens through a display menu item, ` +
          'so nothing was written. Pass menuItemName with the display menu item of the part.',
        note: '',
      };
    }
    const anyDisplay = db.prepare("SELECT 1 FROM symbols WHERE type = 'menu-item-display' LIMIT 1").get();
    if (anyDisplay) {
      return {
        note:
          `⚠️ No display menu item named "${name}" is in the symbol index. The part was written anyway: the menu ` +
          'item may be created in this batch or not be indexed yet, but a misspelled name produces exactly this ' +
          'warning, so check the spelling.',
      };
    }
  } catch {
    /* fall through: could not look */
  }
  return {
    note: `ℹ️ Could not verify menu item "${name}": this server's symbol index holds no display menu items. Confirm the spelling.`,
  };
}

export const addPart: ModifyOperation = {
  name: 'add-part',
  spec: FORM_OP_SPECS['add-part'],
  async run({ objectType, actualFilePath, args, symbolIndex }) {
    const a = args as any;
    if (objectType !== 'form' && objectType !== 'form-extension') {
      return {
        bridgeResult: { success: false, message: 'add-part applies to objectType="form" and "form-extension" only.' },
      };
    }
    const menuItemName = String(a.menuItemName ?? '').trim() || String(a.partName ?? '').trim();
    const check = a.partName && menuItemName ? partMenuItemCheck(symbolIndex, menuItemName) : { note: '' };
    if (check.refusal) {
      return { bridgeResult: { success: false, message: `❌ add-part '${a.partName}': ${check.refusal}` } };
    }
    const bridgeResult = a.partName
      ? viaXmlFallback(await directXmlAddFormPart(actualFilePath, {
          partName: a.partName,
          menuItemName: a.menuItemName,
          dataSource: a.dataSource,
          dataSourceRelation: a.dataSourceRelation,
          isLinked: a.isLinked,
          runMode: a.runMode,
          partLocation: a.partLocation,
          previousSibling: a.previousSibling,
          positionType: a.positionType,
        }))
      : null;
    // The check note only matters when the part was written.
    return bridgeResult?.success && check.note ? { bridgeResult, note: `\n${check.note}\n` } : { bridgeResult };
  },
};

export const removePart: ModifyOperation = {
  name: 'remove-part',
  spec: FORM_OP_SPECS['remove-part'],
  async run({ objectType, actualFilePath, args }) {
    const a = args as any;
    if (objectType !== 'form' && objectType !== 'form-extension') {
      return {
        bridgeResult: { success: false, message: 'remove-part applies to objectType="form" and "form-extension" only.' },
      };
    }
    const bridgeResult = a.partName
      ? viaXmlFallback(await directXmlRemoveFormPart(actualFilePath, a.partName))
      : null;
    return { bridgeResult };
  },
};
