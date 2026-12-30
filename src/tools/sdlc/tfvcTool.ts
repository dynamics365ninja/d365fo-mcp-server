/**
 * tfvc — Team Foundation Version Control for a D365FO VM with a LOCAL workspace.
 *
 * TF.exe does the version control (status, add, delete, undo, diff, checkin); the work items are
 * validated before and updated after the check-in over REST, because TF.exe 17.x checkin has no
 * /associate or /resolve (see tfvc/rest.ts). Every path is confined to the active model, its
 * descriptor, the active project folder and configured extra folders (tfvc/scope.ts).
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { isTfvcEnabled, resolveTfvcConfig, type TfvcConfig } from '../../config/tfvc.js';
import { scanDescriptors } from '../../metadata/modelInventory.js';
import { getConfigManager } from '../../utils/configManager.js';
import { TfvcInputSchema, tfvcContract, type TfvcInput } from './tfvc/contract.js';
import {
  isAuthFailure, isUnmapped, parseChangesetId, parseDetectedChanges, parseHistory, parsePendingXml, parseWorkfold, serverPathFor,
  workspacePermissionDenied, type TfChangeset, type TfPendingChange,
} from './tfvc/parse.js';
import {
  adoError, adoRequest, buildWorkItemPatch, checkinTargetState, parseWorkItemsBatch, workItemTypeUrl, workItemUrl,
  workItemsBatchUrl, type Fetcher, type WorkItemSummary, type WorkItemTypeInfo,
} from './tfvc/rest.js';
import { buildScope, checkPaths, inScope, normalizeWindowsPath, suggestTfignore, type TfvcScope } from './tfvc/scope.js';
import { MAX_COMMAND_CHARS, chooseTf, commandLength, runTf, tfCandidates, type TfResult } from './tfvc/tfExe.js';

type Reply = { isError?: true; content: Array<{ type: 'text'; text: string }> };
const reply = (data: unknown, isError = false): Reply => ({
  ...(isError ? { isError: true as const } : {}), content: [{ type: 'text' as const, text: JSON.stringify(data) }],
});
const fail = (code: string, message: string, extra: Record<string, unknown> = {}) => reply({ code, message, ...extra }, true);

const OUTPUT_CHARS = 4000;
const DIFF_CHARS = 40_000;
const clip = (s: string, n = OUTPUT_CHARS) => (s.length > n ? `${s.slice(0, n)}\n… (${s.length - n} more characters)` : s);
/** TF.exe writes a file's byte-order mark into its diff, at the start of each file's section. */
export const stripBom = (s: string) => s.replace(/^﻿/gm, '');
const tfOutput = (r: TfResult) => clip(`${r.stdout}${r.stderr ? `\n${r.stderr}` : ''}`.trim());
const AUTH_MESSAGE = 'The Azure DevOps server refused the request (no or invalid credentials). Ask the user to create a PAT (Code read & write, Work Items read & write) and set AZURE_DEVOPS_PAT (or tfvc.pat in config/secrets.json), then restart MCP. Never ask for the PAT in the chat.';

/** The local commands run without the PAT, so a refused sign-in cannot be answered by setting one. */
const LOCAL_AUTH_MESSAGE = 'TF.exe needed the Azure DevOps server for this command and has no cached sign-in for it. This command does not use the PAT: ask the user to connect to the collection once in Visual Studio on this VM, then retry. Never ask for a password or token in the chat.';

/** What to try when TF.exe does not know the workspace: it may be the TF.exe of another version. */
const tfPathHint = (tf: string) =>
  `The TF.exe used was ${tf}. If the workspace works in Visual Studio, set tfvc.tfPath (D365FO_TF_PATH) to the TF.exe of that Visual Studio and restart MCP.`;
const withTfHint = (output: string, tf: string) =>
  (/Unable to determine the source control server/i.test(output) ? `${output}\n${tfPathHint(tf)}` : output);

/** Test seam: the REST transport. */
export const tfvcDeps: { fetcher: Fetcher } = { fetcher: (url, init) => fetch(url, init) };

export async function currentScope(config: TfvcConfig): Promise<TfvcScope> {
  const cm = getConfigManager();
  let projectPath: string | null = null;
  try { projectPath = await cm.getProjectPath(); } catch { /* no project detected */ }
  let customRoot: string | null = null;
  try { customRoot = await cm.getCustomPackagesPath(); } catch { /* not configured */ }
  // On a UDE the Microsoft packages are a third root; the scope has to know them to keep out.
  let microsoftRoot: string | null = null;
  try { microsoftRoot = await cm.getMicrosoftPackagesPath(); } catch { /* not configured */ }
  return buildScope({
    modelName: cm.getModelName(), projectPath, packageRoots: [customRoot, cm.getPackagePath(), microsoftRoot], extraPaths: config.extraPaths,
  });
}

export interface ScopedStatus {
  pending: TfPendingChange[];
  detected: TfPendingChange[];
  unmapped: string[];
  errors: string[];
}

/**
 * The folder to run TF.exe in for a path: the path itself or its nearest existing folder. A pending
 * delete may have taken its folder with it, and execFile cannot start in a folder that is gone.
 */
