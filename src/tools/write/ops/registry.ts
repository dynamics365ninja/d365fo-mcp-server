/**
 * The d365fo_file modify operations that live in their own modules, by name.
 *
 * modifyD365File.ts dispatches an operation here when its switch has no arm for
 * it. The table operations moved first, then the security operations. Each family is a folder under ops/ that
 * exports its operations and, in a specs.ts with no runtime imports, their
 * parameter specs for D365FO_FILE_OP_SPECS.
 */

import type { ModifyOperation } from './operation.js';
import { TABLE_OPERATIONS } from './table/index.js';
import { SECURITY_OPERATIONS } from './security/index.js';

export const MODIFY_OPERATIONS: ReadonlyMap<string, ModifyOperation> = new Map(
  [...TABLE_OPERATIONS, ...SECURITY_OPERATIONS].map(op => [op.name, op]),
);
