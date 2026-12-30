import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import realFs from 'fs';
import os from 'os';
import nodePath from 'path';
import { recordBuild } from '../../src/utils/buildMarker';

// --- hoisted mocks -----------------------------------------------------------
const {
  accessMock, execFileMock,
  cfgEnsureLoaded, cfgGetModelName, cfgGetProjectPath, cfgGetPackagePath,
  cfgGetCustomPackagesPath, cfgGetMicrosoftPackagesPath, cfgGetActiveXppConfig,
  detectedRoots,
} = vi.hoisted(() => {
  // Mutable stand-in for the AosService drive scan (src/utils/packagesRoot).
  const detectedRoots: string[] = [];
  const accessMock = vi.fn();
  // execFile needs a callback-style API for util.promisify
  const execFileMock: any = vi.fn((_file: string, _args: string[], _opts: any, cb: Function) => {
    cb(null, { stdout: '✅ no violations', stderr: '' });
  });
  const cfgEnsureLoaded             = vi.fn();
  const cfgGetModelName             = vi.fn().mockReturnValue('MyModel');
  const cfgGetProjectPath           = vi.fn().mockResolvedValue(null);
  const cfgGetPackagePath           = vi.fn().mockReturnValue(null);
  const cfgGetCustomPackagesPath    = vi.fn().mockResolvedValue(null);
  const cfgGetMicrosoftPackagesPath = vi.fn().mockResolvedValue(null);
  const cfgGetActiveXppConfig       = vi.fn().mockResolvedValue(null);
  return {
    accessMock, execFileMock,
    cfgEnsureLoaded, cfgGetModelName, cfgGetProjectPath, cfgGetPackagePath,
    cfgGetCustomPackagesPath, cfgGetMicrosoftPackagesPath, cfgGetActiveXppConfig,
    detectedRoots,
  };
});

vi.mock('child_process', () => ({ execFile: execFileMock }));
// runBpCheck.ts uses `import fs from 'fs/promises'` (default namespace import).
// Vitest resolves the default import to the `default` property of the mock object.
// Without it `fs` is undefined, all fs.access() calls throw TypeError, which is
// silently swallowed by the CHE probe try/catch, and the path resolution silently
// falls through to the hardcoded K:\AosService default.
vi.mock('fs/promises', () => { const m = { access: accessMock }; return { ...m, default: m }; });
vi.mock('../../src/utils/configManager.js', () => ({
  getConfigManager: () => ({
    ensureLoaded:             cfgEnsureLoaded,
    getModelName:             cfgGetModelName,
    getProjectPath:           cfgGetProjectPath,
    getPackagePath:           cfgGetPackagePath,
    getCustomPackagesPath:    cfgGetCustomPackagesPath,
    getMicrosoftPackagesPath: cfgGetMicrosoftPackagesPath,
    getActiveXppConfig:       cfgGetActiveXppConfig,
  }),
}));
vi.mock('../../src/utils/operationLocks.js', () => ({
  withOperationLock: (_key: string, fn: () => any) => fn(),
}));
// The drive scan reads the real filesystem, which the fs/promises mock above
// does not serve — feed it the roots each test wants found instead.
vi.mock('../../src/utils/packagesRoot.js', async importOriginal => {
  const actual = await importOriginal<typeof import('../../src/utils/packagesRoot.js')>();
  return {
    packagesRoots: () => [...detectedRoots],
    findPackagesRoot: () => detectedRoots[0] ?? null,
    defaultPackagesRoot: () => detectedRoots[0] ?? 'C:\\AosService\\PackagesLocalDirectory',
    describePackagesRootScan: () => `Detected packages roots: ${detectedRoots.join(', ')}`,
    resolveIndexedFilePath: (file: string) => actual.resolveIndexedFilePath(file, { roots: detectedRoots }),
  };
});

import path from 'path';
import { runBpCheckTool } from '../../src/tools/sdlc/runBpCheck';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const CHE_PKG  = 'C:\\AOSService\\PackagesLocalDirectory';
const UDE_CUSTOM = 'D:\\Metadata\\CustomPackages';
const UDE_MS     = 'D:\\Metadata\\MicrosoftPackages';

const CHE_XPPBP = path.join(CHE_PKG,  'Bin', 'xppbp.exe');
const UDE_XPPBP = path.join(UDE_MS,   'Bin', 'xppbp.exe');

/** Allow fs.access only for the listed paths; all others reject with ENOENT. */
function allowPaths(paths: string[]) {
  accessMock.mockImplementation(async (p: string) => {
    const norm = (s: string) => s.replace(/\\/g, '/').toLowerCase();
    if (paths.some(a => norm(a) === norm(p))) return;
    throw Object.assign(new Error(`ENOENT: ${p}`), { code: 'ENOENT' });
  });
}

