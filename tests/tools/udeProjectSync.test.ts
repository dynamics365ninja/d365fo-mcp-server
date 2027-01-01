import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  addInheritanceRoots,
  describeSyncLists,
  emptySyncLists,
  incrementalSyncArgument,
  projectSyncLists,
  projectSyncScope,
  readProjectDeploySettings,
  syncListEntries,
} from '../../src/tools/sdlc/udeProjectSync';
import { inheritanceParent } from '../../src/utils/parentTables';

/** A .rnrproj as Visual Studio writes it: DeployOnline in the first group, DBSyncInBuild per configuration. */
function rnrproj(items: string[], { deployOnline = 'True', dbSync = ['True'], model = 'ContosoExt' } = {}) {
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<Project ToolsVersion="14.0" DefaultTargets="Build" xmlns="http://schemas.microsoft.com/developer/msbuild/2003">',
    '  <PropertyGroup>',
    `    <Model>${model}</Model>`,
    `    <DeployOnline>${deployOnline}</DeployOnline>`,
    '    <Name>ContosoProject</Name>',
    '  </PropertyGroup>',
    ...dbSync.map((value, i) => [
      `  <PropertyGroup Condition="'$(Configuration)|$(Platform)' == '${i === 0 ? 'Debug' : 'Release'}|AnyCPU'">`,
      `    <DBSyncInBuild>${value}</DBSyncInBuild>`,
      '  </PropertyGroup>',
    ].join('\n')),
    '  <ItemGroup>',
    ...items.map(item => `    <Content Include="${item}">\n      <SubType>Content</SubType>\n    </Content>`),
    '  </ItemGroup>',
    '</Project>',
  ].join('\n');
}

const table = (props: string) => `<?xml version="1.0" encoding="utf-8"?>\n<AxTable>\n\t<Name>X</Name>\n${props}\n\t<Fields>\n\t\t<AxTableField><Name>F</Name></AxTableField>\n\t</Fields>\n</AxTable>`;

describe('readProjectDeploySettings', () => {
  it('is on when DeployOnline and DBSyncInBuild are True', () => {
    expect(readProjectDeploySettings(rnrproj([]))).toEqual({ deployOnline: true, dbSyncInBuild: true });
  });

  it.each([
    ['DeployOnline False', { deployOnline: 'False' }, { deployOnline: false, dbSyncInBuild: true }],
    ['DBSyncInBuild False', { dbSync: ['False'] }, { deployOnline: true, dbSyncInBuild: false }],
    ['DBSyncInBuild False in one configuration', { dbSync: ['True', 'False'] }, { deployOnline: true, dbSyncInBuild: false }],
    ['DBSyncInBuild missing', { dbSync: [] }, { deployOnline: true, dbSyncInBuild: false }],
  ])('is off with %s', (_name, options, expected) => {
    expect(readProjectDeploySettings(rnrproj([], options))).toEqual(expected);
  });

  it('reads the values whatever their case and surrounding space', () => {
    const xml = rnrproj([]).replace('<DeployOnline>True', '<DeployOnline> true ').replace('<DBSyncInBuild>True', '<DBSyncInBuild>TRUE');
    expect(readProjectDeploySettings(xml)).toEqual({ deployOnline: true, dbSyncInBuild: true });
  });
});

