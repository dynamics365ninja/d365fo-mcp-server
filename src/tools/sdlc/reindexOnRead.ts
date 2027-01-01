/**
 * Keep the index in step with files that change while the server runs. Both are
 * opt-in and off by default.
 *
 * - REINDEX_ON_READ=true: before get_object_info reads an object of a custom model,
 *   compare its file's mtime with the one recorded when it was indexed, and re-index
 *   that one file when it changed. Edited in Visual Studio, pulled with git, written
 *   by a script: the read answers from the new file instead of the index's old rows.
 *   Costs one index seek and one stat per read.
 * - WATCH_CUSTOM_MODELS=true: watch the folders of the workspace's custom models
 *   and re-index a changed file a moment after it is written, so search and
 *   find_references see it too.
 *
 * Without them, a change made outside the server is picked up at the next start
 * (REINDEX_CHANGED_ON_STARTUP) or by update_symbol_index. A file the index has no
 * row for at all is already handled by the readers (diskFallback.ts).
 */

import fs from 'fs';
import path from 'path';
import type { XppServerContext } from '../../types/context.js';
import { isCustomModel } from '../../utils/modelClassifier.js';
import { lookupSymbolNocase } from '../../utils/symbolLookup.js';
import { symbolTypesFor } from '../../utils/indexedXmlLookup.js';
import { resetMetadataMtimeCache } from '../../utils/indexStaleness.js';
import { isAotSourcePath } from '../../utils/packagesRoot.js';
import { findIndexedFileAsync } from '../../utils/indexedFilePath.js';
import { getConfigManager } from '../../utils/configManager.js';
import { indexOneFile, isAotFolder } from './updateSymbolIndex.js';
import { resolveModelFolder, workspaceCustomModels } from './modelReindex.js';

const flag = (name: string) => process.env[name]?.trim().toLowerCase() === 'true';
export const reindexOnReadEnabled = () => flag('REINDEX_ON_READ');
export const watchCustomModelsEnabled = () => flag('WATCH_CUSTOM_MODELS');

/**
 * A file with no recorded mtime is compared with the model's last sync. A margin
 * keeps a file written in the same second as the sync from counting as changed.
 */
const UNRECORDED_MARGIN_MS = 2_000;

type Index = XppServerContext['symbolIndex'];

/**
 * True when the file changed since it was indexed: its mtime differs from the one
 * recorded for it, or, with none recorded (a full build records none), it is newer
 * than the model's last sync. A file that is gone or unreadable is not "changed"
 * here: the reader reports what it finds.
 */
export function fileChangedSinceIndexed(index: Index, filePath: string, model: string): boolean {
  let mtime: number;
  try { mtime = fs.statSync(filePath).mtimeMs; } catch { return false; }
  let recorded: number | undefined;
  try {
    const row = index.getReadDb().prepare(`SELECT mtime_ms FROM indexed_files WHERE file_path = ?`)
      .get(filePath) as { mtime_ms: number } | undefined;
    recorded = row?.mtime_ms;
  } catch { return false; /* no index to compare with */ }
  if (recorded !== undefined) return mtime !== recorded;
  const since = Date.parse(index.getModelSyncedAt?.(model) ?? index.getLastIndexedAt?.() ?? '');
  return Number.isFinite(since) && mtime > since + UNRECORDED_MARGIN_MS;
}

/** Types whose index row is the object itself, so its file is the one to check. */
function checkableTypes(objectType: string): string[] | null {
  if (objectType.endsWith('-extension') || objectType === 'model' || objectType === 'ignore-diagnostic-list') return null;
  return symbolTypesFor(objectType);
}

/**
 * Re-index the object's file when it changed since it was indexed, and return the
 * note the reply carries; null when the feature is off or nothing changed. Never
 * throws: a failure leaves the read to answer from the index as before.
 */
