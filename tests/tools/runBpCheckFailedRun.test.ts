/**
 * run_bp_check must not read a broken-off xppbp run as a pass: the checker's exit
 * code was ignored, so a crash, with or without output, answered
 * "✅ BP Check passed". xppbp is stubbed; the completed-run and fatal-error shapes
 * are the ones xppbp 7.0.7996.33 prints.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import os from 'os';
import path from 'path';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'fs';

const { execFileMock, xppConfig } = vi.hoisted(() => ({
  execFileMock: vi.fn() as any,
  xppConfig: { customPackagesPath: '', microsoftPackagesPath: '' },
}));

vi.mock('child_process', () => ({ execFile: execFileMock }));
vi.mock('../../src/utils/configManager.js', () => ({
  getConfigManager: () => ({
    ensureLoaded: async () => undefined,
    getModelName: () => 'Con',
    getProjectPath: async () => null,
    getPackagePath: () => null,
    getCustomPackagesPath: async () => null,
    getMicrosoftPackagesPath: async () => null,
    getActiveXppConfig: async () => xppConfig,
  }),
}));
vi.mock('../../src/utils/operationLocks.js', () => ({
  withOperationLock: (_key: string, fn: () => any) => fn(),
}));

import { runBpCheckTool, describeFailedRun, replyLeavesBpUnchecked } from '../../src/tools/sdlc/runBpCheck.js';

const CLEAN = 'Enabled rules: *\n1 elements processed.\n\nWarnings: 0\nErrors: 0\n';
const FINDING = 'BestPractices Warning: AxClass dynamics://Class/ConA: BPXmlDocNoDocumentationComments: No documentation.\n';
/** The banner of a scoped run names the enabled rules; a whole-model run prints `*`. */
const CLEAN_SCOPED = CLEAN.replace('*', 'BPErrorPreventDenyGrant;BPErrorFormCaptionIsEmpty;BPXmlDocMalformed');
const FATAL = "MetadataProvider Fatal Error: No module with the name 'Con' could be found.\n\nWarnings: 0\nErrors: 1\n";

let store: string;
let framework: string;

function xppbpExits(stdout: string, failure?: Record<string, unknown>) {
  execFileMock.mockImplementation((_f: string, _a: string[], _o: any, cb: Function) =>
    failure
      ? cb(Object.assign(new Error('Command failed'), { stdout, stderr: '' }, failure))
      : cb(null, { stdout, stderr: '' }));
}

const checkClass = () => runBpCheckTool({ objects: [{ objectType: 'class', objectName: 'ConA' }] }, {}) as Promise<any>;
const firstLine = (r: any): string => r.content[0].text.split('\n')[0];

beforeEach(() => {
  store = mkdtempSync(path.join(os.tmpdir(), 'bpfail-store-'));
  framework = mkdtempSync(path.join(os.tmpdir(), 'bpfail-fw-'));
  xppConfig.customPackagesPath = store;
  xppConfig.microsoftPackagesPath = framework;
  mkdirSync(path.join(framework, 'Bin'), { recursive: true });
  writeFileSync(path.join(framework, 'Bin', 'xppbp.exe'), '');
});

afterEach(() => {
  rmSync(store, { recursive: true, force: true });
  rmSync(framework, { recursive: true, force: true });
});

