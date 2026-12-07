/**
 * Label Tools Tests
 * Covers: search_labels, get_label_info, create_label, rename_label
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { searchLabelsTool } from '../../src/tools/analysis/searchLabels';
import { getLabelInfoTool } from '../../src/tools/readers/getLabelInfo';
import { createLabelTool } from '../../src/tools/write/createLabel';
import { renameLabelTool } from '../../src/tools/write/renameLabel';
import { labelsTool, mapWithConcurrency } from '../../src/tools/labels';
import { isExtensionLabelFile } from '../../src/metadata/labelParser';
import { resetLabelSearchHistory } from '../../src/tools/analysis/labelSearchHistory';
import type { XppServerContext } from '../../src/types/context';
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import path from 'path';

// The search history is module state that deliberately outlives one call — reset
// it per test so one suite's phrasings never become another's "you already asked".
beforeEach(() => { resetLabelSearchHistory(); });

// Mock filesystem access — label tools write to disk
// ONE set of stubs, installed under both 'fs' and 'fs/promises'.
//
// The label writers import `{ promises as fs } from 'fs'`, but writeFileAtomic
// — which they now go through, so a torn write cannot corrupt every label in a
// model's .label.txt — imports 'fs/promises'. Mocking only 'fs' let the real
// writeFile run against a test path that does not exist. Sharing the vi.fn
// instances keeps every existing `fsMock.promises.*` assertion pointed at the
// calls it was written for, whichever specifier the code under test used.
const fsStubs = vi.hoisted(() => ({
  readFile: vi.fn(async () => '; Label file\nMyExistingLabel=Existing label text\n'),
  writeFile: vi.fn(async () => {}),
  mkdir: vi.fn(async () => {}),
  access: vi.fn(async () => {}),
  readdir: vi.fn(async () => []),
  // writeFileAtomic: write a temp sibling, rename it over the target, rm the
  // temp if the rename failed. Stubbed as no-ops — nothing here touches a real
  // filesystem, and the assertions are about writeFile being reached at all.
  rename: vi.fn(async () => {}),
  rm: vi.fn(async () => {}),
  unlink: vi.fn(async () => {}),
}));

vi.mock('fs', async (orig) => {
  const actual = await orig<typeof import('fs')>();
  return { ...actual, promises: { ...actual.promises, ...fsStubs } };
});

vi.mock('fs/promises', async (orig) => {
  const actual = await orig<typeof import('fs/promises')>();
  return { ...actual, ...fsStubs, default: { ...actual, ...fsStubs } };
});

/**
 * Does this write target `name`, directly or through writeFileAtomic's temp
 * sibling (`<name>.tmp-<pid>-<n>`, renamed over the target)?
 *
 * The label writers are on the atomic helper because a torn write to a
 * .label.txt does not corrupt one label, it corrupts every label in that
 * model's file — and .label.txt has no undo outside git. The assertions below
 * are about the bytes reaching that file, not about which of the two syscalls
 * carried them.
 */
function writeTargets(writePath: string, name: string): boolean {
  return writePath.endsWith(name) || writePath.includes(`${name}.tmp-`);
}

const mockAddToProject = vi.fn(async () => true);
const mockRemoveLabelFromProject = vi.fn(async (_proj: string, _id: string): Promise<string[]> => ['en-US']);
const mockAddLabelToProject = vi.fn(async (_proj: string, _id: string, langs: string[]): Promise<string[]> =>
  langs.map(l => `${_id}_${l}`));
const mockFindProjectInSolution = vi.fn(async (_sol: string, _model: string): Promise<string | null> => null);
vi.mock('../../src/workspace/projectFile', () => ({
  ProjectFileManager: vi.fn().mockImplementation(function(this: any) {
    this.addToProject = mockAddToProject;
    this.addLabelToProject = mockAddLabelToProject;
    this.removeLabelFromProject = mockRemoveLabelFromProject;
  }),
  ProjectFileFinder: {
    findProjectInSolution: (solutionPath: string, modelName: string) => mockFindProjectInSolution(solutionPath, modelName),
  },
}));

const mockConfigMgr = {
  ensureLoaded: vi.fn(async () => {}),
  getPackagePath: vi.fn(() => 'K:\\PackagesLocalDirectory'),
  getModelName: vi.fn(() => 'MyModel'),
  // Writes are measured against the anchor, not the active model (see getWriteAnchorModel).
  getWriteAnchorModel: vi.fn(() => 'MyModel'),
  getToolProjectSwitch: vi.fn(() => null),
  getPackageNameFromWorkspacePath: vi.fn(() => 'MyPackage'),
  getProjectPath: vi.fn(async () => null as string | null),
  getSolutionPath: vi.fn(async () => null as string | null),
  getProjectsForModel: vi.fn((_model: string) => [] as string[]),
  getDevEnvironmentType: vi.fn(async () => 'traditional'),
  getCustomPackagesPath: vi.fn(async () => null),
  getMicrosoftPackagesPath: vi.fn(async () => null),
};
vi.mock('../../src/utils/configManager', () => ({
  getConfigManager: vi.fn(() => mockConfigMgr),
}));

vi.mock('../../src/utils/packageResolver', () => ({
  PackageResolver: vi.fn().mockImplementation(() => ({
    resolve: vi.fn(async (modelName: string) => ({
      packageName: modelName,
      modelName,
      rootPath: 'K:\\PackagesLocalDirectory',
    })),
    resolveWithPackage: vi.fn((modelName: string, packageName: string) => ({
      packageName,
      modelName,
      rootPath: 'K:\\PackagesLocalDirectory',
    })),
  })),
}));

// ─── Helpers ────────────────────────────────────────────────────────────────

const req = (name: string, args: Record<string, unknown> = {}): CallToolRequest => ({
  method: 'tools/call',
  params: { name, arguments: args },
});

const makeLabelResult = (overrides: Partial<any> = {}) => ({
  labelId: 'CustAccount',
  labelFileId: 'MyModel',
  model: 'MyModel',
  language: 'en-US',
  text: 'Customer account',
  comment: '',
  ...overrides,
});

const buildContext = (overrides: Partial<XppServerContext> = {}): XppServerContext => ({
  symbolIndex: {
    searchLabels: vi.fn(() => []),
    getLabelById: vi.fn(() => undefined),
    getLabelFileIds: vi.fn(() => []),
    getLabelFilePaths: vi.fn(() => []),
    getCustomModels: vi.fn(() => ['MyModel']),
    insertOrUpdateLabel: vi.fn(),
    searchSymbols: vi.fn(() => []),
    db: { prepare: vi.fn(() => ({ all: vi.fn(() => []), get: vi.fn(() => undefined), run: vi.fn() })) },
    getReadDb: vi.fn(function(this: any) { return this.db; }),
  } as any,
  parser: {} as any,
  cache: {
    get: vi.fn(async () => null),
    set: vi.fn(async () => {}),
    generateSearchKey: vi.fn((q: string) => `k:${q}`),
  } as any,
  workspaceScanner: {} as any,
  hybridSearch: {} as any,
  ...overrides,
});

// ─── isExtensionLabelFile ─────────────────────────────────────────────────────

describe('isExtensionLabelFile', () => {
  it('flags label file IDs carrying the _Extension marker', () => {
    expect(isExtensionLabelFile('BaseLabels_Extension')).toBe(true);
    expect(isExtensionLabelFile('BaseLabels_ExtensionContoso')).toBe(true);
    expect(isExtensionLabelFile('baselabels_extension')).toBe(true); // case-insensitive
  });

  it('does not flag original label file IDs', () => {
    expect(isExtensionLabelFile('MyModel')).toBe(false);
    expect(isExtensionLabelFile('ContosoExt')).toBe(false);
    expect(isExtensionLabelFile('SYS')).toBe(false);
  });
});

// ─── search_labels ───────────────────────────────────────────────────────────

describe('search_labels', () => {
  let ctx: XppServerContext;

  beforeEach(() => { ctx = buildContext(); });

  it('returns matching labels with reference syntax', async () => {
    (ctx.symbolIndex.searchLabels as any).mockReturnValue([
      makeLabelResult({ labelId: 'CustomerName', text: 'Customer name', labelFileId: 'MyModel', model: 'MyModel' }),
      makeLabelResult({ labelId: 'CustomerAccount', text: 'Customer account', labelFileId: 'MyModel', model: 'MyModel' }),
    ]);

    const result = await searchLabelsTool(req('search_labels', { query: 'customer' }), ctx);

    expect(result.isError).toBeFalsy();
    const text = result.content[0].text;
    expect(text).toContain('CustomerName');
    expect(text).toContain('@MyModel:');
  });

  it('returns no-results message when nothing matches', async () => {
    (ctx.symbolIndex.searchLabels as any).mockReturnValue([]);
    const result = await searchLabelsTool(req('search_labels', { query: 'zzznomatch' }), ctx);
    expect(result.isError).toBeFalsy();
    expect(result.content[0].text).toMatch(/no.*found|0 label/i);
  });

  it('filters by model when provided', async () => {
    (ctx.symbolIndex.searchLabels as any).mockReturnValue([
      makeLabelResult({ model: 'MyModel' }),
    ]);
    const result = await searchLabelsTool(
      req('search_labels', { query: 'customer', model: 'MyModel' }),
      ctx,
    );
    expect(result.isError).toBeFalsy();
  });

  it('filters by labelFileId when provided', async () => {
    (ctx.symbolIndex.searchLabels as any).mockReturnValue([
      makeLabelResult({ labelFileId: 'MyModel' }),
    ]);
    const result = await searchLabelsTool(
      req('search_labels', { query: 'customer', labelFileId: 'MyModel' }),
      ctx,
    );
    expect(result.isError).toBeFalsy();
  });

  it('returns error when query is missing', async () => {
    const result = await searchLabelsTool(req('search_labels', {}), ctx);
    expect(result.isError).toBe(true);
  });

  it('tells the caller to create rather than rephrase when nothing matches', async () => {
    // Rephrasing was the only next step the footer suggested, and one run took it
    // 19 times for a verdict the first call had already reached.
    (ctx.symbolIndex.searchLabels as any).mockReturnValue([]);
    const text = (await searchLabelsTool(req('search_labels', { query: 'cannot be decreased' }), ctx))
      .content[0].text as string;
    expect(text).toMatch(/Rephrasing does not help/i);
    expect(text).toContain('labels(action="create"');
  });

  it('says the same when every hit belongs to a package the model cannot resolve', async () => {
    (ctx.symbolIndex.searchLabels as any).mockReturnValue([
      makeLabelResult({ labelId: 'Downgrade', text: 'Downgrade', labelFileId: 'SubBill', model: 'SubscriptionBilling' }),
    ]);
    const text = (await searchLabelsTool(req('search_labels', { query: 'downgrade' }), ctx))
      .content[0].text as string;
    expect(text).toMatch(/none is\s+recommended as-is/i);
    expect(text).toMatch(/Rephrasing does not help/i);
  });
});

// ─── labels(action="search") batch ───────────────────────────────────────────
//
// One query per call turned "find a reusable label" — inherently a guessing game —
// into a round trip per guess. An array of phrasings resolves it in one.

