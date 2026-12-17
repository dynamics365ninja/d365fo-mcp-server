/**
 * environment.additionalMetadataPaths — one writable root and two read-only ones, on real
 * folders with the real ConfigManager.
 *
 * The rule under test: nothing the tools offer writes into a read-only root, and no switch
 * (packagePath, D365FO_ALLOW_CROSS_MODEL_WRITE, a junction) lifts that. The quieter half is a
 * write that names a model of such a root: the writers look models up in the writable root
 * only, so without the model check they start a second <model>\<model> folder there.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';

const env = vi.hoisted(() => {
  const nodeFs = require('node:fs');
  const os = require('node:os');
  const nodePath = require('node:path');
  const base = nodeFs.realpathSync.native(nodeFs.mkdtempSync(nodePath.join(os.tmpdir(), 'ro-roots-')));
  const roots = {
    local: nodePath.join(base, 'local'),
    regional: nodePath.join(base, 'regional'),
    foundation: nodePath.join(base, 'foundation'),
    pld: nodePath.join(base, 'pld'),
  };
  const values: Record<string, string | undefined> = {
    DEV_ENVIRONMENT_TYPE: 'traditional',
    D365FO_PACKAGE_PATH: roots.pld,
    D365FO_CUSTOM_PACKAGES_PATH: roots.local,
    D365FO_ADDITIONAL_METADATA_PATHS: `${roots.regional};${roots.foundation}`,
    D365FO_MODEL_NAME: 'ContosoLocal',
    D365FO_ALLOW_CROSS_MODEL_WRITE: 'true',
    EXTENSION_PREFIX: 'Contoso',
    CUSTOM_MODELS: undefined,
  };
  const saved = Object.fromEntries(Object.keys(values).map(k => [k, process.env[k]]));
  const apply = (vars: Record<string, string | undefined>) => {
    for (const [k, v] of Object.entries(vars)) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
  };
  apply(values);
  return { base, roots, values, saved, apply };
});

import { XppSymbolIndex } from '../../src/metadata/symbolIndex.js';
import { assertReadPathAllowed, assertReadRootAllowed, assertWritePathAllowed } from '../../src/utils/pathContainment.js';
import { writeFileAtomic } from '../../src/utils/atomicFileWrite.js';
import { getConfigManager } from '../../src/utils/configManager.js';
import { isCustomModel } from '../../src/utils/modelClassifier.js';
import { findD365FileOnDisk } from '../../src/utils/objectFileLookup.js';
import { metadataScanPlan, readOnlyModelRefusal } from '../../src/utils/metadataRoots.js';
import { handleCreateD365File } from '../../src/tools/write/createD365File.js';
import { modifyD365FileTool } from '../../src/tools/write/modifyD365File.js';
import { resolveWriteTarget } from '../../src/tools/write/resolveWriteTarget.js';
import { handleDeleteD365File } from '../../src/tools/write/deleteD365File.js';
import { handleCreateModel } from '../../src/tools/write/modelLifecycle.js';
import { scaffoldWriteRefusal } from '../../src/tools/write/writeAnchorGuard.js';
import { undoLastModificationTool } from '../../src/tools/sdlc/undoLastModification.js';
import { labelsTool } from '../../src/tools/labels.js';

const { roots } = env;
const REFUSED = /read-only metadata root/;
const text = (r: any): string => r.content.map((c: any) => c.text).join('\n');
const classXml = (name: string) =>
  `<?xml version="1.0" encoding="utf-8"?>\n<AxClass><Name>${name}</Name><SourceCode><Declaration>class ${name} {}</Declaration></SourceCode></AxClass>\n`;

/** A model whose package folder has another name, as `package` and `model` often differ. */
function makeModel(root: string, pkg: string, model: string, cls: string): void {
  const dir = path.join(root, pkg);
  fs.mkdirSync(path.join(dir, 'Descriptor'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'Descriptor', `${model}.xml`),
    `<?xml version="1.0" encoding="utf-8"?>\n<AxModelInfo><Name>${model}</Name><ModelModule>${pkg}</ModelModule><Publisher>Contoso</Publisher></AxModelInfo>`);
  const aot = path.join(dir, model, 'AxClass');
  fs.mkdirSync(aot, { recursive: true });
  fs.writeFileSync(path.join(aot, `${cls}.xml`), classXml(cls));
  const labels = path.join(dir, model, 'AxLabelFile', 'LabelResources', 'en-US');
  fs.mkdirSync(labels, { recursive: true });
  fs.writeFileSync(path.join(labels, `${model}.en-US.label.txt`), 'Greeting=Hello\r\n');
  fs.writeFileSync(path.join(dir, model, 'AxLabelFile', `${model}_en-US.xml`),
    `<AxLabelFile><Name>${model}_en-US</Name><LabelFileId>${model}</LabelFileId></AxLabelFile>`);
}

