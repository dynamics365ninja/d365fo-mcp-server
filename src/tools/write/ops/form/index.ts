/**
 * The form control operations of d365fo_file modify, in the order
 * D365FO_FILE_OP_SPECS publishes them.
 */

import type { ModifyOperation } from '../operation.js';
import { addControl, renameControl, removeControl, moveControl, wrapControls } from './controls.js';
import { addPart, removePart } from './parts.js';

export const FORM_OPERATIONS: readonly ModifyOperation[] = [
  addControl, renameControl, removeControl, moveControl, wrapControls, addPart, removePart,
];
