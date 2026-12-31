/**
 * The SysTestConsole binaries that hung where another one ran the test. Kept in the data
 * directory, so that a new server does not wait for the time limit again.
 *
 * An entry holds the file's time stamp and expires: a platform update or a repaired machine
 * gives the binary a new chance. A failed read or write only costs that wait.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';

const FILE = '.systest-runners.json';
const EXPIRES_MS = 30 * 24 * 60 * 60 * 1000;

interface Entry { modified: number; seen: number }

function readAll(dataDir: string): Record<string, Entry> {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(path.join(dataDir, FILE), 'utf-8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, Entry> : {};
  } catch {
    return {};
  }
}

const modifiedAt = (runner: string): number | undefined => {
  try { return fs.statSync(runner).mtimeMs; } catch { return undefined; }
};

export function hungBefore(dataDir: string, runner: string, now = Date.now()): boolean {
  const entry = readAll(dataDir)[runner.toLowerCase()];
  return !!entry && now - entry.seen < EXPIRES_MS && entry.modified === modifiedAt(runner);
}

export function rememberHung(dataDir: string, runner: string, now = Date.now()): void {
  const modified = modifiedAt(runner);
  if (modified === undefined) return;
  try {
    fs.writeFileSync(path.join(dataDir, FILE), `${JSON.stringify({ ...readAll(dataDir), [runner.toLowerCase()]: { modified, seen: now } }, null, 2)}\n`);
  } catch { /* only costs the wait */ }
}
