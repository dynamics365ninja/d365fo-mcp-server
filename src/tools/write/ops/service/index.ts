/**
 * The service operations of d365fo_file modify, in the order D365FO_FILE_OP_SPECS
 * publishes them.
 */

import type { ModifyOperation } from '../operation.js';
import { addServiceOperation, removeServiceOperation } from './serviceOperations.js';

export const SERVICE_OPERATIONS: readonly ModifyOperation[] = [
  addServiceOperation, removeServiceOperation,
];
