/**
 * d365fo_file(action="modify", operation="rename-object").
 *
 * The rewrite rules first, because they decide what a rename may touch: a form
 * named after its table, a field named after its EDT and a data source named
 * after its table are all common, and none of them is the object being renamed.
 * Then the whole operation on a model on disk: dry run, apply (file, project
 * entry, references in a second workspace model) and the refusals.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';

const state = vi.hoisted(() => ({
  root: '',
  projectPath: '',
  extensions: [] as Array<{ name: string; model: string; type: string }>,
  holders: [] as Array<{ model: string }>,
}));

vi.mock('../../src/utils/configManager', () => ({
  getConfigManager: vi.fn(() => ({
    ensureLoaded: vi.fn(async () => {}),
    getModelName: vi.fn(() => 'ContosoExt'),
    getWriteAnchorModel: vi.fn(() => 'ContosoExt'),
    getProjectPath: vi.fn(async () => state.projectPath),
    getProjectsForModel: vi.fn(() => [state.projectPath]),
    getToolProjectSwitch: vi.fn(() => null),
    getCustomPackagesPath: vi.fn(async () => state.root),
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
    const m = model ?? 'ContosoExt';
    const p = path.join(state.root, m, m, folder, `${name}.xml`);
    return fs.existsSync(p) ? p : null;
  }),
}));

vi.mock('../../src/tools/write/writeAnchorGuard', () => ({
  resolveAnchorModel: vi.fn(async () => 'ContosoExt'),
}));

vi.mock('../../src/workspace/workspaceModels', async (orig) => ({
  ...(await orig<typeof import('../../src/workspace/workspaceModels')>()),
  workspaceModels: () => [{ name: 'ContosoExt', source: 'anchor' }, { name: 'ContosoCore', source: 'config' }],
}));

vi.mock('../../src/tools/write/inlineIndexUpsert', () => ({ upsertWrittenFileIntoIndex: vi.fn(async () => '') }));
vi.mock('../../src/bridge/index', () => ({ bridgeRefreshProvider: vi.fn(async () => {}) }));

import { rewriteXppReferences, rewriteAotXml } from '../../src/tools/write/renameObject';
import { d365foFileTool } from '../../src/tools/d365foFile';
import { forgetCreatedArtifact, lookupCreatedArtifact, recordCreatedArtifact } from '../../src/workspace/createdArtifactLedger';

const symbolIndex = {
  removeSymbolsByFile: vi.fn(() => ({ deletedCount: 1 })),
  getReadDb: () => ({
    prepare: (sql: string) => ({
      all: () => (/extension_metadata/.test(sql) ? state.extensions
        : /extends_class/.test(sql) ? []
          : /SELECT DISTINCT model/.test(sql) ? state.holders : []),
    }),
  }),
};
const context: any = { symbolIndex, parser: {} };

function call(args: Record<string, unknown>) {
  const request: CallToolRequest = {
    method: 'tools/call',
    params: { name: 'd365fo_file', arguments: { action: 'modify', operation: 'rename-object', ...args } },
  };
  return d365foFileTool(request, context) as Promise<{ content: Array<{ text: string }>; isError?: boolean }>;
}

const text = (r: { content: Array<{ text: string }> }) => r.content.map(c => c.text).join('\n');

describe('rewriteXppReferences', () => {
  it('rewrites type uses of a class, not members, strings, comments or another kind of intrinsic', () => {
    const src = [
      'class ContosoRunner extends ContosoFoo',
      '{',
      '    ContosoFoo foo = ContosoFoo::construct();',
      '    str n = classStr(ContosoFoo);',
      '    str f = formStr(ContosoFoo);',
      '    str s = "ContosoFoo"; // ContosoFoo',
      '    contosoFoo.run(); x.ContosoFoo(); y::ContosoFoo();',
      '}',
    ].join('\n');
    const r = rewriteXppReferences(src, 'ContosoFoo', 'ContosoBar', 'class');
    expect(r.text).toContain('extends ContosoBar');
    expect(r.text).toContain('ContosoBar foo = ContosoBar::construct();');
    expect(r.text).toContain('classStr(ContosoBar)');
    expect(r.text).toContain('formStr(ContosoFoo)');
    expect(r.text).toContain('"ContosoFoo"; // ContosoFoo');
    expect(r.text).toContain('contosoFoo.run(); x.ContosoFoo(); y::ContosoFoo();');
    expect(r.edits).toHaveLength(4);
    // formStr, the string, the comment, and the three member spellings.
    expect(r.review).toHaveLength(6);
  });

  it('leaves a field named after the EDT alone', () => {
    const src = 'ContosoAmount amount = t.ContosoAmount; FieldId id = fieldNum(ContosoTable, ContosoAmount); str e = extendedTypeStr(ContosoAmount);';
    const r = rewriteXppReferences(src, 'ContosoAmount', 'ContosoNetAmount', 'edt');
    expect(r.text).toBe(
      'ContosoNetAmount amount = t.ContosoAmount; FieldId id = fieldNum(ContosoTable, ContosoAmount); str e = extendedTypeStr(ContosoNetAmount);',
    );
  });
});

describe('rewriteAotXml', () => {
  it('renames the table a form data source uses, not the data source or the menu item form', () => {
    const form = '<AxForm><Name>ContosoFoo</Name><DataSources><AxFormDataSource><Name>ContosoFoo</Name>' +
      '<Table>ContosoFoo</Table></AxFormDataSource></DataSources></AxForm>';
    const r = rewriteAotXml(form, 'ContosoFoo', 'ContosoBar', 'table', { ownFile: false, axFolder: 'AxForm' });
    expect(r.text).toBe(form.replace('<Table>ContosoFoo</Table>', '<Table>ContosoBar</Table>'));
    expect(r.review).toHaveLength(2);

    const item = '<AxMenuItemDisplay><Name>ContosoFoo</Name><Object>ContosoFoo</Object></AxMenuItemDisplay>';
    expect(rewriteAotXml(item, 'ContosoFoo', 'ContosoBar', 'table', { ownFile: false, axFolder: 'AxMenuItemDisplay' }).text).toBe(item);
  });

  it('renames the root name of the own file but not a field of the same name', () => {
    const table = '<AxTable><Name>ContosoAmount</Name><Fields><AxTableField><Name>ContosoAmount</Name>' +
      '<ExtendedDataType>ContosoAmount</ExtendedDataType></AxTableField></Fields></AxTable>';
    const r = rewriteAotXml(table, 'ContosoAmount', 'ContosoNetAmount', 'edt', { ownFile: false, axFolder: 'AxTable' });
    expect(r.text).toContain('<Name>ContosoAmount</Name><ExtendedDataType>ContosoNetAmount</ExtendedDataType>');
    expect(r.text).toContain('<AxTable><Name>ContosoAmount</Name>');
  });
});

describe('d365fo_file rename-object', () => {
  const ext = () => path.join(state.root, 'ContosoExt', 'ContosoExt');
  const core = () => path.join(state.root, 'ContosoCore', 'ContosoCore');
  const put = (p: string, content: string) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content); };

  beforeEach(() => {
    state.root = fs.mkdtempSync(path.join(os.tmpdir(), 'rename-object-'));
    state.projectPath = path.join(state.root, 'Projects', 'ContosoExt.rnrproj');
    state.extensions = [];
    state.holders = [];
    put(path.join(ext(), 'AxClass', 'ContosoFoo.xml'),
      '<?xml version="1.0" encoding="utf-8"?>\n<AxClass xmlns:i="http://www.w3.org/2001/XMLSchema-instance">\n' +
      '\t<Name>ContosoFoo</Name>\n\t<SourceCode>\n\t\t<Declaration><![CDATA[\npublic class ContosoFoo\n{\n}\n]]></Declaration>\n' +
      '\t\t<Methods>\n\t\t\t<Method>\n\t\t\t\t<Name>construct</Name>\n\t\t\t\t<Source><![CDATA[\n' +
      '    public static ContosoFoo construct()\n    {\n        return new ContosoFoo();\n    }\n]]></Source>\n' +
      '\t\t\t</Method>\n\t\t</Methods>\n\t</SourceCode>\n</AxClass>\n');
    put(path.join(ext(), 'AxClass', 'ContosoCaller.xml'),
      '<AxClass><Name>ContosoCaller</Name><SourceCode><Declaration><![CDATA[\nclass ContosoCaller\n{\n' +
      '    void run() { ContosoFoo::construct(); }\n}\n]]></Declaration></SourceCode></AxClass>\n');
    put(path.join(core(), 'AxClass', 'ContosoCoreUser.xml'),
      '<AxClass><Name>ContosoCoreUser</Name><SourceCode><Declaration><![CDATA[\nclass ContosoCoreUser extends ContosoFoo\n{\n}\n]]></Declaration></SourceCode></AxClass>\n');
    put(state.projectPath,
      '<?xml version="1.0" encoding="utf-8"?>\r\n<Project ToolsVersion="14.0" xmlns="http://schemas.microsoft.com/developer/msbuild/2003">\r\n' +
      '  <PropertyGroup>\r\n    <Model>ContosoExt</Model>\r\n  </PropertyGroup>\r\n  <ItemGroup>\r\n    <Folder Include="Classes\\" />\r\n  </ItemGroup>\r\n' +
      '  <ItemGroup>\r\n    <Content Include="AxClass\\ContosoFoo">\r\n      <SubType>Content</SubType>\r\n      <Name>ContosoFoo</Name>\r\n' +
      '      <Link>Classes\\ContosoFoo</Link>\r\n    </Content>\r\n  </ItemGroup>\r\n</Project>\r\n');
  });

  afterEach(() => {
    fs.rmSync(state.root, { recursive: true, force: true });
  });

  it('lists every planned edit in a dry run and writes nothing', async () => {
    const before = fs.readFileSync(path.join(core(), 'AxClass', 'ContosoCoreUser.xml'), 'utf-8');
    const r = await call({ objectType: 'class', objectName: 'ContosoFoo', newObjectName: 'ContosoBar' });
    expect(r.isError).toBeFalsy();
    const out = text(r);
    expect(out).toContain('DRY RUN');
    expect(out).toContain('ContosoCaller.xml');
    expect(out).toContain('ContosoCoreUser.xml');
    expect(out).toContain('Project entries: ContosoExt (`AxClass\\ContosoFoo` → `AxClass\\ContosoBar`)');
    expect(fs.existsSync(path.join(ext(), 'AxClass', 'ContosoFoo.xml'))).toBe(true);
    expect(fs.existsSync(path.join(ext(), 'AxClass', 'ContosoBar.xml'))).toBe(false);
    expect(fs.readFileSync(path.join(core(), 'AxClass', 'ContosoCoreUser.xml'), 'utf-8')).toBe(before);
  });

  it('renames the file, the project entry and the references in both workspace models', async () => {
    const r = await call({ objectType: 'class', objectName: 'ContosoFoo', newObjectName: 'ContosoBar', dryRun: false });
    expect(r.isError, text(r)).toBeFalsy();

    expect(fs.existsSync(path.join(ext(), 'AxClass', 'ContosoFoo.xml'))).toBe(false);
    const own = fs.readFileSync(path.join(ext(), 'AxClass', 'ContosoBar.xml'), 'utf-8');
    expect(own).toContain('<Name>ContosoBar</Name>');
    expect(own).toContain('public class ContosoBar');
    expect(own).toContain('public static ContosoBar construct()');
    expect(own).toContain('return new ContosoBar();');
    expect(own).toContain('<Name>construct</Name>');
    expect(own).not.toContain('ContosoFoo');

    expect(fs.readFileSync(path.join(ext(), 'AxClass', 'ContosoCaller.xml'), 'utf-8')).toContain('ContosoBar::construct();');
    expect(fs.readFileSync(path.join(core(), 'AxClass', 'ContosoCoreUser.xml'), 'utf-8')).toContain('extends ContosoBar');

    const project = fs.readFileSync(state.projectPath, 'utf-8');
    expect(project).toContain('Include="AxClass\\ContosoBar"');
    expect(project).not.toContain('ContosoFoo');
    expect(symbolIndex.removeSymbolsByFile).toHaveBeenCalledWith(path.join(ext(), 'AxClass', 'ContosoFoo.xml'));
  });

  it('removes the compiler-metadata copy of the old name, so a Visual Studio build does not deploy it', async () => {
    const copy = path.join(state.root, 'ContosoExt', 'XppMetadata', 'ContosoExt', 'AxClass', 'ContosoFoo.xml');
    put(copy, '<AxClass><Name>ContosoFoo</Name></AxClass>');
    await call({ objectType: 'class', objectName: 'ContosoFoo', newObjectName: 'ContosoBar' });
    expect(fs.existsSync(copy)).toBe(true); // a dry run leaves it
    const r = await call({ objectType: 'class', objectName: 'ContosoFoo', newObjectName: 'ContosoBar', dryRun: false });
    expect(r.isError, text(r)).toBeFalsy();
    expect(fs.existsSync(copy)).toBe(false);
  });

  it('hands the record of a file created this session over to the new name', async () => {
    const oldPath = path.join(ext(), 'AxClass', 'ContosoFoo.xml');
    const newPath = path.join(ext(), 'AxClass', 'ContosoBar.xml');
    recordCreatedArtifact({ filePath: oldPath, objectType: 'class', objectName: 'ContosoFoo', projectPath: state.projectPath });
    await call({ objectType: 'class', objectName: 'ContosoFoo', newObjectName: 'ContosoBar', dryRun: false });
    expect(lookupCreatedArtifact(oldPath)).toBeUndefined();
    expect(lookupCreatedArtifact(newPath)).toMatchObject({ filePath: newPath, objectName: 'ContosoBar', projectPath: state.projectPath });
    forgetCreatedArtifact(newPath);
  });

  it.each([true, false])('refuses rename-object inside operations[] before anything is written (atomic: %s)', async atomic => {
    const before = fs.readFileSync(path.join(ext(), 'AxClass', 'ContosoFoo.xml'), 'utf-8');
    const r: any = await d365foFileTool({
      method: 'tools/call',
      params: { name: 'd365fo_file', arguments: {
        action: 'modify', objectType: 'class', objectName: 'ContosoFoo', atomic,
        operations: [
          { operation: 'rename-object', params: { newObjectName: 'ContosoBar', dryRun: false } },
          { operation: 'remove-method', params: { methodName: 'doesNotExist' } },
        ],
      } },
    } as CallToolRequest, context);
    expect(r.isError).toBe(true);
    expect(text(r)).toContain('operations[0]');
    expect(text(r)).toContain('on its own');
    expect(fs.readFileSync(path.join(ext(), 'AxClass', 'ContosoFoo.xml'), 'utf-8')).toBe(before);
    expect(fs.existsSync(path.join(ext(), 'AxClass', 'ContosoBar.xml'))).toBe(false);
  });

  it('refuses when a model the workspace does not develop extends the object', async () => {
    state.extensions = [{ name: 'ContosoFoo_ContosoOther_Extension', model: 'ContosoOther', type: 'class-extension' }];
    const r = await call({ objectType: 'class', objectName: 'ContosoFoo', newObjectName: 'ContosoBar', dryRun: false });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain('ContosoOther');
    expect(fs.existsSync(path.join(ext(), 'AxClass', 'ContosoFoo.xml'))).toBe(true);
  });

  it('refuses a metadata extension even in a workspace model', async () => {
    state.extensions = [{ name: 'ContosoFoo.ContosoExtension', model: 'ContosoExt', type: 'table-extension' }];
    const r = await call({ objectType: 'class', objectName: 'ContosoFoo', newObjectName: 'ContosoBar' });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain('metadata extension');
  });

  it('refuses a name another object already has', async () => {
    state.holders = [{ model: 'ContosoCore' }];
    const r = await call({ objectType: 'class', objectName: 'ContosoFoo', newObjectName: 'ContosoBar' });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain('already exists');
  });

  it('refuses an object of a standard model', async () => {
    const std = path.join(state.root, 'ApplicationSuite', 'Foundation', 'AxClass', 'ContosoFoo.xml');
    put(std, '<AxClass><Name>ContosoFoo</Name></AxClass>');
    const r = await call({ objectType: 'class', filePath: std, newObjectName: 'ContosoBar', dryRun: false });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain('standard Microsoft model');
    expect(fs.existsSync(std)).toBe(true);
  });

  it('refuses an object type it does not cover', async () => {
    const r = await call({ objectType: 'form', objectName: 'ContosoFoo', newObjectName: 'ContosoBar' });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain('class, table, edt or enum');
  });
});