describe('labels(action="search") with query[]', () => {
  let ctx: XppServerContext;

  beforeEach(() => { ctx = buildContext(); });

  it('runs every phrasing and reports one verdict when none is reusable', async () => {
    (ctx.symbolIndex.searchLabels as any).mockReturnValue([]);

    const text = (await labelsTool(
      req('labels', { action: 'search', query: ['cannot be decreased', 'downgrade', 'value is lower'] }),
      ctx,
    )).content[0].text as string;

    expect((ctx.symbolIndex.searchLabels as any).mock.calls.length).toBe(3);
    expect(text).toContain('3 queries');
    expect(text).toMatch(/none of these 3 phrasings/i);
    expect(text).toContain('Stop searching and create your own.');
    // Every phrasing is still named, but a miss carries no information beyond
    // its own name: three full "create your own label" sections were three
    // copies of one paragraph. They collapse into one line.
    expect(text).toContain('No match — 3 phrasing(s)');
    for (const q of ['cannot be decreased', 'downgrade', 'value is lower']) {
      expect(text).toContain(`"${q}"`);
      expect(text).not.toContain(`## "${q}"`);
    }
    // The advice survives — once.
    expect(text.match(/Nothing reusable here/g) ?? []).toHaveLength(1);
  });

  // "At least one reusable label was found" promised more than a hit means: the
  // model can RESOLVE the label, not that it says what the caller needs. Callers
  // kept rephrasing to find the label the verdict implied was there.
  it('reports a hit as a candidate, and still hands over the create call', async () => {
    (ctx.symbolIndex.searchLabels as any).mockReturnValue([
      makeLabelResult({ labelId: 'CustomerName', text: 'Customer name', labelFileId: 'MyModel', model: 'MyModel' }),
    ]);

    const text = (await labelsTool(
      req('labels', { action: 'search', query: ['customer', 'client'] }),
      ctx,
    )).content[0].text as string;

    expect(text).toMatch(/at least one label this model can resolve came back/i);
    expect(text).toMatch(/a hit is a candidate, not a verdict/i);
    // Never the flat "nothing was found" verdict — something WAS found.
    expect(text).not.toMatch(/none of these \d+ phrasings/i);
    // …but the fallback is right there, so "none of these fit" needs no new call.
    expect(text).toContain('labels(action="create"');
  });

  it('caps the batch and says what it did not run', async () => {
    (ctx.symbolIndex.searchLabels as any).mockReturnValue([]);
    const many = Array.from({ length: 15 }, (_, i) => `phrase ${i}`);

    const text = (await labelsTool(req('labels', { action: 'search', query: many }), ctx))
      .content[0].text as string;

    expect((ctx.symbolIndex.searchLabels as any).mock.calls.length).toBe(12);
    expect(text).toContain('3 beyond the 12-query cap were not run');
  });

  it('rejects an empty query array rather than reporting a clean no-match', async () => {
    const result = await labelsTool(req('labels', { action: 'search', query: [] }), ctx);
    expect(result.isError).toBe(true);
  });

  it('folds phrasings that differ only in case or spacing', async () => {
    // The index is case-insensitive, so these are one query — running it three
    // times costs three FTS scans and prints three identical sections.
    (ctx.symbolIndex.searchLabels as any).mockReturnValue([]);

    const text = (await labelsTool(
      req('labels', { action: 'search', query: ['customer', 'customer', ' Customer ', 'client'] }),
      ctx,
    )).content[0].text as string;

    expect((ctx.symbolIndex.searchLabels as any).mock.calls.length).toBe(2);
    expect(text).toContain('2 duplicate phrasing(s) folded');
    // The caller's own first spelling is what reads back.
    expect(text).toContain('"customer"');
    expect(text).not.toContain('"Customer"');
  });

  // Run f7130bea: six batches of phrasings, ~23 AIU, plus two raw reads of the
  // .label.txt files — and the answer was settled by the first batch. Every result
  // already said "rephrasing does not help"; advice stated in the abstract is easy
  // to argue with, the same advice listing what you already asked is not.
  it('says nothing about repetition on the first miss', async () => {
    (ctx.symbolIndex.searchLabels as any).mockReturnValue([]);

    const text = (await labelsTool(
      req('labels', { action: 'search', query: ['cannot be decreased', 'downgrade'] }),
      ctx,
    )).content[0].text as string;

    expect(text).not.toContain('This is not new information');
  });

  it('names the earlier phrasings when the caller comes back to rephrase', async () => {
    (ctx.symbolIndex.searchLabels as any).mockReturnValue([]);

    await labelsTool(req('labels', { action: 'search', query: ['cannot be decreased', 'downgrade'] }), ctx);
    const text = (await labelsTool(
      req('labels', { action: 'search', query: ['value must not drop'] }),
      ctx,
    )).content[0].text as string;

    expect(text).toContain('This is not new information');
    expect(text).toContain('2 phrasing(s) already came back empty');
    expect(text).toContain('"cannot be decreased"');
    // Its own phrasings are the current answer, not evidence of repetition.
    expect(text).not.toMatch(/already came back empty here:[^\n]*value must not drop/);
  });

  it('keeps quiet about a phrasing that DID find something', async () => {
    (ctx.symbolIndex.searchLabels as any).mockReturnValue([
      makeLabelResult({ labelId: 'CustomerName', text: 'Customer name', labelFileId: 'MyModel', model: 'MyModel' }),
    ]);
    await labelsTool(req('labels', { action: 'search', query: ['customer'] }), ctx);

    (ctx.symbolIndex.searchLabels as any).mockReturnValue([]);
    const text = (await labelsTool(req('labels', { action: 'search', query: ['nothing at all'] }), ctx))
      .content[0].text as string;

    expect(text).not.toContain('This is not new information');
  });

  // Run 7b8de4ba: five batches in a row drew "at least one label this model can
  // resolve came back" — each because ONE phrasing had landed on an unrelated SYS
  // label — so the repeat notice (fruitless phrasings only) stayed nearly silent
  // and nothing ever said stop. ~49 AIU, then the caller went off to read the
  // .label.txt files by hand and ask the user. The count is what ends that, so it
  // counts calls and rides on whichever verdict follows.
  it('stops the caller by call count even when every batch keeps hitting', async () => {
    (ctx.symbolIndex.searchLabels as any).mockReturnValue([
      makeLabelResult({ labelId: 'OrderType', text: 'Order type cannot be changed', labelFileId: 'SYS', model: 'ApplicationSuite' }),
    ]);

    const search = (q: string[]) => labelsTool(req('labels', { action: 'search', query: q }), ctx);

    const first = (await search(['cannot be decreased'])).content[0].text as string;
    const second = (await search(['downgrade not allowed'])).content[0].text as string;
    expect(first).not.toContain('STOP');
    expect(second).not.toContain('STOP');

    const third = (await search(['value cannot be lower'])).content[0].text as string;
    expect(third).toContain('that was label search call 3 this session');
    // The hits verdict is still the hits verdict — the stop rides on it.
    expect(third).toMatch(/at least one label this model can resolve came back/i);
    // Names the escalations that follow the loop, which cost more than it did.
    expect(third).toContain('read the .label.txt files by hand');
    expect(third).toContain('do not ask the user');
    // And the way out is right there.
    expect(third).toContain('labels(action="create"');
  });

  it('counts phrasings that missed and phrasings that hit as the same call', async () => {
    (ctx.symbolIndex.searchLabels as any).mockReturnValue([]);
    await labelsTool(req('labels', { action: 'search', query: ['a', 'b', 'c'] }), ctx);
    await labelsTool(req('labels', { action: 'search', query: ['d'] }), ctx);

    const text = (await labelsTool(req('labels', { action: 'search', query: ['e'] }), ctx))
      .content[0].text as string;

    expect(text).toContain('that was label search call 3 this session');
    expect(text).toContain('(5 phrasing(s) in total)');
  });

  it('stops a single-string caller on the same count', async () => {
    (ctx.symbolIndex.searchLabels as any).mockReturnValue([]);
    await labelsTool(req('labels', { action: 'search', query: 'first' }), ctx);
    await labelsTool(req('labels', { action: 'search', query: 'second' }), ctx);

    const text = (await labelsTool(req('labels', { action: 'search', query: 'third' }), ctx))
      .content[0].text as string;

    expect(text).toContain('that was label search call 3 this session');
  });

  it('does not report a failed batch as "no reusable label exists"', async () => {
    // isError used to be dropped: a batch in which every query blew up returned a
    // clean report whose verdict was "none of these phrasings found a label" —
    // indistinguishable from a real miss, and the caller then created a duplicate.
    (ctx.symbolIndex.searchLabels as any).mockImplementation(() => { throw new Error('labels DB is locked'); });

    const result = await labelsTool(
      req('labels', { action: 'search', query: ['customer', 'client'] }),
      ctx,
    );
    const text = result.content[0].text as string;

    expect(result.isError).toBe(true);
    expect(text).toMatch(/every one failed/i);
    expect(text).not.toContain('Stop searching and create your own.');
    expect(text).toContain('SEARCH FAILED');
  });

  it('runs the phrasings with bounded concurrency, in order', async () => {
    // Batching exists to turn N round trips into one; a serial loop keeps the cost
    // at the SUM of the queries when it only needs to be the slowest of them. The
    // bound is there because they all land on one SQLite connection.
    let inFlight = 0;
    let peak = 0;
    const out = await mapWithConcurrency([1, 2, 3, 4, 5, 6, 7, 8], 4, async (n) => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise(r => setTimeout(r, 5));
      inFlight--;
      return n * 10;
    });

    expect(out).toEqual([10, 20, 30, 40, 50, 60, 70, 80]);
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(4);
  });

  it('keeps the verdict but names the queries that failed when only some did', async () => {
    let call = 0;
    (ctx.symbolIndex.searchLabels as any).mockImplementation(() => {
      call++;
      if (call === 1) throw new Error('labels DB is locked');
      return [];
    });

    const result = await labelsTool(
      req('labels', { action: 'search', query: ['customer', 'client'] }),
      ctx,
    );
    const text = result.content[0].text as string;

    expect(result.isError).toBeUndefined();
    expect(text).toMatch(/none of these 1 phrasings/i);
    expect(text).toMatch(/1 of 2 searches FAILED/);
  });

  it('still accepts a single string query', async () => {
    (ctx.symbolIndex.searchLabels as any).mockReturnValue([]);
    const text = (await labelsTool(req('labels', { action: 'search', query: 'customer' }), ctx))
      .content[0].text as string;
    expect(text).not.toContain('# Label search —');
  });
});

// ─── search_labels result budget (#832) ──────────────────────────────────────

describe('search_labels result budget (#832)', () => {
  let ctx: XppServerContext;

  /** N hits owned by `model`, ids Label0…LabelN-1 — mimics a broad phrase query. */
  const manyLabels = (n: number, model = 'Foundation') =>
    Array.from({ length: n }, (_, i) => makeLabelResult({
      labelId: `Label${i}`, labelFileId: model, model, text: `value cannot be less than ${i}`,
      comment: 'Some developer comment that used to be printed for every single hit',
    }));

  beforeEach(() => { ctx = buildContext(); });

  it('caps the listing at 10 labels by default and says how many more matched', async () => {
    (ctx.symbolIndex.searchLabels as any).mockReturnValue(manyLabels(30));

    const text = (await searchLabelsTool(req('search_labels', { query: 'lower value' }), ctx)).content[0].text as string;

    expect(text).toContain('showing first 10');
    expect(text).toContain('… and 20 more — narrow the query or raise maxResults');
    expect(text).toContain('@Foundation:Label9');
    expect(text).not.toContain('@Foundation:Label10');
  });

  it('honours maxResults and its legacy `limit` alias', async () => {
    (ctx.symbolIndex.searchLabels as any).mockReturnValue(manyLabels(30));

    const wide = (await searchLabelsTool(req('search_labels', { query: 'x', maxResults: 25 }), ctx)).content[0].text as string;
    expect(wide).toContain('@Foundation:Label24');
    expect(wide).toContain('… and 5 more');

    const legacy = (await searchLabelsTool(req('search_labels', { query: 'x', limit: 3 }), ctx)).content[0].text as string;
    expect(legacy).toContain('@Foundation:Label2');
    expect(legacy).not.toContain('@Foundation:Label3');
    expect(legacy).toContain('… and 27 more');
  });

  it('over-fetches past the display cap so the footer count is exact', async () => {
    (ctx.symbolIndex.searchLabels as any).mockReturnValue(manyLabels(30));
    await searchLabelsTool(req('search_labels', { query: 'lower value' }), ctx);

    const opts = (ctx.symbolIndex.searchLabels as any).mock.calls[0][1];
    expect(opts.limit).toBeGreaterThan(30);
  });

  it('emits no footer when everything matched fits', async () => {
    (ctx.symbolIndex.searchLabels as any).mockReturnValue(manyLabels(4));

    const text = (await searchLabelsTool(req('search_labels', { query: 'x' }), ctx)).content[0].text as string;

    expect(text).toContain('Found 4 label(s)');
    expect(text).not.toContain('more — narrow the query');
  });

  it('states the cross-model ownership warning once per result set, not once per label', async () => {
    (ctx.symbolIndex.searchLabels as any).mockReturnValue([
      ...manyLabels(6, 'Foundation'),
      ...manyLabels(4, 'RevenueRecognition'),
    ]);

    const text = (await searchLabelsTool(req('search_labels', { query: 'x' }), ctx)).content[0].text as string;

    // …once for the whole set, naming the models that need a package reference —
    // and never again as the per-label sentence that used to repeat on every hit.
    expect(text.match(/owned by other models/g) ?? []).toHaveLength(1);
    expect(text).not.toContain('owned by model "');
    expect(text).toContain('10 result(s) marked');
    expect(text).toContain('Foundation, RevenueRecognition');
  });

  it('renders one line per label by default', async () => {
    (ctx.symbolIndex.searchLabels as any).mockReturnValue([
      makeLabelResult({ labelId: 'CustName', labelFileId: 'MyModel', model: 'MyModel', text: 'Customer name' }),
    ]);

    const text = (await searchLabelsTool(req('search_labels', { query: 'customer' }), ctx)).content[0].text as string;

    expect(text).toContain('@MyModel:CustName — "Customer name" [MyModel]');
    expect(text).not.toContain('Text    :');
    expect(text).not.toContain('Comment :');
  });

  it('keeps a multi-line hit on a single line', async () => {
    (ctx.symbolIndex.searchLabels as any).mockReturnValue([
      makeLabelResult({ labelId: 'Multi', text: 'first line\nsecond   line' }),
    ]);

    const text = (await searchLabelsTool(req('search_labels', { query: 'x' }), ctx)).content[0].text as string;
    const hit = text.split('\n').filter(l => l.trim().startsWith('@MyModel:Multi —'));

    expect(hit).toHaveLength(1);
    expect(hit[0]).toContain('"first line second line"');
  });

  it('verbose=true restores the multi-line block for callers that want full detail', async () => {
    (ctx.symbolIndex.searchLabels as any).mockReturnValue([
      makeLabelResult({ labelId: 'CustName', text: 'Customer name', comment: 'Header caption' }),
    ]);

    const text = (await searchLabelsTool(req('search_labels', { query: 'customer', verbose: true }), ctx)).content[0].text as string;

    expect(text).toContain('Text    : Customer name');
    expect(text).toContain('Comment : Header caption');
    expect(text).toContain('Model   : MyModel  |  LabelFile: MyModel');
  });

  it('is dramatically cheaper than the verbose form for a broad query', async () => {
    (ctx.symbolIndex.searchLabels as any).mockReturnValue(manyLabels(30));

    const compact = (await searchLabelsTool(req('search_labels', { query: 'x' }), ctx)).content[0].text as string;
    const verbose = (await searchLabelsTool(req('search_labels', { query: 'x', verbose: true, maxResults: 30 }), ctx)).content[0].text as string;

    expect(compact.length).toBeLessThan(verbose.length / 3);
  });
});

