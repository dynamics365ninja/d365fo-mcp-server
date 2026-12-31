/**
 * The recall oracle — which compile errors does `validate_code` see before the build?
 *
 * `oracle:sweep` measures the opposite: what we report on code that compiles. A rule set
 * can pass that with nothing in it. Here every probe is a defect, the compiler says what
 * is wrong with it, and the table shows whether a rule reports it too and whether the
 * error help explains the message. A silent rule costs the agent a build; a wrong hint
 * costs more, because `build_d365fo_project` prints it under the error.
 *
 * Both modes count: `syntax` (runRules) and `references`, which needs the symbol index
 * (data/xpp-metadata.db, read only). The helper classes of the probes are laid over it
 * for the run. Without an index only `syntax` is measured.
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
import { DatabaseSync } from 'node:sqlite';
import { gzipSync } from 'node:zlib';
import { XppSymbolIndex } from '../../src/metadata/symbolIndex.js';
import { runRules, ruleContextFor } from '../../src/tools/analysis/validateXpp.js';
import { lookupErrorFix } from '../../src/tools/knowledge/d365foErrorHelp.js';
import { parseArgs } from './aotSource.js';
import { findCompilerMessage } from '../../src/knowledge/compilerMessages.js';
import probes from './probes/compiler-messages-2026-12.js';
import { type ResolverDeps, resolveXppReferences } from '../../src/tools/write/resolveReferences.js';
import { maskXpp } from '../../src/utils/xppLexer.js';
import { readMembers } from '../../src/utils/xppMembers.js';
import { classNameOf, type Probe, type ProbeResult, runProbes } from './xppcProbe.js';

/** Advice about the filler of a probe (a literal in info(), no where), not about its defect. */
const NOISE = new Set(['BP001', 'SET001']);

/** One defect: what the compiler said about it, and which rules report it. */
export interface RecordedMessage {
  id: string;
  message: string;
  rules: string[];
  /** What mode="references" reports with nothing but the helper classes in the index. */
  references: string[];
}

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

type Db = ResolverDeps['db'];

/**
 * The symbol index with the helper classes of the probes in front of it. Those are in a
 * database in memory: a view over both made every lookup scan the index.
 */
/** An index that holds only the helper classes of the probes. */
export function helperIndex(helpers: Probe[]): Db {
  const extra = new XppSymbolIndex(':memory:').getReadDb();
  const symbol = extra.prepare(`INSERT INTO symbols
    (name, type, parent_name, source, file_path, model, extends_class, implements_interfaces) VALUES (?, ?, ?, ?, ?, 'Probes', ?, ?)`);
  const xml = extra.prepare("INSERT INTO object_source (object_type, name, model, xml_gz, indexed_at) VALUES ('class', ?, 'Probes', ?, '')");
  for (const probe of helpers) {
    const cls = readMembers(maskXpp(sourceOf(probe))).classes[0];
    const base = /\bextends\s+(\w+)/i.exec(cls.tail)?.[1] ?? null;
    const interfaces = /\bimplements\s+(.+)/i.exec(cls.tail)?.[1].trim() ?? null;
    symbol.run(cls.name, 'class', null, null, `${cls.name}.xml`, base, interfaces);
    xml.run(cls.name, gzipSync(`<Declaration><![CDATA[\n${sourceOf({ ...probe, methods: [] })}]]></Declaration>`));
    for (const text of probe.methods ?? []) {
      const name = /(\w+)\s*\(/.exec(maskXpp(text).replace(/\[[^\]]*\]/g, ''))?.[1];
      if (name) symbol.run(name, 'method', cls.name, text, `${cls.name}.xml`, null, null);
    }
  }
  return extra as unknown as Db;
}

/** The same classes in front of the real index. */
function indexWithHelpers(file: string, helpers: Probe[]): Db | undefined {
  if (!fs.existsSync(file)) return undefined;
  const main = new DatabaseSync(file, { readOnly: true });
  const extra = helperIndex(helpers);
  return {
    prepare(sql) {
      const own = extra.prepare(sql);
      const shipped = main.prepare(sql);
      return {
        get: (...args: unknown[]) => own.get(...args) ?? shipped.get(...(args as never[])),
        all: (...args: unknown[]) => [...own.all(...args), ...shipped.all(...(args as never[]))],
      };
    },
  };
}

