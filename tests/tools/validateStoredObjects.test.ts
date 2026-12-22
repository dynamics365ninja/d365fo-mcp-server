/**
 * validate_code objects: [...] — the validator over stored objects: file paths, AOT names
 * and "git:<ref>" (src/tools/analysis/validateStored.ts).
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import nodePath from 'path';
import { classSource, resolveStoredTargets, targetFor, MAX_STORED_OBJECTS } from '../../src/tools/analysis/validateStored.js';
import { validateCodeTool } from '../../src/tools/analysis/validateCode.js';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, stdio: 'pipe' }).toString();

const classXml = (name: string, body: string) => `<?xml version="1.0" encoding="utf-8"?>
<AxClass xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
	<Name>${name}</Name>
	<SourceCode>
		<Declaration><![CDATA[
public class ${name}
{
}
]]></Declaration>
		<Methods>
			<Method>
				<Name>run</Name>
				<Source><![CDATA[
    public void run()
    {
${body}
    }
]]></Source>
			</Method>
		</Methods>
	</SourceCode>
</AxClass>`;

const CLEAN = '        return;';
// A select over a buffer inside ttsbegin without forupdate before update(): a rule every build of the validator flags.
const DIRTY = '        CustTable custTable;\n        ttsbegin;\n        select custTable where custTable.AccountNum == "1";\n        custTable.update();\n        ttscommit;';

const req = (args: Record<string, unknown>) =>
  ({ method: 'tools/call', params: { name: 'validate_code', arguments: args } }) as any;

describe('validate_code on stored objects', () => {
  const ws: { repo: string; model: string } = { repo: '', model: '' };

  beforeAll(() => {
    ws.repo = fs.realpathSync.native(fs.mkdtempSync(nodePath.join(os.tmpdir(), 'stored-')));
    ws.model = nodePath.join(ws.repo, 'ContosoExt', 'ContosoExt', 'AxClass');
    fs.mkdirSync(ws.model, { recursive: true });
    fs.writeFileSync(nodePath.join(ws.model, 'ContosoRentClean.xml'), classXml('ContosoRentClean', CLEAN));
    git(ws.repo, 'init', '-q', '-b', 'main');
    git(ws.repo, 'add', '.');
    git(ws.repo, 'commit', '-q', '-m', 'base');
    fs.writeFileSync(nodePath.join(ws.model, 'ContosoRentDirty.xml'), classXml('ContosoRentDirty', DIRTY));
  });

  afterAll(() => {
    try { fs.rmSync(ws.repo, { recursive: true, force: true }); } catch { /* ignore */ }
  });

  it('takes the X++ out of a class', () => {
    const src = classSource(classXml('ContosoRentClean', CLEAN));
    expect(src).toContain('public class ContosoRentClean');
    expect(src).toContain('public void run()');
    expect(src).not.toContain('<Method>');
  });

  it('types an object by its root element', () => {
    expect(targetFor('a', classXml('ContosoRentClean', CLEAN)).codeType).toBe('xpp');
    expect(targetFor('b', '<?xml version="1.0"?>\n<AxTable><Name>T</Name></AxTable>').codeType).toBe('xml-table');
    expect(targetFor('c', '<AxFormExtension><Name>F</Name></AxFormExtension>').codeType).toBe('xml-form');
    expect(targetFor('d', '<AxReport><Name>R</Name></AxReport>').codeType).toBe('xml-report');
    expect(targetFor('e', '<AxDataEntityView><Name>E</Name></AxDataEntityView>').codeType).toBe('xml-any');
  });

  it('reads a file path and says when one is missing', async () => {
    const file = nodePath.join(ws.model, 'ContosoRentClean.xml');
    const { targets, notes } = await resolveStoredTargets([file, 'ContosoExt/AxClass/Nope.xml'], { gitCandidates: [], baseDir: ws.repo });
    expect(targets).toHaveLength(1);
    expect(targets[0].codeType).toBe('xpp');
    expect(notes[0]).toContain('Nope.xml: no readable file there');
  });

  // validate_code is published in read-only (remote) mode: a path entry must not turn it into a
  // reader of any file the server can open.
  it('reads only AOT files from a path', async () => {
    const outside = nodePath.join(ws.repo, 'secrets.xml');
    fs.writeFileSync(outside, '<Settings><Password>x</Password></Settings>');
    const { targets, notes } = await resolveStoredTargets([outside, '../outside/notes.txt'], { gitCandidates: [], baseDir: ws.repo });
    expect(targets).toHaveLength(0);
    expect(notes.every(n => n.includes('not an AOT file'))).toBe(true);
  });

  it('names an AOT name it cannot find, without an index', async () => {
    const { targets, notes } = await resolveStoredTargets(['ContosoRentMissing'], { gitCandidates: [] });
    expect(targets).toHaveLength(0);
    expect(notes[0]).toContain('not found in the symbol index');
  });

  it('checks what changed since a git ref', async () => {
    const { targets } = await resolveStoredTargets(['git:main'], { gitCandidates: [ws.repo] });
    expect(targets.map(t => t.label.split(' ')[0])).toEqual(['ContosoRentDirty']);
  });

  it('refuses a bad ref with the reason', async () => {
    const { error } = await resolveStoredTargets(['git:-x'], { gitCandidates: [ws.repo] });
    expect(error).toContain('not a usable git ref');
  });

  it('caps one call at the object limit and says so', async () => {
    const many = Array.from({ length: MAX_STORED_OBJECTS + 2 }, (_, i) => nodePath.join(ws.model, `Copy${i}.xml`));
    for (const f of many) fs.writeFileSync(f, classXml(nodePath.basename(f, '.xml'), CLEAN));
    const { targets, notes } = await resolveStoredTargets(many, { gitCandidates: [] });
    expect(targets).toHaveLength(MAX_STORED_OBJECTS);
    expect(notes.at(-1)).toContain('2 more object(s) were not checked');
    for (const f of many) fs.rmSync(f);
  });

  it('answers through validate_code, one section per object', async () => {
    const clean = nodePath.join(ws.model, 'ContosoRentClean.xml');
    const dirty = nodePath.join(ws.model, 'ContosoRentDirty.xml');
    const res: any = await validateCodeTool(req({ mode: 'syntax', objects: [clean, dirty] }), {} as any);
    const text = res.content[0].text as string;
    expect(text).toMatch(/validate_code on 2 stored object\(s\)/);
    expect(text).toContain('✅ ContosoRentClean');
    expect(text).toContain('── ContosoRentDirty');
  });

  it('still asks for code or objects', async () => {
    const res: any = await validateCodeTool(req({ mode: 'syntax' }), {} as any);
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain('`objects`');
  });
});