// ─── get_label_info ──────────────────────────────────────────────────────────

describe('get_label_info', () => {
  let ctx: XppServerContext;

  beforeEach(() => { ctx = buildContext(); });

  it('lists available label files when labelId is omitted', async () => {
    (ctx.symbolIndex.getLabelFileIds as any).mockReturnValue([
      { labelFileId: 'MyModel', model: 'MyModel', languages: 'en-US' },
      { labelFileId: 'SYS', model: 'ApplicationSuite', languages: 'en-US' },
    ]);

    const result = await getLabelInfoTool(req('get_label_info', {}), ctx);

    expect(result.isError).toBeFalsy();
    const text = result.content[0].text;
    expect(text).toContain('MyModel');
    expect(text).toContain('SYS');
  });

  it('returns physical file paths per language when labelFileId is given without labelId', async () => {
    // Narrowing is the QUERY's job now — grouping all 1.4 M label rows and then
    // discarding every group but one is what made a cold call take 28 s. The mock
    // honours the argument so this pins that the tool actually passes it down.
    const allFiles = [
      { labelFileId: 'MyModel', model: 'MyModel', languages: 'en-US,cs' },
      { labelFileId: 'SYS', model: 'ApplicationSuite', languages: 'en-US' },
    ];
    (ctx.symbolIndex.getLabelFileIds as any).mockImplementation(
      (_model?: string, labelFileId?: string) =>
        labelFileId ? allFiles.filter(f => f.labelFileId === labelFileId) : allFiles,
    );
    (ctx.symbolIndex.getLabelFilePaths as any).mockReturnValue([
      { language: 'en-US', filePath: 'K:\\repos\\meta\\MyModel\\MyModel\\AxLabelFile\\LabelResources\\en-US\\MyModel.en-US.label.txt', model: 'MyModel' },
      { language: 'cs', filePath: 'K:\\repos\\meta\\MyModel\\MyModel\\AxLabelFile\\LabelResources\\cs\\MyModel.cs.label.txt', model: 'MyModel' },
    ]);

    const result = await getLabelInfoTool(
      req('get_label_info', { labelFileId: 'MyModel' }),
      ctx,
    );

    expect(result.isError).toBeFalsy();
    expect(ctx.symbolIndex.getLabelFileIds as any).toHaveBeenCalledWith(undefined, 'MyModel');
    expect(ctx.symbolIndex.getLabelFilePaths as any).toHaveBeenCalledWith('MyModel', undefined);
    const text = result.content[0].text;
    // Narrowed to the requested file only — SYS must not appear.
    expect(text).not.toContain('SYS');
    expect(text).toContain('en-US');
    expect(text).toContain('MyModel.en-US.label.txt');
    expect(text).toContain('MyModel.cs.label.txt');
  });

  it('returns no-files message when no label files exist', async () => {
    (ctx.symbolIndex.getLabelFileIds as any).mockReturnValue([]);
    const result = await getLabelInfoTool(req('get_label_info', {}), ctx);
    expect(result.content[0].text).toMatch(/no.*label.*file|not.*found/i);
  });

  it('returns all translations for a specific labelId', async () => {
    (ctx.symbolIndex.getLabelById as any).mockReturnValue([
      makeLabelResult({ language: 'en-US', text: 'Customer account' }),
      makeLabelResult({ language: 'cs', text: 'Účet zákazníka' }),
      makeLabelResult({ language: 'de', text: 'Kundenkonto' }),
    ]);

    const result = await getLabelInfoTool(
      req('get_label_info', { labelId: 'CustAccount', labelFileId: 'MyModel' }),
      ctx,
    );
    expect(result.isError).toBeFalsy();
    const text = result.content[0].text;
    expect(text).toContain('en-US');
    expect(text).toContain('cs');
    expect(text).toContain('@MyModel:CustAccount');
  });

  it('returns not-found when label does not exist', async () => {
    (ctx.symbolIndex.getLabelById as any).mockReturnValue([]);
    const result = await getLabelInfoTool(
      req('get_label_info', { labelId: 'NoSuchLabel', labelFileId: 'MyModel' }),
      ctx,
    );
    expect(result.content[0].text).toMatch(/not found|no.*label|does not exist/i);
  });
});

// ─── create_label ────────────────────────────────────────────────────────────

