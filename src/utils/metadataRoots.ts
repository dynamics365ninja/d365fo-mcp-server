/**
 * The metadata roots beyond the writable one and Microsoft's.
 *
 * environment.additionalMetadataPaths (D365FO_ADDITIONAL_METADATA_PATHS) lists folders
 * that hold other teams' models, e.g. a foundation repo and a regional repo. They are
 * indexed and read like the writable root, and never written to.
 *
 * Order everywhere: writable root, additional roots as listed, Microsoft packages. The
 * first root that holds a package wins, as in the metadata API's own disk provider.
 */

import { existsSync } from 'fs';
import { getConfigManager } from './configManager.js';
import { getCustomModels, isCustomModel } from './modelClassifier.js';
import { PackageResolver } from './packageResolver.js';
import {
  additionalMetadataRoots, readOnlyPathRefusal, readOnlyRefusalText, readOnlyRootOf, sameRoot,
} from './additionalMetadataPaths.js';

async function holdsModel(roots: string[], name: string): Promise<string | null> {
  for (const root of roots) {
    if (!existsSync(root)) continue;
    const resolver = new PackageResolver([root]);
    if (await resolver.resolve(name).catch(() => null)) return root;
    if ((await resolver.modelsOfPackage(name).catch(() => [])).length > 0) return root;
  }
  return null;
}

/**
 * Why nothing may be written for `modelName` (a model or a package name), or null.
 *
 * For the writers that derive a path from a model name. They look the model up in the
 * writable and Microsoft roots only, so a model of a read-only root counts as unknown
 * there, and the write would start a second `<model>\<model>` folder in the writable root.
 * A model the writable root (or `packagePath`) holds too is written there.
 */
export async function readOnlyModelRefusal(
  modelName: string | null | undefined,
  packagePath?: string,
): Promise<string | null> {
  const additional = additionalMetadataRoots();
  const name = modelName?.trim();
  if (additional.length === 0 || !name) return null;
  const cfg = getConfigManager();
  const custom = await cfg.getCustomPackagesPath?.().catch(() => null);
  const writable = [packagePath, custom || cfg.getPackagePath?.()]
    .filter((r): r is string => !!r && !readOnlyRootOf(r));
  if (await holdsModel(writable, name)) return null;
  const root = await holdsModel(additional, name);
  return root ? readOnlyRefusalText(`Model "${name}"`, root) : null;
}

/**
 * The check for a writer that has both: `target` is where it would write, `modelName`
 * whose file it means to write.
 */
export async function readOnlyWriteRefusal(
  target: string,
  modelName: string | null | undefined,
  packagePath?: string,
): Promise<string | null> {
  return readOnlyPathRefusal(target) ?? readOnlyModelRefusal(modelName, packagePath);
}

/** Which folders the index scripts scan, in order, and how their models classify. */
export interface ScanPlan {
  roots: string[];
  /** UDE: every model here is custom, every model under another root is not. */
  customRoot: string | null;
  /** Roots whose models are custom because of where they are, beside `customRoot`. */
  customByLocation: string[];
}

/**
 * The scan plan for extraction and label indexing.
 *
 * With no additional root this is exactly what the scripts always scanned: the two XPP
 * config roots on UDE, else the packages path alone. With one, the configured writable
 * root is scanned too, because leaving out the one repo the user edits while indexing the
 * read-only ones would be worse than either.
 */
export function metadataScanPlan(
  xpp: { customPackagesPath: string; microsoftPackagesPath: string } | null,
  packagesPath: string,
): ScanPlan {
  const additional = additionalMetadataRoots();
  if (additional.length === 0) {
    return xpp
      ? { roots: [xpp.customPackagesPath, xpp.microsoftPackagesPath], customRoot: xpp.customPackagesPath, customByLocation: [] }
      : { roots: [packagesPath], customRoot: null, customByLocation: [] };
  }
  const configured = process.env.D365FO_CUSTOM_PACKAGES_PATH?.trim() || null;
  const last = xpp ? xpp.microsoftPackagesPath : packagesPath;
  const custom = configured ?? xpp?.customPackagesPath ?? null;
  const separateCustom = custom && !sameRoot(custom, last) ? custom : null;
  // Without a writable root of its own, the packages path is the one written to: it goes first.
  const ordered = separateCustom ? [separateCustom, ...additional, last] : [last, ...additional];
  const roots = ordered.filter((r, i) => ordered.findIndex(o => sameRoot(o, r)) === i);
  return {
    roots,
    customRoot: xpp ? separateCustom ?? xpp.customPackagesPath : null,
    customByLocation: roots.filter(r => !sameRoot(r, last)),
  };
}

/** `roots` without additional roots that are not on disk; `warn` is called for each. */
export function withoutMissingAdditionalRoots(roots: string[], warn: (root: string) => void): string[] {
  const additional = additionalMetadataRoots();
  return roots.filter(root => {
    if (existsSync(root) || !additional.some(a => sameRoot(a, root))) return true;
    warn(root);
    return false;
  });
}

/**
 * For label indexing across roots: the packages seen so far, so the first root that holds
 * one wins, as in extraction. Undefined without additional roots, which keeps the old pass.
 */
export function packageClaims(): Set<string> | undefined {
  return additionalMetadataRoots().length > 0 ? new Set<string>() : undefined;
}

/**
 * The label filter for a root whose models are custom by location, or undefined where the
 * caller's own name-based filter applies. CUSTOM_MODELS still narrows, as in extraction.
 */
export function labelFilterForRoot(
  plan: ScanPlan,
  root: string,
  mode: string,
): ((modelName: string) => boolean) | undefined {
  if (!plan.customByLocation.includes(root)) return undefined;
  if (mode === 'standard') return () => false;
  if (mode === 'custom') return getCustomModels().length > 0 ? isCustomModel : () => true;
  return undefined;
}
