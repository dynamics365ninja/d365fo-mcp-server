/**
 * Finding and running Team Explorer's TF.exe.
 *
 * Always execFile, never a shell: the paths of D365FO objects hold spaces and brackets, and a
 * comment is free text. The PAT goes in /login only when the command needs the server.
 */
import { execFile } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { redact } from './parse.js';

const TF_RELATIVE = path.win32.join('Common7', 'IDE', 'CommonExtensions', 'Microsoft', 'TeamFoundation', 'Team Explorer', 'TF.exe');
const VSWHERE = 'C:\\Program Files (x86)\\Microsoft Visual Studio\\Installer\\vswhere.exe';

/** The usual install folders, newest first. */
export const KNOWN_VS_ROOTS = [
  'C:\\Program Files\\Microsoft Visual Studio\\2022\\Enterprise',
  'C:\\Program Files\\Microsoft Visual Studio\\2022\\Professional',
  'C:\\Program Files\\Microsoft Visual Studio\\2022\\Community',
  'C:\\Program Files (x86)\\Microsoft Visual Studio\\2019\\Enterprise',
  'C:\\Program Files (x86)\\Microsoft Visual Studio\\2019\\Professional',
  'C:\\Program Files (x86)\\Microsoft Visual Studio\\2019\\Community',
];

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

let cachedTf: string | undefined;

/** TF.exe: the configured path, else vswhere's installations, else the usual folders. */
export async function locateTf(configured: string | undefined, exists: (p: string) => boolean = fs.existsSync): Promise<string | undefined> {
  if (configured) return exists(configured) ? configured : undefined;
  if (cachedTf && exists(cachedTf)) return cachedTf;
  const roots: string[] = [];
  if (exists(VSWHERE)) {
    const res = await run(VSWHERE, ['-all', '-prerelease', '-products', '*', '-sort', '-property', 'installationPath'], { timeoutMs: 15_000 });
    if (res.code === 0) roots.push(...res.stdout.split(/\r?\n/).map(s => s.trim()).filter(Boolean));
  }
  roots.push(...KNOWN_VS_ROOTS);
  cachedTf = roots.map(r => path.win32.join(r, TF_RELATIVE)).find(p => exists(p));
  return cachedTf;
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
