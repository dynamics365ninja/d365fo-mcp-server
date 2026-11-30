/**
 * The folders the TFVC tool may act on.
 *
 * PackagesLocalDirectory is usually mapped as a whole, Microsoft packages included, and often has
 * no .tfignore: a recursive add or check-in at its root would pend hundreds of Microsoft files.
 * So every path must sit inside the active model's folder, its descriptor, the active project's
 * folder or a configured extra folder; anything else is refused.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { findModel, isMicrosoftModel, scanDescriptors, type ModelInventory } from '../../../metadata/modelInventory.js';
import { isFileUnderRoot } from '../../../utils/pathContainment.js';

export interface ScopeRoot {
  path: string;
  kind: 'model' | 'descriptor' | 'project' | 'extra';
  /** A single file (the descriptor), not a folder. */
  file?: boolean;
}

export interface TfvcScope {
  roots: ScopeRoot[];
  model?: string;
  packagesRoot?: string;
  notes: string[];
}

export interface ScopeInputs {
  modelName?: string | null;
  projectPath?: string | null;
  packageRoots: Array<string | null | undefined>;
  extraPaths: string[];
}

/** Normalised for comparison: Windows separators, no trailing separator, lower case. */
export function normalizeWindowsPath(p: string): string {
  return path.win32.normalize(p.trim()).replace(/[\\/]+$/, '').toLowerCase();
}

export function isAbsoluteWindowsPath(p: string): boolean {
  return /^(?:[A-Za-z]:[\\/]|\\\\[^\\/]+[\\/])/.test(p);
}

/**
 * Is `p` the root itself or below it? The same lexical-or-realpath rule the write path uses
 * (`..` cannot climb out, and a symlinked model folder matches under either spelling).
 */
export function isWithin(p: string, root: ScopeRoot): boolean {
  return isListedWithin(p, root) || (!root.file && isFileUnderRoot(p, root.path));
}

/** The same, by the paths as written. */
function isListedWithin(p: string, root: ScopeRoot): boolean {
  const target = normalizeWindowsPath(p);
  const base = normalizeWindowsPath(root.path);
  return root.file ? target === base : startsWith(target, base);
}

/** Both already normalised: is `target` the folder `base` or below it? */
const startsWith = (target: string, base: string) => target === base || target.startsWith(`${base}\\`);

/** A folder as given and, when it is a link, as resolved; normalised. */
function spellings(folder: string): string[] {
  const given = normalizeWindowsPath(folder);
  try {
    const real = normalizeWindowsPath(fs.realpathSync(folder));
    return real === given ? [given] : [given, real];
  } catch {
    return [given];
  }
}

export function inScope(p: string, scope: TfvcScope): boolean {
  // Every root as written before any root on disk: a status can list thousands of files, and
  // resolving links for each root that does not hold a file costs about a millisecond.
  return scope.roots.some(r => isListedWithin(p, r)) || scope.roots.some(r => isWithin(p, r));
}

export function buildScope(inputs: ScopeInputs, inventory: ModelInventory = scanDescriptors(inputs.packageRoots)): TfvcScope {
  const roots: ScopeRoot[] = [];
  const notes: string[] = [];
  let model: string | undefined;
  if (inputs.modelName) {
    const entry = findModel(inventory, inputs.modelName);
    if (!entry) notes.push(`The active model ${inputs.modelName} has no descriptor under the package roots; its folder is not in scope.`);
    else if (isMicrosoftModel(entry)) notes.push(`The active model ${entry.name} is a Microsoft model; it is never in scope.`);
    else {
      model = entry.name;
      roots.push({ path: entry.modelFolder, kind: 'model' }, { path: entry.descriptorPath, kind: 'descriptor', file: true });
    }
  } else {
    notes.push('No active model: only the project folder and the configured extra folders are in scope.');
  }
  if (inputs.projectPath) roots.push({ path: path.win32.dirname(inputs.projectPath), kind: 'project' });
  for (const extra of inputs.extraPaths) {
    if (!isAbsoluteWindowsPath(extra)) { notes.push(`Ignored extra folder ${extra}: not an absolute path.`); continue; }
    roots.push({ path: extra, kind: 'extra' });
  }
  const packagesRoot = inventory.roots[0];
  // The model folder and descriptor come from a custom model; the others are whatever was
  // detected or configured, and a folder that is too wide would defeat the point.
  const kept = roots.filter(r => {
    if (r.kind === 'model' || r.kind === 'descriptor') return true;
    const reason = refusedRoot(r.path, inventory);
    if (reason) notes.push(`Ignored ${r.path}: ${reason}.`);
    return !reason;
  });
  return { roots: kept, ...(model ? { model } : {}), ...(packagesRoot ? { packagesRoot } : {}), notes };
}

export interface PathCheck { accepted: string[]; refused: Array<{ path: string; reason: string }> }

/**
 * Why a folder cannot be a scope root, or undefined when it can. A configured or detected folder
 * must not reach what the scope exists to protect: a drive, a packages root or a folder above it,
 * a Microsoft model or a folder holding one, or a package that only has Microsoft models.
 */
