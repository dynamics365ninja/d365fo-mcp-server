#!/usr/bin/env node
/**
 * d365fo-mcp — interactive management CLI for the D365 F&O MCP Server.
 *
 * Every operation is a plain subcommand (scriptable, CI-friendly); running
 * with no arguments opens an interactive menu, and any missing argument is
 * asked for with predefined choices. The instances/*.ps1 scripts remain as a
 * PowerShell fallback for the same flows.
 *
 *   d365fo-mcp                  interactive menu
 *   d365fo-mcp connect [url]    use a deployed server — no clone, no build
 *   d365fo-mcp setup            first-time setup wizard (scenarios A–F)
 *   d365fo-mcp config [section] change settings after setup
 *   d365fo-mcp doctor           environment & installation health check
 *   d365fo-mcp session <log>    round-trip cost analysis of an agent session
 *   d365fo-mcp tools [name]     a running server's tools, or one tool's arguments
 *   d365fo-mcp call <tool> …    call one tool from a shell and print its answer
 *   d365fo-mcp start [name]     run the root server or an instance
 *   d365fo-mcp serve [-i name]  stdio server for an MCP client to spawn
 *   d365fo-mcp update [--yes]   git pull + npm install + build (+ bridge/index)
 *   d365fo-mcp index [name]     rebuild the metadata index (--all: all instances)
 *   d365fo-mcp instance …       add | list | run | rebuild | upgrade
 */
import { Command } from 'commander';
import { callCommand, toolsCommand, type ToolClientOptions } from './commands/call.js';
import { configCommand } from './commands/config.js';
import { connectCommand } from './commands/connect.js';
import { doctorCommand } from './commands/doctor.js';
import { indexCommand } from './commands/indexCmd.js';
import { instanceAddCommand, instanceListCommand, instanceUpgradeCommand } from './commands/instance.js';
import { sessionCommand } from './commands/session.js';
import { setupCommand } from './commands/setup.js';
import { serveCommand } from './commands/serve.js';
import { startCommand } from './commands/start.js';
import { updateCommand } from './commands/update.js';
import { askSelect, p } from './ui.js';
import { isFullInstall } from './context.js';
import { VERSION } from '../version.js';
import { listInstances } from './instances.js';
import { KNOWN_FORMATS } from './session/sessionLog.js';

const program = new Command();

program
  .name('d365fo-mcp')
  .description('Manage the D365 F&O MCP Server: setup, updates, instances, index builds')
  .version(VERSION);

program.command('connect')
  .argument('[url]', 'URL of the deployed server (e.g. https://your-server.azurewebsites.net)')
  .option('-c, --client <client>', 'vs | vscode | cursor | claude')
  .option('-k, --api-key <key>', 'API key, when the server enforces one')
  .option('-y, --yes', 'non-interactive: skip the confirmation questions')
  .option('-f, --force', 'write even when the server cannot be reached')
  .description('Point an editor at an already-deployed server (no clone needed)')
  .action(connectCommand);

program.command('setup')
  .description('First-time setup wizard (deployment scenarios A–F from docs/SETUP.md)')
  .action(setupCommand);

program.command('config')
  .argument('[section]', 'environment | workspace | naming | index | server | bridge | behavior | azure')
  .option('-i, --instance <name>', 'edit an instance instead of the root server')
  .option('--xpp-config', 'only repick the pinned XPP config (UDE)')
  .description('Change settings after setup — every question explains itself (docs/CONFIGURATION.md)')
  .action((section: string | undefined, opts: { instance?: string; xppConfig?: boolean }) => configCommand(section, opts));

program.command('doctor')
  .description('Check the environment and installation; prints a fix for every problem')
  .action(doctorCommand);

program.command('session')
  .argument('[log]', 'agent-host log (Copilot Chat: …/debug-logs/<id>/main.jsonl; Claude Code: ~/.claude/projects/<project>/<id>.jsonl); omit it with --host')
  .option('--host <host>', 'find the log instead of taking its path: claude | copilot, for the current folder or --project')
  .option('--last <n>', 'with --host: analyse the n most recent sessions, newest first (default 1)')
  .option('--project <folder>', 'with --host: the folder whose sessions to find (default: the current directory)')
  .option('--workspace <folder>', 'same as --project')
  .option('--json', 'machine-readable output, for tracking the number across releases')
  .option('--format <id>', `force a log format instead of sniffing it (${KNOWN_FORMATS.join(', ')})`)
  .option('--top <n>', 'rows of the per-tool table to print (default 10)')
  .option('--rates <list>', 'price the tokens: <cached>,<uncached>,<cacheWrite>,<output>[,<cacheWrite1h>] per million (for hosts that record no cost per request)')
  .option('--no-subagents', "Claude Code: leave out the helper agents' files next to the log")
  .description('Round-trip cost analysis of an agent session: fitted rates, attribution, wasted round trips')
  .action((log: string | undefined, opts: { json?: boolean; format?: string; top?: string; rates?: string; subagents?: boolean; host?: string; last?: string; project?: string; workspace?: string }) => sessionCommand(log, opts));

// `tools` and `call` reach a server that is already running in HTTP mode, so the
// index loads once instead of once per command (see commands/call.ts).
const SERVER_URL_HELP = 'server endpoint, e.g. http://127.0.0.1:8080/mcp (default: this machine, port from the configuration; env D365FO_MCP_URL)';

