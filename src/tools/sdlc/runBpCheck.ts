import { execFile } from 'child_process';
import util from 'util';
import path from 'path';
import fs from 'fs/promises';
import { getConfigManager } from '../../utils/configManager.js';
import { defaultPackagesRoot, findPackagesRoot } from '../../utils/packagesRoot.js';
import { resolveIndexedFilePath } from '../../utils/indexedFilePath.js';
import { withOperationLock } from '../../utils/operationLocks.js';
import { lookupSymbolsNocase, lookupSymbolNocase, type DbLike } from '../../utils/symbolLookup.js';
import { compileModelLabels } from '../write/compileLabels.js';
import { buildFreshness, type BuildFreshnessStatus } from '../../utils/buildMarker.js';
import { validateMoniker, BP_MONIKER_CATALOG } from '../../knowledge/bpMonikers/index.js';
import { structuredSize } from '../../utils/structuredOutput.js';
import { factsText, fitCount, listFacts, REPLY_BUDGET, type ListFacts } from '../../utils/replyList.js';
import { bpFixFor } from '../../knowledge/bpMonikers/fixes.js';
import { pipelineParitySections } from './bpPipelineParity.js';
import { formDataSourcesAllLocal } from '../xml/formDataSourceDomain.js';
import {
  CHECKABLE_INDEX_TYPES, PRIMARY_INDEX_TYPES, SECONDARY_INDEX_TYPES, elementTypeForHit, elementTypeForIndexType,
  indexTypeForSpelling, squashTypeName,
} from './bpElementTypes.js';
import { normalizeTargets } from './requestedTargets.js';
import {
  describeEmptyRun, describeSkippedKinds, describeUncheckable, describeUncoveredKind, processedElements, readEnabledRules, readModelCoverage,
} from './bpCoverage.js';
import { splitChangedSince, changedFilesSince, objectsFromChangedFiles } from './bpChangedSince.js';
import { compareAndStoreBaseline, bpBaselineEntry, type KeyedDelta } from '../../utils/warningBaseline.js';

const execFileAsync = util.promisify(execFile);

// Label compilation is a precondition for the checker, not a separate concern —
// see compileLabels.ts for why an uncompiled label reads as a source defect.

// Keyword that xppbp.exe prints when it doesn't recognise the arguments
const HELP_TEXT_PATTERN = /^usage:|BPCheck Tool|^xppbp\.exe|unrecognized|missing required|X\+\+ Best Practice Options/im;

// Lines that carry an actual finding — never folded into the shared preamble.
const FINDING_LINE_PATTERN = /BPError|BPWarning|<Diagnostic|BestPractices (Warning|Error|Information):/i;

/** More changed objects than this: one whole-model run instead of one xppbp run per object. */
const CHANGED_WHOLE_MODEL_THRESHOLD = 25;

/**
 * Extension kinds xppbp cannot check at all (no element type exists for them), keyed
 * by the squashed token they would otherwise reach xppbp as, with the advice that
 * actually helps: the values/properties an enum or EDT extension contributes are
 * validated by the BUILD, and the base object is what xppbp can look at.
 */
const XPPBP_UNCHECKABLE_EXTENSIONS: Record<string, string> = {
  enumextension:
    'xppbp has no element type for enum extensions, so an enum extension cannot be BP-checked on its own — ' +
    'its values are validated by the build (xppc); run the check on the BASE enum (objectType "enum") if you need its rules.',
  edtextension:
    'xppbp has no element type for EDT extensions, so an EDT extension cannot be BP-checked on its own — ' +
    'its property modifications are validated by the build (xppc); run the check on the BASE EDT (objectType "edt") if you need its rules.',
};

/**
 * The verdict line for a run that found nothing, given what has compiled the model.
 *
 * "✅ BP Check passed" is the line a caller reads and acts on, and it said that
 * even when nothing had ever compiled the model — the caveat went on the line
 * below, where it contradicted a green tick that had already been believed.
 * Benchmark run 7b8de4ba spent 54 s on a check that answered "✅ BP Check passed
 * — 3 objects checked, 0 with findings" directly above "⚠️ Not compiled", and
 * then met two build failures. A verdict that depends on the next line being
 * read is not a verdict; when the state is known to be uncompiled, the tick does
 * not belong on it.
 *
 * The check itself still runs and still reports — xppbp findings are real
 * without a build, and refusing would throw away the half that works. What
 * changes is only the claim made about them.
 *
 * Unknown freshness (no dataDir, so no marker to read) stays green: nothing has
 * been learned that would justify a warning, and inventing one would train the
 * caller to ignore it.
 */
function passVerdict(status?: BuildFreshnessStatus): string {
  if (status === 'never') return '⚠️ BP clean, NOT compiled';
  if (status === 'stale') return '⚠️ BP clean, build is STALE';
  return '✅ BP Check passed';
}

/**
 * Translate a caller-supplied objectType into the token xppbp accepts.
 *
 * The map above existed but was only consulted when the caller OMITTED the
 * type; a supplied one was passed through `.toLowerCase()`. So the kebab-case
 * spelling every other tool in this server takes — `objectType:
 * "table-extension"`, exactly as verify_d365fo_project documents it — reached
 * xppbp verbatim and was rejected with "The element type 'table-extension' is
 * invalid". Same vocabulary, two tools, one of them wrong.
 *
 * Anything already in xppbp's own spelling ("TableExtension") still works: it
 * squashes to the same token.
 */
export function normalizeElementType(raw: string): string {
  const indexType = indexTypeForSpelling(raw);
  return (indexType && elementTypeForIndexType(indexType)) || squashTypeName(raw);
}

/**
 * xppbp's "I did not run" responses, as a sentence — or '' when it ran.
 *
 * A rejected element type makes xppbp print a complaint and no findings, and
 * "no findings" is indistinguishable from a clean object unless something looks
 * for the complaint. It did not, so a check that never executed was reported as
 * `✅ clean`, which is the one BP outcome worse than a failure: it is a pass the
 * caller will act on.
 */
export function describeNonRun(output: string, targetName?: string, uncoveredKind = ''): string {
  const invalidType = output.match(/The element type '([^']*)' is invalid/i);
  if (invalidType) {
    const uncheckable = XPPBP_UNCHECKABLE_EXTENSIONS[invalidType[1].toLowerCase().replace(/[-_\s]/g, '')];
    if (uncheckable) return uncheckable;
    // The old wording said "use the kebab-case objectType the other tools take"
    // — which is what the caller had just passed when the translation table had
    // no row for it, so the advice was circular and unactionable. Name the
    // translatable set instead, and say what to do when the type is not in it.
    return `xppbp rejected the element type "${invalidType[1]}", so no rules were evaluated for this object. ` +
      `Translatable objectTypes: ${CHECKABLE_INDEX_TYPES.join(', ')}. ` +
      'targetElementType also takes CompositeDataEntityView, AggregateDataEntity, AggregateDimension, AggregateMeasurement and InfoPart; xppbp has no name for any other kind, the build (xppc) validates it.';
  }
  if (/\b0 elements processed\b/i.test(output)) {
    return uncoveredKind || 'xppbp processed 0 elements, so this result is not evidence of a clean object. Either the model has no such object, ' +
      'or no enabled rule covers its kind; repeating the check does not help.';
  }
  // A missing object counts as "1 elements processed" with the error ItemNotFound.
  if (targetName) {
    const missing = [...output.matchAll(/^BestPractices Error: (\w+) '([^']*)' not found\./gm)]
      .find(m => m[2].toLowerCase() === targetName.toLowerCase());
    if (missing) {
      return `xppbp found no ${missing[1]} named "${missing[2]}" in this model, so nothing was checked. ` +
        'Check the name, the objectType and modelName.';
    }
  }
  // When xppbp cannot find an element's compiler metadata it still runs the metadata-only
  // rules and reports nothing for the rest — so a checked object can come back with no
  // findings from rules that never looked at its X++ at all. Only the requested object is
  // judged here: a module-wide run routinely carries this warning for unrelated elements
  // (e.g. extensions of a class the environment does not have installed).
  if (targetName && uncompiledElements(output).some(n => n.toLowerCase() === targetName.toLowerCase())) {
    return `xppbp found no compiled metadata for "${targetName}" (CompilerMetadataMissing), so every rule that reads compiled X++ was skipped — ` +
      `only the metadata-only rules ran. Build the model and check again. If it was just built successfully, then the -compilerMetadata root ` +
      `xppbp was given is not the root the build wrote its XppMetadata to.`;
  }
  return '';
}

