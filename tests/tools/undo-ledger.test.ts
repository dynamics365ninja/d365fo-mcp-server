/**
 * Finding A (TOOL_DEFECT): undo_last_modification could not roll back files
 * created in the D365FO sandbox because that directory is not a git repository —
 * `git rev-parse --show-toplevel` fails and the tool returned
 * "File is not inside a git repository" for every sandbox write.
 *
 * These tests run against a REAL temp directory outside any git repo (so real
 * `git` genuinely fails, reproducing the sandbox), with the real filesystem.
 * They prove the non-git ledger fallback:
 *   - deletes a file the create tool recorded creating this session,
 *   - refuses to delete a file that was NOT recorded (safety),
 *   - cleans the file's <Content Include> from the .rnrproj, dropping the
 *     <Folder Include> only when addToProject is recorded as having added it.
 *
 * Corpus: eval/corpus/runs/2026-07-21T__L3-custom-service-basic__a2a4131.json
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { undoLastModificationTool } from '../../src/tools/sdlc/undoLastModification';
import {
  recordCreatedArtifact,
  lookupCreatedArtifact,
  _clearCreatedArtifactLedger,
} from '../../src/workspace/createdArtifactLedger';

let tmpDir: string;

beforeEach(() => {
  _clearCreatedArtifactLedger();
  // os.tmpdir() is not a git repo on the build/VM host, so the tool's
  // `git rev-parse` fails exactly as it does in K:\AosService\PackagesLocalDirectory.
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'undo-ledger-'));
});

afterEach(() => {
  _clearCreatedArtifactLedger();
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
});

/**
 * `git init` in `dir`, returning the path git itself will report as the repo
 * root. On Windows os.tmpdir() comes back as an 8.3 short path (ADMIN7~1) while
 * `git rev-parse --show-toplevel` answers with the long one, and the tool's
 * containment check — correctly — refuses a target that appears to sit outside
 * its repo. Resolving here keeps that a real check rather than a test artefact.
 */
function gitRepoIn(dir: string): string {
  const root = fs.realpathSync.native(dir);
  execFileSync('git', ['init'], { cwd: root, windowsHide: true });
  return root;
}

