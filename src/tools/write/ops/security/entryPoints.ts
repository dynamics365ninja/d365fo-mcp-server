/**
 * Privilege entry-point operations of d365fo_file modify: add-entry-point,
 * remove-entry-point and add-data-entity-permission.
 *
 * Moved unchanged from the operation switch in modifyD365File.ts, which still runs
 * the shared steps before and after every operation (see ../operation.ts).
 */

import { directXmlAddDataEntityPermission, directXmlAddEntryPoint, directXmlRemoveEntryPoint, viaXmlFallback } from '../../directXmlWriters.js';
import type { ModifyBridgeResult, ModifyOperation } from '../operation.js';
import { SECURITY_OP_SPECS } from './specs.js';

export const addEntryPoint: ModifyOperation = {
  name: 'add-entry-point',
  spec: SECURITY_OP_SPECS['add-entry-point'],
  async run({ actualFilePath, args }) {
    let bridgeResult: ModifyBridgeResult | null = null;
    // Security objects have no bridge write path at all (see the writer).
    const epObject = (args as any).entryPointObjectName;
    const epType = (args as any).entryPointObjectType;
    if (epObject && epType) {
      bridgeResult = viaXmlFallback(await directXmlAddEntryPoint(actualFilePath, {
        objectName: epObject,
        objectType: epType,
        name: (args as any).entryPointName,
        accessLevel: (args as any).accessLevel,
      }));
    }
    return { bridgeResult };
  },
};

export const removeEntryPoint: ModifyOperation = {
  name: 'remove-entry-point',
  spec: SECURITY_OP_SPECS['remove-entry-point'],
  async run({ actualFilePath, args }) {
    let bridgeResult: ModifyBridgeResult | null = null;
    // Security objects have no bridge write path at all (see the writer).
    const epName = (args as any).entryPointName;
    const epObject = (args as any).entryPointObjectName;
    if (epName || epObject) {
      bridgeResult = viaXmlFallback(await directXmlRemoveEntryPoint(actualFilePath, {
        name: epName,
        objectName: epObject,
        objectType: (args as any).entryPointObjectType,
      }));
    }
    return { bridgeResult };
  },
};

export const addDataEntityPermission: ModifyOperation = {
  name: 'add-data-entity-permission',
  spec: SECURITY_OP_SPECS['add-data-entity-permission'],
  async run({ actualFilePath, args }) {
    let bridgeResult: ModifyBridgeResult | null = null;
    // Security objects have no bridge write path at all (see the writer).
    const entityName = (args as any).dataEntityName;
    if (entityName) {
      bridgeResult = viaXmlFallback(await directXmlAddDataEntityPermission(actualFilePath, {
        entityName,
        accessLevel: (args as any).accessLevel,
        methods: (args as any).entityMethods,
      }));
    }
    return { bridgeResult };
  },
};
