/**
 * Cold-start benchmark: spawn the built server over stdio and time process start → first
 * tools/list answer, then the first get_workspace_info call.
 *
 * Runs in write-only mode, so it needs no metadata database. Build first: it measures dist/.
 *
 * Usage: npx tsx scripts/bench-startup.ts [--runs 7] [--entry dist/index.js]
 */
import { resolve } from 'path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(name);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const runs = Math.max(5, Number(arg('--runs', '7')) || 7);
const entry = resolve(arg('--entry', 'dist/index.js'));
const CALLS: Array<[string, Record<string, unknown>]> = [
  ['get_workspace_info', {}],
];

const median = (v: number[]): number => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)];
const report = (label: string, v: number[]): void =>
  console.log(`${label.padEnd(44)} median ${median(v).toFixed(0).padStart(6)} ms   min ${Math.min(...v).toFixed(0)}   max ${Math.max(...v).toFixed(0)}`);

const coldStart: number[] = [];
const callTimes = CALLS.map((): number[] => []);
let listChars = 0;

for (let run = 0; run < runs; run++) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [entry],
    env: { ...(process.env as Record<string, string>), MCP_SERVER_MODE: 'write-only' },
    stderr: 'ignore',
  });
  const client = new Client({ name: 'bench-startup', version: '1.0.0' }, { capabilities: {} });
  const start = performance.now();
  await client.connect(transport);
  const { tools } = await client.listTools();
  coldStart.push(performance.now() - start);
  listChars = JSON.stringify(tools).length;
  for (const [i, [name, args]] of CALLS.entries()) {
    const t = performance.now();
    const r = await client.callTool({ name, arguments: args });
    if (r.isError) throw new Error(`${name} ${JSON.stringify(args)} failed: ${JSON.stringify(r.content).slice(0, 300)}`);
    callTimes[i].push(performance.now() - t);
  }
  await client.close();
}

console.log(`entry ${entry} · ${runs} runs · write-only tools/list ${listChars} chars`);
report('process start → first tools/list', coldStart);
for (const [i, [name, args]] of CALLS.entries()) report(`${name} ${JSON.stringify(args)}`, callTimes[i]);
