/**
 * Locating Visual Studio installations and the extensions installed in them. VSIX extensions
 * live one level below `Common7\IDE\Extensions`, in a folder with a random name, so an
 * extension is recognised by a file it ships.
 */
import { execFile } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/**
 * SQL Server Management Studio 21+ is a Visual Studio based product that vswhere lists too, even
 * before Visual Studio. It has no F&O tools, and its TF.exe does not see Visual Studio's workspaces.
 */
const SSMS_PRODUCT_ID = 'Microsoft.VisualStudio.Product.Ssms';

/** Installation folders from `vswhere -format json`, in its order, without Management Studio. */
export function parseVswhereOutput(json: string): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return (parsed as Array<{ installationPath?: unknown; productId?: unknown }>)
    .filter(i => i.productId !== SSMS_PRODUCT_ID)
    .map(i => i.installationPath)
    .filter((p): p is string => typeof p === 'string' && /^[A-Za-z]:\\/.test(p));
}

/** Folders were named by the product year up to Visual Studio 2022, by the major version since. */
const YEAR_TO_MAJOR: Record<string, number> = { 2010: 10, 2012: 11, 2013: 12, 2015: 14, 2017: 15, 2019: 16, 2022: 17 };

/** The major version behind a folder name such as "18", "2022" or "Visual Studio 18"; undefined for other names. */
export function visualStudioMajor(folderName: string): number | undefined {
  const version = /^(?:Visual Studio )?(\d+)$/i.exec(folderName)?.[1];
  if (!version) return undefined;
  // An unknown year must not pass for a version far newer than any other.
  return YEAR_TO_MAJOR[version] ?? (version.length < 4 ? Number(version) : undefined);
}

/** Version folders directly under `parent`, newest version first; none when it cannot be read. */
export function visualStudioVersionFolders(parent: string, minMajor = 0): string[] {
  let names: string[];
  try {
    names = readdirSync(parent);
  } catch {
    return [];
  }
  return names
    .map(name => ({ name, major: visualStudioMajor(name) ?? -1 }))
    .filter(v => v.major >= minMajor)
    .sort((a, b) => b.major - a.major)
    .map(v => path.join(parent, v.name));
}

/** `<Program Files>\Microsoft Visual Studio\<version>\<edition>` of any version, newest first. */
function standardInstallations(programFiles: string[]): string[] {
  return programFiles
    .flatMap(root => visualStudioVersionFolders(path.join(root, 'Microsoft Visual Studio')))
    .sort((a, b) => visualStudioMajor(path.basename(b))! - visualStudioMajor(path.basename(a))!)
    .flatMap(version => {
      try {
        return readdirSync(version).map(edition => path.join(version, edition));
      } catch {
        return [];
      }
    })
    .filter(dir => existsSync(path.join(dir, 'Common7', 'IDE')));
}

/**
 * Visual Studio installation folders, newest version first: every instance vswhere knows (previews
 * and any edition included), then the standard folders. SQL Server Management Studio is left out.
 */
export async function visualStudioInstallations(): Promise<string[]> {
  const programFiles = process.env.ProgramFiles ?? 'C:\\Program Files';
  const programFilesX86 = process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)';
  const vswhere = path.join(programFilesX86, 'Microsoft Visual Studio', 'Installer', 'vswhere.exe');
  let known: string[] = [];
  if (existsSync(vswhere)) {
    try {
      const { stdout } = await execFileAsync(vswhere, ['-all', '-prerelease', '-products', '*', '-sort', '-format', 'json', '-utf8'],
        { timeout: 15_000, windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
      known = parseVswhereOutput(stdout);
    } catch { /* fall back to the standard folders */ }
  }
  const found = new Map<string, string>();
  for (const dir of [...known, ...standardInstallations([programFiles, programFilesX86])]) {
    if (!found.has(dir.toLowerCase())) found.set(dir.toLowerCase(), dir);
  }
  return [...found.values()];
}

/** Extension folders of the given installations, in installation order. */
export async function extensionFolders(installations: string[]): Promise<Array<{ install: string; dir: string }>> {
  const out: Array<{ install: string; dir: string }> = [];
  for (const install of installations) {
    const extensions = path.join(install, 'Common7', 'IDE', 'Extensions');
    let entries: string[];
    try {
      entries = await readdir(extensions);
    } catch {
      continue;
    }
    for (const entry of entries) out.push({ install, dir: path.join(extensions, entry) });
  }
  return out;
}

/** Identity Id of the Finance and Operations developer tools in their `extension.vsixmanifest`. */
export const FINANCE_OPERATIONS_EXTENSION_ID = 'DynamicsFnO.DeveloperTools';

export interface VsixIdentity { id: string; version: string }

/** `<Identity Id=… Version=…>` of a vsixmanifest; null when it has none. */
export function parseVsixIdentity(manifestXml: string): VsixIdentity | null {
  // Comments in the manifest quote a sample Identity element; skip them.
  const xml = manifestXml.replace(/<!--[\s\S]*?-->/g, '');
  const tag = /<Identity\b([^>]*)>/i.exec(xml)?.[1];
  if (!tag) return null;
  const attr = (name: string) => new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`, 'i').exec(tag)?.[1];
  const id = attr('Id');
  return id ? { id, version: attr('Version') ?? '' } : null;
}

export interface FinanceOperationsExtension {
  /** Visual Studio installation folder. */
  install: string;
  /** The extension's own folder. */
  dir: string;
  version: string;
}

/** Finance and Operations developer tools installed in the given (default: all) Visual Studio installations. */
export async function findFinanceOperationsExtensions(installations?: string[]): Promise<FinanceOperationsExtension[]> {
  const out: FinanceOperationsExtension[] = [];
  for (const { install, dir } of await extensionFolders(installations ?? await visualStudioInstallations())) {
    let manifest: string;
    try {
      manifest = await readFile(path.join(dir, 'extension.vsixmanifest'), 'utf-8');
    } catch {
      continue;
    }
    const identity = parseVsixIdentity(manifest);
    if (identity?.id === FINANCE_OPERATIONS_EXTENSION_ID) out.push({ install, dir, version: identity.version });
  }
  return out;
}

/** Compare dotted version numbers numerically ("7.0.10" > "7.0.9"); missing parts count as 0. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(n => parseInt(n, 10) || 0);
  const pb = b.split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d;
  }
  return 0;
}
