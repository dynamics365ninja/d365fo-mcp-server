/**
 * npx tsx scripts/bench-retrieval.ts [symbol count]
 * Run this same file in each checkout. Uses disposable, file-backed databases
 * and real search handlers, without a D365 installation, bridge or MCP transport.
 * Distinct queries use a new key for each sample. Repeats use one warmed key.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { XppSymbolIndex } from '../src/metadata/symbolIndex.js';
import { searchUnifiedTool } from '../src/tools/analysis/searchUnified.js';
import { labelsTool } from '../src/tools/labels.js';
import { findReferencesTool } from '../src/tools/analysis/findReferences.js';
import type { XppServerContext } from '../src/types/context.js';

const count = Number(process.argv[2] ?? 1_200_000);
assert(Number.isSafeInteger(count) && count >= 1000);
const labels = Math.floor(count / 2);
const dir = mkdtempSync(join(process.cwd(), '.bench-retrieval-'));
const dbPath = join(dir, 'symbols.db');
const index = new XppSymbolIndex(dbPath, join(dir, 'labels.db'), {
  methodSourceFts: true,
  backgroundIndexBuilds: false,
  deferFilePathIndexes: true,
});

function seed() {
  // As in a full build, populate the full-text indexes in bulk. Each group
  // has a class and nine methods, some sharing names across parents.
  index.db.exec(`
    DROP TRIGGER symbols_ai;
    WITH RECURSIVE nums(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM nums WHERE i + 1 < ${count})
    INSERT INTO symbols(name, type, parent_name, model, file_path, source_snippet, source)
    SELECT CASE WHEN i % 10 = 0 THEN 'ContosoPostingJob' || (i / 10)
                WHEN i % 10 = 1 THEN 'validateWrite'
                ELSE 'calculateAmount' || i END,
           CASE WHEN i % 10 = 0 THEN 'class' ELSE 'method' END,
           CASE WHEN i % 10 <> 0 THEN 'ContosoPostingJob' || (i / 10) END,
           'ContosoModel' || (i / 10 % 100), 'AxClass/ContosoPostingJob' || (i / 10) || '.xml',
           CASE WHEN i % 10 = 1 THEN 'void run() { info(custTable.DataAreaId); }'
                WHEN i % 10 <> 0 THEN 'void run() {}' END,
           CASE WHEN i = 9 THEN 'void run() { info(custTable.AccountNum); }'
                WHEN i % 10 = 1 THEN 'void run() { info(custTable.DataAreaId); }'
                WHEN i % 10 <> 0 THEN 'void run() {}' END
    FROM nums;
  `);
  const add = index.db.prepare(
    "INSERT INTO symbols(name, type, model, file_path) VALUES (?, 'table', 'ApplicationSuite', ?)",
  );
  for (let i = 0; i < 50; i++) {
    const name = objectName(i);
    add.run(name, `AxTable/${name}.xml`);
  }
  index.rebuildFTS();
  index.ensureDeferredIndexes();
  index.db.pragma('wal_checkpoint(TRUNCATE)');
  index.labelsDb.exec(`
    DROP TRIGGER labels_ai;
    INSERT INTO label_files(id, file_path) VALUES (1,'ContosoExt.en-US.label.txt');
    WITH RECURSIVE nums(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM nums WHERE i + 1 < ${labels})
    INSERT INTO labels(label_id, label_file_id, model, language, text, file_path_id)
      SELECT 'Equipment' || i, 'ContosoExt', 'ContosoExt', 'en-US', 'Equipment ' || i, 1 FROM nums;
  `);
  index.rebuildLabelsFts();
}

const fragment = (i: number) => `CategoryProperty${String(i).padStart(3, '0')}`;
const objectName = (i: number) => `ContosoProduct${fragment(i)}Entity`;

async function measure(name: string, read: (i: number) => unknown, expected: (i: number) => string) {
  const times: number[] = [];
  for (let i = 0; i <= 15; i++) {
    const start = performance.now();
    const sample = await read(i);
    if (i > 0) times.push(performance.now() - start);
    assert(JSON.stringify(sample).includes(expected(i)), `${name} returned ${JSON.stringify(sample).slice(0, 300)}`);
  }
  times.sort((a, b) => a - b);
  console.log(`${name.padEnd(40)} median ${times[7].toFixed(4)} ms`);
}

try {
  process.env.CUSTOM_MODELS = 'ContosoModel1';
  const started = performance.now();
  seed();
  console.log(
    `${process.version}, ${index.getSymbolCount()} symbols, ${(statSync(dbPath).size / 2 ** 20).toFixed(1)} MiB symbols DB, ${labels} labels, seeded in ${((performance.now() - started) / 1000).toFixed(1)} s`,
  );
  const label = (i: number) => index.getLabelById(`Equipment${i}`, undefined, 'ContosoExt');
  const labelText = (i: number) => `"Equipment ${i}"`;
  await measure('Label ID before ANALYZE (distinct)', label, labelText);
  index.runPostBuildTasks();
  await measure('Label ID after ANALYZE (distinct)', label, labelText);

  const context = { symbolIndex: index } as XppServerContext;
  // Different IDs in the same label file. Like an index downloaded to a
  // machine without the files, the on-disk check attempts a stat for each ID.
  await measure(
    'Label info (distinct IDs, one file)',
    i =>
      labelsTool(
        {
          method: 'tools/call',
          params: { name: 'labels', arguments: { action: 'info', labelId: `Equipment${i}`, model: 'ContosoExt' } },
        },
        context,
      ),
    i => `Equipment ${i}`,
  );
  const search = (query: string) =>
    searchUnifiedTool({ method: 'tools/call', params: { name: 'search', arguments: { query } } }, context);
  await measure(
    'Model names (repeat)',
    () => index.getModelNames(),
    () => 'ContosoModel1',
  );
  await measure('Substring index (distinct)', i => index.searchSymbols(fragment(i)), objectName);
  await measure(
    'Substring index (repeat)',
    () => index.searchSymbols(fragment(16)),
    () => objectName(16),
  );
  await measure('Exact search (distinct)', i => search(objectName(i)), objectName);
  await measure(
    'Substring search (distinct)',
    i => search(fragment(i + 17)),
    i => objectName(i + 17),
  );
  await measure(
    'Substring search (repeat)',
    () => search(fragment(33)),
    () => objectName(33),
  );
  await measure(
    'Multi-word search (distinct)',
    i => search(`Product ${fragment(i + 34)}`),
    i => objectName(i + 34),
  );
  for (const targetName of ['AccountNum', 'DataAreaId']) {
    await measure(
      `find_references ${targetName} (repeat)`,
      () =>
        findReferencesTool(
          {
            method: 'tools/call',
            params: { name: 'find_references', arguments: { targetName, targetType: 'field', limit: 10 } },
          },
          context,
        ),
      () => 'ContosoPostingJob0',
    );
  }
} finally {
  index.close();
  rmSync(dir, { recursive: true, force: true });
}
