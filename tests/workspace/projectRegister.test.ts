import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import {
  registerProjectInSolution, removeProjectFromSolutionText, parseSolutionProjects, scaffoldProject, ScaffoldError,
} from '../../src/workspace/projectScaffold.js';
import { registerCustomModel } from '../../src/utils/modelClassifier.js';
import { d365foFileTool } from '../../src/tools/d365foFile.js';
import { getConfigManager } from '../../src/utils/configManager.js';

const G1 = '11111111-1111-1111-1111-111111111111';
const G2 = '22222222-2222-2222-2222-222222222222';
const BOM = String.fromCharCode(0xFEFF);

const sln = (eol: string, bom: boolean) => (bom ? BOM : '') + [
  '',
  'Microsoft Visual Studio Solution File, Format Version 12.00',
  '# Visual Studio Version 17',
  `Project("{FC65038C-1B2F-41E1-A629-BED71D161FFF}") = "Base", "Base\\Base.rnrproj", "{${G1}}"`,
  'EndProject',
  'Global',
  '\tGlobalSection(SolutionConfigurationPlatforms) = preSolution',
  '\t\tDebug|Any CPU = Debug|Any CPU',
  '\tEndGlobalSection',
  '\tGlobalSection(ProjectConfigurationPlatforms) = postSolution',
  `\t\t{${G1}}.Debug|Any CPU.ActiveCfg = Debug|Any CPU`,
  `\t\t{${G1}}.Debug|Any CPU.Build.0 = Debug|Any CPU`,
  '\tEndGlobalSection',
  'EndGlobal',
  '',
].join(eol);

const rnrproj = (guid: string) =>
  `<Project xmlns="http://schemas.microsoft.com/developer/msbuild/2003"><PropertyGroup><Model>ContosoExt</Model>` +
  `<ProjectGuid>{${guid}}</ProjectGuid></PropertyGroup></Project>`;

let root: string;
const slnPath = () => path.join(root, 'ContosoExt.sln');
const readSln = () => fs.readFile(slnPath(), 'utf-8');
const mine = () => path.join(root, 'MyProject', 'MyProject.rnrproj');

beforeEach(async () => {
  registerCustomModel('ContosoExt');
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'register-project-'));
  await fs.mkdir(path.join(root, 'Base'));
  await fs.writeFile(path.join(root, 'Base', 'Base.rnrproj'), rnrproj(G1));
  await fs.mkdir(path.join(root, 'MyProject'));
  await fs.writeFile(mine(), rnrproj(G2));
  await fs.writeFile(slnPath(), sln('\r\n', true), 'utf-8');
  getConfigManager().setRuntimeContext({ solutionPath: root });
});
afterEach(async () => {
  getConfigManager().setRuntimeContext({ solutionPath: undefined });
  await fs.rm(root, { recursive: true, force: true });
});