describe('create_label', () => {
  let ctx: XppServerContext;

  beforeEach(() => { ctx = buildContext(); });

  // Tests below override the shared fs mocks (some with persistent mockResolvedValue).
  // Restore them to the factory defaults after each test so state never leaks into the
  // rename_label suite that follows.
  afterEach(async () => {
    const fsMock = await import('fs');
    (fsMock.promises.readFile as any).mockImplementation(async () => '; Label file\nMyExistingLabel=Existing label text\n');
    (fsMock.promises.writeFile as any).mockImplementation(async () => {});
    (fsMock.promises.mkdir as any).mockImplementation(async () => {});
    (fsMock.promises.access as any).mockImplementation(async () => {});
    (fsMock.promises.readdir as any).mockImplementation(async () => []);
  });

  it('creates label with multiple translations', async () => {
    // Simulate label not existing yet
    (ctx.symbolIndex.getLabelById as any).mockReturnValue([]);
    (ctx.symbolIndex.searchLabels as any).mockReturnValue([]);

    const result = await createLabelTool(
      req('create_label', {
        labelId: 'MyNewFeature',
        labelFileId: 'MyModel',
        model: 'MyModel',
        createLabelFileIfMissing: true,
        updateIndex: false,
        translations: [
          { language: 'en-US', text: 'My new feature' },
          { language: 'cs', text: 'Moje nová funkce' },
          { language: 'de', text: 'Meine neue Funktion' },
        ],
      }),
      ctx,
    );
    // Result is success (file write is mocked) or at minimum not a Zod validation error
    expect(result.isError).toBeFalsy();
    expect(result.content[0].text).toMatch(/created|success|MyNewFeature/i);
  });

  it('reports the resolved package + physical location in the success output', async () => {
    (ctx.symbolIndex.getLabelById as any).mockReturnValue([]);
    (ctx.symbolIndex.searchLabels as any).mockReturnValue([]);

    const result = await createLabelTool(
      req('create_label', {
        labelId: 'TransparencyTest',
        labelFileId: 'MyModel',
        model: 'MyModel',
        createLabelFileIfMissing: true,
        updateIndex: false,
        translations: [{ language: 'en-US', text: 'Transparency test' }],
      }),
      ctx,
    );
    expect(result.isError).toBeFalsy();
    const text = result.content[0].text;
    expect(text).toContain('Package');
    expect(text).toContain('Location');
    // The resolved packages root must be surfaced so the caller can see WHERE it wrote.
    expect(text).toContain('PackagesLocalDirectory');
  });

  it('fails loudly instead of scaffolding a label file when the model directory does not exist', async () => {
    const fsMock = await import('fs');
    (fsMock.promises.writeFile as any).mockClear();
    // No language folders discovered (label file missing) …
    (fsMock.promises.readdir as any).mockImplementation(async () => []);
    // … and the model directory itself does not exist at the resolved path.
    (fsMock.promises.access as any).mockImplementation(async () => { throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); });

    (ctx.symbolIndex.getLabelById as any).mockReturnValue([]);
    (ctx.symbolIndex.searchLabels as any).mockReturnValue([]);

    const result = await createLabelTool(
      req('create_label', {
        labelId: 'PhantomLabel',
        labelFileId: 'MyModel',
        model: 'MyModel',
        createLabelFileIfMissing: true,
        updateIndex: false,
        translations: [{ language: 'en-US', text: 'Should not be written' }],
      }),
      ctx,
    );
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/model directory does not exist|Nothing was written/i);
    // No .label.txt should have been written.
    expect((fsMock.promises.writeFile as any)).not.toHaveBeenCalled();
  });

  it('adds label file descriptors to VS project', async () => {
    mockAddLabelToProject.mockClear();
    // Enable project path for this test (called twice: once for description, once for step 5b)
    mockConfigMgr.getProjectPath.mockResolvedValueOnce('K:\\repos\\MySolution\\MyProject\\MyProject.rnrproj');
    mockConfigMgr.getProjectPath.mockResolvedValueOnce('K:\\repos\\MySolution\\MyProject\\MyProject.rnrproj');

    const result = await createLabelTool(
      req('create_label', {
        labelId: 'ProjectTest',
        labelFileId: 'MyModel',
        model: 'MyModel',
        createLabelFileIfMissing: true,
        updateIndex: false,
        translations: [
          { language: 'en-US', text: 'Project test label' },
          { language: 'cs', text: 'Projektový test' },
        ],
      }),
      ctx,
    );
    if (result.isError) throw new Error(result.content[0].text);
    expect(result.isError).toBeFalsy();
    // addLabelToProject should have been called once with all languages
    expect(mockAddLabelToProject).toHaveBeenCalled();
    const [projPath, labelFileId, langs] = (mockAddLabelToProject.mock.calls as any[][])[0];
    expect(projPath).toBe('K:\\repos\\MySolution\\MyProject\\MyProject.rnrproj');
    expect(labelFileId).toBe('MyModel');
    expect(langs).toContain('en-US');
    expect(langs).toContain('cs');
    // Summary should mention project addition
    expect(result.content[0].text).toContain('Added to VS project');
  });

  it('uses explicit projectPath arg over configManager', async () => {
    mockAddLabelToProject.mockClear();
    // configManager.getProjectPath returns null, but explicit arg is provided
    const result = await createLabelTool(
      req('create_label', {
        labelId: 'ExplicitPathTest',
        labelFileId: 'MyModel',
        model: 'MyModel',
        projectPath: 'K:\\repos\\Explicit\\Explicit.rnrproj',
        createLabelFileIfMissing: true,
        updateIndex: false,
        translations: [
          { language: 'en-US', text: 'Explicit path test' },
        ],
      }),
      ctx,
    );
    expect(result.isError).toBeFalsy();
    expect(mockAddLabelToProject).toHaveBeenCalled();
    // Verify the explicit path was used (not the null from configManager)
    expect((mockAddLabelToProject.mock.calls as any[][])[0][0]).toBe('K:\\repos\\Explicit\\Explicit.rnrproj');
    expect(result.content[0].text).toContain('Added to VS project');
  });

  it('skips addToProject when addToProject=false', async () => {
    mockAddLabelToProject.mockClear();
    // projectPath doesn't matter — addToProject=false should skip the entire block

    const result = await createLabelTool(
      req('create_label', {
        labelId: 'NoProjectTest',
        labelFileId: 'MyModel',
        model: 'MyModel',
        addToProject: false,
        createLabelFileIfMissing: true,
        updateIndex: false,
        translations: [
          { language: 'en-US', text: 'No project test' },
        ],
      }),
      ctx,
    );
    expect(result.isError).toBeFalsy();
    expect(mockAddLabelToProject).not.toHaveBeenCalled();
    expect(result.content[0].text).not.toContain('Added to VS project');
  });

  it('falls back to solutionPath when projectPath is null', async () => {
    mockAddLabelToProject.mockClear();
    mockFindProjectInSolution.mockClear();
    mockConfigMgr.getProjectPath.mockReset();
    mockConfigMgr.getSolutionPath.mockReset();
    // projectPath returns null, solutionPath returns a path, finder resolves .rnrproj
    mockConfigMgr.getProjectPath.mockResolvedValue(null);
    mockFindProjectInSolution.mockResolvedValueOnce('K:\\repos\\Found\\Found.rnrproj');
    mockConfigMgr.getSolutionPath.mockResolvedValueOnce('K:\\repos\\Found');

    const result = await createLabelTool(
      req('create_label', {
        labelId: 'SolutionFallbackTest',
        labelFileId: 'MyModel',
        model: 'MyModel',
        createLabelFileIfMissing: true,
        updateIndex: false,
        translations: [
          { language: 'en-US', text: 'Solution fallback test' },
        ],
      }),
      ctx,
    );
    expect(result.isError).toBeFalsy();
    // ProjectFileFinder should have been called with the solution path and model
    expect(mockFindProjectInSolution).toHaveBeenCalledWith('K:\\repos\\Found', 'MyModel');
    // addLabelToProject should have been called with the found project path
    expect(mockAddLabelToProject).toHaveBeenCalled();
    expect((mockAddLabelToProject.mock.calls as any[][])[0][0]).toBe('K:\\repos\\Found\\Found.rnrproj');
    expect(result.content[0].text).toContain('Added to VS project');
  });

  it('shows warning when projectPath cannot be resolved', async () => {
    mockAddLabelToProject.mockClear();
    mockFindProjectInSolution.mockClear();
    mockConfigMgr.getProjectPath.mockReset();
    mockConfigMgr.getSolutionPath.mockReset();
    // All resolution paths return null
    mockConfigMgr.getProjectPath.mockResolvedValue(null);
    mockConfigMgr.getSolutionPath.mockResolvedValue(null);
    const result = await createLabelTool(
      req('create_label', {
        labelId: 'NoPathTest',
        labelFileId: 'MyModel',
        model: 'MyModel',
        createLabelFileIfMissing: true,
        updateIndex: false,
        translations: [
          { language: 'en-US', text: 'No path test' },
        ],
      }),
      ctx,
    );
    expect(result.isError).toBeFalsy();
    expect(mockAddLabelToProject).not.toHaveBeenCalled();
    expect(result.content[0].text).toContain('projectPath not resolved');
  });

  it('surfaces addLabelToProject error in tool response', async () => {
    mockAddLabelToProject.mockClear();
    mockAddLabelToProject.mockRejectedValueOnce(new Error('EBUSY: resource busy, open \'K:\\Test.rnrproj\''));
    // Called twice: once for description fallback, once for step 5b project resolution
    mockConfigMgr.getProjectPath.mockResolvedValueOnce('K:\\Test.rnrproj');
    mockConfigMgr.getProjectPath.mockResolvedValueOnce('K:\\Test.rnrproj');

    const result = await createLabelTool(
      req('create_label', {
        labelId: 'ErrorVisibilityTest',
        labelFileId: 'MyModel',
        model: 'MyModel',
        createLabelFileIfMissing: true,
        updateIndex: false,
        translations: [{ language: 'en-US', text: 'Error test' }],
      }),
      ctx,
    );
    expect(result.isError).toBeFalsy(); // label was created, only project failed
    expect(result.content[0].text).toContain('failed to add to VS project');
    expect(result.content[0].text).toContain('EBUSY');
    expect(result.content[0].text).toContain('Visual Studio has the .rnrproj file locked');
  });

  it('shows "already in project" when entries already exist', async () => {
    mockAddLabelToProject.mockClear();
    // Return empty array = all entries already present
    mockAddLabelToProject.mockResolvedValueOnce([]);
    // Called twice: once for description fallback, once for step 5b project resolution
    mockConfigMgr.getProjectPath.mockResolvedValueOnce('K:\\Test.rnrproj');
    mockConfigMgr.getProjectPath.mockResolvedValueOnce('K:\\Test.rnrproj');

    const result = await createLabelTool(
      req('create_label', {
        labelId: 'AlreadyInProjectTest',
        labelFileId: 'MyModel',
        model: 'MyModel',
        createLabelFileIfMissing: true,
        updateIndex: false,
        translations: [{ language: 'en-US', text: 'Already test' }],
      }),
      ctx,
    );
    expect(result.isError).toBeFalsy();
    expect(result.content[0].text).toContain('already in VS project');
  });

  it('returns error when labelId contains invalid characters', async () => {
    const result = await createLabelTool(
      req('create_label', {
        labelId: 'invalid label id!',
        labelFileId: 'MyModel',
        model: 'MyModel',
        translations: [{ language: 'en-US', text: 'text' }],
      }),
      ctx,
    );
    expect(result.isError).toBe(true);
  });

  it('returns error when required fields are missing', async () => {
    const result = await createLabelTool(req('create_label', { labelId: 'Foo' }), ctx);
    expect(result.isError).toBe(true);
  });

  it('refuses to write into a label file EXTENSION and writes nothing', async () => {
    const fsMock = await import('fs');
    (fsMock.promises.writeFile as any).mockClear();
    (ctx.symbolIndex.getLabelById as any).mockReturnValue([]);
    (ctx.symbolIndex.searchLabels as any).mockReturnValue([]);

    const result = await createLabelTool(
      req('create_label', {
        labelId: 'MyNewLabel',
        labelFileId: 'BaseLabels_Extension',
        model: 'MyModel',
        createLabelFileIfMissing: true,
        updateIndex: false,
        translations: [{ language: 'en-US', text: 'My new label' }],
      }),
      ctx,
    );
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/extension/i);
    expect(result.content[0].text).toMatch(/original label file/i);
    // Nothing must be written to disk.
    expect((fsMock.promises.writeFile as any)).not.toHaveBeenCalled();
  });

  it('also detects an extension with a trailing model prefix (…_Extension<prefix>)', async () => {
    (ctx.symbolIndex.getLabelById as any).mockReturnValue([]);
    (ctx.symbolIndex.searchLabels as any).mockReturnValue([]);

    const result = await createLabelTool(
      req('create_label', {
        labelId: 'MyNewLabel',
        labelFileId: 'BaseLabels_ExtensionContoso',
        model: 'MyModel',
        createLabelFileIfMissing: true,
        updateIndex: false,
        translations: [{ language: 'en-US', text: 'My new label' }],
      }),
      ctx,
    );
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/extension/i);
  });

  it('allows writing into an extension when allowExtensionLabelFile=true', async () => {
    (ctx.symbolIndex.getLabelById as any).mockReturnValue([]);
    (ctx.symbolIndex.searchLabels as any).mockReturnValue([]);

    const result = await createLabelTool(
      req('create_label', {
        labelId: 'MyNewLabel',
        labelFileId: 'BaseLabels_Extension',
        model: 'MyModel',
        allowExtensionLabelFile: true,
        createLabelFileIfMissing: true,
        updateIndex: false,
        addToProject: false,
        translations: [{ language: 'en-US', text: 'My new label' }],
      }),
      ctx,
    );
    expect(result.isError).toBeFalsy();
  });

  it('writes to every existing model language when `languages` is omitted (default fan-out)', async () => {
    const fsMock = await import('fs');
    const writes: { path: string; content: string }[] = [];
    (fsMock.promises.writeFile as any).mockImplementation(async (p: string, content: string) => {
      writes.push({ path: p, content });
    });
    // LabelResources is shared across the model: lt / nb-NO exist only because sibling
    // label files ship them, but the default behavior still writes to all of them.
    (fsMock.promises.readdir as any).mockResolvedValue(['en-US', 'fi', 'lt', 'nb-NO']);
    (fsMock.promises.readFile as any).mockResolvedValue('﻿');

    const result = await createLabelTool(
      req('create_label', {
        labelId: 'NewFeatureLabel',
        labelFileId: 'MyModel',
        model: 'MyModel',
        updateIndex: false,
        addToProject: false,
        translations: [{ language: 'en-US', text: 'New feature' }],
      }),
      ctx,
    );
    expect(result.isError).toBeFalsy();
    expect(writes.some(w => writeTargets(w.path, 'MyModel.en-US.label.txt'))).toBe(true);
    expect(writes.some(w => writeTargets(w.path, 'MyModel.fi.label.txt'))).toBe(true);
    expect(writes.some(w => writeTargets(w.path, 'MyModel.lt.label.txt'))).toBe(true);
    expect(writes.some(w => writeTargets(w.path, 'MyModel.nb-NO.label.txt'))).toBe(true);
  });

  it('writes ONLY the requested locales when `languages` is provided', async () => {
    const fsMock = await import('fs');
    const writes: { path: string; content: string }[] = [];
    (fsMock.promises.writeFile as any).mockImplementation(async (p: string, content: string) => {
      writes.push({ path: p, content });
    });
    // Model has 4 locale folders, but this customization only needs en-US.
    (fsMock.promises.readdir as any).mockResolvedValue(['en-US', 'fi', 'lt', 'nb-NO']);
    (fsMock.promises.readFile as any).mockResolvedValue('﻿');

    const result = await createLabelTool(
      req('create_label', {
        labelId: 'NewFeatureLabel',
        labelFileId: 'MyModel',
        model: 'MyModel',
        updateIndex: false,
        addToProject: false,
        languages: ['en-US'],
        translations: [{ language: 'en-US', text: 'New feature' }],
      }),
      ctx,
    );
    expect(result.isError).toBeFalsy();
    // en-US written; fi / lt / nb-NO must NOT be touched (no stray placeholder files)
    expect(writes.some(w => writeTargets(w.path, 'MyModel.en-US.label.txt'))).toBe(true);
    expect(writes.some(w => writeTargets(w.path, 'MyModel.fi.label.txt'))).toBe(false);
    expect(writes.some(w => writeTargets(w.path, 'MyModel.lt.label.txt'))).toBe(false);
    expect(writes.some(w => writeTargets(w.path, 'MyModel.nb-NO.label.txt'))).toBe(false);
    // and no orphaned XML descriptors for the unrequested locales
    expect(writes.some(w => w.path.endsWith('MyModel_lt.xml'))).toBe(false);
    expect(writes.some(w => w.path.endsWith('MyModel_nb-NO.xml'))).toBe(false);
  });

  it('creates a missing locale folder when requested via `languages`', async () => {
    const fsMock = await import('fs');
    const writes: { path: string; content: string }[] = [];
    (fsMock.promises.writeFile as any).mockImplementation(async (p: string, content: string) => {
      writes.push({ path: p, content });
    });
    // Model currently only has en-US; caller explicitly wants en-US + sv (new locale).
    (fsMock.promises.readdir as any).mockResolvedValue(['en-US']);
    (fsMock.promises.readFile as any).mockResolvedValue('﻿');
    // descriptor / new-file existence checks should report "missing" so they get created
    (fsMock.promises.access as any).mockRejectedValue(Object.assign(new Error('ENOENT'), { code: 'ENOENT' }));

    const result = await createLabelTool(
      req('create_label', {
        labelId: 'NewFeatureLabel',
        labelFileId: 'MyModel',
        model: 'MyModel',
        updateIndex: false,
        addToProject: false,
        languages: ['en-US', 'sv'],
        translations: [
          { language: 'en-US', text: 'New feature' },
          { language: 'sv', text: 'Ny funktion' },
        ],
      }),
      ctx,
    );
    expect(result.isError).toBeFalsy();
    expect(writes.some(w => writeTargets(w.path, 'MyModel.en-US.label.txt'))).toBe(true);
    expect(writes.some(w => writeTargets(w.path, 'MyModel.sv.label.txt'))).toBe(true);
    // fi / lt / nb-NO never requested and not present — must not appear
    expect(writes.some(w => writeTargets(w.path, 'MyModel.fi.label.txt'))).toBe(false);
  });

  it('resolves to on-disk casing when `languages` locale differs in case (Linux unzip)', async () => {
    // Scenario: MS packages were unzipped on Linux — locale directories are lowercase (en-us, de).
    // The caller passes standard BCP-47 values (en-US, de).
    // The tool must write to the existing on-disk paths, NOT create new en-US/ de/ sibling folders.
    const fsMock = await import('fs');
    const writes: { path: string; content: string }[] = [];
    (fsMock.promises.writeFile as any).mockImplementation(async (p: string, content: string) => {
      writes.push({ path: p, content });
    });
    // On-disk the folders are lowercase (Linux unzip behaviour)
    (fsMock.promises.readdir as any).mockResolvedValue(['en-us', 'de']);
    (fsMock.promises.readFile as any).mockResolvedValue('\uFEFF');

    const result = await createLabelTool(
      req('create_label', {
        labelId: 'CaseMismatchLabel',
        labelFileId: 'MyModel',
        model: 'MyModel',
        updateIndex: false,
        addToProject: false,
        // Caller uses standard BCP-47 casing
        languages: ['en-US', 'de'],
        translations: [
          { language: 'en-US', text: 'Case test' },
          { language: 'de', text: 'Groß-Klein-Test' },
        ],
      }),
      ctx,
    );
    expect(result.isError).toBeFalsy();

    // Must write into the existing lowercase directory names, not create new mixed-case ones
    expect(writes.some(w => /[/\\]en-us[/\\]/.test(w.path))).toBe(true);
    expect(writes.some(w => /[/\\]de[/\\]/.test(w.path))).toBe(true);

    // Must NOT create a second en-US/ folder alongside en-us/
    expect(writes.some(w => /[/\\]en-US[/\\]/.test(w.path))).toBe(false);
  });

  it('defaults description to VS project name when no comment is provided', async () => {
    const fsMock = await import('fs');
    const writeCalls: string[] = [];
    (fsMock.promises.writeFile as any).mockImplementation(async (_p: string, content: string) => {
      writeCalls.push(content);
    });
    (fsMock.promises.readdir as any).mockResolvedValueOnce(['en-US']);
    (fsMock.promises.readFile as any).mockResolvedValueOnce('\uFEFF');
    // Provide a project path so the project name is extracted
    mockConfigMgr.getProjectPath.mockResolvedValueOnce('K:\\repos\\MySolution\\ContosoExt\\ContosoExt.rnrproj');

    const result = await createLabelTool(
      req('create_label', {
        labelId: 'TestDesc',
        labelFileId: 'MyModel',
        model: 'MyModel',
        updateIndex: false,
        translations: [{ language: 'en-US', text: 'Test label' }],
      }),
      ctx,
    );
    expect(result.isError).toBeFalsy();
    // The written content should contain the VS project name (not model) as comment
    const labelWrite = writeCalls.find(c => c.includes('TestDesc='));
    expect(labelWrite).toContain(' ;ContosoExt');
  });

  it('falls back to labelFileId when projectPath is null and no description', async () => {
    const fsMock = await import('fs');
    const writeCalls: string[] = [];
    (fsMock.promises.writeFile as any).mockImplementation(async (_p: string, content: string) => {
      writeCalls.push(content);
    });
    (fsMock.promises.readdir as any).mockResolvedValueOnce(['en-US']);
    (fsMock.promises.readFile as any).mockResolvedValueOnce('\uFEFF');
    // projectPath is null (default mock)

    const result = await createLabelTool(
      req('create_label', {
        labelId: 'TestDescFallback',
        labelFileId: 'BankLabels',
        model: 'MyModel',
        updateIndex: false,
        translations: [{ language: 'en-US', text: 'Fallback test' }],
      }),
      ctx,
    );
    expect(result.isError).toBeFalsy();
    // Should use labelFileId, not model name
    const labelWrite = writeCalls.find(c => c.includes('TestDescFallback='));
    expect(labelWrite).toContain(' ;BankLabels');
  });

  it('uses explicit description over model name default', async () => {
    const fsMock = await import('fs');
    const writeCalls: string[] = [];
    (fsMock.promises.writeFile as any).mockImplementation(async (_p: string, content: string) => {
      writeCalls.push(content);
    });
    (fsMock.promises.readdir as any).mockResolvedValueOnce(['en-US']);
    (fsMock.promises.readFile as any).mockResolvedValueOnce('\uFEFF');

    const result = await createLabelTool(
      req('create_label', {
        labelId: 'TestDesc2',
        labelFileId: 'MyModel',
        model: 'MyModel',
        description: 'Custom project description',
        updateIndex: false,
        translations: [{ language: 'en-US', text: 'Test label 2' }],
      }),
      ctx,
    );
    expect(result.isError).toBeFalsy();
    const labelWrite = writeCalls.find(c => c.includes('TestDesc2='));
    expect(labelWrite).toContain(' ;Custom project description');
  });

  it('per-translation comment takes priority over description', async () => {
    const fsMock = await import('fs');
    const writeCalls: string[] = [];
    (fsMock.promises.writeFile as any).mockImplementation(async (_p: string, content: string) => {
      writeCalls.push(content);
    });
    (fsMock.promises.readdir as any).mockResolvedValueOnce(['en-US']);
    (fsMock.promises.readFile as any).mockResolvedValueOnce('\uFEFF');

    const result = await createLabelTool(
      req('create_label', {
        labelId: 'TestDesc3',
        labelFileId: 'MyModel',
        model: 'MyModel',
        description: 'Should be overridden',
        updateIndex: false,
        translations: [{ language: 'en-US', text: 'Test label 3', comment: 'Explicit comment' }],
      }),
      ctx,
    );
    expect(result.isError).toBeFalsy();
    const labelWrite = writeCalls.find(c => c.includes('TestDesc3='));
    expect(labelWrite).toContain(' ;Explicit comment');
    expect(labelWrite).not.toContain('Should be overridden');
  });

  it('appends new label at end when sortLabels=false', async () => {
    const fsMock = await import('fs');
    const writeCalls: string[] = [];
    (fsMock.promises.writeFile as any).mockImplementation(async (_p: string, content: string) => {
      writeCalls.push(content);
    });
    (fsMock.promises.readdir as any).mockResolvedValueOnce(['en-US']);
    // Existing file has labels in non-alphabetical order: Zebra before Apple
    (fsMock.promises.readFile as any).mockResolvedValueOnce('\uFEFFZebraLabel=Zebra text\nAppleLabel=Apple text\n');

    const result = await createLabelTool(
      req('create_label', {
        labelId: 'MiddleLabel',
        labelFileId: 'MyModel',
        model: 'MyModel',
        updateIndex: false,
        sortLabels: false,
        translations: [{ language: 'en-US', text: 'Middle text' }],
      }),
      ctx,
    );
    expect(result.isError).toBeFalsy();
    const labelWrite = writeCalls.find(c => c.includes('MiddleLabel='));
    expect(labelWrite).toBeDefined();
    // With sortLabels=false, original order preserved: Zebra, Apple, then Middle appended
    const lines = labelWrite!.split('\n').filter(l => l.includes('='));
    expect(lines[0]).toContain('ZebraLabel=');
    expect(lines[1]).toContain('AppleLabel=');
    expect(lines[2]).toContain('MiddleLabel=');
  });

  it('sorts alphabetically by default (sortLabels not specified)', async () => {
    const fsMock = await import('fs');
    const writeCalls: string[] = [];
    (fsMock.promises.writeFile as any).mockImplementation(async (_p: string, content: string) => {
      writeCalls.push(content);
    });
    (fsMock.promises.readdir as any).mockResolvedValueOnce(['en-US']);
    // Existing file has labels in non-alphabetical order
    (fsMock.promises.readFile as any).mockResolvedValueOnce('\uFEFFZebraLabel=Zebra text\nAppleLabel=Apple text\n');

    const result = await createLabelTool(
      req('create_label', {
        labelId: 'MiddleLabel',
        labelFileId: 'MyModel',
        model: 'MyModel',
        updateIndex: false,
        translations: [{ language: 'en-US', text: 'Middle text' }],
      }),
      ctx,
    );
    expect(result.isError).toBeFalsy();
    const labelWrite = writeCalls.find(c => c.includes('MiddleLabel='));
    expect(labelWrite).toBeDefined();
    // Default: alphabetically sorted
    const lines = labelWrite!.split('\n').filter(l => l.includes('='));
    expect(lines[0]).toContain('AppleLabel=');
    expect(lines[1]).toContain('MiddleLabel=');
    expect(lines[2]).toContain('ZebraLabel=');
  });

  it('orders underscore after letters (case-insensitive ordinal, matching Visual Studio)', async () => {
    // Regression for the create_label sort-collation bug: a locale-aware comparer
    // (localeCompare 'en', sensitivity 'base') sorts '_' BEFORE letters, but Visual
    // Studio uses case-insensitive ordinal where '_' (0x5F) sorts AFTER A–Z. The
    // disagreement shuffles `word_`-prefixed IDs on every write → spurious git churn.
    // Empirically proven order in VS: Gx, px, _x (underscore last).
    const fsMock = await import('fs');
    const writeCalls: string[] = [];
    (fsMock.promises.writeFile as any).mockImplementation(async (_p: string, content: string) => {
      writeCalls.push(content);
    });
    (fsMock.promises.readdir as any).mockResolvedValueOnce(['en-US']);
    // Existing file holds the three probe labels in scrambled order.
    (fsMock.promises.readFile as any).mockResolvedValueOnce(
      '﻿Zmvnsorttest_x=underscore\nZmvnsorttestGx=upper G\nZmvnsorttestpx=lower p\n',
    );

    const result = await createLabelTool(
      req('create_label', {
        labelId: 'ZmvnsorttestAx',
        labelFileId: 'MyModel',
        model: 'MyModel',
        updateIndex: false,
        addToProject: false,
        translations: [{ language: 'en-US', text: 'added' }],
      }),
      ctx,
    );
    expect(result.isError).toBeFalsy();
    const labelWrite = writeCalls.find(c => c.includes('ZmvnsorttestGx='));
    expect(labelWrite).toBeDefined();
    const ids = labelWrite!
      .split('\n')
      .filter(l => l.includes('='))
      .map(l => l.split('=')[0].replace('﻿', ''));
    // Case-insensitive ordinal: Ax, Gx, px (G<P), then _x LAST ('_'=0x5F > letters).
    expect(ids).toEqual([
      'ZmvnsorttestAx',
      'ZmvnsorttestGx',
      'Zmvnsorttestpx',
      'Zmvnsorttest_x',
    ]);
  });

  it('respects LABEL_SORT_ORDER=append env var when sortLabels not specified', async () => {
    const fsMock = await import('fs');
    const writeCalls: string[] = [];
    (fsMock.promises.writeFile as any).mockImplementation(async (_p: string, content: string) => {
      writeCalls.push(content);
    });
    (fsMock.promises.readdir as any).mockResolvedValueOnce(['en-US']);
    (fsMock.promises.readFile as any).mockResolvedValueOnce('\uFEFFZebraLabel=Zebra text\nAppleLabel=Apple text\n');

    // Set env var
    const origEnv = process.env.LABEL_SORT_ORDER;
    process.env.LABEL_SORT_ORDER = 'append';
    try {
      const result = await createLabelTool(
        req('create_label', {
          labelId: 'MiddleLabel',
          labelFileId: 'MyModel',
          model: 'MyModel',
          updateIndex: false,
          translations: [{ language: 'en-US', text: 'Middle text' }],
        }),
        ctx,
      );
      expect(result.isError).toBeFalsy();
      const labelWrite = writeCalls.find(c => c.includes('MiddleLabel='));
      expect(labelWrite).toBeDefined();
      // Env says append: Zebra, Apple, Middle (not sorted)
      const lines = labelWrite!.split('\n').filter(l => l.includes('='));
      expect(lines[0]).toContain('ZebraLabel=');
      expect(lines[1]).toContain('AppleLabel=');
      expect(lines[2]).toContain('MiddleLabel=');
    } finally {
      if (origEnv === undefined) delete process.env.LABEL_SORT_ORDER;
      else process.env.LABEL_SORT_ORDER = origEnv;
    }
  });

  it('sortLabels=true overrides LABEL_SORT_ORDER=append env var', async () => {
    const fsMock = await import('fs');
    const writeCalls: string[] = [];
    (fsMock.promises.writeFile as any).mockImplementation(async (_p: string, content: string) => {
      writeCalls.push(content);
    });
    (fsMock.promises.readdir as any).mockResolvedValueOnce(['en-US']);
    (fsMock.promises.readFile as any).mockResolvedValueOnce('\uFEFFZebraLabel=Zebra text\nAppleLabel=Apple text\n');

    const origEnv = process.env.LABEL_SORT_ORDER;
    process.env.LABEL_SORT_ORDER = 'append';
    try {
      const result = await createLabelTool(
        req('create_label', {
          labelId: 'MiddleLabel',
          labelFileId: 'MyModel',
          model: 'MyModel',
          updateIndex: false,
          sortLabels: true,
          translations: [{ language: 'en-US', text: 'Middle text' }],
        }),
        ctx,
      );
      expect(result.isError).toBeFalsy();
      const labelWrite = writeCalls.find(c => c.includes('MiddleLabel='));
      expect(labelWrite).toBeDefined();
      // Explicit sortLabels=true wins: alphabetical
      const lines = labelWrite!.split('\n').filter(l => l.includes('='));
      expect(lines[0]).toContain('AppleLabel=');
      expect(lines[1]).toContain('MiddleLabel=');
      expect(lines[2]).toContain('ZebraLabel=');
    } finally {
      if (origEnv === undefined) delete process.env.LABEL_SORT_ORDER;
      else process.env.LABEL_SORT_ORDER = origEnv;
    }
  });

  it('preserves CRLF line endings when the original file uses CRLF', async () => {
    const fsMock = await import('fs');
    const writeCalls: string[] = [];
    (fsMock.promises.writeFile as any).mockImplementation(async (_p: string, content: string) => {
      writeCalls.push(content);
    });
    (fsMock.promises.readdir as any).mockResolvedValueOnce(['en-US']);
    // Existing file uses CRLF (Windows / TFVC default for D365FO label files)
    (fsMock.promises.readFile as any).mockResolvedValueOnce(
      '﻿AppleLabel=Apple text\r\nZebraLabel=Zebra text\r\n',
    );

    const result = await createLabelTool(
      req('create_label', {
        labelId: 'MiddleLabel',
        labelFileId: 'MyModel',
        model: 'MyModel',
        updateIndex: false,
        translations: [{ language: 'en-US', text: 'Middle text' }],
      }),
      ctx,
    );
    expect(result.isError).toBeFalsy();
    const labelWrite = writeCalls.find(c => c.includes('MiddleLabel='));
    expect(labelWrite).toBeDefined();
    // The written file MUST keep CRLF — switching to LF makes every line look modified in VCS diffs.
    expect(labelWrite).toContain('\r\n');
    expect(labelWrite).toContain('AppleLabel=Apple text\r\n');
    expect(labelWrite).toContain('MiddleLabel=Middle text\r\n');
    // And it must not introduce bare LF (i.e. every LF should be preceded by CR)
    const bareLfMatches = labelWrite!.match(/(?<!\r)\n/g);
    expect(bareLfMatches).toBeNull();
  });

  it('preserves LF line endings when the original file uses LF', async () => {
    const fsMock = await import('fs');
    const writeCalls: string[] = [];
    (fsMock.promises.writeFile as any).mockImplementation(async (_p: string, content: string) => {
      writeCalls.push(content);
    });
    (fsMock.promises.readdir as any).mockResolvedValueOnce(['en-US']);
    (fsMock.promises.readFile as any).mockResolvedValueOnce(
      '﻿AppleLabel=Apple text\nZebraLabel=Zebra text\n',
    );

    const result = await createLabelTool(
      req('create_label', {
        labelId: 'MiddleLabel',
        labelFileId: 'MyModel',
        model: 'MyModel',
        updateIndex: false,
        translations: [{ language: 'en-US', text: 'Middle text' }],
      }),
      ctx,
    );
    expect(result.isError).toBeFalsy();
    const labelWrite = writeCalls.find(c => c.includes('MiddleLabel='));
    expect(labelWrite).toBeDefined();
    expect(labelWrite).not.toContain('\r\n');
    expect(labelWrite).toContain('MiddleLabel=Middle text\n');
  });

  it('defaults to CRLF for a brand-new label file (no existing content)', async () => {
    const fsMock = await import('fs');
    const writeCalls: Array<{ path: string; content: string }> = [];
    (fsMock.promises.writeFile as any).mockImplementation(async (p: string, content: string) => {
      writeCalls.push({ path: p, content });
    });
    // No existing language folders — triggers the createLabelFileIfMissing path
    (fsMock.promises.readdir as any).mockResolvedValueOnce([]);
    // readFile is never called when the file is brand-new; if it is, return empty
    (fsMock.promises.readFile as any).mockResolvedValue('');

    const result = await createLabelTool(
      req('create_label', {
        labelId: 'BrandNew',
        labelFileId: 'MyModel',
        model: 'MyModel',
        createLabelFileIfMissing: true,
        updateIndex: false,
        translations: [{ language: 'en-US', text: 'Brand new label' }],
      }),
      ctx,
    );
    expect(result.isError).toBeFalsy();
    const labelWrite = writeCalls.find(c => c.content.includes('BrandNew='));
    expect(labelWrite).toBeDefined();
    // New D365FO label files default to CRLF (Windows-native, matches TFVC defaults)
    expect(labelWrite!.content).toContain('BrandNew=Brand new label\r\n');
  });
});