/** Returns captured args from execFileMock call N (0-based). */
function capturedArgs(callIndex = 0): string[] {
  return execFileMock.mock.calls[callIndex]?.[1] ?? [];
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('run_bp_check — path resolution', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    detectedRoots.splice(0, detectedRoots.length, CHE_PKG);
    cfgEnsureLoaded.mockResolvedValue(undefined);
    cfgGetModelName.mockReturnValue('MyModel');
    cfgGetProjectPath.mockResolvedValue(null);
    cfgGetPackagePath.mockReturnValue(null);
    cfgGetCustomPackagesPath.mockResolvedValue(null);
    cfgGetMicrosoftPackagesPath.mockResolvedValue(null);
    cfgGetActiveXppConfig.mockResolvedValue(null);
    execFileMock.mockImplementation((_file: string, _args: string[], _opts: any, cb: Function) => {
      cb(null, { stdout: '✅ no violations', stderr: '' });
    });
  });

  // -------------------------------------------------------------------------
  // Environment A — CHE: single PackagesLocalDirectory (Priority 3 probe)
  // -------------------------------------------------------------------------
  describe('Environment A — CHE (single PackagesLocalDirectory)', () => {
    it('resolves xppbp.exe from probed CHE path when no config is present', async () => {
      allowPaths([CHE_PKG, CHE_XPPBP]);

      const result = await runBpCheckTool({ modelName: 'MyModel' }, {});

      expect(result.isError).toBeFalsy();
      expect(execFileMock).toHaveBeenCalled();
      const [exe] = execFileMock.mock.calls[0];
      expect(exe).toBe(CHE_XPPBP);
    });

    it('passes -metadata= and -packagesRoot= pointing to the same CHE root', async () => {
      allowPaths([CHE_PKG, CHE_XPPBP]);

      await runBpCheckTool({ modelName: 'MyModel' }, {});

      // The first successful attempt may be colon or equals style; in either
      // case both metadata and compiler-metadata paths must resolve to CHE_PKG.
      const args = capturedArgs(0);
      const metaArg  = args.find(a => a.includes('metadata'));
      const compArg  = args.find(a => a.includes('packagesRoot') || a.includes('compilerMetadata'));
      expect(metaArg).toContain(CHE_PKG);
      expect(compArg).toContain(CHE_PKG);
    });

    it('follows the drive scan onto K: when C: has no AosService', async () => {
      const K_PKG   = 'K:\\AosService\\PackagesLocalDirectory';
      const K_XPPBP = path.join(K_PKG, 'Bin', 'xppbp.exe');
      detectedRoots.splice(0, detectedRoots.length, K_PKG);
      allowPaths([K_PKG, K_XPPBP]);

      const result = await runBpCheckTool({ modelName: 'MyModel' }, {});

      expect(result.isError).toBeFalsy();
      const [exe] = execFileMock.mock.calls[0];
      expect(exe).toBe(K_XPPBP);
    });

    // #769: the candidate list used to be hardcoded to C:/K:/J:/I:, so a VM
    // image that put AosService anywhere else resolved no xppbp at all.
    it('follows the drive scan onto J: — the drive newer VM images use', async () => {
      const J_PKG   = 'J:\\AosService\\PackagesLocalDirectory';
      const J_XPPBP = path.join(J_PKG, 'Bin', 'xppbp.exe');
      detectedRoots.splice(0, detectedRoots.length, J_PKG);
      allowPaths([J_PKG, J_XPPBP]);

      const result = await runBpCheckTool({ modelName: 'MyModel' }, {});

      expect(result.isError).toBeFalsy();
      const [exe] = execFileMock.mock.calls[0];
      expect(exe).toBe(J_XPPBP);
    });
  });

  // -------------------------------------------------------------------------
  // Environment B — UDE: separate custom and Microsoft/framework paths
  // -------------------------------------------------------------------------
  describe('Environment B — UDE (XPP config with separate paths)', () => {
    beforeEach(() => {
      cfgGetActiveXppConfig.mockResolvedValue({
        configName:           'uat',
        version:              '10.0.39',
        customPackagesPath:   UDE_CUSTOM,
        microsoftPackagesPath: UDE_MS,
        referencePackagesPaths: [],
      });
    });

    it('resolves xppbp.exe from microsoftPackagesPath (framework root)', async () => {
      allowPaths([UDE_CUSTOM, UDE_MS, UDE_XPPBP]);

      const result = await runBpCheckTool({ modelName: 'MyModel' }, {});

      expect(result.isError).toBeFalsy();
      const [exe] = execFileMock.mock.calls[0];
      expect(exe).toBe(UDE_XPPBP);
    });

    it('passes -metadata= pointing to customPackagesPath', async () => {
      allowPaths([UDE_CUSTOM, UDE_MS, UDE_XPPBP]);

      await runBpCheckTool({ modelName: 'MyModel' }, {});

      const args      = capturedArgs(0);
      const metaArg   = args.find(a => /^-metadata[:=]/.test(a));
      expect(metaArg).toContain(UDE_CUSTOM);
    });

    // The build writes `<modelStore>\<Model>\XppMetadata` (build_d365fo_project passes
    // -compilermetadata=<model store>), so that is the only root on a UDE box where the
    // module's compiler metadata exists. Aiming -compilerMetadata at the framework
    // directory instead makes xppbp report the checked element as never compiled and skip
    // every rule that reads compiled X++.
    it('passes -compilerMetadata= pointing to customPackagesPath (where the build writes it)', async () => {
      allowPaths([UDE_CUSTOM, UDE_MS, UDE_XPPBP]);

      await runBpCheckTool({ modelName: 'MyModel' }, {});

      const args    = capturedArgs(0);
      const compArg = args.find(a => a.includes('compilerMetadata'));
      expect(compArg).toContain(UDE_CUSTOM);
      expect(compArg).not.toContain(UDE_MS);
    });

    // Separate flag, separate root: referenced Microsoft modules resolve from their
    // binaries in the framework directory, which is what lets -compilerMetadata stay on
    // the model store.
    it('passes -packagesRoot= pointing to microsoftPackagesPath alongside it', async () => {
      allowPaths([UDE_CUSTOM, UDE_MS, UDE_XPPBP]);

      await runBpCheckTool({ modelName: 'MyModel' }, {});

      const args    = capturedArgs(0);
      const pkgArg  = args.find(a => a.includes('packagesRoot'));
      expect(pkgArg).toContain(UDE_MS);
      expect(pkgArg).not.toContain(UDE_CUSTOM);
    });

    it('does NOT consult configManager.getCustomPackagesPath when xppConfig is present', async () => {
      allowPaths([UDE_CUSTOM, UDE_MS, UDE_XPPBP]);

      await runBpCheckTool({ modelName: 'MyModel' }, {});

      // Priority 1 (XPP config) took effect — Priority 2 path must not have been called
      expect(cfgGetCustomPackagesPath).not.toHaveBeenCalled();
      expect(cfgGetMicrosoftPackagesPath).not.toHaveBeenCalled();
    });

    it('falls back to configManager paths when xppConfig returns null', async () => {
      cfgGetActiveXppConfig.mockResolvedValue(null);
      cfgGetCustomPackagesPath.mockResolvedValue(UDE_CUSTOM);
      cfgGetMicrosoftPackagesPath.mockResolvedValue(UDE_MS);
      allowPaths([UDE_CUSTOM, UDE_MS, UDE_XPPBP]);

      const result = await runBpCheckTool({ modelName: 'MyModel' }, {});

      expect(result.isError).toBeFalsy();
      expect(cfgGetCustomPackagesPath).toHaveBeenCalled();
      expect(cfgGetMicrosoftPackagesPath).toHaveBeenCalled();
    });
  });

  // -------------------------------------------------------------------------
  // params.packagePath override
  // -------------------------------------------------------------------------
  describe('params.packagePath explicit override', () => {
    it('uses params.packagePath for xppbp.exe resolution regardless of config', async () => {
      const OVERRIDE = 'E:\\CustomBinaries\\PackagesLocalDirectory';
      const OVERRIDE_XPPBP = path.join(OVERRIDE, 'Bin', 'xppbp.exe');
      allowPaths([OVERRIDE, OVERRIDE_XPPBP]);

      const result = await runBpCheckTool({ modelName: 'MyModel', packagePath: OVERRIDE }, {});

      expect(result.isError).toBeFalsy();
      const [exe] = execFileMock.mock.calls[0];
      expect(exe).toBe(OVERRIDE_XPPBP);
    });
  });

  // -------------------------------------------------------------------------
  // Environment C — traditional VM, single-root metadata outside PLD.
  // The custom packages live in a repo folder (D365FO_PACKAGE_PATH) whose
  // standard packages are symlinks into PackagesLocalDirectory; PLD itself
  // holds only the standard packages. The drive scan still finds PLD, and the
  // module was looked for there: "No module with the name 'MyModel' could be
  // found under the source path 'K:\AosService\PackagesLocalDirectory'".
  // -------------------------------------------------------------------------
  describe('Environment C — single-root metadata outside PackagesLocalDirectory', () => {
    const REPO_METADATA = 'K:\\Repo\\Main\\Metadata';
    const REPO_XPPBP    = path.join(REPO_METADATA, 'Bin', 'xppbp.exe');
    const K_PKG         = 'K:\\AosService\\PackagesLocalDirectory';
    const K_XPPBP       = path.join(K_PKG, 'Bin', 'xppbp.exe');

    beforeEach(() => {
      detectedRoots.splice(0, detectedRoots.length, K_PKG);
      allowPaths([REPO_METADATA, REPO_XPPBP, K_PKG, K_XPPBP]);
    });

    function expectRootsAt(root: string) {
      const args = capturedArgs(0);
      const metaArg = args.find(a => /^-metadata[:=]/.test(a));
      const compArg = args.find(a => /^-compilerMetadata[:=]/.test(a));
      expect(metaArg).toContain(root);
      expect(compArg).toContain(root);
      expect(args.join(' ')).not.toContain(K_PKG);
    }

    it('reads metadata from D365FO_PACKAGE_PATH, not the scanned PackagesLocalDirectory', async () => {
      cfgGetPackagePath.mockReturnValue(REPO_METADATA);

      const result = await runBpCheckTool(
        { modelName: 'MyModel', objects: [{ objectName: 'MyClass', objectType: 'class' }] }, {});

      expect(result.isError).toBeFalsy();
      expectRootsAt(REPO_METADATA);
    });

    it('reads metadata from params.packagePath, not the scanned PackagesLocalDirectory', async () => {
      const result = await runBpCheckTool(
        { modelName: 'MyModel', packagePath: REPO_METADATA, objects: [{ objectName: 'MyClass', objectType: 'class' }] }, {});

      expect(result.isError).toBeFalsy();
      expectRootsAt(REPO_METADATA);
    });
  });

  // -------------------------------------------------------------------------
  // Error paths
  // -------------------------------------------------------------------------
  describe('Error paths', () => {
    it('returns error when model name cannot be determined', async () => {
      cfgGetModelName.mockReturnValue(null);

      const result = await runBpCheckTool({}, {});

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('Cannot determine model name');
      expect(execFileMock).not.toHaveBeenCalled();
    });

    it('returns error when xppbp.exe is not found at resolved path', async () => {
      allowPaths([CHE_PKG]); // directory exists but xppbp.exe does not

      const result = await runBpCheckTool({ modelName: 'MyModel' }, {});

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('xppbp.exe not found');
      expect(execFileMock).not.toHaveBeenCalled();
    });

    it('returns error when no package path can be resolved at all', async () => {
      // fs.access always rejects → no CHE probe candidate found, no xppbp.exe
      accessMock.mockRejectedValue(Object.assign(new Error('ENOENT'), { code: 'ENOENT' }));

      const result = await runBpCheckTool({ modelName: 'MyModel' }, {});

      expect(result.isError).toBe(true);
    });
  });
});

