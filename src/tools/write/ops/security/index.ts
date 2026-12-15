/**
 * The security operations of d365fo_file modify, in the order D365FO_FILE_OP_SPECS
 * publishes them.
 */

import type { ModifyOperation } from '../operation.js';
import { addDataEntityPermission, addEntryPoint, removeEntryPoint } from './entryPoints.js';
import { addDuty, removeDuty, addPrivilege, removePrivilege } from './references.js';

export const SECURITY_OPERATIONS: readonly ModifyOperation[] = [
  addEntryPoint, removeEntryPoint, addDataEntityPermission,
  addDuty, removeDuty, addPrivilege, removePrivilege,
];