describe('run_bp_check — a run that broke off', () => {
  it.each([
    ['a crash that printed nothing', '', { code: 3762504530 }],
    ['a crash part-way through', 'Enabled rules: *\nUnhandled exception.\n', { code: 3762504530 }],
    ['findings but no closing tally', FINDING, { code: 1 }],
    ['a timeout', 'Enabled rules: *\n', { code: null, killed: true, signal: 'SIGTERM' }],
    ['a non-zero exit under a clean tally', CLEAN, { code: 6 }],
    ['a process that never started', '', { code: 'EACCES', message: 'spawn EACCES' }],
    ['exit code 0 with no output at all', '', undefined],
    ['a fatal error with a tally', FATAL, { code: 6 }],
  ])('%s is not a pass', async (_name, stdout, failure) => {
    xppbpExits(stdout, failure);
    const result = await checkClass();
    expect(result.isError).toBe(true);
    expect(firstLine(result)).toBe('❌ BP Check did NOT complete — this is not a pass.');
    expect(result.content[0].text).not.toContain('BP Check passed');
    expect(replyLeavesBpUnchecked(result.content[0].text)).toBe(true);
    if (stdout) expect(result.content[0].text).toContain(stdout.trim());
  });

  it('a completed run is still a pass', async () => {
    xppbpExits(CLEAN);
    const result = await checkClass();
    expect(result.isError).toBeUndefined();
    expect(firstLine(result)).toBe('✅ BP Check passed');
    expect(replyLeavesBpUnchecked(result.content[0].text)).toBe(false);
  });

  it('findings with a tally survive a non-zero exit', async () => {
    xppbpExits(`1 elements processed.\n${FINDING}\nWarnings: 1\nErrors: 0\n`, { code: 1 });
    const result = await checkClass();
    expect(result.isError).toBeUndefined();
    expect(firstLine(result)).toBe('⚠️ BP Check completed with issues');
  });

  it('a rejected element type keeps its own explanation although xppbp exits non-zero', async () => {
    xppbpExits("The element type 'class' is invalid. Supported types are Table.", { code: 1 });
    const result = await checkClass();
    expect(firstLine(result)).toBe('❌ BP Check did NOT run — nothing was verified.');
    expect(result.content[0].text).toContain('xppbp rejected the element type');
  });

  it('a batch marks only the object whose run broke off', async () => {
    execFileMock.mockImplementation((_f: string, args: string[], _o: any, cb: Function) =>
      args.some(a => a.includes('ConCrash'))
        ? cb(Object.assign(new Error('Command failed'), { stdout: '', stderr: '', code: 1 }))
        : cb(null, { stdout: CLEAN, stderr: '' }));
    const result: any = await runBpCheckTool({
      objects: [{ objectType: 'class', objectName: 'ConA' }, { objectType: 'class', objectName: 'ConCrash' }],
    }, {});
    const text: string = result.content[0].text;
    expect(result.isError).toBe(true);
    expect(text.split('\n')[0]).toContain('1 object(s) were NOT checked');
    expect(text).toContain('── class:ConA ── ✅ clean');
    expect(text).toContain('── class:ConCrash ── ❌ NOT CHECKED');
    expect(replyLeavesBpUnchecked(text)).toBe(true);
  });

  it('a broken-off whole-model run adds no reproduced pipeline findings', async () => {
    mkdirSync(path.join(store, 'Con', 'Con', 'AxTable'), { recursive: true });
    writeFileSync(path.join(store, 'Con', 'Con', 'AxTable', 'ConTicket.xml'),
      '<?xml version="1.0" encoding="utf-8"?>\n<AxTable>\n\t<Name>ConTicket</Name>\n\t<Fields />\n</AxTable>\n');
    xppbpExits('', { code: 1 });
    const result: any = await runBpCheckTool({}, {});
    expect(result.isError).toBe(true);
    expect(result.content[0].text).not.toContain('Reproduced pipeline rules');
  });
});

describe('replyLeavesBpUnchecked', () => {
  it.each([
    '',
    '❌ xppbp.exe not found at: C:\\Pkg\\Bin\\xppbp.exe',
    '✅ Nothing to check: no object of Con differs from main.',
    'Build succeeded\n\n--- Best practices (bpCheck=true) ---\n❌ BP Check failed:\n\nspawn EACCES',
    'Build succeeded\n\n⚠️ bpCheck requested but could not run: boom',
    '\uFEFF❌ BP Check did NOT complete — this is not a pass.\r\n',
  ])('%j did not check', reply => {
    expect(replyLeavesBpUnchecked(reply)).toBe(true);
  });

  it.each([
    '⚠️ BP clean, NOT compiled\n\nModel: Con',
    '⚠️ BP Check completed with issues\n\nModel: Con',
    'Build succeeded\n\n--- Best practices (bpCheck=true) ---\n✅ BP Check passed',
  ])('%j did check', reply => {
    expect(replyLeavesBpUnchecked(reply)).toBe(false);
  });
});

describe('describeFailedRun', () => {
  it('names how the process ended', () => {
    expect(describeFailedRun('', { code: 6 })).toContain('exited with code 6');
    expect(describeFailedRun('', { killed: true })).toContain('stopped before it finished');
    expect(describeFailedRun('', { code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' })).toContain('more output');
    expect(describeFailedRun('', { signal: 'SIGKILL' })).toContain('terminated by SIGKILL');
  });

  it('reads a CRLF tally', () => {
    expect(describeFailedRun('Warnings: 2\r\nErrors: 0\r\n', { code: 1 })).toBe('');
  });
});

describe('the rule names in the banner', () => {
  it('are no findings: a clean object passes', async () => {
    xppbpExits(CLEAN_SCOPED);
    const r = await checkClass();
    expect(firstLine(r)).toContain('✅ BP Check passed');
    expect(r.content[0].text).toContain('Enabled rules: 3');
    expect(r.content[0].text).not.toContain('BPErrorPreventDenyGrant');
  });

  it('do not hide a finding, and are no findings in a batch either', async () => {
    execFileMock.mockImplementation((_f: string, a: string[], _o: any, cb: Function) =>
      cb(null, { stdout: a.some(x => x.endsWith(':ConA')) ? CLEAN_SCOPED + FINDING : CLEAN_SCOPED, stderr: '' }));
    const r: any = await runBpCheckTool({ objects: ['ConA', 'ConB'].map(objectName => ({ objectType: 'class', objectName })) }, {});
    expect(firstLine(r)).toContain('2 objects checked, 1 with findings');
    expect(r.content[0].text).toContain('── class:ConB ── ✅ clean');
  });
});