// ---------------------------------------------------------------------------
// CLI flag styles
// ---------------------------------------------------------------------------
describe('run_bp_check — CLI flag style fallback chain', () => {
  const HELP_OUTPUT = 'X++ Best Practice Options:\n  -metadata:<path>\n';

  beforeEach(() => {
    vi.resetAllMocks();
    detectedRoots.splice(0, detectedRoots.length, CHE_PKG);
    cfgEnsureLoaded.mockResolvedValue(undefined);
    cfgGetModelName.mockReturnValue('MyModel');
    cfgGetProjectPath.mockResolvedValue(null);
    cfgGetPackagePath.mockReturnValue(null);
    cfgGetCustomPackagesPath.mockResolvedValue(null);
    cfgGetMicrosoftPackagesPath.mockResolvedValue(null);
    cfgGetActiveXppConfig.mockResolvedValue(null);
    allowPaths([CHE_PKG, CHE_XPPBP]);
  });

  it('succeeds on Attempt 1 and does not try further attempts', async () => {
    execFileMock.mockImplementation((_f: string, _a: string[], _o: any, cb: Function) => {
      cb(null, { stdout: '✅ no violations', stderr: '' });
    });

    await runBpCheckTool({ modelName: 'MyModel' }, {});

    expect(execFileMock).toHaveBeenCalledTimes(1);
  });

  it('falls through to Attempt 2 when Attempt 1 returns help text', async () => {
    let callCount = 0;
    execFileMock.mockImplementation((_f: string, _a: string[], _o: any, cb: Function) => {
      callCount++;
      if (callCount === 1) cb(null, { stdout: HELP_OUTPUT, stderr: '' });
      else                 cb(null, { stdout: '✅ passed', stderr: '' });
    });

    const result = await runBpCheckTool({ modelName: 'MyModel' }, {});

    expect(result.isError).toBeFalsy();
    expect(execFileMock).toHaveBeenCalledTimes(2);
  });

  it('falls through to Attempt 3 when Attempts 1+2 return help text', async () => {
    let callCount = 0;
    execFileMock.mockImplementation((_f: string, _a: string[], _o: any, cb: Function) => {
      callCount++;
      if (callCount <= 2) cb(null, { stdout: HELP_OUTPUT, stderr: '' });
      else                cb(null, { stdout: '✅ passed', stderr: '' });
    });

    const result = await runBpCheckTool({ modelName: 'MyModel' }, {});

    expect(result.isError).toBeFalsy();
    expect(execFileMock).toHaveBeenCalledTimes(3);
  });

  it('falls through to Attempt 4 when Attempts 1–3 return help text', async () => {
    let callCount = 0;
    execFileMock.mockImplementation((_f: string, _a: string[], _o: any, cb: Function) => {
      callCount++;
      if (callCount <= 3) cb(null, { stdout: HELP_OUTPUT, stderr: '' });
      else                cb(null, { stdout: '✅ passed', stderr: '' });
    });

    const result = await runBpCheckTool({ modelName: 'MyModel' }, {});

    expect(result.isError).toBeFalsy();
    expect(execFileMock).toHaveBeenCalledTimes(4);
  });

  it('returns error message listing all four attempts when all return help text', async () => {
    execFileMock.mockImplementation((_f: string, _a: string[], _o: any, cb: Function) => {
      cb(null, { stdout: HELP_OUTPUT, stderr: '' });
    });

    const result = await runBpCheckTool({ modelName: 'MyModel' }, {});

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('four flag-style attempts');
    expect(execFileMock).toHaveBeenCalledTimes(4);
  });

  it('Attempt 1 uses -compilerMetadata: (colon) style', async () => {
    execFileMock.mockImplementation((_f: string, _a: string[], _o: any, cb: Function) => {
      cb(null, { stdout: '✅', stderr: '' });
    });

    await runBpCheckTool({ modelName: 'MyModel' }, {});

    const args = capturedArgs(0);
    expect(args.some(a => /^-compilerMetadata:/.test(a))).toBe(true);
    expect(args.some(a => /^-metadata:/.test(a))).toBe(true);
  });

  it('Attempt 2 uses -compilerMetadata= (equals) style', async () => {
    let callCount = 0;
    execFileMock.mockImplementation((_f: string, _a: string[], _o: any, cb: Function) => {
      callCount++;
      if (callCount === 1) cb(null, { stdout: HELP_OUTPUT, stderr: '' });
      else                 cb(null, { stdout: '✅', stderr: '' });
    });

    await runBpCheckTool({ modelName: 'MyModel' }, {});

    const args = capturedArgs(1);
    expect(args.some(a => /^-compilerMetadata=/.test(a))).toBe(true);
    expect(args.some(a => /^-metadata=/.test(a))).toBe(true);
  });

  it('Attempt 3 uses -packagesRoot= (equals) style', async () => {
    let callCount = 0;
    execFileMock.mockImplementation((_f: string, _a: string[], _o: any, cb: Function) => {
      callCount++;
      if (callCount <= 2) cb(null, { stdout: HELP_OUTPUT, stderr: '' });
      else                cb(null, { stdout: '✅', stderr: '' });
    });

    await runBpCheckTool({ modelName: 'MyModel' }, {});

    const args = capturedArgs(2);
    expect(args.some(a => /^-packagesRoot=/.test(a))).toBe(true);
    expect(args.some(a => /^-metadata=/.test(a))).toBe(true);
  });

  it('Attempt 4 uses -packagesRoot: (colon) style', async () => {
    let callCount = 0;
    execFileMock.mockImplementation((_f: string, _a: string[], _o: any, cb: Function) => {
      callCount++;
      if (callCount <= 3) cb(null, { stdout: HELP_OUTPUT, stderr: '' });
      else                cb(null, { stdout: '✅', stderr: '' });
    });

    await runBpCheckTool({ modelName: 'MyModel' }, {});

    const args = capturedArgs(3);
    expect(args.some(a => /^-packagesRoot:/.test(a))).toBe(true);
    expect(args.some(a => /^-metadata:/.test(a))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// BP violation detection
// ---------------------------------------------------------------------------
describe('run_bp_check — violation detection', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    detectedRoots.splice(0, detectedRoots.length, CHE_PKG);
    cfgEnsureLoaded.mockResolvedValue(undefined);
    cfgGetModelName.mockReturnValue('MyModel');
    cfgGetProjectPath.mockResolvedValue(null);
    cfgGetPackagePath.mockReturnValue(null);
    cfgGetCustomPackagesPath.mockResolvedValue(null);
    cfgGetMicrosoftPackagesPath.mockResolvedValue(null);
    cfgGetActiveXppConfig.mockResolvedValue(null);
    allowPaths([CHE_PKG, CHE_XPPBP]);
  });

  it('reports ✅ when output contains no violations', async () => {
    execFileMock.mockImplementation((_f: string, _a: string[], _o: any, cb: Function) => {
      cb(null, { stdout: 'Errors: 0\nWarnings: 0', stderr: '' });
    });

    const result = await runBpCheckTool({ modelName: 'MyModel' }, {});

    expect(result.isError).toBeFalsy();
    expect(result.content[0].text).toContain('✅ BP Check passed');
  });

  it('reports ⚠️ when output contains BPError', async () => {
    execFileMock.mockImplementation((_f: string, _a: string[], _o: any, cb: Function) => {
      cb(null, { stdout: 'BPError: LocalVariableNotUsed\nErrors: 1', stderr: '' });
    });

    const result = await runBpCheckTool({ modelName: 'MyModel' }, {});

    expect(result.isError).toBeFalsy();
    expect(result.content[0].text).toContain('⚠️ BP Check completed with issues');
  });

  it('reports ⚠️ when Warnings counter is non-zero', async () => {
    execFileMock.mockImplementation((_f: string, _a: string[], _o: any, cb: Function) => {
      cb(null, { stdout: 'Warnings: 3', stderr: '' });
    });

    const result = await runBpCheckTool({ modelName: 'MyModel' }, {});

    expect(result.content[0].text).toContain('⚠️');
  });

  it('includes filter name in output when targetFilter is supplied', async () => {
    execFileMock.mockImplementation((_f: string, _a: string[], _o: any, cb: Function) => {
      cb(null, { stdout: '✅', stderr: '' });
    });

    const result = await runBpCheckTool(
      { modelName: 'MyModel', targetFilter: 'MyClass', targetElementType: 'class' },
      {},
    );

    expect(result.content[0].text).toContain('Filter: class:MyClass');
    const args = capturedArgs(0);
    expect(args.some(a => a.includes('MyClass'))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Finding #25 (2026-07-21 sweep): run_bp_check(targetFilter=…) does not scope
//
// `targetFilter=ConDemoCompanyReader, targetElementType=class` still processed
// 2 elements and returned only TABLE warnings — attribution had to be done by
// reading rule names. Two causes in the very first attempt, which is the one
// that succeeds on this VM:
//   • it passed `-all` (check the whole model) alongside the filter, and
//   • it expressed the filter as `-filter:<name>`, which this xppbp does not
//     recognise, so the scope was silently dropped — and targetElementType was
//     not carried at all outside the equals style.
// ---------------------------------------------------------------------------
describe('run_bp_check — targetFilter actually scopes (#25)', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    detectedRoots.splice(0, detectedRoots.length, CHE_PKG);
    cfgEnsureLoaded.mockResolvedValue(undefined);
    cfgGetModelName.mockReturnValue('MyModel');
    cfgGetProjectPath.mockResolvedValue(null);
    cfgGetPackagePath.mockReturnValue(null);
    cfgGetCustomPackagesPath.mockResolvedValue(null);
    cfgGetMicrosoftPackagesPath.mockResolvedValue(null);
    cfgGetActiveXppConfig.mockResolvedValue(null);
    allowPaths([CHE_PKG, CHE_XPPBP]);
    execFileMock.mockImplementation((_f: string, _a: string[], _o: any, cb: Function) => {
      cb(null, { stdout: '✅', stderr: '' });
    });
  });

  it('does NOT pass -all together with a filter (that is what checked the whole model)', async () => {
    await runBpCheckTool(
      { modelName: 'MyModel', targetFilter: 'ConDemoCompanyReader', targetElementType: 'class' },
      {},
    );

    const args = capturedArgs(0);
    expect(args).not.toContain('-all');
    expect(args).toContain('class:ConDemoCompanyReader');
  });

  it('carries targetElementType in the very first attempt, not only in the equals style', async () => {
    await runBpCheckTool(
      { modelName: 'MyModel', targetFilter: 'ConDemoTicket', targetElementType: 'table' },
      {},
    );

    expect(capturedArgs(0)).toContain('table:ConDemoTicket');
    // The unrecognised flag form is gone.
    expect(capturedArgs(0).some(a => a.startsWith('-filter'))).toBe(false);
  });

  it('still passes -all when no filter is requested', async () => {
    await runBpCheckTool({ modelName: 'MyModel' }, {});
    expect(capturedArgs(0)).toContain('-all');
  });

  it('reports honestly when xppbp returned findings for other elements', async () => {
    execFileMock.mockImplementation((_f: string, _a: string[], _o: any, cb: Function) => {
      cb(null, {
        stdout:
          'BPErrorTableMissingFormRef: K:\\Pkg\\Contoso\\Contoso\\AxTable\\ConDemoTicket.xml\n' +
          'BPErrorTableFieldGroupEmpty: K:\\Pkg\\Contoso\\Contoso\\AxTable\\ConDemoLine.xml\n',
        stderr: '',
      });
    });

    const result = await runBpCheckTool(
      { modelName: 'MyModel', targetFilter: 'ConDemoCompanyReader', targetElementType: 'class' },
      {},
    );
    const text = result.content[0].text as string;

    expect(text).toContain('Scope NOT honoured');
    expect(text).toContain('ConDemoTicket');
    expect(text).toContain('ConDemoLine');
  });

  it('confirms the scope when every finding belongs to the filtered element', async () => {
    execFileMock.mockImplementation((_f: string, _a: string[], _o: any, cb: Function) => {
      cb(null, {
        stdout: 'BPErrorXmlDocMissing: K:\\Pkg\\Contoso\\Contoso\\AxClass\\ConDemoCompanyReader.xml\n',
        stderr: '',
      });
    });

    const result = await runBpCheckTool(
      { modelName: 'MyModel', targetFilter: 'ConDemoCompanyReader', targetElementType: 'class' },
      {},
    );

    expect(result.content[0].text as string).toContain('Scope: honoured');
  });
});

// ---------------------------------------------------------------------------
// #828: batch form + no silent `class` default
//
// Checking three objects used to cost four sequential calls (~64 s, 4 round
// trips) and repeated the whole xppbp preamble each time — and the one call
// that omitted targetElementType silently checked `class:<Table>`.
// ---------------------------------------------------------------------------

/** Minimal symbol-index stand-in that serves lookupSymbolsNocase queries. */
function fakeContext(rows: Array<{ name: string; type: string }>) {
  const db = {
    prepare: (sql: string) => ({
      get: () => undefined,
      all: (...params: any[]) => {
        // Exact probe: (name, ...types, limit). FTS probe: (matchExpr, name, ...types, limit).
        const isFts = /symbols_fts/.test(sql);
        const name = String(isFts ? params[1] : params[0]);
        const types = params.slice(isFts ? 2 : 1, -1) as string[];
        return rows
          .filter(r => r.name.toLowerCase() === name.toLowerCase())
          .filter(r => types.length === 0 || types.includes(r.type))
          .map(r => ({ name: r.name, type: r.type, model: 'MyModel', extends_class: null, file_path: null }));
      },
    }),
  };
  return { symbolIndex: { getReadDb: () => db } };
}

/** The positional `<type>:<Name>` selector xppbp was invoked with. */
function selectorOf(args: string[]): string {
  return args.find(a => !a.startsWith('-')) ?? '-all';
}

describe('run_bp_check — batch objects[] (#828)', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    detectedRoots.splice(0, detectedRoots.length, CHE_PKG);
    cfgEnsureLoaded.mockResolvedValue(undefined);
    cfgGetModelName.mockReturnValue('MyModel');
    cfgGetProjectPath.mockResolvedValue(null);
    cfgGetPackagePath.mockReturnValue(null);
    cfgGetCustomPackagesPath.mockResolvedValue(null);
    cfgGetMicrosoftPackagesPath.mockResolvedValue(null);
    cfgGetActiveXppConfig.mockResolvedValue(null);
    allowPaths([CHE_PKG, CHE_XPPBP]);
    execFileMock.mockImplementation((_f: string, _a: string[], _o: any, cb: Function) => {
      cb(null, { stdout: '✅', stderr: '' });
    });
  });

  it('checks every object in one call, one xppbp run each', async () => {
    const result = await runBpCheckTool(
      {
        modelName: 'MyModel',
        objects: [
          { objectType: 'table', objectName: 'ConDemoTicket' },
          { objectType: 'class', objectName: 'ConDemoTicket_Extension' },
          { objectType: 'enum',  objectName: 'ConDemoStatus' },
        ],
      },
      {},
    );

    expect(result.isError).toBeFalsy();
    expect(execFileMock).toHaveBeenCalledTimes(3);
    expect(selectorOf(capturedArgs(0))).toBe('table:ConDemoTicket');
    expect(selectorOf(capturedArgs(1))).toBe('class:ConDemoTicket_Extension');
    expect(selectorOf(capturedArgs(2))).toBe('enum:ConDemoStatus');

    const text = result.content[0].text as string;
    expect(text).toContain('3 objects checked');
    expect(text).toContain('── table:ConDemoTicket ──');
    expect(text).toContain('── class:ConDemoTicket_Extension ──');
    expect(text).toContain('── enum:ConDemoStatus ──');
  });

  it('emits the repeated xppbp preamble once and groups findings per object', async () => {
    const preamble = (mb: number) =>
      'Microsoft (R) X++ Best Practice Tool\n' +
      `Memory usage at start of execution is ${mb} MB\n` +
      'Enabled rules: ALL\n';
    execFileMock.mockImplementation((_f: string, a: string[], _o: any, cb: Function) => {
      const sel = selectorOf(a);
      const finding = sel.startsWith('table')
        ? 'BPErrorTableMissingFormRef: K:\\Pkg\\M\\M\\AxTable\\ConDemoTicket.xml\nErrors: 1'
        : 'Errors: 0\nWarnings: 0';
      cb(null, { stdout: preamble(sel.startsWith('table') ? 27 : 28) + finding, stderr: '' });
    });

    const result = await runBpCheckTool(
      {
        modelName: 'MyModel',
        objects: [
          { objectType: 'table', objectName: 'ConDemoTicket' },
          { objectType: 'enum',  objectName: 'ConDemoStatus' },
        ],
      },
      {},
    );

    const text = result.content[0].text as string;
    // Banner and enabled-rules line appear exactly once, in the shared block…
    expect(text.match(/Microsoft \(R\) X\+\+ Best Practice Tool/g)).toHaveLength(1);
    expect(text.match(/Enabled rules: ALL/g)).toHaveLength(1);
    // …even though the memory counter differed by a megabyte between runs.
    expect(text.match(/Memory usage at start of execution/g)).toHaveLength(1);
    expect(text).toContain('Shared xppbp preamble');
    // The findings themselves stay attached to their object.
    expect(text).toContain('BPErrorTableMissingFormRef');
    expect(text).toContain('⚠️ BP Check completed with issues');
    expect(text).toContain('2 objects checked, 1 with findings');
  });

  it('reuses the flag style that worked, instead of re-walking the fallback chain', async () => {
    const HELP_OUTPUT = 'X++ Best Practice Options:\n  -metadata:<path>\n';
    execFileMock.mockImplementation((_f: string, a: string[], _o: any, cb: Function) => {
      // Only the equals style is understood by this xppbp.
      if (a.some(x => /^-metadata:/.test(x))) cb(null, { stdout: HELP_OUTPUT, stderr: '' });
      else                                    cb(null, { stdout: '✅', stderr: '' });
    });

    await runBpCheckTool(
      {
        modelName: 'MyModel',
        objects: [
          { objectType: 'table', objectName: 'A' },
          { objectType: 'table', objectName: 'B' },
          { objectType: 'table', objectName: 'C' },
        ],
      },
      {},
    );

    // Object 1 pays attempts 1+2; objects 2 and 3 start straight at attempt 2.
    expect(execFileMock).toHaveBeenCalledTimes(4);
  });

  it('accepts bare strings as one-element entries when the type is resolvable', async () => {
    const ctx = fakeContext([{ name: 'ConDemoTicket', type: 'table' }]);

    const result = await runBpCheckTool({ modelName: 'MyModel', objects: ['ConDemoTicket'] }, ctx);

    expect(result.isError).toBeFalsy();
    expect(selectorOf(capturedArgs(0))).toBe('table:ConDemoTicket');
  });

  it('rejects an objects[] with no usable entry', async () => {
    const result = await runBpCheckTool({ modelName: 'MyModel', objects: [{ objectType: 'table' }] }, {});

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('no usable entry');
    expect(execFileMock).not.toHaveBeenCalled();
  });

  it('keeps the single-target form working and unchanged', async () => {
    const result = await runBpCheckTool(
      { modelName: 'MyModel', targetFilter: 'ConDemoTicket', targetElementType: 'table' },
      {},
    );

    const text = result.content[0].text as string;
    expect(execFileMock).toHaveBeenCalledTimes(1);
    expect(text).toContain('Filter: table:ConDemoTicket');
    expect(text).not.toContain('objects checked');
  });
});

// ---------------------------------------------------------------------------
// The build-freshness line, with the object paths it needs to be true.
//
// Passing no paths left describeBuildFreshness unable to compare "last built"
// against "last written", so it reported the newest recorded success as-is —
// a green verdict for objects written long after that build.
// ---------------------------------------------------------------------------

describe('run_bp_check — build freshness reflects THESE objects', () => {
  let dataDir: string;
  let objectPath: string;

  /** Symbol index that answers the path probe and carries a marker directory. */
  const contextWithPath = () => ({
    symbolIndex: {
      dataDir,
      getReadDb: () => ({
        prepare: (sql: string) => ({
          get: () => undefined,
          all: (...params: any[]) => {
            const isFts = /symbols_fts/.test(sql);
            const name = String(isFts ? params[1] : params[0]);
            return name === 'ConDemoTicket'
              ? [{ name, type: 'table', model: 'MyModel', extends_class: null, file_path: objectPath }]
              : [];
          },
        }),
      }),
    },
  });

  beforeEach(() => {
    vi.resetAllMocks();
    detectedRoots.splice(0, detectedRoots.length, CHE_PKG);
    cfgEnsureLoaded.mockResolvedValue(undefined);
    cfgGetModelName.mockReturnValue('MyModel');
    cfgGetProjectPath.mockResolvedValue(null);
    cfgGetPackagePath.mockReturnValue(null);
    cfgGetCustomPackagesPath.mockResolvedValue(null);
    cfgGetMicrosoftPackagesPath.mockResolvedValue(null);
    cfgGetActiveXppConfig.mockResolvedValue(null);
    allowPaths([CHE_PKG, CHE_XPPBP]);
    execFileMock.mockImplementation((_f: string, _a: string[], _o: any, cb: Function) => {
      cb(null, { stdout: '✅', stderr: '' });
    });

    dataDir = realFs.mkdtempSync(nodePath.join(os.tmpdir(), 'd365fo-bpfresh-'));
    objectPath = nodePath.join(dataDir, 'ConDemoTicket.xml');
  });

  afterEach(() => {
    realFs.rmSync(dataDir, { recursive: true, force: true });
  });

  it('calls a green build STALE when the object was written after it', async () => {
    recordBuild(dataDir, 'MyModel', {
      builtAt: new Date(Date.now() - 60_000).toISOString(),
      fullBuild: true,
      succeeded: true,
    });
    realFs.writeFileSync(objectPath, '<AxTable/>');

    const result = await runBpCheckTool(
      { modelName: 'MyModel', objects: [{ objectType: 'table', objectName: 'ConDemoTicket' }] },
      contextWithPath(),
    );

    const text = result.content[0].text as string;
    expect(text).toContain('Stale');
    expect(text).not.toContain('✅ Compiled');
  });

  it('calls it STALE too when the index holds the package-relative path of a full build', async () => {
    recordBuild(dataDir, 'MyModel', {
      builtAt: new Date(Date.now() - 60_000).toISOString(),
      fullBuild: true,
      succeeded: true,
    });
    realFs.writeFileSync(objectPath, '<AxTable/>');
    objectPath = 'ConDemoTicket.xml';
    detectedRoots.push(dataDir);

    const result = await runBpCheckTool(
      { modelName: 'MyModel', objects: [{ objectType: 'table', objectName: 'ConDemoTicket' }] },
      contextWithPath(),
    );

    expect(result.content[0].text as string).toContain('Stale');
  });

  it('still confirms a build that came after the write', async () => {
    realFs.writeFileSync(objectPath, '<AxTable/>');
    recordBuild(dataDir, 'MyModel', {
      builtAt: new Date(Date.now() + 60_000).toISOString(),
      fullBuild: true,
      succeeded: true,
    });

    const result = await runBpCheckTool(
      { modelName: 'MyModel', objects: [{ objectType: 'table', objectName: 'ConDemoTicket' }] },
      contextWithPath(),
    );

    expect(result.content[0].text as string).toContain('✅ Compiled');
  });

  // Run 7b8de4ba read "✅ BP Check passed — 3 objects checked, 0 with findings"
  // sitting directly above "⚠️ Not compiled", 54 s before its first build, and
  // met two build failures after it. The caveat was already on the next line; the
  // tick above it is what got believed. So the tick has to go.
  it('withholds the tick when nothing has ever compiled the model', async () => {
    realFs.writeFileSync(objectPath, '<AxTable/>');
    // No recordBuild at all — the state run 7b8de4ba was in.

    const result = await runBpCheckTool(
      { modelName: 'MyModel', objects: [{ objectType: 'table', objectName: 'ConDemoTicket' }] },
      contextWithPath(),
    );

    const text = result.content[0].text as string;
    expect(text).toContain('⚠️ BP clean, NOT compiled');
    expect(text).not.toContain('✅ BP Check passed');
    // The check still ran and still reports — this changes the claim, not the
    // check. Scope and xppbp's own output survive untouched.
    expect(text).toContain('Filter: table:ConDemoTicket');
    expect(text).toContain('Not compiled');
    expect(result.isError).toBeFalsy();
  });

  it('withholds it for a stale build too — same thing to the caller', async () => {
    recordBuild(dataDir, 'MyModel', {
      builtAt: new Date(Date.now() - 60_000).toISOString(),
      fullBuild: true,
      succeeded: true,
    });
    realFs.writeFileSync(objectPath, '<AxTable/>');

    const text = (await runBpCheckTool(
      { modelName: 'MyModel', objects: [{ objectType: 'table', objectName: 'ConDemoTicket' }] },
      contextWithPath(),
    )).content[0].text as string;

    expect(text).toContain('⚠️ BP clean, build is STALE');
    expect(text).not.toContain('✅ BP Check passed');
  });

  it('gives the tick back once a full build covers the write', async () => {
    realFs.writeFileSync(objectPath, '<AxTable/>');
    recordBuild(dataDir, 'MyModel', {
      builtAt: new Date(Date.now() + 60_000).toISOString(),
      fullBuild: true,
      succeeded: true,
    });

    const text = (await runBpCheckTool(
      { modelName: 'MyModel', objects: [{ objectType: 'table', objectName: 'ConDemoTicket' }] },
      contextWithPath(),
    )).content[0].text as string;

    expect(text).toContain('✅ BP Check passed');
  });

  it('leaves a findings verdict alone — it was never the misleading one', async () => {
    execFileMock.mockImplementation((_f: string, _a: string[], _o: any, cb: Function) => {
      cb(null, { stdout: 'BPError: LocalVariableNotUsed\nErrors: 1', stderr: '' });
    });
    realFs.writeFileSync(objectPath, '<AxTable/>');

    const text = (await runBpCheckTool(
      { modelName: 'MyModel', objects: [{ objectType: 'table', objectName: 'ConDemoTicket' }] },
      contextWithPath(),
    )).content[0].text as string;

    expect(text).toContain('⚠️ BP Check completed with issues');
    expect(text).not.toContain('BP clean');
  });
});

// Unknown freshness must not manufacture a warning: with no dataDir there is no
// marker to read, so the tool has learned nothing that would justify one. A
// caveat printed on no evidence is the kind that gets tuned out.
describe('run_bp_check — no build marker to read', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    detectedRoots.splice(0, detectedRoots.length, CHE_PKG);
    cfgEnsureLoaded.mockResolvedValue(undefined);
    cfgGetModelName.mockReturnValue('MyModel');
    cfgGetProjectPath.mockResolvedValue(null);
    cfgGetPackagePath.mockReturnValue(null);
    cfgGetCustomPackagesPath.mockResolvedValue(null);
    cfgGetMicrosoftPackagesPath.mockResolvedValue(null);
    cfgGetActiveXppConfig.mockResolvedValue(null);
    allowPaths([CHE_PKG, CHE_XPPBP]);
  });

  it('keeps the plain pass when freshness is unknown', async () => {
    execFileMock.mockImplementation((_f: string, _a: string[], _o: any, cb: Function) => {
      cb(null, { stdout: 'Errors: 0\nWarnings: 0', stderr: '' });
    });

    const text = (await runBpCheckTool({ modelName: 'MyModel' }, {})).content[0].text as string;

    expect(text).toContain('✅ BP Check passed');
    expect(text).not.toContain('BP clean');
  });
});

