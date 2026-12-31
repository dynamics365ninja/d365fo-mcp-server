/**
 * The example oracle — compile every X++ example of the knowledge base with xppc.
 *
 * `tests/knowledge/exampleValidation.test.ts` runs our own rules over the examples,
 * so it only finds what we already know. The compiler finds the rest: a call with a
 * wrong argument, a member that does not exist, a statement in the wrong place.
 *
 * An example is a class, one or more methods, or a fragment. A class goes through the
 * server's own source splitter, so that is exercised too; methods and fragments are
 * wrapped in a class. Two things an example may leave out are supplied here: a buffer
 * named after its table (`custTable`), and nothing else. A `My…` name stands for an
 * object of the reader, so diagnostics that name one are listed apart from the others.
 *
 * Run it on a VM, never on a model with real work in it:
 *   npm run oracle:examples                    all topics, one build (~40 s)
 *   npm run oracle:examples -- --topic sysda   one topic
 *   npm run oracle:examples -- --templates     the generate_object patterns instead of the knowledge base
 *   npm run oracle:examples -- --all           also what names a placeholder or a missing local
 */
import * as fs from 'fs';
import * as path from 'path';
import { KNOWLEDGE_BASE } from '../../src/tools/knowledge/xppKnowledge.js';
import { TABLE_EVENTS } from '../../src/tools/knowledge/eventHandlerRows.js';
import { XmlTemplateGenerator } from '../../src/tools/xml/xmlTemplateGenerator.js';
import { splitTopLevelMethodBodies } from '../../src/tools/write/ops/methods/methodSource.js';
import { maskXpp } from '../../src/utils/xppLexer.js';
import { PACKAGES_ROOT, parseArgs } from './aotSource.js';
import { classNameOf, methodNameOf, MODEL, type Probe, runProbeBatch } from './xppcProbe.js';

/** Packages the examples use and the sandbox model does not reference. */
const REFERENCES = ['MonitoringAndTelemetry', 'ElectronicReporting', 'ApplicationCommon', 'AtlFoundation', 'ATLApplicationSuite'];

interface Example { key: string; code: string }

/** A fragment shows a statement, not the method around it, so an undeclared name is not a defect. */
const CONTEXT = /is not declared\.|is not found in scope|is not valid in this context/;

/** Diagnostics that name a `My…`/`Contoso…` object the example expects the reader to have. */
const PLACEHOLDER = /\b_?(?:My|Contoso)[A-Z]\w*|@(?:My|Contoso)\w*/i;

/** Table names by lower case, from the file names only: reading 18,000 files is not needed. */
function tableNames(): Map<string, string> {
  const names = new Map<string, string>();
  const dirsOf = (dir: string): string[] => {
    try { return fs.readdirSync(dir).map(d => path.join(dir, d)); } catch { return []; }
  };
  for (const model of dirsOf(PACKAGES_ROOT).flatMap(dirsOf)) {
    for (const file of dirsOf(path.join(model, 'AxTable'))) {
      const name = path.basename(file, '.xml');
      names.set(name.toLowerCase(), name);
    }
  }
  return names;
}

function matchingBraceIndex(masked: string, open: number): number {
  let depth = 0;
  for (let i = open; i < masked.length; i++) {
    if (masked[i] === '{') depth++;
    else if (masked[i] === '}' && --depth === 0) return i;
  }
  return -1;
}

