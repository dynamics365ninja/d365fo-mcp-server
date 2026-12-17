/**
 * The two forms a path is compared in: lexical (as given, `..` collapsed) and real
 * (symlinks and junctions followed). Shared by the containment guard and the read-only
 * metadata roots, so both judge a path the same way.
 */

import * as path from 'path';
import { realpathSync } from 'fs';

/**
 * True when `p` looks absolute on either POSIX or Windows, regardless of host
 * OS. The server routinely runs on Windows but tests (and Azure proxy) run on
 * Linux/macOS against Windows-style paths — using only `path.isAbsolute` would
 * reject valid production paths in those cross-platform contexts.
 */
export function isAbsoluteCrossPlatform(p: string): boolean {
  if (!p) return false;
  if (path.isAbsolute(p)) return true;
  // Windows drive letter (C:\...) or UNC (\\server\share\...)
  return /^[a-zA-Z]:[\\/]/.test(p) || /^\\\\[^\\/]+[\\/][^\\/]+/.test(p);
}

function toAbsolute(p: string): string {
  // Already-absolute input is NOT handed to path.resolve: on POSIX it would treat
  // a Windows-style "C:\…" path as relative and prefix the cwd, and this server is
  // routinely asked about Windows paths from a Linux host (tests, Azure proxy).
  // `..` collapsing is therefore done lexically by lexicalResolve below, which is
  // what actually neutralises traversal — see the note there.
  return isAbsoluteCrossPlatform(p) ? p : path.resolve(p);
}

/** Split an absolute path into its root prefix (`C:/`, `//server/share/`, `/`) and the rest. */
function splitRoot(p: string): { root: string; rest: string } {
  const s = p.replace(/\\/g, '/');
  const unc = /^(\/\/[^/]+\/[^/]+)(?:\/|$)/.exec(s);
  if (unc) return { root: unc[1] + '/', rest: s.slice(unc[0].length) };
  const drive = /^([a-zA-Z]:)\//.exec(s);
  if (drive) return { root: drive[1] + '/', rest: s.slice(drive[0].length) };
  if (s.startsWith('/')) return { root: '/', rest: s.slice(1) };
  return { root: '', rest: s };
}

/**
 * Absolute, POSIX-separated, with `.` and `..` segments collapsed lexically.
 *
 * This is the step that makes containment sound. Without it an already-absolute
 * path kept its `..` segments all the way through both the root check and the
 * AOT-shape check — `<root>/Pkg/Model/AxTable/a.xml/../../../../../evil/x.xml`
 * starts under an allowed root and its first four segments are shaped like a
 * valid AOT path, so it passed every guard and Win32 collapsed it only at the
 * moment of the write, landing anywhere on disk.
 *
 * Returns null when the path climbs above its own root: such a path has no
 * meaning as a target here and is rejected outright rather than clamped.
 */
function lexicalResolve(p: string): string | null {
  if (!p) return null;
  const { root, rest } = splitRoot(toAbsolute(p));
  const out: string[] = [];
  for (const seg of rest.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (out.length === 0) return null; // escapes above the root
      out.pop();
      continue;
    }
    out.push(seg);
  }
  return (root + out.join('/')).replace(/\/+$/, '');
}

/** Absolute + POSIX separators, WITHOUT symlink resolution (the as-given form). */
export function lexicalNorm(p: string): string {
  return lexicalResolve(p) ?? '';
}

/**
 * Absolute + POSIX separators WITH symlink resolution (realpath).
 *
 * A write target usually does not exist yet, so realpathSync throws on the full
 * path; we then resolve the deepest ancestor that DOES exist and re-append the
 * remainder, so a new file under a symlinked model directory still resolves
 * through that symlink instead of silently falling back to the lexical form.
 */
export function realNorm(p: string): string {
  const lex = lexicalResolve(p);
  if (lex === null) return '';
  const posix = (s: string) => s.replace(/\\/g, '/').replace(/\/+$/, '');
  try { return posix(realpathSync(lex)); } catch { /* target may not exist yet */ }
  const { root, rest } = splitRoot(lex);
  const segs = rest.split('/').filter(Boolean);
  for (let i = segs.length - 1; i > 0; i--) {
    try {
      const real = posix(realpathSync(root + segs.slice(0, i).join('/')));
      return [real, ...segs.slice(i)].join('/');
    } catch { /* keep climbing */ }
  }
  return lex;
}

/** True when `child` is `parent` or sits below it. Both already in one of the forms above. */
export function startsUnder(child: string, parent: string): boolean {
  if (!parent) return false;
  const c = child.toLowerCase();
  const p = parent.toLowerCase();
  return c === p || c.startsWith(p + '/');
}
