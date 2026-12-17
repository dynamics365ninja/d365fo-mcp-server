/**
 * The cross-model write guard, for the writers that do not go through
 * `d365fo_file`.
 *
 * `create`, `modify` and `labels(create)` each call crossModelWriteRefusal()
 * themselves, with the write anchor as the model to measure against. The scaffold
 * generators — `generate_object(mode="scaffold")` for table / form / report —
 * never did: they resolve a model from the ACTIVE project and write the file
 * straight to disk (fs.writeFileSync), so a project switch moved them wholesale
 * into the switched-to model with nothing in the way. Whole tables and forms are
 * exactly what the demo produced in a model the user never had open, which makes
 * this the one write path where the anchor mattered most and was absent.
 *
 * The refusal text is the same one d365fo_file produces, so an agent that has
 * seen it once recognises it here.
 */

import * as path from 'path';
import { crossModelWriteRefusal } from '../../utils/crossModelWriteGuard.js';
import { getConfigManager } from '../../utils/configManager.js';
import { readOnlyPathRefusal } from '../../utils/additionalMetadataPaths.js';
import { readOnlyModelRefusal } from '../../utils/metadataRoots.js';
import { resolveModelDependency } from './modelDependencyResolver.js';
import { refreshWorkspaceModels, type WorkspaceModelsConfig } from '../../workspace/workspaceModels.js';

// Re-exported so each writer takes both guard inputs from one place.
export { resolveModelDependency };

/**
 * The write anchor, resolved the way every guard must resolve it.
 *
 * Async because the synchronous getter returns null until the background
 * .rnrproj scan lands, and a null anchor makes the guard stand down — which
 * left the guard decided by a race.
 *
 * Defensive on purpose: a ConfigManager without the async method falls back to
 * the sync getter, and one with neither yields '' — the guard's own "nothing to
 * compare against" case, not a crash inside a write.
 *
 * Also brings the workspace's OTHER models up to date — the models of the anchor
 * project's solution (workspace/workspaceModels.ts) — because this is the one
 * call every writer awaits before its synchronous guard runs (#1332).
 */
export async function resolveAnchorModel(cm: {
  resolveWriteAnchorModel?: () => Promise<string | null>;
  getWriteAnchorModel?: () => string | null;
} & WorkspaceModelsConfig): Promise<string> {
  let anchor = '';
  try {
    anchor = (await cm.resolveWriteAnchorModel?.()) ?? '';
  } catch {
    /* fall through to the sync getter */
  }
  if (!anchor) anchor = cm.getWriteAnchorModel?.() ?? '';
  await refreshWorkspaceModels(cm);
  return anchor;
}

export interface ScaffoldWriteTarget {
  /** Final object name, prefix and suffix already applied. */
  objectName: string;
  /** d365fo_file objectType this scaffold produces: 'table' | 'form' | 'report'. */
  objectType: string;
  /** Model the generator resolved and is about to write into. */
  targetModel: string | null | undefined;
  /** Packages root it writes under. */
  packagePath?: string;
}

/**
 * The refusal to return, or null when the write may proceed.
 *
 * Resolves the anchor defensively: a caller (or a test) whose ConfigManager does
 * not expose getWriteAnchorModel yields no anchor, and the guard then has nothing
 * to compare against and stays silent — never a refusal on a guess.
 */
export async function scaffoldWriteRefusal(target: ScaffoldWriteTarget): Promise<string | null> {
  // The folder the scaffolds write to, not the root alone: its package can be a link into a
  // read-only root, and the scaffolds do not write through writeFileAtomic, which would notice.
  const modelDir = target.packagePath && path.join(target.packagePath, target.targetModel ?? '', target.targetModel ?? '');
  const readOnly = (modelDir ? readOnlyPathRefusal(modelDir) : null)
    ?? await readOnlyModelRefusal(target.targetModel, target.packagePath);
  if (readOnly) return `⛔ ${target.objectName} was not created: ${readOnly}\nNothing was written.`;
  return crossModelWriteRefusal(await scaffoldWriteCheck(target));
}

/**
 * The check this scaffold is measured by. Exposed so a caller that proceeds can
 * also ask for standDownNotice() without resolving the anchor twice.
 *
 * The anchor is RESOLVED, not read: the synchronous getter returns null until the
 * background .rnrproj scan lands, and a null anchor makes the guard stand down.
 */
export async function scaffoldWriteCheck(target: ScaffoldWriteTarget) {
  const cm = getConfigManager() as Partial<ReturnType<typeof getConfigManager>>;
  const anchor = (await resolveAnchorModel(cm)) || null;
  const switched = cm.getToolProjectSwitch?.()?.forcedModel ?? null;

  return {
    objectName: target.objectName,
    objectType: target.objectType,
    owningModel: target.targetModel,
    activeModel: anchor,
    toolSwitchedModel: switched,
    action: 'create' as const,
    dependency: await resolveModelDependency(target.targetModel, anchor),
  };
}

/** Same check, packaged as the tool result a scaffold handler returns. */
export async function scaffoldWriteRefusalResult(
  target: ScaffoldWriteTarget,
): Promise<{ content: Array<{ type: string; text: string }>; isError: true } | null> {
  const refusal = await scaffoldWriteRefusal(target);
  return refusal ? { content: [{ type: 'text', text: refusal }], isError: true } : null;
}
