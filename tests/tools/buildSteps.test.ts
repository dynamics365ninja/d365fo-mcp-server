import { beforeEach, describe, expect, it, vi } from 'vitest';

// build_d365fo_project: `steps` in structuredContent, what became of xref, bpCheck, dbSync, deploy
// and restartAos. A client that shows the model only structuredContent has nothing else to go by.
const m = vi.hoisted(() => ({
  files: new Map<string, string>(),
  children: [] as any[],
  spawn: vi.fn(),
  metadata: vi.fn(),
  sync: vi.fn(),
  scan: vi.fn(),
  bp: vi.fn(),
  check: vi.fn(),
  deploy: vi.fn(),
  restart: vi.fn(),
  patterns: vi.fn(),
}));
vi.mock('fs/promises', () => ({
  readFile: vi.fn(async (p: string) => {
    if (m.files.has(p)) return m.files.get(p);
    throw Object.assign(new Error('missing'), { code: 'ENOENT' });
  }),
  writeFile: vi.fn(async (p: string, text: string) => {
    m.files.set(p, text);
  }),
  unlink: vi.fn(async (p: string) => {
    m.files.delete(p);
  }),
  appendFile: vi.fn(async (p: string, text: string) => {
    m.files.set(p, (m.files.get(p) ?? '') + text);
  }),
  access: vi.fn(async (p: string) => {
    if (p.endsWith('xppc.exe') || p === 'C:\\Packages') return;
    throw new Error('missing');
  }),
  readdir: vi.fn(async () => []),
  stat: vi.fn(async () => ({ mtimeMs: 0 })),
  rm: vi.fn(),
}));
vi.mock('fs', () => ({
  openSync: vi.fn(() => 3),
  closeSync: vi.fn(),
  mkdirSync: vi.fn(),
  // The warning baseline is read and written with these.
  readFileSync: vi.fn((p: string) => {
    if (m.files.has(p)) return m.files.get(p);
    throw Object.assign(new Error('missing'), { code: 'ENOENT' });
  }),
  writeFileSync: vi.fn((p: string, text: string) => {
    m.files.set(p, text);
  }),
}));
vi.mock('child_process', () => ({
  spawn: m.spawn,
  execFile: vi.fn((_f, _a, _o, cb) => cb(null, { stdout: '', stderr: '' })),
}));
vi.mock('../../src/utils/configManager.js', () => ({
  getConfigManager: () => ({
    ensureLoaded: vi.fn(),
    getActiveXppConfig: async () => null,
    getCustomPackagesPath: async () => 'C:\\Packages',
    getMicrosoftPackagesPath: async () => 'C:\\Packages',
    getModelName: () => 'ContosoExt',
    getContext: () => ({}),
    getDevEnvironmentType: async () => 'traditional',
  }),
}));
vi.mock('../../src/utils/operationLocks.js', () => ({
  forceReleaseLock: vi.fn(),
  withOperationLock: async (_key: string, fn: any) => fn(),
}));
vi.mock('../../src/tools/write/compileLabels.js', () => ({
  compileModelLabels: async () => ({ success: true, skipped: true, message: 'No labels' }),
}));
vi.mock('../../src/tools/sdlc/compilerMetadataPrune.js', () => ({
  pruneStaleCompilerMetadata: async () => ({ removed: [], preserved: [] }),
}));
vi.mock('../../src/tools/xml/generateMetadata.js', () => ({ generateRuntimeMetadata: m.metadata }));
vi.mock('../../src/tools/sdlc/dbSync.js', () => ({ dbSyncTool: m.sync }));
vi.mock('../../src/tools/sdlc/runBpCheck.js', () => ({ runBpCheckTool: m.bp, parseBpFindings: () => [] }));
vi.mock('../../src/tools/sdlc/odataActionGuard.js', async () => ({
  ...(await vi.importActual<any>('../../src/tools/sdlc/odataActionGuard.js')),
  scanODataActions: m.scan,
}));
vi.mock('../../src/tools/sdlc/udeDeploy.js', () => ({
  checkDeployPrerequisites: m.check,
  signInForDeploy: async () => undefined,
  platformVersionRefusal: async () => undefined,
  udePackagePaths: async () => ({ customPackagesPath: 'C:\\Packages', microsoftPackagesPath: 'C:\\Packages' }),
  deployModelToUde: m.deploy,
}));
vi.mock('../../src/tools/sdlc/aosRuntime.js', () => ({ restartAosRuntime: m.restart }));
vi.mock('../../src/tools/sdlc/formPatternGuard.js', async () => ({
  ...(await vi.importActual<any>('../../src/tools/sdlc/formPatternGuard.js')),
  scanFormPatternErrors: m.patterns,
}));
import { buildProjectTool } from '../../src/tools/sdlc/buildProject.js';
import { bpCheckStep, deploySteps, restartStep, xrefStep } from '../../src/tools/sdlc/buildSteps.js';
import { withStructuredContent } from '../../src/utils/structuredOutput.js';

