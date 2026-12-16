/**
 * Extraction and label indexing over one writable and two read-only roots, as spawned runs:
 * the scripts read the setting from the environment at start, which a unit test cannot show.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { XppSymbolIndex } from '../../src/metadata/symbolIndex.js';

const run = promisify(execFile);
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

let tmp: string;
const p = (...seg: string[]) => path.join(tmp, ...seg);

function makeModel(root: string, model: string, cls: string, label: string): void {
  const write = (file: string, body: string) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, body);
  };
  write(p(root, model, 'Descriptor', `${model}.xml`), `<AxModelInfo><Name>${model}</Name></AxModelInfo>`);
  write(p(root, model, model, 'AxClass', `${cls}.xml`),
    `<?xml version="1.0" encoding="utf-8"?>\n<AxClass><Name>${cls}</Name><SourceCode><Declaration>class ${cls} {}</Declaration></SourceCode></AxClass>\n`);
  write(p(root, model, model, 'AxLabelFile', 'LabelResources', 'en-US', `${model}.en-US.label.txt`), `Hello=${label}\r\n`);
}

async function script(name: string, extra: Record<string, string> = {}): Promise<string> {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    METADATA_PATH: p('out'),
    DB_PATH: p('data', 'x.db'),
    LABELS_DB_PATH: p('data', 'l.db'),
    D365FO_PACKAGE_PATH: p('pld'),
    D365FO_CUSTOM_PACKAGES_PATH: p('local'),
    D365FO_ADDITIONAL_METADATA_PATHS: [p('regional'), p('foundation')].join(';'),
    EXTRACT_MODE: 'all',
    DEV_ENVIRONMENT_TYPE: 'traditional',
    CUSTOM_MODELS: '',
    ...extra,
  };
  const { stdout, stderr } = await run(
    process.execPath, ['--import', 'tsx/esm', path.join(REPO, 'scripts', `${name}.ts`)],
    { cwd: REPO, maxBuffer: 32 * 1024 * 1024, env });
  return stdout + stderr;
}

const extracted = (model: string, cls: string) => fs.existsSync(p('out', model, 'classes', `${cls}.json`));

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'extra-roots-'));
  fs.mkdirSync(p('data'));
  makeModel('local', 'ContosoLocal', 'ContosoOwn', 'local');
  makeModel('regional', 'ContosoRegional', 'ContosoArea', 'regional');
  makeModel('foundation', 'ContosoFoundation', 'ContosoBase', 'foundation');
  makeModel('foundation', 'ContosoRegional', 'ContosoStale', 'stale copy');
  makeModel('pld', 'ContosoPlatform', 'ContosoStd', 'platform');
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe('index scripts with additional metadata roots', () => {
  it('reads every root, and a package in two roots from the first', async () => {
    const out = await script('extract-metadata');
    expect(extracted('ContosoLocal', 'ContosoOwn')).toBe(true);
    expect(extracted('ContosoRegional', 'ContosoArea')).toBe(true);
    expect(extracted('ContosoFoundation', 'ContosoBase')).toBe(true);
    expect(extracted('ContosoPlatform', 'ContosoStd')).toBe(true);
    expect(extracted('ContosoRegional', 'ContosoStale')).toBe(false);
    expect(out).toContain('Package ContosoRegional is in two metadata roots');

    await script('build-database');
    const index = new XppSymbolIndex(p('data', 'x.db'), p('data', 'l.db'));
    try {
      const texts = (index.labelsDb.prepare('SELECT text FROM labels ORDER BY text').all() as { text: string }[]).map(r => r.text);
      expect(texts).toEqual(['foundation', 'local', 'platform', 'regional']);
      const models = (index.db.prepare("SELECT DISTINCT model FROM symbols WHERE type = 'class' ORDER BY model").all() as { model: string }[]).map(r => r.model);
      expect(models).toEqual(['ContosoFoundation', 'ContosoLocal', 'ContosoPlatform', 'ContosoRegional']);
    } finally { index.close(); }
  }, 180_000);

  it('build-fts, the second phase of a split build, indexes the labels of every root', async () => {
    await script('extract-metadata');
    await script('build-database', { SKIP_FTS: 'true', INCLUDE_LABELS: 'false' });
    await script('build-fts');
    const index = new XppSymbolIndex(p('data', 'x.db'), p('data', 'l.db'));
    try {
      expect(index.searchLabels('foundation').length).toBe(1);
      expect(index.searchLabels('regional').length).toBe(1);
      expect(index.searchLabels('local').length).toBe(1);
      expect(index.searchLabels('stale').length).toBe(0);
    } finally { index.close(); }
  }, 180_000);

  it('a custom run takes the additional roots and leaves the packages path', async () => {
    await script('extract-metadata', { EXTRACT_MODE: 'custom' });
    expect(extracted('ContosoLocal', 'ContosoOwn')).toBe(true);
    expect(extracted('ContosoFoundation', 'ContosoBase')).toBe(true);
    expect(extracted('ContosoPlatform', 'ContosoStd')).toBe(false);
  }, 120_000);

  it('skips a root that is not there and says so', async () => {
    const out = await script('extract-metadata', { D365FO_ADDITIONAL_METADATA_PATHS: [p('gone'), p('foundation')].join(';') });
    expect(out).toContain('Additional metadata root not found');
    expect(extracted('ContosoFoundation', 'ContosoBase')).toBe(true);
  }, 120_000);

  it('scans the packages path alone without the setting', async () => {
    await script('extract-metadata', { D365FO_ADDITIONAL_METADATA_PATHS: '' });
    expect(fs.readdirSync(p('out')).filter(n => n.startsWith('Contoso'))).toEqual(['ContosoPlatform']);
  }, 120_000);
});
