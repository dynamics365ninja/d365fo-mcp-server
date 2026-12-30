import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  isAuthFailure, isUnmapped, parseChangesetId, parseDetectedChanges, parsePendingXml, parseWorkfold, redact, serverPathFor,
  workspacePermissionDenied,
} from '../../src/tools/sdlc/tfvc/parse.js';
import {
  adoRequest, basicAuth, buildWorkItemPatch, checkinTargetState, parseWorkItemsBatch, workItemTypeUrl, workItemUrl, workItemsBatchUrl,
} from '../../src/tools/sdlc/tfvc/rest.js';
import { buildScope, checkPaths, inScope, suggestTfignore } from '../../src/tools/sdlc/tfvc/scope.js';
import { TfvcInputSchema } from '../../src/tools/sdlc/tfvc/contract.js';
import { chooseTf, loginArgs, tfCandidates } from '../../src/tools/sdlc/tfvc/tfExe.js';
import { planWorkItems, tfvcTool } from '../../src/tools/sdlc/tfvcTool.js';
import { resolveTfvcConfig } from '../../src/config/tfvc.js';
import { isToolEnabled } from '../../src/server/serverMode.js';
import type { ModelInventory, ModelEntry } from '../../src/metadata/modelInventory.js';

const PLD = 'K:\\AosService\\PackagesLocalDirectory';

// Shapes of TF.exe 17.14 output, recorded on a VM (names replaced).
const STATUS_XML = `<?xml version="1.0" encoding="utf-8"?>
<Status><PendingSet computer="DEVVM" name="DEVVM" ownerdisp="dev.user" owner="0000" ownership="1"><PendingChanges>` +
  `<PendingChange chg="Edit" date="2026-11-12T13:31:44.13+00:00" enc="1252" hash="x" itemid="71694" type="File" local="${PLD}\\ContosoExt\\ContosoExt\\AxClass\\ContosoRentHelper.xml" pcid="-123" item="$/Proj/Metadata/ContosoExt/ContosoExt/AxClass/ContosoRentHelper.xml" ver="2594" />` +
  `<PendingChange chg="Add, Edit, Encoding" type="File" local="${PLD}\\ContosoExt\\ContosoExt\\AxTable\\[Contoso] Rent &amp; Lease.xml" item="$/Proj/x.xml" />` +
  `</PendingChanges></PendingSet></Status>`;

// A folder with only detected changes: TF.exe leaves them out of the XML.
const STATUS_XML_DETECTED_ONLY = `<Status>
  <PendingSet computer="DEVVM" name="DEVVM" ownerdisp="dev.user" owner="0000" ownership="1" />
</Status>`;

const STATUS_DETAILED = `$/Proj/Metadata/ContosoExt/ContosoExt/AxClass/ContosoRentHelper.xml
  User       : dev.user
  Change     : edit
  Local item : [DEVVM] ${PLD}\\ContosoExt\\ContosoExt\\AxClass\\ContosoRentHelper.xml

-------------------------------------------------------------------------------
Detected Changes:
-------------------------------------------------------------------------------
$/Proj/Metadata/ContosoExt/ContosoExt/AxEnum/ContosoRentStatus.xml
  User       : dev.user
  Date       : Sunday, October 25, 2026 11:07:33 AM
  Lock       : none
  Change     : add
  Workspace  : DEVVM
  Local item : [DEVVM] ${PLD}\\ContosoExt\\ContosoExt\\AxEnum\\ContosoRentStatus.xml

$/Proj/Metadata/ContosoExt/ContosoExt/AxEnum/ContosoOld.xml
  User       : dev.user
  Change     : delete
  Local item : [DEVVM] ${PLD}\\ContosoExt\\ContosoExt\\AxEnum\\ContosoOld.xml

1 change(s), 2 detected change(s)
`;

const WORKFOLD = `===============================================================================
Workspace : DEVVM (dev.user)
Collection: https://dev.azure.com/contoso/
 $/Proj/Trunk/Main/Metadata: K:\\AosService\\PackagesLocalDirectory
 $/Proj/Trunk/Main/Project: C:\\Users\\dev\\source\\repos
 (cloaked) $/Proj/Trunk/Main/Old:
`;