const finding = (n: number) => ({
  moniker: 'BPErrorDeveloperDocumentationNotDefined',
  path: `dynamics://Table/ContosoTable${n}`,
  severity: 'Warning',
  message: 'Not specified.',
});
const bpAnswer = (text: string, newFindings: number, listed = newFindings) => ({
  content: [{ type: 'text', text }],
  structuredContent: {
    model: 'ContosoExt',
    checked: 1,
    notChecked: 0,
    newFindings,
    knownFindings: 1574,
    findings: Array.from({ length: listed }, (_, i) => finding(i)),
  },
});
const textAnswer = (text: string, more: object = {}) => ({ content: [{ type: 'text', text }], ...more });

async function finish(code = 0, log = 'Errors: 0') {
  const state = [...m.files.entries()].filter(([p]) => p.includes('d365build_state')).map(([, t]) => JSON.parse(t))[0];
  m.files.set(state.logFile.replace('.log', '.xppc.err'), log);
  await m.children[m.children.length - 1].handlers.close(code);
}
const call = (extra: object = {}) => buildProjectTool({ modelName: 'ContosoExt', wait: false, ...extra }, {});
/** What a client that reads structuredContent gets of a finished build. */
async function build(steps: object, code = 0, log?: string): Promise<any> {
  await call(steps);
  await finish(code, log);
  return withStructuredContent('build_d365fo_project', await call()).structuredContent;
}
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

beforeEach(() => {
  vi.clearAllMocks();
  m.files.clear();
  m.children.length = 0;
  m.spawn.mockImplementation(() => {
    const child = {
      pid: process.pid,
      unref: vi.fn(),
      handlers: {} as any,
      on(event: string, fn: any) {
        this.handlers[event] = fn;
      },
    };
    m.children.push(child);
    return child;
  });
  m.metadata.mockResolvedValue({ success: true, skipped: false, message: 'Generated' });
  m.scan.mockResolvedValue({ recompiled: [], missing: [], runtimeFile: null, errors: [] });
  m.bp.mockResolvedValue(bpAnswer('✅ BP Check: no new findings', 0));
  m.check.mockResolvedValue({ ok: true, dataverse: { url: 'https://contoso-dev.crm.dynamics.com' } });
  m.restart.mockResolvedValue({ status: 'ready', message: 'AOS ready' });
  m.patterns.mockResolvedValue({ errors: [], formsChecked: 0, unreadable: [] });
  m.sync.mockImplementation(async (args: any) =>
    textAnswer('✅ DB Sync completed (80s)', { syncedScope: args.tables ?? ['ContosoRentEquipmentTable'] }),
  );
});

