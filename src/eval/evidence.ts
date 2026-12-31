/**
 * Turn the saved tool replies of a run into pass / fail / unknown.
 *
 * `null` means "no evidence", never "clean": a check that did not run, an
 * incremental build and a truncated report all look like success to a reader
 * that only searches for errors.
 */
import { parseBpFindings, replyLeavesBpUnchecked } from '../tools/sdlc/runBpCheck.js';
import { parseSysTestResult } from './systest.js';

export interface BuildEvidence {
  ok: boolean | null;
  note: string;
}

export interface BpEvidence {
  ok: boolean | null;
  note: string;
  /** Findings that count against the task. */
  findings: string[];
}

export interface SysTestEvidence {
  ok: boolean | null;
  failures: string[];
}

type Json = Record<string, unknown>;

/**
 * The structured form of a reply. Claude Code hands the agent `structuredContent` INSTEAD
 * of the text, so that is what a run saves. The JSON is one line; a label may stand above it.
 */
function structuredReply(reply: string): Json | undefined {
  for (const candidate of [reply, ...reply.split(/\r?\n/)]) {
    if (!candidate.trimStart().startsWith('{')) continue;
    try {
      return JSON.parse(candidate) as Json;
    } catch {
      // Not the JSON line.
    }
  }
  return undefined;
}

const BP_SECTION = /^--- Best practices \(bpCheck=true\)[^\n]*---[^\n]*$/m;

/** Split a `build_d365fo_project(bpCheck=true)` reply into compile and best-practice parts. */
export function splitBuildReply(reply: string): { build: string; bp?: string } {
  const json = structuredReply(reply);
  if (json) {
    // `summary` is the first line of the text: the verdict, with what is wrong about it.
    const step = (json.steps as Json | undefined)?.bpCheck;
    return { build: String(json.summary ?? ''), ...(step === undefined ? {} : { bp: JSON.stringify({ bpCheck: step }) }) };
  }
  const heading = BP_SECTION.exec(reply);
  if (!heading) return { build: reply };
  return { build: reply.slice(0, heading.index), bp: reply.slice(heading.index) };
}

export function judgeBuild(reply: string | undefined): BuildEvidence {
  if (reply === undefined) return { ok: null, note: 'no build log supplied' };
  const { build } = splitBuildReply(reply.replace(/^﻿/, ''));
  if (/❌ Build FAILED|❌ Compiled; form pattern errors|Compile Fatal Error/.test(build)) {
    return { ok: false, note: 'build failed' };
  }
  // Compiled, but what it reports is exactly the defect a form or entity task looks for.
  const broken = /Build succeeded; (form pattern errors|OData actions missing)/.exec(build);
  if (broken) return { ok: false, note: `build succeeded with ${broken[1]}` };
  const verdict = /(?:✅|⚠️) Build succeeded[^\n]*/.exec(build);
  if (!verdict) return { ok: null, note: 'the log carries no build verdict' };
  if (!/full build/i.test(verdict[0])) {
    return { ok: null, note: 'incremental build — rebuild with fullBuild: true' };
  }
  return { ok: true, note: verdict[0] };
}

interface Finding {
  moniker: string | null;
  /** Everything the reply says about it: used for the report and the object filter. */
  text: string;
  /** How many of xppbp's counted findings this stands for: a tally line carries several. */
  count: number;
}

/** Once a model has a BP baseline, the reply lists new findings only, as bullets. */
const DELTA_HEADER = /BP findings: (\d+) new, (\d+) known/;

function bulletFindings(text: string): Finding[] {
  const blocks: string[][] = [];
  let open = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*• /.test(line)) {
      blocks.push([line.replace(/^\s*• /, '')]);
      open = true;
    } else if (open && /^ {6}\S/.test(line)) {
      blocks[blocks.length - 1].push(line);
    } else {
      open = false;
    }
  }
  return blocks.map(lines => ({
    // A bullet opens with the rule name, except the one for a line that named none.
    moniker: lines[0].endsWith('(rule not named on this line)')
      ? null
      : /^[A-Za-z][A-Za-z0-9_]*/.exec(lines[0])?.[0] ?? null,
    text: lines.map(l => l.trim()).join(' '),
    count: 1,
  }));
}

function lineFindings(text: string): Finding[] {
  return parseBpFindings(text).map(f => ({
    moniker: f.moniker,
    text: [f.moniker ?? 'BPUnknown', f.path ?? f.target, f.message ?? ''].filter(Boolean).join(' '),
    count: !f.path && /^\d+$/.test(f.target) ? Number(f.target) : 1,
  }));
}

/**
 * The findings xppbp says it made: its `Warnings:` and `Errors:` totals, one pair
 * per run. The sections a build reply appends after the check have their own.
 */
function countedByXppbp(text: string): number {
  const check = text.split(/^--- (?!Best practices)/m)[0];
  return [...check.matchAll(/^(?:Warnings|Errors):[ \t]*(\d+)[ \t\r]*$/gm)]
    .reduce((sum, m) => sum + Number(m[1]), 0);
}

