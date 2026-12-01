/**
 * One task run: gather the evidence, decide the verdict, and summarise the
 * latest runs. Run records are local working files (eval/runs/, gitignored).
 */
import * as fs from 'fs';
import * as path from 'path';
import { checkAssertions, parseAotXml } from './assertions.js';
import {
  judgeBp, judgeBuild, judgeSysTests, splitBuildReply,
  type BpEvidence, type BuildEvidence, type SysTestEvidence,
} from './evidence.js';
import { REPO_ROOT, type EvalTask } from './tasks.js';

export const DEFECT_CLASSES = [
  'TOOL_DEFECT', 'KNOWLEDGE_GAP', 'VALIDATOR_GAP', 'MODEL_ERROR', 'ENV_FLAKE',
] as const;
export type DefectClass = (typeof DEFECT_CLASSES)[number];

export type Verdict = 'pass' | 'fail' | 'incomplete';

export interface Effort {
  minutes?: number;
  toolCalls?: number;
  failedToolCalls?: number;
  /** Where the call counts come from: the harness log, or the agent's own tally. */
  source?: 'log' | 'reported';
}

export interface RunInput {
  /** The agent host that ran the task, e.g. `claude-code` or `github-copilot`. */
  harness: string;
  model?: string;
  modelDir: string;
  /** Text of the build_d365fo_project reply. */
  buildLog?: string;
  /** Text of a separate BP report; defaults to the BP section of the build reply. */
  bpOutput?: string;
  /** Texts of the run_systest_class replies. */
  systestOutputs?: string[];
  effort?: Effort;
  defectClass?: DefectClass;
  note?: string;
}

export interface RunRecord {
  task: string;
  harness: string;
  model?: string;
  timestamp: string;
  serverSha: string;
  verdict: Verdict;
  build: BuildEvidence;
  bp: BpEvidence;
  assertions: string[];
  systest: SysTestEvidence | null;
  effort: Effort;
  defectClass?: DefectClass;
  note?: string;
}

/** The AOT `<Name>` of a SysTest class file. */
export async function sysTestClassName(repoRelativePath: string): Promise<string> {
  const xml = fs.readFileSync(path.join(REPO_ROOT, repoRelativePath), 'utf8');
  const root = (await parseAotXml(xml)) as { Name?: string[] };
  const name = root.Name?.[0];
  if (!name) throw new Error(`${repoRelativePath} has no <Name>`);
  return name;
}

export async function evaluateRun(
  task: EvalTask,
  input: RunInput,
  meta: { timestamp: string; serverSha: string },
): Promise<RunRecord> {
  const testClasses = await Promise.all((task.systests ?? []).map(sysTestClassName));
  const build = judgeBuild(input.buildLog);
  const bpText = input.bpOutput
    ?? (input.buildLog === undefined ? undefined : splitBuildReply(input.buildLog).bp);
  // The repo's own test classes are deployed into the sandbox; their findings are not the task's.
  const bp = judgeBp(bpText, { allow: task.bpAllow, ignoreObjects: testClasses });
  const assertions = await checkAssertions(task, input.modelDir);
  const systest = testClasses.length > 0
    ? judgeSysTests(testClasses, input.systestOutputs ?? [])
    : null;

  const dimensions = [build.ok, bp.ok, assertions.length === 0, ...(systest ? [systest.ok] : [])];
  const verdict: Verdict = dimensions.includes(false) ? 'fail'
    : dimensions.includes(null) ? 'incomplete'
    : 'pass';

  return {
    task: task.id,
    harness: input.harness,
    ...(input.model ? { model: input.model } : {}),
    ...meta,
    verdict,
    build,
    bp,
    assertions,
    systest,
    effort: input.effort ?? {},
    ...(input.defectClass ? { defectClass: input.defectClass } : {}),
    ...(input.note ? { note: input.note } : {}),
  };
}

