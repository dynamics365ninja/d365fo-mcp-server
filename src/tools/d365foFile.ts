/**
 * d365fo_file Tool — unified file/metadata-operation entry point.
 *
 * One tool discriminated by `action`:
 *   • generate → produce AOT XML as TEXT only (Azure/Linux fallback, no write)
 *   • create   → write a NEW AOT object file into PackagesLocalDirectory (write)
 *   • modify   → edit an EXISTING object via IMetadataProvider (write)
 *   • delete   → remove an object's XML and its .rnrproj registration (write)
 *   • project  → VS project + solution operations, by `operation` (write)
 *   • undo     → roll a file back to HEAD, or delete it when untracked; outside
 *                git, delete only a file this session created (write)
 *
 * Like `labels`, this mixes a read-capable action (generate works on Azure
 * read-only) with write actions that need local Windows-VM filesystem access;
 * it therefore lives in ALWAYS_TOOLS and the underlying create/modify handlers
 * return a clear error when the local filesystem is not reachable. Handler
 * files stay where they are — only the MCP surface is consolidated.
 */

import { forgetProjectWalks } from '../utils/workspaceDetector.js';
import { createOperationsRefusal, MAX_BATCH_OPERATIONS, renameInBatchRefusal } from './write/createOperations.js';
import { setsTitleField, titleFieldNoteFor } from './write/titleFieldNote.js';
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import type { XppServerContext } from '../types/context.js';
import { handleGenerateD365Xml } from './xml/generateD365Xml.js';
import { foldJsonTableSource } from './xml/createListSpecs.js';
import { normalizeCreateSpecValues } from './xml/createSpecValues.js';
import { handleCreateD365File, type CreateOutcome } from './write/createD365File.js';
import { handleDeleteD365File } from './write/deleteD365File.js';
import { handleRenameObject } from './write/renameObject.js';
import { handleMoveObject } from './write/moveObject.js';
import { handleProject } from './write/projectAction.js';
import { modifyD365FileTool, type ModifyOutcome } from './write/modifyD365File.js';
import { undoLastModificationTool } from './sdlc/undoLastModification.js';
import { upsertWrittenFileIntoIndex } from './write/inlineIndexUpsert.js';
import {
  verifyWrittenFile, renderWriteVerification, membershipOf,
} from './write/inlineWriteVerification.js';
import { getConfigManager } from '../utils/configManager.js';
import { resetRecentPrepares } from './prepare/prepare.js';
import { testCoverageNote } from './prepare/testFirst.js';
import { projectRulesNote } from '../workspace/projectRules.js';
import * as debouncedRefresh from '../bridge/debouncedRefresh.js';
import { dataSourceQueryRefusalForOperations, dataSourceQueryVerdictFor } from './write/formDataSourceQueryGate.js';
import { truncateOnBlockBoundary } from '../utils/payloadBudget.js';
import {
  provisionFieldTypes, renderProvisionNotes, slotFromAddField, slotsFromFieldSpecs,
  type FieldTypeSlot, type ProvisionResult,
} from './write/fieldTypeProvisioning.js';
import { readFile, writeFile } from 'fs/promises';
import {
  isModelDescriptorType, handleCreateModel, handleDeleteModel, handleModelProperty, moduleReferenceCycleNote,
} from './write/modelLifecycle.js';

export const D365_FILE_ACTIONS = ['generate', 'create', 'project', 'modify', 'delete', 'undo'] as const;
export type D365FileAction = (typeof D365_FILE_ACTIONS)[number];

const D365FileArgsSchema = z
  .object({
    action: z.enum(D365_FILE_ACTIONS).describe(
      'generate → XML text only (no file written, Azure/Linux fallback); ' +
      'create → write a NEW object file (Windows); modify → edit an EXISTING object (Windows); ' +
      'project → VS project ops via params.operation: create | delete | add-to-solution | add-object | remove-object (Windows); ' +
      'delete → remove an object file and its project registration (Windows); ' +
      'undo → roll a file back to HEAD, or delete it when untracked; outside git, delete only a file ' +
      'created this session (Windows).',
    ),
    // Operation-specific parameters may arrive nested in `params` (the published
    // schema advertises only this object) — they are flattened before dispatch.
    params: z.record(z.string(), z.unknown()).optional(),
  })
  .passthrough();

function subRequest(name: string, args: Record<string, unknown>): CallToolRequest {
  return { method: 'tools/call', params: { name, arguments: args } };
}

/** Ceiling on one batch — matches get_object_info's objects[] cap. */

/**
 * Per-operation output budget inside a batch.
 *
 * Each section is bounded because the WHOLE response is not: d365fo_file is
 * 'uncapped' in TOOL_CAP_SIZES (a truncated create loses the file path), so
 * nothing downstream trims a batch report. Twenty operations whose per-op text
 * runs long — replace-code echoes the changed region, an inline bpCheck report is
 * itself uncapped — measured at 1,000,573 chars from a SINGLE call, roughly 278k
 * tokens.
 *
 * Capping per SECTION rather than the whole response is deliberate: a tail cut
 * would delete the verdicts of the last operations outright, and which operations
 * applied is the one thing a half-finished batch has to be able to say. Generous
 * enough that an ordinary operation is never touched.
 */
