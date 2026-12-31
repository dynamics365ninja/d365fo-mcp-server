/**
 * Re-indexing one file must leave the index as a full build of the same files would.
 *
 * The two read different input: the build reads extracted JSON (indexMetadataDirectory), a
 * re-index reads the AOT file (indexOneFile). Each object kind the extractor knows is run
 * through both, with the real extractor, and all rows are compared.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { AOT_OBJECT_VERSIONS, type AotObjectVersions } from '../fixtures/aotObjectVersions';

const MODEL = 'ContosoExt';
/** Not facts about one object: a tally over the standard models, and the file dates. */
const NOT_COMPARED = new Set(['property_stats', 'indexed_files']);
/** Row numbers, time of writing, and the path (relative or absolute, by design). */
const VOLATILE = new Set(['id', 'symbol_id', 'indexed_at', 'file_path']);
/** Tables that hold nothing about one object, so they have no model column to compare by. */
const NOT_PER_OBJECT = new Set(['sqlite_sequence', '_index_meta', 'code_patterns', 'system_enums']);
/**
 * Columns that do not come from an object's own file: nothing fills them, or, for the two
 * counts, computeUsageStatistics does after a build. Any other needs an example that fills it.
 */
const NOT_FROM_THE_FILE = [
  'symbols.api_patterns',
  'symbols.called_by_count',
  'symbols.pattern_type',
  'symbols.related_methods',
  'symbols.typical_usages',
  'symbols.usage_example',
  'symbols.usage_frequency',
];

type Version = 'old' | 'new';
type Rows = Record<string, string[]>;

let root: string;
let prevMetadataPath: string | undefined;
let extractors: typeof import('../../scripts/extract-metadata');
let XppSymbolIndex: typeof import('../../src/metadata/symbolIndex').XppSymbolIndex;
let XppMetadataParser: typeof import('../../src/metadata/xmlParser').XppMetadataParser;
let indexOneFile: typeof import('../../src/tools/sdlc/updateSymbolIndex').indexOneFile;

beforeAll(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'reindex-vs-build-'));
  prevMetadataPath = process.env.METADATA_PATH;
  // OUTPUT_PATH is read from the environment when the script is imported.
  process.env.METADATA_PATH = path.join(root, 'out');
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  // The build's progress line.
  vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  vi.resetModules();
  extractors = await import('../../scripts/extract-metadata');
  ({ XppSymbolIndex } = await import('../../src/metadata/symbolIndex'));
  ({ XppMetadataParser } = await import('../../src/metadata/xmlParser'));
  ({ indexOneFile } = await import('../../src/tools/sdlc/updateSymbolIndex'));
});

afterAll(() => {
  vi.restoreAllMocks();
  if (prevMetadataPath === undefined) delete process.env.METADATA_PATH;
  else process.env.METADATA_PATH = prevMetadataPath;
  fs.rmSync(root, { recursive: true, force: true });
});

const modelDir = () => path.join(root, 'aot', MODEL, MODEL);
const fileOf = (o: AotObjectVersions) => path.join(modelDir(), o.folder, `${o.name}.xml`);

function writeObject(o: AotObjectVersions, version: Version): void {
  fs.mkdirSync(path.dirname(fileOf(o)), { recursive: true });
  fs.writeFileSync(fileOf(o), o[version]);
}

/** Extract and index the model as it is on disk now. */
async function build() {
  fs.rmSync(path.join(root, 'out'), { recursive: true, force: true });
  // Every counter the extractors raise starts at 0.
  const stats: any = new Proxy({} as Record<string, number>, { get: (t, k: string) => t[k] ?? 0 });
  const ctx = { parser: new XppMetadataParser(), modelName: MODEL, stats, isCustom: false };
  for (const extractor of extractors.AOT_EXTRACTORS) {
    const dirs = extractor.dirs.map(d => path.join(modelDir(), d)).filter(d => fs.existsSync(d));
    if (dirs.length > 0) await extractor.run(ctx, dirs);
  }
  expect(stats.errors).toBe(0);

  const index = new XppSymbolIndex(':memory:', ':memory:');
  await index.indexMetadataDirectory(path.join(root, 'out'), MODEL);
  return index;
}

