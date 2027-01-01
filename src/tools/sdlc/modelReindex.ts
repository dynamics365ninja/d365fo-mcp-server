/**
 * update_symbol_index({ model }) — bring one custom model's index rows in line with
 * its folder on disk.
 *
 * The file form needs the caller to know WHICH files changed. After a git pull, a
 * branch switch or a Visual Studio session the agent does not, so it either listed
 * files one by one (27 calls in one audited ISV session) or worked on a stale index
 * until the next full build. The staleness check in get_workspace_info could see
 * the problem but only name the newest file.
 *
 * Changed files are found by comparing each file's mtime with the mtime recorded
 * when it was last indexed (indexed_files), not with last_indexed_at: that is one
 * global timestamp every write bumps, so a file changed before an unrelated write
 * would look indexed. A model with no recorded rows yet is read in full once.
 */

import fs from 'fs';
import path from 'path';
import type { XppServerContext } from '../../types/context.js';
import { bridgeRefreshProvider } from '../../bridge/index.js';
import { additionalMetadataRoots } from '../../utils/additionalMetadataPaths.js';
import { getAutoDetectedCustomModels, getCustomModels, isCustomModel } from '../../utils/modelClassifier.js';
import { getConfigManager } from '../../utils/configManager.js';
import { resetMetadataMtimeCache } from '../../utils/indexStaleness.js';
import { resolveIndexedFilePath } from '../../utils/indexedFilePath.js';
import { refreshSystemEnums } from '../../metadata/systemEnums.js';
import { aotFolderIndex, indexOneFile, isAotFolder } from './updateSymbolIndex.js';

/** Build output and VCS folders — the same ones the staleness scan skips. */
const SKIPPED_DIRS = new Set(['bin', '.git', 'xppmetadata']);

/** How many re-indexed object names the reply lists before summarising. */
const LISTED_NAMES = 10;

/**
 * The model's metadata folder (`…\<Package>\<Model>`).
 *
 * The index is asked first, because it holds the exact path of every file it has
 * read for the model. A model it has never seen is looked for under the configured
 * package roots, as `<root>\<Package>\<Model>` with any package name.
 */
export async function resolveModelFolder(
  model: string,
  context: XppServerContext,
): Promise<string | null> {
  for (const fp of context.symbolIndex.getModelFilePaths?.(model) ?? []) {
    if (!path.isAbsolute(fp)) continue;
    const parts = fp.split(/[\\/]/);
    const aotIdx = aotFolderIndex(parts);
    if (aotIdx >= 2 && parts[aotIdx - 1].toLowerCase() === model.toLowerCase()) {
      const folder = parts.slice(0, aotIdx).join(path.sep);
      if (fs.existsSync(folder)) return folder;
    }
  }

  let roots: Array<string | null> = [];
  try {
    const info = await getConfigManager().getWorkspaceInfoDiagnostics();
    roots = [info.customPackagesPath, ...additionalMetadataRoots(), info.packagePath];
  } catch { roots = additionalMetadataRoots(); /* nothing else is configured */ }
  for (const root of roots) {
    if (!root || !fs.existsSync(root)) continue;
    let packages: fs.Dirent[] = [];
    try { packages = fs.readdirSync(root, { withFileTypes: true }); } catch { continue; }
    for (const pkg of packages) {
      // A package linked into the packages root (a junction or symlink to a repository)
      // is not a "directory" to a Dirent; existsSync below follows the link.
      if (!pkg.isDirectory() && !pkg.isSymbolicLink()) continue;
      const candidate = path.join(root, pkg.name, model);
      if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) return candidate;
    }
  }
  return null;
}

/**
 * Every file update_symbol_index can index: XML directly in an Ax* folder, and label
 * text files. XML deeper down (a resource's content, say) is no AOT object, and
 * update_symbol_index would skip it.
 */
export function listModelFiles(folder: string): string[] {
  const files: string[] = [];
  const walk = (dir: string, inAotFolder: boolean): void => {
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (SKIPPED_DIRS.has(entry.name.toLowerCase())) continue;
        walk(full, isAotFolder(entry.name));
      } else if (entry.name.toLowerCase().endsWith('.label.txt')
        || (inAotFolder && entry.name.toLowerCase().endsWith('.xml'))) {
        files.push(full);
      }
    }
  };
  walk(folder, false);
  return files;
}

export interface ReindexOptions {
  /**
   * Epoch ms. A file with no recorded mtime counts as changed only when it is newer than
   * this. Without it, such a file is always read (the first pass reads the whole model).
   * The startup pass sets it to the index's last update, so a model the full build indexed
   * (which records no per-file mtimes) is not read in full on every start.
   */
  unrecordedSince?: number;
}