/**
 * The banner of a scoped run lists every enabled rule by name ("Enabled rules:
 * BPErrorPreventDenyGrant;…", about 3,000 characters; a whole-model run prints `*`). Those
 * names are no findings, but read as such they made every clean object "⚠️ issues". The
 * count is all a reader needs.
 */
export function condenseRuleList(output: string): string {
  return output.replace(/^(Enabled rules: )([^\r\n]*;[^\r\n]*)/gm,
    (_, label: string, rules: string) => `${label}${rules.split(';').filter(r => r.trim()).length}`);
}

/** Does the output report anything — a finding line, or a non-zero tally? */
function hasIssues(output: string): boolean {
  // xppbp emits either "BPError..."/XML <Diagnostic severity="error"> or
  // "BestPractices Warning/Error/Information: ..." — both count as a violation.
  return /BPError|<Diagnostic|severity="error"|BestPractices (Warning|Error|Information):/i.test(output)
    || /severity\s*[:=]\s*error/i.test(output)
    || /^Warnings:\s*[1-9]/m.test(output)
    || /^Errors:\s*[1-9]/m.test(output);
}

/** How an xppbp process ended, when it did not end with exit code 0 (execFile's error fields). */
export interface XppbpFailure {
  code?: number | string | null;
  signal?: string | null;
  killed?: boolean;
  message?: string;
}

/** The closing tally of a run that got to the end. */
const TALLY_PATTERN = /^\s*Errors:\s*\d+\s*$/m;

/** e.g. "MetadataProvider Fatal Error: No module with the name … could be found". */
const FATAL_LINE_PATTERN = /^\s*(?:\w+ )?Fatal Error:/m;

/**
 * An xppbp run that broke off, as a sentence — or '' when it finished.
 *
 * "No findings" is a pass only when the checker reached the end. A crashed run
 * prints no findings either, and with the exit code unread it came back as
 * `✅ BP Check passed`.
 *
 * xppbp 7.0.7996.33 exited 0 on every completed run probed (with warnings, and
 * with an "element not found" error), 1 on a rejected argument and 6 on a fatal
 * error. A non-zero exit is still accepted when the run printed its tally AND
 * reported something: those findings are real, and they cannot read as a pass.
 */
export function describeFailedRun(output: string, failure?: XppbpFailure): string {
  const how = !failure ? ''
    : failure.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' ? 'xppbp printed more output than the server can hold, and was stopped'
    : failure.killed ? 'xppbp was stopped before it finished (the time limit is 5 minutes per run)'
    : typeof failure.code === 'number' ? `xppbp exited with code ${failure.code}`
    : failure.signal ? `xppbp was terminated by ${failure.signal}`
    : `xppbp could not be run (${failure.message ?? failure.code})`;
  if (FATAL_LINE_PATTERN.test(output)) {
    return `${how || 'xppbp finished'} after reporting a fatal error, so the check is incomplete.`;
  }
  if (failure && !(TALLY_PATTERN.test(output) && hasIssues(output))) {
    return `${how} without a completed result, so the absence of findings below proves nothing.`;
  }
  if (!output.trim()) {
    return 'xppbp printed nothing, so there is no evidence that any rule ran.';
  }
  return '';
}

/**
 * Does a run_bp_check reply say that something went unchecked? A refusal or a
 * broken-off run starts with "❌", a batch marks the object, a build result puts
 * the reply under its best-practices heading, and a diff with nothing in it never
 * starts xppbp. Such a reply with no finding in it is no evidence of a clean
 * object — the eval oracle must not score it as one.
 */
export function replyLeavesBpUnchecked(reply: string): boolean {
  const text = reply.replace(/^﻿/, '').trim();
  return text === ''
    || text.startsWith('❌')
    || text.startsWith('✅ Nothing to check')
    || text.startsWith('⚠️ Nothing was checked')
    || / — INCOMPLETE: xppbp processed \d+ of \d+ objects/.test(text)
    || /^❌ BP Check\b|── ❌ NOT CHECKED|^⚠️ bpCheck requested but could not run/m.test(text)
    || /^--- Best practices \(bpCheck=true\)[^\n]*\n❌/m.test(text);
}

/** Elements xppbp reported as not compiled (its CompilerMetadataMissing warning). */
export function uncompiledElements(output: string): string[] {
  const names = new Set<string>();
  for (const m of output.matchAll(/The element '([A-Za-z0-9_]+)'[^\n]*appears not to have been compiled/gi)) {
    names.add(m[1]);
  }
  return [...names];
}

// Tool registration (name, description, inputSchema) lives in
// src/server/toolSchemas/runBpCheck.ts — the single source of truth for tool
// instructions. It is NOT in mcpServer.ts; that file only spreads the
// aggregated toolSchemas array into the ListTools response.

/**
 * Attempt to run xppbp.exe with a given set of args.
 * Returns { stdout, stderr } or throws on non-zero exit / timeout.
 */
async function tryXppbp(xppbpPath: string, args: string[]): Promise<{ stdout: string; stderr: string }> {
  return execFileAsync(xppbpPath, args, {
    maxBuffer: 10 * 1024 * 1024,
    timeout: 300_000 // 5 minutes
  });
}

/**
 * Element names xppbp mentions in its output. Recognises the two shapes it
 * emits: an AOT file path (`…\AxTable\ConDemoTicket.xml`) and a quoted element
 * reference (`element 'ConDemoTicket'` / `Table 'ConDemoTicket'`).
 */
export function extractReportedElements(output: string): string[] {
  const names = new Set<string>();
  for (const m of output.matchAll(/[\\/]Ax[A-Za-z]+[\\/]([A-Za-z0-9_]+)\.xml/g)) names.add(m[1]);
  for (const m of output.matchAll(/\b(?:element|table|class|form|query|view|enum|edt)\s+'([A-Za-z0-9_]+)'/gi)) {
    names.add(m[1]);
  }
  return [...names];
}

export interface ParsedBpFinding {
  /**
   * The rule name, or null when the line only carried a severity prefix
   * ('BPError: …') and never named the rule — see BARE_PREFIXES below.
   */
  moniker: string | null;
  /** Whatever xppbp printed after the moniker — usually a file path, sometimes free text. */
  target: string;
  /** From the extracted catalog (src/knowledge/bpMonikers/), when the moniker is known there. */
  description: string | null;
  /** False for a moniker xppbp printed that the catalog does not recognise at all — worth a second look, not necessarily wrong. */
  knownMoniker: boolean;
  /** 'Warning' | 'Error', from a detail line. Absent on the terse tally shape. */
  severity?: string;
  /** AOT element type the finding is on, e.g. 'AxClass'. Detail lines only. */
  elementType?: string;
  /**
   * The `dynamics://…` URI the finding is against — THE value a suppression is
   * keyed on. Detail lines only.
   */
  path?: string;
  /** The line itself names no rule; `moniker` comes from the counts, or `possibleRules` does. */
  ruleInferred?: boolean;
  possibleRules?: string[];
  /** Source positions xppbp printed, e.g. '[(6,5),(8,6)]'. Detail lines only. */
  position?: string;
  /** The rule's own sentence about this occurrence. Detail lines only. */
  message?: string;
  /**
   * True for a finding known only from xppbp's per-rule tally (`Rule: 3`): the count is all there
   * is, `target` is that number, and no element path could be found for it in the output.
   */
  tallyOnly?: boolean;
}

// A rule name does not have to start with 'BP': DataEntityDuplicateLabelCheck,
// the TwC… and the ViewDimensionEnabledType… rules do not. Requiring the prefix
// dropped such a finding from the Findings section, the baseline and the eval
// judge while xppbp's own totals still counted it (task entity-security,
// 2026-12-01). Each shape below says what it accepts instead.
//
// xppbp's plain-text mode prints one finding per line as `<Moniker>: <target>`.
//
// Two shapes appear in the real samples captured in tests/tools/runBpCheck.test.ts,
// and they are NOT the same:
//   BPErrorTableMissingFormRef: K:\Pkg\…\ConDemoTicket.xml   ← names the rule
//   BPError: LocalVariableNotUsed                            ← names only the severity
// The second is a bare severity prefix; treating its 'BPError' as a moniker
// produced a "not in the catalog — verify the spelling" flag on output the
// compiler itself had just emitted, which is the most expensive kind of false
// alarm: it invites a round trip to re-verify something already authoritative.
//
const FINDING_LINE = /^\s*([A-Za-z][A-Za-z0-9_]*)\s*:\s*(.+?)\s*$/;

