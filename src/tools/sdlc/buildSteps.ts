/**
 * `steps` in the structuredContent of build_d365fo_project: how each step that runs after the
 * compile ended, under the name of the parameter that asked for it. Some clients give the model
 * structuredContent INSTEAD of the text, so a step that is only in the text was never seen.
 *
 * An entry holds what changes the caller's next action and nothing else: a clean step is the
 * word "ok"; durations, logs and the text of the step stay in the text answer.
 */

import { listFacts } from '../../utils/replyList.js';

export type BuildStepName = 'xref' | 'bpCheck' | 'dbSync' | 'deploy' | 'restartAos';

export interface BuildStepDetail {
  /** unconfirmed: another call may or may not have run it. */
  status: 'ok' | 'findings' | 'failed' | 'notRun' | 'unconfirmed';
  reason?: string;
  /** File with the full output of the step. */
  log?: string;
  [field: string]: unknown;
}

export type BuildStep = 'ok' | BuildStepDetail;
export type BuildSteps = Partial<Record<BuildStepName, BuildStep>>;

/** BP findings listed in a build reply; the rest is in the log the entry names. */
const STEP_FINDINGS_CAP = 20;
const REASON_CHARS = 400;

/** The text of a failed step on one line, without the marks and headings around it. */
function stepReason(text: string): string {
  const line = text
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(l => l && !/^(---.*---|Model: .*|Project: .*)$/.test(l))
    .join(' ')
    .replace(/^(?:❌|⚠️|ℹ️)\s*/u, '');
  return line.length > REASON_CHARS ? `${line.slice(0, REASON_CHARS)}…` : line;
}

export function failedStep(text: string, log?: string): BuildStepDetail {
  return { status: 'failed', reason: stepReason(text) || 'The step gave no output.', ...(log ? { log } : {}) };
}

/**
 * The part of a failed sync's text that says why: its first line, or, when that is only
 * "DB Sync failed:", the last one, since the error comes after SyncEngine's whole output.
 */
export function syncFailureText(text: string): string {
  const lines = text.split(/\r?\n/).filter(l => l.trim());
  if (lines[0]?.includes(' — ')) return lines[0];
  return /DB Sync failed:\s*$/.test(lines[0] ?? '') && lines.length > 1
    ? `${lines[0]} ${lines[lines.length - 1]}`
    : text;
}

/** What in the text of a BP check changes how its findings are read. */
function bpNotes(text: string): string[] {
  const incomplete = /^.*? — (INCOMPLETE: .*?)(?= — NOT checked|$)/m.exec(text.split('\n')[0]);
  const unchecked = / — (NOT checked, xppbp does not check: [^\n]*?)(?= — |$)/.exec(text.split('\n')[0]);
  return [
    ...(incomplete ? [incomplete[1]] : []),
    ...(unchecked ? [unchecked[1]] : []),
    ...[...text.matchAll(/^(?:⚠️ Labels could not be compiled|Likely label false positives: ).*$/gmu)].map(m => m[0]),
  ];
}

type BpStructured = Record<string, unknown> | undefined;

const bpFindings = (structured: BpStructured): Array<Record<string, unknown>> =>
  Array.isArray(structured?.findings) ? structured.findings : [];

/** All findings of the check, listed or not. */
const bpTotal = (structured: BpStructured): number =>
  [structured?.total, structured?.newFindings].find((n): n is number => typeof n === 'number') ?? bpFindings(structured).length;

/** "completed with issues" without a parsed finding: the output has some the parser cannot read. */
const bpUnread = (text: string, structured: BpStructured): boolean =>
  bpFindings(structured).length === 0 && /^⚠️ BP Check completed with issues/u.test(text);

/** Does the entry of this BP check leave out findings, so that it has to name the full output? */
export function bpNeedsLog(text: string, structured: BpStructured): boolean {
  const listed = bpFindings(structured).length;
  return bpUnread(text, structured) || bpTotal(structured) > Math.min(listed, STEP_FINDINGS_CAP);
}

/**
 * The bpCheck entry, from the text and the structuredContent of run_bp_check, with the names that
 * tool uses. Known findings are a count only: a build checks the whole model, which can have
 * thousands. The count stays because a finding is reported as new only once; the next run counts
 * it as known.
 */
