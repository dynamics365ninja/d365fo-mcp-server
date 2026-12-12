/**
 * The enum operations of d365fo_file modify, in the order D365FO_FILE_OP_SPECS
 * publishes them.
 */

import type { ModifyOperation } from '../operation.js';
import { addEnumValue, modifyEnumValue, removeEnumValue } from './enumValues.js';

export const ENUM_OPERATIONS: readonly ModifyOperation[] = [
  addEnumValue, modifyEnumValue, removeEnumValue,
];
