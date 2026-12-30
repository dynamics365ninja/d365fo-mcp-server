/**
 * Every write asks all projects of the model whether they list the object. With a model
 * split over a thousand projects, reading each file again took 0.6 s each time.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';

const reads: string[] = [];
vi.mock('fs/promises', async orig => {
  const real = await orig<typeof import('fs/promises')>();
  return {
    ...real,
    readFile: (...args: Parameters<typeof real.readFile>) => {
      reads.push(String(args[0]));
      return real.readFile(...args);
    },
  };
});

import { readProjectIncludes } from '../../src/workspace/projectMembership.js';

const project = (name: string) => `<Project><ItemGroup><Content Include="AxClass\\${name}" /></ItemGroup></Project>`;

let dir: string;
let file: string;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'includes-'));
  file = path.join(dir, 'ContosoExt.rnrproj');
  await fs.writeFile(file, project('ContosoOne'));
  reads.length = 0;
});
afterEach(async () => {
  vi.useRealTimers();
  await fs.rm(dir, { recursive: true, force: true });
});

/** The file system stamps the files with the real time, so only the server's clock moves. */
const aMinuteLater = () => vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 60_000 });

describe('readProjectIncludes', () => {
  it('does not read a project file again that has not changed', async () => {
    aMinuteLater();
    const first = await readProjectIncludes(file);
    expect(await readProjectIncludes(file)).toBe(first);
    expect(reads).toEqual([file]);
  });

  it('reads a changed file again, also when its size and modification time are the same', async () => {
    aMinuteLater();
    const at = new Date('2026-01-01T00:00:00Z');
    await fs.utimes(file, at, at);
    await readProjectIncludes(file);
    // Two quick writes can share one ctime, which is the only thing that differs here.
    await new Promise(resolve => setTimeout(resolve, 50));
    await fs.writeFile(file, project('ContosoTwo'));
    await fs.utimes(file, at, at);
    expect([...(await readProjectIncludes(file))]).toEqual(['axclass\\contosotwo']);
  });

  it('reads a file again that changed just before it was read', async () => {
    await readProjectIncludes(file);
    await readProjectIncludes(file);
    expect(reads).toEqual([file, file]);
  });
});