const MAX_OPERATION_CHARS = 4_000;

/**
 * Add a line to a result without disturbing its verdict.
 *
 * Used for the cases where operations[] on a create is deliberately NOT run:
 * the create's own answer has to survive intact, isError included, with the
 * reason the edits were skipped appended to it.
 */
/**
 * Create the EDTs and enums the fields of this write need, before it runs: the
 * fields of a table create, and every add-field on a table or table extension
 * (single, or in operations[]). See write/fieldTypeProvisioning.ts. autoCorrect=false
 * writes the fields as passed.
 */
async function provisionFieldTypesFor(
  args: Record<string, unknown>,
  operations: unknown,
  context: XppServerContext,
): Promise<ProvisionResult> {
  if (args.autoCorrect === false) return { notes: [] };
  if (args.objectType !== 'table' && args.objectType !== 'table-extension') return { notes: [] };
  const slots: FieldTypeSlot[] = slotsFromFieldSpecs((args.properties as Record<string, unknown> | undefined)?.fields);
  const ops = Array.isArray(operations) ? operations : typeof args.operation === 'string' ? [args] : [];
  for (const op of ops) {
    const slot = op && typeof op === 'object' ? slotFromAddField(op as Record<string, unknown>) : undefined;
    if (slot) slots.push(slot);
  }
  return provisionFieldTypes(slots, args, context);
}

/** The refusal when a type the fields need could not be created. */
function provisionError(p: ProvisionResult): any {
  return {
    content: [{
      type: 'text',
      text: `❌ ${p.error}\nThe fields were NOT written.${renderProvisionNotes(p)}`,
    }],
    isError: true,
  };
}

function appendToResult(result: any, note: string): any {
  const content = result?.content;
  const first = Array.isArray(content) ? content[0] : undefined;
  if (!first || first.type !== 'text' || typeof first.text !== 'string') return result;
  return { ...result, content: [{ ...first, text: first.text + note }, ...content.slice(1)] };
}

/**
 * Append the "nothing tests this" line to a write that carried X++.
 *
 * The TDD loop was used zero times in 1,603 measured MCP calls, so it has to be
 * reachable from where people already are — and the moment a rule lands on disk
 * with no test is the moment the observation is worth making. Silent by default:
 * only a successful write, only one that carried X++ (not `add-field`), only when
 * the index can name the target AND says nothing covers it.
 *
 * Never allowed to fail the write it is annotating: a note is not worth an error.
 */
function withTestCoverageNote(result: any, args: Record<string, unknown>, context: XppServerContext): any {
  if (result?.isError) return result;
  try {
    const note = testCoverageNote(context, {
      objectType: typeof args.objectType === 'string' ? args.objectType : undefined,
      objectName: typeof args.objectName === 'string' ? args.objectName : undefined,
      methodName: typeof args.methodName === 'string' ? args.methodName : undefined,
      operation: Array.isArray(args.operations)
        ? (args.operations as Array<{ operation?: unknown }>)
          .map(o => (typeof o?.operation === 'string' ? o.operation : ''))
          .filter(Boolean)
        : (typeof args.operation === 'string' ? args.operation : undefined),
    });
    return note ? appendToResult(result, note) : result;
  } catch {
    return result;
  }
}

/**
 * Append the team rules for this object type (D365FO_RULES_PATH) to a successful
 * write, the first time this process writes that type. See workspace/projectRules.ts.
 * Never allowed to fail the write it is annotating.
 */
function withProjectRules(result: any, objectType: unknown): any {
  if (result?.isError || typeof objectType !== 'string') return result;
  try {
    const note = projectRulesNote([objectType], true);
    return note ? appendToResult(result, `

---

${note}`) : result;
  } catch {
    return result;
  }
}

/** Concatenated text of a tool result, for folding into the batch report. */
function resultText(result: any): string {
  return (result?.content ?? [])
    .filter((c: any) => c?.type === 'text' && typeof c.text === 'string')
    .map((c: any) => c.text)
    .join('\n')
    .trim();
}

/**
 * One modify, creating the extension it names when that is the only thing in the
 * way.
 *
 * The old answer to "File not found for table-extension X" was four retry
 * options, none of which was "create it" — even though the name had already been
 * normalised and the path computed. The logs show the result: the same modify
 * re-sent against the same *_Extension object, failing identically every time.
 *
 * modifyD365FileTool decides WHETHER (base object present, grounding satisfied,
 * autoCorrect on) and reports it through `outcome`; the create is composed here
 * because this is the module that already composes create -> operations[], and
 * because the two write tools are not allowed to import each other
 * (tests/utils/layering.test.ts). Going through handleCreateD365File is the
 * point: path containment, prefixing, .rnrproj registration, the model guards
 * and the direct-XML fallbacks all still apply.
 */
