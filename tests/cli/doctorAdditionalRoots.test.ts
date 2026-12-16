/** environment.additionalMetadataPaths: how it is stored, projected and checked by `doctor`. */
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkAdditionalRoots } from '../../src/cli/commands/doctor.js';
import { initialText, openStore, writeSetting, type SettingsStore } from '../../src/cli/settingsStore.js';
import { toEnvRecord } from '../../src/config/configFile.js';
import { parseValue, serializeValue, settingByPath } from '../../src/config/settings.js';

const setting = settingByPath('environment.additionalMetadataPaths')!;
const KEYS = ['D365FO_ADDITIONAL_METADATA_PATHS', 'LOCALAPPDATA'];

let dir: string;
let saved: Record<string, string | undefined>;
let store: SettingsStore;

function makePackage(root: string, pkg: string): void {
  fs.mkdirSync(join(dir, root, pkg, 'Descriptor'), { recursive: true });
  fs.writeFileSync(join(dir, root, pkg, 'Descriptor', `${pkg}.xml`), `<AxModelInfo><Name>${pkg}</Name></AxModelInfo>`);
}
const check = (...roots: string[]) => {
  writeSetting(store, setting, roots);
  return checkAdditionalRoots(store, 'Root');
};

beforeEach(() => {
  saved = Object.fromEntries(KEYS.map(k => [k, process.env[k]]));
  for (const k of KEYS) delete process.env[k]; // LOCALAPPDATA: this machine's XPP configs stay out
  dir = fs.mkdtempSync(join(tmpdir(), 'doctor-roots-'));
  store = openStore(dir, null);
  makePackage('local', 'ContosoLocal');
  makePackage('regional', 'ContosoRegional');
  makePackage('foundation', 'ContosoFoundation');
  writeSetting(store, settingByPath('environment.customPackagesPath')!, join(dir, 'local'));
});
afterEach(() => {
  for (const k of KEYS) if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('pathList setting', () => {
  it('separates by ; so a comma stays part of a folder name', () => {
    expect(parseValue(setting, 'K:\\a, b; K:\\c ;')).toEqual(['K:\\a, b', 'K:\\c']);
    expect(serializeValue(setting, ['K:\\a, b', 'K:\\c'])).toBe('K:\\a, b;K:\\c');
    writeSetting(store, setting, ['K:\\a, b', 'K:\\c']);
    expect(initialText(store, setting)).toBe('K:\\a, b;K:\\c');
  });

  it('is projected onto the environment with relative entries resolved', () => {
    const files = { baseDir: dir, config: { environment: { additionalMetadataPaths: ['regional', join(dir, 'foundation')] } }, secrets: {} };
    expect(toEnvRecord(files as any)[setting.env]).toBe([join(dir, 'regional'), join(dir, 'foundation')].join(';'));
  });
});

describe('doctor — additional metadata roots', () => {
  it('is silent without the setting', () => {
    expect(checkAdditionalRoots(store, 'Root')).toEqual([]);
  });

  it('counts packages and models of a good root', () => {
    const [r, ...rest] = check('regional');
    expect(rest).toEqual([]);
    expect(r.severity).toBe('ok');
    expect(r.message).toContain('1 package(s), 1 model(s)');
  });

  it('reads the environment first, as the server does', () => {
    process.env.D365FO_ADDITIONAL_METADATA_PATHS = `${join(dir, 'regional')};${join(dir, 'foundation')}`;
    expect(checkAdditionalRoots(store, 'Root').map(r => r.severity)).toEqual(['ok', 'ok']);
  });

  it('fails on a missing root and on one that covers the writable root', () => {
    const [gone, same, parent] = check('gone', 'local', '.');
    expect(gone).toMatchObject({ severity: 'fail', message: expect.stringContaining('does not exist') });
    expect(same).toMatchObject({ severity: 'fail', message: expect.stringContaining('overlaps the writable root') });
    expect(parent.severity).toBe('fail');
  });

  it('warns on a repeated folder, an empty folder and a package held twice', () => {
    fs.mkdirSync(join(dir, 'empty'));
    makePackage('foundation', 'ContosoLocal');
    const [ok, repeat, empty, twice] = check('regional', 'regional', 'empty', 'foundation');
    expect(ok.severity).toBe('ok');
    expect(repeat).toMatchObject({ severity: 'warn', message: expect.stringContaining('repeats') });
    expect(empty).toMatchObject({ severity: 'warn', message: expect.stringContaining('no package') });
    expect(twice).toMatchObject({ severity: 'warn', message: expect.stringContaining('ContosoLocal (used from') });
  });
});
