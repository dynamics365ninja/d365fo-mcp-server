/**
 * analyze_code(mode="impact") — what a change set does beyond its own files.
 *
 * For every object changed since a ref (default HEAD, the uncommitted work):
 *   • DB sync: none (code only), additive (new or changed schema, or a removal that loses no
 *     stored data: an index, a view or entity field, an enum value, a dropped view), or
 *     destructive (a table field removed, a table deleted or renamed), read from the element
 *     diff of both sides of the file.
 *   • Used by: the other object files of the repository that name it, outside the change set.
 *   • Breaks: files that still name an element the change removed (a field, a method, an enum
 *     value), together with its owner. This is where a compile error or a lost value shows up.
 *   • Entry point: for a new or changed menu item, service operation or public entity,
 *     whether a privilege → duty → role grants it (the chain verify_d365fo_project checks).
 *
 * Read from the git work tree and the index only: nothing is built, synced or deployed.
 * "Used by" is a text match of whole identifiers in the repository's own files, so it sees
 * custom code only and may count a same-named object of another kind.
 */

import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import { execFile } from 'child_process';
import { readFile } from 'fs/promises';
import path from 'path';
import util from 'util';
import type { XppServerContext } from '../../types/context.js';
import { getConfigManager } from '../../utils/configManager.js';
import {
  type ChangeSet, type ChangedObject, type ElementDiff, diffObjectXml, elementWord, readBothSides, readChangeSet,
} from '../sdlc/changeSetSummary.js';
import { modelOutsideRepoNote } from '../sdlc/reviewWorkspaceChanges.js';
import { SCHEMA_TYPES } from '../sdlc/udeSyncScope.js';
import { entryPointsOf, securityVerdicts, type EntryPoints } from '../sdlc/changeSetWiring.js';

const execFileAsync = util.promisify(execFile);
const SCHEMA_FOLDERS = new Set(SCHEMA_TYPES.map(t => t.toLowerCase()));
/** Elements whose removal leaves a reference behind in code that used them. */
const REFERABLE = new Set(['axtablefield', 'method', 'axenumvalue', 'axdataentityviewfield', 'axviewfield', 'axtablefieldgroup']);
/** Elements that are schema: a change to them needs a sync. */
const SCHEMA_ELEMENTS = new Set([
  'axtablefield', 'axtableindex', 'axtableindexfield', 'axenumvalue', 'axdataentityviewfield', 'axviewfield',
  'axdataentityviewkey', 'axdataentityviewkeyfield', 'axquerysimpledatasource', 'axqueryembeddeddatasource',
  'axqueryroot', 'axdataentityviewdatasource', 'axviewdatasource',
]);
const MAX_SCAN_FILES = 30_000;
/** Schema objects that store rows: dropping them, or a field of them, loses data. */
const DATA_FOLDERS = new Set(['axtable', 'axtableextension']);

export type SyncLevel = 'none' | 'additive' | 'destructive';