// ─── rename_label ────────────────────────────────────────────────────────────

describe('rename_label', () => {
  let ctx: XppServerContext;

  beforeEach(() => { ctx = buildContext(); });

  it('performs a dry-run rename without writing files', async () => {
    // Provide a label file with the old label so the rename tool can find it
    const fsMock = await import('fs');
    (fsMock.promises.readdir as any).mockResolvedValueOnce(['en-US']);
    (fsMock.promises.readFile as any).mockResolvedValueOnce('\uFEFFOldFeatureName=Some text\n');

    (ctx.symbolIndex.searchLabels as any).mockReturnValue([
      makeLabelResult({ labelId: 'OldFeatureName' }),
    ]);

    const result = await renameLabelTool(
      req('rename_label', {
        oldLabelId: 'OldFeatureName',
        newLabelId: 'NewFeatureName',
        labelFileId: 'MyModel',
        model: 'MyModel',
        dryRun: true,
      }),
      ctx,
    );
    expect(result.isError).toBeFalsy();
    expect(result.content[0].text).toMatch(/dry.?run|preview|would rename/i);
  });

  it('returns error when oldLabelId does not exist', async () => {
    (ctx.symbolIndex.searchLabels as any).mockReturnValue([]);
    (ctx.symbolIndex.getLabelById as any).mockReturnValue([]);

    const result = await renameLabelTool(
      req('rename_label', {
        oldLabelId: 'NoSuchLabel',
        newLabelId: 'NewName',
        labelFileId: 'MyModel',
        model: 'MyModel',
      }),
      ctx,
    );
    expect(result.content[0].text).toMatch(/not found|does not exist|no.*label/i);
  });

  it('returns error when required fields are missing', async () => {
    const result = await renameLabelTool(req('rename_label', { oldLabelId: 'Foo' }), ctx);
    expect(result.isError).toBe(true);
  });

  it('refuses to operate on a label file EXTENSION', async () => {
    const fsMock = await import('fs');
    (fsMock.promises.writeFile as any).mockClear();

    const result = await renameLabelTool(
      req('rename_label', {
        oldLabelId: 'OldName',
        newLabelId: 'NewName',
        labelFileId: 'BaseLabels_Extension',
        model: 'MyModel',
      }),
      ctx,
    );
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/extension/i);
    expect((fsMock.promises.writeFile as any)).not.toHaveBeenCalled();
  });

  // A file without a BOM: its first line starts neither with "\n" nor with the
  // BOM, which is all the existence and collision checks used to look for.
  it('refuses to rename onto an ID declared on the first line of a file without a BOM', async () => {
    const fsMock = await import('fs');
    (fsMock.promises.writeFile as any).mockClear();
    (fsMock.promises.readdir as any).mockResolvedValueOnce(['en-US']);
    (fsMock.promises.readFile as any).mockResolvedValue('NewFeatureName=Already here\r\nOldFeatureName=Some text\r\n');

    const result = await renameLabelTool(
      req('rename_label', {
        oldLabelId: 'OldFeatureName',
        newLabelId: 'NewFeatureName',
        labelFileId: 'MyModel',
        model: 'MyModel',
        updateIndex: false,
      }),
      ctx,
    );

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('"NewFeatureName" already exists');
    expect(fsMock.promises.writeFile as any).not.toHaveBeenCalled();
  });

  it('renames an ID declared on the first line of a file without a BOM, and adds no BOM', async () => {
    const fsMock = await import('fs');
    const writeCalls: Array<{ path: string; content: string }> = [];
    (fsMock.promises.writeFile as any).mockImplementation(async (p: string, content: string) => {
      writeCalls.push({ path: p, content });
    });
    (fsMock.promises.readdir as any).mockResolvedValueOnce(['en-US']);
    (fsMock.promises.readFile as any).mockResolvedValue('OldFeatureName=Some text\r\n ;A comment\r\nZebraLabel=Zebra text\r\n');

    const result = await renameLabelTool(
      req('rename_label', {
        oldLabelId: 'OldFeatureName',
        newLabelId: 'NewFeatureName',
        labelFileId: 'MyModel',
        model: 'MyModel',
        updateIndex: false,
      }),
      ctx,
    );

    if (result.isError) throw new Error(`rename_label failed: ${result.content[0].text}`);
    const labelWrite = writeCalls.find(c => writeTargets(c.path, '.label.txt'));
    expect(labelWrite!.content).toBe('NewFeatureName=Some text\r\n ;A comment\r\nZebraLabel=Zebra text\r\n');
  });

  it('preserves CRLF line endings when renaming inside a CRLF .label.txt', async () => {
    const fsMock = await import('fs');
    const writeCalls: Array<{ path: string; content: string }> = [];
    (fsMock.promises.writeFile as any).mockImplementation(async (p: string, content: string) => {
      writeCalls.push({ path: p, content });
    });
    // First readdir call returns the language list; later collectFiles calls fall
    // back to the default [] mock so the subsequent .xpp/.xml scan finds nothing.
    (fsMock.promises.readdir as any).mockResolvedValueOnce(['en-US']);
    // CRLF source file with the label to rename plus a couple of siblings.
    // The rename tool reads the file three times (existence check, duplicate
    // check, and the actual rewrite), so use mockResolvedValue.
    (fsMock.promises.readFile as any).mockResolvedValue(
      '﻿AppleLabel=Apple text\r\nOldFeatureName=Some text\r\nZebraLabel=Zebra text\r\n',
    );

    (ctx.symbolIndex.searchLabels as any).mockReturnValue([
      makeLabelResult({ labelId: 'OldFeatureName' }),
    ]);

    const result = await renameLabelTool(
      req('rename_label', {
        oldLabelId: 'OldFeatureName',
        newLabelId: 'NewFeatureName',
        labelFileId: 'MyModel',
        model: 'MyModel',
        updateIndex: false,
      }),
      ctx,
    );
    if (result.isError) throw new Error(`rename_label failed: ${result.content[0].text}`);
    expect(result.isError).toBeFalsy();
    const labelWrite = writeCalls.find(c => writeTargets(c.path, '.label.txt'));
    expect(labelWrite).toBeDefined();
    // Renamed line must use CRLF, and surrounding lines must not be silently downgraded to LF
    expect(labelWrite!.content).toContain('NewFeatureName=Some text\r\n');
    expect(labelWrite!.content).toContain('AppleLabel=Apple text\r\n');
    const bareLfMatches = labelWrite!.content.match(/(?<!\r)\n/g);
    expect(bareLfMatches).toBeNull();
  });

  it('preserves LF line endings when renaming inside a LF .label.txt', async () => {
    const fsMock = await import('fs');
    const writeCalls: Array<{ path: string; content: string }> = [];
    (fsMock.promises.writeFile as any).mockImplementation(async (p: string, content: string) => {
      writeCalls.push({ path: p, content });
    });
    (fsMock.promises.readdir as any).mockResolvedValueOnce(['en-US']);
    // LF source file — e.g. a repo checked out on Linux or with core.autocrlf=false.
    (fsMock.promises.readFile as any).mockResolvedValue(
      '\uFEFFAppleLabel=Apple text\nOldFeatureName=Some text\nZebraLabel=Zebra text\n',
    );

    (ctx.symbolIndex.searchLabels as any).mockReturnValue([
      makeLabelResult({ labelId: 'OldFeatureName' }),
    ]);

    const result = await renameLabelTool(
      req('rename_label', {
        oldLabelId: 'OldFeatureName',
        newLabelId: 'NewFeatureName',
        labelFileId: 'MyModel',
        model: 'MyModel',
        updateIndex: false,
      }),
      ctx,
    );
    if (result.isError) throw new Error(`rename_label failed: ${result.content[0].text}`);
    expect(result.isError).toBeFalsy();
    const labelWrite = writeCalls.find(c => writeTargets(c.path, '.label.txt'));
    expect(labelWrite).toBeDefined();
    // Renamed line must keep LF — tool must not upgrade a LF file to CRLF.
    expect(labelWrite!.content).toContain('NewFeatureName=Some text\n');
    expect(labelWrite!.content).toContain('AppleLabel=Apple text\n');
    // No CRLF sequences must be present — file must stay pure LF.
    expect(labelWrite!.content).not.toContain('\r\n');
  });

  describe('cross-model guard', () => {
    afterEach(() => {
      delete process.env.D365FO_CROSS_MODEL_WRITE_MODELS;
      delete process.env.D365FO_ALLOW_CROSS_MODEL_WRITE;
    });

    // labels(create) refused a label in another model's file, while a rename of a
    // label in that same file went through and rewrote it.
    it.each([false, true])('refuses a rename in another model\'s label file (dryRun=%s)', async (dryRun) => {
      const fsMock = await import('fs');
      (fsMock.promises.writeFile as any).mockClear();
      (fsMock.promises.readdir as any).mockClear();

      const result = await renameLabelTool(
        req('rename_label', {
          oldLabelId: 'OldName',
          newLabelId: 'NewName',
          labelFileId: 'ForeignLabels',
          model: 'ForeignModel',
          dryRun,
        }),
        ctx,
      );

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('Refusing to modify "@ForeignLabels:OldName" in model "ForeignModel"');
      expect(result.content[0].text).toContain('targets model "MyModel"');
      expect(fsMock.promises.readdir as any).not.toHaveBeenCalled();
      expect(fsMock.promises.writeFile as any).not.toHaveBeenCalled();
    });

    // The label-file check covered only the label file. A rename of the
    // workspace's own label with searchPaths pointed at another model rewrote
    // that model's objects — and the result told the caller to add searchPaths.
    describe('references found through searchPaths', () => {
      const root = 'K:\\PackagesLocalDirectory';
      const dirent = (name: string, dir: boolean) => ({ name, isDirectory: () => dir, isFile: () => !dir });
      const serve = (searchModel: string) => {
        const searchDir = path.join(root, searchModel, searchModel);
        (fsMock().readdir as any).mockImplementation(async (dir: string, opts?: any) => {
          if (!opts) return ['en-US'];
          if (dir === searchDir) return [dirent('AxClass', true)];
          if (dir === path.join(searchDir, 'AxClass')) return [dirent('Foo.xml', false)];
          return [];
        });
        (fsMock().readFile as any).mockImplementation(async (file: string) =>
          file.endsWith('.label.txt') ? '\uFEFFOldName=Old text\r\n' : '<Label>@MyModel:OldName</Label>');
        return searchDir;
      };
      let fsPromises: any;
      const fsMock = () => fsPromises;
      beforeEach(async () => {
        fsPromises = (await import('fs')).promises;
        (fsPromises.writeFile as any).mockClear();
      });
      afterEach(() => {
        (fsPromises.readdir as any).mockReset().mockImplementation(async () => []);
        (fsPromises.readFile as any).mockReset().mockImplementation(async () => '; Label file\nMyExistingLabel=Existing label text\n');
      });

      it.each([false, true])('refuses the whole rename when one lies in another model (dryRun=%s)', async (dryRun) => {
        const searchDir = serve('ForeignModel');
        const result = await renameLabelTool(
          req('rename_label', {
            oldLabelId: 'OldName', newLabelId: 'NewName', labelFileId: 'MyModel', model: 'MyModel',
            searchPaths: [searchDir], updateIndex: false, dryRun,
          }),
          ctx,
        );
        expect(result.isError).toBe(true);
        expect(result.content[0].text).toContain('Refusing to rename "@MyModel:OldName"');
        expect(result.content[0].text).toContain('in model "ForeignModel"');
        // Not even the label file: half a rename leaves references to a missing ID.
        expect(fsPromises.writeFile).not.toHaveBeenCalled();
      });

      it('refuses a reference outside every package root', async () => {
        (fsPromises.readdir as any).mockImplementation(async (dir: string, opts?: any) => {
          if (!opts) return ['en-US'];
          if (dir === 'D:\\elsewhere') return [dirent('Foo.xml', false)];
          return [];
        });
        (fsPromises.readFile as any).mockImplementation(async (file: string) =>
          file.endsWith('.label.txt') ? '\uFEFFOldName=Old text\r\n' : '<Label>@MyModel:OldName</Label>');
        const result = await renameLabelTool(
          req('rename_label', {
            oldLabelId: 'OldName', newLabelId: 'NewName', labelFileId: 'MyModel', model: 'MyModel',
            searchPaths: ['D:\\elsewhere'], updateIndex: false,
          }),
          ctx,
        );
        expect(result.isError).toBe(true);
        expect(result.content[0].text).toContain('outside the configured package roots');
        expect(fsPromises.writeFile).not.toHaveBeenCalled();
      });

      it('rewrites a reference in the workspace model reached through searchPaths', async () => {
        const searchDir = serve('MyModel');
        const result = await renameLabelTool(
          req('rename_label', {
            oldLabelId: 'OldName', newLabelId: 'NewName', labelFileId: 'MyModel', model: 'MyModel',
            searchPaths: [searchDir], updateIndex: false,
          }),
          ctx,
        );
        if (result.isError) throw new Error(result.content[0].text);
        // Model dir and searchPath are the same directory: one file, rewritten once.
        const xmlWrites = (fsPromises.writeFile as any).mock.calls.filter((c: any[]) => writeTargets(c[0], 'Foo.xml'));
        expect(xmlWrites).toHaveLength(1);
        expect(xmlWrites[0][1]).toBe('<Label>@MyModel:NewName</Label>');
      });
    });

    it('lets the blanket switch allow it, and says so on the result', async () => {
      process.env.D365FO_ALLOW_CROSS_MODEL_WRITE = 'true';
      const fsMock = await import('fs');
      (fsMock.promises.readdir as any).mockResolvedValueOnce(['en-US']);
      (fsMock.promises.readFile as any).mockResolvedValue('﻿OldName=Old text\r\n');

      const result = await renameLabelTool(
        req('rename_label', {
          oldLabelId: 'OldName',
          newLabelId: 'NewName',
          labelFileId: 'ForeignLabels',
          model: 'ForeignModel',
          dryRun: true,
        }),
        ctx,
      );

      expect(result.isError).toBeFalsy();
      expect(result.content[0].text).toContain('DRY RUN');
      expect(result.content[0].text).toContain('ForeignModel');
      expect(result.content[0].text).toContain('D365FO_ALLOW_CROSS_MODEL_WRITE=true');
      // A dry run wrote nothing, so the notice must not report a write.
      expect(result.content[0].text).toContain('would be modified');
      expect(result.content[0].text).not.toContain('was modified');
    });
  });
});

