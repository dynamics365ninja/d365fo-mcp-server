/**
 * The bridge gets every metadata root, in lookup order, and refuses writes into the read-only
 * ones. The C# half runs only with the D365FO assemblies, so it is guarded by reading the source.
 */
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const spawned = vi.hoisted(() => ({ args: [] as string[][], ready: {} as Record<string, unknown> }));

vi.mock('child_process', async importOriginal => ({
  ...(await importOriginal<typeof import('child_process')>()),
  spawn: (_exe: string, args: string[]) => {
    spawned.args.push(args);
    const child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(),
      pid: 1, exitCode: null as number | null, killed: false,
      kill() { child.exitCode = 0; child.emit('exit', 0, null); return true; },
    });
    setImmediate(() => child.stdout.write(`${JSON.stringify({ id: 'ready', result: spawned.ready })}\n`));
    return child;
  },
}));

import { createBridgeClient } from '../../src/bridge/bridgeClient';
import { READ_SERVICE_CS, WRITE_SERVICE_CS, methodBody, readStripped } from './csharpSource';

const ROOTS = ['K:\\repos\\regional', 'K:\\repos\\foundation'];
const base = { packagesPath: 'K:\\repos\\local', referencePackagesPath: 'K:\\ms', bridgeExePath: process.execPath };
const ready = { version: '1.0.0', status: 'ready', metadataAvailable: true, xrefAvailable: false };
const valuesOf = (args: string[], flag: string) => args.filter((_, i) => args[i - 1] === flag);

let log: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  spawned.args.length = 0;
  log = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => log.mockRestore());

const warnings = () => log.mock.calls.map((c: unknown[]) => String(c[0])).filter((l: string) => l.includes('additional metadata roots'));

describe('additional metadata roots reach the bridge', () => {
  it('passes every root in order, and again after a restart', async () => {
    spawned.ready = { ...ready, additionalPackagesPaths: ROOTS };
    const client = await createBridgeClient({ ...base, additionalPackagesPaths: ROOTS });
    await client!.restart();
    await client!.dispose();

    expect(spawned.args.map(a => valuesOf(a, '--additional-packages-path'))).toEqual([ROOTS, ROOTS]);
    expect(valuesOf(spawned.args[0], '--reference-packages-path')).toEqual(['K:\\ms']);
    expect(warnings()).toEqual([]);
  });

  it('starts the bridge exactly as before without them', async () => {
    spawned.ready = ready;
    const client = await createBridgeClient({ ...base, additionalPackagesPaths: [] });
    await client!.dispose();

    expect(spawned.args).toEqual([['--packages-path', 'K:\\repos\\local', '--reference-packages-path', 'K:\\ms']]);
    expect(warnings()).toEqual([]);
  });

  it('says so when the built bridge is too old to know them', async () => {
    spawned.ready = ready;
    const client = await createBridgeClient({ ...base, additionalPackagesPaths: ROOTS });
    await client!.dispose();

    expect(client).not.toBeNull();
    expect(warnings()).toHaveLength(1);
  });
});

describe('C# side', () => {
  const write = readStripped(WRITE_SERVICE_CS);

  it('checks for a read-only root on both ways to a write target, before any cached answer', () => {
    const byModel = methodBody(write, 'public ModelSaveInfo? ResolveModelSaveInfo(');
    expect(byModel.indexOf('AssertNotReadOnly(modelName)')).toBeGreaterThan(-1);
    expect(byModel.indexOf('AssertNotReadOnly(modelName)')).toBeLessThan(byModel.indexOf('_modelCache'));

    const byObject = methodBody(write, 'private ModelSaveInfo GetModelSaveInfoForObject<T>(');
    expect(byObject.indexOf('AssertNotReadOnly(')).toBeGreaterThan(-1);
    expect(byObject.indexOf('AssertNotReadOnly(')).toBeLessThan(byObject.indexOf('_objectModelCache[cacheKey] = resolved'));
  });

  it('gives every SDK create and update a target from one of those two', () => {
    // A ModelSaveInfo built anywhere else would reach Create()/Update() unchecked.
    const makers = [...write.matchAll(/\bvar\s+msi\s*=\s*([\w.]+)/g)].map(m => m[1]);
    expect(makers.length).toBeGreaterThan(50);
    expect([...new Set(makers)].sort()).toEqual(['GetModelSaveInfoForObject', 'ParseModelDescriptor', 'ResolveModelSaveInfo']);
  });

  // A writable DiskProvider creates empty XppMetadata folders in every package it opens.
  it('opens the additional roots ReadOnly, and writes through a provider without them', () => {
    const read = readStripped(READ_SERVICE_CS);
    expect(read).toContain('ReadOnly = readOnly,');
    const overSecondary = read.match(/CreatePrimaryProvider\(factory, [^;]*(?:SecondaryPaths\(\)|secondary\.Skip)[^;]*;/g) ?? [];
    expect(overSecondary).toHaveLength(3);
    for (const call of overSecondary) expect(call).toMatch(/HasAdditionalPaths\);$/);
    expect(read).toContain('public IMetadataProvider Provider => _writeProvider;');
    expect(read).toContain('OnProviderRefreshed?.Invoke(_writeProvider)');
    expect(read.match(/IMetadataProvider CreateWriteProvider[^;]*;/)?.[0]).not.toContain('_additionalPackagesPaths');
  });

  it('keeps the additional roots when the provider is rebuilt after a write', () => {
    const read = readStripped(READ_SERVICE_CS);
    expect(methodBody(read, 'public object RefreshProvider(')).toContain('SecondaryPaths()');
    const order = read.slice(read.indexOf('string[] SecondaryPaths()'));
    expect(order).toMatch(/_additionalPackagesPaths\.Concat\(new\[\] \{ _referencePackagesPath \}\)/);
  });
});
