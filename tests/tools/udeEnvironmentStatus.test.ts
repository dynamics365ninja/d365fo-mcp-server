import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { describePackageSync, udeEnvironmentSection, udeEnvironmentStatusLines } from '../../src/tools/sdlc/udeEnvironmentStatus';
import { recordDeploy } from '../../src/tools/sdlc/udeSyncScope';
import type { DataverseClient } from '../../src/tools/sdlc/udeSysTest';

const ENV = 'https://contoso-dev.crm.dynamics.com';
const S = '@OData.Community.Display.V1.FormattedValue';

const clientReturning = (value: unknown[], status = 200): DataverseClient & { urls: string[] } => {
  const urls: string[] = [];
  return {
    url: ENV,
    urls,
    getToken: async () => 'token',
    fetch: (async (u: string) => {
      urls.push(String(u));
      return new Response(JSON.stringify({ value }), { status });
    }) as unknown as typeof fetch,
  };
};

const row = (name: string, createdon: string, statecode: number, status: string, modifiedon = createdon) => ({
  msprov_name: name, createdon, modifiedon, statecode, [`statuscode${S}`]: status,
});

describe('UDE environment status', () => {
  let root: string;
  let pkgDir: string;
  let state: string;

  const touch = (type: string, name: string, secondsAgo: number) => {
    const dir = path.join(pkgDir, 'ContosoExt', type);
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${name}.xml`);
    writeFileSync(file, '<x/>');
    const t = new Date(Date.now() - secondsAgo * 1000);
    utimesSync(file, t, t);
  };

  beforeEach(() => {
    root = mkdtempSync(path.join(os.tmpdir(), 'ude-env-status-'));
    pkgDir = path.join(root, 'ContosoCore');
    mkdirSync(pkgDir, { recursive: true });
    state = path.join(root, 'state.json');
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('reports a running operation, the last deploy and newer local files', async () => {
    const client = clientReturning([
      row('Unit Test Execution', '2026-11-18T10:05:00Z', 0, 'In progress'),
      row('Deploy', '2026-11-18T09:00:00Z', 1, 'Succeeded', '2026-11-18T09:20:00Z'),
    ]);
    touch('AxClass', 'ContosoRentService', 10);
    touch('AxTable', 'ContosoRentTable', 600);
    await recordDeploy(ENV, 'ContosoCore', Date.now() - 300_000, state);
    const text = (await udeEnvironmentStatusLines({ client, packageDir: pkgDir, stateFile: state })).join('\n');
    expect(text).toContain('Running now      : Unit Test Execution (since 2026-11-18 10:05 UTC)');
    expect(text).toContain('Last deploy      : Succeeded, 2026-11-18 09:20 UTC');
    expect(text).toContain('1 local file(s) newer than the last deploy');
    expect(text).toContain('AxClass/ContosoRentService');
    expect(text).not.toContain('ContosoRentTable');
    expect(client.urls[0]).toContain('msprov_operationhistories');
  });

  it('says nothing is running and nothing is newer', async () => {
    const client = clientReturning([row('Deploy', '2026-11-18T09:00:00Z', 1, 'Succeeded')]);
    touch('AxClass', 'ContosoRentService', 600);
    await recordDeploy(ENV, 'ContosoCore', Date.now() - 300_000, state);
    const text = (await udeEnvironmentStatusLines({ client, packageDir: pkgDir, stateFile: state })).join('\n');
    expect(text).toContain('Running now      : nothing');
    expect(text).toContain('no local file is newer');
  });

  /** Answers each table with its own rows; a table given a function answers with that. */
  const clientFor = (ops: unknown[], packages: unknown[] | (() => Promise<Response>)): DataverseClient => ({
    url: ENV,
    getToken: async () => 'token',
    fetch: (async (u: string) => {
      if (!String(u).includes('msprov_fnopackages')) return new Response(JSON.stringify({ value: ops }));
      return typeof packages === 'function' ? packages() : new Response(JSON.stringify({ value: packages }));
    }) as unknown as typeof fetch,
  });
  const deploy = (correlationId: string, createdon: string, statecode = 2, status = 'Succeeded') =>
    ({ ...row('Deploy', createdon, statecode, status), msprov_correlationid: correlationId });
  const pkg = (correlationId: string, option: number, lists?: Record<string, string[]>) => ({
    msprov_correlationid: correlationId, msprov_dbsyncoptions: option,
    msprov_dbsyncvalue: lists ? JSON.stringify(lists) : null,
  });

  it('names what the last finished deploy synced, matched by correlation id', async () => {
    const client = clientFor(
      [deploy('running', '2026-11-18T11:00:00Z', 0, 'In progress'), deploy('last', '2026-11-18T09:00:00Z'), deploy('older', '2026-11-17T09:00:00Z')],
      [pkg('running', 1), pkg('older', 0),
        pkg('last', 3, { Tables: ['ContosoRentTable'], TableExtensions: ['CustTable.ContosoExt'], Views: [] })],
    );
    const lines = await udeEnvironmentStatusLines({ client });
    expect(lines).toEqual([
      'Running now      : Deploy (since 2026-11-18 11:00 UTC) - one operation at a time: others wait, and the web endpoint may answer HTTP 503',
      'Last deploy      : Succeeded, 2026-11-18 09:00 UTC',
      'Sync requested   : only these objects - Tables: ContosoRentTable; TableExtensions: CustTable.ContosoExt',
    ]);
  });

  it('leaves the sync line out when no package record matches the deploy', async () => {
    const other = clientFor([deploy('last', '2026-11-18T09:00:00Z')], [pkg('other', 1)]);
    expect((await udeEnvironmentStatusLines({ client: other })).join('\n')).not.toContain('Sync requested');
    // Neither side carries an id: two missing ids are not a match.
    const none = clientFor([row('Deploy', '2026-11-18T09:00:00Z', 2, 'Succeeded')], [{ msprov_dbsyncoptions: 1 }]);
    expect((await udeEnvironmentStatusLines({ client: none })).join('\n')).not.toContain('Sync requested');
  });

  it('keeps the other lines when the package records fail or are slow', async () => {
    for (const packages of [async () => new Response('{}', { status: 403 }), () => new Promise<Response>(() => {})]) {
      const client = clientFor([deploy('last', '2026-11-18T09:00:00Z')], packages);
      const lines = await udeEnvironmentStatusLines({ client, syncTimeoutMs: 20 });
      expect(lines).toEqual(['Running now      : nothing', 'Last deploy      : Succeeded, 2026-11-18 09:00 UTC']);
    }
  });

  it('keeps the other lines when the environment has no correlation id column', async () => {
    const asked: string[] = [];
    const client: DataverseClient = {
      url: ENV,
      getToken: async () => 'token',
      fetch: (async (u: string) => {
        asked.push(String(u));
        return String(u).includes('msprov_correlationid')
          ? new Response(JSON.stringify({ error: { message: "Could not find a property named 'msprov_correlationid'" } }), { status: 400 })
          : new Response(JSON.stringify({ value: [row('Deploy', '2026-11-18T09:00:00Z', 2, 'Succeeded')] }));
      }) as unknown as typeof fetch,
    };
    expect(await udeEnvironmentStatusLines({ client }))
      .toEqual(['Running now      : nothing', 'Last deploy      : Succeeded, 2026-11-18 09:00 UTC']);
    expect(asked.filter(u => u.includes('msprov_operationhistories'))).toHaveLength(2);
  });

  it('asks an environment that is down only once', async () => {
    const down = clientReturning([], 503);
    await expect(udeEnvironmentStatusLines({ client: down })).rejects.toThrow('HTTP 503');
    expect(down.urls.filter(u => u.includes('msprov_operationhistories'))).toHaveLength(1);
  });

  it('describes every sync option', () => {
    const describeSync = (option: number, value?: string) => describePackageSync({ correlationId: 'x', option, value });
    expect(describeSync(0)).toMatch(/^none/);
    expect(describeSync(1)).toMatch(/^full/);
    expect(describeSync(2, '{"Modules":["ContosoExt"]}')).toBe('whole modules only - Modules: ContosoExt');
    expect(describeSync(3, '{"Tables":[]}')).toBe('incremental, no objects recorded');
    for (const unreadable of [undefined, 'not json', 'null', '[1]', '{"Tables":"x"}']) {
      expect(describeSync(3, unreadable)).toBe('incremental, no objects recorded');
    }
    expect(describeSync(9)).toBeUndefined();
  });

  it('caps a long object list and counts the rest across lists', () => {
    const names = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix}${i}`);
    const value = JSON.stringify({ Tables: names('ContosoTable', 8), Forms: names('ContosoForm', 5), Reports: ['ContosoReport'] });
    const text = describePackageSync({ correlationId: 'x', option: 3, value });
    expect(text).toContain('Forms: ContosoForm0, ContosoForm1; and 4 more');
    expect(text).not.toContain('ContosoReport');
  });

  it('is silent when the environment errors, sign-in is missing or it is too slow', async () => {
    const failing = clientReturning([], 503);
    expect(await udeEnvironmentSection(async () => pkgDir, { client: failing, stateFile: state })).toEqual([]);
    const notSignedIn: DataverseClient = { url: ENV, getToken: async () => { throw new Error('Not signed in'); } };
    expect(await udeEnvironmentSection(async () => pkgDir, { client: notSignedIn })).toEqual([]);
    const slow: DataverseClient = {
      url: ENV, getToken: async () => 't',
      fetch: (() => new Promise(() => {})) as unknown as typeof fetch,
    };
    expect(await udeEnvironmentSection(async () => pkgDir, { client: slow }, 50)).toEqual([]);
  });

  it('adds nothing without a Dataverse URL configured', async () => {
    const saved = process.env.D365FO_DATAVERSE_URL;
    delete process.env.D365FO_DATAVERSE_URL;
    try {
      expect(await udeEnvironmentSection(async () => pkgDir)).toEqual([]);
    } finally {
      if (saved !== undefined) process.env.D365FO_DATAVERSE_URL = saved;
    }
  });
});