// `Word: rest` also describes `Model: …`, `Errors: 0` and `path: …`, so on this
// shape a name counts only with the BP prefix or as an exact catalog entry.
const CATALOG_NAMES: ReadonlySet<string> = new Set(BP_MONIKER_CATALOG.map(e => e.moniker));
const isRuleName = (name: string): boolean => /^BP[A-Za-z0-9]+$/.test(name) || CATALOG_NAMES.has(name);

/**
 * The DETAIL shape, which carries everything the terse line above drops.
 *
 * This used to be deliberately unmatched: `hasIssues` named the shape, but no
 * captured sample existed in the repo, and a guessed regex that misreads
 * non-finding lines is worse than a gap. A live run finally produced one
 * (eval case L2-bp-suppression-lifecycle, 2026-08-23), verbatim:
 *
 *   BestPractices Warning: AxClass dynamics://Class/ConDemoSuppressProbe/Method/run: [(6,5),(8,6)]: BPXmlDocNoDocumentationComments: No XML documentation headers are provided for 'ConDemoSuppressProbe.run'.
 *
 * FINDING_LINE cannot match it — it expects `<moniker>:` at the start of the line,
 * and this one starts `BestPractices`. So the structured Findings section reported
 * the moniker and a COUNT (off the tally line `BPXmlDocNoDocumentationComments: 1`)
 * and dropped the path, severity, element type and message. The path is the one
 * value `add-diagnostic-suppression` is keyed on, so suppressing a finding meant
 * reading it out of the raw log by eye — the exact hand-reconstruction the
 * op-spec's diagnosticElementType/diagnosticElementName exist to route around.
 *
 * The locus is split off separately rather than in one regex: the path is a
 * `dynamics://` URI, so it carries colons of its own and cannot be delimited by
 * one. `(.*?)` stops at the first `: <moniker>: ` boundary; neither the URI's
 * colon (followed by `//`) nor the position's makes one, so the URI survives
 * intact.
 *
 * The line's shape already says it is a finding, so the moniker may be any
 * compound CamelCase name (a lower-case letter followed by a capital), known to
 * the catalog or not. Some detail lines name no rule at all (`…: The parameter
 * '_e' is not used.`); those do not match, and their rule is read off the tally.
 */
const BP_DETAIL_LINE =
  /^\s*BestPractices\s+(Warning|Error|Information)\s*:\s*(.*?):\s*(BP[A-Za-z0-9]+|[A-Z][A-Za-z0-9_]*[a-z][A-Z][A-Za-z0-9_]*)\s*:\s*(.*?)\s*$/;

/** Split `AxClass dynamics://…/run: [(6,5),(8,6)]` into its three parts. */
function splitLocus(locus: string): { elementType?: string; path?: string; position?: string } {
  const posAt = locus.lastIndexOf(': [');
  const head = (posAt >= 0 ? locus.slice(0, posAt) : locus).trim();
  const position = posAt >= 0 ? locus.slice(posAt + 1).trim() : undefined;
  const sp = head.indexOf(' ');
  if (sp < 0) return { path: head || undefined, position };
  return { elementType: head.slice(0, sp), path: head.slice(sp + 1).trim(), position };
}

// Severity/family prefixes that are not themselves monikers. Verified against
// the extracted catalog: none of these appears as a moniker in its own right.
const BARE_PREFIXES = new Set(['bperror', 'bpwarning', 'bpinfo', 'bpcheck']);

/**
 * Pull `{moniker, target}` out of every plain-text finding line in a BP check's
 * raw output, and cross-reference each moniker against the extracted catalog
 * (src/knowledge/bpMonikers/) so its real description travels with the finding
 * instead of being left as a name to look up by hand — the direct fix for a
 * moniker only ever being identifiable by eye from the raw log.
 *
 * Pure and independent of any live BP-check run — takes the same `output` text
 * this tool already produces, so it is unit-testable with no xppbp.exe needed.
 */
export function parseBpFindings(output: string): ParsedBpFinding[] {
  const findings: ParsedBpFinding[] = [];
  /** Monikers a DETAIL line already reported, so the tally line can be dropped. */
  const detailed = new Set<string>();
  // Once per rule: for a rule the catalog lacks, validateMoniker compares it with every entry,
  // and a thousand findings of one such rule took 8 s.
  const validations = new Map<string, ReturnType<typeof validateMoniker>>();
  const validated = (moniker: string) => {
    const known = validations.get(moniker) ?? validateMoniker(moniker);
    validations.set(moniker, known);
    return known;
  };

  for (const rawLine of output.split('\n')) {
    // Detail shape first: it is strictly richer, and its line never matches
    // FINDING_LINE anyway (that one allows no space before the first colon).
    const detail = rawLine.match(BP_DETAIL_LINE);
    if (detail) {
      const [, severity, locus, moniker, message] = detail;
      const { elementType, path, position } = splitLocus(locus);
      const validation = validated(moniker);
      detailed.add(moniker.toLowerCase());
      findings.push({
        moniker,
        // `target` stays the one-line locus so existing readers keep working.
        target: path ?? locus,
        description: validation.entry?.description ?? null,
        knownMoniker: validation.found,
        severity, elementType, path, position, message,
      });
      continue;
    }

    const match = rawLine.match(FINDING_LINE);
    if (!match || !isRuleName(match[1])) continue;
    const [, name, target] = match;
    // xppbp prints a per-moniker tally (`BPXmlDocNoDocumentationComments: 1`)
    // alongside the detail lines. Once the detail is in hand the tally adds a
    // count and loses everything else, so keeping both would report the same
    // finding twice — once fully, once as a bare number.
    if (detailed.has(name.toLowerCase()) && /^\d+$/.test(target.trim())) continue;
    if (BARE_PREFIXES.has(name.toLowerCase())) {
      // Severity prefix only — the rule is not named on this line, so there is
      // nothing to cross-reference and nothing to flag as unrecognised.
      findings.push({ moniker: null, target, description: null, knownMoniker: false });
      continue;
    }
    const validation = validated(name);
    findings.push({
      moniker: name,
      target,
      description: validation.entry?.description ?? null,
      knownMoniker: validation.found,
    });
  }
  // A tally printed BEFORE its detail lines was kept by the inline check above: drop it now that every
  // detail line is known, so it is not reported as a path-less count next to the findings it counts.
  const kept = findings.filter(f => !(f.moniker !== null && !f.path && /^\d+$/.test(f.target.trim()) && detailed.has(f.moniker.toLowerCase())));
  return recoverTallyPaths(kept, output);
}

/** A detail line that names no rule: `BestPractices Warning: AxEnum dynamics://Enum/X: Unknown label '@A:B'.` */
const UNNAMED_DETAIL_LINE = /^\s*BestPractices\s+(Warning|Error|Information)\s*:\s*(\w+)\s+(dynamics:\/\/\S+?):(?:\s+(\[[^\]]*\]):)?\s+(.*?)\s*$/;

/** Is `message` the text the catalog has for `moniker`, its `{0}` places filled with anything? */
function saysRule(message: string, moniker: string): boolean {
  const template = BP_MONIKER_CATALOG.find(e => e.moniker === moniker)?.message;
  if (!template || template.replace(/\{\d+\}/g, '').trim().length < 15) return false;
  const parts = template.split(/\{\d+\}/).map(p => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`^${parts.join('.*')}$`).test(message.trim());
}

/**
 * Put the lines that name no rule to the rules that were only counted, when there are as many lines
 * as the counts add up to: the lines then replace the counts. With one such rule they are its
 * findings; with more, each names the rules it can be. Otherwise the counts stand: adding the lines
 * would report one finding twice.
 */