export const referenceKinds = (code: string, db: Db): string[] =>
  resolveXppReferences(code, { db, getLabelById: () => [], getLabelFileIds: () => [] }).violations.map(v => v.kind);

/** What depends on the helper classes only, so that it holds with any index. */
export const targetKinds = (kinds: string[]): string[] => [...new Set(kinds.filter(k => k.endsWith('-target')))].sort();

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const results: ProbeResult[] = typeof args.from === 'string'
    ? (JSON.parse(fs.readFileSync(args.from, 'utf8')) as ProbeResult[])
      // The code may have changed since; the compiler's answer is what is kept.
      .map(r => ({ ...r, ...probes.find(p => p.id === r.id) }))
    : runProbes(probes);
  if (typeof args.json === 'string') fs.writeFileSync(args.json, JSON.stringify(results, null, 1));

  const helpers = probes.filter(p => p.id.startsWith('Help'));
  const db = indexWithHelpers(typeof args.db === 'string' ? args.db : 'data/xpp-metadata.db', helpers);
  if (!db) console.log('No symbol index: only the syntax rules are measured.');
  const context = (code: string) => (db ? ruleContextFor(code, { getReadDb: () => db }) : undefined);
  const references = (code: string): string[] => (db ? referenceKinds(code, db) : []);
  const small = helperIndex(helpers);

  let defects = 0;
  let byReferences = 0;
  let caught = 0;
  let helped = 0;
  const broken: string[] = [];
  const fixture: RecordedMessage[] = [];
  for (const r of results.filter(p => !p.id.startsWith('Help'))) {
    const first = r.diagnostics.find(d => /\berror\b/i.test(d)) ?? r.diagnostics[0];
    const message = first ? messageOf(first) : '';
    const source = sourceOf(r);
    const plain = runRules(source, 'xpp').filter(v => !NOISE.has(v.rule));
    // The fixture is for tests without an index; the count is for a server that has one.
    const rules = db ? runRules(source, 'xpp', undefined, context(source)).filter(v => !NOISE.has(v.rule)) : plain;
    const help = message ? lookupErrorFix(message) : undefined;
    // An entry that names a rule says that validate_code can report the defect.
    const promised = message ? findCompilerMessage(message)?.entry.rule : undefined;
    if (promised && !rules.some(v => v.rule === promised) && !references(source).includes(promised)) broken.push(`${r.id}: ${promised}`);
    if (first) defects++;
    if (first) fixture.push({ id: r.id, message, rules: [...new Set(plain.map(v => v.rule))].sort(), references: targetKinds(referenceKinds(source, small)) });
    const refs = rules.length && !args.refs ? [] : [...new Set(references(sourceOf(r)))];
    if (first && rules.length) caught++;
    else if (first && refs.length) byReferences++;
    if (help) helped++;
    if (args.missed && (rules.length || refs.length || !first)) continue;
    const kind = !first ? 'SILENT' : /\berror\b/i.test(first) ? 'error' : 'warning';
    console.log(`${kind.padEnd(8)}${r.id.padEnd(52)}rule: ${[...new Set(rules.map(v => (v.severity === 'error' ? v.rule : `${v.rule}(w)`)))].join(',') || refs.join(',') || '-'}   help: ${help?.title ?? '-'}`);
    console.log(`        ${message.slice(0, 200)}`);
  }
  if (typeof args.fixture === 'string') fs.writeFileSync(args.fixture, `${JSON.stringify(fixture, null, 1)}\n`);
  console.log(`\n${defects} defects the compiler reports; validate_code reports ${caught + byReferences} ` +
    `(${caught} by a syntax rule, ${byReferences} by mode="references"), the error help explains ${helped}.`);
  if (broken.length) console.log(`The error help names a rule that stays silent (it covers other forms, or needs the index):\n  ${broken.join('\n  ')}`);
}

if (process.argv[1] && /validatorRecall\.ts$/.test(process.argv[1])) main();