describe('undo_last_modification — non-git ledger fallback', () => {
  it('deletes a file the create tool recorded creating (main: returns git-repo error, file survives)', async () => {
    const filePath = path.join(tmpDir, 'ConDemoNoteLookupService.xml');
    fs.writeFileSync(filePath, '<AxClass><Name>ConDemoNoteLookupService</Name></AxClass>', 'utf-8');
    recordCreatedArtifact({ filePath, objectType: 'class', objectName: 'ConDemoNoteLookupService' });

    const result = await undoLastModificationTool({ filePath }, {} as any);

    expect(result.isError).toBeFalsy();
    expect(result.content[0].text).toMatch(/deleted session-created file outside git/i);
    expect(fs.existsSync(filePath)).toBe(false);
    expect(lookupCreatedArtifact(filePath)).toBeUndefined();
  });

  it('removes the content file a resource create wrote, with the descriptor', async () => {
    const filePath = path.join(tmpDir, 'ContosoRentalScript.xml');
    const contentDir = path.join(tmpDir, 'ResourceContent', 'Scripts');
    const contentFile = path.join(contentDir, 'ContosoRentalScript.js');
    fs.writeFileSync(filePath, '<AxResource><Name>ContosoRentalScript</Name></AxResource>', 'utf-8');
    fs.mkdirSync(contentDir, { recursive: true });
    fs.writeFileSync(contentFile, 'var rental = 1;', 'utf-8');
    recordCreatedArtifact({ filePath, objectType: 'resource', objectName: 'ContosoRentalScript', companionFile: contentFile });

    const result = await undoLastModificationTool({ filePath }, {} as any);

    expect(result.isError).toBeFalsy();
    expect(fs.existsSync(filePath)).toBe(false);
    expect(fs.existsSync(contentFile)).toBe(false);
    expect(result.content[0].text).toContain('Also removed its content file');
  });

  it('removes the SKILL.md folder of a skill it created, with the element', async () => {
    const filePath = path.join(tmpDir, 'AxSkill', 'ConDemoTicketSkill.xml');
    const dir = path.join(tmpDir, 'AxSkill', 'ConDemoTicketSkill');
    fs.mkdirSync(path.join(dir, 'references'), { recursive: true });
    fs.writeFileSync(filePath, '<AxSkill><Name>ConDemoTicketSkill</Name></AxSkill>', 'utf-8');
    fs.writeFileSync(path.join(dir, 'SKILL.md'), '---\nname: a\ndescription: b\n---\n', 'utf-8');
    fs.writeFileSync(path.join(dir, 'references', 'x.md'), 'x', 'utf-8');
    recordCreatedArtifact({ filePath, objectType: 'skill', objectName: 'ConDemoTicketSkill', companionDir: dir });

    const result = await undoLastModificationTool({ filePath }, {} as any);

    expect(result.isError).toBeFalsy();
    expect(fs.existsSync(filePath)).toBe(false);
    expect(fs.existsSync(dir)).toBe(false);
    expect(result.content[0].text).toContain('Removed its SKILL.md folder');
  });

  it('leaves a skill folder the create did not make', async () => {
    const filePath = path.join(tmpDir, 'AxSkill', 'ConDemoTicketSkill.xml');
    const dir = path.join(tmpDir, 'AxSkill', 'ConDemoTicketSkill');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(filePath, '<AxSkill/>', 'utf-8');
    fs.writeFileSync(path.join(dir, 'SKILL.md'), 'kept', 'utf-8');
    recordCreatedArtifact({ filePath, objectType: 'skill', objectName: 'ConDemoTicketSkill' });

    await undoLastModificationTool({ filePath }, {} as any);

    expect(fs.existsSync(filePath)).toBe(false);
    expect(fs.existsSync(path.join(dir, 'SKILL.md'))).toBe(true);
  });
  it('refuses to delete a file that was NOT recorded (safety — arbitrary files are never touched)', async () => {
    const filePath = path.join(tmpDir, 'PreexistingUnrelated.xml');
    fs.writeFileSync(filePath, '<AxClass/>', 'utf-8');

    const result = await undoLastModificationTool({ filePath }, {} as any);

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/not inside a git repository/i);
    expect(fs.existsSync(filePath)).toBe(true); // untouched
  });

  it('also removes the created object\'s <Content Include> from the .rnrproj', async () => {
    const filePath = path.join(tmpDir, 'ConDemoNoteService.xml');
    fs.writeFileSync(filePath, '<AxService><Name>ConDemoNoteService</Name></AxService>', 'utf-8');

    const projectPath = path.join(tmpDir, 'Contoso.rnrproj');
    fs.writeFileSync(projectPath, [
      '<?xml version="1.0" encoding="utf-8"?>',
      '<Project xmlns="http://schemas.microsoft.com/developer/msbuild/2003">',
      '  <ItemGroup>',
      '    <Folder Include="Services\\" />',
      '  </ItemGroup>',
      '  <ItemGroup>',
      '    <Content Include="AxService\\ConDemoNoteService">',
      '      <SubType>Content</SubType>',
      '      <Name>ConDemoNoteService</Name>',
      '      <Link>Services\\ConDemoNoteService</Link>',
      '    </Content>',
      '  </ItemGroup>',
      '</Project>',
    ].join('\n'), 'utf-8');

    recordCreatedArtifact({
      filePath,
      objectType: 'service',
      objectName: 'ConDemoNoteService',
      projectPath,
    });

    const result = await undoLastModificationTool({ filePath }, {} as any);

    expect(result.isError).toBeFalsy();
    expect(fs.existsSync(filePath)).toBe(false);

    const proj = fs.readFileSync(projectPath, 'utf-8');
    expect(proj).not.toContain('AxService\\ConDemoNoteService');
    // The folder entry stays: nothing recorded adding it, so it may predate the run.
    // Corpus 2026-07-30T11__L3-dualwrite-entity-mapping — pruning it on the
    // "no Content of this type remains" test alone deleted three pre-existing orphans.
    expect(proj).toContain('Services\\"');
  });

  it('removes the compiler-metadata copy of the created element on the git path', async () => {
    // <Package>\XppMetadata\<Model>\<AxType>\<Name>.xml is written next to the source
    // by the metadata provider; deleting only the source left it in the manifests.
    const repoDir = gitRepoIn(tmpDir);
    const filePath = path.join(repoDir, 'Contoso', 'Contoso', 'AxClass', 'ConSmoke.xml');
    const copy = path.join(repoDir, 'Contoso', 'XppMetadata', 'Contoso', 'AxClass', 'ConSmoke.xml');
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.mkdirSync(path.dirname(copy), { recursive: true });
    fs.writeFileSync(filePath, '<AxClass><Name>ConSmoke</Name></AxClass>', 'utf-8');
    fs.writeFileSync(copy, '<AxClass><Name>ConSmoke</Name></AxClass>', 'utf-8');
    recordCreatedArtifact({ filePath, objectType: 'class', objectName: 'ConSmoke' });

    const result = await undoLastModificationTool({ filePath }, {} as any);

    expect(result.isError).toBeFalsy();
    expect(result.content[0].text).toMatch(/compiler-metadata copy/);
    expect(fs.existsSync(filePath)).toBe(false);
    expect(fs.existsSync(copy)).toBe(false);
  });

  it('cleans the .rnrproj on the GIT path too — PackagesLocalDirectory usually is a repo', async () => {
    // The two undo paths did not agree: the ledger one removed the project entry,
    // the git-untracked one deleted the file and stopped there. A model directory
    // under source control takes the git path, so the run that undid a class
    // extension and a form extension left both <Content Include> entries behind,
    // pointing at files that no longer exist (run 81803f01).
    const repoDir = gitRepoIn(tmpDir);

    const filePath = path.join(repoDir, 'ConDemoNoteService.xml');
    fs.writeFileSync(filePath, '<AxService><Name>ConDemoNoteService</Name></AxService>', 'utf-8');

    const projectPath = path.join(repoDir, 'Contoso.rnrproj');
    fs.writeFileSync(projectPath, [
      '<?xml version="1.0" encoding="utf-8"?>',
      '<Project xmlns="http://schemas.microsoft.com/developer/msbuild/2003">',
      '  <ItemGroup>',
      '    <Content Include="AxService\\ConDemoNoteService">',
      '      <SubType>Content</SubType>',
      '      <Name>ConDemoNoteService</Name>',
      '    </Content>',
      '  </ItemGroup>',
      '</Project>',
    ].join('\n'), 'utf-8');

    recordCreatedArtifact({ filePath, objectType: 'service', objectName: 'ConDemoNoteService', projectPath });

    const result = await undoLastModificationTool({ filePath }, {} as any);

    expect(result.isError).toBeFalsy();
    expect(result.content[0].text).toMatch(/deleted untracked file/i);   // the git path, not the ledger one
    expect(result.content[0].text).toMatch(/Removed its project entry from Contoso\.rnrproj/);
    expect(fs.existsSync(filePath)).toBe(false);
    expect(fs.readFileSync(projectPath, 'utf-8')).not.toContain('AxService\\ConDemoNoteService');
    expect(lookupCreatedArtifact(filePath)).toBeUndefined();
  });

  it('undoes a created file that was staged with git add (main: checkout HEAD failed on it)', async () => {
    // ls-files --error-unmatch counts a staged file as tracked, so undo ran
    // `git checkout HEAD -- <path>`, which fails for a path HEAD does not have.
    const repoDir = gitRepoIn(tmpDir);
    const filePath = path.join(repoDir, 'ContosoStagedClass.xml');
    fs.writeFileSync(filePath, '<AxClass><Name>ContosoStagedClass</Name></AxClass>', 'utf-8');
    execFileSync('git', ['add', 'ContosoStagedClass.xml'], { cwd: repoDir, windowsHide: true });
    recordCreatedArtifact({ filePath, objectType: 'class', objectName: 'ContosoStagedClass' });

    const result = await undoLastModificationTool({ filePath }, {} as any);

    expect(result.isError).toBeFalsy();
    expect(result.content[0].text).toMatch(/deleted staged new file/i);
    expect(fs.existsSync(filePath)).toBe(false);
    const staged = execFileSync('git', ['ls-files', '--', 'ContosoStagedClass.xml'], { cwd: repoDir, windowsHide: true }).toString();
    expect(staged.trim()).toBe('');
  });

  it('undoes a staged created file that was changed again after git add', async () => {
    // The index then differs from both the file and HEAD, and a plain
    // `git rm --cached` refuses it ("staged content different from both").
    const repoDir = gitRepoIn(tmpDir);
    const filePath = path.join(repoDir, 'ContosoStagedChanged.xml');
    fs.writeFileSync(filePath, '<AxClass>v1</AxClass>', 'utf-8');
    execFileSync('git', ['add', 'ContosoStagedChanged.xml'], { cwd: repoDir, windowsHide: true });
    fs.writeFileSync(filePath, '<AxClass>v2</AxClass>', 'utf-8');
    recordCreatedArtifact({ filePath, objectType: 'class', objectName: 'ContosoStagedChanged' });

    const result = await undoLastModificationTool({ filePath }, {} as any);

    expect(result.isError).toBeFalsy();
    expect(fs.existsSync(filePath)).toBe(false);
    const staged = execFileSync('git', ['ls-files', '--', 'ContosoStagedChanged.xml'], { cwd: repoDir, windowsHide: true }).toString();
    expect(staged.trim()).toBe('');
  });

  it('refuses a staged file this session did not create', async () => {
    const repoDir = gitRepoIn(tmpDir);
    const filePath = path.join(repoDir, 'ContosoStagedOther.xml');
    fs.writeFileSync(filePath, '<AxClass/>', 'utf-8');
    execFileSync('git', ['add', 'ContosoStagedOther.xml'], { cwd: repoDir, windowsHide: true });

    const result = await undoLastModificationTool({ filePath }, {} as any);

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/did not\s+create it/);
    expect(fs.existsSync(filePath)).toBe(true);
  });

  it('still reverts a committed file to HEAD', async () => {
    const repoDir = gitRepoIn(tmpDir);
    const filePath = path.join(repoDir, 'ContosoCommitted.xml');
    fs.writeFileSync(filePath, '<AxClass>v1</AxClass>', 'utf-8');
    const g = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { cwd: repoDir, windowsHide: true });
    g('add', '.');
    g('commit', '-q', '-m', 'init');
    fs.writeFileSync(filePath, '<AxClass>v2</AxClass>', 'utf-8');

    const result = await undoLastModificationTool({ filePath }, {} as any);

    expect(result.isError).toBeFalsy();
    expect(result.content[0].text).toMatch(/reverted tracked file/i);
    expect(fs.readFileSync(filePath, 'utf-8')).toBe('<AxClass>v1</AxClass>');
  });

  it('refuses, and keeps the file, on the git path when the ledger never saw it', async () => {
    // Safety: an untracked file this session did not create is an object from an
    // earlier session that is not committed yet. Deleting it would remove the
    // whole object, not revert the last change, and nothing could restore it.
    const repoDir = gitRepoIn(tmpDir);

    const filePath = path.join(repoDir, 'Unrecorded.xml');
    fs.writeFileSync(filePath, '<AxClass/>', 'utf-8');

    const result = await undoLastModificationTool({ filePath }, {} as any);

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/did not\s+create it/);
    expect(result.content[0].text).not.toMatch(/project entry/i);
    expect(fs.existsSync(filePath)).toBe(true);
  });

  it('drops the <Folder Include> when addToProject added it in this session', async () => {
    const filePath = path.join(tmpDir, 'ConDemoNoteService.xml');
    fs.writeFileSync(filePath, '<AxService><Name>ConDemoNoteService</Name></AxService>', 'utf-8');

    const projectPath = path.join(tmpDir, 'Contoso.rnrproj');
    fs.writeFileSync(projectPath, [
      '<?xml version="1.0" encoding="utf-8"?>',
      '<Project xmlns="http://schemas.microsoft.com/developer/msbuild/2003">',
      '  <ItemGroup />',
      '</Project>',
    ].join('\n'), 'utf-8');

    const { ProjectFileManager } = await import('../../src/workspace/projectFile');
    await new ProjectFileManager().addToProject(projectPath, 'service', 'ConDemoNoteService', filePath);
    expect(fs.readFileSync(projectPath, 'utf-8')).toContain('Services\\');

    recordCreatedArtifact({ filePath, objectType: 'service', objectName: 'ConDemoNoteService', projectPath });
    await undoLastModificationTool({ filePath }, {} as any);

    const proj = fs.readFileSync(projectPath, 'utf-8');
    expect(proj).not.toContain('AxService\\ConDemoNoteService');
    expect(proj).not.toContain('Services\\');
  });
});
