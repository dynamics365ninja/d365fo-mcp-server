/**
 * environment.additionalMetadataPaths as a list, and the path check on it. Without
 * imports from the config layer, so ConfigManager and the file writer can use it too.
 *
 * Read from the environment on every call: every setting lands there, and the build
 * scripts have no ConfigManager.
 */

import { lexicalNorm, realNorm, startsUnder } from './pathForms.js';

/** Separates the folders in D365FO_ADDITIONAL_METADATA_PATHS, as in PATH on Windows. */
export const PATH_LIST_SEPARATOR = ';';

/** Split a path list. A comma is legal in a folder name, so it does not separate. */
export function splitPathList(raw: string | undefined): string[] {
  return (raw ?? '').split(PATH_LIST_SEPARATOR).map(s => s.trim().replace(/^"(.*)"$/, '$1')).filter(Boolean);
}

export function sameRoot(a: string, b: string): boolean {
  return lexicalNorm(a).toLowerCase() === lexicalNorm(b).toLowerCase();
}

/** The additional read-only metadata roots, in configured order, without repeats. */
export function additionalMetadataRoots(): string[] {
  const listed = splitPathList(process.env.D365FO_ADDITIONAL_METADATA_PATHS);
  return listed.filter((r, i) => listed.findIndex(o => sameRoot(o, r)) === i);
}

const SETTING = 'environment.additionalMetadataPaths (D365FO_ADDITIONAL_METADATA_PATHS)';

/**
 * The read-only root `filePath` lies in, or null. Compared in both path forms on both
 * sides, so a junction that leads into a read-only root does not get around it.
 */
export function readOnlyRootOf(filePath: string): string | null {
  const roots = additionalMetadataRoots();
  if (roots.length === 0 || !filePath) return null;
  const forms = [lexicalNorm(filePath), realNorm(filePath)].filter(Boolean);
  return roots.find(root => {
    const rootForms = [lexicalNorm(root), realNorm(root)].filter(Boolean);
    return forms.some(f => rootForms.some(r => startsUnder(f, r)));
  }) ?? null;
}

/** The one refusal text, so every writer says the same. */
export function readOnlyRefusalText(subject: string, root: string): string {
  return (
    `${subject} is in a read-only metadata root:\n` +
    `  ${root}\n` +
    `That folder is listed in ${SETTING}, so its models are read and never written. ` +
    `packagePath and the cross-model write settings do not change that.\n` +
    `To change its behaviour, create an extension in your own model.`
  );
}

/** Why `filePath` must not be written, or null when it is in no read-only root. */
export function readOnlyPathRefusal(filePath: string): string | null {
  const root = readOnlyRootOf(filePath);
  return root ? readOnlyRefusalText(`"${filePath}"`, root) : null;
}