const cwdFor = (p: string): string => {
  let current = p;
  for (;;) {
    try { if (fs.statSync(current).isDirectory()) return current; } catch { /* gone: try the parent */ }
    const parent = path.dirname(current);
    if (parent === current) return current;
    current = parent;
  }
};

/**
 * `tf vc status` on each scope root (one command each, so an unmapped root does not hide the
 * others). Twice per root: /format:xml for the pending changes, /format:detailed for the detected
 * ones, which TF.exe 17.x leaves out of the XML.
 */
export async function scopedStatus(tf: string, scope: TfvcScope, config: TfvcConfig): Promise<ScopedStatus> {
  const result: ScopedStatus = { pending: [], detected: [], unmapped: [], errors: [] };
  const seen = new Set<string>();
  for (const root of scope.roots) {
    if (!root.file && !fs.existsSync(root.path)) continue;
    const base = ['vc', 'status', root.path, ...(root.file ? [] : ['/recursive'])];
    const options = { cwd: cwdFor(root.path), timeoutMs: config.timeoutMs };
    const xml = await runTf(tf, [...base, '/format:xml', '/noprompt'], options);
    const out = `${xml.stdout}\n${xml.stderr}`;
    if (xml.code !== 0 && !/<Status\b/i.test(xml.stdout)) {
      if (isUnmapped(out)) result.unmapped.push(root.path);
      else result.errors.push(`${root.path}: ${withTfHint(clip(out.trim(), 600), tf)}`);
      continue;
    }
    const detailed = await runTf(tf, [...base, '/format:detailed', '/noprompt'], options);
    if (detailed.code !== 0) result.errors.push(`${root.path} (detected changes): ${clip(`${detailed.stdout}\n${detailed.stderr}`.trim(), 600)}`);
    const parsed = { pending: parsePendingXml(xml.stdout), detected: detailed.code === 0 ? parseDetectedChanges(detailed.stdout) : [] };
    for (const [kind, list] of [['pending', parsed.pending], ['detected', parsed.detected]] as const) {
      for (const change of list) {
        const key = `${kind}|${normalizeWindowsPath(change.local)}`;
        if (!change.local || seen.has(key) || !inScope(change.local, scope)) continue;
        seen.add(key);
        result[kind].push(change);
      }
    }
  }
  return result;
}

/** The folders of the scope to look for a workspace in. */
const scopeFolders = (scope: TfvcScope) => scope.roots.filter(r => r.file || fs.existsSync(r.path)).map(r => cwdFor(r.path));

/** `tf vc workfold` in the folder of `dir`: answered from the local workspace cache. */
const workfold = (tf: string, dir: string, config: TfvcConfig) =>
  runTf(tf, ['vc', 'workfold', '/noprompt'], { cwd: cwdFor(dir), timeoutMs: config.timeoutMs });

const collectionUnknown = (tf: string, res?: TfResult) => fail('TFVC_COLLECTION_UNKNOWN',
  `The collection URL could not be read from the workspace. ${tfPathHint(tf)} Otherwise set D365FO_TFVC_COLLECTION (e.g. https://dev.azure.com/<organization>) and restart MCP.`,
  { tf, ...(res ? { exitCode: res.code, output: tfOutput(res) } : {}) });

/**
 * The collection of the workspace that maps `dir`, or the failure to answer with. Read every time: the active project can change
 * while the server runs, and work items must be updated in the collection the check-in went to.
 */
async function collectionUrl(tf: string, dir: string | undefined, config: TfvcConfig): Promise<string | Reply> {
  if (config.collectionUrl) return config.collectionUrl;
  if (!dir) return collectionUnknown(tf);
  const res = await workfold(tf, dir, config);
  return parseWorkfold(res.stdout).collection ?? collectionUnknown(tf, res);
}

const firstFolder = (scope: TfvcScope) =>
  scope.roots.map(r => (r.file ? path.dirname(r.path) : r.path)).find(p => fs.existsSync(p));

/** Entries of one status list in a reply; a scope with thousands of detected files would not fit. */
const MAX_LISTED_CHANGES = 300;
const changeList = (key: 'pending' | 'detected' | 'detectedNotIncluded', changes: TfPendingChange[]) => ({
  [key]: changes.slice(0, MAX_LISTED_CHANGES).map(changeView),
  ...(changes.length > MAX_LISTED_CHANGES ? { [`${key}Total`]: changes.length } : {}),
});

const scopeView = (scope: TfvcScope) => ({ model: scope.model ?? null, roots: scope.roots.map(r => ({ kind: r.kind, path: r.path })) });
const changeView = (c: TfPendingChange) => ({ path: c.local, change: c.changes.join(' '), ...(c.item ? { server: c.item } : {}) });

async function status(tf: string, scope: TfvcScope, config: TfvcConfig) {
  const s = await scopedStatus(tf, scope, config);
  // The roots scopedStatus asked about; when all of them are unmapped there is nothing to check in.
  const queried = scope.roots.filter(r => r.file || fs.existsSync(r.path)).length;
  const nothingMapped = !s.errors.length && s.unmapped.length === queried;
  return reply({
    scope: scopeView(scope), ...changeList('pending', s.pending), ...changeList('detected', s.detected),
    ...(s.unmapped.length ? { unmapped: s.unmapped } : {}), ...(s.errors.length ? { errors: s.errors } : {}),
    ...(scope.notes.length ? { notes: scope.notes } : {}),
    nextStep: nothingMapped
      ? 'No folder in scope is under a TFVC working folder mapping on this VM, so there is nothing to pend or check in. Ask the user to map it, or to check the active model and tfvc.extraPaths.'
      : s.detected.length
        ? 'Detected changes are not pended yet: add (new files) or delete (removed files) the ones that belong to this work, then checkin with dryRun.'
        : 'checkin with dryRun=true shows what would be checked in.',
  });
}

