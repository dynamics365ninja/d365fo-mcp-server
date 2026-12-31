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
const CLEAN_SCOPED = CLEAN.replace('rules: *', 'rules: BPErrorPreventDenyGrant;BPErrorFormCaptionIsEmpty;BPXmlDocMalformed');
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

describe('what a whole-model run left out', () => {
  const object = (folder: string, name: string) => {
    const dir = path.join(store, 'Con', 'Con', folder);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, `${name}.xml`), '<a/>');
  };
  const all = (processed: number, rest = 'Warnings: 0\nErrors: 0\n') => `Enabled rules: *\n100 elements processed.\n${processed} elements processed.\n\n${rest}`;
  const checkModel = (ctx: any = {}) => runBpCheckTool({}, ctx) as Promise<any>;

  beforeEach(() => {
    object('AxClass', 'ConA');
    object('AxEdt', 'ConName');
    object('AxLabelFile', 'Con_en-US');
  });

  it('a model xppbp checks completely just passes', async () => {
    xppbpExits(all(2));
    expect(firstLine(await checkModel())).toBe('✅ BP Check passed');
  });

  it('names the objects xppbp does not check on the verdict line', async () => {
    object('AxEdtExtension', 'CustName.ConExt');
    object('AxEnumExtension', 'NumberSeqModule.ConExt');
    xppbpExits(all(2));
    expect(firstLine(await checkModel())).toBe('✅ BP Check passed — NOT checked, xppbp does not check: ' +
      'AxEdtExtension CustName.ConExt; AxEnumExtension NumberSeqModule.ConExt');
  });

  it('counts them per kind when there are many', async () => {
    for (let i = 0; i < 9; i++) object('AxTile', `ConTile${i}`);
    xppbpExits(all(2));
    const reply = await checkModel();
    expect(firstLine(reply)).toContain('does not check: 9 AxTile');
    expect((reply as any).structuredContent).toMatchObject({ notChecked: 0, notCheckable: 9 });
  });

  it('says so next to findings too', async () => {
    object('AxTile', 'ConTile');
    xppbpExits(all(2, FINDING + 'Warnings: 1\nErrors: 0\n'));
    expect(firstLine(await checkModel())).toBe('⚠️ BP Check completed with issues — NOT checked, xppbp does not check: AxTile ConTile');
  });

  it('a lower count than the model has objects is no pass, and unchecked for the eval judge', async () => {
    xppbpExits(all(1));
    const r = await checkModel();
    expect(firstLine(r)).not.toContain('✅');
    expect(firstLine(r)).toContain('INCOMPLETE: xppbp processed 1 of 2 objects');
    expect(replyLeavesBpUnchecked(r.content[0].text)).toBe(true);
  });

  // Currency, Ledger, Tax: their rule list has no rule for enums, and xppbp skips them without a word.
  it('names the kind no enabled rule of the model covers', async () => {
    object('AxEnum', 'ConKind');
    object('AxRuleSet', 'BPRules');
    const ruleSet = (...rules: string[]) => writeFileSync(path.join(store, 'Con', 'Con', 'AxRuleSet', 'BPRules.xml'),
      `<RuleSet><Rules>${rules.map(r => `<Rule><Moniker>${r}</Moniker></Rule>`).join('')}</Rules></RuleSet>`);
    ruleSet('BPErrorMenuHasImage');
    xppbpExits(all(2));
    const r = await checkModel();
    // ConA, ConName and ConKind are one object each, but only an enum is of a kind a rule list leaves out.
    expect(firstLine(r)).toContain('INCOMPLETE: xppbp processed 2 of 3 objects; skipped by the number the 1 enum, which probably no rule');
    expect(firstLine(r)).toContain('BPErrorUnknownLabel would cover enums');
    expect(replyLeavesBpUnchecked(r.content[0].text)).toBe(true);

    // Two kinds fit the number: none is named.
    object('AxConfigurationKey', 'ConKey');
    xppbpExits(all(3));
    expect(firstLine(await checkModel())).toContain('processed 3 of 4 objects; skipped are some it does not name');

    // The label rule covers enums and keys, so only the service can be the one left out.
    object('AxService', 'ConService');
    ruleSet('BPErrorUnknownLabel');
    xppbpExits(all(4));
    expect(firstLine(await checkModel())).toContain('processed 4 of 5 objects; skipped by the number the 1 service,');
    ruleSet('BPErrorMenuHasImage');

    const one = () => runBpCheckTool({ objects: [{ objectName: 'ConKind', objectType: 'enum' }] }, {}) as Promise<any>;
    xppbpExits('Enabled rules: BPErrorMenuHasImage;X\n0 elements processed.\n\nWarnings: 0\nErrors: 0\n');
    expect((await one()).content[0].text).toContain('none of the 1 rules this model enables in AxRuleSet/BPRules.xml covers the kind "enum"');

    // A rule commented out is not enabled; a model of nothing but such kinds gets the reason too.
    writeFileSync(path.join(store, 'Con', 'Con', 'AxRuleSet', 'BPRules.xml'),
      '<RuleSet><Rule><Moniker>BPErrorMenuHasImage</Moniker></Rule><!-- <Rule><Moniker>BPErrorUnknownLabel</Moniker></Rule> --></RuleSet>');
    for (const folder of ['AxClass', 'AxEdt', 'AxConfigurationKey', 'AxService']) rmSync(path.join(store, 'Con', 'Con', folder), { recursive: true });
    xppbpExits('Enabled rules: BPErrorMenuHasImage\n0 elements processed.\n\nWarnings: 0\nErrors: 0\n');
    const empty = (await checkModel()).content[0].text;
    expect(empty).toContain('processed 0 of the 1 objects');
    expect(empty).toContain('BPErrorUnknownLabel would cover enums');
  });

  it('a run that processed nothing says what the model holds', async () => {
    rmSync(path.join(store, 'Con', 'Con', 'AxClass'), { recursive: true });
    rmSync(path.join(store, 'Con', 'Con', 'AxEdt'), { recursive: true });
    object('AxEnumExtension', 'NumberSeqModule.ConExt');
    xppbpExits('Enabled rules: *\n0 elements processed.\n\nWarnings: 0\nErrors: 0\n');
    const r = await checkModel();
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain('no object xppbp checks, only: AxEnumExtension NumberSeqModule.ConExt.');
    object('AxClass', 'ConA');
    expect((await checkModel()).content[0].text).toContain('processed 0 of the 1 objects');
  });

  it('an incomplete run does not empty the findings baseline', async () => {
    const ctx = { symbolIndex: { dataDir: store } };
    xppbpExits(all(2, FINDING + 'Warnings: 1\nErrors: 0\n'));
    await checkModel(ctx);
    xppbpExits(all(1));
    await checkModel(ctx);
    xppbpExits(all(2, FINDING + 'Warnings: 1\nErrors: 0\n'));
    expect((await checkModel(ctx)).content[0].text).toContain('0 new, 1 known');
  });

  it('a batch counts only the objects it checked', async () => {
    execFileMock.mockImplementation((_f: string, a: string[], _o: any, cb: Function) =>
      cb(null, { stdout: a.some(x => x.startsWith('enumextension:')) ? "The element type 'enumextension' is invalid." : CLEAN, stderr: '' }));
    const r: any = await runBpCheckTool({ objects: [
      { objectType: 'class', objectName: 'ConA' }, { objectType: 'enum-extension', objectName: 'NumberSeqModule.ConExt' },
    ] }, {});
    expect(firstLine(r)).toContain('1 object(s) were NOT checked — 1 objects checked, 0 with findings');
  });
});
