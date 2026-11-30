/**
 * The `.mcp.json` block printed at the end of setup / instance add.
 *
 * Shared by both commands so a single-server install and an instance produce
 * the same shape — only the config path differs.
 */
import * as fs from 'node:fs';
import { dirname, resolve } from 'node:path';
import { isNpxCache, paths, repoRoot } from './context.js';
import type { SettingsStore } from './settingsStore.js';
import { p } from './ui.js';

/**
 * A stdio server entry.
 *
 * D365FO_CONFIG is passed explicitly rather than left to discovery: the IDE
 * spawns node from an arbitrary working directory, and one clone can serve
 * several configurations. Anything else added to this `env` block still wins
 * over the config file, which is how a per-solution override (a different
 * D365FO_MODEL_NAME, say) is expressed.
 */
export function stdioServer(
  store: SettingsStore,
  extraEnv?: Record<string, string>,
  codeRoot: string = repoRoot,
): Record<string, unknown> {
  const env = { D365FO_CONFIG: store.configPath, ...extraEnv };
  // Run from the npx cache (`npx d365fo-mcp setup`), the package directory is
  // a cache entry npm may delete at any time; a path into it would stop working
  // with no warning. `serve` resolves the same installation from wherever npx
  // puts the package next time. A checkout or a global install keeps the
  // direct path: it is stable, and it pins the server to the version that built
  // the bridge and the index.
  if (isNpxCache(codeRoot)) {
    return { command: 'npx', args: ['-y', 'd365fo-mcp', 'serve'], env };
  }
  return {
    command: 'node',
    args: [resolve(codeRoot, 'dist', 'index.js')],
    env,
  };
}

export function mcpJsonNote(servers: Record<string, unknown>, title = '.mcp.json'): void {
  const json = JSON.stringify({ servers }, null, 2);
  p.note(json, title);
  // Also write the JSON to a file so it can be copied as-is into VS.
  // It goes to the data directory, not the package: npm updates replace the
  // package directory and may not be writable.
  const outPath = paths.mcpSuggestion;
  fs.mkdirSync(dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, json + '\n', 'utf8');
  p.log.info(`.mcp.json prepared at: ${outPath}`);
}

export function placementNote(): void {
  p.note(
    'Copy the generated .mcp.json to one of these locations:\n' +
    '  %USERPROFILE%\\.mcp.json          — all solutions (recommended)\n' +
    '  next to the .sln                 — that solution only\n\n' +
    'Make sure .github\\copilot-instructions.md exists in a parent folder\n' +
    'of your solutions (mandatory for Copilot — see docs/SETUP.md).\n' +
    'Restart Visual Studio after copying .mcp.json.',
    'Where it goes',
  );
}
