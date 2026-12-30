/**
 * get_workspace_info(changes=true) — what changed, said in AOT terms.
 *
 * The raw `git diff` of an AxTable or AxForm file is long XML in which a new field, a changed
 * method and a moved control all look alike. This reads both sides of every changed object
 * file (the base from git, the head from the working tree) and names what differs: per
 * object its model, its kind and whether it was added, modified, deleted or renamed, and per
 * modified object the named elements (methods, fields, indexes, relations, controls, data
 * sources, ...) that were added, removed or changed.
 *
 * Base: HEAD by default (uncommitted work, the old behaviour of `changes`), or `base` — the
 * merge base of that ref and HEAD, so a branch is compared with where it left `main`. Head:
 * the working tree, untracked files included.
 */

import { execFile } from 'child_process';
import { readFile } from 'fs/promises';
import path from 'path';
import util from 'util';
import { isSafeRef } from './bpChangedSince.js';

const execFileAsync = util.promisify(execFile);

async function git(args: string[], cwd: string): Promise<string> {
  const { stdout } = await execFileAsync('git', ['-c', 'core.quotepath=false', ...args], {
    cwd, windowsHide: true, maxBuffer: 1024 * 1024 * 50, timeout: 30_000,
  });
  return stdout;
}

// ── XML element diff ─────────────────────────────────────────────────────────

export interface NamedElement {
  /** XML tag, e.g. `Method`, `AxTableField`. */
  tag: string;
  name: string;
  /** The element's own text, with its named descendants cut out. */
  own: string;
  /** Key of the closest named ancestor below the root, if any. */
  parent?: string;
}

const OPEN_NAMED = /<([A-Za-z][\w.]*)(\s[^>]*)?>\s*<Name>([^<]*)<\/Name>/g;

/** Index of the `</tag>` that closes the element opened at `from`, or -1. */
function closingIndex(xml: string, tag: string, from: number): number {
  const re = new RegExp(`<(/?)${tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=[\\s>/])[^>]*?(/?)>`, 'g');
  re.lastIndex = from;
  let depth = 0;
  for (let m = re.exec(xml); m; m = re.exec(xml)) {
    if (m[1] === '/') {
      depth--;
      if (depth === 0) return m.index + m[0].length;
    } else if (m[2] !== '/') {
      depth++;
    }
  }
  return -1;
}

/**
 * Every element that carries a `<Name>` as its first child, below the root, keyed by its
 * path of `tag:name` steps from the closest named ancestor down (case-insensitive name). The root's own text is returned as `root`.
 */
export function namedElements(xml: string): { root: string; elements: Map<string, NamedElement> } {
  type Span = { tag: string; name: string; start: number; end: number };
  const spans: Span[] = [];
  OPEN_NAMED.lastIndex = 0;
  for (let m = OPEN_NAMED.exec(xml); m; m = OPEN_NAMED.exec(xml)) {
    const end = closingIndex(xml, m[1], m.index);
    if (end < 0) continue;
    spans.push({ tag: m[1], name: m[3].trim(), start: m.index, end });
  }
  // The first span starting at the first element is the root object itself.
  const rootSpan = spans.length > 0 && spans[0].start === xml.search(/<[A-Za-z]/) ? spans.shift() : undefined;
  const ownText = (start: number, end: number) => {
    let text = '';
    let at = start;
    for (const s of spans) {
      if (s.start < at || s.end > end || (s.start === start && s.end === end)) continue;
      text += xml.slice(at, s.start);
      at = s.end;
    }
    return (text + xml.slice(at, end)).replace(/\s+/g, ' ').trim();
  };
  const elements = new Map<string, NamedElement>();
  const open: Array<Span & { key: string }> = [];
  for (const s of spans) {
    while (open.length > 0 && open[open.length - 1].end <= s.start) open.pop();
    const up = open.length > 0 ? open[open.length - 1] : undefined;
    const parent = up?.key;
    // Keyed by path: `clicked` of two buttons, `init` of a form and of its data source, or
    // the constraint `CustAccount` of two relations are different elements.
    const key = `${parent ? `${parent}/` : ''}${s.tag}:${s.name.toLowerCase()}`;
    open.push({ ...s, key });
    if (elements.has(key)) continue;
    // A method of a control or data source is shown with its owner: `ButtonOk.clicked`.
    const name = up && s.tag === 'Method' ? `${up.name}.${s.name}` : s.name;
    elements.set(key, { tag: s.tag, name, own: ownText(s.start, s.end), parent });
  }
  const root = rootSpan ? ownText(rootSpan.start, rootSpan.end) : xml.replace(/\s+/g, ' ').trim();
  return { root, elements };
}

