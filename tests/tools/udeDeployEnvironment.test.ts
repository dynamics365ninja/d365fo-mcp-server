import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  compareVersions,
  failedDeployLogDetail,
  operationLogErrorLines,
  platformVersionRefusal,
  readFileVersion,
} from '../../src/tools/sdlc/udeDeploy';
import type { DataverseClient } from '../../src/tools/sdlc/udeSysTest';

// The environment's side of a UDE deployment: its platform version before the build, and its
// own log of a deployment that failed. Every Dataverse reply is mocked.

const DATAVERSE = { url: 'https://contoso-dev.crm.dynamics.com', clientId: 'c', tenant: 'organizations' };
const OPERATION = '0f8fad5b-d9cb-469f-a165-70867728950e';
const LOGS = readFileSync(path.join(__dirname, '..', 'fixtures', 'ude', 'operationlogs.zip'));

/** A DLL as far as its version resource goes: the key, padding, then VS_FIXEDFILEINFO. */
function fakeDll(version: string): Buffer {
  const [a, b, c, d] = version.split('.').map(Number);
  const info = Buffer.alloc(52);
  info.writeUInt32LE(0xfeef04bd, 0);
  info.writeUInt32LE(0x00010000, 4);
  info.writeUInt32LE(((a << 16) | b) >>> 0, 8);
  info.writeUInt32LE(((c << 16) | d) >>> 0, 12);
  return Buffer.concat([Buffer.alloc(300, 0x90), Buffer.from('VS_VERSION_INFO\0', 'utf16le'), Buffer.alloc(2), info, Buffer.alloc(64)]);
}

type Reply = { status?: number; body: unknown };

/** A Dataverse that answers by request; `requests` records method and path. */
function fakeDataverse(answer: (method: string, url: string) => Reply | Buffer): DataverseClient & { requests: string[] } {
  const requests: string[] = [];
  return {
    url: DATAVERSE.url,
    requests,
    getToken: async () => 'token',
    fetch: (async (u: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      const url = String(u).replace(`${DATAVERSE.url}/api/data/v9.2/`, '');
      requests.push(`${method} ${url}`);
      const reply = answer(method, url);
      if (Buffer.isBuffer(reply)) return new Response(new Uint8Array(reply), { status: 200 });
      return new Response(JSON.stringify(reply.body), { status: reply.status ?? 200 });
    }) as unknown as typeof fetch,
  };
}

const platformIs = (platform: string | undefined) => fakeDataverse(method =>
  method === 'GET'
    ? { body: { platformversion: platform, applicationversion: '10.0.100.1' } }
    : { status: 500, body: {} });

describe('readFileVersion / compareVersions', () => {
  let root: string;
  beforeEach(() => { root = mkdtempSync(path.join(os.tmpdir(), 'ude-version-')); });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('reads the fixed file version of a DLL', async () => {
    writeFileSync(path.join(root, 'a.dll'), fakeDll('7.0.65535.21'));
    expect(await readFileVersion(path.join(root, 'a.dll'))).toBe('7.0.65535.21');
  });

  it('has none for a file without a version resource, or no file', async () => {
    writeFileSync(path.join(root, 'b.dll'), Buffer.alloc(500));
    expect(await readFileVersion(path.join(root, 'b.dll'))).toBeUndefined();
    expect(await readFileVersion(path.join(root, 'missing.dll'))).toBeUndefined();
  });

  it('compares part by part, numerically', () => {
    expect(compareVersions('7.0.100.9', '7.0.100.10')).toBeLessThan(0);
    expect(compareVersions('7.0.101.1', '7.0.100.99')).toBeGreaterThan(0);
    expect(compareVersions('7.0.100.1', '7.0.100.1')).toBe(0);
    expect(compareVersions('7.0.100', '7.0.100.0')).toBe(0);
    expect(compareVersions('unknown', '7.0.100.1')).toBeUndefined();
  });
});