describe('projectSyncLists', () => {
  it('sorts the project items into the lists Visual Studio sends', () => {
    const lists = projectSyncLists(rnrproj([
      'AxTable\\ContosoRentEquipmentTable',
      'AxView\\ContosoRentView',
      'AxDataEntityView\\ContosoRentEquipmentEntity',
      'AxViewExtension\\CustTableListView.ContosoExt',
      'AxDataEntityViewExtension\\VendVendorV2Entity.ContosoExt',
      'AxTableExtension\\CustTable.ContosoExt',
      'AxKPI\\ContosoRentKpi',
      'AxAggregateDataEntity\\ContosoRentAggregate',
      'AxSecurityRole\\ContosoRentClerk',
      'AxSecurityRoleExtension\\AccountsReceivableClerk.ContosoExt',
      'AxSecurityDuty\\ContosoRentMaintain',
      'AxSecurityDutyExtension\\CustTableMaintain.ContosoExt',
      'AxSecurityPrivilege\\ContosoRentEquipmentTableMaintain',
      'AxSecurityPolicy\\ContosoRentPolicy',
      'AxMenuItemDisplay\\ContosoRentEquipmentTable',
      'AxMenuItemAction\\ContosoRentPost',
      'AxMenuItemOutput\\ContosoRentReport',
      'AxForm\\ContosoRentEquipmentTable',
      'AxReport\\ContosoRentReport',
    ]));
    expect(lists).toEqual({
      ...emptySyncLists(),
      Tables: ['ContosoRentEquipmentTable', 'ContosoRentView', 'ContosoRentEquipmentEntity', 'CustTableListView', 'VendVendorV2Entity'],
      TableExtensions: ['CustTable.ContosoExt'],
      Kpis: ['ContosoRentKpi'],
      Ades: ['ContosoRentAggregate'],
      SecurityRoles: ['ContosoRentClerk'],
      SecurityRoleExtensions: ['AccountsReceivableClerk.ContosoExt'],
      SecurityDuties: ['ContosoRentMaintain'],
      SecurityDutyExtensions: ['CustTableMaintain.ContosoExt'],
      SecurityPrivileges: ['ContosoRentEquipmentTableMaintain'],
      SecurityPolicies: ['ContosoRentPolicy'],
      DisplayMenuItems: ['ContosoRentEquipmentTable'],
      ActionMenuItems: ['ContosoRentPost'],
      OutputMenuItems: ['ContosoRentReport'],
      Forms: ['ContosoRentEquipmentTable'],
      Reports: ['ContosoRentReport'],
    });
    // Visual Studio sends views in Tables, so these two stay empty.
    expect(lists.Views).toEqual([]);
    expect(lists.ViewExtensions).toEqual([]);
  });

  it('leaves out what Visual Studio does not sync', () => {
    const lists = projectSyncLists(rnrproj([
      'AxClass\\ContosoRentService', 'AxEnum\\ContosoRentStatus', 'AxEdt\\ContosoRentId',
      'AxFormExtension\\CustTable.ContosoExt', 'AxLabelFile\\ContosoExt_en-US', 'AxTableExtension',
    ]));
    expect(syncListEntries(lists)).toEqual([]);
  });

  it('lists a base once, however many extensions of it the project has', () => {
    const lists = projectSyncLists(rnrproj([
      'AxDataEntityView\\VendVendorV2Entity',
      'AxDataEntityViewExtension\\VendVendorV2Entity.ContosoExt',
      'AxDataEntityViewExtension\\vendvendorv2entity.ContosoCore',
    ]));
    expect(lists.Tables).toEqual(['VendVendorV2Entity']);
  });

  it('reads forward slashes and escaped names', () => {
    const lists = projectSyncLists(rnrproj(['AxTable/ContosoA', 'AxTable\\Contoso&amp;B']));
    expect(lists.Tables).toEqual(['ContosoA', 'Contoso&B']);
  });
});

describe('the sync argument', () => {
  it('has the keys in the order the environment records them', () => {
    const lists = { ...emptySyncLists(), Tables: ['ContosoRentEquipmentTable'], TableExtensions: ['VendTable.ContosoExt'] };
    expect(incrementalSyncArgument(lists)).toBe(
      '{"Tables":["ContosoRentEquipmentTable"],"TableExtensions":["VendTable.ContosoExt"],"Views":[],"ViewExtensions":[],' +
      '"Kpis":[],"Ades":[],"SecurityRoles":[],"SecurityRoleExtensions":[],"SecurityDuties":[],"SecurityDutyExtensions":[],' +
      '"SecurityPrivileges":[],"SecurityPolicies":[],"DisplayMenuItems":[],"ActionMenuItems":[],"OutputMenuItems":[],' +
      '"Forms":[],"Reports":[]}');
    expect(describeSyncLists(lists)).toBe('Tables: ContosoRentEquipmentTable; TableExtensions: VendTable.ContosoExt');
  });
});

