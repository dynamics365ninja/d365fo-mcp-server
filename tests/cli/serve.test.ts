/**
 * `d365fo-mcp serve` — the stdio entry an MCP client (or the GitHub MCP
 * Registry entry, `npx d365fo-mcp serve`) spawns.
 *
 * What matters: it finds the installation `setup` configured without being
 * told (an npm-installed server looks for its config inside the package, the
 * pointer to the data directory is read only by the CLI), a client's explicit
 * choice still wins, it never prompts, and it never writes to stdout.
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import { join } from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { writeConfigFile } from '../../src/config/configFile.js';
import { resolveServeTarget, serveEnv } from '../../src/cli/commands/serve.js';
import { stdioServer } from '../../src/cli/mcpJson.js';
import { isNpxCache } from '../../src/cli/context.js';
import { openStore } from '../../src/cli/settingsStore.js';

const state = vi.hoisted(() => ({ root: '' }));

vi.mock('../../src/cli/context.js', async importOriginal => {
  const actual = await importOriginal<typeof import('../../src/cli/context.js')>();
  return {
    ...actual,
    dataRoot: () => state.root,
    // Getters, like the real ones: state.root changes between tests.
    paths: {
      ...actual.paths,
      get rootEnv() { return join(state.root, '.env'); },
      get rootConfig() { return join(state.root, 'config', 'd365fo-mcp.json'); },
      get instancesDir() { return join(state.root, 'instances'); },
    },
  };
});

const rootConfig = () => join(state.root, 'config', 'd365fo-mcp.json');

beforeEach(() => {
  state.root = fs.mkdtempSync(join(os.tmpdir(), 'd365fo-serve-'));
});

afterEach(() => {
  fs.rmSync(state.root, { recursive: true, force: true });
});

describe('serve target', () => {
  it('serves the root server when no instance is named, even with instances present (no prompt)', () => {
    writeConfigFile(join(state.root, 'instances', 'alpha', 'd365fo-mcp.json'), { server: { port: 3005 } });
    expect(resolveServeTarget(undefined).name).toBe('root');
    expect(resolveServeTarget('root').name).toBe('root');
  });

  it('serves a named instance', () => {
    writeConfigFile(join(state.root, 'instances', 'alpha', 'd365fo-mcp.json'), { server: { port: 3005 } });
    expect(resolveServeTarget('alpha').name).toBe('alpha');
  });

  it('refuses an unknown instance and lists the known ones', () => {
    writeConfigFile(join(state.root, 'instances', 'alpha', 'd365fo-mcp.json'), {});
    expect(() => resolveServeTarget('beta')).toThrow(/Instance 'beta' not found\. Available: alpha/);
  });
});

describe('serve environment', () => {
  it('points the server at the configuration setup wrote to the data directory', () => {
    writeConfigFile(rootConfig(), { server: { port: 8080 } });
    const env = serveEnv(resolveServeTarget(undefined), {});
    expect(env.D365FO_CONFIG).toBe(rootConfig());
  });

  it("points the server at an instance's configuration", () => {
    const instanceConfig = join(state.root, 'instances', 'alpha', 'd365fo-mcp.json');
    writeConfigFile(instanceConfig, {});
    expect(serveEnv(resolveServeTarget('alpha'), {}).D365FO_CONFIG).toBe(instanceConfig);
  });

  it('adds no configuration path when setup has not run, so the server reports itself unconfigured', () => {
    const env = serveEnv(resolveServeTarget(undefined), {});
    expect(env.D365FO_CONFIG).toBeUndefined();
    expect(env.ENV_FILE).toBeUndefined();
  });

  it.each([
    ['D365FO_CONFIG', { D365FO_CONFIG: 'C:\\chosen\\d365fo-mcp.json' }],
    ['ENV_FILE', { ENV_FILE: 'C:\\chosen\\.env' }],
  ])('leaves a %s the client set alone', (_name, current) => {
    writeConfigFile(rootConfig(), {});
    const env = serveEnv(resolveServeTarget(undefined), current);
    expect(env.D365FO_CONFIG).toBeUndefined();
    expect(env.ENV_FILE).toBeUndefined();
  });

  it('forces stdio both ways, whatever the config file says about HTTP', () => {
    const env = serveEnv(resolveServeTarget(undefined), {});
    expect(env.MCP_STDIO_MODE).toBe('true');
    expect(env.MCP_FORCE_HTTP).toBe('false');
  });
});

describe('serve keeps stdout for the protocol', () => {
  it('writes nothing to stdout itself', () => {
    const source = fs.readFileSync(join(__dirname, '../../src/cli/commands/serve.ts'), 'utf8');
    // clack (../ui.js) prints to stdout; so do console.log and process.stdout.
    expect(source).not.toMatch(/from '\.\.\/ui\.js'/);
    expect(source).not.toMatch(/console\.log|process\.stdout/);
  });
});

describe('.mcp.json written by setup', () => {
  it('recognises the npx cache', () => {
    expect(isNpxCache('C:\\Users\\dev\\AppData\\Local\\npm-cache\\_npx\\1a2b\\node_modules\\d365fo-mcp')).toBe(true);
    expect(isNpxCache('/home/dev/.npm/_npx/1a2b/node_modules/d365fo-mcp')).toBe(true);
    expect(isNpxCache('C:\\Users\\dev\\AppData\\Roaming\\npm\\node_modules\\d365fo-mcp')).toBe(false);
    expect(isNpxCache('C:\\src\\d365fo-mcp-server')).toBe(false);
  });

  it('launches through serve when setup ran from the npx cache, which npm may prune', () => {
    writeConfigFile(rootConfig(), {});
    const store = openStore(state.root, null);
    const entry = stdioServer(store, undefined, 'C:\\npm-cache\\_npx\\1a2b\\node_modules\\d365fo-mcp');
    expect(entry).toEqual({
      command: 'npx',
      args: ['-y', 'd365fo-mcp', 'serve'],
      env: { D365FO_CONFIG: rootConfig() },
    });
  });

  it('keeps the direct path for a global install or a checkout', () => {
    writeConfigFile(rootConfig(), {});
    const store = openStore(state.root, null);
    const codeRoot = join(state.root, 'global', 'node_modules', 'd365fo-mcp');
    expect(stdioServer(store, { D365FO_MODEL_NAME: 'ContosoExt' }, codeRoot)).toEqual({
      command: 'node',
      args: [join(codeRoot, 'dist', 'index.js')],
      env: { D365FO_CONFIG: rootConfig(), D365FO_MODEL_NAME: 'ContosoExt' },
    });
  });
});
