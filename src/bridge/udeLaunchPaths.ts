/**
 * UDE: where the bridge should load the platform from now.
 *
 * Only the platform moves. The server resolves its model store, its path checks and its
 * symbol index from the XPP config it started with, so the bridge — which writes into
 * `packagesPath` — must stay on that environment: a config of another environment is never
 * followed, however new it is, and `packagesPath` is always the one the child started with.
 */

import { existsSync } from 'node:fs';
import * as path from 'node:path';
import { XppConfigProvider, type XppEnvironmentConfig } from '../utils/xppConfigProvider.js';
import type { BridgeLaunchPaths } from './bridgeClient.js';

const folderKey = (p: string) => path.resolve(p).toLowerCase();

/**
 * The launch paths of the newest XPP config of the started environment (same config name
 * and model store; `pin` is XPP_CONFIG_NAME), or null to keep the current paths: no such
 * config, or its platform folder has no `bin` yet.
 */
export async function udeLaunchPaths(
  started: { config: XppEnvironmentConfig; packagesPath: string },
  pin: string | undefined,
  provider: XppConfigProvider = new XppConfigProvider(),
): Promise<BridgeLaunchPaths | null> {
  // listConfigs sorts newest first.
  const next = (await provider.listConfigs()).find(c =>
    c.configName === started.config.configName
    && (!pin || c.configName === pin || c.fullFilename === pin)
    && folderKey(c.customPackagesPath) === folderKey(started.config.customPackagesPath));
  if (!next) return null;
  const binPath = path.join(next.microsoftPackagesPath, 'bin');
  if (!existsSync(binPath)) return null;
  return {
    packagesPath: started.packagesPath,
    referencePackagesPath: next.microsoftPackagesPath,
    binPath,
  };
}
