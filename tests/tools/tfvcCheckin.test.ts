import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// TF.exe and the configuration stand in for the VM: nothing here runs tf or reaches Azure DevOps.
const env = vi.hoisted(() => ({ root: '', candidates: ['TF.exe'], blindTf: '', calls: [] as Array<{ tf: string; args: string[]; pat?: string }>, checkinOutput: '', statusXml: '', statusDetailed: '', historyOutput: '', checkinCode: 0, fail: {} as Record<string, { code: number; stderr: string }>, mappings: true }));

vi.mock('../../src/tools/sdlc/tfvc/tfExe.js', async importOriginal => ({
  ...(await importOriginal<typeof import('../../src/tools/sdlc/tfvc/tfExe.js')>()),
  tfCandidates: vi.fn(async () => env.candidates),
  runTf: vi.fn(async (tf: string, args: string[], options: { pat?: string }) => {
    env.calls.push({ tf, args, pat: options.pat });
    if (tf === env.blindTf) return { code: 100, stdout: '', stderr: 'Unable to determine the source control server.', timedOut: false };
    const failure = env.fail[args[1]];
    if (failure) return { stdout: '', timedOut: false, ...failure };
    if (args[1] === 'workfold' && !env.mappings) {
      return { code: 0, stdout: 'Workspace : DEVVM (dev.user)\nCollection: https://dev.azure.com/contoso/\nThis workspace has no working folder mappings.\n', stderr: '', timedOut: false };
    }
    if (args[1] === 'status') return { code: 0, stdout: args.includes('/format:xml') ? env.statusXml : env.statusDetailed, stderr: '', timedOut: false };
    if (args[1] === 'workfold') {
      const stdout = `Workspace : DEVVM (other.user)\nCollection: https://dev.azure.com/contoso/\n $/Proj/Metadata: ${env.root}\n $/Proj/Project: C:\\Users\\dev\\source\\repos\n`;
      return { code: 0, stdout, stderr: '', timedOut: false };
    }
    if (args[1] === 'checkin') return { code: env.checkinCode, stdout: env.checkinOutput, stderr: '', timedOut: false };
    if (args[1] === 'history') return { code: 0, stdout: env.historyOutput, stderr: '', timedOut: false };
    if (args[1] === 'diff') return { code: 0, stdout: '﻿File: ContosoRentHelper.xml\n-a\n+b\n﻿File: ContosoOther.xml\n', stderr: '', timedOut: false };
    if (args[1] === 'view' && args.includes('/version:C1')) return { code: 100, stdout: '', stderr: 'No file matches.', timedOut: false };
    if (args[1] === 'view') {
      const output = args.find(a => a.startsWith('/output:'))!.slice('/output:'.length);
      (await import('node:fs')).writeFileSync(output, '﻿<AxClass><Name>ContosoRentHelper</Name></AxClass>');
      return { code: 0, stdout: '', stderr: '', timedOut: false };
    }
    return { code: 0, stdout: '', stderr: '', timedOut: false };
  }),
}));
vi.mock('../../src/utils/configManager.js', async importOriginal => ({
  ...(await importOriginal<typeof import('../../src/utils/configManager.js')>()),
  getConfigManager: () => ({
    getModelName: () => 'ContosoExt',
    getProjectPath: async () => null,
    getCustomPackagesPath: async () => null,
    getPackagePath: () => env.root,
  }),
}));
vi.mock('../../src/metadata/modelInventory.js', async importOriginal => {
  const actual = await importOriginal<typeof import('../../src/metadata/modelInventory.js')>();
  return {
    ...actual,
    scanDescriptors: () => ({
      models: [{
        name: 'ContosoExt', displayName: 'ContosoExt', description: '', id: 1, layer: 14, publisher: 'Contoso', modelModule: 'ContosoExt',
        customization: 'Allow', version: { major: 1, minor: 0, build: 0, revision: 0 }, moduleReferences: [], root: env.root,
        packageName: 'ContosoExt', descriptorPath: path.join(env.root, 'ContosoExt', 'Descriptor', 'ContosoExt.xml'),
        modelFolder: path.join(env.root, 'ContosoExt', 'ContosoExt'),
      }],
      packages: new Map([['contosoext', 'ContosoExt']]),
      roots: [env.root],
    }),
  };
});