/** Why a run did not pass, one line per reason. */
export function reasons(record: RunRecord): string[] {
  const out: string[] = [];
  if (record.build.ok !== true) out.push(`build: ${record.build.note}`);
  if (record.bp.ok !== true) out.push(`bp: ${record.bp.note}`, ...record.bp.findings.map(f => `  ${f}`));
  out.push(...record.assertions.map(a => `assert: ${a}`));
  if (record.systest && record.systest.ok !== true) {
    out.push(...record.systest.failures.map(f => `systest: ${f}`));
  }
  return out;
}

export function readRuns(dir: string): RunRecord[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter(f => f.endsWith('.json'))
    .map(f => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as RunRecord);
}

/** The newest record of each task. */
export function latestByTask(runs: RunRecord[]): Map<string, RunRecord> {
  const latest = new Map<string, RunRecord>();
  for (const run of [...runs].sort((a, b) => a.timestamp.localeCompare(b.timestamp))) {
    latest.set(run.task, run);
  }
  return latest;
}

/** What ran the task. Results are only comparable within one configuration. */
export function configurationOf(run: RunRecord): string {
  return `${run.harness} · ${run.model ?? 'model unknown'}`;
}

function renderConfiguration(tasks: EvalTask[], latest: Map<string, RunRecord>): string {
  const rows = tasks.map(task => {
    const run = latest.get(task.id);
    if (!run) return `| ${task.id} | not run | | | | |`;
    const { minutes, toolCalls, failedToolCalls } = run.effort;
    return `| ${task.id} | ${run.verdict} | ${run.defectClass ?? ''} | ${minutes ?? ''} | `
      + `${toolCalls ?? ''} | ${failedToolCalls ?? ''} |`;
  });

  const ran = tasks.map(t => latest.get(t.id)).filter((r): r is RunRecord => r !== undefined);
  const count = (v: Verdict) => ran.filter(r => r.verdict === v).length;
  const total = (pick: (e: Effort) => number | undefined) =>
    ran.reduce((sum, r) => sum + (pick(r.effort) ?? 0), 0);
  const fromLog = ran.filter(r => r.effort.source === 'log').length;

  const details = ran
    .filter(r => r.verdict !== 'pass')
    .map(r => [
      `### ${r.task} — ${r.verdict}${r.defectClass ? ` (${r.defectClass})` : ''}`,
      ...(r.note ? [r.note] : []),
      '```',
      ...reasons(r),
      '```',
    ].join('\n'));

  return [
    `Passed ${count('pass')}/${tasks.length} · failed ${count('fail')} · incomplete ${count('incomplete')}`
      + ` · not run ${tasks.length - ran.length}`,
    `Effort: ${total(e => e.minutes)} min · ${total(e => e.toolCalls)} tool calls · `
      + `${total(e => e.failedToolCalls)} failed (${fromLog} of ${ran.length} run(s) counted from the session log)`,
    '',
    '| Task | Verdict | Class | Min | Calls | Failed |',
    '| --- | --- | --- | ---: | ---: | ---: |',
    ...rows,
    ...(details.length > 0 ? ['', ...details] : []),
  ].join('\n');
}

/** One section per harness and model, with a side-by-side table when there are several. */
export function renderReport(tasks: EvalTask[], runs: RunRecord[]): string {
  const known = new Set(tasks.map(t => t.id));
  const grouped = new Map<string, RunRecord[]>();
  for (const run of runs.filter(r => known.has(r.task))) {
    const key = configurationOf(run);
    grouped.set(key, [...(grouped.get(key) ?? []), run]);
  }
  if (grouped.size === 0) return `No runs recorded for the ${tasks.length} task(s).`;

  const configurations = [...grouped.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, own]) => ({ name, latest: latestByTask(own) }));
  const comparison = configurations.length < 2 ? [] : [
    `| Task | ${configurations.map(c => c.name).join(' | ')} |`,
    `| --- |${' --- |'.repeat(configurations.length)}`,
    ...tasks.map(t =>
      `| ${t.id} | ${configurations.map(c => c.latest.get(t.id)?.verdict ?? 'not run').join(' | ')} |`),
    '',
  ];

  return [
    ...comparison,
    ...configurations.map(c => `## ${c.name}\n\n${renderConfiguration(tasks, c.latest)}`),
  ].join('\n');
}
