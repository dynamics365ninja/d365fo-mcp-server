/**
 * validate_code objects: [...] — the validator over stored objects: file paths, AOT names
 * and "git:<ref>" (src/tools/analysis/validateStored.ts).
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import nodePath from 'path';
import { classSource, resolveStoredTargets, targetFor, MAX_STORED_OBJECTS, type StoredTarget } from '../../src/tools/analysis/validateStored.js';
import { validateCodeTool } from '../../src/tools/analysis/validateCode.js';
import { XppSymbolIndex } from '../../src/metadata/symbolIndex.js';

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
    expect(notes[0]).toContain('Not found in the symbol index');
  });

  describe('an AOT name that several objects share', () => {
    const NAME = 'ContosoRentHeader';
    const KINDS = {
      table: { folder: 'AxTable', codeType: 'xml-table' },
      form: { folder: 'AxForm', codeType: 'xml-form' },
      'menu-item-display': { folder: 'AxMenuItemDisplay', codeType: 'xml-any' },
      'menu-item-action': { folder: 'AxMenuItemAction', codeType: 'xml-any' },
    };
    type Kind = keyof typeof KINDS;
    let index: XppSymbolIndex;
    const fileOf = (kind: Kind) => nodePath.join(ws.repo, 'ContosoExt', 'ContosoExt', KINDS[kind].folder, `${NAME}.xml`);
    const addObjects = (...kinds: Kind[]) => {
      for (const kind of kinds) {
        fs.mkdirSync(nodePath.dirname(fileOf(kind)), { recursive: true });
        fs.writeFileSync(fileOf(kind), `<${KINDS[kind].folder}><Name>${NAME}</Name></${KINDS[kind].folder}>`);
        index.addSymbol({ name: NAME, type: kind, filePath: fileOf(kind), model: 'ContosoExt' });
      }
    };
    const resolve = (...entries: unknown[]) => resolveStoredTargets(entries, { db: index.getReadDb(), gitCandidates: [] });
    const typesOf = (r: { targets: StoredTarget[] }) => r.targets.map(t => t.codeType);
    const validate = async (...objects: unknown[]) => {
      const res = await validateCodeTool(req({ mode: 'syntax', objects }), { symbolIndex: index } as any);
      return (res as any).content[0].text as string;
    };

    beforeEach(() => { index = new XppSymbolIndex(':memory:'); });
    afterEach(() => {
      index.close();
      for (const kind of Object.keys(KINDS) as Kind[]) fs.rmSync(fileOf(kind), { force: true });
    });

    // The row of an extension names its base object as parent; the lookup saw top-level rows only.
    it.each([['by name alone', 'CustTable.ContosoExt'], ['by type', { objectType: 'form-extension', objectName: 'custtable.contosoext' }]])(
      'finds an extension %s', async (_how, entry) => {
        const file = nodePath.join(ws.repo, 'ContosoExt', 'ContosoExt', 'AxFormExtension', 'CustTable.ContosoExt.xml');
        fs.mkdirSync(nodePath.dirname(file), { recursive: true });
        fs.writeFileSync(file, '<AxFormExtension><Name>CustTable.ContosoExt</Name></AxFormExtension>');
        index.addSymbol({ name: 'CustTable.ContosoExt', type: 'form-extension', parentName: 'CustTable', filePath: file, model: 'ContosoExt' });
        const r = await resolve(entry);
        fs.rmSync(file, { force: true });
        expect(r.notes).toEqual([]);
        expect(typesOf(r)).toEqual(['xml-form']);
      });

    it.each([['menu', 'AxMenu'], ['configuration-key', 'AxConfigurationKey'], ['data-entity', 'AxDataEntityView'], ['macro', 'AxMacroDictionary']])(
      'finds a %s by name alone', async (type, folder) => {
        const file = nodePath.join(ws.repo, 'ContosoExt', 'ContosoExt', folder, 'ContosoRentOther.xml');
        fs.mkdirSync(nodePath.dirname(file), { recursive: true });
        fs.writeFileSync(file, `<${folder}><Name>ContosoRentOther</Name></${folder}>`);
        index.addSymbol({ name: 'ContosoRentOther', type: type as any, filePath: file, model: 'ContosoExt' });
        const r = await resolve('ContosoRentOther');
        fs.rmSync(file, { force: true });
        expect(r.notes).toEqual([]);
        expect(r.targets).toHaveLength(1);
      });

    it('asks for the type instead of picking one', async () => {
      addObjects('form', 'table', 'menu-item-display');
      const r = await resolve(NAME);
      expect(r.targets).toEqual([]);
      expect(r.unchecked).toBe(1);
      expect(r.notes).toHaveLength(1);
      expect(r.notes[0]).toContain('NOT CHECKED');
      expect(r.notes[0]).toContain('table, form, menu-item-display');
      expect(r.notes[0]).toContain(`{ "objectType": "table", "objectName": "${NAME}" }`);
    });

    it.each(Object.keys(KINDS) as Kind[])('checks only the %s when the type says so', async kind => {
      addObjects('form', 'table', 'menu-item-display', 'menu-item-action');
      const r = await resolve({ objectType: kind, objectName: NAME.toLowerCase() });
      expect(typesOf(r)).toEqual([KINDS[kind].codeType]);
      expect(r.targets[0].label).toContain(KINDS[kind].folder);
      expect(r.notes).toEqual([]);
    });

    it.each(['Table', 'AxTable', 'axtable', ' table '])('takes the spelling "%s"', async type => {
      addObjects('form', 'table');
      expect(typesOf(await resolve({ objectType: type, objectName: NAME }))).toEqual(['xml-table']);
    });

    it.each(['AxMenuItemDisplay', 'menuitemdisplay', 'MenuItemDisplay'])('takes the spelling "%s"', async objectType => {
      addObjects('form', 'menu-item-display');
      expect((await resolve({ objectType, objectName: NAME })).targets[0].label).toContain('AxMenuItemDisplay');
    });

    it('asks which menu item when both kinds have the name', async () => {
      addObjects('menu-item-display', 'menu-item-action');
      const r = await resolve({ objectType: 'menu-item', objectName: NAME });
      expect(r.targets).toEqual([]);
      expect(r.notes[0]).toContain('menu-item-display, menu-item-action');
    });

    it('says what the name is when the type is wrong', async () => {
      addObjects('form', 'table');
      const r = await resolve({ objectType: 'class', objectName: NAME });
      expect(r.targets).toEqual([]);
      expect(r.unchecked).toBe(1);
      expect(r.notes[0]).toContain('no class');
      expect(r.notes[0]).toContain('table, form');
    });

    it('asks also when the form shares its name only with a menu item', async () => {
      addObjects('menu-item-display', 'form');
      const r = await resolve(NAME);
      expect(r.targets).toEqual([]);
      expect(r.unchecked).toBe(1);
      expect(r.notes[0]).toContain('form, menu-item-display');
    });

    it('needs no type when only one object has the name', async () => {
      addObjects('menu-item-display');
      const r = await resolve(NAME);
      expect(r.targets).toHaveLength(1);
      expect(r.notes).toEqual([]);
    });

    it('checks an object once when it is named by name, by type and by path', async () => {
      addObjects('table');
      const r = await resolve(NAME, { objectType: 'table', objectName: NAME }, fileOf('table'), fileOf('table').replaceAll('\\', '/'));
      expect(r.targets).toHaveLength(1);
    });

    it('says when the XML cannot be read', async () => {
      addObjects('table');
      fs.rmSync(fileOf('table'));
      const r = await resolve({ objectType: 'table', objectName: NAME });
      expect(r.targets).toEqual([]);
      expect(r.unchecked).toBe(1);
      expect(r.notes[0]).toContain('could not be read. Pass its file path');
    });

    it('checks the other entries and does not report a clean pass', async () => {
      addObjects('form', 'table');
      const text = await validate(NAME, { objectType: 'form', objectName: NAME });
      expect(text).toMatch(/^⚠️ validate_code on 1 stored object\(s\): .*1 clean, 1 NOT CHECKED/);
    });

    it.each([{ objectType: 'table', name: NAME }, 42, null])('reports the entry %j as not checked', async entry => {
      addObjects('form');
      const text = await validate(entry, NAME);
      expect(text).toMatch(/^⚠️ .*1 NOT CHECKED/);
      expect(text).toContain('An entry is a name');
    });

    it('reports a name given twice once', async () => {
      addObjects('form', 'table');
      const r = await resolve(NAME, NAME);
      expect(r.notes).toHaveLength(1);
      expect(r.unchecked).toBe(1);
    });

    it('takes { objectType, objectName } through validate_code', async () => {
      addObjects('form', 'table');
      const text = await validate({ objectType: 'form', objectName: NAME });
      expect(text).toContain('validate_code on 1 stored object(s)');
      expect(text).toContain('AxForm');
      expect(text).not.toContain('NOT CHECKED');
    });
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
    const { targets, notes, unchecked } = await resolveStoredTargets(many, { gitCandidates: [] });
    expect(targets).toHaveLength(MAX_STORED_OBJECTS);
    expect(unchecked).toBe(2);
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
