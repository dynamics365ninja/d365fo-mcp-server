/**
 * run_systest_class(changedSince="<ref>") — which test classes cover a change set.
 *
 * A test class is picked when it changed itself, or when its source names an object that
 * changed (a table it fills, a class it calls, the base test class it extends). Names are
 * matched as whole X++ identifiers, case-insensitively, in the class file's code: declaration
 * and methods, comments left out. Only direct mentions count: a test of a class that uses a
 * changed table is not found through that class.
 *
 * Candidates are the AxClass files of the git work tree (tracked and untracked), so the
 * selection reads the repository that holds the change and nothing else: no index, no
 * PackagesLocalDirectory, no environment.
 */

import { execFile } from 'child_process';
import { readFile } from 'fs/promises';
import path from 'path';
import util from 'util';
import { changedFilesSince } from './bpChangedSince.js';
import { readTestClass } from './udeSysTest.js';
import { blankCommentsAndStrings } from '../../metadata/xppDeclaration.js';

const execFileAsync = util.promisify(execFile);

/** An object of the change set, under the name tests would use for it. */
export interface ChangedTarget {
  model: string;
  axFolder: string;
  /** The file's object name. */
  name: string;
  /** The name a test would write: the extended object for an extension. */
  subject: string;
  /** The changed file, absolute. */
  file: string;
}

/** `<Model>/<AxFolder>/<Name>.xml` → target; null for any other path. */
export function changedTargetOf(file: string, xml?: string): ChangedTarget | null {
  const parts = file.split(/[\\/]+/).filter(Boolean);
  const base = parts.at(-1) ?? '';
  const axFolder = parts.at(-2);
  const model = parts.at(-3);
  if (!base.toLowerCase().endsWith('.xml') || !axFolder || !/^Ax[A-Za-z]+$/.test(axFolder) || !model) return null;
  const name = base.slice(0, -'.xml'.length);
  let subject = name;
  // AxTableExtension/CustTable.ContosoExt and the like: tests name the extended object.
  if (/Extension$/.test(axFolder) && name.includes('.')) subject = name.split('.')[0];
  // A class extension (CoC): tests call the class it extends.
  if (axFolder === 'AxClass' && xml) {
    const target = /\[\s*ExtensionOf\s*\(\s*(?:classStr|tableStr|formStr|formDataSourceStr|formControlStr|formDataFieldStr|dataEntityViewStr|viewStr|mapStr)\s*\(\s*(\w+)/i
      .exec(xml);
    if (target) subject = target[1];
  }
  return { model, axFolder, name, subject, file };
}

export interface SelectedTestClass {
  className: string;
  model: string;
  file: string;
  /** Why: "changed", or the changed objects its code names. */
  reason: string;
}

/** The X++ code of an AxClass document (declaration and method bodies), comments and strings blanked. */
export function classCode(xml: string): string {
  const parts = [...xml.matchAll(/<!\[CDATA\[([\s\S]*?)\]\]>/g)].map(m => m[1]);
  return blankCommentsAndStrings(parts.join('\n'));
}

/**
 * Pick the test classes among `candidates` (path → xml). Pure: the change set and the files
 * are passed in, so the rule is testable without git.
 */
export function selectTestClasses(
  changed: ChangedTarget[],
  candidates: Array<{ file: string; xml: string }>,
): SelectedTestClass[] {
  const changedFiles = new Set(changed.map(c => path.resolve(c.file).toLowerCase()));
  // A subject named by several changed files (two extensions of CustTable) is matched once.
  const subjects = new Map<string, string>();
  for (const c of changed) if (!subjects.has(c.subject.toLowerCase())) subjects.set(c.subject.toLowerCase(), c.subject);

  const selected: SelectedTestClass[] = [];
  for (const { file, xml } of candidates) {
    const test = readTestClass(xml);
    if (!test || test.isAbstract || test.methods.every(m => m.inactive)) continue;
    const target = changedTargetOf(file);
    if (!target) continue;
    if (changedFiles.has(path.resolve(file).toLowerCase())) {
      selected.push({ className: test.name, model: target.model, file, reason: 'changed' });
      continue;
    }
    const words = new Set((classCode(xml).match(/[A-Za-z_]\w*/g) ?? []).map(w => w.toLowerCase()));
    const named = [...subjects.entries()]
      .filter(([key]) => key !== test.name.toLowerCase() && words.has(key))
      .map(([, subject]) => subject);
    if (named.length > 0) {
      selected.push({
        className: test.name, model: target.model, file,
        reason: `names ${named.slice(0, 4).join(', ')}${named.length > 4 ? ` +${named.length - 4} more` : ''}`,
      });
    }
  }
  return selected.sort((a, b) => a.model.localeCompare(b.model) || a.className.localeCompare(b.className));
}

/** Cheap pre-filter before a class file is parsed: no `SysTest` anywhere, no test class. */
const mayBeTest = (xml: string) => /SysTest|\btest\w*\s*\(/i.test(xml);

export interface ChangeSetSelection {
  ref: string;
  repo: string;
  changed: ChangedTarget[];
  selected: SelectedTestClass[];
}

/** The test classes of the change set since `ref`, read from the git work tree around `candidates`. */
export async function selectTestClassesSince(
  ref: string,
  candidates: Array<string | null | undefined>,
): Promise<ChangeSetSelection | { error: string }> {
  const found = await changedFilesSince(ref, candidates);
  if ('error' in found) return found;
  const changed: ChangedTarget[] = [];
  for (const file of found.files) {
    if (!/[\\/]Ax[A-Za-z]+[\\/][^\\/]+\.xml$/i.test(file)) continue;
    let xml: string | undefined;
    if (/[\\/]AxClass[\\/]/i.test(file)) {
      try { xml = await readFile(file, 'utf-8'); } catch { /* deleted since */ }
    }
    const t = changedTargetOf(file, xml);
    if (t) changed.push(t);
  }
  if (changed.length === 0) return { ref, repo: found.repo, changed, selected: [] };

  const { stdout } = await execFileAsync('git', [
    '-c', 'core.quotepath=false', 'ls-files', '--cached', '--others', '--exclude-standard', '--', '*/AxClass/*.xml',
  ], { cwd: found.repo, windowsHide: true, maxBuffer: 1024 * 1024 * 50, timeout: 30_000 });
  const files: Array<{ file: string; xml: string }> = [];
  for (const rel of stdout.split('\n').map(l => l.trim()).filter(Boolean)) {
    const file = path.join(found.repo, rel);
    let xml: string;
    try { xml = await readFile(file, 'utf-8'); } catch { continue; }
    if (mayBeTest(xml)) files.push({ file, xml });
  }
  return { ref, repo: found.repo, changed, selected: selectTestClasses(changed, files) };
}

/** The selection as text, ending in what the tool does with it. */
export function renderSelection(sel: ChangeSetSelection): string {
  const lines = [
    `## Test classes for the changes since ${sel.ref}`,
    `${sel.changed.length} changed object(s) in ${sel.repo}; ${sel.selected.length} test class(es) picked ` +
      '(changed, or naming a changed object in their code; direct mentions only).',
  ];
  if (sel.selected.length > 0) {
    lines.push('', '| Test class | Model | Why |', '|---|---|---|');
    for (const s of sel.selected) lines.push(`| ${s.className} | ${s.model} | ${s.reason} |`);
  }
  return lines.join('\n');
}
