import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { evaluateRun, reasons, renderReport, type RunRecord } from '../../src/eval/run';
import type { EvalTask } from '../../src/eval/tasks';

const task: EvalTask = {
  id: 'data-model',
  title: 'Data model',
  instruction: 'Create it.',
  expect: [{ object: 'AxEnum/*ContosoEvalState', has: ['EnumValues/AxEnumValue[Name=Draft]'] }],
};
const BUILD = '✅ Build succeeded (xppc, full build, 60s)\n\n--- Best practices (bpCheck=true) ---\n✅ BP Check passed';
const meta = { timestamp: '2026-01-01T00:00:00.000Z', serverSha: 'abc1234' };
const harness = 'claude-code';

describe('evaluateRun', () => {
  let modelDir: string;

  beforeAll(() => {
    modelDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eval-run-'));
    fs.mkdirSync(path.join(modelDir, 'AxEnum'));
    fs.writeFileSync(
      path.join(modelDir, 'AxEnum', 'ContosoEvalState.xml'),
      '<AxEnum><Name>ContosoEvalState</Name><EnumValues><AxEnumValue><Name>Draft</Name></AxEnumValue></EnumValues></AxEnum>',
    );
  });

  afterAll(() => {
    fs.rmSync(modelDir, { recursive: true, force: true });
  });

  it('passes with a clean build, a clean BP section and every assertion', async () => {
    const record = await evaluateRun(task, { harness, modelDir, buildLog: BUILD }, meta);

    expect(record.verdict).toBe('pass');
    expect(reasons(record)).toEqual([]);
  });

  it('is incomplete, not passed, without a build log', async () => {
    const record = await evaluateRun(task, { harness, modelDir }, meta);

    expect(record.verdict).toBe('incomplete');
  });

  it('is incomplete while a declared SysTest has no run', async () => {
    const withTest = { ...task, systests: ['eval/systests/batch.xml'] };
    const record = await evaluateRun(withTest, { harness, modelDir, buildLog: BUILD }, meta);

    expect(record.verdict).toBe('incomplete');
    expect(reasons(record).join('\n')).toContain('ContosoEvalBatchTest');
  });

  it('fails on a missed assertion even when evidence is missing elsewhere', async () => {
    const wrong = { ...task, expect: [{ object: 'AxEnum/*ContosoEvalState', has: ['IsExtensible'] }] };
    const record = await evaluateRun(wrong, { harness, modelDir }, meta);

    expect(record.verdict).toBe('fail');
  });
});

describe('renderReport', () => {
  const run = (over: Partial<RunRecord>): RunRecord => ({
    task: 'data-model',
    harness,
    model: 'model-a',
    ...meta,
    verdict: 'pass',
    build: { ok: true, note: '' },
    bp: { ok: true, note: '', findings: [] },
    assertions: [],
    systest: null,
    effort: { minutes: 10, toolCalls: 20, failedToolCalls: 1 },
    ...over,
  });
  const other: EvalTask = { ...task, id: 'forms' };

  it('counts the latest run of each task and lists what was not run', () => {
    const report = renderReport([task, other], [
      run({ timestamp: '2026-01-02T00:00:00.000Z' }),
      run({ timestamp: '2026-01-01T00:00:00.000Z', verdict: 'fail', assertions: ['old failure'] }),
    ]);

    expect(report).toContain('Passed 1/2 · failed 0 · incomplete 0 · not run 1');
    expect(report).toContain('| forms | not run |');
    expect(report).not.toContain('old failure');
  });

  it('shows why a task did not pass, with its class and note', () => {
    const report = renderReport([task], [
      run({ verdict: 'fail', assertions: ['missing X'], defectClass: 'TOOL_DEFECT', note: 'dropped X' }),
    ]);

    expect(report).toContain('### data-model — fail (TOOL_DEFECT)');
    expect(report).toContain('dropped X');
    expect(report).toContain('assert: missing X');
  });

  it('never lets one harness or model hide the result of another', () => {
    const report = renderReport([task], [
      run({ timestamp: '2026-01-01T00:00:00.000Z', verdict: 'fail', assertions: ['missing X'] }),
      run({ timestamp: '2026-01-02T00:00:00.000Z', harness: 'github-copilot', model: undefined }),
    ]);

    expect(report).toContain('| Task | claude-code · model-a | github-copilot · model unknown |');
    expect(report).toContain('| data-model | fail | pass |');
    expect(report).toContain('## claude-code · model-a');
    expect(report).toContain('assert: missing X');
  });

  it('says how many runs were counted from a session log', () => {
    const report = renderReport([task], [run({ effort: { toolCalls: 4, source: 'log' } })]);

    expect(report).toContain('(1 of 1 run(s) counted from the session log)');
  });

  it('says so when nothing has run', () => {
    expect(renderReport([task], [])).toBe('No runs recorded for the 1 task(s).');
  });
});