function withUnnamedLines(findings: ParsedBpFinding[], lines: string[]): ParsedBpFinding[] {
  const counted = findings.filter(f => f.tallyOnly);
  if (counted.length === 0) return findings;
  // A line that holds a rule's name was read already (recoverTallyPaths).
  const rules = new Set(findings.map(f => f.moniker));
  const unnamed = lines.flatMap(line => {
    const m = BP_DETAIL_LINE.test(line) ? null : UNNAMED_DETAIL_LINE.exec(line);
    return m && !(line.match(/\w+/g) ?? []).some(word => rules.has(word)) ? [{ severity: m[1], elementType: m[2], target: m[3], path: m[3], position: m[4], message: m[5] }] : [];
  });
  if (unnamed.length === 0 || counted.reduce((sum, f) => sum + Number(f.target), 0) !== unnamed.length) return findings;
  if (counted.length === 1) {
    const { tallyOnly: _, ...rule } = counted[0];
    return findings.flatMap(f => (f === counted[0] ? unnamed.map(u => ({ ...rule, ...u, ruleInferred: true })) : [f]));
  }
  // A line with the catalog's text of one rule is that rule's. A rule whose lines are all found
  // this way can no longer be behind the others; one rule left over takes them.
  const byText = unnamed.map(u => {
    const rules = counted.filter(f => saysRule(u.message ?? '', f.moniker!));
    return rules.length === 1 ? rules[0] : undefined;
  });
  const left = counted.filter(f => byText.filter(r => r === f).length < Number(f.target));
  const possibleRules = left.map(f => f.moniker!);
  return [
    ...findings.filter(f => !f.tallyOnly),
    ...unnamed.map((u, i) => {
      const rule = byText[i] ?? (left.length === 1 ? left[0] : undefined);
      if (!rule) return { ...u, moniker: null, description: null, knownMoniker: false, ruleInferred: true, possibleRules };
      const { tallyOnly: _, ...named } = rule;
      return { ...named, ...u, ruleInferred: true };
    }),
  ];
}

/** A `dynamics://` element URI on a line, up to the `: ` or whitespace that ends it. */
const DYNAMICS_URI = /(dynamics:\/\/\S+?)(?::\s|\s|$)/;

/**
 * Give a tally-only finding (`BPIndentationError: 1`) the element paths it stands for, when the
 * output carries them in a shape the detail pattern does not parse.
 *
 * A bare count tells the reader nothing about WHERE the finding is, which is the one thing a fix
 * or a suppression needs. So every line of the raw output that names the rule and a `dynamics://`
 * URI becomes a finding of its own (path, message), replacing the count. A rule for which no such
 * line exists stays a count, marked `tallyOnly`, so the rendering says plainly that xppbp printed
 * no path instead of leaving "(1)" to be read as a location.
 */
function recoverTallyPaths(findings: ParsedBpFinding[], output: string): ParsedBpFinding[] {
  const lines = output.split('\n');
  const result: ParsedBpFinding[] = [];
  for (const f of findings) {
    const isTally = f.moniker !== null && !f.path && /^\d+$/.test(f.target.trim());
    if (!isTally) { result.push(f); continue; }
    const recovered: ParsedBpFinding[] = [];
    const parsedPaths = new Set(findings.filter(o => o !== f && o.moniker === f.moniker).map(o => o.path));
    const seen = new Set<string>();
    // The moniker as a whole word: BPDeprecatedClass must not claim the lines of BPDeprecatedClassMethod.
    const named = new RegExp(`(?<![A-Za-z0-9_])${f.moniker!.replace(/[^A-Za-z0-9_]/g, '\\$&')}(?![A-Za-z0-9_])`);
    for (const line of lines) {
      // A bullet of our own reply, `• <uri> (one of A, B): …`, names the rules the line CAN be.
      if (/\(one of [^)]*\)/.test(line)) continue;
      const at = named.exec(line);
      if (!at) continue;
      const uri = DYNAMICS_URI.exec(line)?.[1];
      if (!uri || parsedPaths.has(uri)) continue;
      const after = line.slice(at.index + f.moniker!.length).replace(/^\s*:\s*/, '').trim();
      // Several findings of one rule on one element differ in their message; only a repeated line is dropped.
      const key = `${uri}\u0000${after}`;
      if (seen.has(key)) continue;
      seen.add(key);
      recovered.push({ ...f, target: uri, path: uri, message: after && after !== uri ? after : undefined });
    }
    result.push(...(recovered.length > 0 ? recovered : [{ ...f, tallyOnly: true }]));
  }
  return withUnnamedLines(result, lines);
}

/**
 * Findings section appended to a BP check's text output — the moniker and its
 * real description (when the catalog has one) laid out so the model never has
 * to re-derive the moniker by eyeballing the raw log below it.
 */
export function renderFindingsSection(output: string): string {
  const findings = parseBpFindings(output);
  if (findings.length === 0) return '';
  return findingsSection(findings);
}

const FINDINGS_HEADING = `Findings (moniker-checked against ${BP_MONIKER_CATALOG.length} known monikers):`;

const findingsSection = (findings: ParsedBpFinding[]): string => `\n\n${FINDINGS_HEADING}\n${renderFindingLines(findings)}`;

/** Identity of a finding for the baseline: rule, element path and message — never the position.
 * Not the rule where it is inferred: which one it is depends on what else the run counted. */
export function bpFindingKey(f: ParsedBpFinding): string {
  return [f.ruleInferred ? '' : f.moniker ?? '', f.path ?? f.target, f.message ?? ''].join('|');
}

/**
 * What `run_bp_check` says once a baseline exists: the counts, then the new findings. With
 * `known` (showKnown=true) the already-reported ones follow, each with its path and message.
 */
export function describeBpDelta(
  delta: KeyedDelta<ParsedBpFinding>,
  known?: ParsedBpFinding[],
  /** The new findings to list when not all of them fit. */
  fresh: ParsedBpFinding[] = delta.fresh,
): string {
  const head = `BP findings: ${delta.fresh.length} new, ${delta.knownCount} known ` +
    (known
      ? `(listed below; they are kept in ${delta.file})`
      : `(known ones are not listed; pass showKnown=true to list them, or read ${delta.file})`);
  const parts = [head];
  if (fresh.length > 0) parts.push(renderFindingLines(fresh));
  if (known && known.length > 0) parts.push(`Known findings (already reported):\n${renderFindingLines(known)}`);
  return parts.join('\n');
}

