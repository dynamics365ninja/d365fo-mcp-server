/**
 * run_systest_class(changedSince): the SELECTION of test classes. Nothing here runs a test:
 * every tool call below either lists (listOnly), finds nothing, or stops before a run.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const workspace = vi.hoisted(() => ({ path: '' }));
vi.mock('../../src/utils/configManager.js', () => ({
  getConfigManager: () => ({
    ensureLoaded: async () => {},
    getWorkspacePath: () => workspace.path,
    getProjectPath: async () => null,
    getCustomPackagesPath: async () => null,
    // A run would need these; the tests below never get that far.
    getDevEnvironmentType: async () => { throw new Error('a test tried to run'); },
  }),
}));

import { changedTargetOf, classCode, selectTestClasses, selectTestClassesSince } from '../../src/tools/sdlc/sysTestSelection';
import { sysTestRunnerTool } from '../../src/tools/sdlc/sysTestRunner';

const testClass = (name: string, body: string, opts: { extendsName?: string; abstract?: boolean } = {}) => `<?xml version="1.0" encoding="utf-8"?>
<AxClass xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
\t<Name>${name}</Name>
\t<SourceCode>
\t\t<Declaration><![CDATA[
${opts.abstract ? 'abstract ' : ''}class ${name} extends ${opts.extendsName ?? 'SysTestCase'}
{
}
]]></Declaration>
\t\t<Methods>
\t\t\t<Method>
\t\t\t\t<Name>testIt</Name>
\t\t\t\t<Source><![CDATA[
    public void testIt()
    {
${body}
    }
]]></Source>
\t\t\t</Method>
\t\t</Methods>
\t</SourceCode>
</AxClass>
`;

const plainClass = (name: string, extra = '') => `<AxClass><Name>${name}</Name><SourceCode><Declaration><![CDATA[
${extra}
class ${name}
{
}
]]></Declaration></SourceCode></AxClass>`;

const p = (model: string, folder: string, name: string) => path.join('C:\\repo\\Metadata', model, model, folder, `${name}.xml`);

describe('changedTargetOf', () => {
  it('names an extension by the object it extends', () => {
    expect(changedTargetOf(p('ContosoExt', 'AxTableExtension', 'CustTable.ContosoExt'))?.subject).toBe('CustTable');
    expect(changedTargetOf(p('ContosoExt', 'AxClass', 'SalesLineType_ContosoExt_Extension'),
      plainClass('SalesLineType_ContosoExt_Extension', '[ExtensionOf(classStr(SalesLineType))]'))?.subject).toBe('SalesLineType');
    expect(changedTargetOf(p('ContosoExt', 'AxTable', 'ContosoRentTable'))).toMatchObject({ model: 'ContosoExt', subject: 'ContosoRentTable' });
    expect(changedTargetOf('C:\\repo\\Projects\\ContosoExt.rnrproj')).toBeNull();
  });
});

describe('classCode', () => {
  it('leaves comments and strings out, so a name only mentioned there does not count', () => {
    const code = classCode(testClass('ContosoRentTableTest', '// ContosoRentTable\n info("ContosoRentTable");'));
    expect(code).not.toMatch(/ContosoRentTable[^T]/);
  });
});

describe('selectTestClasses', () => {
  const changed = [
    changedTargetOf(p('ContosoExt', 'AxTable', 'ContosoRentTable'))!,
    changedTargetOf(p('ContosoExt', 'AxTableExtension', 'CustTable.ContosoExt'))!,
    changedTargetOf(p('ContosoExtTest', 'AxClass', 'ContosoChangedTest'))!,
  ];
  const candidates = [
    { file: p('ContosoExtTest', 'AxClass', 'ContosoRentTableTest'), xml: testClass('ContosoRentTableTest', '        ContosoRentTable rent;\n        rent.insert();') },
    { file: p('ContosoExtTest', 'AxClass', 'ContosoCustTest'), xml: testClass('ContosoCustTest', '        select firstonly custTable from CustTable;') },
    { file: p('ContosoExtTest', 'AxClass', 'ContosoChangedTest'), xml: testClass('ContosoChangedTest', '        this.assertTrue(true);') },
    // A test that only mentions a changed name in a comment, an abstract base and a plain class.
    { file: p('ContosoExtTest', 'AxClass', 'ContosoCommentTest'), xml: testClass('ContosoCommentTest', '        // ContosoRentTable is not used here') },
    { file: p('ContosoExtTest', 'AxClass', 'ContosoRentTestBase'), xml: testClass('ContosoRentTestBase', '        ContosoRentTable rent;', { abstract: true }) },
    { file: p('ContosoExt', 'AxClass', 'ContosoRentHelper'), xml: plainClass('ContosoRentHelper', '// ContosoRentTable') },
  ];

  it('picks a changed test class and the tests that name a changed object', () => {
    const picked = selectTestClasses(changed, candidates);
    expect(picked.map(s => [s.className, s.reason])).toEqual([
      ['ContosoChangedTest', 'changed'],
      ['ContosoCustTest', 'names CustTable'],
      ['ContosoRentTableTest', 'names ContosoRentTable'],
    ]);
    expect(picked.every(s => s.model === 'ContosoExtTest')).toBe(true);
  });

  it('picks nothing when no test touches the change', () => {
    expect(selectTestClasses([changedTargetOf(p('ContosoExt', 'AxEnum', 'ContosoRentStatus'))!], candidates)).toEqual([]);
  });
});

describe('selectTestClassesSince and run_systest_class(changedSince) (real git, no test run)', () => {
  let dir: string;
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=Contoso', '-c', 'user.email=dev@contoso.com', ...args], { cwd: dir, windowsHide: true });
  const write = (rel: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text, 'utf-8');
  };
  const TABLE = 'Metadata/ContosoExt/ContosoExt/AxTable/ContosoRentTable.xml';
  const ENUM = 'Metadata/ContosoExt/ContosoExt/AxEnum/ContosoRentStatus.xml';
  const TEST = 'Metadata/ContosoExtTest/ContosoExtTest/AxClass/ContosoRentTableTest.xml';
  const OTHER_TEST = 'Metadata/ContosoOtherTest/ContosoOtherTest/AxClass/ContosoOtherRentTest.xml';

  beforeEach(() => {
    dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'systest-select-')));
    workspace.path = dir;
    git('init', '-q', '-b', 'main');
    write(TABLE, '<AxTable><Name>ContosoRentTable</Name></AxTable>');
    write(ENUM, '<AxEnum><Name>ContosoRentStatus</Name></AxEnum>');
    write(TEST, testClass('ContosoRentTableTest', '        ContosoRentTable rent;'));
    git('add', '-A');
    git('commit', '-q', '-m', 'base');
  });

  afterEach(() => {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  });

  it('selects from the work tree, committed and uncommitted changes alike', async () => {
    write(TABLE, '<AxTable><Name>ContosoRentTable</Name><Label>@ContosoExt:Rent</Label></AxTable>');
    const sel = await selectTestClassesSince('HEAD', [dir]);
    if ('error' in sel) throw new Error(sel.error);
    expect(sel.changed.map(c => c.name)).toEqual(['ContosoRentTable']);
    expect(sel.selected.map(s => s.className)).toEqual(['ContosoRentTableTest']);
  });

  it('listOnly lists the classes with the call that would run them', async () => {
    write(TABLE, '<AxTable><Name>ContosoRentTable</Name><Label>@ContosoExt:Rent</Label></AxTable>');
    const r = await sysTestRunnerTool({ changedSince: 'HEAD', listOnly: true }, {});
    expect(r.isError).toBeUndefined();
    expect(r.content[0].text).toContain('| ContosoRentTableTest | ContosoExtTest | names ContosoRentTable |');
    expect(r.content[0].text).toContain('run_systest_class(className="ContosoRentTableTest", modelName="ContosoExtTest")');
    expect(r.content[0].text).toContain('no test ran');
  });

  it('runs nothing when no test covers the change', async () => {
    write(ENUM, '<AxEnum><Name>ContosoRentStatus</Name><Label>@ContosoExt:Status</Label></AxEnum>');
    const r = await sysTestRunnerTool({ changedSince: 'HEAD' }, {});
    expect(r.isError).toBeUndefined();
    expect(r.content[0].text).toContain('No test class is changed or names a changed object, so no test ran');
  });

  it('runs nothing, and gives one call per model, when the tests are in several models', async () => {
    write(OTHER_TEST, testClass('ContosoOtherRentTest', '        ContosoRentTable rent;'));
    write(TABLE, '<AxTable><Name>ContosoRentTable</Name><Label>@ContosoExt:Rent</Label></AxTable>');
    const r = await sysTestRunnerTool({ changedSince: 'HEAD' }, {});
    const text = r.content[0].text;
    expect(text).toContain('in 2 models');
    expect(text).toContain('modelName="ContosoExtTest"');
    expect(text).toContain('modelName="ContosoOtherTest"');
  });

  it('refuses className with changedSince, testMethod with changedSince, a bad ref and no class at all', async () => {
    expect((await sysTestRunnerTool({ changedSince: 'HEAD', className: 'ContosoRentTableTest' }, {})).isError).toBe(true);
    expect((await sysTestRunnerTool({ changedSince: 'HEAD', testMethod: 'testIt' }, {})).isError).toBe(true);
    const bad = await sysTestRunnerTool({ changedSince: 'no-such-ref' }, {});
    expect(bad.isError).toBe(true);
    expect(bad.content[0].text).toContain('No test ran');
    const none = await sysTestRunnerTool({}, {});
    expect(none.isError).toBe(true);
    expect(none.content[0].text).toContain('Pass className');
  });
});