program.command('tools')
  .argument('[name]', 'a tool name: print its full description and arguments')
  .option('--url <url>', SERVER_URL_HELP)
  .option('-i, --instance <name>', "use an instance's port and API key instead of the root server's")
  .option('-k, --api-key <key>', 'API key, when the server enforces one (env D365FO_MCP_API_KEY)')
  .option('--json', 'print the raw tools/list entries')
  .description('List the tools of a running server (d365fo-mcp start), one line each, or show one tool in full')
  .action((name: string | undefined, opts: ToolClientOptions) => toolsCommand(name, opts));

program.command('call')
  .argument('[tool]', 'tool name (d365fo-mcp tools lists them)')
  .argument('[args...]', "arguments as key=value (a.b=value for a nested field), or one JSON object")
  .option('--url <url>', SERVER_URL_HELP)
  .option('-i, --instance <name>', "use an instance's port and API key instead of the root server's")
  .option('-k, --api-key <key>', 'API key, when the server enforces one (env D365FO_MCP_API_KEY)')
  .option('--workspace <path>', 'workspace folder to send, as an IDE client does (default: none)')
  .option('--timeout <seconds>', 'give up after this long (default 660, just above the server\'s own limit)')
  .option('--json', 'print the raw tool result as JSON')
  .description('Call one tool on a running server and print its answer, for agents and scripts that work through a shell')
  .action((tool: string | undefined, args: string[], opts: ToolClientOptions) => callCommand(tool, args, opts));

program.command('start')
  .argument('[instance]', "instance name, or 'root' for the repo-level .env")
  .description('Start the server in the foreground (HTTP mode)')
  .action(startCommand);

program.command('serve')
  .option('-i, --instance <name>', "serve an instance instead of the root server ('root' selects the root server)")
  .description('Run the server over stdio for an MCP client that spawns it (never prompts, keeps stdout for the protocol)')
  .action(serveCommand);

program.command('update')
  .option('-y, --yes', 'non-interactive: accept defaults, skip the reindex question')
  .description('Update the installation: git pull + npm install + build (+ bridge, index)')
  .action(updateCommand);

program.command('index')
  .argument('[instance]', "instance name, or 'root' for the repo-level .env")
  .option('--all', 'rebuild every instance')
  .option('-y, --yes', 'non-interactive: skip confirmation questions')
  .option('--binary-only', 're-import only the binary ISV models (index.binaryIsvModels) and index them')
  .option('--force-binary', 'import binary ISV models even when their references do not match this platform')
  .description('Rebuild the metadata index (extract + binary ISV models + build database)')
  .action(indexCommand);

const instance = program.command('instance').description('Manage multi-instance setups (Scenario F)');
instance.command('add')
  .argument('[name]', 'instance name')
  .argument('[port]', 'HTTP port')
  .description('Create a new instance (folder + .env from the template)')
  .action(instanceAddCommand);
instance.command('list')
  .description('List instances with port, index size and pinned XPP config')
  .action(instanceListCommand);
instance.command('run')
  .argument('[name]', 'instance name')
  .description('Start an instance (alias of: d365fo-mcp start <name>)')
  .action(startCommand);
instance.command('rebuild')
  .argument('[name]', 'instance name')
  .option('--all', 'rebuild every instance')
  .description('Rebuild the index of an instance (alias of: d365fo-mcp index <name>)')
  .action((name: string | undefined, opts: { all?: boolean }) => indexCommand(name, opts));
instance.command('upgrade')
  .argument('[name]', 'instance name')
  .description('Repoint an instance at a new XPP config after a UDE upgrade, then rebuild')
  .action(instanceUpgradeCommand);

/** No arguments → interactive menu over the same commands. */
async function mainMenu(): Promise<void> {
  p.intro('d365fo-mcp — D365 F&O MCP Server management');
  const hasInstances = listInstances().length > 0;
  // Without a full installation only `connect` can actually do anything, so it
  // leads — everything above it in the full list would just print the
  // installer hint.
  const connectEntry = { value: 'connect', label: 'Connect', hint: 'use a server someone already deployed' };
  const action = await askSelect('What do you want to do?', [
    ...(isFullInstall ? [] : [connectEntry]),
    { value: 'setup', label: 'Setup', hint: 'first-time setup wizard' },
    ...(isFullInstall ? [connectEntry] : []),
    { value: 'config', label: 'Change settings', hint: 'edit one area of the configuration' },
    { value: 'doctor', label: 'Doctor', hint: 'check environment & installation' },
    { value: 'start', label: 'Start server', hint: hasInstances ? 'root or an instance' : 'root server' },
    { value: 'update', label: 'Update', hint: 'git pull + install + build' },
    { value: 'index', label: 'Rebuild index', hint: 'extract metadata + build database' },
    { value: 'instance-add', label: 'Add instance', hint: 'new multi-instance environment' },
    ...(hasInstances ? [
      { value: 'instance-list', label: 'List instances' },
      { value: 'instance-upgrade', label: 'Upgrade instance', hint: 'repoint at a new XPP config' },
    ] : []),
  ]);
  switch (action) {
    case 'connect': return connectCommand(undefined, {});
    case 'setup': return setupCommand();
    case 'config': return configCommand(undefined, {});
    case 'doctor': return doctorCommand();
    case 'start': return startCommand(undefined);
    case 'update': return updateCommand({});
    case 'index': return indexCommand(undefined, {});
    case 'instance-add': return instanceAddCommand(undefined, undefined);
    case 'instance-list': return instanceListCommand();
    case 'instance-upgrade': return instanceUpgradeCommand(undefined);
  }
}

async function main(): Promise<void> {
  if (process.argv.length <= 2) {
    await mainMenu();
    return;
  }
  await program.parseAsync(process.argv);
}

main().catch((err: unknown) => {
  p.log.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