const foundationClass = path.join(roots.foundation, 'ContosoFoundationPkg', 'ContosoFoundation', 'AxClass', 'ContosoBase.xml');
const localClass = path.join(roots.local, 'ContosoLocal', 'ContosoLocal', 'AxClass', 'ContosoOwn.xml');

/** Every file below the sandbox with its content: equal before and after means nothing was written. */
function snapshot(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const root of Object.values(roots)) {
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) walk(full);
        else if (e.isFile()) out[full] = fs.readFileSync(full, 'utf-8');
      }
    };
    walk(root);
  }
  return out;
}

let index: XppSymbolIndex;
const context = () => ({ symbolIndex: index }) as any;
const create = (args: Record<string, unknown>) => handleCreateD365File(
  { method: 'tools/call', params: { name: 'd365fo_file', arguments: args } } as CallToolRequest, context());
const labels = (args: Record<string, unknown>) => labelsTool(
  { method: 'tools/call', params: { name: 'labels', arguments: args } } as CallToolRequest, context());

let junction = true;
const viaJunction = path.join(roots.pld, 'ContosoFoundationPkg', 'ContosoFoundation', 'AxClass', 'ContosoBase.xml');

beforeAll(async () => {
  fs.mkdirSync(roots.pld, { recursive: true });
  makeModel(roots.local, 'ContosoLocal', 'ContosoLocal', 'ContosoOwn');
  makeModel(roots.regional, 'ContosoRegional', 'ContosoRegional', 'ContosoArea');
  makeModel(roots.foundation, 'ContosoFoundationPkg', 'ContosoFoundation', 'ContosoBase');
  try {
    fs.symlinkSync(path.join(roots.foundation, 'ContosoFoundationPkg'), path.join(roots.pld, 'ContosoFoundationPkg'),
      process.platform === 'win32' ? 'junction' : 'dir');
  } catch { junction = false; }
  await getConfigManager().ensureLoaded();
});

beforeEach(() => { index = new XppSymbolIndex(':memory:', ':memory:'); });
afterEach(() => { index.close(); env.apply(env.values); });
afterAll(() => {
  env.apply(env.saved);
  fs.rmSync(env.base, { recursive: true, force: true });
});

describe('path check', () => {
  it('refuses a write and allows the read of the same file', async () => {
    const write = await assertWritePathAllowed(foundationClass);
    expect(write.ok).toBe(false);
    expect(write.reason).toMatch(REFUSED);
    expect(write.reason).toContain(roots.foundation);
    expect(write.reason).toContain('additionalMetadataPaths');
    expect((await assertReadPathAllowed(foundationClass)).ok).toBe(true);
    expect((await assertReadRootAllowed(foundationClass)).ok).toBe(true);
  });

  it('is not lifted by packagePath', async () => {
    const r = await assertWritePathAllowed(foundationClass, undefined, { extraRoots: [roots.foundation] });
    expect(r.reason).toMatch(REFUSED);
  });

  it('follows a junction under the packages root', async () => {
    if (!junction) return;
    expect((await assertWritePathAllowed(viaJunction)).reason).toMatch(REFUSED);
  });

  it('leaves the writable root alone', async () => {
    expect((await assertWritePathAllowed(localClass)).ok).toBe(true);
  });

  it('does not take a sibling folder with the same start for the root', async () => {
    const r = await assertWritePathAllowed(
      path.join(`${roots.foundation}-old`, 'P', 'M', 'AxClass', 'X.xml'), undefined, { extraRoots: [`${roots.foundation}-old`] });
    expect(r.ok).toBe(true);
  });

  it('refuses nothing by this rule when the list is empty', async () => {
    delete process.env.D365FO_ADDITIONAL_METADATA_PATHS;
    expect((await assertWritePathAllowed(foundationClass, undefined, { extraRoots: [roots.foundation] })).ok).toBe(true);
    expect((await assertReadPathAllowed(foundationClass)).ok).toBe(false);
    expect(await readOnlyModelRefusal('ContosoFoundation')).toBeNull();
  });
});