describe('build_d365fo_project steps in structuredContent', () => {
  it('says how each step ended', async () => {
    const sc = await build({ bpCheck: true, dbSync: ['ContosoRentEquipmentTable'] });
    expect(sc.steps).toEqual({ bpCheck: { status: 'ok', newFindings: 0, knownFindings: 1574 }, dbSync: 'ok' });
    expect(sc).toMatchObject({ ok: true, status: 'succeeded' });
  });

  it('has no steps when none was asked for', async () => {
    expect(await build({})).not.toHaveProperty('steps');
  });

  // #1569: one choice of diagnostics for the text and the JSON, errors first, with the facts of the list.
  it('lists as many diagnostics as fit, the same in the text and the JSON', async () => {
    const line = (kind: string, i: number) =>
      `${kind}: [ContosoRentService.run${i}] dynamics://Class/ContosoRentService/Method/run${i}: [(${i + 1},9),(${i + 1},20)]: ${'x'.repeat(200)} ${i}`;
    const log = [
      ...Array.from({ length: 150 }, (_, i) => line('Warning', i)),
      ...Array.from({ length: 5 }, (_, i) => line('Error', 1000 + i)),
      line('Error', 1000),
    ].join('\n');
    await call({});
    await finish(1, log);
    const answer: any = withStructuredContent('build_d365fo_project', await call());
    const sc = answer.structuredContent;
    expect(sc).toMatchObject({ errors: 6, warnings: 150, total: 155, limitedBy: 'size' });
    expect(sc.diagnostics).toHaveLength(sc.listed);
    expect(sc.diagnostics.slice(0, 6).map((d: any) => d.severity)).toEqual([...Array(5).fill('error'), 'warning']);
    expect(JSON.stringify(sc).length).toBeLessThanOrEqual(16_000);
    const text: string = answer.content[0].text;
    expect(text).toContain(`Listed ${sc.listed} of 155 diagnostics (stopped by reply size).`);
    expect(text.match(/^\d+\. (🔴|🟡)/gmu)).toHaveLength(sc.listed);
    expect(sc.notes[0]).toMatch(/The complete log is .*\.log/);
  });

  it('has no steps after a failed compile', async () => {
    const sc = await build({ bpCheck: true, dbSync: true }, 1, 'Errors: 1');
    expect(sc.status).toBe('failed');
    expect(sc).not.toHaveProperty('steps');
    expect(m.sync).not.toHaveBeenCalled();
  });

  it('names the tables when the server chose them', async () => {
    expect((await build({ dbSync: true })).steps).toEqual({
      dbSync: { status: 'ok', tables: ['ContosoRentEquipmentTable'] },
    });
  });

  it('says a sync was a full one, and which names the index does not know', async () => {
    m.sync.mockResolvedValue(textAnswer('✅ DB Sync completed', { syncedScope: 'full', notInIndex: ['ContosoTypo'] }));
    expect((await build({ dbSync: true })).steps.dbSync).toEqual({
      status: 'ok',
      scope: 'full',
      notInIndex: ['ContosoTypo'],
    });
  });

  it('puts a failed sync in the summary, with the reason and the log', async () => {
    m.sync.mockResolvedValue(
      textAnswer(
        '❌ DB Sync failed — SyncEngine never reported completion (9s)\n\n=== SyncEngine Parameters ===\nSyncMode: PartialList',
        { isError: true },
      ),
    );
    const sc = await build({ dbSync: true });
    expect(sc.ok).toBe(false);
    expect(sc.summary).toContain('Build succeeded; database sync FAILED');
    expect(sc.steps.dbSync).toMatchObject({
      status: 'failed',
      reason: 'DB Sync failed — SyncEngine never reported completion (9s)',
    });
    expect(m.files.get(sc.steps.dbSync.log)).toContain('SyncMode: PartialList');
  });

  it('says nothing was synced for an empty table list', async () => {
    expect((await build({ dbSync: [] })).steps.dbSync).toMatchObject({ status: 'notRun' });
    expect(m.sync).not.toHaveBeenCalled();
  });

  it('lists new BP findings with rule, path and message', async () => {
    m.bp.mockResolvedValue(bpAnswer('⚠️ BP Check completed with issues', 1));
    expect((await build({ bpCheck: true })).steps.bpCheck).toEqual({
      status: 'findings',
      newFindings: 1,
      knownFindings: 1574,
      findings: [
        {
          moniker: 'BPErrorDeveloperDocumentationNotDefined',
          path: 'dynamics://Table/ContosoTable0',
          message: 'Not specified.',
        },
      ],
    });
  });

  it('lists 20 findings at most and names the file with all of them', async () => {
    m.bp.mockResolvedValue(bpAnswer('⚠️ BP Check completed with issues\nall of them', 134, 100));
    const step = (await build({ bpCheck: true })).steps.bpCheck;
    expect(step).toMatchObject({ newFindings: 134 });
    expect(step.findings).toHaveLength(20);
    expect(m.files.get(step.log)).toContain('all of them');
  });

  it('reports a BP check that did not run as failed', async () => {
    m.bp.mockResolvedValue(
      textAnswer('❌ BP Check did NOT run — nothing was verified.\n\nModel: ContosoExt\n\nxppbp.exe printed its help', {
        isError: true,
      }),
    );
    const sc = await build({ bpCheck: true });
    expect(sc.steps.bpCheck).toMatchObject({
      status: 'failed',
      reason: 'BP Check did NOT run — nothing was verified. xppbp.exe printed its help',
    });
    expect(sc.ok).toBe(true); // the BP check stays advisory
  });

  it('reports a BP check that threw as failed', async () => {
    m.bp.mockRejectedValue(new Error('no xppbp.exe'));
    expect((await build({ bpCheck: true })).steps.bpCheck).toMatchObject({
      status: 'failed',
      reason: expect.stringContaining('no xppbp.exe'),
    });
  });

  it('keeps the tables of both syncs when the collecting call names another one', async () => {
    await call({ dbSync: true });
    await finish();
    const result = await call({ dbSync: ['ContosoOtherTable'] });
    expect((result.structuredContent as any).steps.dbSync).toEqual({
      status: 'ok',
      tables: ['ContosoRentEquipmentTable', 'ContosoOtherTable'],
    });
  });

  it('gives a call waiting on the same build the steps only it asked for', async () => {
    const first = buildProjectTool({ modelName: 'ContosoExt', dbSync: ['ContosoRentEquipmentTable'] }, {});
    for (let i = 0; i < 200 && m.children.length === 0; i++) await sleep(50);
    await sleep(1_100); // the first call reads the state first, so it is the one that renders
    const second = buildProjectTool({ modelName: 'ContosoExt', bpCheck: true, xref: true }, {});
    await sleep(1_200);
    await finish();
    const [rendered, waited] = (await Promise.all([first, second])) as any[];
    expect(rendered.structuredContent.steps).toEqual({ dbSync: 'ok' });
    expect(waited.structuredContent.steps).toMatchObject({
      dbSync: 'ok',
      bpCheck: { status: 'ok', knownFindings: 1574 },
      xref: { status: 'notRun' },
    });
  }, 20_000);

  it('marks a step as unconfirmed when another process collected the build', async () => {
    await call({});
    const waiting = buildProjectTool({ modelName: 'ContosoExt', dbSync: true, waitTimeoutMs: 8_000 }, {});
    await sleep(1_200);
    for (const key of [...m.files.keys()].filter(k => k.includes('d365build_state'))) m.files.delete(key);
    expect(((await waiting) as any).structuredContent.steps).toMatchObject({ dbSync: { status: 'unconfirmed' } });
  }, 20_000);
});

