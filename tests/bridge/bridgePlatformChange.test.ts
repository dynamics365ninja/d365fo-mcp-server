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

  it('also checks before a live SQL call', async () => {
    const oldPlatform = platformFolder('10.0.1');
    const newPlatform = platformFolder('10.0.2');
    const client = makeClient({ packagesPath: oldPlatform, resolveLaunchPaths: () => ({ packagesPath: newPlatform }) });

    await client.callAxDb('axdbQuery' as any, {});
    expect((client as any).restart).toHaveBeenCalledTimes(1);
  });
});
