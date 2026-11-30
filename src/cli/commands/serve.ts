/**
 * `d365fo-mcp serve [--instance <name>]` — run the server over stdio, for an
 * MCP client that spawns it (the GitHub MCP Registry entry launches
 * `npx d365fo-mcp serve`).
 *
 * Three things set it apart from `start`:
 *
 *  - stdout belongs to the protocol. Nothing here prints to it — no clack
 *    intro, no prompt, no error through `p.log` (which writes to stdout). Every
 *    message goes to stderr, and the server's own output is its own business.
 *  - It never asks. With instances configured and no `--instance`, `start`
 *    shows a picker; an MCP client cannot answer one, so `serve` takes the
 *    root server.
 *  - It finds the configuration for the server. In an npm install the server
 *    looks for its config next to dist/, inside the package, while `setup`
 *    writes it to the data directory recorded in the pointer file — which only
 *    the CLI reads (src/cli/context.ts). Until now the `.mcp.json` written by
 *    setup bridged the two with an explicit D365FO_CONFIG. `serve` sets it
 *    itself, so a client entry with no environment at all (the registry one)
 *    starts on the installation `setup` configured.
 *
 * The server runs as a child process with inherited stdio, not imported into
 * this one: the CLI has already evaluated modules that snapshot process.env,
 * and the server's bootstrap has to see the configuration before any of them
 * (src/bootstrapEnv.ts).
 */
import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import { paths } from '../context.js';
import { listInstances } from '../instances.js';
import { instanceTarget, rootTarget, targetEnv, type Target } from '../target.js';

export interface ServeOptions {
  instance?: string;
}

/** The root server, or the named instance; never a prompt. */
export function resolveServeTarget(instanceName: string | undefined): Target {
  if (!instanceName || instanceName === 'root') return rootTarget();
  const instances = listInstances();
  const inst = instances.find(i => i.name === instanceName);
  if (!inst) {
    throw new Error(
      `Instance '${instanceName}' not found. Available: ${instances.map(i => i.name).join(', ') || '(none)'}`,
    );
  }
  return instanceTarget(inst);
}

/**
 * Environment added to the server's own.
 *
 * A D365FO_CONFIG or ENV_FILE the client already set wins: that is a
 * deliberate choice (and how a `.mcp.json` written by an older setup still
 * behaves exactly as before). Stdio is forced both ways, so neither a terminal
 * on stdin nor `server.forceHttp` in the config file can move the protocol off
 * stdout.
 */
export function serveEnv(target: Target, current: NodeJS.ProcessEnv): Record<string, string> {
  const env: Record<string, string> = { MCP_STDIO_MODE: 'true', MCP_FORCE_HTTP: 'false' };
  if (!current.D365FO_CONFIG && !current.ENV_FILE) Object.assign(env, targetEnv(target));
  return env;
}

export async function serveCommand(opts: ServeOptions): Promise<void> {
  let target: Target;
  try {
    target = resolveServeTarget(opts.instance);
  } catch (err) {
    process.stderr.write(`d365fo-mcp serve: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
    return;
  }
  if (!fs.existsSync(paths.distEntry)) {
    process.stderr.write(
      `d365fo-mcp serve: ${paths.distEntry} not found. In a git checkout, run npm run build first.\n`,
    );
    process.exitCode = 1;
    return;
  }

  const child = spawn(process.execPath, [paths.distEntry], {
    // The client's working directory, not the package's: VS Code starts a
    // stdio server in the first workspace folder and the server uses it.
    cwd: process.cwd(),
    env: { ...process.env, ...serveEnv(target, process.env) },
    stdio: 'inherit',
  });

  // A client that stops the server signals this process; pass it on so the
  // server shuts down cleanly instead of being orphaned. Closing stdin (the
  // other way a client stops it) reaches the child directly through the
  // inherited handle.
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    process.on(signal, () => { if (!child.killed) child.kill(signal); });
  }

  const code = await new Promise<number>(resolvePromise => {
    child.on('error', err => {
      process.stderr.write(`d365fo-mcp serve: could not start the server: ${err.message}\n`);
      resolvePromise(1);
    });
    child.on('exit', (exitCode, signal) => resolvePromise(exitCode ?? (signal ? 1 : 0)));
  });
  process.exitCode = code;
}
