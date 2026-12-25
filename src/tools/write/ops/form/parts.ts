/**
 * add-part of d365fo_file modify: a part reference (FactBox, info part, form part) in the
 * <Parts> of a form or a form extension. XML only: the bridge has no write path for <Parts>.
 */

import { directXmlAddFormPart, directXmlRemoveFormPart, viaXmlFallback } from '../../directXmlWriters.js';
import type { ModifyOperation } from '../operation.js';
import { FORM_OP_SPECS } from './specs.js';

export const addPart: ModifyOperation = {
  name: 'add-part',
  spec: FORM_OP_SPECS['add-part'],
  async run({ objectType, actualFilePath, args }) {
    const a = args as any;
    if (objectType !== 'form' && objectType !== 'form-extension') {
      return {
        bridgeResult: { success: false, message: 'add-part applies to objectType="form" and "form-extension" only.' },
      };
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
    return { bridgeResult };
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