describe('platformVersionRefusal', () => {
  let root: string;
  let microsoft: string;
  beforeEach(() => {
    root = mkdtempSync(path.join(os.tmpdir(), 'ude-platform-'));
    microsoft = path.join(root, 'PackagesLocalDirectory');
    mkdirSync(path.join(microsoft, 'bin'), { recursive: true });
    writeFileSync(path.join(microsoft, 'bin', 'Microsoft.Dynamics.AX.Metadata.dll'), fakeDll('7.0.100.2'));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('refuses when the environment runs an older platform, with the fix', async () => {
    const client = platformIs('7.0.99.9');
    const refusal = await platformVersionRefusal(DATAVERSE, microsoft, client);
    expect(refusal).toContain('runs Finance and Operations platform 7.0.99.9, older than the local platform 7.0.100.2');
    expect(refusal).toContain('Power Platform admin center');
    expect(refusal).toContain('Nothing was built.');
    expect(client.requests).toEqual(['GET msprov_getfinopsapplicationdetails()']);
  });

  it('goes ahead when only the revision differs', async () => {
    expect(await platformVersionRefusal(DATAVERSE, microsoft, platformIs('7.0.100.1'))).toBeUndefined();
  });

  it.each([['the same', '7.0.100.2'], ['a newer', '7.0.101.0']])('lets %s platform through', async (_what, version) => {
    expect(await platformVersionRefusal(DATAVERSE, microsoft, platformIs(version))).toBeUndefined();
  });

  it('does not refuse when the environment does not say its version', async () => {
    expect(await platformVersionRefusal(DATAVERSE, microsoft, platformIs(undefined))).toBeUndefined();
    expect(await platformVersionRefusal(DATAVERSE, microsoft, platformIs('not a version'))).toBeUndefined();
  });

  it('does not refuse when the environment cannot be asked', async () => {
    const failing = fakeDataverse(() => ({ status: 403, body: { error: { message: 'no access' } } }));
    expect(await platformVersionRefusal(DATAVERSE, microsoft, failing)).toBeUndefined();
    const silent: DataverseClient = { url: DATAVERSE.url, getToken: () => new Promise(() => {}) };
    expect(await platformVersionRefusal(DATAVERSE, microsoft, silent, 50)).toBeUndefined();
  });

  it('does not ask the environment when the local platform has no version', async () => {
    rmSync(path.join(microsoft, 'bin', 'Microsoft.Dynamics.AX.Metadata.dll'));
    const client = platformIs('7.0.1.1');
    expect(await platformVersionRefusal(DATAVERSE, microsoft, client)).toBeUndefined();
    expect(client.requests).toEqual([]);
  });

  it('asks as an action when the environment has it as one', async () => {
    const client = fakeDataverse(method => method === 'GET'
      ? { status: 404, body: { error: { message: 'Resource not found for the segment' } } }
      : { body: { platformversion: '7.0.99.0' } });
    expect(await platformVersionRefusal(DATAVERSE, microsoft, client)).toContain('platform 7.0.99.0, older');
    expect(client.requests).toEqual(['GET msprov_getfinopsapplicationdetails()', 'POST msprov_getfinopsapplicationdetails']);
  });
});

describe('operationLogErrorLines', () => {
  it('quotes the error lines of the sync and deploy logs, error files first, without repeats', () => {
    const lines = operationLogErrorLines(LOGS);
    expect(lines[0]).toBe('SyncErrors.log: Table ContosoRentTable: unique index ContosoRentIdx has duplicate values');
    expect(lines).toContainEqual(expect.stringMatching(/^PackageDeployment\.log: .*Release Module Platform Version: 7\.0\.100\.2, Host Platform Version: 7\.0\.100\.1$/));
    expect(lines).toContainEqual(expect.stringMatching(/^PackageDeployment\.log: .*InstallPackages Failed$/));
    expect(lines).toContainEqual(expect.stringMatching(/^DbSync\.txt: .*Cannot insert duplicate key/));
    expect(lines.filter(l => l.includes('Host Platform Version'))).toHaveLength(1);
    expect(lines.some(l => l.includes('Info: Starting'))).toBe(false);
    expect(lines.some(l => l.includes('Summary.json'))).toBe(false);
  });

  it('is bounded in lines', () => {
    expect(operationLogErrorLines(LOGS, 2)).toHaveLength(2);
  });
});

describe('failedDeployLogDetail', () => {
  let root: string;
  beforeEach(() => { root = mkdtempSync(path.join(os.tmpdir(), 'ude-oplogs-')); });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const started = Date.parse('2026-11-10T09:00:00Z');

  it('downloads the deploy operation\'s logs, saves them and quotes their error lines', async () => {
    const client = fakeDataverse((_m, url) => url.includes('/msprov_logs/')
      ? LOGS
      : { body: { value: [
        { msprov_operationhistoryid: 'a1b2c3d4-0000-0000-0000-000000000001', msprov_name: 'Unit Test Execution', createdon: '2026-11-10T09:02:00Z' },
        { msprov_operationhistoryid: OPERATION, msprov_name: 'Deploy', createdon: '2026-11-10T09:00:10Z' },
      ] } });
    const saveAs = path.join(root, 'build.operationlogs.zip');
    const text = await failedDeployLogDetail(client, started, saveAs);
    expect(client.requests[0]).toContain('$filter=createdon ge 2026-11-10T08:59:00Z');
    expect(client.requests[1]).toBe(`GET msprov_operationhistories(${OPERATION})/msprov_logs/$value`);
    expect(text).toContain(`operation ${OPERATION}`);
    expect(text).toContain('Host Platform Version: 7.0.100.1');
    expect(text).toContain(`All of it: ${saveAs}`);
    expect(readFileSync(saveAs)).toEqual(LOGS);
  });

  it('adds nothing when the environment recorded no deploy since the start', async () => {
    const client = fakeDataverse(() => ({ body: { value: [] } }));
    const saveAs = path.join(root, 'none.zip');
    expect(await failedDeployLogDetail(client, started, saveAs)).toBe('');
    expect(client.requests).toHaveLength(1);
    expect(existsSync(saveAs)).toBe(false);
  });

  it('adds nothing when the logs are not a zip or cannot be read', async () => {
    const notZip = fakeDataverse((_m, url) => url.includes('/msprov_logs/')
      ? Buffer.from('<html>error</html>')
      : { body: { value: [{ msprov_operationhistoryid: OPERATION, msprov_name: 'Deploy', createdon: '2026-11-10T09:00:10Z' }] } });
    expect(await failedDeployLogDetail(notZip, started, path.join(root, 'x.zip'))).toBe('');
    const failing = fakeDataverse(() => ({ status: 403, body: {} }));
    expect(await failedDeployLogDetail(failing, started, path.join(root, 'y.zip'))).toBe('');
  });
});