describe('model check', () => {
  it('knows a model by its own name and by its package', async () => {
    expect(await readOnlyModelRefusal('ContosoFoundation')).toMatch(REFUSED);
    expect(await readOnlyModelRefusal('ContosoFoundationPkg')).toMatch(REFUSED);
    expect(await readOnlyModelRefusal('ContosoLocal')).toBeNull();
    expect(await readOnlyModelRefusal('ContosoUnknown')).toBeNull();
  });

  it('counts the models of every root as custom', () => {
    expect(isCustomModel('ContosoRegional')).toBe(true);
    expect(isCustomModel('ContosoFoundation')).toBe(true);
  });
});

describe('tools write nothing for a read-only model', () => {
  let before: Record<string, string>;
  beforeEach(() => { before = snapshot(); });
  afterEach(() => { expect(snapshot()).toEqual(before); });

  // ContosoRegional has no junction under the packages root, so only the model check stops it.
  it('create', async () => {
    const r = await create({
      objectType: 'class', objectName: 'Helper', modelName: 'ContosoRegional',
      sourceCode: 'class Helper\n{\n}', addToProject: false,
    });
    expect((r as any).isError).toBe(true);
    expect(text(r)).toMatch(REFUSED);
  });

  it('create with packagePath at the read-only root', async () => {
    const r = await create({
      objectType: 'class', objectName: 'Helper', modelName: 'ContosoRegional', packagePath: roots.regional,
      sourceCode: 'class Helper\n{\n}', addToProject: false,
    });
    expect((r as any).isError).toBe(true);
    expect(text(r)).toMatch(REFUSED);
  });

  it('resolveWriteTarget, which create and generate share', async () => {
    for (const modelName of ['ContosoRegional', 'ContosoFoundation']) {
      const request = { modelName, objectType: 'class', objectFolder: 'AxClass', finalObjectName: 'ContosoX' };
      await expect(resolveWriteTarget(request as any)).rejects.toThrow(REFUSED);
    }
  });

  it('modify, with and without the file path', async () => {
    const args = { objectType: 'class', objectName: 'ContosoArea', modelName: 'ContosoRegional', operation: 'add-method', methodName: 'run', sourceCode: 'public void run()\n{\n}' };
    const filePath = path.join(roots.regional, 'ContosoRegional', 'ContosoRegional', 'AxClass', 'ContosoArea.xml');
    for (const extra of [{}, { filePath }, { packagePath: roots.regional }]) {
      const r = await modifyD365FileTool(
        { method: 'tools/call', params: { name: 'd365fo_file', arguments: { ...args, ...extra } } } as CallToolRequest, context());
      expect((r as any).isError).toBe(true);
      expect(text(r)).toMatch(REFUSED);
    }
  });

  it('delete', async () => {
    const r = await handleDeleteD365File({
      method: 'tools/call',
      params: { name: 'd365fo_file', arguments: { objectType: 'class', objectName: 'ContosoBase', filePath: foundationClass } },
    } as CallToolRequest, context());
    expect((r as any).isError).toBe(true);
    expect(text(r)).toMatch(REFUSED);
  });

  it('undo', async () => {
    const r = await undoLastModificationTool({ filePath: foundationClass }, context());
    expect((r as any).isError).toBe(true);
    expect(text(r)).toMatch(REFUSED);
  });

  it('a new model in a read-only root, or with a name one already holds', async () => {
    const inside = await handleCreateModel({ objectName: 'ContosoNew', packagePath: roots.regional }, context());
    expect((inside as any).isError).toBe(true);
    const twice = await handleCreateModel({ objectName: 'ContosoFoundation' }, context());
    expect((twice as any).isError).toBe(true);
    expect(text(twice)).toContain('already exists');
  });

  it('label create, delete, rename and delete-file', async () => {
    const file = { labelFileId: 'ContosoFoundation', model: 'ContosoFoundation' };
    for (const args of [
      { action: 'create', labelId: 'New', translations: [{ language: 'en-US', text: 'New' }], createIfMissing: true, ...file },
      { action: 'create', labelId: 'New', translations: [{ language: 'en-US', text: 'New' }], createLabelFileIfMissing: true, packagePath: roots.foundation, packageName: 'ContosoFoundationPkg', ...file },
      { action: 'delete', labelId: 'Greeting', force: true, ...file },
      { action: 'rename', oldLabelId: 'Greeting', newLabelId: 'Welcome', ...file },
      { action: 'delete-file', force: true, ...file },
    ]) {
      const r = await labels(args);
      expect((r as any).isError, args.action).toBe(true);
      expect(text(r), args.action).toMatch(REFUSED);
    }
  });

  it('scaffolds', async () => {
    const target = { objectName: 'ContosoThing', objectType: 'table' };
    expect(await scaffoldWriteRefusal({ ...target, targetModel: 'ContosoFoundation' })).toMatch(REFUSED);
    expect(await scaffoldWriteRefusal({ ...target, targetModel: 'ContosoLocal', packagePath: roots.foundation })).toMatch(REFUSED);
    expect(await scaffoldWriteRefusal({ ...target, targetModel: 'ContosoLocal', packagePath: roots.local })).toBeNull();
  });

  it('scaffolds, into a package linked from a read-only root', async () => {
    const link = path.join(roots.local, 'ContosoLinked');
    const target = path.join(roots.foundation, 'ContosoLinked');
    makeModel(roots.foundation, 'ContosoLinked', 'ContosoLinked', 'ContosoLinkedClass');
    try {
      try {
        fs.symlinkSync(target, link, process.platform === 'win32' ? 'junction' : 'dir');
      } catch { return; } // no right to create links here
      expect(await scaffoldWriteRefusal({
        objectName: 'ContosoThing', objectType: 'form', targetModel: 'ContosoLinked', packagePath: roots.local,
      })).toMatch(REFUSED);
    } finally {
      if (fs.existsSync(link)) fs.unlinkSync(link); // the link, not what it leads to
      fs.rmSync(target, { recursive: true, force: true });
    }
  });

  it('the file writer itself', async () => {
    await expect(writeFileAtomic(foundationClass, 'x')).rejects.toThrow(REFUSED);
  });
});