function refusedRoot(root: string, inventory: ModelInventory): string | undefined {
  const forms = spellings(root);
  if (forms.some(f => /^[a-z]:$/.test(f))) return 'a packages root or drive root cannot be in scope';
  const packagesRoots = inventory.roots.flatMap(spellings);
  if (packagesRoots.some(r => forms.some(f => startsWith(r, f)))) {
    return 'a packages root or drive root cannot be in scope, nor a folder above a packages root';
  }
  const customPackages = new Set(inventory.models.filter(m => !isMicrosoftModel(m)).map(m => m.packageName.toLowerCase()));
  for (const m of inventory.models.filter(isMicrosoftModel)) {
    const model = normalizeWindowsPath(m.modelFolder);
    const microsoftOnly = !customPackages.has(m.packageName.toLowerCase());
    const pkg = normalizeWindowsPath(path.win32.join(m.root, m.packageName));
    if (forms.some(f => startsWith(model, f) || startsWith(f, model) || (microsoftOnly && startsWith(f, pkg)))) {
      return `it reaches the Microsoft model ${m.name}`;
    }
  }
  return undefined;
}

/**
 * Explicit paths for add/delete/undo/diff/checkin: absolute, files only, no TF wildcards or
 * version specs, and inside the scope. `scope` null is for the read-only actions (diff with a
 * version, history, view), which may read any mapped file.
 */
export function checkPaths(paths: string[], scope: TfvcScope | null, isDirectory: (p: string) => boolean = defaultIsDirectory): PathCheck {
  const accepted: string[] = [];
  const refused: PathCheck['refused'] = [];
  const seen = new Set<string>();
  for (const raw of paths) {
    const p = raw.trim();
    if (!isAbsoluteWindowsPath(p)) { refused.push({ path: raw, reason: 'not an absolute local path' }); continue; }
    if (/[*?;]/.test(p)) { refused.push({ path: raw, reason: 'wildcards (* ?) and version specs (;) are not accepted' }); continue; }
    // Reading is open to any mapped file, but a local workspace is never on a share, and merely
    // looking at \\host\share would send the user's Windows credentials to that host.
    if (!scope && /^[\\/]{2}/.test(p)) { refused.push({ path: raw, reason: 'a network path' }); continue; }
    if (scope && !inScope(p, scope)) { refused.push({ path: raw, reason: 'outside the active model, its descriptor, the active project folder and the configured extra folders' }); continue; }
    if (isDirectory(p)) { refused.push({ path: raw, reason: 'a folder; pass the files' }); continue; }
    const key = normalizeWindowsPath(p);
    if (seen.has(key)) continue;
    seen.add(key);
    accepted.push(path.win32.normalize(p));
  }
  return { accepted, refused };
}

function defaultIsDirectory(p: string): boolean {
  try { return fs.statSync(p).isDirectory(); } catch { return false; }
}

/**
 * A suggested .tfignore for the packages root: every package whose models are all Microsoft's,
 * plus the build output of the custom packages. Never written by the tool — the user reviews it
 * and adds it to source control.
 *
 * A package with no descriptor is usually a binary ISV package, and those are often IN source
 * control: ignoring one would hide the new files of its next update. They are listed commented
 * out, for the user to decide.
 */
export function suggestTfignore(inventory: ModelInventory): {
  content: string; customPackages: string[]; ignoredPackages: number; packagesToReview: string[];
} {
  const custom = new Set<string>();
  const described = new Set<string>();
  for (const m of inventory.models) {
    described.add(m.packageName.toLowerCase());
    if (!isMicrosoftModel(m)) custom.add(m.packageName.toLowerCase());
  }
  // `$tf` is the hidden metadata folder of a TFVC local workspace, not a package; TFVC never pends it.
  const packages = [...inventory.packages.values()].filter(p => p.toLowerCase() !== '$tf').sort((a, b) => a.localeCompare(b));
  const customPackages = packages.filter(p => custom.has(p.toLowerCase()));
  const ignored = packages.filter(p => described.has(p.toLowerCase()) && !custom.has(p.toLowerCase()));
  const toReview = packages.filter(p => !described.has(p.toLowerCase()));
  const lines = [
    '# .tfignore for PackagesLocalDirectory — generated by the d365fo-mcp tfvc tool; review before adding it.',
    '# Packages whose models are all Microsoft\'s:',
    ...ignored.map(p => `\\${p}`),
    '# Build output of the custom packages:',
    ...customPackages.flatMap(p => [`\\${p}\\bin`, `\\${p}\\XppMetadata`]),
    ...(toReview.length ? [
      '# Packages without a descriptor (usually binary ISV packages). Uncomment only the ones that are',
      '# NOT in source control: ignoring a tracked package hides the new files of its next update.',
      ...toReview.map(p => `# \\${p}`),
    ] : []),
    '',
  ];
  return { content: lines.join('\r\n'), customPackages, ignoredPackages: ignored.length, packagesToReview: toReview };
}
