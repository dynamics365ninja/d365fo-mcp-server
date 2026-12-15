/**
 * Role and duty reference operations of d365fo_file modify: add-duty, remove-duty,
 * add-privilege and remove-privilege.
 *
 * Moved unchanged from the operation switch in modifyD365File.ts, which still runs
 * the shared steps before and after every operation (see ../operation.ts).
 */

import { viaXmlFallback } from '../../directXmlWriters.js';
import { applySecurityReferenceOperation } from '../../securityReferences.js';
import { baseObjectNameCandidates } from '../../baseObjectNames.js';
import type { ModifyOperation } from '../operation.js';
import { SECURITY_OP_SPECS } from './specs.js';

function securityReferenceOperation(name: keyof typeof SECURITY_OP_SPECS): ModifyOperation {
  return {
    name,
    spec: SECURITY_OP_SPECS[name],
    async run({ operation, objectType, objectName, modelName, actualFilePath, args, symbolIndex }) {
      // Security objects have no bridge write path at all (see the writer).
      const bridgeResult = viaXmlFallback(await applySecurityReferenceOperation(actualFilePath, operation, args, {
        objectType, symbolIndex, baseNames: baseObjectNameCandidates(objectName, modelName),
      }));
      return { bridgeResult };
    },
  };
}

export const addDuty = securityReferenceOperation('add-duty');
export const removeDuty = securityReferenceOperation('remove-duty');
export const addPrivilege = securityReferenceOperation('add-privilege');
export const removePrivilege = securityReferenceOperation('remove-privilege');