describe('compiler warnings of a green build', () => {
  const log = (...classes: string[]) =>
    [
      ...classes.map(
        c => `Compile Warning: Class Method dynamics://Class/${c}/Method/run: [(8,5),(9,6)]: 'Server' is deprecated.`,
      ),
      'Errors: 0',
    ].join('\n');
  const context = { symbolIndex: { dataDir: 'C:\\data' } };
  /** One finished build; only the warning baseline is kept for the next one. */
  async function green(...classes: string[]): Promise<any> {
    const run = () => buildProjectTool({ modelName: 'ContosoExt', wait: false }, context);
    await run();
    await finish(0, log(...classes));
    const answer = withStructuredContent('build_d365fo_project', await run()).structuredContent;
    for (const p of [...m.files.keys()]) if (!p.includes('warning-baseline')) m.files.delete(p);
    return answer;
  }

  it('counts the known ones beside the new ones and lists only the new', async () => {
    const first = await green('ContosoRentCalc', 'ContosoRentPost');
    expect(first).not.toHaveProperty('knownWarnings'); // nothing to compare with: all are listed
    expect(first.diagnostics).toHaveLength(2);

    expect(await green('ContosoRentCalc', 'ContosoRentPost')).toMatchObject({
      warnings: 0,
      knownWarnings: 2,
      diagnostics: [],
    });
    expect(await green('ContosoRentCalc', 'ContosoRentPost', 'ContosoRentNew')).toMatchObject({
      warnings: 1,
      knownWarnings: 2,
      diagnostics: [{ object: 'ContosoRentNew' }],
    });
  });
});