/** The `bpCheck` step of a build reply, or a run_bp_check reply, as JSON. */
function judgeStructuredBp(json: Json, allow: Set<string>, ignored: string[]): BpEvidence {
  const unknown = (note: string): BpEvidence => ({ ok: null, note, findings: [] });
  const isStep = json.bpCheck !== undefined;
  if (json.bpCheck === 'ok') return { ok: true, note: 'clean', findings: [] };
  const reply = (isStep ? json.bpCheck : json) as Json;

  const listed = Array.isArray(reply.findings) ? (reply.findings as Json[]) : [];
  const findings = listed
    .filter(f => !(typeof f.moniker === 'string' && allow.has(f.moniker.toLowerCase())))
    .map(f => [f.moniker ?? 'BPUnknown', f.path, f.message].filter(Boolean).join(' '))
    .filter(text => !ignored.some(o => text.toLowerCase().includes(o)));
  if (findings.length > 0) return { ok: false, note: `${findings.length} BP finding(s)`, findings };

  const summary = String(reply.summary ?? '');
  const notes = Array.isArray(reply.notes) ? reply.notes.join('\n') : '';
  const finished = isStep ? reply.status === 'ok' || reply.status === 'findings'
    : reply.ok === true && !Number(reply.notChecked) && !replyLeavesBpUnchecked(summary);
  if (!finished || /INCOMPLETE/.test(notes)) return unknown('the BP check did not run or did not finish');
  if (/NOT compiled|build is STALE/.test(summary)) return unknown('BP ran against an uncompiled or stale model');

  const count = (value: unknown): number => (typeof value === 'number' ? value : 0);
  const listedKnown = listed.filter(f => f.known === true).length;
  if (count(reply.knownFindings) > listedKnown) {
    return unknown('known findings are hidden — delete the BP baseline file the reply names and rerun');
  }
  const unread = listed.length < count(reply.total)
    || listed.length - listedKnown < count(reply.newFindings)
    || (listed.length === 0 && (reply.status === 'findings' || /completed with issues/.test(summary)));
  if (unread) return unknown('the reply reports issues that could not be read');
  if (!isStep && !/BP Check|BP clean/.test(summary)) return unknown('the reply carries no BP verdict');
  return { ok: true, note: 'clean', findings: [] };
}

export function judgeBp(
  reply: string | undefined,
  options: { allow?: string[]; ignoreObjects?: string[] } = {},
): BpEvidence {
  if (reply === undefined) return { ok: null, note: 'BP was not checked', findings: [] };
  const text = reply.replace(/^﻿/, '');
  const allow = new Set((options.allow ?? []).map(m => m.toLowerCase()));
  const ignored = (options.ignoreObjects ?? []).map(o => o.toLowerCase());

  const json = structuredReply(text);
  if (json) return judgeStructuredBp(json, allow, ignored);

  const delta = DELTA_HEADER.exec(text);
  const listed = delta ? bulletFindings(text) : lineFindings(text);
  const findings = listed
    .filter(f => !(f.moniker && allow.has(f.moniker.toLowerCase())))
    .filter(f => !ignored.some(o => f.text.toLowerCase().includes(o)))
    .map(f => f.text);

  const unknown = (note: string): BpEvidence => ({ ok: null, note, findings: [] });
  if (findings.length > 0) return { ok: false, note: `${findings.length} BP finding(s)`, findings };
  if (replyLeavesBpUnchecked(text) || /bpCheck requested but could not run/.test(text)) {
    return unknown('the BP check did not run or did not finish');
  }
  if (/NOT compiled|build is STALE/.test(text)) {
    return unknown('BP ran against an uncompiled or stale model');
  }
  if (/--- Best practices[^\n]*summary ---/.test(text)) {
    return unknown('only a summary — pass the saved full BP report with --bp-output');
  }
  if (delta && Number(delta[2]) > 0) {
    return unknown('known findings are hidden — delete the BP baseline file the reply names and rerun');
  }
  // A finding in a shape the parser misses leaves the others readable, so "some
  // were read, all allowed" is not enough: they have to add up to xppbp's totals.
  const read = listed.reduce((sum, f) => sum + f.count, 0);
  const unread = delta
    ? listed.length < Number(delta[1])
    : read < countedByXppbp(text) || (listed.length === 0 && /completed with issues|⚠️ issues/.test(text));
  if (unread) return unknown('the reply reports issues that could not be read');
  if (!delta && !/BP Check|BP clean/.test(text)) return unknown('the reply carries no BP verdict');
  return { ok: true, note: 'clean', findings };
}

/** Each required class needs a run_systest_class reply that names it and shows it ran. */
export function judgeSysTests(classNames: string[], replies: string[]): SysTestEvidence {
  const failures: string[] = [];
  let anyFailed = false;
  for (const className of classNames) {
    const named = new RegExp(`\\b${className}\\b`);
    const results = replies.filter(r => named.test(r)).map(parseSysTestResult);
    const failed = results.find(r => r.passed === false);
    if (failed) {
      anyFailed = true;
      const detail = failed.failures.map(f => f.message).join(' | ') || 'tests failed';
      failures.push(`${className}: ${detail}`);
    } else if (!results.some(r => r.ran && r.passed === true)) {
      failures.push(`${className}: no run that shows it passed`);
    }
  }
  return { ok: anyFailed ? false : failures.length > 0 ? null : true, failures };
}