const { tfvcTool, tfvcDeps } = await import('../../src/tools/sdlc/tfvcTool.js');
const { tfvcWorkspaceChanges } = await import('../../src/tools/sdlc/tfvcTool.js');
const { undoLastModificationTool } = await import('../../src/tools/sdlc/undoLastModification.js');
const parse = (r: { content: Array<{ text: string }> }) => JSON.parse(r.content[0].text);

describe.runIf(process.platform === 'win32')('tfvc checkin', () => {
  let file: string;
  const patches: Array<{ url: string; body: unknown }> = [];
  let failPatchFor: number | undefined;

  beforeEach(() => {
    env.root = fs.mkdtempSync(path.join(os.tmpdir(), 'tfvc-test-'));
    const dir = path.join(env.root, 'ContosoExt', 'ContosoExt', 'AxClass');
    fs.mkdirSync(dir, { recursive: true });
    file = path.join(dir, 'ContosoRentHelper.xml');
    fs.writeFileSync(file, '<AxClass />');
    // A pending edit in scope, one out of scope (another project's folder), and a detected add.
    env.statusXml = `<Status><PendingSet name="DEVVM"><PendingChanges><PendingChange chg="Edit" local="${file}" type="File" />` +
      `<PendingChange chg="Edit" local="C:\\Users\\dev\\source\\repos\\ContosoOther\\ContosoOther.rnrproj" type="File" /></PendingChanges></PendingSet></Status>`;
    env.statusDetailed = `Detected Changes:
----------
$/Proj/ContosoNew.xml
  Change     : add
  Local item : [DEVVM] ${path.join(dir, 'ContosoNew.xml')}

1 change(s), 1 detected change(s)
`;
    env.checkinOutput = 'Checking in edit: ContosoRentHelper.xml\r\n\r\nChangeset #4711 checked in.\r\n';
    env.calls = [];
    env.candidates = ['TF.exe'];
    env.blindTf = '';
    env.checkinCode = 0;
    env.fail = {};
    env.mappings = true;
    patches.length = 0;
    failPatchFor = undefined;
    vi.stubEnv('D365FO_TFVC_ENABLED', 'true');
    vi.stubEnv('AZURE_DEVOPS_PAT', 'secret-pat');
    tfvcDeps.fetcher = async (url, init) => {
      if (init.method === 'PATCH') {
        patches.push({ url, body: JSON.parse(String(init.body)) });
        return new Response(JSON.stringify({ message: 'boom' }), { status: url.includes(`/workitems/${failPatchFor}?`) ? 400 : 200 });
      }
      if (url.includes('/workitemtypes/')) {
        return new Response(JSON.stringify({ transitions: { Active: [{ to: 'Resolved', actions: ['Microsoft.VSTS.Actions.Checkin'] }] } }), { status: 200 });
      }
      return new Response(JSON.stringify({ value: [
        { id: 10, fields: { 'System.Title': 'Rent', 'System.State': 'Active', 'System.WorkItemType': 'Bug', 'System.TeamProject': 'Proj' } },
        { id: 11, fields: { 'System.Title': 'Lease', 'System.State': 'Active', 'System.WorkItemType': 'Bug', 'System.TeamProject': 'Proj' } },
      ] }), { status: 200 });
    };
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    fs.rmSync(env.root, { recursive: true, force: true });
  });

  const args = { action: 'checkin', comment: 'Rent helper', workItems: [{ id: 10, action: 'resolve' }, { id: 11, action: 'associate' }] };

  it('dry run shows the pending files and the work item plan, and commits nothing', async () => {
    const r = parse(await tfvcTool(args));
    expect(r.dryRun).toBe(true);
    expect(r.files).toEqual([file]);
    expect(r.detectedNotIncluded).toHaveLength(1);
    expect(r.workItems).toEqual([
      { id: 10, type: 'Bug', title: 'Rent', state: 'Active', action: 'resolve', targetState: 'Resolved', targetFrom: 'process' },
      { id: 11, type: 'Bug', title: 'Lease', state: 'Active', action: 'associate' },
    ]);
    expect(env.calls.some(c => c.args[1] === 'checkin')).toBe(false);
    expect(patches).toEqual([]);
  });

  it('checks in the explicit file list, then links and resolves each work item', async () => {
    const r = parse(await tfvcTool({ ...args, dryRun: false }));
    expect(r).toMatchObject({ checkedIn: true, changeset: 4711, files: 1 });
    const checkin = env.calls.find(c => c.args[1] === 'checkin')!;
    expect(checkin.args).toEqual(['vc', 'checkin', '/comment:Rent helper', '/noprompt', file]);
    expect(checkin.pat).toBe('secret-pat');
    expect(checkin.args.join(' ')).not.toContain('ContosoOther');
    expect(patches.map(p => p.url)).toEqual([
      'https://dev.azure.com/contoso/_apis/wit/workitems/10?api-version=7.1',
      'https://dev.azure.com/contoso/_apis/wit/workitems/11?api-version=7.1',
    ]);
    expect(patches[0].body).toEqual([
      { op: 'add', path: '/relations/-', value: { rel: 'ArtifactLink', url: 'vstfs:///VersionControl/Changeset/4711', attributes: { name: 'Fixed in Changeset' } } },
      { op: 'add', path: '/fields/System.State', value: 'Resolved' },
    ]);
    expect((patches[1].body as unknown[]).length).toBe(1);
    expect(JSON.stringify(r)).not.toContain('secret-pat');
  });

  it('reports a failed work item update without calling the check-in failed', async () => {
    failPatchFor = 11;
    const result = await tfvcTool({ ...args, dryRun: false });
    const r = parse(result);
    expect(result.isError).toBeUndefined();
    expect(r.checkedIn).toBe(true);
    expect(r.workItemsFailed).toBe(1);
    expect(r.workItems[1]).toMatchObject({ id: 11, updated: false });
    expect(r.message).toMatch(/4711 IS checked in/);
  });

  it('stops before the check-in when a work item does not exist', async () => {
    const r = parse(await tfvcTool({ ...args, workItems: [{ id: 99, action: 'associate' }], dryRun: false }));
    expect(r.code).toBe('TFVC_WORKITEM_INVALID');
    expect(env.calls.some(c => c.args[1] === 'checkin')).toBe(false);
  });

  it('refuses a detected file that was never pended, and a comment that TF.exe would read as a file', async () => {
    const detected = path.join(path.dirname(file), 'ContosoNew.xml');
    expect(parse(await tfvcTool({ action: 'checkin', comment: 'x y z', paths: [detected], dryRun: false })).code).toBe('TFVC_NOT_PENDING');
    expect(parse(await tfvcTool({ action: 'checkin', comment: '@C:\\secrets.txt', dryRun: false })).code).toBe('TFVC_BAD_COMMENT');
  });

  it('runs status on the scope roots, never on the packages root', async () => {
    await tfvcTool({ action: 'status' });
    const targets = env.calls.filter(c => c.args[1] === 'status').map(c => c.args[2]);
    expect(targets).toContain(path.join(env.root, 'ContosoExt', 'ContosoExt'));
    expect(targets).not.toContain(env.root);
  });

  it('reads the history of a file with the PAT, newest first', async () => {
    env.historyOutput = [
      '-------------------------------------------------------------------------------',
      'Changeset: 4711',
      'User: dev.user',
      'Date: Thursday, November 12, 2026 1:31:44 PM',
      '',
      'Comment:',
      '  Rent helper: round the deposit',
      '',
      'Items:',
      '  edit $/Proj/Metadata/ContosoExt/ContosoExt/AxClass/ContosoRentHelper.xml',
      '',
      'Work Items:',
      '  ID   Type  State     Assigned To  Title',
      '  ---- ----- --------- ------------ -----',
      '  1234 Bug   Resolved  dev.user     Deposit rounding',
      '',
      '-------------------------------------------------------------------------------',
      'Changeset: 4700',
      'User: dev.user',
      'Date: Monday, November 2, 2026 9:00:00 AM',
      '',
      'Comment:',
      '  Rent helper',
      '',
      'Items:',
      '  add $/Proj/Metadata/ContosoExt/ContosoExt/AxClass/ContosoRentHelper.xml',
      '  delete $/Proj/Metadata/ContosoExt/ContosoExt/AxClass/ContosoOldHelper.xml;X102',
      '',
    ].join('\r\n');
    const r = parse(await tfvcTool({ action: 'history', path: file, top: 5 }));
    expect(r.changesets).toEqual([
      { changeset: 4711, user: 'dev.user', date: 'Thursday, November 12, 2026 1:31:44 PM', comment: 'Rent helper: round the deposit',
        items: [{ change: 'edit', path: '$/Proj/Metadata/ContosoExt/ContosoExt/AxClass/ContosoRentHelper.xml' }], workItems: [1234] },
      { changeset: 4700, user: 'dev.user', date: 'Monday, November 2, 2026 9:00:00 AM', comment: 'Rent helper',
        items: [
          { change: 'add', path: '$/Proj/Metadata/ContosoExt/ContosoExt/AxClass/ContosoRentHelper.xml' },
          { change: 'delete', path: '$/Proj/Metadata/ContosoExt/ContosoExt/AxClass/ContosoOldHelper.xml', deletionId: 102 },
        ], workItems: [] },
    ]);
    const call = env.calls.find(c => c.args[1] === 'history')!;
    // Through the server path: reading needs no permission on the workspace, which may be someone else's.
    expect(call.args).toEqual(['vc', 'history', '$/Proj/Metadata/ContosoExt/ContosoExt/AxClass/ContosoRentHelper.xml', '/noprompt',
      '/format:detailed', '/stopafter:5', '/collection:https://dev.azure.com/contoso']);
    expect(call.pat).toBe('secret-pat');
  });

  it('shows a file at an older version through a temp file, without the BOM, and removes the temp file', async () => {
    const r = parse(await tfvcTool({ action: 'view', path: file, version: 'C4700' }));
    expect(r).toMatchObject({ version: 'C4700', server: '$/Proj/Metadata/ContosoExt/ContosoExt/AxClass/ContosoRentHelper.xml', content: '<AxClass><Name>ContosoRentHelper</Name></AxClass>' });
    expect(env.calls.find(c => c.args[1] === 'view')!.args[2]).toBe('$/Proj/Metadata/ContosoExt/ContosoExt/AxClass/ContosoRentHelper.xml');
    const output = env.calls.find(c => c.args[1] === 'view')!.args.find(a => a.startsWith('/output:'))!.slice('/output:'.length);
    expect(fs.existsSync(output)).toBe(false);
  });

  it('diffs two versions of any mapped file, but pends changes only inside the scope', async () => {
    const outside = 'C:\\Users\\dev\\source\\repos\\ContosoOther\\ContosoOther.rnrproj';
    const r = await tfvcTool({ action: 'diff', paths: [outside], version: 'C4700~C4711' });
    expect(r.isError).toBeUndefined();
    const call = env.calls.find(c => c.args[1] === 'diff')!;
    expect(call.args).toContain('/version:C4700~C4711');
    // tf vc diff 17.x has no /collection ("Unrecognized command option"): it uses the cwd's workspace cache.
    expect(call.args.some(a => a.startsWith('/collection'))).toBe(false);
    expect(call.args).toContain('$/Proj/Project/ContosoOther/ContosoOther.rnrproj');
    expect(call.pat).toBe('secret-pat');
    expect(parse(await tfvcTool({ action: 'add', paths: [outside] })).code).toBe('TFVC_PATH_REFUSED');
  });

  it('diffs one older version against the latest checked in, without the byte-order marks TF.exe writes', async () => {
    const r = parse(await tfvcTool({ action: 'diff', paths: [file], version: 'C4700' }));
    expect(r.diff).toBe('File: ContosoRentHelper.xml\n-a\n+b\nFile: ContosoOther.xml\n');
    expect(env.calls.find(c => c.args[1] === 'diff')!.args).toContain('/version:C4700~T');
  });

  it('says a file did not exist at a version instead of a bare tf failure', async () => {
    const r = parse(await tfvcTool({ action: 'view', path: file, version: 'C1' }));
    expect(r.code).toBe('TFVC_VIEW_FAILED');
    expect(r.message).toMatch(/did not exist at that version/);
  });

  it('answers wrong parameters with a readable message, not the raw validation dump', async () => {
    const r = parse(await tfvcTool({ action: 'diff', path: file, version: 'C1' }));
    expect(r.code).toBe('TFVC_BAD_INPUT');
    expect(r.message).toMatch(/diff take paths \(a list\)/);
    expect(r.issues.length).toBeGreaterThan(0);
  });

  it('never lets TF.exe prompt: a sign-in dialog would hang the hidden process', async () => {
    await tfvcTool(args);
    await tfvcTool({ action: 'delete', paths: [file], confirmed: true });
    await tfvcTool({ action: 'history', path: file });
    const prompting = env.calls.filter(c => !c.args.includes('/noprompt')).map(c => c.args.slice(0, 2).join(' '));
    expect(env.calls.map(c => c.args[1])).toEqual(expect.arrayContaining(['status', 'workfold', 'delete', 'history']));
    expect(prompting).toEqual([]);
  });

  it('undoes through d365fo_file only a pending change inside the scope', async () => {
    const outside = 'C:\\Users\\dev\\source\\repos\\ContosoOther\\ContosoOther.rnrproj';
    const refused = await undoLastModificationTool({ filePath: outside }, {} as never);
    expect(refused.isError).toBe(true);
    expect(refused.content[0].text).toMatch(/outside the TFVC scope/);
    expect(env.calls.some(c => c.args[1] === 'undo')).toBe(false);

    const done = await undoLastModificationTool({ filePath: file }, {} as never);
    expect(done.isError).toBeUndefined();
    expect(env.calls.find(c => c.args[1] === 'undo')!.args).toEqual(['vc', 'undo', '/noprompt', file]);
  });

  it('reads the collection from the workspace for every call, so a switched project is not answered from the old one', async () => {
    await tfvcTool({ action: 'workitem', ids: [10] });
    await tfvcTool({ action: 'workitem', ids: [10] });
    expect(env.calls.filter(c => c.args[1] === 'workfold')).toHaveLength(2);
  });

  it('cuts a changeset with very many items, keeping the file that was asked about', async () => {
    const own = '$/Proj/Metadata/ContosoExt/ContosoExt/AxClass/ContosoRentHelper.xml';
    env.historyOutput = [
      '-------------------------------------------------------------------------------',
      'Changeset: 4000', 'User: dev.user', '', 'Items:',
      ...Array.from({ length: 200 }, (_, i) => `  add $/Proj/Metadata/ContosoExt/ContosoExt/AxClass/ContosoImport${i}.xml`),
      `  add ${own}`, '',
    ].join('\r\n');
    const [changeset] = parse(await tfvcTool({ action: 'history', path: file })).changesets;
    expect(changeset.itemsTotal).toBe(201);
    expect(changeset.items).toHaveLength(50);
    expect(changeset.items[0].path).toBe(own);
  });

  it('answers a diff of an unmapped file without running tf diff, which would go to the server', async () => {
    env.mappings = false;
    const r = parse(await tfvcTool({ action: 'diff', paths: [file] }));
    expect(r).toMatchObject({ code: 'TFVC_UNMAPPED', unmapped: [file] });
    expect(env.calls.some(c => c.args[1] === 'diff')).toBe(false);
  });

  it('names a missing sign-in of a local command, without telling the user to set a PAT it does not use', async () => {
    env.fail.diff = { code: 100, stderr: 'TF30063: You are not authorized to access dev.azure.com/contoso.' };
    const r = parse(await tfvcTool({ action: 'diff', paths: [file] }));
    expect(r.code).toBe('TFVC_AUTH');
    expect(r.message).toMatch(/does not use the PAT/);
    expect(r.message).toMatch(/Visual Studio/);
  });

  it('calls an exit 1 partial only when there are several files', async () => {
    env.fail.undo = { code: 1, stderr: 'No pending changes were found.' };
    const other = path.join(path.dirname(file), 'ContosoOther.xml');
    expect(parse(await tfvcTool({ action: 'undo', paths: [file], confirmed: true })).code).toBe('TFVC_COMMAND_FAILED');
    expect(parse(await tfvcTool({ action: 'undo', paths: [file, other], confirmed: true })).code).toBe('TFVC_PARTIAL');
  });

  it('reports a command on an unmapped file as unmapped, keeping what TF.exe said', async () => {
    env.mappings = false;
    env.fail.delete = { code: 1, stderr: 'The item could not be found in your workspace.' };
    const r = parse(await tfvcTool({ action: 'delete', paths: [file], confirmed: true }));
    expect(r).toMatchObject({ code: 'TFVC_UNMAPPED', unmapped: [file] });
    expect(r.output).toMatch(/could not be found/);
  });

  it('does not suggest a check-in when nothing in scope is mapped', async () => {
    env.fail.status = { code: 100, stderr: 'There is no working folder mapping for the folder.' };
    const r = parse(await tfvcTool({ action: 'status' }));
    expect(r.unmapped.length).toBeGreaterThan(0);
    expect(r.nextStep).toMatch(/nothing to pend or check in/);
    env.fail = {};
    expect(parse(await tfvcTool({ action: 'status' })).nextStep).toMatch(/checkin/);
  });

  it('works with the TF.exe that knows the workspace, not with one listed before it', async () => {
    env.candidates = ['blind\\TF.exe', 'TF.exe'];
    env.blindTf = 'blind\\TF.exe';
    const s = parse(await tfvcTool({ action: 'status' }));
    expect(s.errors).toBeUndefined();
    expect(s.pending).toHaveLength(1);
    expect((await tfvcTool({ action: 'history', path: file })).isError).toBeUndefined();
    expect((await undoLastModificationTool({ filePath: file }, {} as never)).isError).toBeUndefined();
    expect(env.calls.filter(c => c.tf === env.blindTf).every(c => c.args[1] === 'workfold')).toBe(true);
  });

  it('reads the workspace changes with the TF.exe that knows the workspace', async () => {
    env.candidates = ['blind\\TF.exe', 'TF.exe'];
    env.blindTf = 'blind\\TF.exe';
    const text = await tfvcWorkspaceChanges();
    expect(text).toContain('## Pending (1)');
    expect(text).not.toMatch(/status failed/);
  });

  it('answers history of a file without a workspace as unmapped, with the TF.exe that said so', async () => {
    env.fail.workfold = { code: 100, stderr: 'Unable to determine the workspace.' };
    const r = parse(await tfvcTool({ action: 'history', path: file }));
    expect(r).toMatchObject({ code: 'TFVC_UNMAPPED', unmapped: [file], tf: 'TF.exe', exitCode: 100 });
    expect(r.message).toMatch(/tfvc\.tfPath/);
  });

  it('adds the tfPath hint to a failed local command', async () => {
    env.blindTf = 'TF.exe';
    const add = parse(await tfvcTool({ action: 'add', paths: [file] }));
    expect(add).toMatchObject({ code: 'TFVC_COMMAND_FAILED', output: expect.stringMatching(/tfvc\.tfPath/) });
    const diff = parse(await tfvcTool({ action: 'diff', paths: [file] }));
    expect(diff).toMatchObject({ code: 'TFVC_DIFF_FAILED', message: expect.stringMatching(/tfvc\.tfPath/) });
  });

  it('never looks for a workspace on a network path', async () => {
    env.candidates = ['blind\\TF.exe', 'TF.exe'];
    const r = parse(await tfvcTool({ action: 'history', path: '\\\\contoso-host\\share\\a.xml' }));
    expect(r.code).toBe('TFVC_PATH_REFUSED');
    expect(env.calls).toEqual([]);
  });

  it('names the TF.exe that does not know the workspace, with its output and the setting to change', async () => {
    env.blindTf = 'TF.exe';
    const output = 'Unable to determine the source control server.';
    const r = parse(await tfvcTool({ action: 'history', path: file }));
    expect(r).toMatchObject({ code: 'TFVC_WORKSPACE_UNKNOWN', tf: 'TF.exe', exitCode: 100, output });
    expect(r.message).toMatch(/tfvc\.tfPath/);
    const w = parse(await tfvcTool({ action: 'workitem', ids: [10] }));
    expect(w).toMatchObject({ code: 'TFVC_COLLECTION_UNKNOWN', tf: 'TF.exe', output });
    expect(w.message).toMatch(/tfvc\.tfPath.*D365FO_TFVC_COLLECTION/);
    const s = parse(await tfvcTool({ action: 'status' }));
    expect(s.errors[0]).toMatch(/source control server[\s\S]*tfvc\.tfPath/);
    // The collection URL does not replace the mappings.
    vi.stubEnv('D365FO_TFVC_COLLECTION', 'https://dev.azure.com/contoso');
    expect(parse(await tfvcTool({ action: 'history', path: file })).code).toBe('TFVC_WORKSPACE_UNKNOWN');
  });

  it('explains a workspace owned by another user instead of calling it a failed login', async () => {
    env.checkinCode = 100;
    env.checkinOutput = 'TF204017: The operation cannot be completed because the user (0000) does not have one or more required permissions (Use) for workspace DEVVM;other.user.';
    const result = await tfvcTool({ action: 'checkin', comment: 'Rent helper', dryRun: false });
    const r = parse(result);
    expect(result.isError).toBe(true);
    expect(r).toMatchObject({ code: 'TFVC_WORKSPACE_PERMISSION', workspace: 'DEVVM;other.user' });
    // Public, not PublicLimited: only Public lets another user check in.
    expect(r.message).toMatch(/\/permission:Public /);
    expect(r.message).toMatch(/PublicLimited lets them use the workspace but NOT check in/);
  });
});