export async function reindexIfChangedOnRead(
  objectType: string,
  name: string,
  context: XppServerContext,
): Promise<string | null> {
  if (!reindexOnReadEnabled() || !name || name.includes('*')) return null;
  const types = checkableTypes(objectType);
  if (!types) return null;
  try {
    const hit = lookupSymbolNocase(context.symbolIndex.getReadDb(), name, types);
    if (!hit?.model || !isAotSourcePath(hit.file_path) || !isCustomModel(hit.model)) return null;
    // A full build stores the files of custom models relative to the packages folder.
    const file = await findIndexedFileAsync(hit.file_path);
    if (!file) return null;
    if (!fileChangedSinceIndexed(context.symbolIndex, file, hit.model)) return null;
    const result = await indexOneFile(file, context, hit.file_path);
    if (result.isError) return null;
    resetMetadataMtimeCache();
    return `> ℹ️ ${path.basename(file)} changed on disk since it was indexed: re-indexed before this read.\n\n`;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Watcher
// ---------------------------------------------------------------------------

/** Wait this long after the last change before indexing: saves come in bursts. */
const WATCH_DEBOUNCE_MS = 2_000;
/** More changed files than this in one burst (a branch switch): left to update_symbol_index(model). */
const WATCH_MAX_BATCH = 300;
const SKIPPED_DIRS = new Set(['bin', '.git', 'xppmetadata']);

/** True for a path the index reads: XML in an Ax* folder, or a label text file. */
export function isIndexablePath(relative: string): boolean {
  const parts = relative.split(/[\\/]/);
  if (parts.some(p => SKIPPED_DIRS.has(p.toLowerCase()))) return false;
  const file = parts[parts.length - 1].toLowerCase();
  if (file.endsWith('.label.txt')) return true;
  return file.endsWith('.xml') && parts.slice(0, -1).some(p => isAotFolder(p));
}

export interface ModelWatcher {
  close(): void;
  /** Index what is pending now instead of after the debounce (tests). */
  flush(): Promise<void>;
}

/**
 * Watch each folder and re-index changed files after a quiet moment. Files the
 * server itself just indexed (its own writes) are skipped by the mtime check.
 */
export function watchModelFolders(
  folders: Array<{ model: string; folder: string }>,
  context: XppServerContext,
  log: (line: string) => void,
  debounceMs = WATCH_DEBOUNCE_MS,
): ModelWatcher {
  const pending = new Map<string, string>(); // lower-cased path → path
  const models = new Map<string, string>();
  const watchers: fs.FSWatcher[] = [];
  let timer: NodeJS.Timeout | null = null;
  let running: Promise<void> = Promise.resolve();

  const run = async () => {
    timer = null;
    const batch = [...pending.entries()];
    pending.clear();
    if (batch.length === 0) return;
    if (batch.length > WATCH_MAX_BATCH) {
      log(`${batch.length} files changed at once: not re-indexed one by one. Run update_symbol_index(model) for ${[...new Set(batch.map(([k]) => models.get(k)))].join(', ')}.`);
      return;
    }
    const names: string[] = [];
    for (const [key, file] of batch) {
      await new Promise(resolve => setImmediate(resolve));
      const model = models.get(key) ?? '';
      const gone = !fs.existsSync(file);
      if (!gone && !fileChangedSinceIndexed(context.symbolIndex, file, model)) continue;
      try {
        const result = await indexOneFile(file, context);
        if (result.isError) log(`Watcher: ${path.basename(file)} not indexed: ${result.text.split('\n')[0]}`);
        else if (!result.skipped) names.push(path.basename(file).replace(/\.(label\.txt|xml)$/i, ''));
      } catch (err) {
        log(`Watcher: ${path.basename(file)} not indexed: ${err instanceof Error ? err.message : err}`);
      }
    }
    if (names.length) {
      resetMetadataMtimeCache();
      log(`Watcher re-indexed ${names.length} changed file(s): ${names.slice(0, 10).join(', ')}${names.length > 10 ? ', …' : ''}`);
    }
  };

  const schedule = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { running = running.then(run); }, debounceMs);
    timer.unref?.();
  };

  for (const { model, folder } of folders) {
    try {
      const w = fs.watch(folder, { recursive: true, persistent: false }, (_event, filename) => {
        if (!filename) return;
        const rel = filename.toString();
        if (!isIndexablePath(rel)) return;
        const full = path.join(folder, rel);
        pending.set(full.toLowerCase(), full);
        models.set(full.toLowerCase(), model);
        schedule();
      });
      w.on('error', err => {
        log(`Watcher for ${model} stopped: ${err instanceof Error ? err.message : err}`);
        w.close();
      });
      watchers.push(w);
    } catch (err) {
      log(`Watcher for ${model} not started: ${err instanceof Error ? err.message : err}`);
    }
  }

  return {
    close() {
      if (timer) clearTimeout(timer);
      for (const w of watchers) w.close();
    },
    async flush() {
      if (timer) { clearTimeout(timer); timer = null; }
      running = running.then(run);
      await running;
    },
  };
}

/**
 * Start the watcher for the workspace's custom models when WATCH_CUSTOM_MODELS=true.
 * Returns null when it is off or no model folder was found. Never throws.
 */
export async function startCustomModelWatcher(
  context: XppServerContext,
  configuredModel: string | null | undefined,
  log: (line: string) => void,
): Promise<ModelWatcher | null> {
  if (!watchCustomModelsEnabled()) return null;
  try {
    const folders: Array<{ model: string; folder: string }> = [];
    for (const model of workspaceCustomModels(configuredModel)) {
      const folder = await resolveModelFolder(model, context);
      if (folder) folders.push({ model, folder });
    }
    if (folders.length === 0) {
      log('Watcher not started: no custom model folder found.');
      return null;
    }
    log(`Watching ${folders.length} custom model folder(s) for changes: ${folders.map(f => f.model).join(', ')}`);
    return watchModelFolders(folders, context, log);
  } catch (err) {
    log(`Watcher not started: ${err instanceof Error ? err.message : err}`);
    return null;
  }
}

/** The one watcher of this process, so a second start does not watch twice. */
let activeWatcher: Promise<ModelWatcher | null> | null = null;

/**
 * Start the watcher once, for the configured model and the other custom models of the
 * workspace, when WATCH_CUSTOM_MODELS=true. Called after the index is loaded.
 */
export function scheduleCustomModelWatcher(context: XppServerContext, log: (line: string) => void): void {
  if (!watchCustomModelsEnabled() || activeWatcher) return;
  activeWatcher = (async () => {
    let configured: string | null = null;
    try {
      const configMgr = getConfigManager();
      configured = configMgr.getModelName() ?? (await configMgr.getAutoDetectedModelName()) ?? null;
    } catch { /* no configuration: the other workspace models are still watched */ }
    return startCustomModelWatcher(context, configured, log);
  })();
}
