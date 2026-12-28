/**
 * The d365fo_file modify operations that live in their own modules, by name.
 *
 * modifyD365File.ts dispatches an operation here when its switch has no arm for
 * it. The table operations moved first, then the enum, method, security and form control
 * operations. Each family is a folder under ops/ that exports its operations and, in a
 * specs.ts with no runtime imports, their parameter specs for D365FO_FILE_OP_SPECS.
 */

import type { ModifyOperation } from './operation.js';
import { TABLE_OPERATIONS } from './table/index.js';
import { ENUM_OPERATIONS } from './enum/index.js';
import { FORM_OPERATIONS } from './form/index.js';
import { MENU_OPERATIONS } from './menu/index.js';
import { METHOD_OPERATIONS } from './methods/index.js';
import { QUERY_EXTENSION_OPERATIONS } from './query/index.js';
import { SECURITY_OPERATIONS } from './security/index.js';
import { SERVICE_OPERATIONS } from './service/index.js';

export const MODIFY_OPERATIONS: ReadonlyMap<string, ModifyOperation> = new Map(
  [...TABLE_OPERATIONS, ...ENUM_OPERATIONS, ...METHOD_OPERATIONS, ...SECURITY_OPERATIONS, ...FORM_OPERATIONS, ...SERVICE_OPERATIONS, ...MENU_OPERATIONS].map(op => [op.name, op]),
);

/**
 * objectType → operation → module, for an object type that runs an operation from its
 * own module although the switch has an arm of that name for the other types. The
 * dispatcher asks this first.
 */
export const TYPED_MODIFY_OPERATIONS: ReadonlyMap<string, ReadonlyMap<string, ModifyOperation>> = new Map([
  ['query-extension', new Map(QUERY_EXTENSION_OPERATIONS.map(op => [op.name, op]))],
]);

/** The module `objectType` runs `operation` from, if it has its own. */
export function typedModifyOperation(objectType: string, operation: string): ModifyOperation | undefined {
  return TYPED_MODIFY_OPERATIONS.get(objectType)?.get(operation);
}
