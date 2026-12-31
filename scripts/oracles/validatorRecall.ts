/**
 * The recall oracle — which compile errors does `validate_code` see before the build?
 *
 * `oracle:sweep` measures the opposite: what we report on code that compiles. A rule set
 * can pass that with nothing in it. Here every probe is a defect, the compiler says what
 * is wrong with it, and the table shows whether a rule reports it too and whether the
 * error help explains the message. A silent rule costs the agent a build; a wrong hint
 * costs more, because `build_d365fo_project` prints it under the error.
 *
 * Usage (VM, about half a minute for the build):
 *   npm run oracle:recall                          all probes, compile first
 *   npm run oracle:recall -- --json recall.json    also keep the result
 *   npm run oracle:recall -- --from recall.json    rules and help only, no build (seconds)
 *   npm run oracle:recall -- --missed              only what no rule reports
 *   npm run oracle:recall -- --fixture <file>      write what the tests hold us to
 *                                                  (tests/fixtures/compilerMessages.json)
 */
import * as fs from 'fs';
import { runRules } from '../../src/tools/analysis/validateXpp.js';
import { lookupErrorFix } from '../../src/tools/knowledge/d365foErrorHelp.js';
import { parseArgs } from './aotSource.js';
import { findCompilerMessage } from '../../src/knowledge/compilerMessages.js';
import probes from './probes/compiler-messages-2026-12.js';
import { classNameOf, type Probe, type ProbeResult, runProbes } from './xppcProbe.js';

/** Advice about the filler of a probe (a literal in info(), no where), not about its defect. */
const NOISE = new Set(['BP001', 'SET001']);

/** One defect: what the compiler said about it, and which rules report it. */
export interface RecordedMessage { id: string; message: string; rules: string[] }

/** The probe as an agent would paste it. */
export function sourceOf(probe: Probe): string {
  const members = probe.methods
    ?? [`public void run()\n{\n    ${probe.locals ?? ''}\n    ${probe.body ?? ''}\n}`];
  const source = `${probe.declaration ?? `public class ${classNameOf(probe)}`}\n{\n    ${probe.fields ?? ''}\n\n${members.join('\n\n')}\n}\n`;
  // The probes are written on one line; an agent writes one statement per line.
  return source.replace(/([{;]) (?=\S)/g, '$1\n').replace(/ (?=\})/g, '\n');
}

/** The text after the location of an xppc line. */
export function messageOf(diagnostic: string): string {
  return diagnostic.replace(/^.*?\[\(\d+,\d+\),\(\d+,\d+\)\]:\s*/, '');
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const results: ProbeResult[] = typeof args.from === 'string'
    ? (JSON.parse(fs.readFileSync(args.from, 'utf8')) as ProbeResult[])
      // The code may have changed since; the compiler's answer is what is kept.
      .map(r => ({ ...r, ...probes.find(p => p.id === r.id) }))
    : runProbes(probes);
  if (typeof args.json === 'string') fs.writeFileSync(args.json, JSON.stringify(results, null, 1));

  let defects = 0;
  let caught = 0;
  let helped = 0;
  const broken: string[] = [];
  const fixture: RecordedMessage[] = [];
  for (const r of results.filter(p => !p.id.startsWith('Help'))) {
    const first = r.diagnostics.find(d => /\berror\b/i.test(d)) ?? r.diagnostics[0];
    const message = first ? messageOf(first) : '';
    const rules = runRules(sourceOf(r), 'xpp').filter(v => !NOISE.has(v.rule));
    const help = message ? lookupErrorFix(message) : undefined;
    // An entry that names a rule says that validate_code can report the defect.
    const promised = message ? findCompilerMessage(message)?.entry.rule : undefined;
    if (promised && !rules.some(v => v.rule === promised)) broken.push(`${r.id}: ${promised}`);
    if (first) defects++;
    if (first) fixture.push({ id: r.id, message, rules: [...new Set(rules.map(v => v.rule))].sort() });
    if (first && rules.length) caught++;
    if (help) helped++;
    if (args.missed && (rules.length || !first)) continue;
    const kind = !first ? 'SILENT' : /\berror\b/i.test(first) ? 'error' : 'warning';
    console.log(`${kind.padEnd(8)}${r.id.padEnd(52)}rule: ${[...new Set(rules.map(v => (v.severity === 'error' ? v.rule : `${v.rule}(w)`)))].join(',') || '-'}   help: ${help?.title ?? '-'}`);
    console.log(`        ${message.slice(0, 200)}`);
  }
  if (typeof args.fixture === 'string') fs.writeFileSync(args.fixture, `${JSON.stringify(fixture, null, 1)}\n`);
  console.log(`\n${defects} defects the compiler reports; a rule reports ${caught}, the error help explains ${helped}.`);
  if (broken.length) console.log(`The error help names a rule that stays silent (it covers other forms, or needs the index):\n  ${broken.join('\n  ')}`);
}

if (process.argv[1] && /validatorRecall\.ts$/.test(process.argv[1])) main();
