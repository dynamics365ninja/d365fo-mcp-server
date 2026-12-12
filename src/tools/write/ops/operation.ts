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
import type { ModifyD365FileArgs } from '../modifyD365File.js';

/** What a write reports back to the dispatcher. */
export type ModifyBridgeResult = { success: boolean; message: string; viaXmlFallback?: boolean; skipped?: boolean };

/** A refusal the operation answers with directly, before or instead of writing. */
export type ModifyOpRefusal = { content: Array<{ type: 'text'; text: string }>; isError: true };

/**
 * `bridgeResult: null` means the operation did not attempt a write (a required
 * parameter missing, or the bridge declined to resolve the object); the
 * dispatcher's retry and missing-parameter messages take it from there.
 * `note` is appended to the reply after the file line (add-control's notes).
 */
export type ModifyOpResult = { bridgeResult: ModifyBridgeResult | null; note?: string } | ModifyOpRefusal;

export interface ModifyOpContext {
  operation: string;
  objectType: string;
  /** Corrected to the file's basename by the dispatcher. */
  objectName: string;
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
}

export interface ModifyOperation {
  name: string;
  spec: D365FileOpSpec;
  run(ctx: ModifyOpContext): Promise<ModifyOpResult>;
}

/** Record a correction, ignoring a repeat from the bridge auto-refresh retry. */
export function noteAutoCorrection(notes: string[], note: string): void {
  if (!notes.includes(note)) notes.push(note);
}
