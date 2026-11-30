/**
 * `d365fo-mcp config tfvc` — the TFVC section, asked in the order that matters: whether to publish
 * the tool, then the Azure DevOps token (hidden input), then the rest.
 *
 * The token is what decides whether the tool reaches Azure DevOps. Without one it stays local:
 * status, add, delete, undo and the diff of pending changes work offline in a local workspace;
 * check-in, work items, history and older versions need the server.
 */
import { settingByPath } from '../config/settings.js';
import { askSetting, askSettings } from './settingsPrompt.js';
import type { SettingsStore } from './settingsStore.js';
import { p } from './ui.js';

export async function configureTfvc(store: SettingsStore): Promise<void> {
  const enabled = await askSetting(store, settingByPath('tfvc.enabled')!);
  if (enabled !== true) return;
  p.log.info(
    'Azure DevOps access: paste a personal access token (the input is hidden; it is saved in config/secrets.json).\n' +
    'Create it for this organization only (not "All accessible organizations"), with Code (Read & write) and Work Items (Read & write).\n' +
    'Leave it empty to keep the tool local: status, add, delete, undo and the diff of pending changes still work;\n' +
    'check-in, work items, history and older versions then need credentials already cached on this VM.',
  );
  await askSetting(store, settingByPath('tfvc.pat')!);
  await askSettings(store, ['tfvc.tfPath', 'tfvc.collectionUrl', 'tfvc.extraPaths', 'tfvc.resolveState', 'tfvc.timeoutSeconds']
    .map(path => settingByPath(path)!));
}
