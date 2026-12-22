/**
 * The read-only metadata roots (environment.additionalMetadataPaths) as build references.
 *
 * xppc resolves a referenced module from its COMPILED package (`<root>\<Package>\bin`). Source
 * alone is not enough: a referenced repository that was never built makes every type in it
 * "does not exist", which reads as broken source. Verified with xppc 7.0.8358.21: a compiled copy
 * in any reference folder is enough, whatever the order, XppMetadata is not needed, and nothing
 * is written there. A folder that does not exist makes xppc exit with -1 and no diagnostic.
 */

import path from 'path';
import { access, readdir, readFile } from 'fs/promises';
import { parseModuleReferences } from '../../metadata/modelDescriptor.js';
import { additionalMetadataRoots, readOnlyPathRefusal } from '../../utils/additionalMetadataPaths.js';
import { readOnlyModelRefusal } from '../../utils/metadataRoots.js';

const exists = (p: string) => access(p).then(() => true, () => false);

async function firstWhere(roots: string[], test: (root: string) => Promise<boolean>): Promise<string | null> {
  for (const root of roots) if (await test(root)) return root;
  return null;
}

/** The additional roots that exist. */
export async function readOnlyReferenceFolders(): Promise<string[]> {
  const found: string[] = [];
  for (const root of additionalMetadataRoots()) if (await exists(root)) found.push(root);
  return found;
}

/** Why `modelName` must not be built, or null. Its output would land in a read-only root, or beside no source. */
export async function readOnlyBuildRefusal(modelName: string, customPackagesPath: string): Promise<string | null> {
  const refusal = readOnlyPathRefusal(path.join(customPackagesPath, modelName)) ?? await readOnlyModelRefusal(modelName);
  return refusal && `Cannot build ${modelName}: a build writes into the package folder.\n${refusal}\n` +
    `To compile it, build it from its own workspace, where its repository is the writable one.`;
}

export interface UncompiledReference { packageName: string; root: string }

async function referencesOf(root: string, packageName: string): Promise<string[]> {
  const dir = path.join(root, packageName, 'Descriptor');
  const files = (await readdir(dir).catch(() => [] as string[])).filter(f => f.toLowerCase().endsWith('.xml'));
  const lists = await Promise.all(files.map(f => readFile(path.join(dir, f), 'utf-8').then(parseModuleReferences, () => [])));
  return lists.flat();
}

/**
 * The packages `modelName` references, directly or through another one, that have source in a
 * read-only root and a compiled assembly in none of the folders xppc reads.
 */
export async function uncompiledReferences(
  modelName: string, customPackagesPath: string, otherFolders: string[],
): Promise<UncompiledReference[]> {
  const readOnly = await readOnlyReferenceFolders();
  if (readOnly.length === 0) return [];
  const all = [customPackagesPath, ...readOnly, ...otherFolders];
  const result: UncompiledReference[] = [];
  const seen = new Set([modelName.toLowerCase()]);
  const queue = await referencesOf(customPackagesPath, modelName);
  for (let name = queue.shift(); name !== undefined; name = queue.shift()) {
    const packageName = name;
    if (seen.has(packageName.toLowerCase())) continue;
    seen.add(packageName.toLowerCase());
    const root = await firstWhere(readOnly, r => exists(path.join(r, packageName, 'Descriptor')));
    if (!root) continue; // the writable root's or Microsoft's: not this check's subject
    queue.push(...await referencesOf(root, packageName));
    const compiled = await firstWhere(all, r => exists(path.join(r, packageName, 'bin', `Dynamics.AX.${packageName}.dll`)));
    if (!compiled) result.push({ packageName, root });
  }
  return result;
}

export function describeUncompiledReferences(missing: UncompiledReference[]): string {
  return [
    '⚠️ Referenced packages without a compiled assembly:',
    ...missing.map(m => `  - ${m.packageName} (source only in ${m.root})`),
    'xppc reads a referenced package from its bin folder, not from its source, so "does not exist" errors for',
    'types of these packages come from that and not from your code. Build them in their own workspace first, or',
    'add a folder that holds them compiled to environment.additionalMetadataPaths.',
  ].join('\n');
}