async function modifyWithExtensionAutoCreate(
  args: Record<string, unknown>,
  context: XppServerContext,
  outcome: ModifyOutcome,
): Promise<any> {
  // A descriptor's scalar properties are not an AOT write — see write/modelLifecycle.ts.
  if (isModelDescriptorType(args.objectType) && args.operation === 'modify-property') {
    return handleModelProperty(args);
  }
  // Renames the file, its project entries and references in other files: not an edit of one object.
  if (args.operation === 'rename-object') return handleRenameObject(args, context);
  // Moves the file into another model's folder and its project entries: not an edit of one object.
  if (args.operation === 'move-object') return handleMoveObject(args, context);

  // add-data-source on an extension of a query-backed form: refused before the extension
  // is created, backed up or touched (write/formDataSourceQueryGate.ts).
  const dsq = await dataSourceQueryVerdictFor(args, context.symbolIndex);
  if (dsq.refusal) return { content: [{ type: 'text', text: dsq.refusal }], isError: true };
  const dsqNote = dsq.warning ?? '';
  const first = await modifyD365FileTool(subRequest('modify_d365fo_file', args), context, outcome);
  if (isModelDescriptorType(args.objectType) && args.operation === 'add-module-reference' &&
      !first?.isError && args.internalsVisibleTo === undefined && (args as any).params?.internalsVisibleTo === undefined) {
    return appendToResult(first, await moduleReferenceCycleNote(
      (args.modelName ?? args.objectName) as string | undefined, args.packagePath as string | undefined));
  }
  const pending = outcome.createExtensionFirst;
  if (!pending) return dsqNote && !first?.isError ? appendToResult(first, dsqNote) : first;
  outcome.createExtensionFirst = undefined;

  const createOutcome: CreateOutcome = {};
  const created = await handleCreateD365File(
    subRequest('create_d365fo_file', {
      objectType: pending.objectType,
      objectName: pending.objectName,
      modelName: args.modelName,
      packageName: args.packageName,
      packagePath: args.packagePath,
      addToProject: args.addToProject,
      projectPath: args.projectPath,
      solutionPath: args.solutionPath,
      groundingToken: args.groundingToken,
    }),
    context,
    createOutcome,
  );
  if (created?.isError || !createOutcome.filePath) {
    return appendToResult(created, `\n\n> The ${args.operation} was NOT attempted: creating the extension failed.`);
  }

  // Make the bridge SEE the new file before the edit runs — the same flush the
  // create -> operations[] path needs, for the same reason: without it the
  // provider has not rescanned and the edit fails with "could not resolve", on
  // an object this very call just wrote.
  if (context.bridge) {
    void debouncedRefresh.refresh(context.bridge);
    await debouncedRefresh.flush();
  }

  const finalName = createOutcome.finalObjectName ?? pending.objectName;
  const createdPath = createOutcome.filePath;
  const emptyBytes = await readFile(createdPath).catch(() => null);
  outcome.createdExtension = { objectType: pending.objectType, objectName: finalName, filePath: createdPath, emptyBytes, projectPath: args.projectPath };
  const retry = await modifyD365FileTool(
    subRequest('modify_d365fo_file', {
      ...args,
      objectName: finalName,
      // The path create just wrote, so the retry cannot miss it the same way.
      filePath: createOutcome.filePath,
    }),
    context,
    outcome,
  );
  // The create and the retried operation succeed or fail independently, so the
  // headline has to say which happened. It used to read "created it … and then
  // applied the <operation>" even when the operation had FAILED, describing a
  // write that did not happen and saying nothing about the empty object now on
  // disk and registered in the project.
  const retryFailed = (retry as { isError?: boolean }).isError === true;
  // Nobody asked for an empty extension: take it back.
  if (retryFailed && emptyBytes) {
    const removed = await removeEmptyExtension(outcome.createdExtension, emptyBytes, args, context);
    if (removed) {
      // An atomic batch would otherwise write the empty file back when it rolls back.
      outcome.createdExtension = undefined;
      outcome.originalBytes = undefined;
      return {
        content: [{
          type: 'text',
          text: `❌ ${args.operation} NOT applied. ${pending.objectType} "${finalName}" does not exist; it was ` +
            `created for this operation and removed again when the operation failed.${removed.note}\n\n---\n\n${resultText(retry)}`,
        }],
        isError: true,
      };
    }
  }
  const headline = retryFailed
    ? `⚠️ ${pending.objectType} "${finalName}" did not exist, so it was created (empty, via ` +
      `the ordinary create path) — but the ${args.operation} below then FAILED. The empty ` +
      `${pending.objectType} IS on disk and registered in the project: fix the operation and ` +
      `re-send it against "${finalName}", or remove it with ` +
      `d365fo_file(action="delete", objectType="${pending.objectType}", objectName="${finalName}").`
    : `ℹ️ ${pending.objectType} "${finalName}" did not exist — created it (empty, via the ` +
      `ordinary create path) and then applied the ${args.operation}. Use "${finalName}" in later calls.`;
  return {
    content: [{
      type: 'text',
      text: `${headline}\n📁 ${createOutcome.filePath}\n\n---\n\n${resultText(retry)}${retryFailed ? '' : dsqNote}`,
    }],
    ...(retryFailed ? { isError: true } : {}),
  };
}

