/**
 * The method operations of d365fo_file modify, in the order D365FO_FILE_OP_SPECS
 * publishes them.
 */

import type { ModifyOperation } from '../operation.js';
import { addMethod, removeMethod, addDisplayMethod, addTableMethod } from './methods.js';
import { replaceCode } from './replaceCode.js';

export const METHOD_OPERATIONS: readonly ModifyOperation[] = [
  addMethod, removeMethod, replaceCode, addDisplayMethod, addTableMethod,
];
