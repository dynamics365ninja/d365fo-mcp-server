/** Which SysTestConsole hung is remembered over a restart of the server. */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { hungBefore, rememberHung } from '../../src/tools/sdlc/hungRunners';

const DAY = 24 * 60 * 60 * 1000;
let dir: string;
let runner: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hung-runners-'));
  runner = path.join(dir, 'SysTestConsole.17.0.exe');
  fs.writeFileSync(runner, 'exe');
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('a SysTestConsole that hung', () => {
  it('is remembered', () => {
    expect(hungBefore(dir, runner)).toBe(false);
    rememberHung(dir, runner);
    expect(hungBefore(dir, runner)).toBe(true);
    expect(hungBefore(dir, path.join(dir, 'SysTestConsole.exe'))).toBe(false);
  });

  it('gets a new chance after an update and after a month', () => {
    rememberHung(dir, runner, 0);
    expect(hungBefore(dir, runner, 29 * DAY)).toBe(true);
    expect(hungBefore(dir, runner, 31 * DAY)).toBe(false);
    fs.utimesSync(runner, new Date(5_000), new Date(5_000));
    expect(hungBefore(dir, runner, DAY)).toBe(false);
  });

  it('does not matter when the file cannot be read or written', () => {
    fs.writeFileSync(path.join(dir, '.systest-runners.json'), 'not json');
    expect(hungBefore(dir, runner)).toBe(false);
    expect(() => rememberHung(path.join(dir, 'missing'), runner)).not.toThrow();
  });
});