describe('steps that fail', () => {
  const synced = textAnswer('✅ DB Sync completed (8s)', { syncedScope: ['ContosoRentEquipmentTable'] });
  const syncFailed = textAnswer('❌ DB Sync failed — SyncEngine never reported completion (9s)', { isError: true });

  it('keeps the build mode in the reply', async () => {
    expect((await build({ dbSync: true })).mode).toBe('incremental');
    m.files.clear();
    expect((await build({ fullBuild: true })).mode).toBe('full build');
  });

  it('names a deployment log only when the deployment wrote one', async () => {
    m.check
      .mockResolvedValueOnce({ ok: true, dataverse: {} })
      .mockResolvedValueOnce({ ok: false, message: 'Sign-in expired. Nothing was built.' });
    const early = await build({ deploy: true });
    expect(early.summary).toContain('deployment FAILED');
    expect(early.steps.deploy).toEqual({ status: 'failed', reason: 'Sign-in expired. Nothing was deployed.' });
    m.files.clear();
    // As udeDeploy.ts words it: the text ends with the log it wrote.
    m.deploy.mockImplementation(async (o: any) => ({
      failed: true,
      section: `\n\n--- Deployment (deploy) — FAILED, the build did not ---\n❌ Upload failed.\nLog: ${o.logFile}`,
    }));
    const late = await build({ deploy: true, dbSync: true });
    expect(late.steps.deploy).toMatchObject({ status: 'failed', log: expect.stringMatching(/\.deploy\.log$/) });
    expect(late.steps.dbSync).toMatchObject({ status: 'failed' });
  });

  it('restarts the AOS and says so, or says what blocked it', async () => {
    const restart = { restartAos: true, aosUrl: 'https://dev.example.test/', dbSync: true };
    expect((await build(restart)).steps).toMatchObject({ dbSync: { status: 'ok' }, restartAos: 'ok' });
    m.files.clear();
    m.sync.mockResolvedValue(syncFailed);
    expect((await build(restart)).steps).toMatchObject({
      dbSync: { status: 'failed' },
      restartAos: { status: 'notRun', reason: expect.stringContaining('sync did not succeed') },
    });
  });

  it('gives the cause of a sync that timed out, which dbSync.ts puts after all output', async () => {
    m.sync.mockResolvedValue(
      textAnswer(
        `❌ DB Sync failed:\n\n=== SyncEngine Parameters ===\n${'TableList: \n'.repeat(80)}SyncEngine timed out after 15 minutes`,
        { isError: true },
      ),
    );
    expect((await build({ dbSync: true })).steps.dbSync.reason).toBe(
      'DB Sync failed: SyncEngine timed out after 15 minutes',
    );
  });

  it('fails the build reply when the sync gave no output', async () => {
    m.sync.mockResolvedValue(textAnswer(''));
    expect(await build({ dbSync: true })).toMatchObject({ ok: false, steps: { dbSync: { status: 'failed' } } });
  });

  it('keeps form pattern errors in the summary when the sync failed too', async () => {
    m.patterns.mockResolvedValue({
      errors: [{ form: 'ContosoRentForm', rule: 'FP001', path: 'Design', excerpt: 'x' }],
      formsChecked: 1,
      unreadable: [],
    });
    m.sync.mockResolvedValue(syncFailed);
    const sc = await build({ dbSync: true });
    expect(sc.summary).toContain('form pattern errors');
    expect(sc.steps.dbSync).toMatchObject({ status: 'failed' });
  });

  it.each([
    ['of the build it waited on', syncFailed, synced],
    ['of its own', synced, syncFailed],
  ])(
    'tells a waiting call about a failed sync %s',
    async (_which, shared, own) => {
      m.sync.mockResolvedValueOnce(shared).mockResolvedValueOnce(own);
      const first = buildProjectTool({ modelName: 'ContosoExt', dbSync: true }, {});
      for (let i = 0; i < 200 && m.children.length === 0; i++) await sleep(50);
      await sleep(1_100);
      const second = buildProjectTool({ modelName: 'ContosoExt', dbSync: ['ContosoOtherTable'] }, {});
      await sleep(1_200);
      await finish();
      await first;
      const sc = withStructuredContent('build_d365fo_project', await second).structuredContent;
      expect(sc).toMatchObject({
        ok: false,
        summary: expect.stringContaining('database sync FAILED'),
        steps: { dbSync: { status: 'failed' } },
      });
    },
    20_000,
  );
});