export function bpCheckStep(text: string, structured: BpStructured, log?: string): BuildStep {
  const { newFindings, knownFindings } = structured ?? {};
  const counts = newFindings !== undefined ? { newFindings, knownFindings } : {};
  const notes = bpNotes(text);
  const extra = notes.length > 0 ? { notes } : {};
  const findings = bpFindings(structured)
    .slice(0, STEP_FINDINGS_CAP)
    .map(({ moniker, path, message }) => ({ ...(moniker ? { moniker } : {}), path, ...(message ? { message } : {}) }));
  if (findings.length === 0 && !bpUnread(text, structured)) {
    return newFindings === undefined && notes.length === 0 ? 'ok' : { status: 'ok', ...counts, ...extra };
  }
  return {
    status: 'findings',
    ...counts,
    ...extra,
    ...(findings.length > 0
      ? { ...(bpTotal(structured) > findings.length
          ? listFacts({ total: bpTotal(structured), listed: findings.length, limit: STEP_FINDINGS_CAP }) : {}),
        findings }
      : { reason: 'The output reports issues that could not be read as findings.' }),
    ...(log && bpNeedsLog(text, structured) ? { log } : {}),
  };
}

/** What a sync covered, as dbSyncTool reports it. */
type Scope = 'full' | string[] | undefined;

/**
 * A finished sync. The tables are named only when the server chose them (`dbSync: true`), so
 * the caller can see that a table it changed is not among them.
 */
export function dbSyncStep(serverChoseScope: boolean, synced: Scope, notInIndex: string[] = []): BuildStep {
  const scope =
    !serverChoseScope || synced === undefined ? {} : synced === 'full' ? { scope: 'full' } : { tables: synced };
  const missing = notInIndex.length > 0 ? { notInIndex } : {};
  const fields = { ...scope, ...missing };
  return Object.keys(fields).length === 0 ? 'ok' : { status: 'ok', ...fields };
}

/** Add what a second sync of the same build did to the entry of the first. */
export function mergeSyncSteps(
  first: BuildStep | undefined,
  second: BuildStep | undefined,
  synced: Scope,
): BuildStep | undefined {
  if (first === undefined || second === undefined) return second ?? first;
  if (second !== 'ok' && second.status !== 'ok') return second;
  const names = [first, second].flatMap(s =>
    s !== 'ok' && Array.isArray(s.notInIndex) ? (s.notInIndex as string[]) : [],
  );
  return dbSyncStep(first !== 'ok' && (first.tables !== undefined || first.scope !== undefined), synced, names);
}

/** A deployment, and the sync it does in place of a local one when the caller asked for both. */
export function deploySteps(section: string, failed: boolean, syncAsked: boolean, log?: string): BuildSteps {
  if (failed) {
    return {
      // A deployment that fails before the upload writes no log; its text names the log it wrote.
      deploy: failedStep(section, log && section.includes(log) ? log : undefined),
      ...(syncAsked ? { dbSync: { status: 'failed', reason: 'It is part of the deployment, which failed.' } } : {}),
    };
  }
  const noSync = /^No database sync ran.*$/m.exec(section)?.[0];
  return {
    deploy: noSync ? { status: 'ok', notes: [noSync] } : 'ok',
    ...(syncAsked ? { dbSync: { status: 'ok', scope: 'full' } } : {}),
  };
}

export function xrefStep(
  xref: { result?: { status: string; detail?: string; outputFile?: string } } | undefined,
  asked: boolean,
): BuildStep | undefined {
  if (!xref) {
    return asked
      ? {
          status: 'notRun',
          reason: 'The build was started without xref: true. Build again with xref: true, force: true.',
        }
      : undefined;
  }
  if (!xref.result) return { status: 'notRun', reason: 'The build has no result of the xref pass.' };
  if (xref.result.status === 'updated') return 'ok';
  return failedStep(
    `find_references may still answer from older data. ${xref.result.detail ?? ''}`,
    xref.result.outputFile,
  );
}

export function restartStep(result: { status: string; message: string } | undefined): BuildStep {
  if (result?.status === 'ready') return 'ok';
  if (!result || result.status === 'blocked')
    return { status: 'notRun', reason: stepReason(result?.message ?? 'The restart was not attempted.') };
  return failedStep(result.message);
}

/**
 * The steps of a shared build result with those a waiting call ran itself. A failure in the
 * shared result stays, because its `ok: false` and headline stay too.
 */
export function mergeOwnSteps(shared: BuildSteps | undefined, own: BuildSteps): BuildSteps {
  const failures = Object.entries(shared ?? {}).filter(([, s]) => s !== 'ok' && s.status === 'failed');
  const ownFailures = Object.entries(own).filter(([, s]) => s !== 'ok' && s.status === 'failed');
  return { ...shared, ...own, ...Object.fromEntries([...failures, ...ownFailures]) };
}

/** `{ steps }` for a structuredContent, or nothing when no step was asked for. */
export function stepsField(steps: Partial<Record<BuildStepName, BuildStep | undefined>>): { steps?: BuildSteps } {
  const given = Object.fromEntries(Object.entries(steps).filter(([, s]) => s !== undefined)) as BuildSteps;
  return Object.keys(given).length > 0 ? { steps: given } : {};
}
