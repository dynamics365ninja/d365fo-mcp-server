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

/** Is `p` the root itself or below it? Lexical, after normalisation (so `..` cannot climb out). */
export function isWithin(p: string, root: ScopeRoot): boolean {
  const target = normalizeWindowsPath(p);
  const base = normalizeWindowsPath(root.path);
  if (target === base) return true;
  return !root.file && target.startsWith(`${base}\\`);
}

export function inScope(p: string, scope: TfvcScope): boolean {
  return scope.roots.some(r => isWithin(p, r));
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
  if (inputs.projectPath) roots.push({ path: path.dirname(inputs.projectPath), kind: 'project' });
  for (const extra of inputs.extraPaths) {
    if (!isAbsoluteWindowsPath(extra)) { notes.push(`Ignored extra folder ${extra}: not an absolute path.`); continue; }
    roots.push({ path: extra, kind: 'extra' });
  }
  const packagesRoot = inventory.roots[0];
  // A configured extra folder that is a whole packages root would defeat the point.
  const tooWide = new Set(inventory.roots.map(normalizeWindowsPath));
  const kept = roots.filter(r => {
    const wide = tooWide.has(normalizeWindowsPath(r.path)) || /^[a-z]:$/.test(normalizeWindowsPath(r.path));
    if (wide) notes.push(`Ignored ${r.path}: a packages root or drive root cannot be in scope.`);
    return !wide;
  });
  return { roots: kept, ...(model ? { model } : {}), ...(packagesRoot ? { packagesRoot } : {}), notes };
}

export interface PathCheck { accepted: string[]; refused: Array<{ path: string; reason: string }> }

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
