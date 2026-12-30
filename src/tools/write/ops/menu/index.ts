/** The menu operations of d365fo_file modify that live in their own module. */

import type { ModifyOperation } from '../operation.js';
import { removeMenuElementOperation } from './removeElement.js';

export const MENU_OPERATIONS: readonly ModifyOperation[] = [removeMenuElementOperation];
