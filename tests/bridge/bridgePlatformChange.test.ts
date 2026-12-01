/**
 * The bridge follows a platform change: the child loads the platform DLLs once and keeps
 * them, so after a platform update (a new XPP config, or a `Current` junction moved to a
 * newer folder) it must be restarted on the new paths. The transport (callOnce) and the
 * respawn (restart) are stubbed, as in bridgeResilience.test.ts.
 */

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BridgeClient, type BridgeClientOptions, launchFingerprint } from '../../src/bridge/bridgeClient';
import { udeLaunchPaths } from '../../src/bridge/udeLaunchPaths';
import { XppConfigProvider } from '../../src/utils/xppConfigProvider';

let root: string;

function platformFolder(name: string): string {
  const dir = path.join(root, name, 'PackagesLocalDirectory');
  fs.mkdirSync(path.join(dir, 'bin'), { recursive: true });
  return dir;
}

function pointLink(link: string, target: string): void {
  fs.rmSync(link, { recursive: true, force: true });
  fs.symlinkSync(target, link, 'junction');
}

function makeClient(options: Partial<BridgeClientOptions>): BridgeClient {
  const client = new BridgeClient({ packagesPath: path.join(root, 'none'), platformCheckMs: 60_000, ...options });
  (client as any)._isReady = true;
  (client as any).startedFingerprint = launchFingerprint(client.options);
  (client as any).lastPlatformCheck = 0; // due now
  (client as any).callOnce = vi.fn().mockResolvedValue('ok');
  (client as any).restart = vi.fn().mockResolvedValue(undefined);
  return client;
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-platform-'));
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('bridge platform change', () => {
  it('restarts once when the junction under the bin path moves to another platform', async () => {
    const oldPlatform = platformFolder('10.0.1');
    const newPlatform = platformFolder('10.0.2');
    const current = path.join(root, 'Current');
    pointLink(current, path.dirname(oldPlatform));
    const msPath = path.join(current, 'PackagesLocalDirectory');
    const client = makeClient({ packagesPath: msPath, binPath: path.join(msPath, 'bin') });

    pointLink(current, path.dirname(newPlatform));
    await expect(client.call('readTable', { tableName: 'CustTable' })).resolves.toBe('ok');

    expect((client as any).restart).toHaveBeenCalledTimes(1);
    // The configured strings did not change: the junction did.
    expect(client.options.binPath).toBe(path.join(msPath, 'bin'));
  });

  it('does not restart when the platform did not change', async () => {
    const msPath = platformFolder('10.0.1');
    const client = makeClient({ packagesPath: msPath });

    await client.call('readTable', {});
    expect((client as any).restart).not.toHaveBeenCalled();
  });

  it('follows the paths of a new XPP config and starts the child on them', async () => {
    const oldPlatform = platformFolder('10.0.1');
    const newPlatform = platformFolder('10.0.2');
    const custom = path.join(root, 'custom');
    fs.mkdirSync(custom);
    const next = { packagesPath: custom, referencePackagesPath: newPlatform, binPath: path.join(newPlatform, 'bin') };
    const client = makeClient({
      packagesPath: custom,
      referencePackagesPath: oldPlatform,
      binPath: path.join(oldPlatform, 'bin'),
      resolveLaunchPaths: () => next,
    });

    await client.call('readTable', {});
    expect((client as any).restart).toHaveBeenCalledTimes(1);
    expect(client.options.referencePackagesPath).toBe(newPlatform);
    expect(client.options.binPath).toBe(path.join(newPlatform, 'bin'));
  });

  it('keeps the current paths when the resolver returns null', async () => {
    const msPath = platformFolder('10.0.1');
    const client = makeClient({ packagesPath: msPath, resolveLaunchPaths: () => null });

    await client.call('readTable', {});
    expect((client as any).restart).not.toHaveBeenCalled();
  });

  it('does not restart while another call is in flight, and does on the next call after it', async () => {
    const oldPlatform = platformFolder('10.0.1');
    const newPlatform = platformFolder('10.0.2');
    const client = makeClient({ packagesPath: oldPlatform, resolveLaunchPaths: () => ({ packagesPath: newPlatform }) });
    (client as any).pending.set('busy', { method: 'readClass' });

    await client.call('readTable', {});
    expect((client as any).restart).not.toHaveBeenCalled();

    (client as any).pending.delete('busy');
    await client.call('readTable', {});
    expect((client as any).restart).toHaveBeenCalledTimes(1);
  });

  it('checks at most once per interval, and concurrent calls share one check', async () => {
    const msPath = platformFolder('10.0.1');
    const resolve = vi.fn(() => null);
    const client = makeClient({ packagesPath: msPath, resolveLaunchPaths: resolve });

    await Promise.all([client.call('readTable', {}), client.call('readClass', {})]);
    await client.call('readEnum', {});
    expect(resolve).toHaveBeenCalledTimes(1);
  });

  it('never checks when platformCheckMs is 0', async () => {
    const msPath = platformFolder('10.0.1');
    const resolve = vi.fn(() => ({ packagesPath: path.join(root, 'elsewhere') }));
    const client = makeClient({ packagesPath: msPath, platformCheckMs: 0, resolveLaunchPaths: resolve });

    await client.call('readTable', {});
    expect(resolve).not.toHaveBeenCalled();
    expect((client as any).restart).not.toHaveBeenCalled();
  });

  it('a failed resolver or restart is logged and the call still runs', async () => {
    const msPath = platformFolder('10.0.1');
    const client = makeClient({
      packagesPath: msPath,
      resolveLaunchPaths: () => {
        throw new Error('config unreadable');
      },
    });
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});

    await expect(client.call('readTable', {})).resolves.toBe('ok');
    expect(errors.mock.calls.some(c => String(c[0]).includes('Platform check failed'))).toBe(true);

    const other = makeClient({
      packagesPath: msPath,
      resolveLaunchPaths: () => ({ packagesPath: path.join(root, 'x') }),
    });
    (other as any).restart = vi.fn().mockRejectedValue(new Error('spawn failed'));
    await expect(other.call('readTable', {})).resolves.toBe('ok');
    errors.mockRestore();
  });

  it('keeps the running child while the new platform folder has no bin', async () => {
    const msPath = platformFolder('10.0.1');
    const client = makeClient({
      packagesPath: msPath,
      resolveLaunchPaths: () => ({ packagesPath: path.join(root, 'not-there-yet') }),
    });

    await client.call('readTable', {});
    expect((client as any).restart).not.toHaveBeenCalled();
  });

  it('also checks before a live SQL call', async () => {
    const oldPlatform = platformFolder('10.0.1');
    const newPlatform = platformFolder('10.0.2');
    const client = makeClient({ packagesPath: oldPlatform, resolveLaunchPaths: () => ({ packagesPath: newPlatform }) });

    await client.callAxDb('axdbQuery' as any, {});
    expect((client as any).restart).toHaveBeenCalledTimes(1);
  });
});