/** add / delete / undo / diff: explicit files in scope, one TF.exe call. */
async function onFiles(input: Extract<TfvcInput, { action: 'add' | 'delete' | 'undo' | 'diff' }>, tf: string, scope: TfvcScope, config: TfvcConfig) {
  // diff only reads: any mapped file. The actions that pend or discard changes stay in scope.
  const readOnly = input.action === 'diff';
  const check = checkPaths(input.paths, readOnly ? null : scope);
  if (check.refused.length) return fail('TFVC_PATH_REFUSED', 'Nothing was done: some paths are not accepted.', { refused: check.refused, scope: scopeView(scope) });
  if (input.action === 'diff') {
    if (input.version) return await versionDiff(check.accepted, input.version, tf, config);
    // Asked first: for an unmapped file TF.exe 17.14 goes to the server and answers "not authorized".
    const unmapped = await unmappedReply(check.accepted, tf, config);
    if (unmapped) return unmapped;
  }
  const options: Record<typeof input.action, string[]> = {
    add: ['vc', 'add', '/noprompt'],
    delete: ['vc', 'delete', '/noprompt'],
    undo: ['vc', 'undo', '/noprompt'],
    diff: ['vc', 'diff', '/format:unified', '/noprompt'],
  };
  const args = [...options[input.action], ...check.accepted];
  if (commandLength(tf, args) > MAX_COMMAND_CHARS) return fail('TFVC_TOO_MANY_FILES', 'The file list is too long for one command line; split it into several calls.');
  // The pending-change diff is local: the baseline sits in the local workspace.
  const res = await runTf(tf, args, { cwd: cwdFor(path.dirname(check.accepted[0])), timeoutMs: config.timeoutMs });
  if (input.action === 'diff') {
    const text = stripBom(`${res.stdout}${res.stderr ? `\n${res.stderr}` : ''}`);
    if (res.code !== 0 && !res.stdout.trim()) return signInFailure(text) ?? fail('TFVC_DIFF_FAILED', withTfHint(clip(text.trim()), tf), { exitCode: res.code });
    return reply({ diff: clip(text, DIFF_CHARS), ...(text.length > DIFF_CHARS ? { truncated: true } : {}) });
  }
  if (res.code !== 0) {
    const output = tfOutput(res);
    const known = signInFailure(output) ?? await unmappedReply(check.accepted, tf, config, output);
    if (known) return known;
    // TF.exe exits 1 both when only some items succeeded and when none did; with one file there is no "some".
    const partial = res.code === 1 && check.accepted.length > 1;
    return fail(partial ? 'TFVC_PARTIAL' : 'TFVC_COMMAND_FAILED',
      `tf ${input.action} exited ${res.code}${res.timedOut ? ' (timed out)' : ''}: it did not succeed for ` +
      `${partial ? 'some or all of the files' : check.accepted.length > 1 ? 'the files' : 'the file'}. status shows what is pending now.`,
      { files: check.accepted, output: withTfHint(output, tf) });
  }
  return reply({
    done: input.action, files: check.accepted, output: tfOutput(res),
    ...(input.action === 'undo' || input.action === 'delete'
      ? { nextStep: 'The files on disk changed: refresh the index with update_symbol_index(filePath) for each of them before reading them back.' }
      : {}),
  });
}

/** TFVC_AUTH for a local command TF.exe refused to run without a sign-in; undefined otherwise. */
function signInFailure(output: string): Reply | undefined {
  return /TF30063|TF30064|TF400813/.test(output) ? fail('TFVC_AUTH', LOCAL_AUTH_MESSAGE, { output: clip(output.trim(), 600) }) : undefined;
}

/**
 * TFVC_UNMAPPED when no working folder mapping covers any of the files; undefined when one does, or
 * when the mappings cannot be read. `vc workfold` answers from the local workspace cache.
 */
async function unmappedReply(files: string[], tf: string, config: TfvcConfig, output?: string): Promise<Reply | undefined> {
  const res = await workfold(tf, path.dirname(files[0]), config);
  if (res.code !== 0 && !isUnmapped(`${res.stdout}\n${res.stderr}`)) return undefined;
  const { mappings } = parseWorkfold(res.stdout);
  if (files.some(f => serverPathFor(f, mappings))) return undefined;
  return fail('TFVC_UNMAPPED', 'Nothing was done: no TFVC working folder mapping of this workspace covers these files.',
    { unmapped: files, ...(output ? { output } : {}) });
}

/**
 * A server-side failure worth its own answer: the workspace belongs to another user (TF204017), or
 * the credentials were refused. Undefined for anything else.
 */