function model(name: string, packageName: string, publisher = 'Contoso', layer: number | null = 14): ModelEntry {
  return {
    name, displayName: name, description: '', id: 1, layer, publisher, modelModule: packageName, customization: 'Allow',
    version: { major: 1, minor: 0, build: 0, revision: 0 } as never, moduleReferences: [],
    root: PLD, packageName, descriptorPath: `${PLD}\\${packageName}\\Descriptor\\${name}.xml`, modelFolder: `${PLD}\\${packageName}\\${name}`,
  };
}
const inventory: ModelInventory = {
  models: [model('ContosoExt', 'ContosoExt'), model('Foundation', 'ApplicationSuite', 'Microsoft Corporation', 0)],
  packages: new Map([['contosoext', 'ContosoExt'], ['applicationsuite', 'ApplicationSuite'], ['isvbinary', 'IsvBinary'], ['$tf', '$tf']]),
  roots: [PLD],
};
const scope = buildScope({
  modelName: 'ContosoExt', projectPath: 'C:\\Users\\dev\\source\\repos\\ContosoRent\\ContosoRent\\ContosoRent.rnrproj',
  packageRoots: [PLD], extraPaths: [],
}, inventory);

describe('tfvc output parsing', () => {
  it('reads the pending changes from the XML and decodes entities', () => {
    const pending = parsePendingXml(STATUS_XML);
    expect(pending.map(c => c.changes)).toEqual([['Edit'], ['Add', 'Edit', 'Encoding']]);
    expect(pending[0]).toMatchObject({ type: 'File', item: '$/Proj/Metadata/ContosoExt/ContosoExt/AxClass/ContosoRentHelper.xml' });
    expect(pending[1].local).toBe(`${PLD}\\ContosoExt\\ContosoExt\\AxTable\\[Contoso] Rent & Lease.xml`);
  });

  it('reads an empty status and a status with only detected changes as no pending change', () => {
    expect(parsePendingXml('<Status />')).toEqual([]);
    expect(parsePendingXml(STATUS_XML_DETECTED_ONLY)).toEqual([]);
  });

  it('reads the detected changes from the detailed format, after the pending blocks', () => {
    expect(parseDetectedChanges(STATUS_DETAILED)).toEqual([
      { local: `${PLD}\\ContosoExt\\ContosoExt\\AxEnum\\ContosoRentStatus.xml`, item: '$/Proj/Metadata/ContosoExt/ContosoExt/AxEnum/ContosoRentStatus.xml', changes: ['Add'] },
      { local: `${PLD}\\ContosoExt\\ContosoExt\\AxEnum\\ContosoOld.xml`, item: '$/Proj/Metadata/ContosoExt/ContosoExt/AxEnum/ContosoOld.xml', changes: ['Delete'] },
    ]);
    expect(parseDetectedChanges('1 change(s), 0 detected change(s)')).toEqual([]);
  });

  it('reads workspace, collection and mappings from workfold', () => {
    const w = parseWorkfold(WORKFOLD);
    expect(w.workspace).toBe('DEVVM');
    expect(w.owner).toBe('dev.user');
    expect(w.collection).toBe('https://dev.azure.com/contoso');
    expect(w.mappings).toEqual([
      { server: '$/Proj/Trunk/Main/Metadata', local: PLD, cloaked: false },
      { server: '$/Proj/Trunk/Main/Project', local: 'C:\\Users\\dev\\source\\repos', cloaked: false },
      { server: '$/Proj/Trunk/Main/Old', cloaked: true },
    ]);
  });

  it('maps a local file to its server path through the most specific mapping', () => {
    const { mappings } = parseWorkfold(WORKFOLD);
    expect(serverPathFor(`${PLD}\\ContosoExt\\ContosoExt\\AxClass\\ContosoRentHelper.xml`, mappings))
      .toBe('$/Proj/Trunk/Main/Metadata/ContosoExt/ContosoExt/AxClass/ContosoRentHelper.xml');
    expect(serverPathFor('c:\\users\\dev\\source\\repos\\ContosoRent\\ContosoRent.rnrproj', mappings))
      .toBe('$/Proj/Trunk/Main/Project/ContosoRent/ContosoRent.rnrproj');
    expect(serverPathFor('D:\\elsewhere\\a.xml', mappings)).toBeUndefined();
    const nested = [...mappings, { server: '$/Other/Ext', local: `${PLD}\\ContosoExt`, cloaked: false }];
    expect(serverPathFor(`${PLD}\\ContosoExt\\x.xml`, nested)).toBe('$/Other/Ext/x.xml');
  });

  it('reads the workspace of a TF204017 refusal', () => {
    const out = 'TF204017: The operation cannot be completed because the user (0000) does not have one or more required permissions (Use) for workspace DEVVM;other.user.';
    expect(workspacePermissionDenied(out)).toEqual({ workspace: 'DEVVM;other.user' });
    expect(workspacePermissionDenied('TF30063: You are not authorized')).toBeUndefined();
  });

  it('logs in with OAuth and a placeholder user, the form TF.exe 17.x accepts for a PAT', () => {
    expect(loginArgs('secret-pat')).toEqual(['/loginType:OAuth', '/login:.,secret-pat']);
  });

  it('reads the changeset id and recognises auth and mapping failures', () => {
    expect(parseChangesetId('Checking in edit: a.xml\r\n\r\nChangeset #4711 checked in.\r\n')).toBe(4711);
    expect(parseChangesetId('No files checked in.')).toBeUndefined();
    expect(isAuthFailure('TF30063: You are not authorized to access dev.azure.com/contoso.')).toBe(true);
    expect(isUnmapped(String.raw`There is no working folder mapping for C:\Windows\Temp.`)).toBe(true);
    expect(isUnmapped('Unable to determine the workspace. You may be able to correct this by running tf workspaces /collection:...')).toBe(true);
    expect(redact('/login:.,secret-pat failed for secret-pat', 'secret-pat')).toBe('/login:.,*** failed for ***');
  });
});