describe('run_bp_check — omitted element type never defaults to class (#828)', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    detectedRoots.splice(0, detectedRoots.length, CHE_PKG);
    cfgEnsureLoaded.mockResolvedValue(undefined);
    cfgGetModelName.mockReturnValue('MyModel');
    cfgGetProjectPath.mockResolvedValue(null);
    cfgGetPackagePath.mockReturnValue(null);
    cfgGetCustomPackagesPath.mockResolvedValue(null);
    cfgGetMicrosoftPackagesPath.mockResolvedValue(null);
    cfgGetActiveXppConfig.mockResolvedValue(null);
    allowPaths([CHE_PKG, CHE_XPPBP]);
    execFileMock.mockImplementation((_f: string, _a: string[], _o: any, cb: Function) => {
      cb(null, { stdout: '✅', stderr: '' });
    });
  });

  it('resolves the type from the symbol index — a table checks as table, not class', async () => {
    const ctx = fakeContext([{ name: 'ConDemoTicket', type: 'table' }]);

    const result = await runBpCheckTool({ modelName: 'MyModel', targetFilter: 'ConDemoTicket' }, ctx);

    expect(result.isError).toBeFalsy();
    expect(selectorOf(capturedArgs(0))).toBe('table:ConDemoTicket');
    expect(result.content[0].text).toContain('Filter: table:ConDemoTicket');
  });

  it('resolves a class extension (an AxClass carrying [ExtensionOf]) as class', async () => {
    const ctx = fakeContext([{ name: 'ConDemoTicket_Extension', type: 'class-extension' }]);

    await runBpCheckTool({ modelName: 'MyModel', objects: [{ objectName: 'ConDemoTicket_Extension' }] }, ctx);

    expect(selectorOf(capturedArgs(0))).toBe('class:ConDemoTicket_Extension');
  });

  it('errors instead of guessing when the name is not indexed', async () => {
    const ctx = fakeContext([]);

    const result = await runBpCheckTool({ modelName: 'MyModel', targetFilter: 'Unknown' }, ctx);

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('Cannot determine the element type');
    expect(execFileMock).not.toHaveBeenCalled();
  });

  it('errors when the name is ambiguous across element kinds', async () => {
    const ctx = fakeContext([
      { name: 'ConDemo', type: 'table' },
      { name: 'ConDemo', type: 'class' },
    ]);

    const result = await runBpCheckTool({ modelName: 'MyModel', targetFilter: 'ConDemo' }, ctx);

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('ambiguous');
    expect(execFileMock).not.toHaveBeenCalled();
  });

  it('errors when no symbol index is available at all', async () => {
    const result = await runBpCheckTool({ modelName: 'MyModel', targetFilter: 'ConDemoTicket' }, {});

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('symbol index is not available');
    expect(execFileMock).not.toHaveBeenCalled();
  });

  it('reports every unresolvable object of a batch in one error', async () => {
    const ctx = fakeContext([{ name: 'ConDemoTicket', type: 'table' }]);

    const result = await runBpCheckTool(
      { modelName: 'MyModel', objects: ['ConDemoTicket', 'Ghost1', 'Ghost2'] },
      ctx,
    );

    expect(result.isError).toBe(true);
    const text = result.content[0].text as string;
    expect(text).toContain('Ghost1');
    expect(text).toContain('Ghost2');
    expect(execFileMock).not.toHaveBeenCalled();
  });

  it('still runs the whole model when neither objects nor targetFilter is given', async () => {
    const result = await runBpCheckTool({ modelName: 'MyModel' }, {});

    expect(result.isError).toBeFalsy();
    expect(capturedArgs(0)).toContain('-all');
  });
});

