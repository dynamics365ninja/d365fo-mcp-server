/**
 * Task catalog gate (VM-free): a task that cannot be run as written wastes a
 * whole VM build before anyone notices.
 */
import * as fs from 'fs';
import * as path from 'path';
import { describe, expect, it } from 'vitest';
import { parsePath } from '../../src/eval/assertions';
import { sysTestClassName } from '../../src/eval/run';
import { loadTasks, REPO_ROOT, taskProblems } from '../../src/eval/tasks';
import { toolSchemas } from '../../src/server/toolSchemas/index';

const tasks = loadTasks();
const cases = tasks.map(t => [t.id, t] as const);
const published = new Set(toolSchemas.map(t => t.name));

describe('eval task contract', () => {
  const valid = { id: 'a', title: 'a', instruction: 'a', expect: [{ object: 'AxTable/*A' }] };

  it('accepts a minimal task', () => {
    expect(taskProblems(valid)).toEqual([]);
  });

  it.each([
    ['an unknown key', { ...valid, golden: 'x' }],
    ['a misspelt assertion key', { ...valid, expect: [{ object: 'AxTable/*A', hass: ['X'] }] }],
    ['no expectation', { ...valid, expect: [] }],
    ['a malformed object reference', { ...valid, expect: [{ object: 'ContosoEvalA' }] }],
    ['a broken regular expression', { ...valid, expect: [{ object: 'AxClass/*A', code: ['('] }] }],
  ])('refuses %s', (_name, task) => {
    expect(taskProblems(task)).not.toEqual([]);
  });
});

describe('eval task catalog', () => {
  it('covers several task types', () => {
    expect(tasks.length).toBeGreaterThanOrEqual(10);
  });

  it.each(cases)('%s: every assertion path parses', (_id, task) => {
    for (const expectation of task.expect) {
      for (const p of [...(expectation.has ?? []), ...(expectation.lacks ?? [])]) {
        expect(() => parsePath(p), p).not.toThrow();
      }
    }
  });

  it.each(cases)('%s: the instruction names only published tools', (_id, task) => {
    const named = [...task.instruction.matchAll(/\b([a-z][a-z0-9]*(?:_[a-z0-9]+)+)\s*\(/g)].map(m => m[1]);

    expect(named.filter(n => !published.has(n))).toEqual([]);
  });

  it.each(cases)('%s: declares exactly the SysTests its instruction asks to deploy', (_id, task) => {
    const mentioned = [...task.instruction.matchAll(/eval\/systests\/[\w.-]+\.xml/g)].map(m => m[0]);

    expect(task.systests ?? []).toEqual(mentioned);
  });

  it.each(cases.filter(([, t]) => t.systests))(
    '%s: the SysTest uses only names the instruction creates',
    async (_id, task) => {
      for (const file of task.systests ?? []) {
        const testClass = await sysTestClassName(file);
        const source = fs.readFileSync(path.join(REPO_ROOT, file), 'utf8');
        const used = new Set(source.match(/\bContoso\w+/g));
        used.delete(testClass);

        expect([...used].filter(name => !task.instruction.includes(name))).toEqual([]);
      }
    },
  );

  it('every SysTest file belongs to a task', () => {
    const declared = new Set(tasks.flatMap(t => t.systests ?? []));
    const files = fs.readdirSync(path.join(REPO_ROOT, 'eval', 'systests'))
      .map(f => `eval/systests/${f}`);

    expect(files.filter(f => !declared.has(f))).toEqual([]);
  });
});
