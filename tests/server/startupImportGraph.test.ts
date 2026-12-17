/**
 * What the stdio server reads before it can answer `initialize`, pinned.
 *
 * A stdio client times the server from spawn to the `initialize` reply — Claude
 * Code gives it 30 s — and ESM loads every static import of src/index.ts before
 * main() runs. Those imports had grown to about 1,400 files: every tool
 * implementation through toolHandler.ts (MSAL alone was 120), the Azure Storage
 * SDK for a download most installs never make, and express. Warm, that took two
 * seconds. On the first start after a reboot each file is a cold disk read plus
 * an antivirus scan, and the handshake took 10–35 s, so the server came up
 * disconnected about once a day.
 *
 * Tool implementations now load on first use (src/tools/toolModules.ts),
 * the rest where it is used. This walks the static graph from src/index.ts — no
 * `import()`, no `import type` — and fails when a static import brings one back.
 */

import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'fs';
import path from 'path';

const ENTRY = 'src/index.ts';

/** Static, value-level import specifiers of a file: no `import()`, no `import type`/`export type`. */
function staticImportsOf(file: string): string[] {
  const src = readFileSync(file, 'utf8')
    // Comments may quote import lines; they load nothing. Only comments that
    // start a line: a `/*` inside a string ('**/*.xml') is not a comment, and
    // stripping from there to the next `*/` could hide a real import.
    .replace(/^\s*\/\*[\s\S]*?\*\//gm, '')
    .replace(/^\s*\/\/.*$/gm, '');
  const specs: string[] = [];
  for (const m of src.matchAll(/^\s*(?:import|export)\s+(?!type\b)[^'"`;]*?\sfrom\s*['"]([^'"]+)['"]/gm)) {
    specs.push(m[1]);
  }
  for (const m of src.matchAll(/^\s*import\s+['"]([^'"]+)['"]/gm)) specs.push(m[1]);
  return specs;
}

/**
 * A relative specifier as the .ts source file it names. Throws when there is
 * none: a specifier the walker cannot follow would hide everything behind it.
 */
function resolveSource(from: string, spec: string): string {
  const base = path.posix.join(path.posix.dirname(from), spec);
  for (const candidate of [base.replace(/\.js$/, '.ts'), `${base}.ts`, `${base}/index.ts`]) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(`${from}: cannot resolve '${spec}' to a source file`);
}

/** Every source file and bare package reachable from ENTRY through static imports. */
function staticGraph(): { files: Set<string>; packages: Set<string> } {
  const files = new Set<string>();
  const packages = new Set<string>();
  const queue = [ENTRY];
  while (queue.length > 0) {
    const file = queue.pop()!;
    if (files.has(file)) continue;
    files.add(file);
    for (const spec of staticImportsOf(file)) {
      if (spec.startsWith('.')) {
        const target = resolveSource(file, spec);
        if (!files.has(target)) queue.push(target);
      } else if (!spec.startsWith('node:')) {
        const parts = spec.split('/');
        packages.add(spec.startsWith('@') ? `${parts[0]}/${parts[1]}` : parts[0]);
      }
    }
  }
  return { files, packages };
}

describe('static import graph of the stdio entry point', () => {
  const { files, packages } = staticGraph();

  it('walks the real graph (sanity check of the walker itself)', () => {
    expect(files.has('src/server/mcpServer.ts')).toBe(true);
    expect(files.has('src/tools/toolHandler.ts')).toBe(true);
    expect(files.has('src/server/toolSchemas/index.ts')).toBe(true);
    expect(packages.has('@modelcontextprotocol/sdk')).toBe(true);
  });

  it('reaches no tool implementation', () => {
    // toolHandler.ts dispatches through toolModules.ts, and caps what comes back
    // (responseCaps.ts); the implementations load on first use or in the preload
    // behind the handshake. The schema of get_object_info needs the list of
    // object types, which lives apart from the readers for exactly this reason.
    const allowed = new Set([
      'src/tools/toolHandler.ts',
      'src/tools/toolModules.ts',
      'src/tools/responseCaps.ts',
      'src/tools/readers/objectInfoTypes.ts',
    ]);
    const reached = [...files].filter(f => f.startsWith('src/tools/') && !allowed.has(f)).sort();
    expect(reached, `tool modules imported statically from ${ENTRY}:\n${reached.join('\n')}`).toEqual([]);
  });

  it('reaches none of the heavy packages a handshake does not use', () => {
    // MSAL (Dataverse auth for SysTest/UDE), the Azure Storage SDK (DB download),
    // express and compression (HTTP mode only).
    const heavy = [...packages].filter(p => p.startsWith('@azure/') || p === 'express' || p === 'compression');
    expect(heavy, `heavy packages imported statically from ${ENTRY}`).toEqual([]);
  });
});

describe('object types of get_object_info', () => {
  it('has a reader for every type the schema publishes, and no reader it does not', async () => {
    // The list moved out of the registry so the schema could import it without the
    // readers; nothing but this test keeps the two from drifting apart.
    const { OBJECT_INFO_TYPES } = await import('../../src/tools/readers/objectInfoTypes');
    const { READER_DISPATCH } = await import('../../src/tools/readers/objectInfoRegistry');
    expect(Object.keys(READER_DISPATCH).sort()).toEqual([...OBJECT_INFO_TYPES].sort());
  });
});