export async function reindexModel(model: string, context: XppServerContext, options: ReindexOptions = {}) {
  const fail = (text: string) => ({ content: [{ type: 'text', text }], isError: true });

  // A Microsoft model is tens of thousands of files and changes only with a platform
  // update, which is what build-database is for.
  if (!isCustomModel(model)) {
    return fail(
      `❌ "${model}" is not a custom model, so update_symbol_index(model) will not walk it. ` +
      `Standard models change with a platform update — rebuild them with build-database. ` +
      `If it IS yours, add it to CUSTOM_MODELS.`,
    );
  }

  const folder = await resolveModelFolder(model, context);
  if (!folder) {
    return fail(
      `❌ No folder found for model "${model}": the index holds no file of it, and no ` +
      `<package>\\${model} folder exists under the configured package paths. Check the spelling ` +
      `with get_workspace_info, or pass filePath for individual files.`,
    );
  }

  const started = Date.now();
  const { symbolIndex } = context;
  const onDisk = listModelFiles(folder);
  const recorded = symbolIndex.getIndexedFileMtimes?.(model) ?? new Map<string, number>();
  const since = options.unrecordedSince;
  const firstPass = recorded.size === 0 && since === undefined;

  const changed = onDisk.filter(fp => {
    const was = recorded.get(fp.toLowerCase());
    try {
      if (was === undefined) return since === undefined || fs.statSync(fp).mtimeMs > since;
      return fs.statSync(fp).mtimeMs !== was;
    } catch { return false; }
  });

  // Rows for files that are gone: what the symbols table holds for the model, the
  // label files under the folder (labels are not symbols), and files recorded but
  // never symbolised (an empty label file). Only paths under this folder
  // qualify — any other path cannot be judged here, and treating it as deleted would
  // drop rows that are still true.
  //
  // A full build stores custom files relative to PackagesLocalDirectory. They are resolved
  // against the packages folder this model is in, and only when it has that name:
  // removeSymbolsByFile finds a relative row only then, and elsewhere the file would be
  // reported as removed on every run. Without any file of the model on disk nothing is judged:
  // the index was built on another machine, and this one has the model as binaries only.
  const packagesRoot = path.dirname(path.dirname(folder));
  const judgeRelative = onDisk.length > 0 && path.basename(packagesRoot).toLowerCase() === 'packageslocaldirectory';
  const folderKey = folder.toLowerCase() + path.sep;
  const known = new Map<string, string>();
  const addKnown = (fp: string): string | undefined => {
    if (!judgeRelative && !path.isAbsolute(fp)) return undefined;
    const full = resolveIndexedFilePath(fp, { roots: [packagesRoot], exists: () => true });
    if (!known.has(full.toLowerCase())) known.set(full.toLowerCase(), full);
    return full;
  };
  for (const fp of [
    ...(symbolIndex.getModelFilePaths?.(model) ?? []),
    ...(symbolIndex.getIndexedFilePaths?.(model) ?? []),
  ]) addKnown(fp);
  const labelPaths = new Set<string>();
  for (const fp of symbolIndex.getAllLabelFilePaths?.() ?? []) {
    const full = addKnown(fp);
    if (full) labelPaths.add(full.toLowerCase());
  }
  const deleted = [...known.values()].filter(fp =>
    fp.toLowerCase().startsWith(folderKey) && !fs.existsSync(fp) &&
    // The path of a label file stays in the labels DB when its labels are gone.
    (!labelPaths.has(fp.toLowerCase()) || (symbolIndex.hasLabelsOfFile?.(fp) ?? true)));

  if (changed.length === 0 && deleted.length === 0) {
    return {
      content: [{
        type: 'text',
        text: `✅ Model **${model}** is already indexed: ${onDisk.length} file(s) checked, none changed ` +
          `since they were indexed (${Date.now() - started} ms). No bridge refresh was needed.`,
      }],
    };
  }

  context.workspaceScanner?.invalidate?.();
  let bridgeNote: string;
  try {
    const refreshed = await bridgeRefreshProvider(context.bridge);
    bridgeNote = refreshed ? `Bridge provider refreshed in ${refreshed.elapsedMs} ms.` : 'Bridge provider not available (skipped).';
  } catch (e: any) {
    bridgeNote = `Bridge refresh skipped: ${e?.message ?? e}`;
  }

  const failures: string[] = [];
  const names: string[] = [];
  for (const fp of [...changed, ...deleted]) {
    // Types indexed without a parser finish in microtasks; yield so requests are served
    // between files, however many changed.
    await new Promise(resolve => setImmediate(resolve));
    const result = await indexOneFile(fp, context);
    if (result.isError) failures.push(result.text);
    else if (!result.skipped) names.push(path.basename(fp).replace(/\.(label\.txt|xml)$/i, ''));
  }
  resetMetadataMtimeCache();

  const listed = names.slice(0, LISTED_NAMES).join(', ') +
    (names.length > LISTED_NAMES ? `, … and ${names.length - LISTED_NAMES} more` : '');
  const lines = [
    `✅ Model **${model}** re-indexed from ${folder} in ${Date.now() - started} ms.`,
    '',
    `Checked : ${onDisk.length} file(s)`,
    `Indexed : ${changed.length} changed or new` +
      (firstPass ? ' (first pass for this model: no file had been recorded yet, so all were read once)' : ''),
    `Removed : ${deleted.length} deleted from disk`,
    ...(names.length > 0 && !firstPass ? [`Objects : ${listed}`] : []),
    bridgeNote,
  ];
  if (failures.length > 0) {
    lines.push('', `⚠️ ${failures.length} file(s) failed:`, ...failures.slice(0, LISTED_NAMES));
  }
  return {
    content: [{ type: 'text', text: lines.join('\n') }],
    ...(failures.length > 0 && failures.length === changed.length + deleted.length ? { isError: true } : {}),
  };
}