describe('tfvc choice of TF.exe', () => {
  const TF = '\\Common7\\IDE\\CommonExtensions\\Microsoft\\TeamFoundation\\Team Explorer\\TF.exe';
  const VS2019 = 'C:\\Program Files (x86)\\Microsoft Visual Studio\\2019\\Enterprise';
  const VS = 'C:\\Program Files\\Microsoft Visual Studio\\2022\\Professional';
  const VS18 = 'C:\\Program Files\\Microsoft Visual Studio\\18\\Enterprise';
  const runner = (knows: Record<string, string>) => vi.fn(async (tf: string, _args: string[], options: { cwd?: string }) => (knows[options.cwd!] === tf
    ? { code: 0, stdout: WORKFOLD, stderr: '', timedOut: false }
    : { code: 100, stdout: '', stderr: 'Unable to determine the source control server.', timedOut: false }));

  it('offers the TF.exe of each installation that has one, in the order of the installations', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tfvc-tf-'));
    try {
      const installations = ['18', 'no-team-explorer', '2022'].map(v => path.join(root, v));
      const tf = (dir: string) => path.join(dir, ...TF.split('\\').filter(Boolean));
      for (const dir of [installations[0], installations[2]]) {
        fs.mkdirSync(path.dirname(tf(dir)), { recursive: true });
        fs.writeFileSync(tf(dir), '');
      }
      expect(await tfCandidates(undefined, installations)).toEqual([tf(installations[0]), tf(installations[2])]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('lets a configured path win, and never replaces a wrong one', async () => {
    const existing = fileURLToPath(import.meta.url);
    expect(await tfCandidates(existing)).toEqual([existing]);
    expect(await tfCandidates(path.join(path.dirname(existing), 'missing', 'TF.exe'))).toEqual([]);
  });

  it('takes the first TF.exe that knows the workspace, and remembers it for the folder', async () => {
    const run = runner({ 'K:\\ContosoMain': VS + TF });
    const candidates = [VS18 + TF, VS + TF, VS2019 + TF];
    expect(await chooseTf(candidates, ['K:\\ContosoUnmapped', 'K:\\ContosoMain'], run)).toBe(VS + TF);
    expect(run).toHaveBeenCalledTimes(4);
    expect(await chooseTf(candidates, ['k:\\contosomain'], run)).toBe(VS + TF);
    expect(run).toHaveBeenCalledTimes(4);
  });

  it('keeps the first one when none knows the workspace, and asks again next time', async () => {
    const candidates = [VS + TF, VS2019 + TF];
    expect(await chooseTf(candidates, ['K:\\ContosoLater'], runner({}))).toBe(VS + TF);
    expect(await chooseTf(candidates, ['K:\\ContosoLater'], runner({ 'K:\\ContosoLater': VS2019 + TF }))).toBe(VS2019 + TF);
  });

  it('does not remember an older TF.exe chosen only because a newer one timed out', async () => {
    const candidates = [VS18 + TF, VS + TF];
    const slow = vi.fn(async (tf: string) => ({ code: tf === VS + TF ? 0 : -1, stdout: '', stderr: '', timedOut: tf !== VS + TF }));
    expect(await chooseTf(candidates, ['K:\\ContosoSlow'], slow)).toBe(VS + TF);
    expect(await chooseTf(candidates, ['K:\\ContosoSlow'], runner({ 'K:\\ContosoSlow': VS18 + TF }))).toBe(VS18 + TF);
  });

  it('forgets a remembered TF.exe that is no longer a candidate', async () => {
    const run = runner({ 'K:\\ContosoMoved': VS + TF });
    expect(await chooseTf([VS18 + TF, VS + TF], ['K:\\ContosoMoved'], run)).toBe(VS + TF);
    expect(await chooseTf([VS18 + TF, VS2019 + TF], ['K:\\ContosoMoved'], run)).toBe(VS18 + TF);
  });

  it('does not probe a single TF.exe', async () => {
    const run = runner({});
    expect(await chooseTf([VS + TF], ['K:\\ContosoSingle'], run)).toBe(VS + TF);
    expect(run).not.toHaveBeenCalled();
  });
});

describe('tfvc work item REST', () => {
  it('builds the URLs', () => {
    expect(workItemsBatchUrl('https://dev.azure.com/contoso/', [1, 2])).toBe(
      'https://dev.azure.com/contoso/_apis/wit/workitems?ids=1,2&fields=System.Id,System.Title,System.State,System.WorkItemType,System.TeamProject&errorPolicy=omit&api-version=7.1');
    expect(workItemTypeUrl('https://dev.azure.com/contoso', 'Contoso Project', 'Product Backlog Item')).toBe(
      'https://dev.azure.com/contoso/Contoso%20Project/_apis/wit/workitemtypes/Product%20Backlog%20Item?api-version=7.1');
    expect(workItemUrl('https://dev.azure.com/contoso', 7)).toBe('https://dev.azure.com/contoso/_apis/wit/workitems/7?api-version=7.1');
  });

  it('builds the link patch, plus the state for resolve', () => {
    expect(buildWorkItemPatch(4711)).toEqual([{
      op: 'add', path: '/relations/-',
      value: { rel: 'ArtifactLink', url: 'vstfs:///VersionControl/Changeset/4711', attributes: { name: 'Fixed in Changeset' } },
    }]);
    expect(buildWorkItemPatch(4711, 'Resolved')[1]).toEqual({ op: 'add', path: '/fields/System.State', value: 'Resolved' });
  });

  it('finds the check-in transition the way Visual Studio does', () => {
    const type = {
      transitions: {
        '': [{ to: 'New', actions: null }],
        Active: [{ to: 'New', actions: null }, { to: 'Resolved', actions: ['Microsoft.VSTS.Actions.Checkin'] }, { to: 'Closed', actions: [] }],
        Resolved: [{ to: 'Active', actions: null }],
      },
    };
    expect(checkinTargetState(type, 'Active')).toBe('Resolved');
    expect(checkinTargetState(type, 'active')).toBe('Resolved');
    expect(checkinTargetState(type, 'Resolved')).toBeUndefined();
    expect(checkinTargetState({}, 'Active')).toBeUndefined();
  });

  it('reports missing ids from an errorPolicy=omit batch', () => {
    const json = { count: 2, value: [{ id: 1, fields: { 'System.Title': 'A', 'System.State': 'Active', 'System.WorkItemType': 'Bug', 'System.TeamProject': 'P' } }, null] };
    const r = parseWorkItemsBatch(json, [1, 2]);
    expect(r.found).toEqual([{ id: 1, title: 'A', state: 'Active', type: 'Bug', project: 'P' }]);
    expect(r.missing).toEqual([2]);
  });

  it('sends the PAT only as Basic auth and reads a 203 as refused', async () => {
    const fetcher = vi.fn(async () => new Response('<html>sign in</html>', { status: 203 }));
    const r = await adoRequest('PATCH', 'https://dev.azure.com/contoso/_apis/wit/workitems/1?api-version=7.1', 'pat123', [{ op: 'add', path: '/x', value: 1 }], fetcher);
    expect(r.ok).toBe(false);
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).not.toContain('pat123');
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe(basicAuth('pat123'));
    expect(headers['Content-Type']).toBe('application/json-patch+json');
  });
});

describe('tfvc scope', () => {
  it('covers the active custom model, its descriptor and the project folder only', () => {
    expect(scope.roots.map(r => r.kind)).toEqual(['model', 'descriptor', 'project']);
    expect(inScope(`${PLD}\\ContosoExt\\ContosoExt\\AxClass\\A.xml`, scope)).toBe(true);
    expect(inScope(`${PLD}\\ContosoExt\\Descriptor\\ContosoExt.xml`, scope)).toBe(true);
    expect(inScope(`${PLD}\\ContosoExt\\Descriptor\\Other.xml`, scope)).toBe(false);
    expect(inScope(`${PLD}\\ContosoExt\\bin\\Dynamics.AX.ContosoExt.dll`, scope)).toBe(false);
    expect(inScope(`${PLD}\\ApplicationSuite\\Foundation\\AxClass\\CustTable.xml`, scope)).toBe(false);
    expect(inScope(`${PLD}\\ContosoExt\\ContosoExt\\..\\..\\ApplicationSuite\\x.xml`, scope)).toBe(false);
    expect(inScope('k:\\aosservice\\packageslocaldirectory\\contosoext\\contosoext\\axclass\\a.xml', scope)).toBe(true);
  });

  it('never puts a Microsoft model, a packages root or a drive root in scope', () => {
    const s = buildScope({ modelName: 'Foundation', projectPath: null, packageRoots: [PLD], extraPaths: [PLD, 'K:\\', 'relative\\dir'] }, inventory);
    expect(s.roots).toEqual([]);
    expect(s.notes.join(' ')).toMatch(/Microsoft model/);
  });

  it('refuses a project or extra folder that reaches the packages root or a Microsoft model', () => {
    const tooWide = [
      'K:\\AosService', `${PLD}\\ApplicationSuite`, `${PLD}\\ApplicationSuite\\Foundation\\AxClass`,
      `${PLD}\\ApplicationSuite\\Descriptor`,
    ];
    const s = buildScope({
      modelName: 'ContosoExt', projectPath: 'K:\\AosService\\ContosoRent.rnrproj', packageRoots: [PLD], extraPaths: tooWide,
    }, inventory);
    expect(s.roots.map(r => r.kind)).toEqual(['model', 'descriptor']);
    expect(s.notes).toHaveLength(tooWide.length + 1);
    // A folder of a custom package, or one beside the packages, is still accepted.
    const ok = buildScope({
      modelName: null, projectPath: null, packageRoots: [PLD], extraPaths: [`${PLD}\\ContosoExt`, 'K:\\Repos\\ContosoRent'],
    }, inventory);
    expect(ok.roots.map(r => r.path)).toEqual([`${PLD}\\ContosoExt`, 'K:\\Repos\\ContosoRent']);
  });

  it('reads no network path: looking at a share would send the Windows credentials to it', () => {
    const r = checkPaths(['\\\\contoso-host\\share\\a.xml', '//contoso-host/share/a.xml'], null, () => false);
    expect(r.accepted).toEqual([]);
    // The forward-slash spelling is refused earlier, as not a local path.
    expect(r.refused.map(x => x.reason)).toEqual(['a network path', 'not an absolute local path']);
  });

  it('refuses wildcards, version specs, relative and out-of-scope paths', () => {
    const r = checkPaths([
      `${PLD}\\ContosoExt\\ContosoExt\\AxClass\\A.xml`,
      `${PLD}\\ContosoExt\\ContosoExt\\AxClass\\*.xml`,
      `${PLD}\\ContosoExt\\ContosoExt\\AxClass\\A.xml;C12`,
      'AxClass\\A.xml',
      `${PLD}\\ApplicationSuite\\Foundation\\AxClass\\CustTable.xml`,
      `${PLD}\\ContosoExt\\ContosoExt\\AxClass`,
    ], scope, p => p.endsWith('AxClass'));
    expect(r.accepted).toEqual([`${PLD}\\ContosoExt\\ContosoExt\\AxClass\\A.xml`]);
    expect(r.refused).toHaveLength(5);
  });

  it('suggests a .tfignore that ignores the Microsoft-only packages', () => {
    const t = suggestTfignore(inventory);
    expect(t.customPackages).toEqual(['ContosoExt']);
    expect(t.ignoredPackages).toBe(1);
    expect(t.content).toContain('\r\n\\ApplicationSuite\r\n');
    expect(t.content).toContain('\\ContosoExt\\bin');
    expect(t.content).not.toMatch(/^\\ContosoExt\r?$/m);
  });

  it('leaves a package without a descriptor commented out, since a binary ISV package may be tracked', () => {
    const t = suggestTfignore(inventory);
    // $tf (the local workspace's own metadata folder) is not a package: neither ignored nor to review.
    expect(t.packagesToReview).toEqual(['IsvBinary']);
    expect(t.content).not.toContain('$tf');
    expect(t.content).toContain('\r\n# \\IsvBinary\r\n');
    expect(t.content).not.toMatch(/^\\IsvBinary\r?$/m);
  });
});

describe('tfvc work item plan', () => {
  const batch = {
    value: [
      { id: 10, fields: { 'System.Title': 'Rent', 'System.State': 'Active', 'System.WorkItemType': 'Bug', 'System.TeamProject': 'Proj' } },
      { id: 11, fields: { 'System.Title': 'Lease', 'System.State': 'New', 'System.WorkItemType': 'Task', 'System.TeamProject': 'Proj' } },
    ],
  };
  const types: Record<string, unknown> = {
    Bug: { transitions: { Active: [{ to: 'Resolved', actions: ['Microsoft.VSTS.Actions.Checkin'] }] } },
    Task: { transitions: { New: [{ to: 'Active', actions: null }] } },
  };
  const fetcher = vi.fn(async (url: string) => {
    if (url.includes('/workitemtypes/')) {
      const type = decodeURIComponent(url.split('/workitemtypes/')[1].split('?')[0]);
      return new Response(JSON.stringify(types[type]), { status: 200 });
    }
    return new Response(JSON.stringify(batch), { status: 200 });
  });

  it('derives the resolve state from the process and refuses a type without a check-in transition', async () => {
    const r = await planWorkItems([{ id: 10, action: 'resolve' }, { id: 11, action: 'resolve' }, { id: 12, action: 'associate' }], undefined, 'https://dev.azure.com/contoso', 'pat', {}, fetcher);
    expect(r.plan).toEqual([{ id: 10, title: 'Rent', state: 'Active', type: 'Bug', project: 'Proj', action: 'resolve', targetState: 'Resolved', targetSource: 'process' }]);
    expect(r.errors).toHaveLength(2);
    expect(r.errors.join('\n')).toMatch(/12 does not exist/);
    expect(r.errors.join('\n')).toMatch(/Task in state "New" has no check-in transition/);
  });

  it('lets an explicit state override the process, call before config', async () => {
    const r = await planWorkItems([{ id: 11, action: 'resolve', resolveState: 'Done' }], 'Closed', 'https://dev.azure.com/contoso', 'pat', { resolveState: 'Resolved' }, fetcher);
    expect(r.errors).toEqual([]);
    expect(r.plan[0]).toMatchObject({ id: 11, targetState: 'Done', targetSource: 'call' });
    const c = await planWorkItems([{ id: 11, action: 'resolve' }], undefined, 'https://dev.azure.com/contoso', 'pat', { resolveState: 'Resolved' }, fetcher);
    expect(c.plan[0]).toMatchObject({ targetState: 'Resolved', targetSource: 'config' });
  });
});

describe('tfvc tool', () => {
  afterEach(() => vi.unstubAllEnvs());
  const parse = (r: { content: Array<{ text: string }> }) => JSON.parse(r.content[0].text);

  it('returns the contract while disabled and refuses everything else', async () => {
    const contract = parse(await tfvcTool({ action: 'contract' }));
    expect(contract.rules.some((r: string) => /Microsoft\.VSTS\.Actions\.Checkin/.test(r))).toBe(true);
    const r = await tfvcTool({ action: 'status' });
    expect(r.isError).toBe(true);
    expect(parse(r).code).toBe('TFVC_DISABLED');
  });

  it('is published only when enabled', () => {
    expect(isToolEnabled('tfvc', 'full', 'full')).toBe(false);
    vi.stubEnv('D365FO_TFVC_ENABLED', 'true');
    expect(isToolEnabled('tfvc', 'full', 'full')).toBe(true);
  });

  it('requires confirmed=true for undo and delete, and defaults checkin to a dry run', () => {
    expect(TfvcInputSchema.safeParse({ action: 'undo', paths: ['C:\\a.xml'] }).success).toBe(false);
    expect(TfvcInputSchema.safeParse({ action: 'delete', paths: 'C:\\a.xml', confirmed: 'true' }).success).toBe(true);
    expect(TfvcInputSchema.safeParse({ action: 'view', path: 'C:\\a.xml', version: 'C1234' }).success).toBe(true);
    expect(TfvcInputSchema.safeParse({ action: 'view', path: 'C:\\a.xml', version: 'C1;rm' }).success).toBe(false);
    expect(TfvcInputSchema.safeParse({ action: 'diff', paths: ['C:\\a.xml'], version: 'C1200~T' }).success).toBe(true);
    expect(TfvcInputSchema.parse({ action: 'history', path: 'C:\\a.xml' })).toMatchObject({ top: 20 });
    const c = TfvcInputSchema.parse({ action: 'checkin', comment: 'Rent helper', workItems: '[{"id":"5","action":"resolve"}]' });
    expect(c).toMatchObject({ dryRun: true, workItems: [{ id: 5, action: 'resolve' }] });
  });

  it('reads its configuration', () => {
    vi.stubEnv('D365FO_TFVC_COLLECTION', 'https://dev.azure.com/contoso/');
    vi.stubEnv('D365FO_TFVC_EXTRA_PATHS', 'C:\\a, D:\\b');
    vi.stubEnv('AZURE_DEVOPS_PAT', ' pat ');
    const c = resolveTfvcConfig();
    expect(c).toMatchObject({ collectionUrl: 'https://dev.azure.com/contoso', extraPaths: ['C:\\a', 'D:\\b'], pat: 'pat', timeoutMs: 300_000 });
    expect(c.resolveState).toBeUndefined();
  });
});
