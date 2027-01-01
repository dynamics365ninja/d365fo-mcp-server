/**
 * The file on this machine behind a `file_path` of the symbol index or the labels database.
 *
 * The one lookup for every reader. A stored path has one of three shapes:
 *  - absolute and written here: opened as it is;
 *  - package-relative (`ContosoExt/ContosoExt/AxClass/Foo.xml`): a full build stores custom
 *    models this way, so that the index works on another machine;
 *  - absolute and written by another machine: a downloaded index keeps the path of its
 *    build agent (`/home/vsts/work/1/PackagesLocalDirectory/…`) for the standard models.
 * The last two are looked for in the packages folders of this machine, see indexedFileRoots.
 */

import * as fs from 'fs';
import * as fsp from 'fs/promises';
import * as path from 'path';
import { additionalMetadataRoots, sameRoot } from './additionalMetadataPaths.js';
import { getConfigManager } from './configManager.js';
import { FALLBACK_PACKAGES_ROOT, packagesRoots } from './packagesRoot.js';

export interface IndexedFileOptions {
  /** Packages folders to look in; indexedFileRoots() when omitted. Pass them in a loop over many files. */
  roots?: readonly string[];
  exists?: (p: string) => boolean;
}

/**
 * The packages folders in the order they are searched: the writable one, the additional
 * read-only ones, packagePath, Microsoft's (UDE), then the detected
 * `<drive>:\AosService\PackagesLocalDirectory`. With a model in two of them the first wins.
 */
function orderedRoots(custom: string | null, microsoft: string | null): string[] {
  const candidates = [
    custom,
    ...additionalMetadataRoots(),
    settingOrNull(() => getConfigManager().getPackagePath()),
    microsoft,
    ...packagesRoots(),
  ];
  const roots: string[] = [];
  for (const root of candidates) {
    if (root && !roots.some(r => sameRoot(r, root))) roots.push(root);
  }
  return roots;
}

/** A setting that cannot be read contributes no folder. */
function settingOrNull(read: () => string | null): string | null {
  try {
    return read();
  } catch {
    return null;
  }
}

/** The packages folders of this machine, as far as the configuration is loaded (see loadIndexedFileRoots). */
export function indexedFileRoots(): string[] {
  return orderedRoots(
    settingOrNull(() => getConfigManager().getLoadedCustomPackagesPath()),
    settingOrNull(() => getConfigManager().getLoadedMicrosoftPackagesPath()),
  );
}

/** indexedFileRoots for an async caller: the configuration, with the UDE folders, is loaded first. */
export async function loadIndexedFileRoots(): Promise<string[]> {
  let custom: string | null = null;
  let microsoft: string | null = null;
  try {
    const config = getConfigManager();
    await config.ensureLoaded();
    custom = await config.getCustomPackagesPath();
    microsoft = await config.getMicrosoftPackagesPath();
  } catch {
    /* use what is known without them */
  }
  return orderedRoots(custom, microsoft);
}

/** Forward-slash form of a stored path, whichever host wrote it. */
export function slashed(p: string): string {
  return p.trim().replace(/\\/g, '/');
}

/**
 * Absolute on ANY host. `path.isAbsolute` on Linux calls `K:\AosService\…` relative,
 * and the hosted (Linux) server reads indexes built on Windows.
 */
export function isAbsoluteAnyHost(slashedPath: string): boolean {
  return slashedPath.startsWith('/') || /^[a-zA-Z]:\//.test(slashedPath);
}

/**
 * Join a root to a package-relative path without letting the host's separator decide:
 * `path.resolve` on POSIX would prefix the process cwd to a `K:\…` root.
 */
export function joinRoot(root: string, relative: string): string {
  if (/^[a-zA-Z]:[\\/]/.test(root) || /^\\\\/.test(root)) {
    return `${root.replace(/\//g, '\\').replace(/\\+$/, '')}\\${relative.replace(/\//g, '\\')}`;
  }
  return path.resolve(root, relative);
}

/**
 * Was the index built from THIS root? A root that is here and holds packages is
 * where the indexer read the file from, so a file missing under it was deleted.
 *
 * "Holds packages", not just "exists": UDE boxes routinely carry an EMPTY
 * C:\AosService\PackagesLocalDirectory stub, and an index built on a C: VM must not
 * be judged against it. Cached briefly — search judges a page of rows at once.
 */
const ROOT_VERDICT_TTL_MS = 30_000;
const rootVerdicts = new Map<string, { at: number; populated: boolean }>();
export function rootIsPopulatedHere(root: string): boolean {
  const now = Date.now();
  const cached = rootVerdicts.get(root);
  if (cached && now - cached.at < ROOT_VERDICT_TTL_MS) return cached.populated;
  let populated = false;
  try {
    populated = fs.readdirSync(root).length > 0;
  } catch {
    /* not here */
  }
  rootVerdicts.set(root, { at: now, populated });
  return populated;
}

/** Test seam — forget cached root verdicts. */
export function resetStaleRootCache(): void {
  rootVerdicts.clear();
}

/**
 * The package-relative part of a stored path, for looking it up in the folders of this
 * machine. Null when it names no packages folder, and when it names one that is here: a
 * file missing there was deleted, and a copy of it in another folder is not that file.
 */
export function packageRelativePath(storedPath: string): string | null {
  const stored = slashed(storedPath);
  if (!isAbsoluteAnyHost(stored)) return stored;
  const m = /^(.*?\/PackagesLocalDirectory)\/(.+)$/i.exec(stored);
  return m && !rootIsPopulatedHere(m[1]) ? m[2] : null;
}

/** Where the file of a stored path can be on this machine, best first. */
export function indexedFileCandidates(
  storedPath: string | null | undefined,
  roots: readonly string[] = indexedFileRoots(),
): string[] {
  if (!storedPath) return [];
  const relative = packageRelativePath(storedPath);
  const inRoots = relative ? roots.map(root => joinRoot(root, relative)) : [];
  // A relative path is never tried as it is: that would be below the process cwd.
  return isAbsoluteAnyHost(slashed(storedPath)) ? [storedPath, ...inRoots] : inRoots;
}

/** The file on this machine, or null when it is not here. Null is "unknown", not "deleted". */
export function findIndexedFile(storedPath: string | null | undefined, opts: IndexedFileOptions = {}): string | null {
  return indexedFileCandidates(storedPath, opts.roots).find(opts.exists ?? fs.existsSync) ?? null;
}

/** findIndexedFile for an async caller: loads the configuration first and does not block on the disk. */
export async function findIndexedFileAsync(
  storedPath: string | null | undefined,
  roots?: readonly string[],
): Promise<string | null> {
  for (const candidate of indexedFileCandidates(storedPath, roots ?? (await loadIndexedFileRoots()))) {
    try {
      await fsp.access(candidate);
      return candidate;
    } catch {
      /* next candidate */
    }
  }
  return null;
}

/**
 * findIndexedFile for a caller that opens the file or names it in a message. When the file
 * is not here, an absolute path comes back unchanged and a relative one below the first
 * packages folder, so that the error names a path the user can recognise.
 */
export function resolveIndexedFilePath(storedPath: string, opts: IndexedFileOptions = {}): string {
  if (!storedPath) return storedPath;
  const roots = opts.roots ?? indexedFileRoots();
  const found = findIndexedFile(storedPath, { ...opts, roots });
  if (found) return found;
  const stored = slashed(storedPath);
  return isAbsoluteAnyHost(stored) ? storedPath : joinRoot(roots[0] ?? FALLBACK_PACKAGES_ROOT, stored);
}