/** A file changed this shortly before the model's stamp is read again (clock skew, writes in flight). */
const STARTUP_TOLERANCE_MS = 60_000;

/**
 * Bring the index in line with files changed while the server was not running (a git pull,
 * a branch switch, a Visual Studio session), once, in the background after start-up.
 *
 * Runs reindexModel for each model, one at a time with a yield between models, so a
 * request is never queued behind more than one model's walk. A model whose files are all
 * indexed costs one directory walk and one stat per file. Returns one log line per model
 * that changed, and never throws.
 */
export async function reindexChangedModels(
  models: string[],
  context: XppServerContext,
): Promise<string[]> {
  const index = context.symbolIndex;
  // Only for a model with no stamp of its own (an index built before stamps existed):
  // every write moves last_indexed_at, so it can hide an older change.
  const fallback = Date.parse(index.getLastIndexedAt?.() ?? '');
  const lines: string[] = [];
  for (const model of models) {
    await new Promise(resolve => setImmediate(resolve));
    try {
      const synced = Date.parse(index.getModelSyncedAt?.(model) ?? '');
      const since = Number.isFinite(synced) ? synced : fallback;
      if (!Number.isFinite(since)) continue;
      const startedAt = new Date().toISOString();
      const result = await reindexModel(model, context, { unrecordedSince: since - STARTUP_TOLERANCE_MS });
      const text = result.content[0]?.text ?? '';
      // A failed file stays unrecorded, so the stamp must not move past it.
      if (!result.isError && !text.includes('file(s) failed')) index.setModelSyncedAt?.(model, startedAt);
      if (result.isError || !/re-indexed from/.test(text)) continue;
      const indexed = /Indexed : (\d+)/.exec(text)?.[1] ?? '?';
      const removed = /Removed : (\d+)/.exec(text)?.[1] ?? '?';
      lines.push(`${model}: ${indexed} changed or new, ${removed} deleted`);
    } catch (err) {
      lines.push(`${model}: skipped (${err instanceof Error ? err.message : err})`);
    }
  }
  return lines;
}

/** Delay after start-up before the background pass, so it does not compete with the first requests. */
const STARTUP_REINDEX_DELAY_MS = 15_000;

/** At most this many models are checked at start-up. */
const STARTUP_REINDEX_MAX_MODELS = 20;

/**
 * The custom models this workspace develops: the configured model, the models registered
 * as custom at run time, and the CUSTOM_MODELS entries that are names (not masks).
 */
export function workspaceCustomModels(configuredModel?: string | null): string[] {
  const names = [
    ...(configuredModel ? [configuredModel] : []),
    ...getAutoDetectedCustomModels(),
    ...getCustomModels().filter(m => !m.includes('*') && !m.startsWith('!')),
  ];
  const seen = new Set<string>();
  return names.filter(n => {
    const key = n.toLowerCase();
    if (seen.has(key) || !isCustomModel(n)) return false;
    seen.add(key);
    return true;
  }).slice(0, STARTUP_REINDEX_MAX_MODELS);
}

/** Read the system enums again when the platform's DLL changed. A failure keeps the stored ones. */
async function refreshSystemEnumsAtStartup(context: XppServerContext, log: (line: string) => void): Promise<void> {
  try {
    const configMgr = getConfigManager();
    const roots = [await configMgr.getMicrosoftPackagesPath(), configMgr.getPackagePath()];
    const count = refreshSystemEnums(context.symbolIndex.db, roots.filter((r): r is string => !!r));
    if (count !== null) log(`Read ${count} system enums from the platform DLL`);
  } catch (err) {
    log(`System enums not refreshed: ${err instanceof Error ? err.message : err}`);
  }
}

/**
 * Schedule reindexChangedModels once, STARTUP_REINDEX_DELAY_MS after start-up, unless
 * REINDEX_CHANGED_ON_STARTUP=false. The timer is unref'd, so it never keeps the process alive.
 */
export function scheduleStartupReindex(
  context: XppServerContext,
  log: (line: string) => void,
  delayMs = STARTUP_REINDEX_DELAY_MS,
): void {
  if (process.env.REINDEX_CHANGED_ON_STARTUP?.trim().toLowerCase() === 'false') return;
  const timer = setTimeout(async () => {
    await refreshSystemEnumsAtStartup(context, log);
    try {
      const configMgr = getConfigManager();
      const configured = configMgr.getModelName() ?? (await configMgr.getAutoDetectedModelName());
      const lines = await reindexChangedModels(workspaceCustomModels(configured), context);
      for (const line of lines) log(`Re-indexed files changed since the last index: ${line}`);
    } catch (err) {
      log(`Start-up re-index skipped: ${err instanceof Error ? err.message : err}`);
    }
  }, delayMs);
  timer.unref?.();
}
