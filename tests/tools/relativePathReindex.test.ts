/**
 * A full build stores the files of a custom model package-relative
 * ("ContosoExt/ContosoExt/AxEnum/X.xml"). Re-indexing a model must notice that such a file
 * was deleted, like one stored with its full path.
 */

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const packages = vi.hoisted(() => ({ root: '', other: '' }));

vi.mock('../../src/utils/configManager', async orig => ({
  ...(await orig<typeof import('../../src/utils/configManager')>()),
  getConfigManager: () => ({
    ensureLoaded: async () => undefined,
    getWorkspaceInfoDiagnostics: async () => ({ customPackagesPath: packages.other, packagePath: packages.root }),
    getPackagePath: () => packages.root,
    getCustomPackagesPath: async () => null,
    getMicrosoftPackagesPath: async () => null,
  }),
}));
vi.mock('../../src/bridge/index', async orig => ({
  ...(await orig<typeof import('../../src/bridge/index')>()),
  bridgeRefreshProvider: vi.fn(async () => null),
}));

import { XppSymbolIndex } from '../../src/metadata/symbolIndex';
import { XppMetadataParser } from '../../src/metadata/xmlParser';
import { reindexChangedModels, reindexModel } from '../../src/tools/sdlc/modelReindex';
import { clearAutoDetectedModels, registerCustomModel } from '../../src/utils/modelClassifier';

const HOUR = 60 * 60_000;
let temp: string;
let index: XppSymbolIndex;
const context = () => ({ symbolIndex: index, parser: new XppMetadataParser() }) as any;

const onDisk = (name: string, root = packages.root) =>
  path.join(root, 'ContosoExt', 'ContosoExt', 'AxEnum', `${name}.xml`);

function writeEnum(name: string, value: string, modifiedAgo: number, root = packages.root): void {
  const file = onDisk(name, root);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(
    file,
    `<AxEnum><Name>${name}</Name><EnumValues><AxEnumValue><Name>${value}</Name></AxEnumValue></EnumValues></AxEnum>`,
  );
  const at = new Date(Date.now() - modifiedAgo);
  fs.utimesSync(file, at, at);
}

/** A row with a full path, as a single-file re-index writes it: it says where the model is. */
function indexWithFullPath(name: string): void {
  writeEnum(name, 'Open', 2 * HOUR);
  index.addSymbol({ name, type: 'enum', model: 'ContosoExt', filePath: onDisk(name) });
}

/** The row a full build writes for a custom object. */
function indexAsBuilt(name: string, model = 'ContosoExt'): void {
  index.addSymbol({ name, type: 'enum', model, filePath: `${model}/${model}/AxEnum/${name}.xml` });
}

const indexedNames = () =>
  (index.db.prepare(`SELECT name FROM symbols WHERE type = 'enum' ORDER BY name`).all() as Array<{ name: string }>).map(
    r => r.name,
  );

beforeEach(() => {
  temp = fs.mkdtempSync(path.join(os.tmpdir(), 'relative-reindex-'));
  packages.root = path.join(temp, 'PackagesLocalDirectory');
  packages.other = path.join(temp, 'other', 'PackagesLocalDirectory');
  fs.mkdirSync(packages.root, { recursive: true });
  fs.mkdirSync(packages.other, { recursive: true });
  index = new XppSymbolIndex(path.join(temp, 's.db'), path.join(temp, 'l.db'));
  registerCustomModel('ContosoExt');
  index.setModelSyncedAt('ContosoExt', new Date(Date.now() - HOUR).toISOString());
  writeEnum('ContosoKept', 'Open', 2 * HOUR);
  indexAsBuilt('ContosoKept');
});

afterEach(() => {
  index.close();
  clearAutoDetectedModels();
  fs.rmSync(temp, { recursive: true, force: true });
});

describe('a deleted file whose path is stored relative', () => {
  it('is removed by update_symbol_index(model), and only once', async () => {
    indexAsBuilt('ContosoGone');

    const first = await reindexModel('ContosoExt', context());
    expect(first.content[0].text).toContain('Removed : 1 deleted from disk');
    expect(indexedNames()).toEqual(['ContosoKept']);

    const second = await reindexModel('ContosoExt', context());
    expect(second.content[0].text).toContain('already indexed');
  });

  it('is removed by the start-up pass, which leaves unchanged files alone', async () => {
    indexAsBuilt('ContosoGone');

    expect(await reindexChangedModels(['ContosoExt'], context())).toEqual(['ContosoExt: 0 changed or new, 1 deleted']);
    expect(indexedNames()).toEqual(['ContosoKept']);
  });

  it.each(['relative', 'full'])('is removed once when it is a label file stored with its %s path', async form => {
    const relative = 'ContosoExt/ContosoExt/AxLabelFile/LabelResources/en-US/ContosoExt.en-US.label.txt';
    const filePath = form === 'relative' ? relative : path.join(packages.root, relative);
    index.addLabel({ labelId: 'Gone', labelFileId: 'ContosoExt', model: 'ContosoExt', language: 'en-US', text: 'Gone', filePath });

    expect(await reindexChangedModels(['ContosoExt'], context())).toEqual(['ContosoExt: 0 changed or new, 1 deleted']);
    expect(index.searchLabels('Gone', { language: 'en-US' })).toEqual([]);
    expect(await reindexChangedModels(['ContosoExt'], context())).toEqual([]);
  });

  it('is left alone when the model folder has no source, as with an index built on another machine', async () => {
    fs.rmSync(path.join(packages.root, 'ContosoExt'), { recursive: true });
    fs.mkdirSync(path.join(packages.root, 'ContosoExt', 'ContosoExt'), { recursive: true });

    expect(await reindexChangedModels(['ContosoExt'], context())).toEqual([]);
    expect(indexedNames()).toEqual(['ContosoKept']);
  });

  it('counts as deleted although another packages folder has a file at that path', async () => {
    indexAsBuilt('ContosoGone');
    writeEnum('ContosoGone', 'Open', 2 * HOUR, packages.other);
    indexWithFullPath('ContosoAnchor');

    await reindexChangedModels(['ContosoExt'], context());
    expect(indexedNames()).toEqual(['ContosoAnchor', 'ContosoKept']);
  });

  it('is not reported as removed when the packages folder has another name', async () => {
    packages.root = path.join(temp, 'Metadata');
    writeEnum('ContosoKept', 'Open', 2 * HOUR);
    indexAsBuilt('ContosoGone');

    expect(await reindexChangedModels(['ContosoExt'], context())).toEqual([]);
    expect(indexedNames()).toEqual(['ContosoGone', 'ContosoKept']);
  });

  it('is removed when the configured path spells the packages folder in another case', async () => {
    packages.root = path.join(temp, 'case', 'packageslocaldirectory');
    writeEnum('ContosoKept', 'Open', 2 * HOUR);
    indexAsBuilt('ContosoGone');

    await reindexChangedModels(['ContosoExt'], context());
    expect(indexedNames()).toEqual(['ContosoKept']);
  });

  it("is left alone when it belongs to another model's folder", async () => {
    index.addSymbol({
      name: 'ContosoElsewhere',
      type: 'enum',
      model: 'ContosoExt',
      filePath: 'ContosoCore/ContosoCore/AxEnum/ContosoElsewhere.xml',
    });
    indexAsBuilt('ContosoCoreStatus', 'ContosoCore');

    expect(await reindexChangedModels(['ContosoExt'], context())).toEqual([]);
    expect(indexedNames()).toEqual(['ContosoCoreStatus', 'ContosoElsewhere', 'ContosoKept']);
  });
});
