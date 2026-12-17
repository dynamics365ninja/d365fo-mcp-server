/**
 * What the published tarball must and must not contain.
 *
 * `npm i -g d365fo-mcp` is a full installation: the CLI runs the setup wizard,
 * builds the C# bridge and rebuilds the metadata index from the package
 * directory, with no checkout and no devDependencies to fall back on. Every
 * file those steps need therefore has to survive `npm pack` — and `files`
 * entries override .gitignore, so it is just as easy to publish something that
 * should never leave the machine.
 *
 * The list is computed with `npm pack --dry-run`, which is the same code path
 * `npm publish` uses, rather than by re-implementing npm's include rules here.
 *
 * That makes the suite a check on *build output*: almost everything published
 * comes from dist/, so an unbuilt tree packs a near-empty tarball and every
 * assertion below fails for a reason that has nothing to do with packaging.
 * It is skipped rather than failed in that case — `vitest` on a fresh clone is
 * a reasonable thing to do, and a wall of red teaching people to ignore this
 * suite is worse than not running it. CI builds before testing, so the gate is
 * always live where it decides anything.
 */
import { execSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, it, expect, beforeAll } from 'vitest';

/** Drop block comments and whole-line // comments, so examples in docs are not read as imports. */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split(/\r?\n/)
    .filter(line => !/^\s*\/\//.test(line))
    .join('\n');
}

const REPO_ROOT = path.resolve(__dirname, '..', '..');

/** Whether `npm run build` has produced anything for `npm pack` to publish. */
const isBuilt = fs.existsSync(path.join(REPO_ROOT, 'dist', 'index.js'));

let packed: string[];

beforeAll(() => {
  if (!isBuilt) return;
  // --ignore-scripts: prepublishOnly would otherwise run a full build here.
  // npm is a .cmd shim on Windows, which cannot be spawned without a shell
  // (EINVAL since the Node 18 hardening) — hence execSync over a constant
  // command line rather than execFileSync with an args array.
  const out = execSync('npm pack --dry-run --json --ignore-scripts', {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  // Older npm (verified on 10) prints an array of package reports ([{ files }]); npm 12
  // prints an object keyed by package name ({ "d365fo-mcp": { files } }).
  type PackReport = { files: { path: string }[] };
  const report = JSON.parse(out) as PackReport[] | Record<string, PackReport>;
  const reports = Array.isArray(report) ? report : Object.values(report);
  expect(reports, 'npm pack --dry-run --json should report exactly one package').toHaveLength(1);
  packed = reports[0].files.map(f => f.path.replace(/\\/g, '/'));
}, 120_000);

/**
 * The skip above is a local-convenience escape hatch, and an escape hatch that
 * can quietly swallow the whole suite is worth one assertion of its own: if a
 * workflow ever runs the tests before building again, this fails loudly
 * instead of the packaging gate disappearing unnoticed.
 */
describe('packaging gate', () => {
  it('is not skipped in CI', () => {
    if (!process.env.CI) return;
    expect(
      isBuilt,
      'dist/ is missing in CI, so the published-contents checks below were skipped. ' +
      'Build before running the tests (see .github/workflows).',
    ).toBe(true);
  });
});

describe.skipIf(!isBuilt)('published package contents', () => {
  it('ships the CLI entry point the bin field names', () => {
    expect(packed).toContain('dist/cli/index.js');
    expect(packed).toContain('dist/index.js');
  });

  it('ships the bundled index scripts, so an npm install can build an index', () => {
    // These are what src/cli/context.ts calls extractScriptDist/buildDbScriptDist;
    // without them `d365fo-mcp index` has nothing to run outside a checkout.
    expect(packed).toContain('dist/scripts/extract-metadata.js');
    expect(packed).toContain('dist/scripts/build-database.js');
    // Loaded by `new Worker(new URL('./<name>.js', import.meta.url))` from
    // inside the build-database bundle, so they must sit beside it rather than
    // in dist/metadata/ where tsc puts them. See tests/packaging/workerBundles.
    expect(packed).toContain('dist/scripts/symbolCountsWorker.js');
    expect(packed).toContain('dist/scripts/buildIndexWorker.js');
    expect(packed).toContain('dist/scripts/startupIndexWorker.js');
  });

  it('ships the C# bridge sources, so the wizard can build the write path', () => {
    expect(packed).toContain('bridge/D365MetadataBridge/D365MetadataBridge.csproj');
    expect(packed).toContain('bridge/D365MetadataBridge/Program.cs');
  });

  it('ships copilot-instructions.md, so the wizard can copy it into the solutions folder', () => {
    // src/cli/commands/setup.ts reads it from <package>/.github/; without it
    // the wizard skips the copy prompt entirely on an npm install.
    expect(packed).toContain('.github/copilot-instructions.md');
  });

  it('leaves build output of the bridge behind', () => {
    const artefacts = packed.filter(p => /^bridge\/.*\/(bin|obj)\//.test(p));
    expect(artefacts, 'bridge build output must not be published').toEqual([]);
  });

  it('never publishes local configuration', () => {
    // config/d365fo-mcp.json and config/secrets.json are this machine's
    // settings — git-ignored, and a `files` entry naming config/ would
    // republish them to every user and overwrite theirs on install.
    const local = packed.filter(p => p.startsWith('config/'));
    expect(local, 'local configuration must not be published').toEqual([]);
  });

  it('leaves developer-only weight out', () => {
    expect(packed.filter(p => p.endsWith('.map'))).toEqual([]);
    expect(packed.filter(p => p.startsWith('dist/eval/'))).toEqual([]);
    expect(packed.filter(p => p.startsWith('data/'))).toEqual([]);
  });

  /**
   * The exclusions above cut whole trees out of a tarball that is otherwise
   * built from one tsc run — so a shipped module can still `import` a file that
   * was left behind, and nothing in the repo notices: typecheck, lint and the
   * whole test suite resolve against src/, where the excluded tree is present.
   * The failure lands on the user, at startup, as
   *   ERR_MODULE_NOT_FOUND: Cannot find module '<pkg>/dist/eval/oracle/systest.js'
   *   imported from '<pkg>/dist/tools/sdlc/sysTestRunner.js'
   * with the server dead — which is exactly what `!dist/eval/**` did to
   * v1.16.x once run_systest_class started reading its XML parser from the eval
   * oracle. Checking the closure rather than that one pair means the next
   * exclusion is covered too.
   */
  it('publishes every module its published modules import', () => {
    const packedSet = new Set(packed);
    // Static `from '…'`, bare side-effect `import '…'`, and literal `import('…')`.
    const SPECIFIER =
      /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)['"](\.[^'"]*)['"]/g;
    const dangling: string[] = [];

    for (const file of packed.filter(p => p.startsWith('dist/') && p.endsWith('.js'))) {
      // Comments first: src/bridge/index.ts documents its own import path in a
      // JSDoc example, and a doc line is not a module edge.
      const source = stripComments(fs.readFileSync(path.join(REPO_ROOT, file), 'utf8'));
      for (const [, specifier] of source.matchAll(SPECIFIER)) {
        const target = path.posix.join(path.posix.dirname(file), specifier);
        if (!packedSet.has(target)) dangling.push(`${file} → ${specifier}`);
      }
    }

    expect(
      dangling,
      'these published modules import files the `files` list excludes; the installed ' +
      'server fails to start with ERR_MODULE_NOT_FOUND. Move the imported code into a ' +
      'published tree (see src/tools/sdlc/sysTestXml.ts) rather than publishing the ' +
      'excluded one',
    ).toEqual([]);
  });
});