function serverFailure(out: string): Reply | undefined {
  const denied = workspacePermissionDenied(out);
  if (denied) {
    const ws = denied.workspace ?? '<workspace>;<owner>';
    return fail('TFVC_WORKSPACE_PERMISSION',
      `The PAT's user may not use the TFVC workspace ${ws} (TF204017): it belongs to another user. Nothing was done. ` +
      'Tell the user the options: (a) use a PAT of the workspace owner; (b) the owner (or a collection administrator) runs ' +
      `tf vc workspace /edit "${ws}" /permission:Public — Public lets others check in; PublicLimited lets them use the workspace but NOT check in ` +
      '(in Visual Studio: Source Control Explorer → Workspaces → Edit → Advanced → Permissions); (c) create a workspace of their own and remap ' +
      '(the same local folders cannot be in two workspaces). history, view and diff with a version read through the server path and do not need it.',
      { workspace: denied.workspace ?? null });
  }
  if (isAuthFailure(out)) return fail('TFVC_AUTH', AUTH_MESSAGE);
  return undefined;
}

/**
 * Local files → their server paths, with the collection: reads through `$/…` need no permission on
 * the workspace (which may belong to someone else), only on the server items.
 */
async function toServer(files: string[], tf: string, config: TfvcConfig): Promise<{ items: string[]; collection: string } | Reply> {
  const res = await workfold(tf, path.dirname(files[0]), config);
  if (res.code !== 0) {
    // Without the mappings there is no server path, so the collection URL alone would not help.
    const details = { tf, exitCode: res.code, output: tfOutput(res) };
    return isUnmapped(details.output)
      ? fail('TFVC_UNMAPPED', `Not under a TFVC working folder mapping that this TF.exe knows. ${tfPathHint(tf)}`, { unmapped: files, ...details })
      : fail('TFVC_WORKSPACE_UNKNOWN', `The workspace of these files could not be read. ${tfPathHint(tf)}`, details);
  }
  const wf = parseWorkfold(res.stdout);
  const collection = config.collectionUrl ?? wf.collection;
  if (!collection) return collectionUnknown(tf, res);
  const items: string[] = [];
  const unmapped: string[] = [];
  for (const f of files) {
    const server = serverPathFor(f, wf.mappings);
    if (server) items.push(server);
    else unmapped.push(f);
  }
  if (unmapped.length) return fail('TFVC_UNMAPPED', 'Not under a TFVC working folder mapping of this workspace.', { unmapped });
  return { items, collection };
}

const isReply = (v: unknown): v is Reply => !!v && typeof v === 'object' && 'content' in v;

/** diff against older versions: C1234 = that version against the latest checked in; C1~C2 = two versions. */
async function versionDiff(files: string[], version: string, tf: string, config: TfvcConfig) {
  const server = await toServer(files, tf, config);
  if (isReply(server)) return server;
  const range = version.includes('~') ? version : `${version}~T`;
  // `tf vc diff` 17.x has no /collection: it finds the server through the workspace cache of the
  // working directory, the file's mapped folder. A server path with OAuth still needs no
  // permission on the workspace itself.
  const args = ['vc', 'diff', '/format:unified', '/noprompt', `/version:${range}`, ...server.items];
  if (commandLength(tf, args) > MAX_COMMAND_CHARS) return fail('TFVC_TOO_MANY_FILES', 'The file list is too long for one command line; split it into several calls.');
  const res = await runTf(tf, args, { cwd: cwdFor(path.dirname(files[0])), timeoutMs: config.timeoutMs, pat: config.pat });
  const text = stripBom(`${res.stdout}${res.stderr ? `\n${res.stderr}` : ''}`);
  if (res.code !== 0) {
    // Once there is a diff on stdout, its lines are file content, not an error message from TF.
    const known = serverFailure(/^@@ /m.test(res.stdout) ? res.stderr : text);
    if (known) return known;
    if (!res.stdout.trim()) return fail('TFVC_DIFF_FAILED', clip(text.trim()), { exitCode: res.code });
  }
  return reply({ version: range, items: server.items, diff: clip(text, DIFF_CHARS), ...(text.length > DIFF_CHARS ? { truncated: true } : {}) });
}

/** One file's changesets, newest first: who, when, why, what else changed with it, which work items. */
async function history(input: Extract<TfvcInput, { action: 'history' }>, tf: string, config: TfvcConfig) {
  const check = checkPaths([input.path], null);
  if (check.refused.length) return fail('TFVC_PATH_REFUSED', check.refused[0].reason, { refused: check.refused });
  const file = check.accepted[0];
  const server = await toServer([file], tf, config);
  if (isReply(server)) return server;
  const res = await runTf(tf, ['vc', 'history', server.items[0], '/noprompt', '/format:detailed', `/stopafter:${input.top}`, `/collection:${server.collection}`],
    { cwd: cwdFor(path.dirname(file)), timeoutMs: config.timeoutMs, pat: config.pat });
  const out = `${res.stdout}\n${res.stderr}`;
  if (res.code !== 0) {
    const known = serverFailure(out);
    if (known) return known;
  }
  const changesets = parseHistory(res.stdout);
  if (res.code !== 0 && !changesets.length) return fail('TFVC_HISTORY_FAILED', `tf history exited ${res.code}.`, { output: tfOutput(res) });
  return reply({
    path: file, server: server.items[0], changesets: changesets.map(c => boundedItems(c, server.items[0])),
    // A format this parser does not know is still worth showing rather than an empty list.
    ...(!changesets.length && res.stdout.trim() ? { output: tfOutput(res) } : {}),
    nextStep: 'view(path, version="C<id>") shows the file at a changeset; diff(paths=[path], version="C<a>~C<b>") compares two.',
  });
}

