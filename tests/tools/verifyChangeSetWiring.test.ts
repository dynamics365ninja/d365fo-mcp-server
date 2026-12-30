/**
 * verify_d365fo_project objects: ["git:<ref>"] — the wiring of a change set:
 * one project per object, the security chain of new menu items, label ids, and the sync.
 * A real git repo in a temp folder holds a ContosoExt model and two projects.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import nodePath from 'path';
import { execFileSync } from 'child_process';

const ws = vi.hoisted(() => ({ repo: '' }));
vi.mock('../../src/utils/configManager.js', () => ({
  getConfigManager: () => ({
    getPackagePath: () => ws.repo,
    getDevEnvironmentType: async () => 'traditional',
    getModelName: () => 'ContosoExt',
    getProjectPath: async () => nodePath.join(ws.repo, 'Projects', 'ContosoA', 'ContosoA.rnrproj'),
    getProjectsForModel: () => [
      nodePath.join(ws.repo, 'Projects', 'ContosoA', 'ContosoA.rnrproj'),
      nodePath.join(ws.repo, 'Projects', 'ContosoB', 'ContosoB.rnrproj'),
    ],
    getWorkspacePath: () => ws.repo,
  }),
}));

import { verifyD365ProjectTool } from '../../src/tools/sdlc/verifyD365Project';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, stdio: 'pipe' }).toString();

const write = (rel: string, content: string) => {
  const p = nodePath.join(ws.repo, rel);
  fs.mkdirSync(nodePath.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
};
const model = (rel: string, content: string) => write(nodePath.join('ContosoExt', 'ContosoExt', rel), content);
const project = (name: string, includes: string[]) => write(
  nodePath.join('Projects', name, `${name}.rnrproj`),
  `<Project><ItemGroup>${includes.map(i => `<Content Include="${i}" />`).join('')}</ItemGroup></Project>`,
);

const run = async (objects: unknown[], context: any = {}) => {
  const r: any = await verifyD365ProjectTool(
    { method: 'tools/call', params: { name: 'verify_d365fo_project', arguments: { objects } } } as any,
    context,
  );
  return { text: r.content[0].text as string, isError: r.isError };
};
const row = (text: string, name: string) => text.split('\n').find(l => l.startsWith(`| ${name} |`)) ?? '';

describe('verify_d365fo_project — git:<ref> wiring', () => {
  beforeEach(() => {
    ws.repo = fs.mkdtempSync(nodePath.join(os.tmpdir(), 'wiring-'));
    model('AxLabelFile/LabelResources/en-US/ContosoExt.en-US.label.txt', 'ContosoTableLabel=Contoso table\n');
    model('AxClass/ContosoOld.xml', '<AxClass><Name>ContosoOld</Name></AxClass>');
    project('ContosoA', ['AxClass\\ContosoOld']);
    project('ContosoB', []);
    git(ws.repo, 'init', '-q', '-b', 'main');
    git(ws.repo, 'add', '.');
    git(ws.repo, 'commit', '-q', '-m', 'base');
  });
  afterEach(() => fs.rmSync(ws.repo, { recursive: true, force: true }));

  it('flags a menu item in no privilege and passes one with a full chain', async () => {
    model('AxMenuItemDisplay/ContosoOrphanItem.xml', '<AxMenuItemDisplay><Name>ContosoOrphanItem</Name></AxMenuItemDisplay>');
    model('AxMenuItemDisplay/ContosoWiredItem.xml', '<AxMenuItemDisplay><Name>ContosoWiredItem</Name></AxMenuItemDisplay>');
    model('AxSecurityPrivilege/ContosoWiredItemView.xml',
      '<AxSecurityPrivilege><Name>ContosoWiredItemView</Name><EntryPoints><AxSecurityEntryPointReference>' +
      '<Name>ContosoWiredItem</Name><ObjectName>ContosoWiredItem</ObjectName><ObjectType>MenuItemDisplay</ObjectType>' +
      '</AxSecurityEntryPointReference></EntryPoints></AxSecurityPrivilege>');
    model('AxSecurityDuty/ContosoDuty.xml',
      '<AxSecurityDuty><Name>ContosoDuty</Name><Privileges><AxSecurityPrivilegeReference><Name>ContosoWiredItemView</Name>' +
      '</AxSecurityPrivilegeReference></Privileges></AxSecurityDuty>');
    model('AxSecurityRole/ContosoRole.xml',
      '<AxSecurityRole><Name>ContosoRole</Name><Duties><AxSecurityDutyReference><Name>ContosoDuty</Name>' +
      '</AxSecurityDutyReference></Duties></AxSecurityRole>');
    project('ContosoA', ['AxClass\\ContosoOld', 'AxMenuItemDisplay\\ContosoOrphanItem', 'AxMenuItemDisplay\\ContosoWiredItem',
      'AxSecurityPrivilege\\ContosoWiredItemView', 'AxSecurityDuty\\ContosoDuty', 'AxSecurityRole\\ContosoRole']);

    const { text } = await run(['git:main']);
    expect(row(text, 'ContosoOrphanItem')).toContain('❌ in no privilege');
    expect(row(text, 'ContosoWiredItem')).toContain('✅ ContosoWiredItemView → ContosoDuty → ContosoRole');
    expect(text).not.toContain('ContosoOld');
    expect(text).toContain('❌ 1 problem(s)');
  });

  it('follows a privilege added to a standard duty through the index to its role', async () => {
    model('AxMenuItemAction/ContosoPostItem.xml', '<AxMenuItemAction><Name>ContosoPostItem</Name></AxMenuItemAction>');
    model('AxSecurityPrivilege/ContosoPostItemMaintain.xml',
      '<AxSecurityPrivilege><Name>ContosoPostItemMaintain</Name><EntryPoints><AxSecurityEntryPointReference>' +
      '<Name>ContosoPostItem</Name><ObjectName>ContosoPostItem</ObjectName></AxSecurityEntryPointReference>' +
      '</EntryPoints></AxSecurityPrivilege>');
    model('AxSecurityDutyExtension/CustTableMaintain.ContosoExt.xml',
      '<AxSecurityDutyExtension><Name>CustTableMaintain.ContosoExt</Name><Privileges><AxSecurityPrivilegeReference>' +
      '<Name>ContosoPostItemMaintain</Name></AxSecurityPrivilegeReference></Privileges></AxSecurityDutyExtension>');
    const db = {
      prepare: (sql: string) => ({
        all: (...p: unknown[]) => sql.includes("to_type = 'duty'") && p.includes('CustTableMaintain')
          ? [{ to_name: 'CustTableMaintain', from_name: 'AccountsReceivableManager' }] : [],
      }),
    };
    const { text } = await run(['git:main'], { symbolIndex: { getReadDb: () => db } });
    expect(row(text, 'ContosoPostItem')).toContain('✅ ContosoPostItemMaintain → CustTableMaintain → AccountsReceivableManager');
  });

  it('accepts a standard role that names the privilege directly', async () => {
    model('AxMenuItemDisplayExtension/CustTable.ContosoExt.xml',
      '<AxMenuItemDisplayExtension><Name>CustTable.ContosoExt</Name></AxMenuItemDisplayExtension>');
    project('ContosoA', ['AxClass\\ContosoOld', 'AxMenuItemDisplayExtension\\CustTable.ContosoExt']);
    const db = {
      prepare: (sql: string) => ({
        all: (...p: unknown[]) =>
          sql.includes('security_privilege_entries') && p.includes('CustTable')
            ? [{ entry_point_name: 'CustTable', privilege_name: 'CustTableFullControl', object_type: 'MenuItemDisplay', access_level: '' }]
          : sql.includes("from_type = 'role' AND to_type = 'privilege'") && p.includes('CustTableFullControl')
            ? [{ from_name: 'SystemUser', to_name: 'CustTableFullControl' }]
          : [],
      }),
    };
    const { text } = await run(['git:main'], { symbolIndex: { getReadDb: () => db } });
    expect(row(text, 'CustTable.ContosoExt')).toContain('✅ CustTableFullControl → SystemUser');
  });

  it('follows a menu item extension through the item it extends', async () => {
    model('AxMenuItemDisplayExtension/CustTable.ContosoExt.xml',
      '<AxMenuItemDisplayExtension><Name>CustTable.ContosoExt</Name></AxMenuItemDisplayExtension>');
    project('ContosoA', ['AxClass\\ContosoOld', 'AxMenuItemDisplayExtension\\CustTable.ContosoExt']);
    const db = {
      prepare: (sql: string) => ({
        all: (...p: unknown[]) =>
          sql.includes('security_privilege_entries') && p.includes('CustTable')
            ? [{ entry_point_name: 'CustTable', privilege_name: 'CustTableFullControl', object_type: 'MenuItemDisplay', access_level: '' }]
          : sql.includes("from_type = 'duty'") && p.includes('CustTableFullControl')
            ? [{ to_name: 'CustTableFullControl', from_name: 'CustTableMaintain' }]
          : sql.includes("to_type = 'duty'") && p.includes('CustTableMaintain')
            ? [{ to_name: 'CustTableMaintain', from_name: 'AccountsReceivableManager' }]
          : [],
      }),
    };
    const { text } = await run(['git:main'], { symbolIndex: { getReadDb: () => db } });
    expect(row(text, 'CustTable.ContosoExt')).toContain('✅ CustTableFullControl → CustTableMaintain → AccountsReceivableManager');
  });

  it('checks every operation of a changed service for a grant', async () => {
    model('AxService/ContosoItemService.xml',
      '<AxService><Name>ContosoItemService</Name><Class>ContosoItemServiceClass</Class><ServiceOperations>' +
      '<AxServiceOperation><Name>getItems</Name></AxServiceOperation>' +
      '<AxServiceOperation><Name>postItems</Name></AxServiceOperation></ServiceOperations></AxService>');
    const grant = (op: string) => '<AxSecurityEntryPointReference><Name>' + op + '</Name><ObjectChildName>' + op +
      '</ObjectChildName><ObjectName>ContosoItemService</ObjectName><ObjectType>ServiceOperation</ObjectType>' +
      '</AxSecurityEntryPointReference>';
    model('AxSecurityRole/ContosoRole.xml',
      '<AxSecurityRole><Name>ContosoRole</Name><Privileges><AxSecurityPrivilegeReference><Name>ContosoItemServiceInvoke</Name>' +
      '</AxSecurityPrivilegeReference></Privileges></AxSecurityRole>');
    model('AxSecurityPrivilege/ContosoItemServiceInvoke.xml',
      `<AxSecurityPrivilege><Name>ContosoItemServiceInvoke</Name><EntryPoints>${grant('getItems')}</EntryPoints></AxSecurityPrivilege>`);
    project('ContosoA', ['AxClass\\ContosoOld', 'AxService\\ContosoItemService']);

    expect(row((await run(['git:main'])).text, 'ContosoItemService')).toContain('❌ operation postItems: in no privilege');

    model('AxSecurityPrivilege/ContosoItemServiceInvoke.xml',
      `<AxSecurityPrivilege><Name>ContosoItemServiceInvoke</Name><EntryPoints>${grant('getItems')}${grant('postItems')}` +
      '</EntryPoints></AxSecurityPrivilege>');
    expect(row((await run(['git:main'])).text, 'ContosoItemService'))
      .toContain('✅ 2 operation(s), getItems: ContosoItemServiceInvoke → ContosoRole');
  });

  it('checks a public data entity for a privilege that grants it, and skips a private one', async () => {
    model('AxDataEntityView/ContosoPublicEntity.xml',
      '<AxDataEntityView><Name>ContosoPublicEntity</Name><IsPublic>Yes</IsPublic></AxDataEntityView>');
    model('AxDataEntityView/ContosoOrphanEntity.xml',
      '<AxDataEntityView><Name>ContosoOrphanEntity</Name><IsPublic>Yes</IsPublic></AxDataEntityView>');
    model('AxDataEntityView/ContosoPrivateEntity.xml',
      '<AxDataEntityView><Name>ContosoPrivateEntity</Name></AxDataEntityView>');
    model('AxSecurityPrivilege/ContosoPublicEntityMaintain.xml',
      '<AxSecurityPrivilege><Name>ContosoPublicEntityMaintain</Name><DataEntityPermissions><AxSecurityDataEntityPermission>' +
      '<Grant><Read>Allow</Read></Grant><Name>ContosoPublicEntity</Name></AxSecurityDataEntityPermission>' +
      '</DataEntityPermissions><EntryPoints /></AxSecurityPrivilege>');
    model('AxSecurityDuty/ContosoDuty.xml',
      '<AxSecurityDuty><Name>ContosoDuty</Name><Privileges><AxSecurityPrivilegeReference><Name>ContosoPublicEntityMaintain</Name>' +
      '</AxSecurityPrivilegeReference></Privileges></AxSecurityDuty>');
    model('AxSecurityRole/ContosoRole.xml',
      '<AxSecurityRole><Name>ContosoRole</Name><Duties><AxSecurityDutyReference><Name>ContosoDuty</Name>' +
      '</AxSecurityDutyReference></Duties></AxSecurityRole>');

    const { text } = await run(['git:main']);
    expect(row(text, 'ContosoPublicEntity')).toContain('✅ ContosoPublicEntityMaintain → ContosoDuty → ContosoRole');
    expect(row(text, 'ContosoOrphanEntity')).toContain('❌ in no privilege');
    expect(row(text, 'ContosoPrivateEntity')).toMatch(/\| – \|[^|]*\|$/);
  });

  it('flags a label id the model label file does not have', async () => {
    model('AxTable/ContosoTable.xml',
      '<AxTable><Name>ContosoTable</Name><Label>@ContosoExt:ContosoTableLabel</Label><Fields><AxTableField>' +
      '<Label>@ContosoExt:ContosoNoSuchLabel</Label></AxTableField></Fields></AxTable>');
    project('ContosoA', ['AxClass\\ContosoOld', 'AxTable\\ContosoTable']);

    const { text } = await run(['git:main']);
    expect(row(text, 'ContosoTable')).toContain('❌ missing @ContosoExt:ContosoNoSuchLabel');
    expect(row(text, 'ContosoTable')).not.toContain('ContosoTableLabel');
  });

  it('checks legacy @SYS-style label ids against the label index', async () => {
    model('AxTable/ContosoTable.xml',
      '<AxTable><Name>ContosoTable</Name><Label>@SYS12345</Label><Fields><AxTableField>' +
      '<Label>@SYS99999999</Label></AxTableField></Fields></AxTable>');
    model('AxEdt/ContosoEdt.xml', '<AxEdt><Name>ContosoEdt</Name><HelpText>@GLS4170035</HelpText></AxEdt>');
    model('AxClass/ContosoHelper.xml',
      '<AxClass><Name>ContosoHelper</Name><SourceCode><Declaration>class ContosoHelper {\n' +
      '  str caption() { return "@sys12345"; } // mail to ops@contoso4\n}</Declaration></SourceCode></AxClass>');
    project('ContosoA', ['AxClass\\ContosoOld', 'AxTable\\ContosoTable', 'AxClass\\ContosoHelper', 'AxEdt\\ContosoEdt']);
    const symbolIndex = {
      getLabelById: (r: string) => (r === '@SYS12345' ? [{ labelId: '@SYS12345' }] : []),
      // SYS is indexed, GLS is not (as when its package is left out).
      hasLabelFileId: (f: string) => f === 'SYS',
    };

    const { text } = await run(['git:main'], { symbolIndex });
    expect(row(text, 'ContosoTable')).toContain('❌ missing @SYS99999999');
    expect(row(text, 'ContosoEdt')).toContain('⚠️ not in the label index: @GLS4170035');
    expect(row(text, 'ContosoTable')).not.toContain('@SYS12345');
    expect(row(text, 'ContosoHelper')).toContain('✅ 1');
  });

  it('flags an object listed in two projects and one listed in none', async () => {
    model('AxClass/ContosoHelper.xml', '<AxClass><Name>ContosoHelper</Name></AxClass>');
    model('AxClass/ContosoStray.xml', '<AxClass><Name>ContosoStray</Name></AxClass>');
    project('ContosoA', ['AxClass\\ContosoOld', 'AxClass\\ContosoHelper']);
    project('ContosoB', ['AxClass\\ContosoHelper.xml']);

    const { text } = await run(['git:main']);
    expect(row(text, 'ContosoHelper')).toContain('⚠️ in 2: ContosoA, ContosoB');
    expect(row(text, 'ContosoStray')).toContain('❌ in no project');
  });

  it('says a table change needs a sync and a class-only change does not', async () => {
    model('AxClass/ContosoHelper.xml', '<AxClass><Name>ContosoHelper</Name></AxClass>');
    expect((await run(['git:main'])).text).toContain('Database sync: not needed');

    model('AxTable/ContosoTable.xml', '<AxTable><Name>ContosoTable</Name></AxTable>');
    expect((await run(['git:main'])).text).toContain('Database sync: needed on the next deploy (schema changed: ContosoTable)');
  });

  it('says a deleted table or enum needs a sync, and a deleted class does not', async () => {
    model('AxTable/ContosoGoneTable.xml', '<AxTable><Name>ContosoGoneTable</Name></AxTable>');
    model('AxEnum/ContosoGoneEnum.xml', '<AxEnum><Name>ContosoGoneEnum</Name></AxEnum>');
    git(ws.repo, 'add', '.');
    git(ws.repo, 'commit', '-q', '-m', 'schema');

    // A deleted class alone changes no schema.
    fs.rmSync(nodePath.join(ws.repo, 'ContosoExt', 'ContosoExt', 'AxClass', 'ContosoOld.xml'));
    expect((await run(['git:HEAD'])).text).toContain('Nothing to check');

    // Only deletions, nothing left to open: still a sync.
    fs.rmSync(nodePath.join(ws.repo, 'ContosoExt', 'ContosoExt', 'AxTable', 'ContosoGoneTable.xml'));
    fs.rmSync(nodePath.join(ws.repo, 'ContosoExt', 'ContosoExt', 'AxEnum', 'ContosoGoneEnum.xml'));
    const uncommitted = (await run(['git:HEAD'])).text;
    expect(uncommitted).toContain('Database sync: needed on the next deploy');
    expect(uncommitted).toContain('ContosoGoneTable (deleted)');
    expect(uncommitted).toContain('ContosoGoneEnum (deleted)');

    // Committed deletions next to an unrelated change count the same way.
    git(ws.repo, 'add', '-A');
    git(ws.repo, 'commit', '-q', '-m', 'drop');
    model('AxClass/ContosoHelper.xml', '<AxClass><Name>ContosoHelper</Name></AxClass>');
    const committed = (await run(['git:HEAD~1'])).text;
    expect(committed).toContain('Database sync: needed on the next deploy (schema changed: ContosoGoneEnum (deleted), ContosoGoneTable (deleted))');
    expect(row(committed, 'ContosoGoneTable')).toBe('');
  });

  it('takes the entry with an objectType too, and reports a bad ref as an error', async () => {
    expect((await run([{ objectType: 'class', objectName: 'git:main' }])).text).toContain('Nothing to check');
    const bad = await run(['git:no-such-ref']);
    expect(bad.isError).toBe(true);
    expect(bad.text).toContain('no-such-ref');
  });

  it('finds a label id that exists only in a language the index does not keep', async () => {
    vi.stubEnv('LABEL_LANGUAGES', 'en-US');
    model('AxLabelFile/LabelResources/fi/ContosoExt.fi.label.txt', 'ContosoFiOnly=Vain suomeksi\n');
    model('AxTable/ContosoTable.xml', '<AxTable><Name>ContosoTable</Name><Label>@ContosoExt:ContosoFiOnly</Label></AxTable>');
    project('ContosoA', ['AxClass\\ContosoOld', 'AxTable\\ContosoTable']);

    const { text } = await run(['git:HEAD']);

    expect(row(text, 'ContosoTable')).not.toContain('missing');
    vi.unstubAllEnvs();
  });
});
