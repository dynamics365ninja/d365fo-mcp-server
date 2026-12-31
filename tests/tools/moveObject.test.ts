/**
 * d365fo_file(action="modify", operation="move-object").
 *
 * The name reading first, because it decides what the reference checks see.
 * Then the whole operation on packages on disk: a dry run, an apply (file,
 * project entries), and every refusal: a Microsoft model on either side, a model
 * the workspace does not develop, a clash, a type or label file the target does
 * not see, and code left behind that would stop compiling.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import { buildDescriptorXml, MODEL_ID_MIN } from '../../src/metadata/modelInventory';

const state = vi.hoisted(() => ({
  root: '',
  projects: {} as Record<string, string[]>,
  workspace: ['ContosoExt', 'ContosoCore', 'ContosoTools'],
}));

vi.mock('../../src/utils/configManager', () => ({
  getConfigManager: vi.fn(() => ({
    ensureLoaded: vi.fn(async () => {}),
    getModelName: vi.fn(() => 'ContosoExt'),
    getWriteAnchorModel: vi.fn(() => 'ContosoExt'),
    getProjectPath: vi.fn(async () => undefined),
    getProjectsForModel: vi.fn((m: string) => state.projects[m] ?? []),
    getToolProjectSwitch: vi.fn(() => null),
    getCustomPackagesPath: vi.fn(async () => state.root),
    getMicrosoftPackagesPath: vi.fn(async () => null),
    getPackagePath: vi.fn(() => state.root),
  })),
  extractModelFromFilePath: vi.fn(() => null),
}));

vi.mock('../../src/utils/modelClassifier', async (orig) => ({
  ...(await orig<typeof import('../../src/utils/modelClassifier')>()),
  isStandardModel: (m: string) => !m.startsWith('Contoso'),
}));

vi.mock('../../src/utils/pathContainment', async (orig) => ({
  ...(await orig<typeof import('../../src/utils/pathContainment')>()),
  // <root>\<Package>\<Model>\Ax<Type>\<Name>.xml
  assertWritePathAllowed: vi.fn(async (p: string) => {
    const parts = path.relative(state.root, p).split(path.sep);
    return parts.length === 4
      ? { ok: true, canonicalPath: p, packageSegment: parts[0], modelSegment: parts[1] }
      : { ok: false, reason: 'outside the package roots' };
  }),
}));

vi.mock('../../src/utils/objectFileLookup', async (orig) => ({
  ...(await orig<typeof import('../../src/utils/objectFileLookup')>()),
  findD365FileOnDisk: vi.fn(async (type: string, name: string, model?: string) => {
    const folder = { class: 'AxClass', table: 'AxTable', edt: 'AxEdt', enum: 'AxEnum' }[type]!;
    for (const m of model ? [model] : ['ContosoExt', 'ContosoCore', 'ContosoTools', 'ApplicationPlatform']) {
      const p = path.join(state.root, m, m, folder, `${name}.xml`);
      if (fs.existsSync(p)) return p;
    }
    return null;
  }),
}));

vi.mock('../../src/utils/crossModelWriteGuard', async (orig) => ({
  ...(await orig<typeof import('../../src/utils/crossModelWriteGuard')>()),
  crossModelWriteRefusal: vi.fn((c: { owningModel: string; objectName: string }) =>
    state.workspace.includes(c.owningModel) ? null : `⛔ Refusing to modify "${c.objectName}" in model "${c.owningModel}"`),
}));

vi.mock('../../src/tools/write/writeAnchorGuard', () => ({ resolveAnchorModel: vi.fn(async () => 'ContosoExt') }));
vi.mock('../../src/tools/write/inlineIndexUpsert', () => ({ upsertWrittenFileIntoIndex: vi.fn(async () => '') }));
vi.mock('../../src/bridge/index', () => ({ bridgeRefreshProvider: vi.fn(async () => {}) }));

import { namesUsedIn, labelFilesUsedIn } from '../../src/tools/write/moveObject';
import { d365foFileTool } from '../../src/tools/d365foFile';

const symbolIndex = { removeSymbolsByFile: vi.fn(() => ({ deletedCount: 1 })), getReadDb: () => null };
const context: any = { symbolIndex, parser: {} };

function call(args: Record<string, unknown>) {
  const request: CallToolRequest = {
    method: 'tools/call',
    params: { name: 'd365fo_file', arguments: { action: 'modify', operation: 'move-object', objectType: 'class', ...args } },
  };
  return d365foFileTool(request, context) as Promise<{ content: Array<{ text: string }>; isError?: boolean }>;
}
const text = (r: { content: Array<{ text: string }> }) => r.content.map(c => c.text).join('\n');

const put = (p: string, content: string) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content); };
const model = (name: string) => path.join(state.root, name, name);
const cls = (name: string, body: string) =>
  `<AxClass><Name>${name}</Name><SourceCode><Declaration><![CDATA[\n${body}\n]]></Declaration></SourceCode></AxClass>\n`;

function seed(name: string, refs: string[], id: number, publisher = 'Contoso Ltd.', layer = 14) {
  put(path.join(state.root, name, 'Descriptor', `${name}.xml`), buildDescriptorXml({
    name, displayName: name, description: '', id, layer, publisher, modelModule: name,
    version: { major: 1, minor: 0, build: 0, revision: 0 }, moduleReferences: refs,
  }));
  fs.mkdirSync(model(name), { recursive: true });
}

function project(modelName: string, entries: string[]): string {
  const p = path.join(state.root, 'Projects', `${modelName}.rnrproj`);
  put(p, '<?xml version="1.0" encoding="utf-8"?>\r\n<Project ToolsVersion="14.0" xmlns="http://schemas.microsoft.com/developer/msbuild/2003">\r\n' +
    `  <PropertyGroup>\r\n    <Model>${modelName}</Model>\r\n  </PropertyGroup>\r\n  <ItemGroup>\r\n    <Folder Include="Classes\\" />\r\n  </ItemGroup>\r\n` +
    '  <ItemGroup>\r\n' + entries.map(e =>
      `    <Content Include="AxClass\\${e}">\r\n      <SubType>Content</SubType>\r\n      <Name>${e}</Name>\r\n      <Link>Classes\\${e}</Link>\r\n    </Content>\r\n`).join('') +
    '  </ItemGroup>\r\n</Project>\r\n');
  state.projects[modelName] = [p];
  return p;
}

describe('namesUsedIn', () => {
  it('reads type names from code and metadata, not names, members, strings, comments or label ids', () => {
    const xml = '<AxTable><Name>ContosoFoo</Name><Label>@ContosoExt:Foo</Label><Fields><AxTableField>' +
      '<Name>ContosoAmount</Name><ExtendedDataType>ContosoAmountEdt</ExtendedDataType></AxTableField></Fields>' +
      '<SourceCode><Methods><Method><Name>run</Name><Source><![CDATA[void run() { ContosoHelper::go(); x.ContosoMember(); ' +
      'str s = "ContosoInString"; // ContosoInComment\n }]]></Source></Method></Methods></SourceCode></AxTable>';
    const names = namesUsedIn(xml);
    expect(names.has('contosoamountedt')).toBe(true);
    expect(names.has('contosohelper')).toBe(true);
    for (const n of ['contosofoo', 'contosoamount', 'contosomember', 'contosoinstring', 'contosoincomment', 'contosoext', 'foo']) {
      expect(names.has(n)).toBe(false);
    }
    expect([...labelFilesUsedIn(xml)]).toEqual(['ContosoExt']);
  });
});

describe('d365fo_file move-object of an object with content files', () => {
  it.each(['resource', 'skill'])('refuses a %s: its content would stay behind', async objectType => {
    const r = await call({ objectType, objectName: 'ContosoRentLogo', targetModel: 'ContosoCore', dryRun: false });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain('content files');
  });
});

describe('d365fo_file move-object', () => {
  beforeEach(() => {
    state.root = fs.mkdtempSync(path.join(os.tmpdir(), 'move-object-'));
    state.projects = {};
    state.workspace = ['ContosoExt', 'ContosoCore', 'ContosoTools'];
    seed('ApplicationPlatform', [], 1, 'Microsoft Corporation', 0);
    seed('ContosoCore', ['ApplicationPlatform'], MODEL_ID_MIN);
    seed('ContosoExt', ['ApplicationPlatform', 'ContosoCore'], MODEL_ID_MIN + 1);
    seed('ContosoTools', ['ApplicationPlatform'], MODEL_ID_MIN + 2);
    put(path.join(model('ApplicationPlatform'), 'AxClass', 'Global.xml'), cls('Global', 'class Global {}'));
  });

  afterEach(() => {
    fs.rmSync(state.root, { recursive: true, force: true });
  });

  it('moves a class down into the package its users already reference, with its project entries', async () => {
    put(path.join(model('ContosoExt'), 'AxClass', 'ContosoFoo.xml'), cls('ContosoFoo', 'class ContosoFoo\n{\n    void run() { Global::info(""); }\n}'));
    put(path.join(model('ContosoExt'), 'AxClass', 'ContosoCaller.xml'), cls('ContosoCaller', 'class ContosoCaller { void run() { ContosoFoo f; } }'));
    const extProject = project('ContosoExt', ['ContosoFoo', 'ContosoCaller']);
    const coreProject = project('ContosoCore', []);

    const dry = await call({ objectName: 'ContosoFoo', targetModel: 'ContosoCore' });
    expect(dry.isError).toBeFalsy();
    expect(text(dry)).toContain('DRY RUN');
    expect(text(dry)).toContain('model ContosoExt (package ContosoExt) → ContosoCore (package ContosoCore)');
    expect(text(dry)).toContain('1 file(s) in other models use it and still see it after the move.');
    expect(fs.existsSync(path.join(model('ContosoCore'), 'AxClass', 'ContosoFoo.xml'))).toBe(false);

    const res = await call({ objectName: 'ContosoFoo', targetModel: 'ContosoCore', dryRun: false });
    expect(res.isError).toBeFalsy();
    expect(text(res)).toContain('✅ Moved class "ContosoFoo" from ContosoExt to ContosoCore.');
    expect(fs.existsSync(path.join(model('ContosoExt'), 'AxClass', 'ContosoFoo.xml'))).toBe(false);
    expect(fs.readFileSync(path.join(model('ContosoCore'), 'AxClass', 'ContosoFoo.xml'), 'utf-8')).toContain('Global::info');
    expect(fs.readFileSync(extProject, 'utf-8')).not.toContain('AxClass\\ContosoFoo"');
    expect(fs.readFileSync(extProject, 'utf-8')).toContain('AxClass\\ContosoCaller');
    expect(fs.readFileSync(coreProject, 'utf-8')).toContain('AxClass\\ContosoFoo');
    expect(symbolIndex.removeSymbolsByFile).toHaveBeenCalledWith(path.join(model('ContosoExt'), 'AxClass', 'ContosoFoo.xml'));
  });

  it('moves an object between two models of one package (its own file is no clash)', async () => {
    // A second model in package ContosoExt: <root>\ContosoExt\Descriptor\ContosoExtra.xml, folder ContosoExt\ContosoExtra.
    put(path.join(state.root, 'ContosoExt', 'Descriptor', 'ContosoExtra.xml'), buildDescriptorXml({
      name: 'ContosoExtra', displayName: 'ContosoExtra', description: '', id: MODEL_ID_MIN + 3, layer: 14,
      publisher: 'Contoso Ltd.', modelModule: 'ContosoExt', version: { major: 1, minor: 0, build: 0, revision: 0 },
      moduleReferences: ['ApplicationPlatform', 'ContosoCore'],
    }));
    const extra = path.join(state.root, 'ContosoExt', 'ContosoExtra');
    fs.mkdirSync(extra, { recursive: true });
    state.workspace.push('ContosoExtra');
    put(path.join(model('ContosoExt'), 'AxClass', 'ContosoFoo.xml'), cls('ContosoFoo', 'class ContosoFoo {}'));

    const res = await call({ objectName: 'ContosoFoo', modelName: 'ContosoExt', targetModel: 'ContosoExtra', dryRun: false });
    expect(text(res)).not.toContain('already holds');
    expect(res.isError).toBeFalsy();
    expect(text(res)).toContain('share package ContosoExt');
    expect(fs.existsSync(path.join(extra, 'AxClass', 'ContosoFoo.xml'))).toBe(true);
    expect(fs.existsSync(path.join(model('ContosoExt'), 'AxClass', 'ContosoFoo.xml'))).toBe(false);
  });

  it('refuses when code left behind cannot see the target, and says when the reference would be a cycle', async () => {
    put(path.join(model('ContosoCore'), 'AxClass', 'ContosoFoo.xml'), cls('ContosoFoo', 'class ContosoFoo {}'));
    put(path.join(model('ContosoExt'), 'AxClass', 'ContosoCaller.xml'), cls('ContosoCaller', 'class ContosoCaller extends ContosoFoo {}'));
    const res = await call({ objectName: 'ContosoFoo', targetModel: 'ContosoTools', dryRun: false });
    expect(res.isError).toBe(true);
    expect(text(res)).toContain('model ContosoExt uses ContosoFoo in AxClass\\ContosoCaller, and package ContosoExt does not reference ContosoTools.');
    expect(text(res)).toContain('Add ContosoTools to the references of ContosoExt first');
    expect(fs.existsSync(path.join(model('ContosoCore'), 'AxClass', 'ContosoFoo.xml'))).toBe(true);
    expect(fs.existsSync(path.join(model('ContosoTools'), 'AxClass', 'ContosoFoo.xml'))).toBe(false);

    // ContosoTools → ContosoExt already: ContosoExt referencing ContosoTools back would be a cycle.
    seed('ContosoTools', ['ApplicationPlatform', 'ContosoExt'], MODEL_ID_MIN + 2);
    const cycle = await call({ objectName: 'ContosoFoo', targetModel: 'ContosoTools' });
    expect(text(cycle)).toContain('This move would be refused');
    expect(text(cycle)).toContain('would close a cycle');
  });

  it('refuses when the object uses types or labels of a package the target does not reference', async () => {
    put(path.join(model('ContosoCore'), 'AxClass', 'ContosoHelper.xml'), cls('ContosoHelper', 'class ContosoHelper {}'));
    put(path.join(model('ContosoCore'), 'AxLabelFile', 'ContosoCore_en-US.xml'), '<AxLabelFile><Name>ContosoCore_en-US</Name></AxLabelFile>');
    put(path.join(model('ContosoExt'), 'AxClass', 'ContosoFoo.xml'),
      cls('ContosoFoo', 'class ContosoFoo { void run() { ContosoHelper::construct(); info("@ContosoCore:Done"); } }'));
    const res = await call({ objectName: 'ContosoFoo', targetModel: 'ContosoTools' });
    expect(res.isError).toBe(true);
    expect(text(res)).toContain('ContosoFoo uses ContosoHelper from package ContosoCore, which ContosoTools does not reference.');
    expect(text(res)).toContain('ContosoFoo uses labels of label file ContosoCore (package ContosoCore)');
  });

  it('refuses a Microsoft model on either side, a model the workspace does not develop, and a clash', async () => {
    put(path.join(model('ContosoExt'), 'AxClass', 'ContosoFoo.xml'), cls('ContosoFoo', 'class ContosoFoo {}'));

    const intoMs = await call({ objectName: 'ContosoFoo', targetModel: 'ApplicationPlatform' });
    expect(intoMs.isError).toBe(true);
    expect(text(intoMs)).toContain('it is a Microsoft model');

    const outOfMs = await call({ objectName: 'Global', targetModel: 'ContosoExt' });
    expect(outOfMs.isError).toBe(true);
    expect(text(outOfMs)).toContain('belongs to the Microsoft model "ApplicationPlatform"');

    state.workspace = ['ContosoExt', 'ContosoCore'];
    const foreign = await call({ objectName: 'ContosoFoo', targetModel: 'ContosoTools' });
    expect(foreign.isError).toBe(true);
    expect(text(foreign)).toContain('in model "ContosoTools"');

    put(path.join(model('ContosoCore'), 'AxClass', 'ContosoFoo.xml'), cls('ContosoFoo', 'class ContosoFoo {}'));
    const clash = await call({ objectName: 'ContosoFoo', modelName: 'ContosoExt', targetModel: 'ContosoCore' });
    expect(clash.isError).toBe(true);
    expect(text(clash)).toContain('model ContosoCore already holds AxClass\\ContosoFoo');

    const missing = await call({ objectName: 'ContosoFoo', modelName: 'ContosoExt', targetModel: 'ContosoNowhere' });
    expect(text(missing)).toContain('No model named "ContosoNowhere"');
  });

  it('refuses move-object inside operations[]', async () => {
    const request: CallToolRequest = {
      method: 'tools/call',
      params: { name: 'd365fo_file', arguments: {
        action: 'modify', objectType: 'class', objectName: 'ContosoFoo',
        operations: [{ operation: 'move-object', targetModel: 'ContosoCore' }],
      } },
    };
    const res = await d365foFileTool(request, context) as { content: Array<{ text: string }> };
    expect(text(res)).toContain('move-object runs on its own');
  });
});
