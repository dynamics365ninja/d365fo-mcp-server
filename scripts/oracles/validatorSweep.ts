/**
 * The validator sweep — run every `validate_code` rule over Microsoft's shipped
 * X++ and fail on anything we call an ERROR.
 *
 * The bar, and the reason it is a bar: **zero error-severity findings**. Every
 * file scanned here compiles inside the product, so an error we raise on it is
 * ours, not Microsoft's. That single measurement is what killed five rules'
 * worth of false positives in the compiler-verified wave (FN001 counting a comma
 * inside `','`, CS001 on a GUID mask, SEL007 on an SQL string, COC001 on a new
 * method with default parameters, COC002/003 reading a doc comment) and it is
 * what must keep them dead.
 *
 * Warnings are counted, never gated: they are advice, and advice may disagree
 * with shipped code. The report prints the top warning rules so noise stays
 * visible instead of accumulating silently.
 *
 * Usage:
 *   npm run oracle:sweep                     # VM: the full shipped corpus
 *   npm run oracle:sweep -- --workers 2      # fewer threads on a busy machine (default 6)
 *   npm run oracle:sweep -- --dry            # CI: tests/fixtures/oracles (instant)
 *   npm run oracle:sweep -- --limit 500 --types AxClass
 *   npm run oracle:sweep -- --json sweep.json
 *
 * The report also names the slowest files: a regex that backtracks shows up there, not
 * as a finding.
 *
 * Exit code is 1 when an error-severity finding exists, so it can gate a PR.
 */
import * as fs from 'fs';
import * as os from 'os';
import { isMainThread, parentPort, Worker, workerData } from 'worker_threads';
import { runRules } from '../../src/tools/analysis/validateXpp.js';
import { lintXppSelect } from '../../src/utils/xppSelectLint.js';
import { parseArgs, walkAot, walkOptionsFromArgs, xppOf, type WalkOptions } from './aotSource.js';

/**
 * AOT types whose CDATA is X++.
 *
 * `AxReport` is deliberately absent: its CDATA is the RDL document, not X++, so
 * running the X++ rules over it measures nothing — and costs a great deal, since
 * a single shipped report reaches 2.7 MB and every rule's regex walks all of it.
 * The report rules have their own code path (`runRules(…, 'xml-report')`); this
 * sweep is about the X++ set.
 */
const XPP_SOURCE_TYPES = [
  'AxClass', 'AxTable', 'AxForm', 'AxQuery', 'AxView', 'AxMap', 'AxDataEntityView',
  'AxTableExtension', 'AxFormExtension', 'AxMacro',
] as const;

interface Finding {
  rule: string;
  severity: 'error' | 'warning';
  file: string;
  packageName: string;
  excerpt: string;
}

interface SweepResult {
  files: number;
  bytes: number;
  errors: Finding[];
  warningCounts: Map<string, number>;
  selectLintFiles: { file: string; warnings: string[] }[];
  /** The slowest files of the share, slowest first. */
  slowest: { file: string; ms: number }[];
}

const SLOWEST_SHOWN = 5;

/** Run every rule over the files of one share of the corpus. */
function sweep(walkOptions: WalkOptions): SweepResult {
  const result: SweepResult = {
    files: 0, bytes: 0, errors: [], warningCounts: new Map(), selectLintFiles: [], slowest: [],
  };
  const { warningCounts } = result;

  for (const file of walkAot(walkOptions)) {
    const xpp = xppOf(file);
    if (!xpp.trim()) continue;
    result.files++;
    result.bytes += xpp.length;
    const started = performance.now();

    for (const v of runRules(xpp, 'xpp')) {
      if (v.severity === 'error') {
        result.errors.push({
          rule: v.rule,
          severity: 'error',
          file: file.file,
          packageName: file.packageName,
          excerpt: v.excerpt.slice(0, 160),
        });
      } else {
        warningCounts.set(v.rule, (warningCounts.get(v.rule) ?? 0) + 1);
      }
    }

    // The modify path runs this one separately, so the sweep must too — it had
    // its own false positive (a `where` after `join`, which is standard X++).
    const selectWarnings = lintXppSelect(xpp);
    if (selectWarnings.length) result.selectLintFiles.push({ file: file.file, warnings: selectWarnings });

    result.slowest.push({ file: file.file, ms: Math.round(performance.now() - started) });
    if (result.slowest.length > 200) result.slowest = slowestOf(result.slowest);
  }
  result.slowest = slowestOf(result.slowest);
  return result;
}

