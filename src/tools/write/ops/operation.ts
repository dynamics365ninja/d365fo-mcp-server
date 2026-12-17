/**
 * One d365fo_file modify operation, as the registry holds it.
 *
 * modifyD365File.ts resolves the target, runs the guards and pre-steps, calls
 * `run`, and then does the shared post-steps (the null/failed-result retry, the
 * read-back, the index refresh, inline verification) on what `run` returns. An
 * operation only does its own write.
 *
 * `spec` is the operation's parameter contract, the same object
 * D365FO_FILE_OP_SPECS publishes under `name`.
 */

import type { BridgeClient } from '../../../bridge/bridgeClient.js';
import type { XppSymbolIndex } from '../../../metadata/symbolIndex.js';
import type { D365FileOpSpec } from '../../specs/d365foFileOpSpecs.js';
import type { ModifyD365FileArgs, ModifyOutcome } from '../modifyD365File.js';
import { canBridgeModify } from '../../../bridge/index.js';

/** What a write reports back to the dispatcher. */
export type ModifyBridgeResult = { success: boolean; message: string; viaXmlFallback?: boolean; skipped?: boolean };

/** A refusal the operation answers with directly, before or instead of writing. */
export type ModifyOpRefusal = { content: Array<{ type: 'text'; text: string }>; isError: true };

/** A success the operation answers with directly because nothing needed writing (replace-code already applied). */
export type ModifyOpNoChange = { content: Array<{ type: 'text'; text: string }> };

/**
 * `bridgeResult: null` means the operation did not attempt a write (a required
 * parameter missing, or the bridge declined to resolve the object); the
 * dispatcher's retry and missing-parameter messages take it from there.
 */
export type ModifyOpResult =
  | {
    bridgeResult: ModifyBridgeResult | null;
    /** Appended to the reply after the file line (add-control's notes). */
    note?: string;
    /** Rendered into the success reply, e.g. that a method stub was generated. */
    generationNote?: string;
    /** The file before a replace-code, for the changed-lines note of the reply. */
    replaceCodeBefore?: string;
  }
  | ModifyOpRefusal
  | ModifyOpNoChange;

export interface ModifyOpContext {
  operation: string;
  objectType: string;
  /** Corrected to the file's basename by the dispatcher. */
  objectName: string;
  /** modelName as the caller passed it, if at all. */
  modelName: string | undefined;
  actualFilePath: string;
  /** The normalised arguments. An operation may correct them in place. */
  args: ModifyD365FileArgs;
  bridge: BridgeClient;
  symbolIndex: XppSymbolIndex;
  autoCorrect: boolean;
  /** Corrections applied instead of a refusal, rendered into the reply (see noteAutoCorrection). */
  autoCorrectNotes: string[];
  /** fieldName as the caller spelled it, before the extension-member prefix was applied. */
  preprefixFieldName: string | undefined;
  /** The batch's view of this write. An operation that writes nothing marks it skipped. */
  outcome: ModifyOutcome | undefined;
}

export interface ModifyOperation {
  name: string;
  spec: D365FileOpSpec;
  /**
   * What is wrong with the argument values, if anything. Asked before the target is resolved, so
   * a refused call has not created the missing extension it names either. May correct a spelling.
   */
  refuse?(args: Record<string, unknown>): string | undefined;
  run(ctx: ModifyOpContext): Promise<ModifyOpResult>;
}

/** Record a correction, ignoring a repeat from the bridge auto-refresh retry. */
export function noteAutoCorrection(notes: string[], note: string): void {
  if (!notes.includes(note)) notes.push(note);
}

/**
 * Why the bridge path did not apply, in the caller's own words.
 *
 * The direct-XML fallbacks used to announce "bridge was unavailable" unconditionally,
 * which is the true reason in only one of the four ways the bridge path can decline:
 * it can also be a type outside BRIDGE_MODIFY_TYPES, an SDK that cannot reach the
 * member (form control overrides), or a thrown error. Reporting the wrong cause sent
 * agents off to restart a bridge that was healthy — and hid genuine outages behind a
 * green result, since the write still succeeded (see the #4 sweep finding: two calls
 * "fell back" while a third seconds later went through Update just fine).
 */
export function describeBridgeFallbackReason(
  bridge: { isReady?: boolean; metadataAvailable?: boolean } | undefined,
  objectType: string,
  operation: string,
  bridgeResult: { success: boolean; message: string } | null,
): string {
  if (!bridge?.isReady || !bridge.metadataAvailable) {
    return 'the bridge was unavailable';
  }
  if (!canBridgeModify(objectType, operation)) {
    return `the bridge does not support ${operation} for objectType="${objectType}"`;
  }
  if (bridgeResult && !bridgeResult.success) {
    return `the bridge was reachable but declined: ${bridgeResult.message}`;
  }
  return 'the bridge was reachable but did not handle this call';
}
