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
 */

import type { XppServerContext } from '../../types/context.js';
import { findD365FileOnDisk } from '../../utils/objectFileLookup.js';
import { canonicalSymbolName } from '../../utils/symbolLookup.js';
import { indexOneFile } from '../sdlc/updateSymbolIndex.js';

/**
 * The path of `name` in the model folder after indexing it, or null when there is no such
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
    diskPath = await findD365FileOnDisk(objectType, name, modelName);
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
