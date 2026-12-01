/**
 * Eval loop CLI. Protocol: eval/README.md.
 *
 *   npm run eval -- list
 *   npm run eval -- clean <modelDir>
 *   npm run eval -- check <taskId> --model-dir <dir> [--build-log f] [--bp-output f]
 *                   [--systest f]... [--started ISO] [--tool-calls n] [--failed-calls n]
 *                   [--class C] [--note "..."]
 *   npm run eval -- report
 *
 * `<modelDir>` is the sandbox folder holding the Ax* directories.
 * Exit codes of `check`: 0 pass, 1 fail, 3 incomplete, 2 usage error.
 */
import { execSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { parseArgs } from 'util';
import { sandboxResidue } from './assertions.js';
import { DEFECT_CLASSES, evaluateRun, readRuns, reasons, renderReport, type DefectClass } from './run.js';
import { loadTasks, REPO_ROOT, RUNS_DIR } from './tasks.js';

const USAGE = 'usage: npm run eval -- list | clean <modelDir> | check <taskId> --model-dir <dir> [options] | report';

class UsageError extends Error {}

function count(value: string | undefined, flag: string): number | undefined {
  if (value === undefined) return undefined;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) throw new UsageError(`${flag} must be a non-negative integer`);
  return n;
}

function minutesSince(started: string | undefined, now: Date): number | undefined {
  if (started === undefined) return undefined;
  const from = Date.parse(started);
  if (Number.isNaN(from) || from > now.getTime()) {
    throw new UsageError('--started must be a past ISO timestamp');
  }
  return Math.round((now.getTime() - from) / 60_000);
}

function serverSha(): string {
  try {
    return execSync('git rev-parse --short HEAD', { cwd: REPO_ROOT }).toString().trim();
  } catch {
    return 'unknown';
  }
}

const read = (file: string | undefined) =>
  file === undefined ? undefined : fs.readFileSync(path.resolve(file), 'utf8');

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      'model-dir': { type: 'string' },
      'build-log': { type: 'string' },
      'bp-output': { type: 'string' },
      systest: { type: 'string', multiple: true },
      started: { type: 'string' },
      'tool-calls': { type: 'string' },
      'failed-calls': { type: 'string' },
      class: { type: 'string' },
      note: { type: 'string' },
    },
  });
  const [command, argument] = positionals;

  if (command === 'list') {
    for (const task of loadTasks()) console.log(`${task.id.padEnd(22)} ${task.title}`);
    return 0;
  }

  if (command === 'clean' && argument) {
    const modelDir = path.resolve(argument);
    if (!fs.existsSync(modelDir)) throw new UsageError(`Model folder not found: ${modelDir}`);
    const residue = sandboxResidue(modelDir);
    console.log(residue.length === 0 ? 'Sandbox is clean.' : `Sandbox holds ${residue.length} object(s):\n${residue.join('\n')}`);
    return residue.length === 0 ? 0 : 1;
  }

  if (command === 'report') {
    console.log(renderReport(loadTasks(), readRuns(RUNS_DIR)));
    return 0;
  }

  if (command === 'check' && argument) {
    const task = loadTasks().find(t => t.id === argument);
    if (!task) throw new UsageError(`No task "${argument}" — see: npm run eval -- list`);
    const modelDir = values['model-dir'];
    if (!modelDir || !fs.existsSync(modelDir)) throw new UsageError('--model-dir must name an existing folder');
    const defectClass = values.class as DefectClass | undefined;
    if (defectClass && !DEFECT_CLASSES.includes(defectClass)) {
      throw new UsageError(`--class must be one of ${DEFECT_CLASSES.join(', ')}`);
    }

    const now = new Date();
    const record = await evaluateRun(
      task,
      {
        modelDir: path.resolve(modelDir),
        buildLog: read(values['build-log']),
        bpOutput: read(values['bp-output']),
        systestOutputs: (values.systest ?? []).map(f => read(f)!),
        effort: {
          minutes: minutesSince(values.started, now),
          toolCalls: count(values['tool-calls'], '--tool-calls'),
          failedToolCalls: count(values['failed-calls'], '--failed-calls'),
        },
        defectClass,
        note: values.note,
      },
      { timestamp: now.toISOString(), serverSha: serverSha() },
    );

    fs.mkdirSync(RUNS_DIR, { recursive: true });
    const file = path.join(RUNS_DIR, `${record.timestamp.replace(/[:.]/g, '')}__${task.id}.json`);
    fs.writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`);

    console.log(`${task.id}: ${record.verdict.toUpperCase()}`);
    for (const line of reasons(record)) console.log(`  ${line}`);
    console.log(`Wrote ${path.relative(REPO_ROOT, file)}`);
    return record.verdict === 'pass' ? 0 : record.verdict === 'fail' ? 1 : 3;
  }

  throw new UsageError(USAGE);
}

main(process.argv.slice(2)).then(
  code => process.exit(code),
  (error: unknown) => {
    const code = (error as { code?: unknown } | undefined)?.code;
    const usage = error instanceof UsageError
      || (typeof code === 'string' && code.startsWith('ERR_PARSE_ARGS'));
    console.error(usage ? `${(error as Error).message}\n${USAGE}` : error);
    process.exit(2);
  },
);