describe('labels dispatcher: action aliases + errors', () => {
  let ctx: XppServerContext;
  beforeEach(() => { ctx = buildContext(); });

  it('redirects create-label-file to the auto-create-on-first-label flow', async () => {
    const r: any = await labelsTool(
      { method: 'tools/call', params: { name: 'labels', arguments: { action: 'create-label-file', model: 'MyModel' } } } as CallToolRequest,
      ctx,
    );
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain('createLabelFileIfMissing');
  });

  it('rejects an unknown action and lists the valid ones', async () => {
    const r: any = await labelsTool(
      { method: 'tools/call', params: { name: 'labels', arguments: { action: 'frobnicate' } } } as CallToolRequest,
      ctx,
    );
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain('search, info, list, create, update, rename, delete');
  });

  // A model whose en-US label file already contains MyExistingLabel.
  const seedExistingLabel = async () => {
    const fsMock = await import('fs');
    (fsMock.promises.readFile as any).mockImplementation(
      async () => '; Label file\nMyExistingLabel=Existing label text\n',
    );
    (fsMock.promises.readdir as any).mockImplementation(async () => ['en-US']);
  };

  it('action="update" overwrites the text of an existing label', async () => {
    await seedExistingLabel();
    (ctx.symbolIndex.getLabelById as any).mockReturnValue([]);
    const r: any = await labelsTool(
      { method: 'tools/call', params: { name: 'labels', arguments: {
        action: 'update',
        labelId: 'MyExistingLabel',
        labelFileId: 'MyModel',
        model: 'MyModel',
        updateIndex: false,
        translations: [{ language: 'en-US', text: 'Corrected text' }],
      } } } as CallToolRequest,
      ctx,
    );
    expect(r.isError).toBeFalsy();
    expect(r.content[0].text).toMatch(/updated successfully/i);
  });

  it('action="create" refuses to overwrite an existing label', async () => {
    await seedExistingLabel();
    (ctx.symbolIndex.getLabelById as any).mockReturnValue([]);
    const r: any = await labelsTool(
      { method: 'tools/call', params: { name: 'labels', arguments: {
        action: 'create',
        labelId: 'MyExistingLabel',
        labelFileId: 'MyModel',
        model: 'MyModel',
        updateIndex: false,
        translations: [{ language: 'en-US', text: 'Different text' }],
      } } } as CallToolRequest,
      ctx,
    );
    expect(r.content[0].text).toMatch(/already exists|No label text changes/i);
  });

  // ── createIfMissing (audit §3 item 10) ────────────────────────────────────
  // The published contract mandated labels(action="search") before every create,
  // so the common "make sure this label exists" intent cost two round trips. The
  // flag collapses it to one without ever overwriting.

  it('createIfMissing reports an existing label as reusable instead of "nothing written"', async () => {
    await seedExistingLabel();
    (ctx.symbolIndex.getLabelById as any).mockReturnValue([]);
    const r: any = await labelsTool(
      { method: 'tools/call', params: { name: 'labels', arguments: {
        action: 'create',
        labelId: 'MyExistingLabel',
        labelFileId: 'MyModel',
        model: 'MyModel',
        updateIndex: false,
        createIfMissing: true,
        translations: [{ language: 'en-US', text: 'Different text' }],
      } } } as CallToolRequest,
      ctx,
    );
    expect(r.isError).toBeFalsy();
    expect(r.content[0].text).toContain('✅');
    expect(r.content[0].text).toContain('reusing it');
    // Must hand back the reference, or the caller still needs a second call.
    expect(r.content[0].text).toContain('@MyModel:MyExistingLabel');
    expect(r.content[0].text).toContain('literalStr("@MyModel:MyExistingLabel")');
  });

  it('createIfMissing never overwrites — the existing text survives and update is named', async () => {
    await seedExistingLabel();
    const fsMock = await import('fs');
    (fsMock.promises.writeFile as any).mockClear();
    (ctx.symbolIndex.getLabelById as any).mockReturnValue([]);
    const r: any = await labelsTool(
      { method: 'tools/call', params: { name: 'labels', arguments: {
        action: 'create',
        labelId: 'MyExistingLabel',
        labelFileId: 'MyModel',
        model: 'MyModel',
        updateIndex: false,
        createIfMissing: true,
        translations: [{ language: 'en-US', text: 'Different text' }],
      } } } as CallToolRequest,
      ctx,
    );
    // No .label.txt write at all — the whole point of "reuse, don't clobber".
    const wrotelabelTxt = (fsMock.promises.writeFile as any).mock.calls
      .some((c: any[]) => String(c[0]).endsWith('.label.txt'));
    expect(wrotelabelTxt).toBe(false);
    expect(r.content[0].text).toContain('Existing text was NOT changed');
    expect(r.content[0].text).toContain('action="update"');
  });

  it('createIfMissing defaults off — the fail-if-exists report is unchanged', async () => {
    await seedExistingLabel();
    (ctx.symbolIndex.getLabelById as any).mockReturnValue([]);
    const r: any = await labelsTool(
      { method: 'tools/call', params: { name: 'labels', arguments: {
        action: 'create',
        labelId: 'MyExistingLabel',
        labelFileId: 'MyModel',
        model: 'MyModel',
        updateIndex: false,
        translations: [{ language: 'en-US', text: 'Different text' }],
      } } } as CallToolRequest,
      ctx,
    );
    expect(r.content[0].text).toContain('No label text changes were made');
    expect(r.content[0].text).not.toContain('reusing it');
  });

  it('createIfMissing still CREATES when the label is absent', async () => {
    const fsMock = await import('fs');
    (fsMock.promises.readFile as any).mockImplementation(async () => '; Label file\nSomethingElse=x\n');
    (fsMock.promises.readdir as any).mockImplementation(async () => ['en-US']);
    (ctx.symbolIndex.getLabelById as any).mockReturnValue([]);
    const r: any = await labelsTool(
      { method: 'tools/call', params: { name: 'labels', arguments: {
        action: 'create',
        labelId: 'BrandNewLabel',
        labelFileId: 'MyModel',
        model: 'MyModel',
        updateIndex: false,
        createIfMissing: true,
        translations: [{ language: 'en-US', text: 'Brand new' }],
      } } } as CallToolRequest,
      ctx,
    );
    expect(r.isError).toBeFalsy();
    expect(r.content[0].text).toMatch(/created successfully/i);
  });

  it('accepts createIfMissing nested in `params` like the other write plumbing', async () => {
    await seedExistingLabel();
    (ctx.symbolIndex.getLabelById as any).mockReturnValue([]);
    const r: any = await labelsTool(
      { method: 'tools/call', params: { name: 'labels', arguments: {
        action: 'create',
        labelId: 'MyExistingLabel',
        labelFileId: 'MyModel',
        model: 'MyModel',
        translations: [{ language: 'en-US', text: 'Different text' }],
        params: { createIfMissing: true, updateIndex: false },
      } } } as CallToolRequest,
      ctx,
    );
    expect(r.content[0].text).toContain('reusing it');
  });

  it('names the missing field when create/update args are incomplete', async () => {
    const r: any = await labelsTool(
      { method: 'tools/call', params: { name: 'labels', arguments: { action: 'create', labelId: 'Foo' } } } as CallToolRequest,
      ctx,
    );
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toMatch(/invalid arguments/i);
    expect(r.content[0].text).toContain('labelFileId');
  });

  it('accepts action="list" (a real action now, no longer an alias of info)', async () => {
    // "list" dispatches to list_labels; it must pass
    // argument validation instead of failing it.
    let r: any;
    try {
      r = await labelsTool(
        { method: 'tools/call', params: { name: 'labels', arguments: { action: 'list', model: 'MyModel' } } } as CallToolRequest,
        ctx,
      );
    } catch {
      // A downstream sub-tool error is fine here — it means the alias was accepted
      // and we got past argument validation, which is what this test asserts.
      return;
    }
    expect(r.content?.[0]?.text ?? '').not.toContain('invalid arguments');
    // Without labelFileId it explains how to list label files instead of a raw schema error.
    expect(r.content?.[0]?.text ?? '').toContain('action="info"');
  });

  it('aliases search param searchText → query (does not fail as missing query)', async () => {
    const r: any = await labelsTool(
      { method: 'tools/call', params: { name: 'labels', arguments: { action: 'search', searchText: 'customer' } } } as CallToolRequest,
      ctx,
    );
    // searchText is mapped to query, so the search runs instead of failing validation.
    // Matched against the shapes a zod failure actually takes, not the bare words
    // "missing"/"required" anywhere in the reply: the no-hit advice now names
    // `createIfMissing` (the one call that replaces search-then-create), and the
    // old broad regex read that as a validation error.
    const text = r.content?.[0]?.text ?? '';
    expect(text).not.toMatch(/expected string, received undefined/i);
    expect(text).not.toContain('invalid arguments');
    expect(text).not.toMatch(/\bquery\b[^\n]*\bis required\b/i);
  });
});