/** The DB-sync level of one changed object, and the elements that decide it. */
export function syncImpact(o: Pick<ChangedObject, 'status' | 'axFolder'>, diff?: ElementDiff): { level: SyncLevel; text: string } {
  if (!SCHEMA_FOLDERS.has(o.axFolder.toLowerCase())) return { level: 'none', text: '–' };
  // Only a table holds rows. A view, a data entity, an EDT or an enum that is dropped, renamed
  // or loses an element changes the schema, but no stored data goes with it.
  const holdsData = DATA_FOLDERS.has(o.axFolder.toLowerCase());
  if (o.status === 'added') return { level: 'additive', text: 'sync: new' };
  if (o.status === 'deleted') {
    return holdsData ? { level: 'destructive', text: '⚠️ sync: dropped, its data goes' }
      : { level: 'additive', text: 'sync: dropped (holds no data of its own)' };
  }
  if (o.status === 'renamed') {
    return holdsData ? { level: 'destructive', text: '⚠️ sync: renamed, a new object to the database' }
      : { level: 'additive', text: 'sync: renamed (holds no data of its own)' };
  }
  if (!diff) return { level: 'additive', text: 'sync' };
  const schema = (els: ElementDiff['added']) => els.filter(e => SCHEMA_ELEMENTS.has(e.tag.toLowerCase()));
  const removed = schema(diff.removed);
  const changed = schema(diff.changed);
  const added = schema(diff.added);
  const name = (e: { tag: string; name: string }) => `${elementWord(e.tag)} ${e.name}`;
  // A stored column goes only with a table field; an index, a view or entity field, an enum
  // value or a data source is rebuilt or dropped without losing a row's value.
  const dropped = holdsData ? removed.filter(e => e.tag.toLowerCase() === 'axtablefield') : [];
  if (dropped.length > 0) {
    return { level: 'destructive', text: `⚠️ sync, removes ${dropped.slice(0, 3).map(name).join(', ')}${dropped.length > 3 ? ', …' : ''}` };
  }
  if (removed.length > 0) {
    return { level: 'additive', text: `sync, removes ${removed.slice(0, 3).map(name).join(', ')}${removed.length > 3 ? ', …' : ''} (no stored data)` };
  }
  if (changed.length > 0) {
    return { level: 'additive', text: `sync, changes ${changed.slice(0, 3).map(name).join(', ')}${changed.length > 3 ? ', …' : ''} (a smaller size or another type loses data)` };
  }
  if (added.length > 0) return { level: 'additive', text: `sync, adds ${added.slice(0, 3).map(name).join(', ')}${added.length > 3 ? ', …' : ''}` };
  if (diff.properties) return { level: 'additive', text: 'sync (object properties)' };
  return { level: 'none', text: 'none, code only' };
}

/** The name code uses for an object: the extended object for an extension. */
export function subjectOf(o: Pick<ChangedObject, 'axFolder' | 'name'>): string {
  return /Extension$/.test(o.axFolder) && o.name.includes('.') ? o.name.split('.')[0] : o.name;
}

const identifierRe = (names: string[]) =>
  new RegExp(`(?<![\\w])(${names.map(n => n.replace(/[^\w]/g, '')).filter(Boolean).join('|')})(?![\\w])`, 'gi');

export interface RepoFile { rel: string; text: string }

/**
 * Who names what: for each subject, the repo files (relative) that contain it as a whole
 * identifier. One regex over every file.
 */
export function namedBy(files: RepoFile[], subjects: string[]): Map<string, string[]> {
  const out = new Map<string, string[]>(subjects.map(s => [s.toLowerCase(), []]));
  if (subjects.length === 0) return out;
  const re = identifierRe(subjects);
  for (const f of files) {
    const seen = new Set<string>();
    for (const m of f.text.matchAll(re)) seen.add(m[1].toLowerCase());
    for (const s of seen) out.get(s)?.push(f.rel);
  }
  return out;
}

const objectNameOf = (rel: string) => path.basename(rel).replace(/\.xml$/i, '');

/** Repository object files (Ax folders), tracked and untracked. */
async function repoObjectFiles(repo: string): Promise<{ files: RepoFile[]; truncated: boolean }> {
  const { stdout } = await execFileAsync('git', [
    '-c', 'core.quotepath=false', 'ls-files', '--cached', '--others', '--exclude-standard', '--', '*.xml',
  ], { cwd: repo, windowsHide: true, maxBuffer: 1024 * 1024 * 50, timeout: 30_000 });
  const rels = stdout.split('\n').map(l => l.trim()).filter(l => /(^|\/)Ax[A-Za-z]+\/[^/]+\.xml$/.test(l));
  const truncated = rels.length > MAX_SCAN_FILES;
  const files: RepoFile[] = [];
  for (const rel of rels.slice(0, MAX_SCAN_FILES)) {
    try { files.push({ rel, text: await readFile(path.join(repo, rel), 'utf-8') }); } catch { /* deleted */ }
  }
  return { files, truncated };
}