/** The real restart(), with only the child process stubbed. `outcomes` is one entry per spawn. */
function switchingClient(options: Partial<BridgeClientOptions>, outcomes: Array<'ok' | 'fails' | 'no-metadata'>) {
  const client = new BridgeClient({ packagesPath: path.join(root, 'none'), platformCheckMs: 60_000, ...options });
  const internal = client as any;
  const spawned: Array<string | undefined> = [];
  const ready = (metadataAvailable: boolean) => {
    internal._isReady = true;
    internal.readyPayload = { metadataAvailable };
  };
  ready(true);
  internal.startedFingerprint = launchFingerprint(client.options);
  internal.startedRealPaths = { ...client.options, binPath: client.options.binPath };
  internal.lastPlatformCheck = 0;
  internal.callOnce = vi.fn().mockResolvedValue('ok');
  internal.killChild = vi.fn().mockResolvedValue(undefined);
  internal.spawnAndWaitReady = vi.fn(async () => {
    spawned.push(client.options.referencePackagesPath);
    internal.startedFingerprint = launchFingerprint(client.options);
    const outcome = outcomes.shift() ?? 'ok';
    if (outcome === 'fails') throw new Error('exited before becoming ready');
    ready(outcome === 'ok');
  });
  return { client, spawned };
}