// ─── labels(action="delete-file") ────────────────────────────────────────────

describe('labels(action="delete-file")', () => {
  let ctx: XppServerContext;

  beforeEach(async () => {
    ctx = buildContext();
    // Without this the test model counts as a standard one, which delete-file refuses.
    vi.stubEnv('D365FO_MODEL_NAME', 'MyModel');
    const fsMock = await import('fs');
    // Default: AxLabelFile dir with one XML descriptor and one language folder
    (fsMock.promises.readdir as any).mockImplementation(async (p: string, _opts?: any) => {
      if (typeof p === 'string' && p.endsWith('AxLabelFile')) {
        return [{ isFile: () => true, name: 'MyModel_en-US.xml' }];
      }
      if (typeof p === 'string' && p.endsWith('LabelResources')) {
        return ['en-US'];
      }
      if (typeof p === 'string' && /LabelResources[/\\]en-US$/.test(p)) {
        return ['MyModel.en-US.label.txt'];
      }
      return [];
    });
    // Default: label file is EMPTY (no label entries) → delete is safe by default
    (fsMock.promises.readFile as any).mockImplementation(async () => '﻿');
    (fsMock.promises.rm as any).mockImplementation(async () => {});
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    const fsMock = await import('fs');
    (fsMock.promises.readFile as any).mockImplementation(async () => '; Label file\nMyExistingLabel=Existing label text\n');
    (fsMock.promises.writeFile as any).mockImplementation(async () => {});
    (fsMock.promises.mkdir as any).mockImplementation(async () => {});
    (fsMock.promises.access as any).mockImplementation(async () => {});
    (fsMock.promises.readdir as any).mockImplementation(async () => []);
    (fsMock.promises.rm as any).mockImplementation(async () => {});
  });

  it('deletes XML descriptor and .label.txt when file is empty', async () => {
    const fsMock = await import('fs');
    const deleted: string[] = [];
    (fsMock.promises.rm as any).mockImplementation(async (p: string) => { deleted.push(p); });

    const r = await labelsTool(
      { method: 'tools/call', params: { name: 'labels', arguments: {
        action: 'delete-file',
        labelFileId: 'MyModel',
        model: 'MyModel',
        updateIndex: false,
        removeFromProject: false,
      } } } as CallToolRequest,
      ctx,
    );

    expect(r.isError).toBeFalsy();
    expect(r.content[0].text).toContain('✅ Label file "MyModel" deleted');
    expect(deleted.some(p => p.endsWith('MyModel_en-US.xml'))).toBe(true);
    expect(deleted.some(p => p.endsWith('MyModel.en-US.label.txt'))).toBe(true);
  });

  it('refuses to delete when labels remain and force is not set', async () => {
    const fsMock = await import('fs');
    // Label file with one entry
    (fsMock.promises.readFile as any).mockImplementation(async () => '﻿EquipmentName=Equipment name\n');

    const r = await labelsTool(
      { method: 'tools/call', params: { name: 'labels', arguments: {
        action: 'delete-file',
        labelFileId: 'MyModel',
        model: 'MyModel',
        updateIndex: false,
        removeFromProject: false,
      } } } as CallToolRequest,
      ctx,
    );

    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain('⛔ Refusing');
    expect(r.content[0].text).toContain('1 label(s)');
    expect(r.content[0].text).toContain('force=true');
    // Must not have deleted anything
    expect((fsMock.promises.rm as any)).not.toHaveBeenCalled();
  });

  it('deletes with force=true even when labels remain', async () => {
    const fsMock = await import('fs');
    (fsMock.promises.readFile as any).mockImplementation(async () => '﻿EquipmentName=Equipment name\n');
    const deleted: string[] = [];
    (fsMock.promises.rm as any).mockImplementation(async (p: string) => { deleted.push(p); });

    const r = await labelsTool(
      { method: 'tools/call', params: { name: 'labels', arguments: {
        action: 'delete-file',
        labelFileId: 'MyModel',
        model: 'MyModel',
        updateIndex: false,
        removeFromProject: false,
        force: true,
      } } } as CallToolRequest,
      ctx,
    );

    expect(r.isError).toBeFalsy();
    expect(r.content[0].text).toContain('✅ Label file "MyModel" deleted');
    expect(r.content[0].text).toContain('1 label(s) discarded');
    expect(deleted.length).toBeGreaterThan(0);
  });

  it('reports not-found when label file does not exist', async () => {
    const fsMock = await import('fs');
    // No XML descriptors and no .label.txt files
    (fsMock.promises.readdir as any).mockImplementation(async () => { throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); });

    const r = await labelsTool(
      { method: 'tools/call', params: { name: 'labels', arguments: {
        action: 'delete-file',
        labelFileId: 'MyModel',
        model: 'MyModel',
        updateIndex: false,
        removeFromProject: false,
      } } } as CallToolRequest,
      ctx,
    );

    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain('not found');
  });

  it('dry-run reports files that would be deleted without touching disk', async () => {
    const fsMock = await import('fs');
    const r = await labelsTool(
      { method: 'tools/call', params: { name: 'labels', arguments: {
        action: 'delete-file',
        labelFileId: 'MyModel',
        model: 'MyModel',
        updateIndex: false,
        removeFromProject: false,
        dryRun: true,
      } } } as CallToolRequest,
      ctx,
    );

    expect(r.isError).toBeFalsy();
    expect(r.content[0].text).toContain('DRY RUN');
    expect(r.content[0].text).toContain('MyModel_en-US.xml');
    expect(r.content[0].text).toContain('MyModel.en-US.label.txt');
    expect((fsMock.promises.rm as any)).not.toHaveBeenCalled();
  });

  it('accepts action alias "delete-label-file"', async () => {
    const fsMock = await import('fs');
    (fsMock.promises.rm as any).mockImplementation(async () => {});

    const r = await labelsTool(
      { method: 'tools/call', params: { name: 'labels', arguments: {
        action: 'delete-label-file',
        labelFileId: 'MyModel',
        model: 'MyModel',
        updateIndex: false,
        removeFromProject: false,
      } } } as CallToolRequest,
      ctx,
    );

    expect(r.isError).toBeFalsy();
    expect(r.content[0].text).toContain('✅');
  });
  it('removes from single project when getProjectsForModel returns one path', async () => {
    const fsMock = await import('fs');
    (fsMock.promises.rm as any).mockImplementation(async () => {});
    mockRemoveLabelFromProject.mockClear();
    (mockConfigMgr.getProjectsForModel as any).mockReturnValueOnce(['K:\\proj\\MyModel.rnrproj']);

    const r = await labelsTool(
      { method: 'tools/call', params: { name: 'labels', arguments: {
        action: 'delete-file',
        labelFileId: 'MyModel',
        model: 'MyModel',
        updateIndex: false,
      } } } as CallToolRequest,
      ctx,
    );

    expect(r.isError).toBeFalsy();
    expect(mockRemoveLabelFromProject).toHaveBeenCalledTimes(1);
    expect(mockRemoveLabelFromProject).toHaveBeenCalledWith('K:\\proj\\MyModel.rnrproj', 'MyModel');
    expect(r.content[0].text).toContain('Removed from VS project');
  });

  it('removes from all projects when getProjectsForModel returns multiple paths', async () => {
    const fsMock = await import('fs');
    (fsMock.promises.rm as any).mockImplementation(async () => {});
    mockRemoveLabelFromProject.mockClear();
    (mockConfigMgr.getProjectsForModel as any).mockReturnValueOnce([
      'K:\\proj\\C-001-FeatureA\\C-001-FeatureA.rnrproj',
      'K:\\proj\\C-002-FeatureB\\C-002-FeatureB.rnrproj',
    ]);

    const r = await labelsTool(
      { method: 'tools/call', params: { name: 'labels', arguments: {
        action: 'delete-file',
        labelFileId: 'MyModel',
        model: 'MyModel',
        updateIndex: false,
      } } } as CallToolRequest,
      ctx,
    );

    expect(r.isError).toBeFalsy();
    expect(mockRemoveLabelFromProject).toHaveBeenCalledTimes(2);
    expect(mockRemoveLabelFromProject).toHaveBeenCalledWith('K:\\proj\\C-001-FeatureA\\C-001-FeatureA.rnrproj', 'MyModel');
    expect(mockRemoveLabelFromProject).toHaveBeenCalledWith('K:\\proj\\C-002-FeatureB\\C-002-FeatureB.rnrproj', 'MyModel');
    expect(r.content[0].text).toContain('Removed from VS project');
  });

  const call = (args: Record<string, unknown>) => labelsTool(
    { method: 'tools/call', params: { name: 'labels', arguments: {
      action: 'delete-file', labelFileId: 'MyModel', model: 'MyModel', updateIndex: false, removeFromProject: false, ...args,
    } } } as CallToolRequest,
    ctx,
  );

  it('leaves the descriptors of a sibling label file whose id starts with this one', async () => {
    const fsMock = await import('fs');
    const previous = (fsMock.promises.readdir as any).getMockImplementation();
    (fsMock.promises.readdir as any).mockImplementation(async (p: string, opts?: any) =>
      p.endsWith('AxLabelFile')
        ? ['MyModel_en-US.xml', 'MyModel_Other_en-US.xml'].map(name => ({ isFile: () => true, name }))
        : previous(p, opts));
    const deleted: string[] = [];
    (fsMock.promises.rm as any).mockImplementation(async (p: string) => { deleted.push(p); });

    const r = await call({});

    expect(r.isError).toBeFalsy();
    expect(deleted.some(p => p.endsWith('MyModel_en-US.xml'))).toBe(true);
    expect(deleted.some(p => p.includes('MyModel_Other'))).toBe(false);
  });

  it.each([
    ['a standard Microsoft model', { model: 'ApplicationSuite', force: true }],
    ['a model name that climbs out of the package root', { model: '..', force: true }],
    ['a label file id with a path in it', { labelFileId: '..\\..\\x', force: true }],
  ])('refuses %s and deletes nothing', async (_name, args) => {
    const fsMock = await import('fs');
    (fsMock.promises.rm as any).mockClear();

    const r = await call(args);

    expect(r.isError).toBe(true);
    expect(fsMock.promises.rm as any).not.toHaveBeenCalled();
  });

  it('cleans the projects of the model even when projectPath names one of them', async () => {
    mockRemoveLabelFromProject.mockClear();
    mockConfigMgr.getProjectsForModel.mockReturnValueOnce(['K:\\proj\\B.rnrproj']);

    await call({ removeFromProject: true, projectPath: 'K:\\proj\\A.rnrproj' });

    expect(mockRemoveLabelFromProject).toHaveBeenCalledTimes(2);
  });
});