describe('inheritance roots', () => {
  const tables: Record<string, string> = {
    ContosoDerived: table('\t<Extends>ContosoMiddle</Extends>\n\t<SupportInheritance>Yes</SupportInheritance>'),
    ContosoMiddle: table('\t<Extends>ContosoRoot</Extends>\n\t<SupportInheritance>Yes</SupportInheritance>'),
    ContosoRoot: table('\t<SupportInheritance>Yes</SupportInheritance>'),
    ContosoPlain: table('\t<TableGroup>Main</TableGroup>'),
    ContosoNoFlag: table('\t<Extends>ContosoRoot</Extends>'),
    ContosoLoopA: table('\t<Extends>ContosoLoopB</Extends>\n\t<SupportInheritance>Yes</SupportInheritance>'),
    ContosoLoopB: table('\t<Extends>ContosoLoopA</Extends>\n\t<SupportInheritance>Yes</SupportInheritance>'),
    ContosoOrphan: table('\t<Extends>ContosoMissing</Extends>\n\t<SupportInheritance>Yes</SupportInheritance>'),
  };
  const read = async (name: string) => tables[name];

  it('reads the parent only from table-level properties', () => {
    expect(inheritanceParent(tables.ContosoDerived)).toBe('ContosoMiddle');
    expect(inheritanceParent(tables.ContosoNoFlag)).toBeUndefined();
    expect(inheritanceParent(table('\t<SupportInheritance>Yes</SupportInheritance>').replace('<Name>F</Name>', '<Extends>Nope</Extends>'))).toBeUndefined();
  });

  it('adds the root of a derived table, once', async () => {
    const lists = { ...emptySyncLists(), Tables: ['ContosoDerived', 'ContosoMiddle'] };
    const added = await addInheritanceRoots(lists, ['ContosoDerived', 'ContosoMiddle'], read);
    expect(added).toEqual(['ContosoRoot']);
    expect(lists.Tables).toEqual(['ContosoDerived', 'ContosoMiddle', 'ContosoRoot']);
  });

  it('adds nothing for a table without inheritance, a root, a loop or a parent it cannot find', async () => {
    const lists = { ...emptySyncLists(), Tables: ['ContosoPlain', 'ContosoRoot', 'ContosoNoFlag', 'ContosoLoopA', 'ContosoOrphan'] };
    const added = await addInheritanceRoots(lists, [...lists.Tables], read);
    expect(added).toEqual([]);
    expect(lists.Tables).toHaveLength(5);
  });
});

describe('projectSyncScope', () => {
  let root: string;
  beforeEach(() => { root = mkdtempSync(path.join(os.tmpdir(), 'ude-project-sync-')); });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const write = (xml: string) => {
    const file = path.join(root, 'ContosoProject.rnrproj');
    writeFileSync(file, xml);
    return file;
  };
  const none = async () => undefined;

  it('scopes the sync to the project when it deploys and syncs on build', async () => {
    const file = write(rnrproj(['AxTable\\ContosoRentEquipmentTable', 'AxTableExtension\\VendTable.ContosoExt', 'AxClass\\ContosoRentService']));
    const scope = await projectSyncScope(file, 'contosoext', none);
    expect(scope).toMatchObject({ project: 'ContosoProject', addedRoots: [] });
    expect(syncListEntries(scope!.lists)).toEqual([
      { list: 'Tables', name: 'ContosoRentEquipmentTable' },
      { list: 'TableExtensions', name: 'VendTable.ContosoExt' },
    ]);
  });

  it.each([
    ['no project', undefined],
    ['a missing project', 'missing'],
  ])('keeps the earlier behaviour with %s', async (_name, file) => {
    expect(await projectSyncScope(file && path.join(root, file), 'ContosoExt', none)).toBeUndefined();
  });

  it('keeps the earlier behaviour when the project does not deploy and sync on build', async () => {
    expect(await projectSyncScope(write(rnrproj(['AxTable\\ContosoA'], { deployOnline: 'False' })), 'ContosoExt', none)).toBeUndefined();
    expect(await projectSyncScope(write(rnrproj(['AxTable\\ContosoA'], { dbSync: ['False'] })), 'ContosoExt', none)).toBeUndefined();
  });

  it('keeps the earlier behaviour for a project of another model', async () => {
    expect(await projectSyncScope(write(rnrproj(['AxTable\\ContosoA'], { model: 'ContosoCore' })), 'ContosoExt', none)).toBeUndefined();
  });

  it('adds the inheritance root of a project table', async () => {
    const file = write(rnrproj(['AxTable\\ContosoDerived']));
    const scope = await projectSyncScope(file, 'ContosoExt', async name => name === 'ContosoDerived'
      ? table('\t<Extends>ContosoRoot</Extends>\n\t<SupportInheritance>Yes</SupportInheritance>')
      : table('\t<SupportInheritance>Yes</SupportInheritance>'));
    expect(scope?.lists.Tables).toEqual(['ContosoDerived', 'ContosoRoot']);
    expect(scope?.addedRoots).toEqual(['ContosoRoot']);
  });

  it('returns the scope with empty lists for a project with nothing to sync', async () => {
    const scope = await projectSyncScope(write(rnrproj(['AxClass\\ContosoRentService'])), 'ContosoExt', none);
    expect(scope).toBeDefined();
    expect(syncListEntries(scope!.lists)).toEqual([]);
  });
});