/** The findings of this run the baseline already knew — what showKnown=true lists. */
export function knownBpFindings(all: ParsedBpFinding[], freshKeys: Set<string>): ParsedBpFinding[] {
  const seen = new Set<string>();
  return all.filter(f => {
    const key = bpFindingKey(f);
    if (freshKeys.has(key) || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** A finding of the reply; `known` only with showKnown=true, for one an earlier run reported. */
interface ReplyFinding { finding: ParsedBpFinding; known?: boolean }

/** xppbp's own totals (`Errors: 3`), which can be higher than what the parser recognises. */
const totalLines = (output: string): string[] =>
  output.split('\n').map(l => l.trim()).filter(l => /^(Errors|Warnings)\s*:\s*\d+$/i.test(l));

/**
 * Stands in for xppbp's raw output when both do not fit: the findings below it are parsed from
 * that output, so it goes before any of them does.
 */
function rawOutputLeftOut(output: string): string {
  return [`(xppbp's raw output, ${output.length} characters, is left out: the findings below are read from it)`,
    ...totalLines(output)].join('\n');
}

/**
 * run_bp_check's structuredContent: the counts, the facts of the list, and the findings the text
 * lists: the new ones when a baseline exists, then the `known` ones, each marked `known: true`.
 */
function structuredBp(
  model: string,
  checked: number,
  notChecked: number,
  uncheckable: Array<{ names: string[] }>,
  delta: KeyedDelta<ParsedBpFinding> | undefined,
  facts: ListFacts,
  listed: ReplyFinding[],
): Record<string, unknown> {
  const entry = (f: ParsedBpFinding) => ({
    ...(f.moniker ? { moniker: f.moniker } : {}),
    path: f.path ?? f.target,
    ...(f.severity ? { severity: f.severity } : {}),
    ...(f.elementType ? { elementType: f.elementType } : {}),
    ...(f.message ? { message: f.message } : {}),
  });
  return {
    model,
    checked,
    notChecked,
    ...(uncheckable.length > 0 ? { notCheckable: uncheckable.reduce((n, kind) => n + kind.names.length, 0) } : {}),
    ...(delta ? { newFindings: delta.fresh.length, knownFindings: delta.knownCount } : {}),
    ...facts,
    findings: listed.map(({ finding, known }) => ({ ...entry(finding), ...(known ? { known: true } : {}) })),
  };
}

/**
 * The findings, one bullet each. A moniker in BP_MONIKER_FIXES gets a `fix:` line on its first
 * finding only: fifty findings of one rule need the fix once, not fifty times.
 */
function renderFindingLines(findings: ParsedBpFinding[]): string {
  const fixed = new Set<string>();
  const fixLine = (f: ParsedBpFinding): string => {
    const fix = bpFixFor(f.moniker, f.path);
    if (!fix || fixed.has(f.moniker!.toLowerCase())) return '';
    fixed.add(f.moniker!.toLowerCase());
    return `\n      fix: ${fix}`;
  };
  const lines = findings.map(f => {
    if (f.moniker === null) return `  • ${f.target} (${f.possibleRules ? `one of ${f.possibleRules.join(', ')}` : 'rule not named on this line'})${f.message ? `: ${f.message}` : ''}`;
    const flag = f.knownMoniker ? '' : ' ⚠️ not in the extracted moniker catalog — verify the spelling';
    const desc = f.description ? ` — ${f.description}` : '';
    // A bare count is not a location: say so, rather than let "(1)" read like one.
    if (f.tallyOnly) {
      return `  • ${f.moniker}${desc}: ${f.target} occurrence(s), no element path next to the rule in the output${flag}${fixLine(f)}`;
    }
    const head = `  • ${f.moniker}${desc} (${f.target})${flag}`;
    if (!f.path) return head + fixLine(f);
    // The path is printed on its own line and labelled, because it is the value
    // add-diagnostic-suppression takes VERBATIM as diagnosticPath. Leaving it
    // inline among the prose is what sent agents back to the raw log to copy it
    // out by eye.
    const where = [f.severity, f.elementType, f.position].filter(Boolean).join(' ');
    return `${head}\n      path: ${f.path}${where ? `\n      ${where}` : ''}` +
      (f.message ? `\n      ${f.message}` : '') + fixLine(f);
  });
  return lines.join('\n');
}

/**
 * Scope-verification note for a filtered run (#25). xppbp silently ignores an
 * unknown filter flag, so a scoped call can quietly return whole-model results;
 * saying so is better than leaving the agent to attribute findings by hand.
 */
export function describeScope(targetFilter: string, output: string): string {
  const reported = extractReportedElements(output);
  const foreign = reported.filter(n => n.toLowerCase() !== targetFilter.toLowerCase());
  if (foreign.length === 0) {
    return reported.length > 0 ? `\nScope: honoured — findings are for ${targetFilter} only.` : '';
  }
  return (
    `\n⚠️ Scope NOT honoured: xppbp also reported on ${foreign.slice(0, 5).join(', ')}` +
    `${foreign.length > 5 ? ` (+${foreign.length - 5} more)` : ''}. ` +
    `Findings below are NOT all attributable to "${targetFilter}" — check each element name before acting.`
  );
}

/**
 * Element type for a name the caller did not type, looked up in the symbol
 * index. `run_bp_check` used to fall back to `class`, which silently checked
 * the wrong element kind and cost a round trip (#828) — an ambiguous or
 * unknown name now errors instead.
 */
export function resolveElementType(
  name: string,
  db: DbLike | undefined,
): { elementType?: string; error?: string } {
  if (!db) {
    return {
      error:
        `Cannot determine the element type of "${name}" — the symbol index is not available here.\n` +
        `Pass the type explicitly, e.g. { objects: [{ objectType: "table", objectName: "${name}" }] }.`,
    };
  }

  let hits: Array<{ type: string; file_path?: string | null }> = [];
  try {
    hits = lookupSymbolsNocase(db, name, { types: PRIMARY_INDEX_TYPES, limit: 5 });
    if (hits.length === 0) hits = lookupSymbolsNocase(db, name, { types: SECONDARY_INDEX_TYPES, limit: 5 });
  } catch {
    /* index unusable — treated the same as "not found" below */
  }

  const elementTypes = [...new Set(hits.flatMap(h => elementTypeForHit(h) ?? []))];
  if (elementTypes.length === 1) return { elementType: elementTypes[0] };

  if (elementTypes.length > 1) {
    return {
      error:
        `"${name}" is ambiguous — the index has it as ${elementTypes.join(' and ')}.\n` +
        `Say which one, e.g. { objects: [{ objectType: "${elementTypes[0]}", objectName: "${name}" }] }.`,
    };
  }
  return {
    error:
      `Cannot determine the element type of "${name}" — no object of a checkable type is indexed under that name.\n` +
      `Pass the type explicitly, e.g. { objects: [{ objectType: "table", objectName: "${name}" }] }, ` +
      `or run update_symbol_index if the object is new.`,
  };
}

/**
 * Split the preamble xppbp repeats on every invocation (banner, memory counter,
 * enabled-rules list) off the front of a batch's outputs, so it can be printed
 * once instead of once per object (#828). Lines are compared with digits
 * masked, because the memory counter differs by a megabyte between runs.
 * A single output has nothing to share and is returned untouched.
 */
export function splitSharedPreamble(outputs: string[]): { preamble: string[]; bodies: string[][] } {
  const lineSets = outputs.map(o => o.split(/\r?\n/));
  if (lineSets.length < 2) return { preamble: [], bodies: lineSets };

  const shape = (line: string) => line.replace(/\d+/g, '#').trimEnd();
  const preamble: string[] = [];
  let i = 0;
  scan: while (true) {
    const first = lineSets[0][i];
    if (first === undefined || FINDING_LINE_PATTERN.test(first)) break;
    const key = shape(first);
    for (const lines of lineSets) {
      if (lines[i] === undefined || shape(lines[i]) !== key) break scan;
    }
    preamble.push(first);
    i++;
  }
  return { preamble, bodies: lineSets.map(lines => lines.slice(i)) };
}

export const runBpCheckTool = async (
  params: any,
  context: any,
  /** `complete`: list every finding, for a caller that keeps the output in a file (the post-build check). */
  { complete = false }: { complete?: boolean } = {},
) => {
  try {
    // `objects: ["git:<ref>"]` = only what changed since the ref (bpChangedSince.ts).
    const { ref: changedRef, rest } = splitChangedSince(params);
    const requested = normalizeTargets(rest);
    if (!changedRef && params?.objects !== undefined && requested.length === 0) {
      return {
        content: [{ type: 'text', text: '❌ `objects` was supplied but contained no usable entry.\n\nEach entry needs an `objectName`, e.g. { objects: [{ objectType: "table", objectName: "MyTable" }] }.' }],
        isError: true
      };
    }

    const configManager = getConfigManager();
    await configManager.ensureLoaded();

    const modelName = params.modelName || configManager.getModelName();
    if (!modelName) {
      return {
        content: [{ type: 'text', text: '❌ Cannot determine model name.\n\nProvide modelName parameter or set it in .mcp.json.' }],
        isError: true
      };
    }

    // Optional in UDE environments, where xppbp no longer requires -vsproj
    const resolvedProjectPath = params.projectPath || await configManager.getProjectPath();

    // Path resolution mirrors build_d365fo_project: (1) XPP config file if present — authoritative,
    // .mcp.json custom/microsoft packages paths are ignored in that case; (2) configManager
    // (.mcp.json overrides, then XPP auto-detection, then D365FO_PACKAGE_PATH); (3) drive
    // scan for AosService (CHE). An explicit packagePath param replaces the packages root.
    // In UDE, customPackagesPath (ModelStoreFolder) is metadata root, microsoftPackagesPath
    // (FrameworkDirectory) is binaries root; in CHE both roles share packagesRoot.
    //
    // D365FO_PACKAGE_PATH has to be consulted BEFORE the drive scan. On a single-root VM
    // whose metadata lives outside PackagesLocalDirectory (a repo folder with the standard
    // packages symlinked in), the scan finds PackagesLocalDirectory, which does not contain
    // the custom modules — and xppbp failed with "No module with the name ... could be
    // found under the source path", whatever D365FO_PACKAGE_PATH or packagePath said.
    let customPackagesPath: string | null = null;
    let microsoftPackagesPath: string | null = null;
    const xppConfig = await configManager.getActiveXppConfig();
    if (xppConfig) {
      customPackagesPath = xppConfig.customPackagesPath;
      microsoftPackagesPath = xppConfig.microsoftPackagesPath;
    }

    if (!customPackagesPath)    customPackagesPath    = await configManager.getCustomPackagesPath();
    if (!microsoftPackagesPath) microsoftPackagesPath = await configManager.getMicrosoftPackagesPath() ?? configManager.getPackagePath();
    if (params.packagePath)     microsoftPackagesPath = params.packagePath;

    if (!microsoftPackagesPath) {
      microsoftPackagesPath = findPackagesRoot();
    }

    if (!customPackagesPath && microsoftPackagesPath) customPackagesPath = microsoftPackagesPath;

    // packagesRoot priority: explicit param → XPP config / .mcp.json microsoft path → D365FO_PACKAGE_PATH
    // → drive scan → custom path → detected default
    const packagesRoot = microsoftPackagesPath || customPackagesPath || defaultPackagesRoot();

    // xppbp.exe always lives in the Microsoft/framework packages Bin, not the custom model folder.
    const xppbpPath = path.join(packagesRoot, 'Bin', 'xppbp.exe');
    try {
      await fs.access(xppbpPath);
    } catch {
      return {
        content: [{ type: 'text', text: `❌ xppbp.exe not found at: ${xppbpPath}\n\nMake sure XPP_CONFIG_NAME is set correctly in your instance .env so the FrameworkDirectory is resolved automatically.` }],
        isError: true
      };
    }

    // Every requested object needs a concrete element type before anything runs —
    // a partially resolvable batch is reported as one error, not half-checked.
    let db: DbLike | undefined;
    try {
      db = context?.symbolIndex?.getReadDb?.();
    } catch {
      /* index unavailable — resolveElementType says so instead of guessing */
    }
    const targets: Array<{ name: string; elementType: string }> = [];
    const resolveErrors: string[] = [];
    for (const t of requested) {
      if (t.type) {
        targets.push({ name: t.name, elementType: normalizeElementType(t.type) });
        continue;
      }
      const { elementType, error } = resolveElementType(t.name, db);
      if (elementType) targets.push({ name: t.name, elementType });
      else resolveErrors.push(error!);
    }
    if (resolveErrors.length > 0) {
      return {
        content: [{ type: 'text', text: `❌ ${resolveErrors.join('\n\n')}` }],
        isError: true
      };
    }

    // Only what changed since a git ref. A diff with no object of this model is a finished
    // answer (nothing to check); a long list is one whole-model run, which is cheaper than
    // dozens of per-object xppbp runs and a superset of them.
    let changedNote = '';
    /** Objects in scope that xppbp does not check; belongs on the verdict line. */
    let uncheckable: Array<{ folder: string; names: string[] }> = [];
    if (changedRef !== undefined) {
      const found = await changedFilesSince(changedRef, [
        configManager.getWorkspacePath(),
        resolvedProjectPath ? path.dirname(resolvedProjectPath) : null,
        process.env.D365FO_WORKSPACE_PATH,
        customPackagesPath ? path.join(customPackagesPath, modelName) : null,
      ]);
      if ('error' in found) {
        return { content: [{ type: 'text', text: `❌ Cannot check "git:${changedRef}": ${found.error}` }], isError: true };
      }
      const { objects: changed, skipped } = objectsFromChangedFiles(found.files, modelName);
      uncheckable = skipped;
      if (changed.length === 0 && targets.length === 0) {
        return { content: [{ type: 'text', text: skipped.length > 0
          ? `⚠️ Nothing was checked: what changed in ${modelName} since ${changedRef} is of kinds xppbp cannot check (${describeUncheckable(skipped)}).`
          : `✅ Nothing to check: no object of ${modelName} differs from ${changedRef}.` }] };
      }
      if (changed.length > CHANGED_WHOLE_MODEL_THRESHOLD && targets.length === 0) {
        changedNote = `\nChanged since ${changedRef}: ${changed.length} objects, more than ${CHANGED_WHOLE_MODEL_THRESHOLD}, ` +
          `so the whole model was checked in one run.`;
      } else {
        for (const c of changed) {
          if (!targets.some(t => t.name === c.name && t.elementType === c.elementType)) targets.push(c);
        }
        changedNote = `\nChanged since ${changedRef}: ${changed.length} object(s) checked.`;
      }
    }

    // Paths for the build-freshness line below. Without them describeBuildFreshness
    // cannot compare "last built" against "last written", so it reports the newest
    // recorded success unqualified — a green verdict for objects written after it.
    // One indexed probe per target (a handful, sub-ms each) restores the ⚠️ Stale.
    const targetFiles: string[] = [];
    if (db) {
      for (const t of targets) {
        try {
          const hit = lookupSymbolNocase(db, t.name);
          if (hit?.file_path) targetFiles.push(resolveIndexedFilePath(hit.file_path));
        } catch {
          /* a missing path only costs the staleness comparison, not the run */
        }
      }
    }

    // metadataPath:         X++ source XML — the model store (UDE) or PLD (CHE).
    // frameworkPath:        Microsoft packages root — labelc.exe lives there, and it holds the
    //                       compiled binaries of the referenced Microsoft modules (-packagesRoot).
    // compilerMetadataPath: the root xppc wrote its compiler metadata back to, i.e. where
    //                       `<root>\<Module>\XppMetadata` actually is. That is the MODEL STORE,
    //                       not the framework directory — build_d365fo_project passes
    //                       `-compilermetadata=<model store>` (see XppcBuildContext.compilerMetadataPath).
    //
    // These are two different flags on xppbp, not two spellings of one:
    //   -compilerMetadata = "the path to the compiler metadata"
    //   -packagesRoot     = "the packages root containing binaries for modules"
    // Pointing -compilerMetadata at the framework directory on UDE makes xppbp report EVERY
    // element of the module as "appears not to have been compiled" (CompilerMetadataMissing)
    // and skip the rules that need compiled X++. Verified against xppbp 7.0.7996.33: with a
    // compiler-metadata root that held the module's XppMetadata the run was `Errors: 0` with the
    // rules evaluated; with a root that lacked it, the checked class itself was reported
    // uncompiled, every other element of the module followed, and xppbp exited non-zero.
    // On CHE the two roots are the same path, so the split is a no-op there.
    const metadataPath = customPackagesPath || packagesRoot;
    const frameworkPath = microsoftPackagesPath || packagesRoot;
    const compilerMetadataPath = customPackagesPath || packagesRoot;

    // xppbp resolves @Model:Id against the compiled label assembly, so labels
    // that exist only as text in AxLabelFile are reported as BPErrorUnknownLabel
    // (with BPUnusedStrFmtArgument cascading from them). A BP check can be run
    // without a build in between — recompile stale labels here too, otherwise
    // creating a label and checking it immediately still produces the bogus
    // errors this costs about a second to prevent. Batch runs pay it once.
    const labelResult = await compileModelLabels(frameworkPath, metadataPath, modelName);
    if (!labelResult.success) {
      console.error(`[run_bp_check] label compilation failed: ${labelResult.message}`);
    }
    const labelNote = labelResult.success
      ? ''
      : `\n⚠️ Labels could not be compiled (${labelResult.message}) — any BPErrorUnknownLabel ` +
        `below may be an artefact of that, not of the source.\n`;

    /**
     * xppbp.exe CLI flag styles vary by version — tried in order (A → B → C), stopping at
     * the first that doesn't return help text: A) colon separator (older), B) equals
     * separator with positional "type:Name" filter (10.0.24+), C) -packagesRoot fallback
     * when -compilerMetadata is not recognized.
     */

    /** Positional element selector, or `-all` for a whole-model run. */
    const selector = (target: { name: string; elementType: string } | null): string =>
      target ? `${target.elementType}:${target.name}` : '-all';

    // Style A — colon separator with -compilerMetadata
    //
    // #25: `-all` means "check the whole model" and xppbp does NOT recognise
    // `-filter:` — so this style silently ignored the requested scope (a run
    // filtered to one class returned warnings for two unrelated table elements).
    // With a target we therefore drop `-all` and append the positional
    // `<type>:<Name>` element selector this xppbp understands.
    const buildArgsColonStyle = (
      metadataFlag: string,
      compilerMetadataFlag: string,
      target: { name: string; elementType: string } | null,
    ): string[] => [
      `${metadataFlag}${metadataPath}`,
      `-module:${modelName}`,
      `-model:${modelName}`,
      `${compilerMetadataFlag}${compilerMetadataPath}`,
      // Referenced Microsoft modules resolve from their binaries here, so that
      // -compilerMetadata can stay on the model store where the module's own
      // XppMetadata lives. Same path as -compilerMetadata on CHE.
      `-packagesRoot:${frameworkPath}`,
      selector(target),
    ];

    // Style B — equals separator (xppbp 10.0.24+: positional "<type>:<Name>" filter, no leading dash)
    const buildArgsEqStyle = (
      { compilerMetadata }: { compilerMetadata: boolean },
      target: { name: string; elementType: string } | null,
    ): string[] => [
      `-metadata=${metadataPath}`,
      `-module=${modelName}`,
      `-model=${modelName}`,
      // -compilerMetadata= is the newer flag. When it is supported the two roots are passed
      // separately — compiler metadata from the model store, referenced binaries from the
      // framework directory. Older xppbp has only -packagesRoot, which then has to serve both;
      // the framework directory is the historical choice and stays, since no version old enough
      // to need it has been observed on a UDE split-root box.
      ...(compilerMetadata
        ? [`-compilerMetadata=${compilerMetadataPath}`, `-packagesRoot=${frameworkPath}`]
        : [`-packagesRoot=${frameworkPath}`]),
      // `-all` is mutually exclusive with the positional filter: passing both
      // checks the whole model (#25).
      selector(target),
    ];

    // Style C — fallback when -compilerMetadata is not recognized
    const buildArgsFallbackStyle = (target: { name: string; elementType: string } | null): string[] => [
      `-metadata:${metadataPath}`,
      `-packagesRoot:${frameworkPath}`,
      `-module:${modelName}`,
      `-model:${modelName}`,
      selector(target),
    ];

    const styles: Array<{ label: string; build: (t: { name: string; elementType: string } | null) => string[] }> = [
      { label: '-compilerMetadata: colon',        build: t => buildArgsColonStyle('-metadata:', '-compilerMetadata:', t) },
      { label: '-compilerMetadata= equals',       build: t => buildArgsEqStyle({ compilerMetadata: true }, t) },
      { label: '-packagesRoot= equals fallback',  build: t => buildArgsEqStyle({ compilerMetadata: false }, t) },
      { label: '-packagesRoot: colon fallback',   build: t => buildArgsFallbackStyle(t) },
    ];

    // One entry per object; `null` is the unfiltered whole-model run.
    const runTargets: Array<{ name: string; elementType: string } | null> = targets.length > 0 ? targets : [null];

    const runs = await withOperationLock(
      `bp:${modelName}`,
      async () => {
        // The flag style is a property of the installed xppbp, not of the object:
        // once one works, later objects in the batch start from it instead of
        // paying the fallback chain again.
        let preferredStyle = 0;
        const results: Array<{ output: string; failure?: XppbpFailure }> = [];

        for (const target of runTargets) {
          let combined = '';
          let failure: XppbpFailure | undefined;
          for (let i = preferredStyle; i < styles.length; i++) {
            const args = styles[i].build(target);
            console.error(`[run_bp_check] Attempt ${i + 1} (${styles[i].label}) for ${selector(target)}: "${xppbpPath}" ${args.join(' ')}`);
            let stdout = '';
            let stderr = '';
            failure = undefined;
            try {
              ({ stdout, stderr } = await tryXppbp(xppbpPath, args));
            } catch (e: any) {
              stdout = e.stdout ?? '';
              stderr = e.stderr ?? '';
              failure = e;
            }
            combined = [stdout, stderr].filter(Boolean).join('\n').trim();
            if (!HELP_TEXT_PATTERN.test(combined) && combined !== '') {
              preferredStyle = i;
              break;
            }
          }
          results.push({ output: combined, failure });
        }

        return results;
      },
    );
    const combinedByTarget = runs.map(r => condenseRuleList(r.output));

    // If the first target still shows help text, no flag style works on this
    // xppbp at all — report that once rather than per object.
    if (HELP_TEXT_PATTERN.test(combinedByTarget[0])) {
      return {
        content: [{
          type: 'text',
          text: `❌ xppbp.exe returned its help text for all four flag-style attempts (-compilerMetadata:, -compilerMetadata=, -packagesRoot= with equals, -packagesRoot: with colon).\n\nThis usually means the installed xppbp.exe version uses an unrecognised CLI format.\n\nRaw output:\n\n${combinedByTarget[0]}`
        }],
        isError: true
      };
    }

    // Judged once, on xppbp's own output: a rejection it explains (describeNonRun),
    // else a run that broke off (describeFailedRun).
    const modelDir = path.join(metadataPath, modelName, modelName);
    const enabledRules = await readEnabledRules(modelDir);
    const verdicts = runs.map((r, i) => {
      const target = runTargets[i];
      const rejected = describeNonRun(combinedByTarget[i], target?.name,
        target && enabledRules ? describeUncoveredKind(target.elementType, enabledRules) : '');
      return rejected
        ? { reason: rejected, brokeOff: false }
        : { reason: describeFailedRun(combinedByTarget[i], r.failure), brokeOff: true };
    });
    const nonRunByTarget = verdicts.map(v => v.reason);

    // Pipeline parity (bpPipelineParity.ts): the OperationalDomain/SubscriberAccessLevel
    // rules the pipeline's newer BP packages have and this xppbp lacks go INTO the output,
    // as detail lines, so every reader below (verdict, findings section, build summary)
    // counts them. Label false positives get a note after the findings.
    const parity = await pipelineParitySections({
      frameworkPath,
      metadataPath,
      modelName,
      targets: runTargets,
      // The raw text: a newer xppbp names the rules it ships in the list condensed above.
      outputs: runs.map(r => r.output),
      skip: nonRunByTarget.map(Boolean),
      indexFormAllLocal: db ? form => formDataSourcesAllLocal(form, db) : undefined,
      labelsCompiled: labelResult.success,
      parse: parseBpFindings,
    });
    for (let i = 0; i < combinedByTarget.length; i++) combinedByTarget[i] += parity.appended[i];

    // A whole-model run passes over the kinds xppbp does not know without a word, and now and
    // then over kinds it does know: only its count tells.
    let skippedByXppbp: { processed: number; checkable: number; kinds: string } | undefined;
    if (runTargets[0] === null) {
      const coverage = await readModelCoverage(modelDir);
      if (coverage) uncheckable = coverage.uncheckable;
      const processed = processedElements(combinedByTarget[0]);
      if (coverage && processed === 0 && !verdicts[0].brokeOff) nonRunByTarget[0] = describeEmptyRun(coverage, enabledRules);
      else if (coverage && processed !== undefined && processed < coverage.checkable) {
        skippedByXppbp = { processed, checkable: coverage.checkable, kinds: describeSkippedKinds(coverage, processed, enabledRules) };
      }
    }
    const coverageNote = (skippedByXppbp
      ? ` — INCOMPLETE: xppbp processed ${skippedByXppbp.processed} of ${skippedByXppbp.checkable} objects; skipped ${skippedByXppbp.kinds ? skippedByXppbp.kinds : 'are some it does not name'}`
      : '') +
      (uncheckable.length > 0 ? ` — NOT checked, xppbp does not check: ${describeUncheckable(uncheckable)}` : '');

    const header = `Model: ${modelName}` + (resolvedProjectPath ? `\nProject: ${resolvedProjectPath}` : '');

    // A clean xppbp run is routinely read as "the task is done". It is not a compile:
    // run f2e7b71a shipped a CoC method that violates SYS10028 with this line reading
    // "0 with findings". Say what has actually compiled the model — for a batch and
    // for a single object alike; a one-object check is no more of a compile than a
    // three-object one, and it used to carry no caveat at all.
    const freshness = context?.symbolIndex?.dataDir
      ? buildFreshness(context.symbolIndex.dataDir, modelName, targetFiles)
      : undefined;
    const buildNote = freshness ? `\n\n${freshness.message}` : '';
    const cleanVerdict = skippedByXppbp && passVerdict(freshness?.status).startsWith('✅')
      ? '⚠️ BP Check: no findings in what was checked' : passVerdict(freshness?.status);

    // New-vs-known: compare the findings with the model's recorded baseline, and record
    // this run. Only when every object ran and every output that reports issues was also
    // parsed into findings — otherwise a finding shape the parser misses would be recorded
    // as "known" and silently hidden. A whole-model run replaces the baseline; a scoped
    // one adds to it (the objects it did not check say nothing about their findings).
    const dataDir: string | undefined = context?.symbolIndex?.dataDir;
    const perTarget = combinedByTarget.map(o => parseBpFindings(o));
    const baselineSound = !!dataDir
      && combinedByTarget.every((o, i) => !nonRunByTarget[i]
        && (perTarget[i].length > 0 || !hasIssues(o)));
    let baselineFile: string | undefined;
    let view: { delta: KeyedDelta<ParsedBpFinding>; freshKeys: Set<string> } | undefined;
    if (baselineSound) {
      const delta = compareAndStoreBaseline(dataDir!, bpBaselineEntry(modelName),
        // A run that skipped objects says nothing about their findings either.
        perTarget.flat(), bpFindingKey, runTargets[0] === null && !skippedByXppbp);
      baselineFile = delta.file;
      if (delta.hadBaseline) view = { delta, freshKeys: new Set(delta.fresh.map(bpFindingKey)) };
    }
    const freshOf = (i: number) => perTarget[i].filter(f => view!.freshKeys.has(bpFindingKey(f)));
    // showKnown=true: the findings the baseline already knew are listed too, in the text and in structuredContent.
    const showKnown = params?.showKnown === true || params?.showKnown === 'true';
    const knownFindings = view && showKnown ? knownBpFindings(perTarget.flat(), view.freshKeys) : undefined;
    const knownOf = (i: number) => knownBpFindings(perTarget[i], view!.freshKeys);

    // One choice of findings for the text and the JSON (#1569): errors first among the new ones,
    // then the known ones, as many as keep the larger of the two within the budget.
    const isError = (f: ParsedBpFinding) => f.severity?.toLowerCase() === 'error' || /^BPError/i.test(f.moniker ?? '');
    const current = view ? view.delta.fresh : perTarget.flat();
    const all: ReplyFinding[] = [
      ...current.filter(isError).map(finding => ({ finding })),
      ...current.filter(f => !isError(f)).map(finding => ({ finding })),
      ...(knownFindings ?? []).map(finding => ({ finding, known: true })),
    ];
    const advice = {
      size: [
        baselineFile ? `Every finding of this run is recorded in ${baselineFile}.` : '',
        runTargets.length > 1 ? 'Pass fewer `objects[]` per call to see the rest.'
          : runTargets[0] === null ? 'Pass `objects[]` to check one object at a time.' : '',
        // A cut finding is recorded like a listed one, so the next run does not call it new.
        baselineFile ? 'The next run counts all of them as known, so pass showKnown=true as well.' : '',
      ].filter(Boolean).join(' '),
    };
    const fitFindings = (render: (listed: ReplyFinding[], facts: ListFacts, withRaw: boolean) => any) => {
      const reply = (n: number, withRaw: boolean) =>
        render(all.slice(0, n), listFacts({ total: all.length, listed: n, advice }), withRaw);
      const size = (r: any) => Math.max(r.content[0].text.length, structuredSize('run_bp_check', r));
      const whole = reply(all.length, true);
      // Without a parsed finding the raw output is the answer; the response cap bounds it.
      if (complete || all.length === 0 || size(whole) <= REPLY_BUDGET.structured) return whole;
      return reply(fitCount(all.length, REPLY_BUDGET.structured, n => size(reply(n, false))), false);
    };
    const cutNote = (facts: ListFacts) => (facts.limitedBy ? `\n\n✂️ ${factsText(facts, 'findings')}` : '');

    const noNewVerdict = freshness?.status === 'never' || freshness?.status === 'stale' || skippedByXppbp
      ? cleanVerdict : '✅ BP Check: no new findings';

    // Single target (and the whole-model run) keep the original layout — there
    // is no preamble to share and existing callers read this shape.
    if (runTargets.length === 1) {
      const combined = combinedByTarget[0];
      const target = runTargets[0];
      const notRun = nonRunByTarget[0];
      if (notRun) {
        const headline = verdicts[0].brokeOff
          ? '❌ BP Check did NOT complete — this is not a pass.'
          : '❌ BP Check did NOT run — nothing was verified.';
        return {
          content: [{
            type: 'text',
            text: `${headline}\n\n${header}` +
              (target ? `\nFilter: ${selector(target)}` : '') +
              `\n\n${notRun}\n\n${combined || '(no output)'}`,
          }],
          isError: true,
        };
      }
      // #25: report honestly whether the requested scope actually took effect —
      // attribution used to require reading rule names and guessing.
      const scopeNote = target ? describeScope(target.name, combined) : '';
      return fitFindings((listed, facts, withRaw) => {
        const fresh = listed.filter(l => !l.known).map(l => l.finding);
        const known = knownFindings && listed.filter(l => l.known).map(l => l.finding);
        return {
          content: [{
            type: 'text',
            text: `${view ? (view.delta.fresh.length > 0 ? '⚠️ BP Check completed with issues' : noNewVerdict)
              : hasIssues(combined) ? '⚠️ BP Check completed with issues' : cleanVerdict}` +
              coverageNote +
              buildNote +
              `\n\n${header}` +
              (target ? `\nFilter: ${selector(target)}` : '') +
              changedNote +
              scopeNote +
              labelNote +
              cutNote(facts) +
              (view
                ? `\n\n${describeBpDelta(view.delta, known, fresh)}`
                : `\n\n${withRaw ? combined || '(no output)' : rawOutputLeftOut(combined)}` +
                  (withRaw ? renderFindingsSection(combined) : findingsSection(fresh))) +
              parity.notes[0],
          }],
          structuredContent: structuredBp(modelName, 1, 0, uncheckable, view?.delta, facts, listed),
        };
      });
    }

    // Batch: one preamble, findings grouped per object (#828).
    const { preamble, bodies } = splitSharedPreamble(combinedByTarget);
    const notRunCount = nonRunByTarget.filter(Boolean).length;
    const issueCount = combinedByTarget.filter((o, i) => !nonRunByTarget[i]
      && (view ? freshOf(i).length > 0 : hasIssues(o))).length;

    const groupsOf = (listed: ReplyFinding[], withRaw: boolean) => runTargets.map((target, i) => {
      const keys = new Set(listed.map(l => bpFindingKey(l.finding)));
      const shown = (findings: ParsedBpFinding[]) => findings.filter(f => keys.has(bpFindingKey(f)));
      const lines = (findings: ParsedBpFinding[]) => {
        const some = shown(findings);
        const rest = findings.length - some.length;
        return [...(some.length > 0 ? [renderFindingLines(some)] : []), ...(rest > 0 ? [`  … ${rest} more not listed`] : [])].join('\n');
      };
      const combined = combinedByTarget[i];
      const body = bodies[i].join('\n').trim();
      const notRun = nonRunByTarget[i];
      if (notRun) {
        // A rejected element type produces no findings, and "no findings" used
        // to render as ✅ clean — a check that never ran, reported as a pass.
        return `── ${selector(target)} ── ❌ NOT CHECKED\n${notRun}\n${body || ''}`.trimEnd();
      }
      if (view) {
        const fresh = freshOf(i);
        return (
          `── ${selector(target)} ── ${fresh.length > 0 ? '⚠️ new findings' : '✅ no new findings'}` +
          (target ? describeScope(target.name, combined) : '') +
          (fresh.length > 0 ? `\n${lines(fresh)}` : '') +
          (showKnown && knownOf(i).length > 0 ? `\nKnown findings (already reported):\n${lines(knownOf(i))}` : '') +
          parity.notes[i]
        );
      }
      return (
        `── ${selector(target)} ── ${hasIssues(combined) ? '⚠️ issues' : '✅ clean'}` +
        (target ? describeScope(target.name, combined) : '') +
        (withRaw || perTarget[i].length === 0
          ? `\n${body || '(no findings)'}` + renderFindingsSection(combined)
          : `\n${rawOutputLeftOut(body)}\n\n${FINDINGS_HEADING}\n${lines(perTarget[i])}`) +
        parity.notes[i]
      );
    });

    const verdict =
      notRunCount > 0 ? `❌ BP Check incomplete — ${notRunCount} object(s) were NOT checked`
      : issueCount > 0 ? '⚠️ BP Check completed with issues'
      : cleanVerdict;

    return fitFindings((listed, facts, withRaw) => ({
      content: [{
        type: 'text',
        text: `${verdict} — ` +
          `${runTargets.length - notRunCount} objects checked, ${issueCount} with ${view ? 'new ' : ''}findings` +
          coverageNote +
          buildNote +
          `\n\n${header}` +
          changedNote +
          labelNote +
          cutNote(facts) +
          (view ? `\n\nBP findings: ${view.delta.fresh.length} new, ${view.delta.knownCount} known ` +
            (showKnown
              ? `(listed per object below; they are kept in ${view.delta.file})`
              : `(known ones are not listed; pass showKnown=true to list them, or read ${view.delta.file})`) : '') +
          (preamble.length > 0
            ? `\n\nShared xppbp preamble (identical for all ${runTargets.length} objects, shown once):\n${preamble.join('\n').trim()}`
            : '') +
          `\n\n${groupsOf(listed, withRaw).join('\n\n')}`
      }],
      structuredContent: structuredBp(modelName, runTargets.length - notRunCount, notRunCount, uncheckable, view?.delta, facts, listed),
      ...(notRunCount > 0 ? { isError: true } : {}),
    }));
  } catch (error: any) {
    console.error('Error running BP Check:', error);
    const output = [error.stdout, error.stderr, error.message].filter(Boolean).join('\n');
    return {
      content: [{ type: 'text', text: '❌ BP Check failed:\n\n' + output }],
      isError: true
    };
  }
};
