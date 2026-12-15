/**
 * The query-extension operations of d365fo_file modify. Their names have switch arms for
 * other object types, so they are registered for objectType="query-extension" only.
 */

import type { ModifyOperation } from '../operation.js';
import { queryExtensionAddDataSource, queryExtensionAddQueryField, queryExtensionAddQueryRange } from './extension.js';

export const QUERY_EXTENSION_OPERATIONS: readonly ModifyOperation[] = [
  queryExtensionAddDataSource, queryExtensionAddQueryField, queryExtensionAddQueryRange,
];