/** Items listed per changeset: an import or a merge changeset can hold thousands. */
const MAX_CHANGESET_ITEMS = 50;

/** The changeset with at most MAX_CHANGESET_ITEMS items, the file asked about first. */
function boundedItems(changeset: TfChangeset, server: string) {
  if (changeset.items.length <= MAX_CHANGESET_ITEMS) return changeset;
  const own = (item: TfChangeset['items'][number]) => item.path.toLowerCase() === server.toLowerCase();
  const items = [...changeset.items.filter(own), ...changeset.items.filter(i => !own(i))].slice(0, MAX_CHANGESET_ITEMS);
  return { ...changeset, items, itemsTotal: changeset.items.length };
}

const VIEW_CHARS = 80_000;

/** The content of one file at a version, through a temp file (the console would mangle the encoding). */
async function view(input: Extract<TfvcInput, { action: 'view' }>, tf: string, config: TfvcConfig) {
  const check = checkPaths([input.path], null);
  if (check.refused.length) return fail('TFVC_PATH_REFUSED', check.refused[0].reason, { refused: check.refused });
  const file = check.accepted[0];
  const server = await toServer([file], tf, config);
  if (isReply(server)) return server;
  const temp = path.join(os.tmpdir(), `tfvc-view-${process.pid}-${Date.now()}-${path.basename(file)}`);
  try {
    const res = await runTf(tf, ['vc', 'view', server.items[0], `/version:${input.version}`, `/output:${temp}`, '/noprompt', `/collection:${server.collection}`],
      { cwd: cwdFor(path.dirname(file)), timeoutMs: config.timeoutMs, pat: config.pat });
    const out = `${res.stdout}\n${res.stderr}`;
    if (res.code !== 0) {
      const known = serverFailure(out);
      if (known) return known;
    }
    if (res.code !== 0 || !fs.existsSync(temp)) {
      return fail('TFVC_VIEW_FAILED', /No file matches/i.test(out)
        ? `${server.items[0]} has no content at ${input.version}: the file did not exist at that version (deleted, or not yet added). history shows the changesets where it changed.`
        : `tf view exited ${res.code}.`, { output: tfOutput(res) });
    }
    const text = fs.readFileSync(temp, 'utf-8').replace(/^\uFEFF/, '');
    return reply({
      path: file, server: server.items[0], version: input.version, chars: text.length,
      content: text.length > VIEW_CHARS ? text.slice(0, VIEW_CHARS) : text,
      ...(text.length > VIEW_CHARS ? { truncated: true } : {}),
    });
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

export interface WorkItemPlan extends WorkItemSummary {
  action: 'associate' | 'resolve';
  targetState?: string;
  targetSource?: 'call' | 'config' | 'process';
}

/**
 * Validate the work items and work out each resolve's target state, before anything is checked in.
 * The type definition is read once per (project, type).
 */
export async function planWorkItems(
  items: Array<{ id: number; action: 'associate' | 'resolve'; resolveState?: string }>,
  callResolveState: string | undefined,
  collection: string,
  pat: string,
  config: Pick<TfvcConfig, 'resolveState'>,
  fetcher: Fetcher = tfvcDeps.fetcher,
): Promise<{ plan: WorkItemPlan[]; errors: string[] }> {
  const ids = [...new Set(items.map(i => i.id))];
  const batch = await adoRequest('GET', workItemsBatchUrl(collection, ids), pat, undefined, fetcher);
  if (!batch.ok) return { plan: [], errors: [`Reading the work items failed: ${adoError(batch)}`] };
  const { found, missing } = parseWorkItemsBatch(batch.json, ids);
  const errors = missing.map(id => `Work item ${id} does not exist or is not visible with this PAT.`);
  const byId = new Map(found.map(w => [w.id, w]));
  const types = new Map<string, Promise<WorkItemTypeInfo | string>>();
  const typeInfo = (project: string, type: string) => {
    const key = `${project}|${type}`.toLowerCase();
    if (!types.has(key)) {
      types.set(key, adoRequest('GET', workItemTypeUrl(collection, project, type), pat, undefined, fetcher)
        .then(r => (r.ok ? (r.json as WorkItemTypeInfo) : adoError(r))));
    }
    return types.get(key)!;
  };
  const plan: WorkItemPlan[] = [];
  const done = new Set<number>();
  for (const item of items) {
    const summary = byId.get(item.id);
    if (!summary || done.has(item.id)) continue;
    done.add(item.id);
    if (item.action === 'associate') { plan.push({ ...summary, action: 'associate' }); continue; }
    const override = item.resolveState ?? callResolveState;
    if (override) { plan.push({ ...summary, action: 'resolve', targetState: override, targetSource: 'call' }); continue; }
    if (config.resolveState) { plan.push({ ...summary, action: 'resolve', targetState: config.resolveState, targetSource: 'config' }); continue; }
    if (!summary.project || !summary.type || !summary.state) {
      errors.push(`Work item ${item.id}: its project, type or state could not be read, so the resolve state is unknown; pass resolveState.`);
      continue;
    }
    const info = await typeInfo(summary.project, summary.type);
    if (typeof info === 'string') { errors.push(`Work item ${item.id}: reading the type ${summary.type} failed: ${info}`); continue; }
    const target = checkinTargetState(info, summary.state);
    if (!target) {
      errors.push(`Work item ${item.id}: the type ${summary.type} in state "${summary.state}" has no check-in transition, so it cannot be resolved by a check-in (Visual Studio disables Resolve too). Associate it, or pass resolveState if the user names a state.`);
      continue;
    }
    plan.push({ ...summary, action: 'resolve', targetState: target, targetSource: 'process' });
  }
  return { plan, errors };
}

const planView = (p: WorkItemPlan) => ({
  id: p.id, type: p.type, title: p.title, state: p.state, action: p.action,
  ...(p.targetState ? { targetState: p.targetState, targetFrom: p.targetSource } : {}),
});

async function checkin(input: Extract<TfvcInput, { action: 'checkin' }>, tf: string, scope: TfvcScope, config: TfvcConfig) {
  const comment = input.comment.replace(/\s*\r?\n\s*/g, ' ').trim();
  // TF.exe reads /comment:@file as "the comment is in this file".
  if (comment.startsWith('@')) return fail('TFVC_BAD_COMMENT', 'The comment cannot start with @ (TF.exe would read it as a file name).');
  const s = await scopedStatus(tf, scope, config);
  if (s.errors.length) return fail('TFVC_STATUS_FAILED', 'Reading the pending changes failed; nothing was checked in.', { errors: s.errors });
  const pendingKeys = new Set(s.pending.map(c => normalizeWindowsPath(c.local)));
  let files: string[];
  if (input.paths) {
    const check = checkPaths(input.paths, scope);
    if (check.refused.length) return fail('TFVC_PATH_REFUSED', 'Nothing was checked in: some paths are not accepted.', { refused: check.refused, scope: scopeView(scope) });
    const notPending = check.accepted.filter(p => !pendingKeys.has(normalizeWindowsPath(p)));
    if (notPending.length) {
      return fail('TFVC_NOT_PENDING', 'Some files have no pending change. A new file must be pended with add first; a removed one with delete.', { notPending });
    }
    files = check.accepted;
  } else {
    files = s.pending.map(c => c.local);
  }
  if (!files.length) {
    return fail('TFVC_NOTHING_TO_CHECKIN', 'There are no pending changes in scope.', {
      scope: scopeView(scope), ...(s.detected.length ? { ...changeList('detected', s.detected), hint: 'These are only detected: pend them with add/delete first.' } : {}),
      ...(s.unmapped.length ? { unmapped: s.unmapped } : {}),
    });
  }

  const items = input.workItems ?? [];
  let plan: WorkItemPlan[] = [];
  let collection: string | undefined;
  if (items.length) {
    if (!config.pat) return fail('TFVC_PAT_MISSING', `Work items need the Azure DevOps REST API. ${AUTH_MESSAGE}`);
    const found = await collectionUrl(tf, path.dirname(files[0]), config);
    if (isReply(found)) return found;
    collection = found;
    const planned = await planWorkItems(items, input.resolveState, collection, config.pat, config);
    if (planned.errors.length) {
      return fail('TFVC_WORKITEM_INVALID', 'Nothing was checked in: fix the work items first.', { errors: planned.errors, workItems: planned.plan.map(planView) });
    }
    plan = planned.plan;
  }
  const notIncluded = s.pending.length - files.length;
  if (input.dryRun) {
    return reply({
      dryRun: true, comment, files, workItems: plan.map(planView),
      ...(notIncluded > 0 ? { pendingNotIncluded: notIncluded } : {}),
      ...(s.detected.length ? changeList('detectedNotIncluded', s.detected) : {}),
      ...(!config.pat ? { warning: 'No AZURE_DEVOPS_PAT is set: the check-in works only if the VM has cached credentials.' } : {}),
      nextStep: 'Show this to the user. Only after they agree, call checkin again with the same arguments and dryRun=false.',
    });
  }

  const args = ['vc', 'checkin', `/comment:${comment}`, '/noprompt', ...files];
  if (commandLength(tf, args) > MAX_COMMAND_CHARS) return fail('TFVC_TOO_MANY_FILES', 'The file list is too long for one command line; check in in several parts with paths.');
  const res = await runTf(tf, args, { cwd: cwdFor(path.dirname(files[0])), timeoutMs: config.timeoutMs, pat: config.pat });
  const out = `${res.stdout}\n${res.stderr}`;
  const changeset = parseChangesetId(out);
  if (!changeset) {
    const known = serverFailure(out);
    if (known) return known;
    return fail('TFVC_CHECKIN_FAILED', `Nothing was checked in: tf checkin exited ${res.code}${res.timedOut ? ' (timed out — check the workspace before retrying)' : ''}.`, { output: tfOutput(res) });
  }

  const results: Array<Record<string, unknown>> = [];
  for (const item of plan) {
    const patch = buildWorkItemPatch(changeset, item.action === 'resolve' ? item.targetState : undefined);
    const r = await adoRequest('PATCH', workItemUrl(collection!, item.id), config.pat!, patch, tfvcDeps.fetcher);
    results.push({ id: item.id, action: item.action, ...(item.targetState ? { state: item.targetState } : {}), updated: r.ok, ...(r.ok ? {} : { error: adoError(r) }) });
  }
  const failedItems = results.filter(r => !r.updated).length;
  return reply({
    checkedIn: true, changeset, files: files.length, ...(res.code !== 0 ? { exitCode: res.code, output: tfOutput(res) } : {}),
    workItems: results,
    ...(failedItems ? {
      workItemsFailed: failedItems,
      message: `Changeset ${changeset} IS checked in. ${failedItems} work item update(s) failed: link them by hand in Azure DevOps (or retry later); do not check in again.`,
    } : {}),
  });
}

async function workitem(input: Extract<TfvcInput, { action: 'workitem' }>, tf: string, scope: TfvcScope, config: TfvcConfig) {
  if (!config.pat) return fail('TFVC_PAT_MISSING', AUTH_MESSAGE);
  const collection = await collectionUrl(tf, firstFolder(scope), config);
  if (isReply(collection)) return collection;
  const ids = [...new Set(input.ids)];
  const res = await adoRequest('GET', workItemsBatchUrl(collection, ids), config.pat, undefined, tfvcDeps.fetcher);
  if (!res.ok) return fail(res.status === 401 || res.status === 203 ? 'TFVC_AUTH' : 'TFVC_REST_FAILED', adoError(res));
  const { found, missing } = parseWorkItemsBatch(res.json, ids);
  // What resolve would do for each: the same derivation the check-in uses.
  const planned = await planWorkItems(found.map(w => ({ id: w.id, action: 'resolve' as const })), undefined, collection, config.pat, config);
  const resolveTo = new Map(planned.plan.map(p => [p.id, p.targetState]));
  return reply({
    workItems: found.map(w => ({ id: w.id, type: w.type, title: w.title, state: w.state, project: w.project, resolveTo: resolveTo.get(w.id) ?? null })),
    ...(missing.length ? { missing } : {}),
  });
}

function tfignore() {
  const root = getConfigManager().getPackagePath();
  if (!root) return fail('TFVC_NO_PACKAGES_ROOT', 'PackagesLocalDirectory is not known; set D365FO_PACKAGE_PATH.');
  const suggestion = suggestTfignore(scanDescriptors([root]));
  const target = path.win32.join(root, '.tfignore');
  return reply({
    path: target, exists: fs.existsSync(target), ...suggestion,
    nextStep: 'Not written. Show it to the user; if they want it, they save it as that file and pend it with tf add. It only affects detected adds, not files already in TFVC.',
  });
}

/**
 * Where to look for the workspace: the first file of the call, for the actions that run in its
 * folder, else the scope. A refused path (e.g. a network path) is not touched.
 */
function workspaceFolders(input: TfvcInput, scope: TfvcScope): string[] {
  const paths = 'path' in input ? [input.path] : 'paths' in input && input.action !== 'checkin' ? input.paths : undefined;
  if (!paths) return scopeFolders(scope);
  return checkPaths(paths, null).accepted.slice(0, 1).map(p => cwdFor(path.dirname(p)));
}

export async function tfvcTool(args: unknown) {
  try {
    const parsed = TfvcInputSchema.safeParse(args);
    if (!parsed.success) {
      return fail('TFVC_BAD_INPUT', 'Invalid parameters; nothing was done. add, delete, undo and diff take paths (a list); history and view take path (one file). tfvc(action="contract") has the full schema.', {
        issues: parsed.error.issues.slice(0, 10).map(i => `${i.path.join('.') || '(top level)'}: ${i.message}`),
      });
    }
    const input = parsed.data;
    if (input.action === 'contract') return reply(tfvcContract());
    if (!isTfvcEnabled()) return fail('TFVC_DISABLED', 'The TFVC tool is not enabled. Do not use it; run d365fo-mcp config tfvc to enable it, then restart MCP.');
    if (process.platform !== 'win32') return fail('TFVC_UNSUPPORTED', 'TF.exe runs only on the Windows D365FO VM.');
    if (input.action === 'tfignore') return tfignore();
    const config = resolveTfvcConfig();
    const candidates = await tfCandidates(config.tfPath);
    if (!candidates.length) {
      return fail('TFVC_TF_NOT_FOUND', config.tfPath
        ? `D365FO_TF_PATH points to ${config.tfPath}, which does not exist.`
        : 'TF.exe was not found in any Visual Studio installation. Set D365FO_TF_PATH to Team Explorer\'s TF.exe and restart MCP.');
    }
    const scope = await currentScope(config);
    if (!scope.roots.length) return fail('TFVC_NO_SCOPE', 'No folder is in scope: there is no active custom model or project, and no tfvc.extraPaths.', { notes: scope.notes });
    const tf = await chooseTf(candidates, workspaceFolders(input, scope), runTf);
    switch (input.action) {
      case 'status': return await status(tf, scope, config);
      case 'add':
      case 'delete':
      case 'undo':
      case 'diff': return await onFiles(input, tf, scope, config);
      case 'history': return await history(input, tf, config);
      case 'view': return await view(input, tf, config);
      case 'checkin': return await checkin(input, tf, scope, config);
      case 'workitem': return await workitem(input, tf, scope, config);
    }
  } catch (error) {
    const pat = process.env.AZURE_DEVOPS_PAT?.trim();
    const message = String(error instanceof Error ? error.message : error);
    return fail('TFVC_ERROR', (pat ? message.split(pat).join('***') : message).slice(0, 1500));
  }
}

// ── TFVC fallbacks for d365fo_file(action="undo") and get_workspace_info(changes=true) ──

/**
 * TF.exe for the workspace of the folders, when the tool is enabled and TF.exe exists; else
 * undefined (callers keep their git-only path).
 */
async function enabledTf(folders: (config: TfvcConfig) => string[] | Promise<string[]>): Promise<{ tf: string; config: TfvcConfig } | undefined> {
  if (!isTfvcEnabled() || process.platform !== 'win32') return undefined;
  try {
    const config = resolveTfvcConfig();
    const candidates = await tfCandidates(config.tfPath);
    return candidates.length ? { tf: await chooseTf(candidates, await folders(config), runTf), config } : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The pending TFVC change of one file, if it is under a TFVC mapping and has one. `inScope` says
 * whether the file is one the tool may change: undo through d365fo_file obeys the same scope.
 */
export async function tfvcPendingChange(filePath: string): Promise<{ tf: string; config: TfvcConfig; change: TfPendingChange; inScope: boolean } | undefined> {
  const env = await enabledTf(() => [cwdFor(path.dirname(filePath))]);
  if (!env) return undefined;
  const res = await runTf(env.tf, ['vc', 'status', filePath, '/format:xml', '/noprompt'], { cwd: cwdFor(path.dirname(filePath)), timeoutMs: env.config.timeoutMs });
  if (!/<Status\b/i.test(res.stdout)) return undefined;
  const key = normalizeWindowsPath(filePath);
  const change = parsePendingXml(res.stdout).find(c => normalizeWindowsPath(c.local) === key);
  if (!change) return undefined;
  return { ...env, change, inScope: inScope(filePath, await currentScope(env.config)) };
}

/** `tf vc undo` of one file. */
export async function tfvcUndoFile(tf: string, config: TfvcConfig, filePath: string): Promise<TfResult> {
  return runTf(tf, ['vc', 'undo', '/noprompt', filePath], { cwd: cwdFor(path.dirname(filePath)), timeoutMs: config.timeoutMs });
}

/**
 * The TFVC pending and detected changes in scope, with the unified diff of the pended edits, as
 * text for get_workspace_info(changes=true). Undefined when TFVC is not enabled or nothing in
 * scope is mapped.
 */
export async function tfvcWorkspaceChanges(): Promise<string | undefined> {
  const env = await enabledTf(async config => scopeFolders(await currentScope(config)));
  if (!env) return undefined;
  const scope = await currentScope(env.config);
  if (!scope.roots.length) return undefined;
  const s = await scopedStatus(env.tf, scope, env.config);
  const mapped = scope.roots.length > s.unmapped.length;
  if (!mapped) return undefined;
  // A status that failed is not "no changes".
  const failed = s.errors.length ? ['', '## TFVC status failed for part of the scope', ...s.errors.map(e => `  • ${e}`)] : [];
  if (!s.pending.length && !s.detected.length) {
    return s.errors.length
      ? ['The TFVC changes could not be read.', ...failed].join('\n')
      : `No TFVC changes in scope (${scope.roots.map(r => r.path).join(', ')}).`;
  }
  const lines = [`TFVC changes in scope — ${scope.roots.map(r => r.path).join(', ')}`, ...failed];
  const listed = (changes: TfPendingChange[]) => [
    ...changes.slice(0, MAX_LISTED_CHANGES).map(c => `  • [${c.changes.join(' ')}] ${c.local}`),
    ...(changes.length > MAX_LISTED_CHANGES ? [`  … ${changes.length - MAX_LISTED_CHANGES} more`] : []),
  ];
  if (s.pending.length) lines.push('', `## Pending (${s.pending.length})`, ...listed(s.pending));
  if (s.detected.length) lines.push('', `## Detected, not pended (${s.detected.length})`, ...listed(s.detected));
  const edits = s.pending.filter(c => c.changes.some(x => /^edit$/i.test(x)) && c.type !== 'folder').map(c => c.local);
  if (edits.length) {
    const args = ['vc', 'diff', '/format:unified', '/noprompt', ...edits];
    if (commandLength(env.tf, args) <= MAX_COMMAND_CHARS) {
      const diff = await runTf(env.tf, args, { cwd: cwdFor(path.dirname(edits[0])), timeoutMs: env.config.timeoutMs });
      lines.push('', '## Diff of the pending edits', clip(diff.stdout, DIFF_CHARS));
    }
  }
  lines.push('', '## Selective undo',
    'd365fo_file(action="undo", filePath=…) runs `tf vc undo` on a file with a pending change: an edit goes back to the server version, losing EVERY uncommitted change in it.',
    'Use the tfvc tool (status / add / checkin) to pend and check in.');
  return lines.join('\n');
}