describe('splitSharedPreamble (#828 helper)', () => {
  it('returns a single output untouched — there is nothing to share', async () => {
    const { splitSharedPreamble } = await import('../../src/tools/sdlc/runBpCheck');
    const { preamble, bodies } = splitSharedPreamble(['banner\nErrors: 0']);
    expect(preamble).toEqual([]);
    expect(bodies[0].join('\n')).toBe('banner\nErrors: 0');
  });

  it('stops at the first finding line even when it is common to every output', async () => {
    const { splitSharedPreamble } = await import('../../src/tools/sdlc/runBpCheck');
    const out = 'banner\nBPErrorXmlDocMissing: same\ntail';
    const { preamble, bodies } = splitSharedPreamble([out, out]);
    expect(preamble).toEqual(['banner']);
    expect(bodies[0].join('\n')).toContain('BPErrorXmlDocMissing');
  });
});

describe('extractReportedElements (#25 helper)', () => {
  it('reads element names out of AOT paths and quoted references', async () => {
    const { extractReportedElements } = await import('../../src/tools/sdlc/runBpCheck');
    expect(extractReportedElements('warn K:\\Pkg\\M\\M\\AxTable\\ConDemoTicket.xml')).toContain('ConDemoTicket');
    expect(extractReportedElements("BPError: table 'ConDemoLine' is bad")).toContain('ConDemoLine');
    expect(extractReportedElements('no elements here')).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Audit of run 810e9f6e: a check that never ran, reported as a pass.
//
// The call asked for objectType "table-extension" — the same kebab-case
// vocabulary verify_d365fo_project documents. It was lowercased and handed
// straight to xppbp, which answered "The element type 'table-extension' is
// invalid" and evaluated nothing. That output has no BPError and no non-zero
// counter, so hasIssues() said false and the object rendered as `✅ clean`.
// Two extensions were declared BP-clean without a single rule running.
// ---------------------------------------------------------------------------

describe('normalizeElementType', () => {
  it('translates the kebab-case objectType the other tools take', async () => {
    const { normalizeElementType } = await import('../../src/tools/sdlc/runBpCheck');
    expect(normalizeElementType('table-extension')).toBe('tableextension');
    expect(normalizeElementType('form-extension')).toBe('formextension');
  });

  it('keeps a class extension checking as a class', async () => {
    const { normalizeElementType } = await import('../../src/tools/sdlc/runBpCheck');
    expect(normalizeElementType('class-extension')).toBe('class');
  });

  it("accepts xppbp's own spelling unchanged", async () => {
    const { normalizeElementType } = await import('../../src/tools/sdlc/runBpCheck');
    expect(normalizeElementType('TableExtension')).toBe('tableextension');
    expect(normalizeElementType('Class')).toBe('class');
  });
});

describe('describeNonRun', () => {
  it('explains that xppbp cannot check an enum or EDT extension instead of listing "translatable" types', async () => {
    // Phase F (L3-print-mgmt-doctype-extension): xppbp's own rejection lists every element
    // type it knows and neither EnumExtension nor an EDT extension is among them.
    const { describeNonRun, normalizeElementType } = await import('../../src/tools/sdlc/runBpCheck');
    const out = "The element type 'enumextension' is invalid. Supported types are Class, Table, Form, View, Enum, ExtendedDataType, TableExtension, FormExtension, MenuExtension.";
    expect(describeNonRun(out)).toMatch(/has no element type for enum extensions/);
    expect(describeNonRun(out)).toMatch(/BASE enum/);
    expect(describeNonRun(out)).not.toMatch(/Translatable objectTypes/);
    expect(describeNonRun("The element type 'edtextension' is invalid.")).toMatch(/has no element type for EDT extensions/);
    // The kebab-case token still squashes the same way — the table no longer claims it.
    expect(normalizeElementType('enum-extension')).toBe('enumextension');
  });

  it('recognises a rejected element type', async () => {
    const { describeNonRun } = await import('../../src/tools/sdlc/runBpCheck');
    const out = "The element type 'table-extension' is invalid. Supported types are Class, Table.";
    expect(describeNonRun(out)).toMatch(/rejected the element type "table-extension"/);
  });

  it('recognises a filter that matched nothing', async () => {
    const { describeNonRun } = await import('../../src/tools/sdlc/runBpCheck');
    expect(describeNonRun('0 elements processed')).toMatch(/not evidence of a clean object/);
  });

  it('stays quiet on a real run', async () => {
    const { describeNonRun } = await import('../../src/tools/sdlc/runBpCheck');
    expect(describeNonRun('1 elements processed\nWarnings: 0\nErrors: 0')).toBe('');
  });

  // Verbatim shape of the xppbp 7.0.7996.33 warning, emitted when -compilerMetadata points
  // at a root that has no XppMetadata for the module. The rules that read compiled X++ then
  // never run, and their silence used to be reported as findings-free.
  const UNCOMPILED = (name: string) =>
    `BestPractices Warning: Class dynamics://Class/${name}: The element '${name}' in module ` +
    `'MyModel' appears not to have been compiled. Ensure the element has been compiled before ` +
    `invoking xppbp.exe, and provide the -compilerMetadata argument if necessary.`;

  it('recognises the requested element being reported as never compiled', async () => {
    const { describeNonRun } = await import('../../src/tools/sdlc/runBpCheck');
    const out = `1 elements processed.\n${UNCOMPILED('MyClass')}\nCompilerMetadataMissing: 1`;
    expect(describeNonRun(out, 'MyClass')).toMatch(/no compiled metadata for "MyClass"/);
  });

  it('ignores the warning when it names a different element', async () => {
    const { describeNonRun } = await import('../../src/tools/sdlc/runBpCheck');
    // A module-wide run routinely carries this for extensions of classes the environment
    // does not have installed — that says nothing about the object under check.
    const out = `1 elements processed.\n${UNCOMPILED('SomeOther_Extension')}\nCompilerMetadataMissing: 1`;
    expect(describeNonRun(out, 'MyClass')).toBe('');
  });

  it('does not judge an unfiltered whole-model run by it', async () => {
    const { describeNonRun } = await import('../../src/tools/sdlc/runBpCheck');
    const out = `283 elements processed.\n${UNCOMPILED('SomeOther_Extension')}\nCompilerMetadataMissing: 1`;
    expect(describeNonRun(out)).toBe('');
  });
});

describe('uncompiledElements', () => {
  it('collects every element xppbp reported as uncompiled, once each', async () => {
    const { uncompiledElements } = await import('../../src/tools/sdlc/runBpCheck');
    const line = (n: string) =>
      `BestPractices Warning: Class dynamics://Class/${n}: The element '${n}' in module 'MyModel' ` +
      `appears not to have been compiled.`;
    const out = [line('A'), line('B'), line('A')].join('\n');
    expect(uncompiledElements(out)).toEqual(['A', 'B']);
  });

  it('returns nothing for a clean run', async () => {
    const { uncompiledElements } = await import('../../src/tools/sdlc/runBpCheck');
    expect(uncompiledElements('1 elements processed\nWarnings: 0\nErrors: 0')).toEqual([]);
  });
});

describe('run_bp_check — a check that did not run is never a pass', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    detectedRoots.splice(0, detectedRoots.length, CHE_PKG);
    cfgEnsureLoaded.mockResolvedValue(undefined);
    cfgGetModelName.mockReturnValue('MyModel');
    cfgGetProjectPath.mockResolvedValue(null);
    cfgGetPackagePath.mockReturnValue(null);
    cfgGetCustomPackagesPath.mockResolvedValue(null);
    cfgGetMicrosoftPackagesPath.mockResolvedValue(null);
    cfgGetActiveXppConfig.mockResolvedValue(null);
    allowPaths([CHE_PKG, CHE_XPPBP]);
  });

  it('reports a rejected element type as NOT CHECKED, not as passed', async () => {
    execFileMock.mockImplementation((_f: string, _a: string[], _o: any, cb: Function) => {
      cb(null, { stdout: "The element type 'tableextension' is invalid. Supported types are Class.", stderr: '' });
    });

    const result = await runBpCheckTool(
      { modelName: 'MyModel', objects: [{ objectType: 'table-extension', objectName: 'MyTable.MyExt' }] },
      {},
    );

    expect(result.content[0].text).not.toContain('✅ BP Check passed');
    expect(result.content[0].text).toContain('did NOT run');
    expect(result.isError).toBe(true);
  });

  it('marks only the rejected object in a batch and keeps the rest', async () => {
    execFileMock.mockImplementation((_f: string, a: string[], _o: any, cb: Function) => {
      const rejected = a.some(x => x.includes('Rejected'));
      cb(null, {
        stdout: rejected
          ? "The element type 'nope' is invalid. Supported types are Class."
          : '1 elements processed\nWarnings: 0\nErrors: 0',
        stderr: '',
      });
    });

    const result = await runBpCheckTool(
      {
        modelName: 'MyModel',
        objects: [
          { objectType: 'class', objectName: 'GoodOne' },
          { objectType: 'class', objectName: 'Rejected' },
        ],
      },
      {},
    );

    const text = result.content[0].text;
    expect(text).toContain('❌ BP Check incomplete');
    expect(text).toMatch(/Rejected ── ❌ NOT CHECKED/);
    expect(text).toMatch(/GoodOne ── ✅ clean/);
    expect(result.isError).toBe(true);
  });

  it('sends the translated element type to xppbp', async () => {
    execFileMock.mockImplementation((_f: string, _a: string[], _o: any, cb: Function) => {
      cb(null, { stdout: '1 elements processed\nErrors: 0', stderr: '' });
    });

    await runBpCheckTool(
      { modelName: 'MyModel', objects: [{ objectType: 'table-extension', objectName: 'MyTable.MyExt' }] },
      {},
    );

    const args = capturedArgs(0);
    expect(args.join(' ')).toContain('tableextension');
    expect(args.join(' ')).not.toContain('table-extension');
  });
});