export interface ImpactRow {
  object: ChangedObject;
  sync: { level: SyncLevel; text: string };
  usedBy: string[];
  /** Removed elements still named elsewhere: `field Rate` → objects. */
  breaks: Array<{ element: string; by: string[] }>;
  entryPoint?: { ok: boolean; text: string };
}

/** The impact rows of a change set. `files` is the repository content (injected for tests). */
export async function computeImpact(
  cs: ChangeSet, files: RepoFile[], db?: any,
): Promise<ImpactRow[]> {
  const changedRels = new Set(cs.objects.flatMap(o => [o.file, o.oldFile]).filter(Boolean).map(f => f!.replace(/\\/g, '/').toLowerCase()));
  const outside = files.filter(f => !changedRels.has(f.rel.toLowerCase()));

  const diffs = new Map<ChangedObject, ElementDiff | undefined>();
  for (const o of cs.objects) {
    if (o.status !== 'modified' && o.status !== 'renamed') continue;
    const sides = await readBothSides(cs, o);
    diffs.set(o, sides.base && sides.head ? diffObjectXml(sides.base, sides.head) : undefined);
  }

  // Used by: named outside the change set. Extensions are left out: every user of CustTable is
  // not a user of a CustTable extension.
  const subjects = cs.objects.filter(o => !/Extension$/.test(o.axFolder)).map(o => o.name);
  const users = namedBy(outside, [...new Set(subjects)]);

  // Breaks: a removed element named (with its owner) anywhere but the object itself, the
  // changed files included, since they may still use it.
  const removedBy = new Map<ChangedObject, ElementDiff['removed']>();
  for (const [o, d] of diffs) {
    const refs = d?.removed.filter(e => REFERABLE.has(e.tag.toLowerCase())) ?? [];
    if (refs.length > 0) removedBy.set(o, refs);
  }
  const breakNames = [...new Set([...removedBy.values()].flatMap(els => els.map(e => e.name)))];
  const owners = [...new Set([...removedBy.keys()].map(subjectOf))];
  const elementUsers = namedBy(files, breakNames);
  const ownerUsers = namedBy(files, owners);

  // Entry points and their security chain, per model folder.
  const live = cs.objects.filter(o => o.status !== 'deleted').map(o => ({ ...o, abs: path.join(cs.repo, o.file) }));
  const eps = await entryPointsOf(live.map(o => ({ axFolder: o.axFolder, name: o.name, file: o.abs })));
  const verdictOf = new Map<string, { ok: boolean; text: string }>();
  const byModelDir = new Map<string, EntryPoints[]>();
  for (const o of live) {
    const ep = eps.get(o.abs);
    if (!ep) continue;
    const dir = path.dirname(path.dirname(o.abs));
    byModelDir.set(dir, [...(byModelDir.get(dir) ?? []), ep]);
  }
  for (const [dir, list] of byModelDir) {
    const verdict = await securityVerdicts(list, dir, db);
    for (const o of live) {
      const ep = eps.get(o.abs);
      if (ep && path.dirname(path.dirname(o.abs)) === dir) {
        const v = verdict(ep);
        verdictOf.set(o.abs, { ok: v.ok, text: v.text });
      }
    }
  }

  return cs.objects.map(o => {
    const self = o.file.replace(/\\/g, '/').toLowerCase();
    const usedBy = /Extension$/.test(o.axFolder) ? [] : (users.get(o.name.toLowerCase()) ?? []).map(objectNameOf);
    const breaks: ImpactRow['breaks'] = [];
    const ownerFiles = new Set(ownerUsers.get(subjectOf(o).toLowerCase()) ?? []);
    for (const e of removedBy.get(o) ?? []) {
      const by = (elementUsers.get(e.name.toLowerCase()) ?? [])
        .filter(rel => rel.toLowerCase() !== self && ownerFiles.has(rel));
      if (by.length > 0) breaks.push({ element: `${elementWord(e.tag)} ${e.name}`, by: by.map(objectNameOf) });
    }
    return {
      object: o,
      sync: syncImpact(o, diffs.get(o)),
      usedBy: [...new Set(usedBy)],
      breaks,
      entryPoint: verdictOf.get(path.join(cs.repo, o.file)),
    };
  });
}