describe('bridge platform change that does not work', () => {
  it.each(['fails', 'no-metadata'] as const)('goes back to the previous platform when the new one %s', async outcome => {
    const oldPlatform = platformFolder('10.0.1');
    const newPlatform = platformFolder('10.0.2');
    const custom = path.join(root, 'custom');
    fs.mkdirSync(custom);
    const resolve = vi.fn(() => ({
      packagesPath: custom, referencePackagesPath: newPlatform, binPath: path.join(newPlatform, 'bin'),
    }));
    const { client, spawned } = switchingClient({
      packagesPath: custom,
      referencePackagesPath: oldPlatform,
      binPath: path.join(oldPlatform, 'bin'),
      resolveLaunchPaths: resolve,
    }, [outcome, 'ok']);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});

    await expect(client.call('readTable', {})).resolves.toBe('ok');

    expect(spawned).toEqual([newPlatform, oldPlatform]);
    expect(client.options.referencePackagesPath).toBe(oldPlatform);
    expect(client.isReady).toBe(true);
    expect(client.metadataAvailable).toBe(true);
    // Not retried on the next call: the failed platform waits out a longer interval.
    await client.call('readTable', {});
    expect(resolve).toHaveBeenCalledTimes(1);
    errors.mockRestore();
  });
});

describe('UDE launch paths', () => {
  /** An XPPConfig folder; later entries are newer. */
  function xppConfigs(entries: Array<{ file: string; store: string; framework: string }>): XppConfigProvider {
    const dir = path.join(root, 'XPPConfig');
    fs.mkdirSync(dir, { recursive: true });
    entries.forEach((e, i) => {
      const file = path.join(dir, `${e.file}.json`);
      fs.writeFileSync(file, JSON.stringify({ ModelStoreFolder: e.store, FrameworkDirectory: e.framework }));
      const at = new Date(Date.now() - (entries.length - i) * 60_000);
      fs.utimesSync(file, at, at);
    });
    return new XppConfigProvider(dir);
  }

  async function startedOn(provider: XppConfigProvider, file: string, packagesPath: string) {
    const config = (await provider.listConfigs()).find(c => c.fullFilename === file)!;
    return { config, packagesPath };
  }

  it('follows a newer config of the started environment', async () => {
    const store = path.join(root, 'store');
    const next = platformFolder('10.0.2');
    const provider = xppConfigs([
      { file: 'contoso-dev___10.0.1', store, framework: platformFolder('10.0.1') },
      { file: 'contoso-dev___10.0.2', store, framework: next },
    ]);

    const paths = await udeLaunchPaths(await startedOn(provider, 'contoso-dev___10.0.1', store), undefined, provider);

    expect(paths).toEqual({ packagesPath: store, referencePackagesPath: next, binPath: path.join(next, 'bin') });
  });

  // The newest config on the machine is often another environment's.
  it('never follows a newer config of another environment', async () => {
    const store = path.join(root, 'store');
    const own = platformFolder('10.0.1');
    const provider = xppConfigs([
      { file: 'contoso-dev___10.0.1', store, framework: own },
      { file: 'contoso-test___10.0.2', store, framework: platformFolder('10.0.2') },
      { file: 'contoso-dev___10.0.3', store: path.join(root, 'other-store'), framework: platformFolder('10.0.3') },
    ]);

    const paths = await udeLaunchPaths(await startedOn(provider, 'contoso-dev___10.0.1', store), undefined, provider);

    expect(paths).toEqual({ packagesPath: store, referencePackagesPath: own, binPath: path.join(own, 'bin') });
  });

  it('keeps a config pinned by its full file name', async () => {
    const store = path.join(root, 'store');
    const own = platformFolder('10.0.1');
    const provider = xppConfigs([
      { file: 'contoso-dev___10.0.1', store, framework: own },
      { file: 'contoso-dev___10.0.2', store, framework: platformFolder('10.0.2') },
    ]);

    const started = await startedOn(provider, 'contoso-dev___10.0.1', store);

    expect((await udeLaunchPaths(started, 'contoso-dev___10.0.1', provider))?.referencePackagesPath).toBe(own);
  });

  it('keeps the current paths while the new platform folder has no bin', async () => {
    const store = path.join(root, 'store');
    const provider = xppConfigs([
      { file: 'contoso-dev___10.0.1', store, framework: platformFolder('10.0.1') },
      { file: 'contoso-dev___10.0.2', store, framework: path.join(root, 'downloading') },
    ]);

    expect(await udeLaunchPaths(await startedOn(provider, 'contoso-dev___10.0.1', store), undefined, provider)).toBeNull();
  });
});
