/**
 * What the configured model may reference, read from its descriptor. Shared by
 * resolve_references and the label search.
 */

import { getModelVisibility, packagesRootFromPath, type ModelVisibility } from '../metadata/modelDescriptor.js';
import { getConfigManager } from './configManager.js';

/**
 * Descriptor visibility oracle for the configured target model, or undefined.
 * Resolution stays limited to values already in the loaded configuration: this
 * runs on every resolve_references call, and ConfigManager's drive-probing
 * discovery would be exactly the blocking scan that gets the server killed.
 */
export function resolverModelVisibility(): ModelVisibility | undefined {
  try {
    const config = getConfigManager();
    const ctx = config.getContext();
    const model = (ctx?.modelName ?? process.env.D365FO_MODEL_NAME ?? '').trim();
    if (!model) return undefined;
    // The configured roots are taken as they are: a UDE's are not named PackagesLocalDirectory.
    const roots = [packagesRootFromPath(ctx?.packagePath), packagesRootFromPath(ctx?.workspacePath), ctx?.packagePath, config.getLoadedCustomPackagesPath?.()];
    for (const root of new Set(roots)) {
      const visibility = root ? getModelVisibility(root, model) : null;
      if (visibility) return visibility;
    }
    return undefined;
  } catch {
    return undefined;
  }
}