/**
 * Removes an extension a call created for an operation that then failed, through the ordinary
 * delete (project entries included), but only while its bytes are still the ones the create wrote.
 */
async function removeEmptyExtension(
  created: NonNullable<ModifyOutcome['createdExtension']>, emptyBytes: Buffer, args: Record<string, unknown>, context: XppServerContext,
): Promise<{ note: string } | null> {
  if (!(await readFile(created.filePath).catch(() => null))?.equals(emptyBytes)) return null;
  const removed = await handleDeleteD365File(subRequest('delete_d365fo_file', {
    objectType: created.objectType, objectName: created.objectName, filePath: created.filePath,
    modelName: args.modelName, packagePath: args.packagePath, projectPath: created.projectPath ?? args.projectPath,
    groundingToken: args.groundingToken,
  }), context).catch(() => null);
  if (!removed || removed.isError) return null;
  // The delete succeeds although a project still lists the file: that has to be passed on.
  const left = /⚠️ Could not update[^\n]*(?:\n[^\n]+)*/.exec(resultText(removed))?.[0];
  return { note: left ? `\n${left}` : '' };
}

/**
 * Run several modify operations against one object in a SINGLE tool call.
 *
 * This is the largest round-trip saving available: a table change is never one
 * operation. "add three fields" is 3 calls, each field then wants a field-group
 * entry (the add-field response says so in as many words), and an index or a
 * relation adds more — 8 to 14 round trips for one ordinary task, every one of
 * them re-billing the whole cached context.
 *
 * Each operation goes through the ORDINARY single-op path rather than through
 * the bridge's own batchModify. That is deliberate: the round trip being paid
 * for is the MCP one, not the bridge IPC (which is local and costs
 * milliseconds), and modifyD365FileTool is where path containment, backups,
 * prefix application, .rnrproj registration, the direct-XML fallbacks and the
 * per-operation validation live. Routing operations[] straight at the bridge
 * would buy nothing measurable and would silently drop every one of those
 * guards — including the ones that exist because a bridge write failed.
 *
 * Sequential, never parallel: the operations mutate one file, and direct-XML
 * writes are read-modify-write with no locking, so concurrent ones interleave
 * and lose edits.
 */