/** The columns of every table, without the full-text ones (built from symbols). */
function columnsOf(index: InstanceType<typeof XppSymbolIndex>): Map<string, string[]> {
  const tables = index.db
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '%fts%'`)
    .all() as { name: string }[];
  return new Map(
    tables.map(({ name }) => [
      name,
      (index.db.prepare(`PRAGMA table_info(${name})`).all() as { name: string }[]).map(c => c.name),
    ]),
  );
}

/** Every row the index holds for the model, per table, in a comparable form. */
function rowsOf(index: InstanceType<typeof XppSymbolIndex>): Rows {
  const rows: Rows = {};
  for (const [name, columns] of columnsOf(index)) {
    if (!columns.includes('model') || NOT_COMPARED.has(name)) continue;
    const kept = columns.filter(c => !VOLATILE.has(c));
    rows[name] = (index.db.prepare(`SELECT ${kept.join(', ')} FROM ${name}`).all() as Record<string, unknown>[])
      .map(r =>
        JSON.stringify(r, (_k, v) => {
          if (v instanceof Uint8Array) return Buffer.from(v).toString('base64');
          return v;
        }),
      )
      .sort();
  }
  return rows;
}

/** Only what differs, so a failure names the rows instead of printing the whole index. */
function difference(built: Rows, reindexed: Rows): Record<string, { missing: string[]; extra: string[] }> {
  const minus = (a: string[], b: string[]) => {
    const rest = [...b];
    return a.filter(r => {
      const at = rest.indexOf(r);
      if (at >= 0) rest.splice(at, 1);
      return at < 0;
    });
  };
  const result: Record<string, { missing: string[]; extra: string[] }> = {};
  for (const table of new Set([...Object.keys(built), ...Object.keys(reindexed)])) {
    const missing = minus(built[table] ?? [], reindexed[table] ?? []);
    const extra = minus(reindexed[table] ?? [], built[table] ?? []);
    if (missing.length || extra.length) result[table] = { missing, extra };
  }
  return result;
}

/** Build from what is on disk, let `change` alter one file, re-index it, compare with a new build. */
async function differenceAfter(o: AotObjectVersions, change: () => void) {
  const index = await build();
  let fresh: typeof index | undefined;
  try {
    change();
    const result = await indexOneFile(fileOf(o), { symbolIndex: index } as any);
    expect(result.isError, result.text).toBe(false);
    fresh = await build();
    return difference(rowsOf(fresh), rowsOf(index));
  } finally {
    index.close();
    fresh?.close();
  }
}

function writeModel(version: Version, objects: AotObjectVersions[]): void {
  fs.rmSync(path.join(root, 'aot'), { recursive: true, force: true });
  for (const o of objects) writeObject(o, version);
}

/** The objects whose rows a re-index of `o` could touch by mistake. */
function neighboursOf(o: AotObjectVersions): AotObjectVersions[] {
  // A table and a map can both declare the binding between them (map_mappings).
  const binds = (x: AotObjectVersions) => x.folder === 'AxTable' || x.folder === 'AxMap';
  // A security extension's grants are stored under the name of the duty or role it extends.
  const secures = (x: AotObjectVersions) => /^AxSecurity(Duty|Role)(Extension)?$/.test(x.folder);
  const base = (x: AotObjectVersions) => x.name.split('.')[0];
  return AOT_OBJECT_VERSIONS.filter(
    x =>
      x !== o &&
      (x.name === o.name || (binds(x) && binds(o)) || (secures(x) && secures(o) && base(x) === base(o))),
  );
}

describe('re-indexing one file leaves the rows of a full build', () => {
  it('has an object for every folder the extractor reads', () => {
    const covered = new Set(AOT_OBJECT_VERSIONS.map(o => o.folder));
    expect(extractors.EXTRACTED_AOT_DIRS.filter(d => !covered.has(d))).toEqual([]);
  });

  it('stores something for every object, so an equal result is not two empty ones', async () => {
    writeModel('new', AOT_OBJECT_VERSIONS);
    const index = await build();
    try {
      const names = new Set(
        (
          index.db.prepare('SELECT name FROM symbols WHERE parent_name IS NULL OR type LIKE ?').all('%-extension') as {
            name: string;
          }[]
        ).map(r => r.name),
      );
      expect(AOT_OBJECT_VERSIONS.filter(o => !names.has(o.name)).map(o => o.name)).toEqual([]);
      const empty = Object.entries(rowsOf(index))
        .filter(([, r]) => r.length === 0)
        .map(([t]) => t);
      expect(empty).toEqual([]);
    } finally {
      index.close();
    }
  });

  it('compares every table that holds facts about objects', async () => {
    const index = await build();
    try {
      const skipped = [...columnsOf(index)].filter(([, columns]) => !columns.includes('model')).map(([t]) => t);
      expect(
        skipped.filter(t => !NOT_PER_OBJECT.has(t)),
        'without a model column the comparison skips the table',
      ).toEqual([]);
    } finally {
      index.close();
    }
  });

  it('has an example that fills every column', async () => {
    writeModel('new', AOT_OBJECT_VERSIONS);
    const index = await build();
    try {
      const unfilled: string[] = [];
      for (const [table, columns] of columnsOf(index)) {
        if (!columns.includes('model') || NOT_COMPARED.has(table)) continue;
        for (const column of columns) {
          const filled = index.db
            .prepare(`SELECT 1 FROM ${table} WHERE ${column} IS NOT NULL AND ${column} NOT IN ('', '[]', 0) LIMIT 1`)
            .get();
          if (!filled) unfilled.push(`${table}.${column}`);
        }
      }
      expect(unfilled.sort(), 'add the value to an object in aotObjectVersions.ts').toEqual(NOT_FROM_THE_FILE);
    } finally {
      index.close();
    }
  });

  it('clears every row of a model before the model is built again', async () => {
    writeModel('new', AOT_OBJECT_VERSIONS);
    const index = await build();
    try {
      index.clearModels([MODEL]);
      const left = Object.entries(rowsOf(index)).filter(([, rows]) => rows.length > 0);
      expect(left.map(([table]) => table)).toEqual([]);
    } finally {
      index.close();
    }
  });

  it('stores no label of an object kind that the build does not index', async () => {
    const xml = '<AxInfoPart><Name>ContosoInfo</Name><Label>@SYS1</Label></AxInfoPart>';
    const infoPart = { folder: 'AxInfoPart', name: 'ContosoInfo', old: xml, new: xml };
    writeModel('old', [infoPart]);
    const index = await build();
    try {
      const result = await indexOneFile(fileOf(infoPart), { symbolIndex: index } as any);
      expect(result.isError).toBe(false);
      expect(rowsOf(index).label_uses).toEqual([]);
    } finally {
      index.close();
    }
  });

  it('keeps the old rows when the new ones cannot be written', async () => {
    const table = AOT_OBJECT_VERSIONS.find(o => o.folder === 'AxTable')!;
    writeModel('old', [table]);
    const index = await build();
    try {
      const before = rowsOf(index);
      writeObject(table, 'new');
      const addSymbol = index.addSymbol.bind(index);
      index.addSymbol = symbol => {
        if (symbol.type === 'method') throw new Error('disk full');
        addSymbol(symbol);
      };
      const result = await indexOneFile(fileOf(table), { symbolIndex: index } as any);
      expect(result.isError).toBe(true);
      expect(difference(before, rowsOf(index))).toEqual({});
    } finally {
      index.close();
    }
  });

  describe.each(AOT_OBJECT_VERSIONS.map(o => [`${o.folder} ${o.name}`, o] as const))('%s', (_title, o) => {
    it('unchanged', async () => {
      writeModel('old', [o, ...neighboursOf(o)]);
      expect(await differenceAfter(o, () => {})).toEqual({});
    });

    it('edited', async () => {
      writeModel('old', [o, ...neighboursOf(o)]);
      expect(await differenceAfter(o, () => writeObject(o, 'new'))).toEqual({});
    });

    it('new', async () => {
      writeModel('old', neighboursOf(o));
      expect(await differenceAfter(o, () => writeObject(o, 'new'))).toEqual({});
    });

    it('deleted', async () => {
      writeModel('old', [o, ...neighboursOf(o)]);
      expect(await differenceAfter(o, () => fs.rmSync(fileOf(o)))).toEqual({});
    });
  });
});
