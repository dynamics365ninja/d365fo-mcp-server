/**
 * Finding and running Team Explorer's TF.exe.
 *
 * Always execFile, never a shell: the paths of D365FO objects hold spaces and brackets, and a
 * comment is free text. The PAT goes in /login only when the command needs the server.
 */
import { execFile } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { visualStudioInstallations } from '../../../utils/visualStudio.js';
import { redact } from './parse.js';

const TF_RELATIVE = path.join('Common7', 'IDE', 'CommonExtensions', 'Microsoft', 'TeamFoundation', 'Team Explorer', 'TF.exe');

export interface TfResult { code: number; stdout: string; stderr: string; timedOut: boolean }

function run(file: string, args: string[], options: { cwd?: string; timeoutMs: number }): Promise<TfResult> {
  return new Promise(resolvePromise => {
    execFile(file, args, {
      cwd: options.cwd,
      windowsHide: true,
      timeout: options.timeoutMs,
      maxBuffer: 64 * 1024 * 1024,
      encoding: 'utf8',
    }, (error, stdout, stderr) => {
      const err = error as (NodeJS.ErrnoException & { code?: number | string; killed?: boolean }) | null;
      const code = !err ? 0 : typeof err.code === 'number' ? err.code : -1;
      // Never use err.message: it repeats the whole command line, /login included.
      const spawnError = err && typeof err.code === 'string' ? `${err.code}` : '';
      resolvePromise({ code, stdout: stdout ?? '', stderr: (stderr ?? '') + (spawnError ? `\n${spawnError}` : ''), timedOut: !!err?.killed });
    });
  });
}

let cachedCandidates: string[] = [];

/**
 * The configured TF.exe alone (none when it does not exist), else the one of every Visual Studio,
 * newest first.
 */
export async function tfCandidates(configured: string | undefined, installations?: string[]): Promise<string[]> {
  if (configured) return fs.existsSync(configured) ? [configured] : [];
  const find = (roots: string[]) => roots.map(root => path.join(root, TF_RELATIVE)).filter(p => fs.existsSync(p));
  if (installations) return find(installations);
  if (!cachedCandidates.length || !cachedCandidates.every(p => fs.existsSync(p))) cachedCandidates = find(await visualStudioInstallations());
  return cachedCandidates;
}

const PROBE_TIMEOUT_MS = 30_000;
/** Folder → the TF.exe that knows its workspace. Only hits: a folder can be mapped later. */
const knownTf = new Map<string, string>();

/**
 * The first candidate that knows a workspace for one of the folders, else the first candidate.
 * TF.exe of one Visual Studio version may not see a workspace that another version uses: it then
 * fails with "Unable to determine the source control server." (exit 100).
 */
export async function chooseTf(candidates: string[], folders: string[], runner: typeof runTf = runTf): Promise<string> {
  if (candidates.length < 2) return candidates[0];
  const dirs = [...new Map(folders.map(d => [d.toLowerCase(), d])).entries()];
  for (const [key] of dirs) {
    const known = knownTf.get(key);
    if (known && candidates.includes(known)) return known;
  }
  let timedOut = false;
  for (const tf of candidates) {
    const results = await Promise.all(dirs.map(([, cwd]) => runner(tf, ['vc', 'workfold', '/noprompt'], { cwd, timeoutMs: PROBE_TIMEOUT_MS })));
    const hits = dirs.filter((_, i) => results[i].code === 0);
    // A better candidate that was only slow this time gets another chance on the next call.
    if (!timedOut) for (const [key] of hits) knownTf.set(key, tf);
    if (hits.length) return tf;
    timedOut ||= results.some(r => r.timedOut);
  }
  return candidates[0];
}

export interface TfRunOptions {
  cwd?: string;
  timeoutMs: number;
  /** Log in with this PAT — for commands that reach the server (see loginArgs). */
  pat?: string;
}

/**
 * The login of TF.exe 17.x with a PAT, as verified against dev.azure.com: OAuth login type and a
 * placeholder user name. Basic logins fail with TF30063 whatever the name (empty is refused
 * outright: "There is an extra comma in option login.").
 */
export function loginArgs(pat: string): string[] {
  return ['/loginType:OAuth', `/login:.,${pat}`];
}

/** Run TF.exe; stdout and stderr come back with the PAT masked. */
export async function runTf(tfPath: string, args: string[], options: TfRunOptions): Promise<TfResult> {
  const full = options.pat ? [...args, ...loginArgs(options.pat)] : args;
  const res = await run(tfPath, full, { cwd: options.cwd, timeoutMs: options.timeoutMs });
  return { ...res, stdout: redact(res.stdout, options.pat), stderr: redact(res.stderr, options.pat) };
}

/** Windows caps a command line at 32,767 characters; stay well under it. */
export const MAX_COMMAND_CHARS = 30_000;

export function commandLength(tfPath: string, args: string[]): number {
  return tfPath.length + args.reduce((n, a) => n + a.length + 3, 0) + 80;
}