async function runModifyBatch(
  rest: Record<string, unknown>,
  context: XppServerContext,
  // The action the CALLER sent. create's operations[] run through here too, and a
  // heading of action="modify" under a create reads as a different call.
  calledAs: 'modify' | 'create' = 'modify',
): Promise<any> {
  // `atomic` is a batch option, not an operation parameter: taken out here so it is
  // neither spread into every entry nor reported as an ignored parameter there.
  const { operations, atomic: atomicArg, ...shared } = rest as { operations: unknown[] } & Record<string, unknown>;
  const atomic = atomicArg === true || atomicArg === 'true';
  /** First pre-batch image of each file an atomic batch touched, for the rollback. */
  const originals = new Map<string, Buffer>();
  /** Extensions this batch created before modifying them: a rollback empties them, it does not remove them. */
  const createdExtensions: NonNullable<ModifyOutcome['createdExtension']>[] = [];

  if (operations.length === 0) {
    return {
      content: [{ type: 'text', text: '❌ d365fo_file(action="modify"): operations[] is empty — pass at least one { operation, … } entry.' }],
      isError: true,
    };
  }
  if (operations.length > MAX_BATCH_OPERATIONS) {
    return {
      content: [{ type: 'text', text: `❌ d365fo_file(action="modify"): operations[] has ${operations.length} entries, max ${MAX_BATCH_OPERATIONS}. Split it across calls.` }],
      isError: true,
    };
  }

  const rename = renameInBatchRefusal(operations);
  if (rename) return { content: [{ type: 'text', text: rename }], isError: true };

  const results: Array<{ label: string; ok: boolean; text: string; skipped?: boolean }> = [];
  let stoppedAt = -1;

  // What each operation is travelling with. An entry runs as its own modify
  // call and cannot otherwise see the batch, which is right for the writes and
  // wrong for the advice: add-field told the caller to "send the group entry in
  // the SAME call next time" while the group entry sat two lines below it in
  // that very call. Internal — not part of the published schema.
  const peerOperations = operations
    .map(e => (e && typeof e === 'object' ? String((e as any).operation ?? '') : ''))
    .filter(Boolean);

  // A parameter of an entry, wherever the caller put it (flat, or nested in the
  // `params` wrapper the published schema advertises).
  const entryParam = (entry: unknown, name: string): string | undefined => {
    if (!entry || typeof entry !== 'object') return undefined;
    const e = entry as Record<string, any>;
    const value = e[name] ?? (e.params && typeof e.params === 'object' ? e.params[name] : undefined);
    return typeof value === 'string' ? value : undefined;
  };

  // ── Who prints the shared best-practice advisory ─────────────────────────
    // Measured: a batch adding three fields printed the identical 350-char
    // "BPErrorTableFieldNotInFieldGroup … send the group entry in the SAME call"
    // paragraph three times. It is one piece of advice about the whole call, so
    // exactly one entry prints it, naming every field it applies to — and a field
    // whose group entry is already elsewhere in this batch is not one of them.
  const groupedFields = new Set(
    operations
      .filter(e => entryParam(e, 'operation') === 'add-field-to-field-group')
      .map(e => entryParam(e, 'fieldName'))
      .filter(Boolean) as string[],
  );
  const fieldsNeedingGroup = operations
    .filter(e => entryParam(e, 'operation') === 'add-field')
    .map(e => entryParam(e, 'fieldName'))
    .filter((f): f is string => !!f && !groupedFields.has(f))
    // A field this batch takes out again needs no group.
    .filter(f => !operations.some(e => entryParam(e, 'operation') === 'remove-field' && entryParam(e, 'fieldName')?.toLowerCase() === f.toLowerCase()));
  const adviceIndex = operations.findIndex(
    e => entryParam(e, 'operation') === 'add-field' &&
      !!entryParam(e, 'fieldName') &&
      fieldsNeedingGroup.includes(entryParam(e, 'fieldName')!),
  );

  // Files this batch wrote, one entry per distinct path. The inline verification
  // and the symbol-index upsert answer a question about the FILE, not about the
  // operation, so running them per operation stat()ed and re-parsed the same file
  // once per entry and repeated its answer in the reply just as often.
  const written = new Map<string, ModifyOutcome>();

  /** A later entry for the same object as entry `i`. */
  const later = (i: number, is: (e: unknown) => boolean): boolean => {
    const target = (e: unknown): string =>
      (entryParam(e, 'filePath') ?? entryParam(e, 'objectName') ?? shared.filePath ?? shared.objectName ?? '').toString().toLowerCase();
    return operations.slice(i + 1).some(e => target(e) === target(operations[i]) && is(e));
  };
  /** Files whose title-field note waits for a later entry. */
  const titleNotePending = new Set<string>();

  for (let i = 0; i < operations.length; i++) {
    const entry = operations[i];
    const titleSetLater = later(i, e => setsTitleField(entryParam(e, 'operation'), entryParam(e, 'propertyPath')));
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      results.push({ label: `#${i + 1}`, ok: false, text: 'entry is not an object — expected { operation, … }' });
      stoppedAt = i;
      break;
    }
    // Per-entry keys win over the shared ones, so objectType/objectName/modelName
    // are stated once at the top level and an entry can still override them.
    //
    // Each entry gets the same `params` unwrap as the single-operation form.
    // Without it the wrapper stayed in the args and the operation ran with no
    // parameters — while op-spec instructs callers to nest them there.
    const { params: entryParams, ...entryFlat } = entry as Record<string, unknown>;
    const entryArgs = {
      ...shared,
      ...entryFlat,
      ...(entryParams && typeof entryParams === 'object' && !Array.isArray(entryParams)
        ? (entryParams as Record<string, unknown>)
        : {}),
      peerOperations,
      batchAdvice: {
        suppressFieldGroupNote: i !== adviceIndex,
        setsReplacementKey: later(i, e => /^replacementkey$/i.test(entryParam(e, 'propertyPath') ?? '')),
        // A later entry may still change the pair: the last one judges it.
        suppressTitleFieldNote: titleSetLater,
        ...(i === adviceIndex ? { fieldGroupNoteFields: fieldsNeedingGroup } : {}),
      },
    };
    const opName = String((entry as any).operation ?? '(missing operation)');

    if (!(entry as any).operation) {
      results.push({ label: `#${i + 1}`, ok: false, text: 'entry has no `operation` key' });
      stoppedAt = i;
      break;
    }

    const outcome: ModifyOutcome = atomic ? { captureOriginal: true } : {};
    const result = await modifyWithExtensionAutoCreate(entryArgs, context, outcome);
    const ok = !result?.isError;
    if (atomic && outcome.filePath && outcome.originalBytes && !originals.has(outcome.filePath)) {
      originals.set(outcome.filePath, outcome.originalBytes);
    }
    if (outcome.createdExtension) createdExtensions.push(outcome.createdExtension);
    results.push({
      label: `#${i + 1} ${opName}`,
      ok,
      // A bridge skip is neither a failure nor an application: the batch carries
      // on (there is nothing to recover from), but the header must not fold it
      // into "applied" the way "3/3" once did for three writes that never landed.
      skipped: ok && outcome.skipped === true,
      text: resultText(result),
    });
    // A skip wrote nothing, so it must not put the file in `written`: that set
    // drives the per-file "✅ Verified: on disk" and index trailers, and a batch
    // in which every operation skipped would otherwise still sign off on a file
    // it never touched. A file that ALSO had a real write stays in, from that
    // operation's own outcome.
    if (ok && !outcome.skipped && outcome.filePath) written.set(outcome.filePath, outcome);

    if (ok && outcome.filePath && setsTitleField(opName, entryParam(entry, 'propertyPath'))) {
      titleNotePending[titleSetLater ? 'add' : 'delete'](outcome.filePath);
    }

    // Stop on the first failure. These operations are ordered on purpose — a
    // field group references a field added two operations earlier — so carrying
    // on past a failure produces a cascade of confusing secondary errors on top
    // of a half-applied change.
    if (!ok) { stoppedAt = i; break; }
  }

  // `ok` covers both a real write and a bridge skip, so "applied" is the ok ones
  // MINUS the skips — otherwise a batch in which nothing whatsoever reached disk
  // still reported every operation applied.
  const declined = results.filter(r => r.ok && r.skipped).length;
  const succeeded = results.filter(r => r.ok).length - declined;
  const failed = results.filter(r => !r.ok).length;
  const notAttempted = operations.length - results.length;

  // atomic: a failure restores every file the batch changed to its bytes from before
  // the call, so the object is left as it was instead of half-applied (one project's
  // sessions had 11 batches stop that way, e.g. "4/13 operation(s) applied").
  const rolledBack: string[] = [];
  const rollbackErrors: string[] = [];
  const takenBack: ((typeof createdExtensions)[number] & { note: string })[] = [];
  if (atomic && failed > 0) {
    for (const [file, bytes] of originals) {
      try {
        await writeFile(file, bytes);
        rolledBack.push(file);
      } catch (e: any) {
        rollbackErrors.push(`${file}: ${e?.message ?? e}`);
      }
    }
    if (rolledBack.length > 0 && context.bridge) {
      void debouncedRefresh.refresh(context.bridge);
      await debouncedRefresh.flush();
    }
    // "Before the call" is no file at all for an extension the batch created.
    for (const created of createdExtensions) {
      const removed = created.emptyBytes && await removeEmptyExtension(created, created.emptyBytes, shared, context);
      if (removed) takenBack.push({ ...created, ...removed });
    }
    for (const file of rolledBack) {
      if (!takenBack.some(c => c.filePath === file)) await upsertWrittenFileIntoIndex(file, context);
      written.delete(file);
    }
  }

  // The entry that was to judge the pair was never reached, and what came before it stays.
  let titleNotes = '';
  if (failed > 0 && !atomic) {
    for (const file of titleNotePending) {
      titleNotes += await titleFieldNoteFor(await readFile(file, 'utf-8').catch(() => ''), context.symbolIndex);
    }
  }

  const head =
    `${failed === 0 ? (declined ? '⏭️' : '✅') : '⚠️'} d365fo_file(action="${calledAs}") — ` +
    (rolledBack.length > 0
      ? `0/${operations.length} operation(s) applied (${succeeded} rolled back)`
      : `${succeeded}/${operations.length} operation(s) applied`) +
    (declined ? `, ${declined} skipped (nothing written — see below)` : '') +
    (failed ? `, failed at #${stoppedAt + 1}` : '') +
    (notAttempted ? `, ${notAttempted} not attempted` : '');

  const body = results
    .map(r => {
      const text = r.text || '(no output)';
      const kept = text.length > MAX_OPERATION_CHARS
        ? truncateOnBlockBoundary(text, MAX_OPERATION_CHARS) +
          `\n\n> ✂️ This operation's output was truncated at ${MAX_OPERATION_CHARS} chars ` +
          `(${text.length - MAX_OPERATION_CHARS} omitted). The operation itself is unaffected.`
        : text;
      return `\n\n### ${r.ok ? (r.skipped ? '⏭️' : '✅') : '❌'} ${r.label}\n${kept}`;
    })
    .join('');

  const tail = !failed
    ? ''
    : rolledBack.length > 0 || rollbackErrors.length > 0
      ? `\n\n> atomic: the batch stopped at #${stoppedAt + 1} and restored ${rolledBack.length} file(s) to how ` +
        `they were before its first operation, so none of its operations remain. Fix the failing entry and ` +
        `re-send the whole batch.` +
        (rollbackErrors.length > 0
          ? `\n> ⚠️ Could not restore: ${rollbackErrors.join('; ')} — that file keeps the operations above.`
          : '') +
        takenBack
          .map(c => `\n> ${c.objectType} "${c.objectName}", which the batch had created, is removed again.${c.note}`)
          .join('') +
        createdExtensions.filter(c => !takenBack.some(b => b.filePath === c.filePath))
          .map(c =>
            `\n> ⚠️ ${c.objectType} "${c.objectName}" did not exist before this call. The batch created it ` +
            `before its first operation, and the rollback leaves it as created: EMPTY, on disk and registered ` +
            `in the project (${c.filePath}). Re-send the batch against "${c.objectName}", or remove it with ` +
            `d365fo_file(action="delete", objectType="${c.objectType}", objectName="${c.objectName}").`)
          .join('')
      : `\n\n> Operations run in order and stop at the first failure, because a later one usually ` +
        `depends on an earlier one. The ${succeeded} operation(s) above it ARE applied — fix the failing ` +
        `entry and re-send only the remaining ones.` +
        (succeeded > 0 && !atomic ? ' Pass atomic: true to have a failed batch restore its file(s) instead.' : '');

  // The per-file work, once, for the whole call — the per-operation copies are
  // suppressed inside modifyD365FileTool (see the `inBatch` block there).
  const trailerLines: string[] = [];
  const configManager = getConfigManager();
  // Resolved only when there is something to verify — a batch that wrote nothing
  // must not pay for a project lookup to say so.
  const batchProjectPath = written.size
    ? (shared.projectPath as string | undefined) || (await configManager.getProjectPath()) || undefined
    : undefined;
  for (const target of written.values()) {
    const indexNote = await upsertWrittenFileIntoIndex(target.filePath, context);
    const verifyNote = renderWriteVerification(
      await verifyWrittenFile(
        target.filePath,
        batchProjectPath,
        membershipOf(
          target.objectType ?? '',
          target.objectName ?? '',
          target.modelName ?? configManager.getModelName(),
        ),
      ),
    );
    // Both notes are '' for a clean write, so a file only gets a line when
    // something about it needs the agent's attention.
    const note = verifyNote + indexNote;
    if (note) {
      trailerLines.push((written.size > 1 ? `\n${target.objectName ?? target.filePath}:` : '') + note);
    }
  }
  // No batch-edit hint here: this call already IS the batch. The Next line stays
  // (once per batch): it is what turned build → run_bp_check → verify into one
  // call (see the modify tail in modifyD365File.ts).
  const trailer = (trailerLines.length ? `\n${trailerLines.join('')}` : '') +
    (written.size > 0
      ? `\n\nNext: build_d365fo_project(bpCheck:true) — builds and runs the best-practice check in one call.`
      : '');

  return {
    content: [{ type: 'text', text: head + body + tail + titleNotes + trailer }],
    isError: failed > 0,
  };
}