const TYPE_HEADER = /^[ \t]*(?:\[[^\]\n]*\]\s*)*(?:(?:public|final|abstract|internal|static)\s+)*(?:class|interface)\s+(\w+)/m;
const METHOD_HEADER = /^(?:\s|\[[^\]]*\])*(?:(?:public|private|protected|static|display|edit|final|internal|delegate|abstract)\s+)+[\w.]+\s+\w+\s*\(/;

/** Cut an example that holds several top-level classes into one source per class. */
function classSources(code: string): string[] {
  const out: string[] = [];
  let rest = code;
  for (;;) {
    const masked = maskXpp(rest);
    const open = masked.indexOf('{');
    if (open < 0 || !TYPE_HEADER.test(masked.slice(0, open))) return out;
    const close = matchingBraceIndex(masked, open);
    if (close < 0) throw new Error('unbalanced braces');
    out.push(rest.slice(0, close + 1));
    rest = rest.slice(close + 1);
  }
}

/** Buffers an example uses by the usual name without declaring them. */
function undeclaredBuffers(code: string, tables: Map<string, string>): string {
  const masked = maskXpp(code);
  const used = new Set([...masked.matchAll(/(?<![\w.:#@])([a-z]\w*)\b(?!\s*\()/g)].map(m => m[1]));
  return [...used]
    .filter(n => tables.has(n.toLowerCase()))
    .filter(n => !new RegExp(`\\b[A-Z]\\w*\\s+(?:\\w+\\s*,\\s*)*${n}\\b\\s*[;=,)]`).test(masked))
    .map(n => `${tables.get(n.toLowerCase())} ${n};`)
    .join(' ');
}

/** A "wrong vs correct" example repeats a method; the last one is the correct one. */
function lastOfEachName(methods: string[]): string[] {
  return [...new Map(methods.map(m => [methodNameOf(m).toLowerCase(), m])).values()];
}

export function probesOf(example: Example, id: string, tables: Map<string, string>): Probe[] {
  const { key } = example;
  // `using` belongs in front of the class, wherever the example shows it.
  const usings = [...example.code.matchAll(/^[ \t]*using\s+[\w.]+(?:\s*=\s*[\w.]+)?;/gm)].map(m => m[0].trim());
  const code = example.code.replace(/^[ \t]*using\s+[\w.]+(?:\s*=\s*[\w.]+)?;/gm, '');
  const wrapper = `${usings.join('\n')}\npublic class ConProbe${id}`;
  // Comment text is blanked by the masker, its markers are not.
  const masked = maskXpp(code).replace(/\/\/|\/\*+|\*\//g, m => ' '.repeat(m.length));
  const open = masked.indexOf('{');
  if (open >= 0 && TYPE_HEADER.test(masked.slice(0, open))) {
    return classSources(code).map((source, i) => {
      const { declaration, methods } = XmlTemplateGenerator.splitXppClassSource(source);
      const brace = maskXpp(declaration).indexOf('{');
      return {
        id: `${id}c${i}`, question: key,
        declaration: `${i === 0 ? usings.join('\n') : ''}\n${declaration.slice(0, brace).trimEnd()}`,
        fields: declaration.slice(brace + 1, declaration.lastIndexOf('}')),
        methods: lastOfEachName(methods.map(m => m.source)),
      };
    });
  }
  if (METHOD_HEADER.test(masked)) {
    const methods = splitTopLevelMethodBodies(code);
    return [{ id, question: key, declaration: wrapper, methods: methods.length ? lastOfEachName(methods) : [code] }];
  }
  return [{ id, question: key, declaration: wrapper, locals: undeclaredBuffers(code, tables), body: `\n${code}\n` }];
}

/** Every X++ example of the knowledge base, optionally of one topic. */
function knowledgeExamples(topic: unknown): Example[] {
  return KNOWLEDGE_BASE
    .filter(entry => typeof topic !== 'string' || entry.id === topic)
    .flatMap(entry => (entry.examples ?? []).map(ex => ({ key: `${entry.id} :: ${ex.label}`, code: ex.code })));
}

/** What a pattern extends or handles. A pattern not listed creates a new object. */
const TEMPLATE_TARGETS: Record<string, Record<string, unknown>> = {
  'form-handler': { name: 'CustGroup' },
  'table-extension': { name: 'CustGroup' },
  'event-handler': { name: 'CustGroup', baseName: 'CustGroup', events: [...TABLE_EVENTS] },
  'class-extension': { name: 'SalesTableType' },
  'form-datasource-extension': { name: 'CustGroup', baseName: 'CustGroup' },
  'form-control-extension': { name: 'CustGroup', baseName: 'CustGroup_CustGroup' },
  'map-extension': { name: 'SalesPurchTable' },
  'systest': { name: 'CustGroup', testTargetType: 'table', testMethods: ['validateWrite'] },
};

/** The X++ blocks generate_object(mode="pattern") answers with, one example per pattern. */
async function templateExamples(only: unknown): Promise<Example[]> {
  process.env.EXTENSION_PREFIX ??= 'Contoso';
  const { CODE_GEN_PATTERNS, codeGenTool } = await import('../../src/tools/smart/codeGen.js');
  const out: Example[] = [];
  for (const pattern of CODE_GEN_PATTERNS) {
    if (typeof only === 'string' && pattern !== only) continue;
    const args = { pattern, name: `Probe${pattern.replace(/\W/g, '')}`, modelName: MODEL, ...TEMPLATE_TARGETS[pattern] };
    const reply = await codeGenTool({ method: 'tools/call', params: { name: 'generate_code', arguments: args } });
    const text = String((reply as { content: { text: string }[] }).content[0].text);
    const code = /```(?:xpp|x\+\+)?\r?\n([\s\S]*?)\n```/.exec(text)?.[1];
    out.push({ key: `template ${pattern}`, code: code ?? '' });
  }
  return out;
}

/** One build: every example is a file of its own, and a parse error stops only its file. */
async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const tables = tableNames();
  const probes: Probe[] = [];
  const skipped: string[] = [];
  const taken = new Set<string>();
  const examples = args.templates ? await templateExamples(args.templates) : knowledgeExamples(args.topic);
  examples.forEach((example, n) => {
    if (!example.code.trim()) { skipped.push(`${example.key} (no code)`); return; }
    if (example.code.trimStart().startsWith('<')) { skipped.push(`${example.key} (XML)`); return; }
    try {
      for (const p of probesOf(example, `Ex${n + 1}`, tables)) {
        const name = classNameOf(p).toLowerCase();
        if (taken.has(name)) { skipped.push(`${example.key} (class ${name} is used by an earlier example)`); continue; }
        taken.add(name);
        probes.push(p);
      }
    } catch (err) { skipped.push(`${example.key} (${(err as Error).message})`); }
  });
  console.error(`${examples.length} examples, ${probes.length} classes, ${skipped.length} skipped, packages ${PACKAGES_ROOT}`);
  const results = runProbeBatch(probes, 'examples', REFERENCES);
  let failed = 0;
  for (const r of results) {
    // An extension of a placeholder object fails as a whole; nothing in it can be judged.
    if (PLACEHOLDER.test(/ExtensionOf\(([^\n]*)/.exec(r.declaration ?? '')?.[1] ?? '')) continue;
    const real = r.diagnostics.map(d => d.replace(/^.*?\)\]?:/, ''))
      .filter(d => args.all || (!PLACEHOLDER.test(d) && !(r.body && CONTEXT.test(d))));
    if (!real.length) continue;
    failed++;
    console.log(`\n${r.question}`);
    for (const d of real) console.log(`  ${d}`);
  }
  for (const s of skipped) console.log(`skipped: ${s}`);
  console.log(`\n${results.length} classes, ${failed} with diagnostics that name no placeholder.`);
  if (typeof args.json === 'string') fs.writeFileSync(args.json, JSON.stringify(results, null, 1));
}

if (process.argv[1] && /knowledgeExamples\.ts$/.test(process.argv[1])) {
  main().catch(err => { console.error(err.message ?? err); process.exit(1); });
}