const list = (names: string[], max = 3) =>
  names.length === 0 ? '–' : `${names.length}: ${names.slice(0, max).join(', ')}${names.length > max ? ', …' : ''}`;

export function renderImpact(cs: ChangeSet, rows: ImpactRow[], notes: string[] = []): string {
  const base = cs.mergeBase ? `${cs.baseRef} (merge base ${cs.baseCommit.slice(0, 8)})` : cs.baseRef;
  if (rows.length === 0) return `## Impact of the changes since ${base}\n\nNo AOT object changed in ${cs.repo}.${notes.map(n => `\n${n}`).join('')}`;
  const lines = [
    `## Impact of the changes since ${base} — ${rows.length} object(s)`,
    '',
    '| Object | Type | Change | DB sync | Used by (outside the change) | Entry point |',
    '|---|---|---|---|---|---|',
  ];
  for (const r of rows) {
    lines.push(`| ${r.object.name} | ${r.object.axFolder} | ${r.object.status} | ${r.sync.text} | ${list(r.usedBy)} | ` +
      `${r.entryPoint ? r.entryPoint.text : '–'} |`);
  }
  const breaks = rows.flatMap(r => r.breaks.map(b => `- ❌ ${r.object.name}: removed ${b.element} is still named by ${list(b.by, 5)}`));
  if (breaks.length > 0) lines.push('', '### Still uses what was removed', ...breaks);

  const level: SyncLevel = rows.some(r => r.sync.level === 'destructive') ? 'destructive'
    : rows.some(r => r.sync.level === 'additive') ? 'additive' : 'none';
  const open = rows.filter(r => r.entryPoint && !r.entryPoint.ok);
  lines.push(
    '',
    level === 'none' ? '- DB sync: not needed (no schema object changed).'
      : level === 'additive' ? '- DB sync: needed, no stored data dropped.'
      : '- DB sync: needed, ⚠️ destructive: something is dropped, and its data with it. Check before deploying.',
    open.length === 0
      ? (rows.some(r => r.entryPoint) ? '- Entry points: every one reaches a role.' : '- Entry points: none changed.')
      : `- Entry points: ❌ ${open.length} reach no role (${open.map(r => r.object.name).join(', ')}): no user can open them until a privilege, duty and role grant them.`,
    `- Used by: whole-identifier matches in this repository's object files (custom code only).`,
    ...notes.map(n => `- ${n}`),
  );
  return lines.join('\n');
}

export async function analyzeImpactTool(request: CallToolRequest, context: XppServerContext) {
  const args = (request.params.arguments ?? {}) as Record<string, unknown>;
  const ref = typeof args.changedSince === 'string' && args.changedSince.trim() ? args.changedSince.trim() : 'HEAD';
  const configManager = getConfigManager();
  let projectDir: string | null = null;
  try {
    const projectPath = await configManager.getProjectPath();
    if (projectPath) projectDir = path.dirname(projectPath);
  } catch { /* best-effort */ }
  const cs = await readChangeSet(ref, [
    configManager.getWorkspacePath(), projectDir, process.env.D365FO_WORKSPACE_PATH,
    await configManager.getCustomPackagesPath().catch(() => null),
  ]);
  if ('error' in cs) {
    return { content: [{ type: 'text', text: `❌ analyze_code(mode="impact"): ${cs.error}` }], isError: true };
  }
  const { files, truncated } = cs.objects.length > 0 ? await repoObjectFiles(cs.repo) : { files: [], truncated: false };
  let db: any;
  try { db = (context as any)?.symbolIndex?.getReadDb?.(); } catch { /* no index: disk security only */ }
  const rows = await computeImpact(cs, files, db);
  const notes = truncated ? [`⚠️ Only the first ${MAX_SCAN_FILES} object files were read for "Used by".`] : [];
  const outside = await modelOutsideRepoNote(cs.repo, context);
  if (outside) notes.push(outside);
  return { content: [{ type: 'text', text: renderImpact(cs, rows, notes) }] };
}