describe('step entries', () => {
  it('bpCheck: a baseline is not required, and notes that change the reading stay', () => {
    expect(bpCheckStep('✅ BP Check: no findings', { findings: [] })).toBe('ok');
    expect(
      bpCheckStep(
        '⚠️ BP Check completed with issues\n\nLikely label false positives: 1 BPErrorUnknownLabel. Do not create these labels again.\n  • x',
        { findings: [finding(1)] },
      ),
    ).toMatchObject({ status: 'findings', notes: [expect.stringContaining('Do not create these labels again')] });
    expect(
      bpCheckStep(
        '⚠️ BP Check: no findings in what was checked — INCOMPLETE: xppbp processed 3 of 9 objects; skipped forms — NOT checked, xppbp does not check: reports',
        { newFindings: 0, knownFindings: 0, findings: [] },
      ),
    ).toMatchObject({ status: 'ok', notes: ['INCOMPLETE: xppbp processed 3 of 9 objects; skipped forms', 'NOT checked, xppbp does not check: reports'] });
  });

  it('bpCheck: issues the parser cannot read are not a clean check', () => {
    expect(bpCheckStep('⚠️ BP Check completed with issues', { findings: [] }, 'bp.txt')).toMatchObject({
      status: 'findings',
      log: 'bp.txt',
    });
  });

  it('xref: refreshed, failed, not part of the build', () => {
    expect(xrefStep({ result: { status: 'updated' } }, true)).toBe('ok');
    expect(xrefStep({ result: { status: 'failed', detail: 'Login failed', outputFile: 'x.log' } }, true)).toEqual({
      status: 'failed',
      reason: 'find_references may still answer from older data. Login failed',
      log: 'x.log',
    });
    expect(xrefStep(undefined, true)).toMatchObject({ status: 'notRun' });
    expect(xrefStep(undefined, false)).toBeUndefined();
  });

  it('deploy: takes the sync with it', () => {
    expect(deploySteps('\n\n--- Deployment (deploy) ---\n✅ Deployed ContosoExt', false, true)).toEqual({
      deploy: 'ok',
      dbSync: { status: 'ok', scope: 'full' },
    });
    expect(
      deploySteps(
        '\n\n--- Deployment (deploy) — FAILED, the build did not ---\n❌ Timed out. Log: d.log',
        true,
        true,
        'd.log',
      ),
    ).toMatchObject({
      deploy: { status: 'failed', reason: 'Timed out. Log: d.log', log: 'd.log' },
      dbSync: { status: 'failed' },
    });
  });

  it('restartAos: blocked is not run, not ready is failed', () => {
    expect(restartStep({ status: 'ready', message: 'x' })).toBe('ok');
    expect(restartStep({ status: 'blocked', message: 'AOS restart blocked: sync' })).toEqual({
      status: 'notRun',
      reason: 'AOS restart blocked: sync',
    });
    expect(restartStep({ status: 'not-ready', message: 'No answer' })).toEqual({
      status: 'failed',
      reason: 'No answer',
    });
  });
});
