/** H-009: one detection walked the same folders up to six times, 2 s each on a large repository. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import * as fsp from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('fs/promises', async original => {
  const actual = await original<typeof import('fs/promises')>();
  return { ...actual, readdir: vi.fn(actual.readdir) };
});

import { detectD365Project, forgetProjectWalks, scanAllD365Projects } from '../../src/utils/workspaceDetector';

const root = mkdtempSync(join(tmpdir(), 'walk-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const project = (...at: string[]) => {
  const dir = join(root, ...at);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${at.at(-1)}.rnrproj`), `<Project><PropertyGroup><Model>${at.at(-1)}</Model></PropertyGroup></Project>`);
};
const readdir = vi.mocked(fsp.readdir);
beforeEach(() => { forgetProjectWalks(); readdir.mockClear(); });

describe('the walk for .rnrproj files', () => {
  it('is made once for callers that ask in a row, at any depth', async () => {
    project('a', 'ContosoExt');
    project('1', '2', '3', '4', 'ContosoDeep');
    expect((await detectD365Project(root, 3))?.modelName).toBe('ContosoExt');
    const reads = readdir.mock.calls.length;
    expect((await scanAllD365Projects(root)).map(p => p.modelName).sort()).toEqual(['ContosoDeep', 'ContosoExt']);
    expect(readdir.mock.calls.length).toBe(reads);
  });

  it('is made again after a project was written', async () => {
    await scanAllD365Projects(root);
    project('b', 'ContosoNew');
    expect((await scanAllD365Projects(root)).map(p => p.modelName)).not.toContain('ContosoNew');
    forgetProjectWalks();
    expect((await scanAllD365Projects(root)).map(p => p.modelName)).toContain('ContosoNew');
  });
});