export async function d365foFileTool(request: CallToolRequest, context: XppServerContext) {
  const parsed = D365FileArgsSchema.safeParse(request.params.arguments ?? {});
  if (!parsed.success) {
    return {
      content: [{ type: 'text', text: `❌ d365fo_file: invalid arguments — ${parsed.error.message}` }],
      isError: true,
    };
  }

  const { action, params, ...flat } = parsed.data;

  // Back-compat merge: op-specific values may come nested in `params` (the
  // published schema shape) or flat at top level (legacy callers). Nested
  // values win on key collision; the `params` wrapper itself is not forwarded.
  const rest: Record<string, unknown> =
    params && typeof params === 'object' && !Array.isArray(params)
      ? { ...flat, ...params }
      : flat;

  // A write changes the AOT out from under anything prepare aggregated earlier, so
  // the remembered answers stop being answers. Cleared before the write rather than
  // after: a handler that throws half-way has still touched disk.
  if (action === 'create' || action === 'project' || action === 'modify' || action === 'delete' || action === 'undo') {
    resetRecentPrepares();
  }

  // undo: folded in from the retired `undo_last_modification` tool. Routed
  // before the write actions because it takes only `filePath` — none of the
  // objectType/objectName plumbing below applies to it.
  if (action === 'undo') {
    return undoLastModificationTool(rest, context);
  }

  // Not an AOT object: bypasses the create pipeline (prefixing, grounding, write anchor).
  if (action === 'project') {
    return handleProject(rest).finally(forgetProjectWalks);
  }

  // A model is not an AOT object: no prefixing, grounding, bridge or .rnrproj entry.
  if (isModelDescriptorType(rest.objectType) && action === 'create') return handleCreateModel(rest, context).finally(forgetProjectWalks);
  if (isModelDescriptorType(rest.objectType) && action === 'delete') return handleDeleteModel(rest, context);

  if (action === 'create') {
    // 16 of the create -> modify sequences in the sampled sessions targeted the
    // object that create had just made: a table is created, then its field group,
    // index or extra fields arrive one MCP call at a time. operations[] on create
    // applies them in the same call.
    const { operations, ...createArgs } = rest as { operations?: unknown } & Record<string, unknown>;
    // Refused before the create, so a call that cannot finish leaves no empty extension behind.
    const dsqRefusal = await dataSourceQueryRefusalForOperations(operations, createArgs, context.symbolIndex, 'create');
    if (dsqRefusal) return { content: [{ type: 'text', text: dsqRefusal }], isError: true };
    const unusable = createOperationsRefusal(operations, createArgs);
    if (unusable) return { content: [{ type: 'text', text: unusable }], isError: true };
    // Asked here as well as in the create itself: the field types below are created first.
    if (!createArgs.xmlContent) {
      const folded = foldJsonTableSource(createArgs);
      if ('refusal' in folded) return { content: [{ type: 'text', text: folded.refusal }], isError: true };
      Object.assign(createArgs, folded);
      const specs = normalizeCreateSpecValues(createArgs.objectType, createArgs.properties);
      if (specs.refusal) return { content: [{ type: 'text', text: specs.refusal }], isError: true };
      if (specs.properties) createArgs.properties = specs.properties;
    }
    const outcome: CreateOutcome = {};
    // Stamped BEFORE the create so the refresh check below can tell "the bridge
    // rebuilt the provider as part of this create" from "the last rebuild was
    // some earlier call's".
    const types = await provisionFieldTypesFor(createArgs, operations, context);
    if (types.error) return provisionError(types);
    const createStartedAt = Date.now();
    const created = appendToResult(
      await handleCreateD365File(subRequest('create_d365fo_file', createArgs), context, outcome),
      renderProvisionNotes(types),
    );

    if (!Array.isArray(operations) || operations.length === 0) return withProjectRules(created, createArgs.objectType);
    // Never run edits against an object that was not created.
    if (created?.isError) {
      return appendToResult(created,
        `\n\n> ${operations.length} operation(s) were NOT attempted: the create above failed.`);
    }
    // The one thing this must not do is guess. create publishes the name it
    // actually wrote (prefix normalization included); without it, a chained edit
    // could land on a different object — or on nothing — while reporting success.
    if (!outcome.finalObjectName) {
      return appendToResult(created,
        `\n\n> ${operations.length} operation(s) were NOT attempted: this create did not report the ` +
        `final object name, so the target cannot be established without guessing. Send them as a ` +
        `separate d365fo_file(action="modify", operations:[…]) call.`);
    }

    // Make the bridge SEE the new object before the edits run.
    //
    // Between two MCP calls toolHandler settles this via flush(); inside one call
    // nothing did, so the DiskProvider had not seen the new file and the first
    // operation failed with "could not resolve table 'Fm-mcpFmChainProbeTbl'" — on
    // a table that was on disk, 1177 bytes, named in the create's own reply.
    // Found only by running it live against the sandbox; no mock could show it.
    //
    // Scheduled AND flushed: flush() alone is a no-op when nothing is pending, and
    // the create path that writes XML directly schedules no rebuild of its own.
    // refresh() queues one, flush() runs it now instead of after the 400 ms settle.
    if (context.bridge) {
      // ...unless the create ALREADY caused one. The C# dispatcher runs
      // RefreshProvider() itself after a successful createObject /
      // createSmartTable, and the adapter records that via markRefreshStarted().
      // Refreshing again here rebuilt the whole DiskProvider a second time for
      // the same tree - the create path that writes XML directly is the one that
      // genuinely needs this, because nothing else schedules a rebuild for it.
      if (debouncedRefresh.getLastRefreshStartedAt() < createStartedAt) {
        void debouncedRefresh.refresh(context.bridge);
        await debouncedRefresh.flush();
      }
    }

    const batch = await runModifyBatch({
      objectType: createArgs.objectType,
      modelName: createArgs.modelName,
      packagePath: createArgs.packagePath,
      // The written name, not the requested one.
      objectName: outcome.finalObjectName,
      operations,
    }, context, 'create');
    return withProjectRules({
      content: [{
        type: 'text',
        text: `${resultText(created)}\n\n---\n\n${resultText(batch)}`,
      }],
      ...((batch as { isError?: boolean }).isError ? { isError: true } : {}),
    }, createArgs.objectType);
  }
  if (action === 'modify') {
    // Refused before the first operation runs: a batch stops at a failure, and the
    // entries ahead of this one would otherwise stay written.
    const { operations: batchOps, ...batchShared } = rest;
    const dsqRefusal = await dataSourceQueryRefusalForOperations(batchOps, batchShared, context.symbolIndex, 'modify');
    if (dsqRefusal) return { content: [{ type: 'text', text: dsqRefusal }], isError: true };
    if (typeof rest.xmlContent === 'string') {
      return {
        content: [{
          type: 'text',
          text: `❌ d365fo_file(action="modify"): \`xmlContent\` is not supported on action="modify". ` +
            `To rewrite an entire object's XML, use action="create" with overwrite=true.`,
        }],
        isError: true,
      };
    }
    const types = await provisionFieldTypesFor(rest, rest.operations, context);
    if (types.error) return provisionError(types);
    const modified = Array.isArray(rest.operations)
      ? await runModifyBatch(rest, context)
      : await modifyWithExtensionAutoCreate(rest, context, {});
    return withProjectRules(
      withTestCoverageNote(appendToResult(modified, renderProvisionNotes(types)), rest, context),
      rest.objectType,
    );
  }
  if (action === 'delete') {
    return handleDeleteD365File(subRequest('delete_d365fo_file', rest), context);
  }
  // generate: the symbol index lets it infer an extension's base, as create does.
  return handleGenerateD365Xml(subRequest('generate_d365fo_xml', rest), context);
}

// Tool registration (name, description, inputSchema) lives in
// src/server/toolSchemas/d365foFile.ts — the single source of truth for tool
// instructions. It is NOT in mcpServer.ts; that file only spreads the
// aggregated toolSchemas array into the ListTools response.
