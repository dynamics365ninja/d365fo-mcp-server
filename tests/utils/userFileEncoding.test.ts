/**
 * H-058: files saved by Windows PowerShell 5.1. `Set-Content -Encoding utf8` writes a byte
 * order mark, `>` writes UTF-16, and `>>` appends UTF-16 to a UTF-8 file.
 */
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveConfigFiles } from '../../src/config/configFile';
import { readEnvValue } from '../../src/cli/envFile';
import { openStore, unreadableConfigRefusal } from '../../src/cli/settingsStore';
import { listXppConfigs } from '../../src/cli/xppConfig';
import { XppConfigProvider } from '../../src/utils/xppConfigProvider';
import type { getConfigManager } from '../../src/utils/configManager';
import { updateListSetting } from '../../src/utils/envListSetting';

const utf16 = (text: string) => Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]);
const ENCODINGS: Array<[string, (text: string) => Buffer]> = [
  ['UTF-8', text => Buffer.from(text)],
  ['UTF-8 with a byte order mark', text => Buffer.from('\uFEFF' + text)],
  ['UTF-16', utf16],
];

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(join(os.tmpdir(), 'user-file-encoding-')); });
afterEach(() => { vi.unstubAllEnvs(); fs.rmSync(dir, { recursive: true, force: true }); });

/** What loadEnv() makes of the folder, in a process of its own: it projects onto process.env. */
function loadEnvIn(folder: string) {
  const script = join(folder, 'probe.mts');
  const url = new URL('../../src/utils/loadEnv.ts', import.meta.url).href;
  fs.writeFileSync(script, `import { loadEnv, unreadableConfigFiles } from ${JSON.stringify(url)};
loadEnv(import.meta.url);
console.log(JSON.stringify({ models: process.env.CUSTOM_MODELS, unreadable: unreadableConfigFiles() }));`);
  const env: NodeJS.ProcessEnv = { ...process.env, ENV_FILE: join(folder, '.env') };
  delete env.CUSTOM_MODELS;
  delete env.D365FO_CONFIG;
  const run = spawnSync(process.execPath, ['--import', 'tsx', script], { env, encoding: 'utf8', cwd: resolve(__dirname, '../..') });
  expect(run.stderr).not.toContain('Error:');
  return { ...JSON.parse(run.stdout.trim().split('\n').pop()!), stderr: run.stderr };
}

describe.each(ENCODINGS)('a file saved as %s', (_name, encode) => {
  it('is read as configuration and secrets', () => {
    fs.writeFileSync(join(dir, 'd365fo-mcp.json'), encode('{"models":{"custom":["ContosoExt"]}}'));
    fs.writeFileSync(join(dir, 'secrets.json'), encode('{"a":1}'));
    const files = resolveConfigFiles(dir, { allowEnvOverride: false });
    expect(files.unreadable).toEqual([]);
    expect(files.config).toEqual({ models: { custom: ['ContosoExt'] } });
    expect(files.secrets).toEqual({ a: 1 });
  });

  it('is read as .env, by the server and by the CLI', () => {
    fs.writeFileSync(join(dir, '.env'), encode('CUSTOM_MODELS=ContosoExt\r\nOTHER=1\r\n'));
    expect(loadEnvIn(dir)).toMatchObject({ models: 'ContosoExt', unreadable: [] });
    expect(readEnvValue(join(dir, '.env'), 'CUSTOM_MODELS')).toBe('ContosoExt');
  }, 60_000);

  it('keeps its other lines when the server edits the .env', async () => {
    vi.stubEnv('CUSTOM_MODELS', 'ContosoExt');
    const envPath = join(dir, '.env');
    fs.writeFileSync(envPath, encode('CUSTOM_MODELS=ContosoExt\nOTHER=1\n'));
    await updateListSetting({ envPath, ownedByRealEnv: () => false }, 'CUSTOM_MODELS', { add: 'ContosoCore' });
    expect(fs.readFileSync(envPath, 'utf8')).toBe('CUSTOM_MODELS=ContosoExt,ContosoCore\nOTHER=1\n');
  });

  it('is read as .mcp.json', async () => {
    const file = join(dir, '.mcp.json');
    fs.writeFileSync(file, encode('{"servers":{"context":{"modelName":"ContosoExt"}}}'));
    vi.resetModules();
    const fresh: { getConfigManager: typeof getConfigManager } = await import('../../src/utils/configManager');
    expect(await fresh.getConfigManager(file).load()).toEqual({ servers: { context: { modelName: 'ContosoExt' } } });
  });

  it('is read as an XPP config', async () => {
    const configs = join(dir, 'Microsoft', 'Dynamics365', 'XPPConfig');
    fs.mkdirSync(configs, { recursive: true });
    fs.writeFileSync(join(configs, 'contoso___10.0.1.json'), encode('{"ModelStoreFolder":"C:\\\\a","FrameworkDirectory":"C:\\\\b"}'));
    vi.stubEnv('LOCALAPPDATA', dir);
    expect(listXppConfigs()[0].modelStoreFolder).toBe('C:\\a');
    expect((await new XppConfigProvider().listConfigs())[0]?.microsoftPackagesPath).toBe('C:\\b');
  });
});

const MIXED: Array<[string, Buffer]> = [
  ['UTF-8 with UTF-16 lines appended', Buffer.concat([Buffer.from('OTHER=1\r\n'), Buffer.from('CUSTOM_MODELS=ContosoExt\r\n', 'utf16le')])],
  ['UTF-16 with plain lines appended', Buffer.concat([utf16('OTHER=1\r\n'), Buffer.from('CUSTOM_MODELS=ContosoExt\r\n')])],
];
describe.each(MIXED)('a .env in %s', (_name, bytes) => {
  it('is reported, not half read', () => {
    fs.writeFileSync(join(dir, '.env'), bytes);
    const { unreadable, stderr } = loadEnvIn(dir);
    expect(unreadable).toEqual([{ file: join(dir, '.env'), error: expect.stringContaining('save the file as UTF-8') }]);
    expect(stderr).toContain('save the file as UTF-8');
    expect(unreadableConfigRefusal(openStore(dir, join(dir, '.env')))).toContain('save the file as UTF-8');
  }, 60_000);

  it('is not rewritten by an edit', async () => {
    vi.stubEnv('CUSTOM_MODELS', 'ContosoExt');
    const envPath = join(dir, '.env');
    fs.writeFileSync(envPath, bytes);
    const r = await updateListSetting({ envPath, ownedByRealEnv: () => false }, 'CUSTOM_MODELS', { add: 'ContosoCore' });
    expect(r).toMatchObject({ persisted: false, note: expect.stringContaining('save the file as UTF-8') });
    expect(fs.readFileSync(envPath).equals(bytes)).toBe(true);
  });
});
