/**
 * Index miss → the file on disk.
 *
 * A file written outside this server (Visual Studio, a script, another tool, a git pull)
 * is in the model folder but not in the symbol index until someone runs
 * update_symbol_index. The table, enum, view, query and map readers already looked on
 * disk on a miss. The class, form and EDT readers answered "not found" instead, and the
 * agent then concluded the object did not exist, or recreated it.
 *
 * These readers now look in the model folder on a miss and index that one file (the same
 * step update_symbol_index(filePath) runs), so the answer and every later read come from
 * the index as usual.
 *
 * "The model folder" is the configured model's first, then the folder of each other custom
 * model the workspace develops (findOnDiskInWorkspace), for every reader that looks on disk.
 */

import type { XppServerContext } from '../../types/context.js';
import { getConfigManager } from '../../utils/configManager.js';
import { findD365FileOnDisk } from '../../utils/objectFileLookup.js';
import { canonicalSymbolName } from '../../utils/symbolLookup.js';
import { workspaceCustomModels } from '../sdlc/modelReindex.js';
import { indexOneFile } from '../sdlc/updateSymbolIndex.js';

/**
 * The file of `name` in the given model, or, with no model given, in the configured model
 * and then in each other custom model of the workspace (workspaceCustomModels).
 *
 * findD365FileOnDisk looks in one model only, so in a workspace that develops two models an
 * object of the second one, not yet indexed, was "not found". An explicit model is still the
 * only one looked in. Each further model costs the same probes as the first: a few file
 * existence checks, and the package lookup, whose sweep of the roots is shared by the
 * process and already done for the configured model.
 */
export async function findOnDiskInWorkspace(
  objectType: string,
  name: string,
  modelName?: string,
): Promise<string | null> {
  const first = await findD365FileOnDisk(objectType, name, modelName);
  if (first || (modelName && modelName !== 'any')) return first;
  let configured: string | null = null;
  try {
    const configManager = getConfigManager();
    configured = configManager.getModelName() ??
      (await configManager.getAutoDetectedModelName()) ?? process.env.D365FO_MODEL_NAME ?? null;
  } catch { /* no configuration — every workspace model is a further one */ }
  for (const model of workspaceCustomModels(configured)) {
    if (configured && model.toLowerCase() === configured.toLowerCase()) continue;
    try {
      const found = await findD365FileOnDisk(objectType, name, model);
      if (found) return found;
    } catch { /* this model's folder cannot be read — try the next */ }
  }
  return null;
}

/**
 * The path of `name` in the model folder (see findOnDiskInWorkspace) after indexing it, or null when there is no such
 * file. An indexing failure is logged and still returns the path: the file is there, and
 * the caller can read it directly.
 */
export async function indexFromDisk(
  objectType: string,
  name: string,
  modelName: string | undefined,
  context: XppServerContext,
): Promise<string | null> {
  try {
    // Indexed under another casing: nothing is missing, and indexing the file again on
    // every such read would be a write per read.
    const canonical = canonicalSymbolName(context.symbolIndex.getReadDb(), name, [objectType]);
    if (canonical && canonical !== name) return null;
  } catch { /* no usable index — look on disk */ }
  let diskPath: string | null;
  try {
    diskPath = await findOnDiskInWorkspace(objectType, name, modelName);
  } catch {
    return null;
  }
  if (!diskPath) return null;
  try {
    const result = await indexOneFile(diskPath, context);
    if (result.isError) console.error(`[diskFallback] Indexing ${diskPath} failed: ${result.text}`);
  } catch (err) {
    console.error(`[diskFallback] Indexing ${diskPath} failed: ${err instanceof Error ? err.message : err}`);
  }
  return diskPath;
}

/** The line a reply carries when its answer came from a file the index did not have yet. */
export function diskFallbackNote(diskPath: string): string {
  return `> ℹ️ Not in the symbol index yet: read from ${diskPath} and indexed now.\n\n`;
}

/** Prefix the first text block of a tool result with `note`. */
export function prependNote<T extends { content?: Array<{ type: string; text?: string }> }>(
  result: T,
  note: string,
): T {
  const first = result.content?.[0];
  if (note && first && typeof first.text === 'string') first.text = note + first.text;
  return result;
}
