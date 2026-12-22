/**
 * The operations[] of a create, checked before the object is written. A value no operation can
 * take was found when its turn came, with the object already on disk and the rest not attempted.
 */
import { findMissingMutationParams } from '../specs/d365foFileOpSpecs.js';
import { ModifyD365FileArgsSchema, normalizeModifyArgs } from './modifyD365File.js';
import { MODIFY_OPERATIONS } from './ops/registry.js';
import { securityReferenceTypeRefusal } from './securityReferences.js';
import { argumentProblem } from './zodRefusal.js';

/** How many operations one call runs, on create and on modify. */
export const MAX_BATCH_OPERATIONS = 20;

/**
 * rename-object and move-object write many files, and none of them is in the record an `atomic`
 * rollback restores from; the entries after them would name a file that is gone. So they never run
 * in a batch.
 */
export function renameInBatchRefusal(operations: readonly unknown[]): string | undefined {
  const at = operations.findIndex(e => isRec(e) && (e.operation === 'rename-object' || e.operation === 'move-object'));
  if (at < 0) return undefined;
  const op = (operations[at] as Record<string, unknown>).operation as string;
  return `❌ operations[${at}]: ${op} runs on its own, not inside operations[]. Send the other operations ` +
    `first, then d365fo_file(action="modify", operation="${op}", …) as a separate call. Nothing was written.`;
}

const isRec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Why the first unusable entry cannot run, without looking at any file; undefined when all can be tried. */
export function createOperationsRefusal(operations: unknown, create: Record<string, unknown>): string | undefined {
  if (!Array.isArray(operations)) return undefined;
  if (operations.length > MAX_BATCH_OPERATIONS) {
    return `❌ operations[] has ${operations.length} entries, max ${MAX_BATCH_OPERATIONS}. Send the rest in a modify call. Nothing was written.`;
  }
  const rename = renameInBatchRefusal(operations);
  if (rename) return rename;
  for (const [i, entry] of operations.entries()) {
    const problem = entryProblem(entry, create);
    if (problem) return `❌ operations[${i}]: ${problem.replace(/^❌ */, '')}\n\nNothing was written: neither the object was created nor any operation run.`;
  }
  return undefined;
}

function entryProblem(entry: unknown, create: Record<string, unknown>): string | undefined {
  if (!isRec(entry)) return 'not an object; expected { operation, … }';
  if (!entry.operation) return 'has no `operation`';
  const { params, ...flat } = entry;
  const { args } = normalizeModifyArgs({
    objectType: create.objectType, objectName: create.objectName, ...flat, ...(isRec(params) ? params : {}),
  });
  const parsed = ModifyD365FileArgsSchema.safeParse(args);
  if (!parsed.success) return argumentProblem(parsed.error);
  const operation = String(parsed.data.operation);
  const missing = findMissingMutationParams(operation, Object.keys(args).filter(k => args[k] !== undefined));
  if (missing.length > 0) return `'${operation}' has no parameter that changes anything. Pass at least one of: ${missing.join(', ')}.`;
  return securityReferenceTypeRefusal(operation, parsed.data.objectType) ?? MODIFY_OPERATIONS.get(operation)?.refuse?.({ ...parsed.data });
}
