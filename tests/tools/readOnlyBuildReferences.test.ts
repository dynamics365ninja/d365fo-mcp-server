/**
 * Builds and the read-only metadata roots, on real folders: which folders xppc gets, which
 * referenced packages were never compiled, and which models are not built at all.
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const cfg = vi.hoisted(() => ({ custom: '' }));
vi.mock('../../src/utils/configManager.js', async importOriginal => ({
  ...(await importOriginal<typeof import('../../src/utils/configManager.js')>()),
  getConfigManager: () => ({ getCustomPackagesPath: async () => cfg.custom, getPackagePath: () => null }),
}));

import {
  describeUncompiledReferences, readOnlyBuildRefusal, readOnlyReferenceFolders, uncompiledReferences,
} from '../../src/tools/sdlc/readOnlyBuildReferences';

let tmp: string;
const p = (...seg: string[]) => path.join(tmp, ...seg);

function model(root: string, name: string, references: string[], compiled = false): void {
  fs.mkdirSync(p(root, name, 'Descriptor'), { recursive: true });
  fs.writeFileSync(p(root, name, 'Descriptor', `${name}.xml`),
    `<AxModelInfo><Name>${name}</Name><ModuleReferences xmlns:d2p1="x">${references.map(r => `<d2p1:string>${r}</d2p1:string>`).join('')}</ModuleReferences></AxModelInfo>`);
  if (compiled) compile(root, name);
}
function compile(root: string, name: string): void {
  fs.mkdirSync(p(root, name, 'bin'), { recursive: true });
  fs.writeFileSync(p(root, name, 'bin', `Dynamics.AX.${name}.dll`), '');
}

beforeEach(() => {
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ro-build-')));
  cfg.custom = p('local');
  model('local', 'ContosoLocal', ['ApplicationPlatform', 'ContosoRegional']);
  model('regional', 'ContosoRegional', ['ContosoFoundation', 'ContosoLocal']);
  model('foundation', 'ContosoFoundation', ['ApplicationPlatform']);
  vi.stubEnv('D365FO_ADDITIONAL_METADATA_PATHS', [p('regional'), p('gone'), p('foundation')].join(';'));
});
afterEach(() => {
  vi.unstubAllEnvs();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const missing = async (...others: string[]) =>
  (await uncompiledReferences('ContosoLocal', p('local'), others)).map(m => m.packageName);

describe('read-only roots as build references', () => {
  it('leaves out a folder that does not exist, which xppc would die on', async () => {
    expect(await readOnlyReferenceFolders()).toEqual([p('regional'), p('foundation')]);
  });

  it('finds source-only packages, also behind another reference, and ignores Microsoft ones', async () => {
    expect(await missing()).toEqual(['ContosoRegional', 'ContosoFoundation']);
    compile('regional', 'ContosoRegional');
    expect(await missing()).toEqual(['ContosoFoundation']);
    const [left] = await uncompiledReferences('ContosoLocal', p('local'), []);
    expect(describeUncompiledReferences([left])).toContain(`ContosoFoundation (source only in ${p('foundation')})`);
  });

  it('accepts a compiled copy in any folder the compiler gets', async () => {
    model('deployed', 'ContosoRegional', [], true);
    model('deployed', 'ContosoFoundation', [], true);
    expect(await missing(p('deployed'))).toEqual([]);
  });

  it('does nothing when the setting is not used', async () => {
    vi.stubEnv('D365FO_ADDITIONAL_METADATA_PATHS', '');
    expect(await readOnlyReferenceFolders()).toEqual([]);
    expect(await missing()).toEqual([]);
    expect(await readOnlyBuildRefusal('ContosoRegional', p('local'))).toBeNull();
  });
});

describe('building a model of a read-only root', () => {
  it('is refused, also when its package is linked into the writable root', async () => {
    expect(await readOnlyBuildRefusal('ContosoRegional', p('local'))).toContain(p('regional'));
    fs.symlinkSync(p('foundation', 'ContosoFoundation'), p('local', 'ContosoFoundation'), 'junction');
    expect(await readOnlyBuildRefusal('ContosoFoundation', p('local'))).toContain(p('foundation'));
  });

  it('does not touch the writable model', async () => {
    expect(await readOnlyBuildRefusal('ContosoLocal', p('local'))).toBeNull();
  });
});
