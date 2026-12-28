import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  parseVswhereOutput, visualStudioInstallations, visualStudioMajor, visualStudioVersionFolders,
} from '../../src/utils/visualStudio.js';

const vswhere = vi.hoisted(() => ({ run: vi.fn<(file: string, args: string[]) => Promise<{ stdout: string }>>() }));
vi.mock('node:child_process', async importOriginal => ({
  ...(await importOriginal<typeof import('node:child_process')>()),
  // visualStudio.ts calls the promisified execFile.
  execFile: Object.assign(() => { throw new Error('not promisified'); }, { [promisify.custom]: vswhere.run }),
}));

describe('Visual Studio installations', () => {
  let root: string;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'visual-studio-'));
    vswhere.run.mockReset();
    // No vswhere there unless a test adds it: only the standard folders are looked at.
    vi.stubEnv('ProgramFiles', path.join(root, 'pf'));
    vi.stubEnv('ProgramFiles(x86)', path.join(root, 'pf86'));
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const install = (programFiles: string, version: string, edition: string) => {
    const dir = path.join(root, programFiles, 'Microsoft Visual Studio', version, edition);
    fs.mkdirSync(path.join(dir, 'Common7', 'IDE'), { recursive: true });
    return dir;
  };

  it('leaves out SQL Server Management Studio, though vswhere lists it first', () => {
    const vs = 'C:\\Program Files\\Microsoft Visual Studio\\18\\Enterprise';
    const ssms = 'C:\\Program Files\\Microsoft SQL Server Management Studio 22\\Release';
    expect(parseVswhereOutput(JSON.stringify([
      { installationPath: ssms, productId: 'Microsoft.VisualStudio.Product.Ssms' },
      { installationPath: vs, productId: 'Microsoft.VisualStudio.Product.Enterprise' },
      { productId: 'Microsoft.VisualStudio.Product.BuildTools' },
      { installationPath: 'not a path', productId: 'Microsoft.VisualStudio.Product.BuildTools' },
    ]))).toEqual([vs]);
  });

  const addVswhere = () => {
    const exe = path.join(root, 'pf86', 'Microsoft Visual Studio', 'Installer', 'vswhere.exe');
    fs.mkdirSync(path.dirname(exe), { recursive: true });
    fs.writeFileSync(exe, '');
    return exe;
  };

  it('takes the installations of vswhere first, newest first, without Management Studio', async () => {
    const exe = addVswhere();
    const standard = install('pf', '2019', 'Enterprise');
    const custom18 = 'D:\\VS\\18\\Preview';
    const custom2022 = 'D:\\VS\\2022\\Enterprise';
    vswhere.run.mockResolvedValue({ stdout: JSON.stringify([
      { installationPath: 'C:\\SSMS\\Release', productId: 'Microsoft.VisualStudio.Product.Ssms' },
      { installationPath: custom18, productId: 'Microsoft.VisualStudio.Product.Enterprise' },
      { installationPath: custom2022, productId: 'Microsoft.VisualStudio.Product.Enterprise' },
      // The same folder as the standard one, in another case (Windows paths only).
      { installationPath: standard.toUpperCase(), productId: 'Microsoft.VisualStudio.Product.Enterprise' },
    ]) });
    expect(await visualStudioInstallations())
      .toEqual([custom18, custom2022, process.platform === 'win32' ? standard.toUpperCase() : standard]);
    const [file, args] = vswhere.run.mock.calls[0];
    expect(file).toBe(exe);
    // -sort is what makes the order "newest first".
    expect(args).toEqual(expect.arrayContaining(['-all', '-prerelease', '-products', '*', '-sort', '-format', 'json', '-utf8']));
  });

  it('falls back to the standard folders when vswhere fails', async () => {
    addVswhere();
    const vs = install('pf', '18', 'Enterprise');
    vswhere.run.mockRejectedValue(new Error('exit 87'));
    expect(await visualStudioInstallations()).toEqual([vs]);
    expect(vswhere.run).toHaveBeenCalledOnce();
  });

  it('reads an unusable vswhere answer as no installation', () => {
    for (const out of ['', 'Visual Studio Locator version 3', '{}']) {
      expect(parseVswhereOutput(out)).toEqual([]);
    }
  });

  it('knows that the folder 18 (Visual Studio 2026) is newer than 2022', () => {
    expect(['2019', '2022', '18', 'Visual Studio 2022', 'Visual Studio 18'].map(visualStudioMajor)).toEqual([16, 17, 18, 17, 18]);
    expect(['2010', '2012', '2013', '2015', '2017'].map(visualStudioMajor)).toEqual([10, 11, 12, 14, 15]);
    expect(visualStudioMajor('Visual Studio 2008')).toBeUndefined();
    expect(['Installer', 'Shared', 'Visual Studio Dynamics 365'].map(visualStudioMajor)).toEqual([undefined, undefined, undefined]);
  });

  it('finds any version in the standard folders without vswhere, newest first', async () => {
    const vs2022 = install('pf', '2022', 'Professional');
    const vs2019 = install('pf86', '2019', 'Enterprise');
    const vs18 = install('pf', '18', 'Professional');
    const future = install('pf86', '19', 'Community');
    fs.mkdirSync(path.join(root, 'pf86', 'Microsoft Visual Studio', 'Shared', 'x'), { recursive: true });
    fs.mkdirSync(path.join(root, 'pf', 'Microsoft Visual Studio', '18', 'leftover'));
    expect(await visualStudioInstallations()).toEqual([future, vs18, vs2022, vs2019]);
  });

  it('lists version folders newest first, from a minimum version', () => {
    for (const name of ['Visual Studio 2015', 'Visual Studio 2017', 'Visual Studio 19', 'Visual Studio 2022', 'Visual Studio 18', 'Visual Studio Dynamics 365']) {
      fs.mkdirSync(path.join(root, name));
    }
    expect(visualStudioVersionFolders(root, 17).map(d => path.basename(d))).toEqual(['Visual Studio 19', 'Visual Studio 18', 'Visual Studio 2022']);
    expect(visualStudioVersionFolders(path.join(root, 'missing'))).toEqual([]);
  });
});