describe('registerProjectInSolution', () => {
  it('adds only the new lines to a shared solution and leaves the .rnrproj alone', async () => {
    const before = await readSln();
    const projBefore = await fs.readFile(mine(), 'utf-8');
    const r = await registerProjectInSolution({ projectPath: mine(), solutionMode: 'shared' });
    expect(r.changed).toBe(true);
    expect(r.projectGuid).toBe(`{${G2}}`);
    const after = await readSln();
    expect(parseSolutionProjects(after).map(p => [p.name, p.relPath, p.guid])).toEqual([
      ['Base', 'Base\\Base.rnrproj', `{${G1}}`],
      ['MyProject', 'MyProject\\MyProject.rnrproj', `{${G2}}`],
    ]);
    expect(after).toContain(`{${G2}}.Debug|Any CPU.ActiveCfg = Debug|Any CPU`);
    expect(after).toContain(`{${G2}}.Debug|Any CPU.Build.0 = Debug|Any CPU`);
    // Only additions: every old line is still there, in order.
    expect(removeProjectFromSolutionText(after, 'MyProject\\MyProject.rnrproj')!.text).toBe(before);
    const old = before.split('\r\n');
    expect(after.split('\r\n').length - old.length).toBe(4);
    expect(await fs.readFile(mine(), 'utf-8')).toBe(projBefore);
  });

  it('keeps CRLF and the BOM, or LF and no BOM', async () => {
    await registerProjectInSolution({ projectPath: mine(), solutionMode: 'auto' });
    const crlf = await readSln();
    expect(crlf.charCodeAt(0)).toBe(0xFEFF);
    expect(crlf.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);

    await fs.writeFile(slnPath(), sln('\n', false), 'utf-8');
    await registerProjectInSolution({ projectPath: mine(), solutionMode: 'shared' });
    const lf = await readSln();
    expect(lf.charCodeAt(0)).not.toBe(0xFEFF);
    expect(lf).not.toContain('\r');
    expect(parseSolutionProjects(lf)).toHaveLength(2);
  });

  it('is idempotent: a second run changes nothing', async () => {
    await registerProjectInSolution({ projectPath: mine(), solutionMode: 'shared' });
    const once = await readSln();
    const r = await registerProjectInSolution({ projectPath: mine(), solutionMode: 'shared' });
    expect(r.changed).toBe(false);
    expect(await readSln()).toBe(once);
  });

  it('completes a half-lost entry: block lost keeps its config lines, config lost gets them back', async () => {
    const cfg = [`\t\t{${G2}}.Debug|Any CPU.ActiveCfg = Debug|Any CPU`, `\t\t{${G2}}.Debug|Any CPU.Build.0 = Debug|Any CPU`];
    const count = (t: string) => t.split(`{${G2}}.Debug|Any CPU.`).length - 1;

    // Config lines survived, the Project block did not: no duplicate keys.
    const base = await readSln();
    await fs.writeFile(slnPath(), base.replace(`\t\t{${G1}}.Debug|Any CPU.Build.0 = Debug|Any CPU`,
      `\t\t{${G1}}.Debug|Any CPU.Build.0 = Debug|Any CPU\r\n${cfg.join('\r\n')}`), 'utf-8');
    await registerProjectInSolution({ projectPath: mine(), solutionMode: 'shared' });
    const blockBack = await readSln();
    expect(count(blockBack)).toBe(2);
    expect(parseSolutionProjects(blockBack).map(p => p.guid)).toContain(`{${G2}}`);

    // Block survived, config lines did not: they are added, not reported as a no-op.
    const noCfg = blockBack.split('\r\n').filter(l => !l.includes(`{${G2}}.`)).join('\r\n');
    await fs.writeFile(slnPath(), noCfg, 'utf-8');
    const r = await registerProjectInSolution({ projectPath: mine(), solutionMode: 'shared' });
    expect(r.changed).toBe(true);
    const fixed = await readSln();
    expect(count(fixed)).toBe(2);
    expect(parseSolutionProjects(fixed)).toHaveLength(2);
  });

  it('treats an equivalent relative path as the same project', async () => {
    await registerProjectInSolution({ projectPath: mine(), solutionMode: 'shared' });
    const dotted = (await readSln()).replace('"MyProject\\MyProject.rnrproj"', '".\\MyProject\\MyProject.rnrproj"');
    await fs.writeFile(slnPath(), dotted, 'utf-8');
    const r = await registerProjectInSolution({ projectPath: mine(), solutionMode: 'shared' });
    expect(r.changed).toBe(false);
    expect(await readSln()).toBe(dotted);
  });

  it('refuses a GUID the solution uses for a different project, changing nothing', async () => {
    await fs.writeFile(mine(), rnrproj(G1));
    const before = await readSln();
    await expect(registerProjectInSolution({ projectPath: mine(), solutionMode: 'shared' }))
      .rejects.toThrow(/already uses GUID/);
    expect(await readSln()).toBe(before);
  });

  it('refuses a listed path whose GUID differs from the project file', async () => {
    await registerProjectInSolution({ projectPath: mine(), solutionMode: 'shared' });
    await fs.writeFile(mine(), rnrproj('33333333-3333-3333-3333-333333333333'));
    await expect(registerProjectInSolution({ projectPath: mine(), solutionMode: 'shared' }))
      .rejects.toThrow(/GUID/);
  });

  it('writes dependsOn, and refuses an unknown dependency', async () => {
    await registerProjectInSolution({ projectPath: mine(), solutionMode: 'shared', dependsOn: ['Base'] });
    const after = await readSln();
    expect(after).toContain('ProjectSection(ProjectDependencies) = postProject');
    expect(after).toContain(`{${G1}} = {${G1}}`);

    await fs.writeFile(slnPath(), sln('\r\n', true), 'utf-8');
    await expect(registerProjectInSolution({ projectPath: mine(), solutionMode: 'shared', dependsOn: ['Nope'] }))
      .rejects.toThrow(/not in ContosoExt\.sln/);
  });

  it('uses displayName and refuses a quote in it', async () => {
    await expect(registerProjectInSolution({ projectPath: mine(), solutionMode: 'shared', displayName: 'a"b' }))
      .rejects.toBeInstanceOf(ScaffoldError);
    await registerProjectInSolution({ projectPath: mine(), solutionMode: 'shared', displayName: 'My Project (x)' });
    expect(parseSolutionProjects(await readSln()).map(p => p.name)).toContain('My Project (x)');
  });

  it('asks for solutionFile when several solutions sit beside the projects', async () => {
    await fs.writeFile(path.join(root, 'Other.sln'), sln('\r\n', true), 'utf-8');
    await expect(registerProjectInSolution({ projectPath: mine(), solutionMode: 'shared' }))
      .rejects.toThrow(/pass solutionFile/);
    const r = await registerProjectInSolution({ projectPath: mine(), solutionMode: 'shared', solutionFile: path.join(root, 'Other.sln') });
    expect(r.changed).toBe(true);
  });

  it('per-project mode creates the solution in the project folder, and is idempotent', async () => {
    await fs.rm(slnPath());
    await fs.mkdir(path.join(root, 'Solo'));
    const solo = path.join(root, 'Solo', 'Solo.rnrproj');
    await fs.writeFile(solo, rnrproj(G2));
    const r = await registerProjectInSolution({ projectPath: solo, solutionMode: 'per-project' });
    expect(r.solutionPath).toBe(path.join(root, 'Solo', 'Solo.sln'));
    const text = await fs.readFile(r.solutionPath, 'utf-8');
    expect(parseSolutionProjects(text).map(p => [p.relPath, p.guid])).toEqual([['Solo.rnrproj', `{${G2}}`]]);

    const again = await registerProjectInSolution({ projectPath: solo, solutionMode: 'per-project' });
    expect(again.changed).toBe(false);
    await expect(registerProjectInSolution({ projectPath: solo, solutionMode: 'per-project', dependsOn: ['X'] }))
      .rejects.toThrow(/shared solution/);
  });

  it('auto resolves per-project when only project folders hold a .sln', async () => {
    await fs.rm(slnPath());
    await fs.writeFile(path.join(root, 'Base', 'Base.sln'), 'x');
    const done = await scaffoldProject({ projectName: 'Solo', modelName: 'ContosoExt', projectsRoot: root, solutionMode: 'per-project' });
    await fs.rm(done.solutionPath!);
    const r = await registerProjectInSolution({ projectPath: done.projectPath, solutionMode: 'auto' });
    expect(r.solutionMode).toBe('per-project');
    expect(r.changed).toBe(true);
  });

  it('refuses a project without a ProjectGuid and a non-.rnrproj path', async () => {
    await fs.writeFile(mine(), '<Project/>');
    await expect(registerProjectInSolution({ projectPath: mine(), solutionMode: 'shared' })).rejects.toThrow(/ProjectGuid/);
    await expect(registerProjectInSolution({ projectPath: slnPath(), solutionMode: 'shared' })).rejects.toBeInstanceOf(ScaffoldError);
  });
});