describe('what still works', () => {
  it('a label in the writable model', async () => {
    const r = await labels({
      action: 'create', labelId: 'Added', labelFileId: 'ContosoLocal', model: 'ContosoLocal',
      packagePath: roots.local, translations: [{ language: 'en-US', text: 'Added' }], createIfMissing: true,
    });
    expect((r as any).isError, text(r)).toBeFalsy();
    expect(fs.readFileSync(path.join(roots.local, 'ContosoLocal', 'ContosoLocal', 'AxLabelFile', 'LabelResources', 'en-US', 'ContosoLocal.en-US.label.txt'), 'utf-8'))
      .toContain('Added=Added');
  });

  it('finds an object of a read-only root on disk', async () => {
    const found = await findD365FileOnDisk('class', 'ContosoBase', 'ContosoFoundation');
    expect(found && path.resolve(found).toLowerCase()).toBe(foundationClass.toLowerCase());
  });
});

describe('metadataScanPlan', () => {
  const xpp = { customPackagesPath: 'X:\\store', microsoftPackagesPath: 'X:\\ms' };

  it('scans what it always did without the setting', () => {
    delete process.env.D365FO_ADDITIONAL_METADATA_PATHS;
    expect(metadataScanPlan(null, roots.pld)).toEqual({ roots: [roots.pld], customRoot: null, customByLocation: [] });
    expect(metadataScanPlan(xpp, roots.pld)).toEqual(
      { roots: ['X:\\store', 'X:\\ms'], customRoot: 'X:\\store', customByLocation: [] });
  });

  it('puts the writable root first and Microsoft last', () => {
    expect(metadataScanPlan(null, roots.pld).roots).toEqual([roots.local, roots.regional, roots.foundation, roots.pld]);
    delete process.env.D365FO_CUSTOM_PACKAGES_PATH;
    expect(metadataScanPlan(xpp, roots.pld)).toEqual({
      roots: ['X:\\store', roots.regional, roots.foundation, 'X:\\ms'],
      customRoot: 'X:\\store',
      customByLocation: ['X:\\store', roots.regional, roots.foundation],
    });
  });

  it('treats the packages path as the writable root when there is no other', () => {
    delete process.env.D365FO_CUSTOM_PACKAGES_PATH;
    expect(metadataScanPlan(null, roots.pld)).toEqual({
      roots: [roots.pld, roots.regional, roots.foundation], customRoot: null,
      customByLocation: [roots.regional, roots.foundation],
    });
  });
});