function slowestOf(list: SweepResult['slowest']): SweepResult['slowest'] {
  return list.sort((a, b) => b.ms - a.ms).slice(0, SLOWEST_SHOWN);
}

function sweepInWorker(walkOptions: WalkOptions): Promise<SweepResult> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: walkOptions });
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', code => reject(new Error(`sweep worker stopped with code ${code}`)));
  });
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const fromArgs = walkOptionsFromArgs(args);
  const walkOptions = { ...fromArgs, types: fromArgs.types ?? XPP_SOURCE_TYPES };
  const started = Date.now();

  // `--limit` counts files in walk order, so it needs one walk.
  const workers = walkOptions.dry || walkOptions.limit
    ? 1
    : Math.max(1, Number(args.workers) || Math.min(6, os.availableParallelism() - 1));
  const parts = workers === 1
    ? [sweep(walkOptions)]
    : await Promise.all(Array.from({ length: workers }, (_, index) =>
      sweepInWorker({ ...walkOptions, shard: { index, count: workers } })));

  const files = parts.reduce((sum, p) => sum + p.files, 0);
  const bytes = parts.reduce((sum, p) => sum + p.bytes, 0);
  const errors = parts.flatMap(p => p.errors);
  const selectLintFiles = parts.flatMap(p => p.selectLintFiles);
  const slowest = slowestOf(parts.flatMap(p => p.slowest));
  const warningCounts = new Map<string, number>();
  for (const p of parts) {
    for (const [rule, n] of p.warningCounts) warningCounts.set(rule, (warningCounts.get(rule) ?? 0) + n);
  }

  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  console.log(
    `swept ${files} files (${(bytes / 1024 / 1024).toFixed(1)} MB of X++) in ${seconds}s` +
    `${walkOptions.dry ? ' [dry: fixture corpus]' : ''}`,
  );

  const byRule = new Map<string, Finding[]>();
  for (const e of errors) {
    const list = byRule.get(e.rule) ?? [];
    list.push(e);
    byRule.set(e.rule, list);
  }

  console.log('\nERROR-severity findings (the bar is zero):');
  if (!byRule.size) {
    console.log('  none');
  } else {
    for (const [rule, list] of [...byRule.entries()].sort((a, b) => b[1].length - a[1].length)) {
      console.log(`  ${rule}: ${list.length}`);
      for (const f of list.slice(0, 3)) {
        console.log(`    ${f.packageName} ${f.file.split(/[\\/]/).pop()} — ${f.excerpt.replace(/\s+/g, ' ')}`);
      }
      if (list.length > 3) console.log(`    …and ${list.length - 3} more`);
    }
  }

  console.log('\nWarning-severity counts (advisory, not gated):');
  const warnings = [...warningCounts.entries()].sort((a, b) => b[1] - a[1]);
  if (!warnings.length) console.log('  none');
  for (const [rule, count] of warnings.slice(0, 15)) console.log(`  ${rule}: ${count}`);
  // Say so when the list is cut. A reader who checks whether a NEW rule fired
  // reads this block, and a silently truncated top-15 answers "it did not" for
  // any rule quieter than the fifteenth — which is exactly what a good new rule
  // looks like.
  if (warnings.length > 15) {
    const hidden = warnings.slice(15);
    console.log(`  … ${hidden.length} quieter rule(s) not shown: `
      + hidden.map(([rule, count]) => `${rule}:${count}`).join(' '));
  }
  console.log(`  lintXppSelect: ${selectLintFiles.length} files`);
  console.log(`\nSlowest files: ${slowest.map(s => `${s.file.split(/[\\/]/).pop()} ${s.ms} ms`).join(', ')}`);

  if (typeof args.json === 'string') {
    fs.writeFileSync(args.json, `${JSON.stringify({
      sweptAt: new Date().toISOString(),
      dry: Boolean(walkOptions.dry),
      files,
      bytes,
      seconds: Number(seconds),
      errors,
      warningCounts: Object.fromEntries(warnings),
      selectLintFiles: selectLintFiles.slice(0, 200),
    }, null, 2)}\n`, 'utf8');
    console.log(`\n→ ${args.json}`);
  }

  if (errors.length) {
    console.error(
      `\nFAIL: ${errors.length} error-severity finding(s) on code that compiles in the product. ` +
      'Fix the rule, not the code.',
    );
    process.exit(1);
  }
}

if (isMainThread) {
  await main();
} else {
  parentPort?.postMessage(sweep(workerData as WalkOptions));
}