describe('create refusal and the tool operation', () => {
  const call = (params: Record<string, unknown>) =>
    d365foFileTool({ method: 'tools/call', params: { name: 'd365fo_file', arguments: { action: 'project', params } } } as any, {} as any);

  it('create points at add-to-solution when the project exists', async () => {
    const r: any = await call({ operation: 'create', projectName: 'MyProject', projectsRoot: root, modelName: 'ContosoExt' });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain('add-to-solution');
  });

  it('add-to-solution registers by name, then reports a no-op', async () => {
    const p = { operation: 'add-to-solution', projectName: 'MyProject', projectsRoot: root, modelName: 'ContosoExt' };
    const r: any = await call(p);
    expect(r.isError, r.content[0].text).toBeFalsy();
    expect(r.content[0].text).toContain('Registered MyProject');
    const again: any = await call(p);
    expect(again.isError).toBeFalsy();
    expect(again.content[0].text).toContain('already listed');
    const withDeps: any = await call({ ...p, dependsOn: ['Base'] });
    expect(withDeps.content[0].text).toContain('dependsOn was not applied');
  });

  it('refuses a path outside the configured roots', async () => {
    const outside = await fs.mkdtemp(path.join(os.tmpdir(), 'outside-'));
    try {
      await fs.mkdir(path.join(outside, 'P'));
      await fs.writeFile(path.join(outside, 'P', 'P.rnrproj'), rnrproj(G2));
      await fs.writeFile(path.join(outside, 'X.sln'), sln('\r\n', true));
      const r: any = await call({ operation: 'add-to-solution', projectPath: path.join(outside, 'P', 'P.rnrproj') });
      expect(r.isError).toBe(true);
      expect(await fs.readFile(path.join(outside, 'X.sln'), 'utf-8')).toBe(sln('\r\n', true));
    } finally { await fs.rm(outside, { recursive: true, force: true }); }
  });
});
