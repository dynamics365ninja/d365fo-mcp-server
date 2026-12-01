/**
 * Eval task specs (`eval/tasks/<id>.json`). The validator here is the contract:
 * an unknown key is a typo that would silently check nothing, so it is refused.
 */
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';

export interface ObjectExpectation {
  /** `<AxFolder>/<name glob>`, e.g. `AxTable/*ContosoEvalAsset`. Must match exactly one file. */
  object: string;
  /** Element paths that must exist, e.g. `Fields/AxTableField[Name=AssetId]/Mandatory=Yes`. */
  has?: string[];
  /** Element paths that must not exist. */
  lacks?: string[];
  /** Regular expressions (case-insensitive) the object's X++ source must match. */
  code?: string[];
  /** Regular expressions the object's X++ source must not match. */
  codeLacks?: string[];
}

export interface EvalTask {
  id: string;
  title: string;
  instruction: string;
  expect: ObjectExpectation[];
  /** `<AxFolder>/<name glob>` entries that must match no file (delete/remove tasks). */
  absent?: string[];
  /** Repo-relative AxClass XML files holding the SysTest classes that judge behaviour. */
  systests?: string[];
  /** BP monikers the task cannot avoid; every other finding fails it. */
  bpAllow?: string[];
}

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(HERE, '..', '..');
export const TASKS_DIR = path.join(REPO_ROOT, 'eval', 'tasks');
export const RUNS_DIR = path.join(REPO_ROOT, 'eval', 'runs');

const TASK_KEYS = ['id', 'title', 'instruction', 'expect', 'absent', 'systests', 'bpAllow'];
const EXPECT_KEYS = ['object', 'has', 'lacks', 'code', 'codeLacks'];
const OBJECT_REF = /^Ax[A-Za-z]+\/[A-Za-z0-9_.*]+$/;

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(v => typeof v === 'string' && v !== '');
}

/** Every way `raw` breaks the task contract; empty means it is a valid task. */
export function taskProblems(raw: unknown): string[] {
  if (typeof raw !== 'object' || raw === null) return ['not an object'];
  const task = raw as Record<string, unknown>;
  const problems: string[] = [];

  for (const key of Object.keys(task)) {
    if (!TASK_KEYS.includes(key)) problems.push(`unknown key "${key}"`);
  }
  for (const key of ['id', 'title', 'instruction']) {
    if (typeof task[key] !== 'string' || task[key] === '') problems.push(`"${key}" must be a non-empty string`);
  }
  for (const key of ['absent', 'systests', 'bpAllow']) {
    if (task[key] !== undefined && !isStringArray(task[key])) problems.push(`"${key}" must be a string array`);
  }
  if (isStringArray(task.absent)) {
    for (const ref of task.absent) {
      if (!OBJECT_REF.test(ref)) problems.push(`absent "${ref}" is not <AxFolder>/<name glob>`);
    }
  }

  if (!Array.isArray(task.expect) || task.expect.length === 0) {
    problems.push('"expect" must list at least one object');
    return problems;
  }
  for (const [i, entry] of task.expect.entries()) {
    const e = (entry ?? {}) as Record<string, unknown>;
    for (const key of Object.keys(e)) {
      if (!EXPECT_KEYS.includes(key)) problems.push(`expect[${i}]: unknown key "${key}"`);
    }
    if (typeof e.object !== 'string' || !OBJECT_REF.test(e.object)) {
      problems.push(`expect[${i}]: "object" must be <AxFolder>/<name glob>`);
    }
    for (const key of ['has', 'lacks', 'code', 'codeLacks']) {
      if (e[key] !== undefined && !isStringArray(e[key])) problems.push(`expect[${i}]: "${key}" must be a string array`);
    }
    for (const key of ['code', 'codeLacks']) {
      const patterns = e[key];
      if (!isStringArray(patterns)) continue;
      for (const pattern of patterns) {
        try {
          new RegExp(pattern, 'i');
        } catch {
          problems.push(`expect[${i}]: "${pattern}" is not a regular expression`);
        }
      }
    }
  }
  return problems;
}

export function loadTasks(dir: string = TASKS_DIR): EvalTask[] {
  return fs
    .readdirSync(dir)
    .filter(f => f.endsWith('.json'))
    .sort()
    .map(file => {
      const raw = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8').replace(/^﻿/, ''));
      const problems = taskProblems(raw);
      if (raw?.id !== file.replace(/\.json$/, '')) problems.push('"id" must equal the file name');
      if (problems.length > 0) throw new Error(`eval/tasks/${file}: ${problems.join('; ')}`);
      return raw as EvalTask;
    });
}
