/**
 * `d365fo-mcp config tfvc`: the token is asked right after enabling the tool (hidden input, in
 * askSetting's secret branch), and nothing more is asked when the tool stays off.
 */
import { afterEach, expect, it, vi } from 'vitest';

const { asked, answers } = vi.hoisted(() => ({ asked: [] as string[], answers: new Map<string, unknown>() }));
vi.mock('../../src/cli/settingsPrompt.js', () => ({
  askSetting: vi.fn(async (_store: unknown, setting: { path: string }) => { asked.push(setting.path); return answers.get(setting.path); }),
  askSettings: vi.fn(async (_store: unknown, settings: Array<{ path: string }>) => { asked.push(...settings.map(s => s.path)); }),
}));
vi.mock('../../src/cli/ui.js', () => ({ p: { log: { info: vi.fn() } } }));
const { configureTfvc } = await import('../../src/cli/tfvcSetup.js');
const { settingByPath } = await import('../../src/config/settings.js');

afterEach(() => { asked.length = 0; answers.clear(); });

it('asks for the Azure DevOps token right after enabling the tool, then the rest', async () => {
  answers.set('tfvc.enabled', true);
  await configureTfvc({} as never);
  expect(asked).toEqual(['tfvc.enabled', 'tfvc.pat', 'tfvc.tfPath', 'tfvc.collectionUrl', 'tfvc.extraPaths', 'tfvc.resolveState', 'tfvc.timeoutSeconds']);
});

it('asks nothing else when the tool stays off', async () => {
  answers.set('tfvc.enabled', false);
  await configureTfvc({} as never);
  expect(asked).toEqual(['tfvc.enabled']);
});

it('stores the token as a secret (hidden input, config/secrets.json)', () => {
  expect(settingByPath('tfvc.pat')).toMatchObject({ tier: 'secret', env: 'AZURE_DEVOPS_PAT' });
});