const TAG_WORDS: Record<string, string> = {
  method: 'method',
  axtablefield: 'field',
  axtablefieldgroup: 'field group',
  axtableindex: 'index',
  axtablerelation: 'relation',
  axtabledeleteaction: 'delete action',
  axformcontrol: 'control',
  axformdatasource: 'data source',
  axformdatasourceroot: 'data source',
  axformdatasourcefield: 'data source field',
  axdataentityviewfield: 'field',
  axdataentityviewkey: 'key',
  axdataentityviewrelation: 'relation',
  axqueryroot: 'data source',
  axquerysimpledatasource: 'data source',
  axqueryembeddeddatasource: 'data source',
  axenumvalue: 'value',
  axviewfield: 'field',
  axsecurityentrypointreference: 'entry point',
  axsecuritydatasourcepermission: 'table permission',
  axsecuritydutyreference: 'duty',
  axsecurityprivilegereference: 'privilege',
  axmenuelementmenuitemreference: 'menu item',
  axmenuelementsubmenu: 'submenu',
  axserviceoperation: 'operation',
};

/** A readable kind for an element tag: `field`, `method`, or the tag without its `Ax`. */
export function elementWord(tag: string): string {
  const known = TAG_WORDS[tag.toLowerCase()];
  if (known) return known;
  // Extension elements: AxTableFieldExtension... keep the base word.
  const base = tag.replace(/Extension$/, '');
  return TAG_WORDS[base.toLowerCase()] ?? base.replace(/^Ax/, '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
}

export interface ElementDiff {
  added: NamedElement[];
  removed: NamedElement[];
  changed: NamedElement[];
  /** The object's own properties (Label, TableGroup, Extends, ...) differ. */
  properties: boolean;
}

export function diffObjectXml(baseXml: string, headXml: string): ElementDiff {
  const a = namedElements(baseXml);
  const b = namedElements(headXml);
  const added: NamedElement[] = [];
  const removed: NamedElement[] = [];
  const changed: NamedElement[] = [];
  // A child of an added or removed element came or went with it: only the element is named.
  const isNew = (key: string | undefined): boolean => !!key && (!a.elements.has(key) || isNew(b.elements.get(key)?.parent));
  const isGone = (key: string | undefined): boolean => !!key && (!b.elements.has(key) || isGone(a.elements.get(key)?.parent));
  for (const [key, el] of b.elements) {
    const old = a.elements.get(key);
    if (!old) { if (!isNew(el.parent)) added.push(el); }
    else if (old.own !== el.own) changed.push(el);
  }
  for (const [key, el] of a.elements) if (!b.elements.has(key) && !isGone(el.parent)) removed.push(el);
  return { added, removed, changed, properties: a.root !== b.root };
}

/** `+field Rate, ~method validateWrite, -index OldIdx, properties`, capped. */
export function describeElementDiff(d: ElementDiff, max = 8): string {
  const parts = [
    ...d.added.map(e => `+${elementWord(e.tag)} ${e.name}`),
    ...d.removed.map(e => `-${elementWord(e.tag)} ${e.name}`),
    ...d.changed.map(e => `~${elementWord(e.tag)} ${e.name}`),
  ];
  const shown = parts.slice(0, max);
  if (parts.length > max) shown.push(`+${parts.length - max} more`);
  if (d.properties) shown.push('properties');
  return shown.length > 0 ? shown.join(', ') : 'whitespace or order only';
}

// ── Change set ───────────────────────────────────────────────────────────────

export type ChangeStatus = 'added' | 'modified' | 'deleted' | 'renamed';

export interface ChangedObject {
  status: ChangeStatus;
  /** Package folder, model folder, AOT folder and object name, read off the path. */
  packageName?: string;
  model: string;
  axFolder: string;
  name: string;
  /** Repository-relative path, `/`-separated (the new path of a rename). */
  file: string;
  oldFile?: string;
}

/** `<...>/<Package>/<Model>/<AxFolder>/<Name>.xml`, or null for any other path. */
export function aotPathParts(rel: string): { packageName?: string; model: string; axFolder: string; name: string } | null {
  const parts = rel.split(/[\\/]+/).filter(Boolean);
  const base = parts.at(-1) ?? '';
  const folder = parts.at(-2);
  const model = parts.at(-3);
  if (!base.toLowerCase().endsWith('.xml') || !folder || !/^Ax[A-Za-z]+$/.test(folder) || !model) return null;
  return { packageName: parts.at(-4), model, axFolder: folder, name: base.slice(0, -'.xml'.length) };
}

/** Parse `git diff --name-status -M` output. */
export function parseNameStatus(out: string): Array<{ status: ChangeStatus; file: string; oldFile?: string }> {
  const rows: Array<{ status: ChangeStatus; file: string; oldFile?: string }> = [];
  for (const line of out.split('\n')) {
    const cols = line.replace(/\r$/, '').split('\t');
    if (cols.length < 2 || !cols[0]) continue;
    const code = cols[0][0];
    if (code === 'R' && cols.length >= 3) rows.push({ status: 'renamed', oldFile: cols[1], file: cols[2] });
    else if (code === 'A') rows.push({ status: 'added', file: cols[1] });
    else if (code === 'D') rows.push({ status: 'deleted', file: cols[1] });
    else if (code === 'C' && cols.length >= 3) rows.push({ status: 'added', file: cols[2] });
    else rows.push({ status: 'modified', file: cols[1] });
  }
  return rows;
}

export interface ChangeSet {
  repo: string;
  /** The ref as given, and the commit compared with (the merge base for a branch ref). */
  baseRef: string;
  baseCommit: string;
  mergeBase: boolean;
  headCommit?: string;
  objects: ChangedObject[];
  /** Changed files that are not AOT object files (label files, projects, scripts). */
  otherFiles: string[];
}

/** The changed objects between `baseRef` (merge base with HEAD) and the working tree. */
export async function readChangeSet(
  baseRef: string,
  candidates: Array<string | null | undefined>,
): Promise<ChangeSet | { error: string }> {
  if (!isSafeRef(baseRef)) return { error: `"${baseRef}" is not a usable git ref.` };
  let repo: string | undefined;
  for (const dir of candidates) {
    if (!dir) continue;
    try { repo = (await git(['rev-parse', '--show-toplevel'], dir)).trim() || undefined; } catch { /* next */ }
    if (repo) break;
  }
  if (!repo) return { error: 'no git work tree found around the workspace or the project.' };
  let baseCommit: string;
  try {
    baseCommit = (await git(['rev-parse', '--verify', `${baseRef}^{commit}`], repo)).trim();
  } catch {
    return { error: `"${baseRef}" is not a commit in ${repo}.` };
  }
  let headCommit: string | undefined;
  try { headCommit = (await git(['rev-parse', 'HEAD'], repo)).trim(); } catch { /* no commit yet */ }
  let mergeBase = false;
  if (headCommit && headCommit !== baseCommit) {
    try {
      const mb = (await git(['merge-base', baseCommit, 'HEAD'], repo)).trim();
      if (mb && mb !== baseCommit) { baseCommit = mb; mergeBase = true; }
    } catch { /* unrelated histories: the ref itself */ }
  }
  let rows: Array<{ status: ChangeStatus; file: string; oldFile?: string }>;
  try {
    rows = parseNameStatus(await git(['diff', '--name-status', '-M', baseCommit, '--'], repo));
    const untracked = await git(['ls-files', '--others', '--exclude-standard'], repo);
    for (const f of untracked.split('\n').map(l => l.trim()).filter(Boolean)) rows.push({ status: 'added', file: f });
  } catch (e: any) {
    return { error: `git could not diff against "${baseRef}": ${String(e?.stderr || e?.message || e).trim().split('\n')[0]}` };
  }
  const objects: ChangedObject[] = [];
  const otherFiles: string[] = [];
  for (const r of rows) {
    const parts = aotPathParts(r.file);
    if (parts) objects.push({ ...parts, status: r.status, file: r.file, oldFile: r.oldFile });
    else otherFiles.push(r.file);
  }
  return { repo, baseRef, baseCommit, mergeBase, headCommit, objects, otherFiles };
}

/** Both sides of a changed object's XML; '' for a side that does not exist. */
export async function readBothSides(cs: Pick<ChangeSet, 'repo' | 'baseCommit'>, o: ChangedObject): Promise<{ base: string; head: string }> {
  let base = '';
  let head = '';
  if (o.status !== 'added') {
    try { base = await git(['show', `${cs.baseCommit}:${(o.oldFile ?? o.file).replace(/\\/g, '/')}`], cs.repo); } catch { /* not in base */ }
  }
  if (o.status !== 'deleted') {
    try { head = await readFile(path.join(cs.repo, o.file), 'utf-8'); } catch { /* removed since */ }
  }
  return { base, head };
}

const short = (sha?: string) => (sha ? sha.slice(0, 8) : '(none)');

/** The AOT summary text. `maxObjects` bounds the table; the counts always cover everything. */
export async function renderChangeSetSummary(cs: ChangeSet, maxObjects = 60): Promise<string> {
  const lines: string[] = [];
  const baseText = cs.mergeBase
    ? `${cs.baseRef} → merge base ${short(cs.baseCommit)}`
    : `${cs.baseRef} (${short(cs.baseCommit)})`;
  lines.push(`## Changes in AOT terms — base ${baseText}, head ${short(cs.headCommit)} + working tree`);
  lines.push(`Repository: ${cs.repo}`);
  if (cs.objects.length === 0) {
    lines.push('', `No AOT object differs from the base.${cs.otherFiles.length ? ` ${cs.otherFiles.length} other file(s) changed.` : ''}`);
    return lines.join('\n');
  }
  const byStatus = (s: ChangeStatus) => cs.objects.filter(o => o.status === s).length;
  const models = [...new Set(cs.objects.map(o => o.model))];
  lines.push(
    `${cs.objects.length} object(s) in ${models.length} model(s): ${byStatus('added')} added, ` +
    `${byStatus('modified')} modified, ${byStatus('deleted')} deleted, ${byStatus('renamed')} renamed.`,
  );

  let shown = 0;
  for (const model of models.sort((a, b) => a.localeCompare(b))) {
    const objs = cs.objects.filter(o => o.model === model)
      .sort((a, b) => a.axFolder.localeCompare(b.axFolder) || a.name.localeCompare(b.name));
    const pkg = objs[0].packageName && objs[0].packageName.toLowerCase() !== model.toLowerCase()
      ? ` (package ${objs[0].packageName})` : '';
    lines.push('', `### ${model}${pkg}`, '', '| Object | Type | Change | Elements |', '|---|---|---|---|');
    for (const o of objs) {
      if (shown >= maxObjects) break;
      shown++;
      let detail = '';
      if (o.status === 'modified' || o.status === 'renamed') {
        const sides = await readBothSides(cs, o);
        detail = sides.base && sides.head ? describeElementDiff(diffObjectXml(sides.base, sides.head)) : '';
      } else if (o.status === 'added') {
        const { head } = await readBothSides(cs, o);
        const n = head ? namedElements(head).elements.size : 0;
        detail = n > 0 ? `${n} element(s)` : '';
      }
      const change = o.status === 'renamed' && o.oldFile
        ? `renamed from ${aotPathParts(o.oldFile)?.name ?? o.oldFile}` : o.status;
      lines.push(`| ${o.name} | ${o.axFolder} | ${change} | ${detail || '–'} |`);
    }
  }
  if (shown < cs.objects.length) lines.push('', `… ${cs.objects.length - shown} more object(s) not listed.`);
  if (cs.otherFiles.length > 0) {
    const labels = cs.otherFiles.filter(f => /\.label\.txt$/i.test(f)).length;
    const projects = cs.otherFiles.filter(f => /\.rnrproj$/i.test(f)).length;
    lines.push('', `Other files: ${cs.otherFiles.length} (${labels} label file(s), ${projects} project(s), ` +
      `${cs.otherFiles.length - labels - projects} more).`);
  }
  lines.push('', 'Legend: + added, - removed, ~ changed element. "properties": the object\'s own properties differ.');
  return lines.join('\n');
}
