/**
 * ProjectFileManager Tests
 * Covers: BOM preservation, ItemGroup ordering, addToProject roundtrip
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ProjectFileManager } from '../../src/workspace/projectFile';
import { _clearCreatedArtifactLedger } from '../../src/workspace/createdArtifactLedger';

// We need to mock fs/promises so addToProject reads/writes in-memory
const fileStore = new Map<string, string>();

vi.mock('fs/promises', () => ({
  readFile: vi.fn(async (p: string) => {
    const content = fileStore.get(p);
    if (!content) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    return content;
  }),
  writeFile: vi.fn(async (p: string, data: string) => {
    fileStore.set(p, data);
  }),
  access: vi.fn(async () => {}),
  stat: vi.fn(async () => ({ size: 100 })),
  mkdir: vi.fn(async () => {}),
}));

// Mock the lock to be pass-through (no real locking needed in tests)
vi.mock('../../src/utils/projectFileLock', () => ({
  withProjectFileLock: vi.fn(async (_path: string, fn: () => Promise<boolean>) => fn()),
}));

beforeEach(() => {
  fileStore.clear();
  _clearCreatedArtifactLedger();
});

// Realistic .rnrproj content as VS 2022 creates it (with BOM)
const REALISTIC_RNRPROJ_WITH_BOM = '\uFEFF' +
`<?xml version="1.0" encoding="utf-8"?>
<Project ToolsVersion="14.0" DefaultTargets="Build" xmlns="http://schemas.microsoft.com/developer/msbuild/2003">
  <PropertyGroup>
    <Configuration Condition="'$(Configuration)' == ''">Debug</Configuration>
    <Platform Condition="'$(Platform)' == ''">AnyCPU</Platform>
    <OutputPath>bin</OutputPath>
    <Model>TestModel</Model>
    <TargetFrameworkVersion>v4.6</TargetFrameworkVersion>
  </PropertyGroup>
  <ItemGroup>
    <Folder Include="Classes\\" />
  </ItemGroup>
  <ItemGroup>
    <Content Include="AxClass\\ExistingClass">
      <SubType>Content</SubType>
      <Name>ExistingClass</Name>
      <Link>Classes\\ExistingClass</Link>
    </Content>
  </ItemGroup>
  <Import Project="$(MSBuildExtensionsPath)\\Dynamics365\\Microsoft.Dynamics.Framework.Tools.BuildTasks.Xpp.targets" />
</Project>`;

// Same without BOM
const REALISTIC_RNRPROJ_NO_BOM = REALISTIC_RNRPROJ_WITH_BOM.slice(1);

// Minimal .rnrproj with no ItemGroups (brand new project)
const MINIMAL_RNRPROJ = '\uFEFF' +
`<?xml version="1.0" encoding="utf-8"?>
<Project ToolsVersion="14.0" DefaultTargets="Build" xmlns="http://schemas.microsoft.com/developer/msbuild/2003">
  <PropertyGroup>
    <Model>TestModel</Model>
  </PropertyGroup>
  <Import Project="$(MSBuildExtensionsPath)\\Dynamics365\\Microsoft.Dynamics.Framework.Tools.BuildTasks.Xpp.targets" />
</Project>`;

describe('ProjectFileManager', () => {
  describe('BOM preservation', () => {
    it('preserves UTF-8 BOM when file originally has BOM', async () => {
      const projectPath = 'K:\\Test\\Test.rnrproj';
      fileStore.set(projectPath, REALISTIC_RNRPROJ_WITH_BOM);

      const manager = new ProjectFileManager();
      await manager.addToProject(projectPath, 'class', 'NewClass', 'K:\\Pkg\\AxClass\\NewClass.xml');

      const result = fileStore.get(projectPath)!;
      expect(result.charCodeAt(0)).toBe(0xFEFF);
    });

    it('does NOT add BOM when file originally had no BOM', async () => {
      const projectPath = 'K:\\Test\\Test.rnrproj';
      fileStore.set(projectPath, REALISTIC_RNRPROJ_NO_BOM);

      const manager = new ProjectFileManager();
      await manager.addToProject(projectPath, 'class', 'NewClass', 'K:\\Pkg\\AxClass\\NewClass.xml');

      const result = fileStore.get(projectPath)!;
      expect(result.charCodeAt(0)).not.toBe(0xFEFF);
    });
  });

  describe('addToProject content entry', () => {
    it('adds Content Include with correct format (no .xml extension)', async () => {
      const projectPath = 'K:\\Test\\Test.rnrproj';
      fileStore.set(projectPath, REALISTIC_RNRPROJ_WITH_BOM);

      const manager = new ProjectFileManager();
      const wasAdded = await manager.addToProject(projectPath, 'table', 'NewTable', 'K:\\Pkg\\AxTable\\NewTable.xml');

      expect(wasAdded).toBe(true);
      const result = fileStore.get(projectPath)!;
      expect(result).toContain('AxTable\\NewTable');
      expect(result).toContain('Tables\\NewTable');
    });

    it('returns false for duplicate entries', async () => {
      const projectPath = 'K:\\Test\\Test.rnrproj';
      fileStore.set(projectPath, REALISTIC_RNRPROJ_WITH_BOM);

      const manager = new ProjectFileManager();
      // First add
      const first = await manager.addToProject(projectPath, 'class', 'ExistingClass', 'K:\\Pkg\\AxClass\\ExistingClass.xml');
      expect(first).toBe(false); // Already in project
    });

    it('handles all object types correctly', async () => {
      const projectPath = 'K:\\Test\\Test.rnrproj';
      fileStore.set(projectPath, REALISTIC_RNRPROJ_WITH_BOM);

      const manager = new ProjectFileManager();

      const types: Array<[string, string, string]> = [
        ['table', 'AxTable', 'Tables'],
        ['enum', 'AxEnum', 'Base Enums'],
        ['form', 'AxForm', 'Forms'],
        ['edt', 'AxEdt', 'Extended Data Types'],
        ['query', 'AxQuery', 'Queries'],
        ['view', 'AxView', 'Views'],
        ['data-entity', 'AxDataEntityView', 'Data Entities'],
        ['class-extension', 'AxClass', 'Classes'],
        ['table-extension', 'AxTableExtension', 'Table Extensions'],
        ['form-extension', 'AxFormExtension', 'Form Extensions'],
        ['data-entity-extension', 'AxDataEntityViewExtension', 'Data Entity Extensions'],
        ['edt-extension', 'AxEdtExtension', 'EDT Extensions'],
        ['enum-extension', 'AxEnumExtension', 'Base Enum Extensions'],
        ['report', 'AxReport', 'Reports'],
        ['menu-item-display', 'AxMenuItemDisplay', 'Display Menu Items'],
        ['menu-item-action', 'AxMenuItemAction', 'Action Menu Items'],
        ['menu-item-output', 'AxMenuItemOutput', 'Output Menu Items'],
        ['menu-item-display-extension', 'AxMenuItemDisplayExtension', 'Display Menu Item Extensions'],
        ['menu-item-action-extension', 'AxMenuItemActionExtension', 'Action Menu Item Extensions'],
        ['menu-item-output-extension', 'AxMenuItemOutputExtension', 'Output Menu Item Extensions'],
        ['menu', 'AxMenu', 'Menus'],
        ['menu-extension', 'AxMenuExtension', 'Menu Extensions'],
        ['security-privilege', 'AxSecurityPrivilege', 'Security Privileges'],
        ['security-duty', 'AxSecurityDuty', 'Security Duties'],
        ['security-role', 'AxSecurityRole', 'Security Roles'],
        // Extensions get their OWN project folder — VS groups them under
        // "Security Duty Extensions"/"Security Role Extensions", not under the
        // base "Security Duties"/"Security Roles" nodes.
        ['security-duty-extension', 'AxSecurityDutyExtension', 'Security Duty Extensions'],
        ['security-role-extension', 'AxSecurityRoleExtension', 'Security Role Extensions'],
        ['business-event', 'AxClass', 'Classes'],
        ['tile', 'AxTile', 'Tiles'],
        ['kpi', 'AxKPI', 'KPIs'],
      ];

      for (const [objType, axPrefix, displayFolder] of types) {
        fileStore.set(projectPath, REALISTIC_RNRPROJ_WITH_BOM);
        const result = await manager.addToProject(projectPath, objType, `TestObj_${objType}`, 'K:\\Pkg\\path.xml');
        expect(result).toBe(true);
        const xml = fileStore.get(projectPath)!;
        expect(xml).toContain(`${axPrefix}\\TestObj_${objType}`);
        expect(xml).toContain(`${displayFolder}\\TestObj_${objType}`);
      }
    });
  });

  describe('ItemGroup ordering (new project)', () => {
    it('places ItemGroup BEFORE Import elements', async () => {
      const projectPath = 'K:\\Test\\Test.rnrproj';
      fileStore.set(projectPath, MINIMAL_RNRPROJ);

      const manager = new ProjectFileManager();
      await manager.addToProject(projectPath, 'class', 'FirstClass', 'K:\\Pkg\\AxClass\\FirstClass.xml');

      const result = fileStore.get(projectPath)!;
      const itemGroupPos = result.indexOf('<ItemGroup>');
      const importPos = result.indexOf('<Import');
      expect(itemGroupPos).toBeGreaterThan(-1);
      expect(importPos).toBeGreaterThan(-1);
      expect(itemGroupPos).toBeLessThan(importPos);
    });
  });

  describe('extractModelName', () => {
    it('extracts Model tag from .rnrproj', async () => {
      const projectPath = 'K:\\Test\\Test.rnrproj';
      fileStore.set(projectPath, REALISTIC_RNRPROJ_WITH_BOM);

      const manager = new ProjectFileManager();
      const modelName = await manager.extractModelName(projectPath);

      expect(modelName).toBe('TestModel');
    });

    it('handles BOM in extractModelName', async () => {
      const projectPath = 'K:\\Test\\Test.rnrproj';
      fileStore.set(projectPath, MINIMAL_RNRPROJ);

      const manager = new ProjectFileManager();
      const modelName = await manager.extractModelName(projectPath);

      expect(modelName).toBe('TestModel');
    });
  });

  describe('xmlns preservation', () => {
    it('preserves xmlns attribute on Project element after roundtrip', async () => {
      const projectPath = 'K:\\Test\\Test.rnrproj';
      fileStore.set(projectPath, REALISTIC_RNRPROJ_WITH_BOM);

      const manager = new ProjectFileManager();
      await manager.addToProject(projectPath, 'class', 'NewClass', 'K:\\Pkg\\AxClass\\NewClass.xml');

      const result = fileStore.get(projectPath)!;
      expect(result).toContain('xmlns="http://schemas.microsoft.com/developer/msbuild/2003"');
    });
  });

  /**
   * Regression: eval/corpus/runs/2026-07-30T11__L3-dualwrite-entity-mapping__174ac13.json
   * — undo_last_modification pruned three <Folder Include> entries (Tables\,
   * Data Entities\, Security Privileges\) that were already in ContosoDemo.rnrproj as
   * orphans before the run, shrinking it 3384 B → 3268 B. The prune test was "no
   * remaining Content of this AOT type", which cannot tell our own entry from a
   * pre-existing one. It now also requires that THIS session added it.
   */
  describe('forward slashes in Include', () => {
    // MSBuild treats `/` like `\`. A hand-edited project with `AxClass/Name` got a
    // second `AxClass\Name` entry on add, and the remover matched nothing.
    const RNRPROJ_FORWARD_SLASHES =
`<?xml version="1.0" encoding="utf-8"?>
<Project ToolsVersion="14.0" DefaultTargets="Build" xmlns="http://schemas.microsoft.com/developer/msbuild/2003">
  <ItemGroup>
    <Folder Include="Classes/" />
  </ItemGroup>
  <ItemGroup>
    <Content Include="AxClass/ContosoSlashClass">
      <SubType>Content</SubType>
      <Name>ContosoSlashClass</Name>
    </Content>
  </ItemGroup>
</Project>`;

    it('sees an entry written with / as already there', async () => {
      const projectPath = 'K:\\Test\\Test.rnrproj';
      fileStore.set(projectPath, RNRPROJ_FORWARD_SLASHES);
      const added = await new ProjectFileManager().addToProject(projectPath, 'class', 'ContosoSlashClass', 'K:\\Pkg\\AxClass\\ContosoSlashClass.xml');
      expect(added).toBe(false);
      expect(fileStore.get(projectPath)).toBe(RNRPROJ_FORWARD_SLASHES);
    });

    it('does not add a second Classes folder next to Classes/', async () => {
      const projectPath = 'K:\\Test\\Test.rnrproj';
      fileStore.set(projectPath, RNRPROJ_FORWARD_SLASHES);
      await new ProjectFileManager().addToProject(projectPath, 'class', 'ContosoOtherClass', 'K:\\Pkg\\AxClass\\ContosoOtherClass.xml');
      const xml = fileStore.get(projectPath)!;
      expect(xml).toContain('AxClass\\ContosoOtherClass');
      expect(xml.match(/<Folder /g)).toHaveLength(1);
    });

    it('removes an entry written with /', async () => {
      const projectPath = 'K:\\Test\\Test.rnrproj';
      fileStore.set(projectPath, RNRPROJ_FORWARD_SLASHES);
      const removed = await new ProjectFileManager().removeFromProject(projectPath, 'class', 'ContosoSlashClass');
      expect(removed).toBe(true);
      expect(fileStore.get(projectPath)).not.toContain('ContosoSlashClass');
    });
  });

  describe('removeFromProject — folder-entry symmetry', () => {
    /** As the eval sandbox project is: a folder entry with no Content of that type. */
    const RNRPROJ_WITH_ORPHAN_FOLDER = '\uFEFF' +
`<?xml version="1.0" encoding="utf-8"?>
<Project ToolsVersion="14.0" DefaultTargets="Build" xmlns="http://schemas.microsoft.com/developer/msbuild/2003">
  <PropertyGroup>
    <Model>TestModel</Model>
  </PropertyGroup>
  <ItemGroup>
    <Folder Include="Classes\\" />
    <Folder Include="Tables\\" />
  </ItemGroup>
  <ItemGroup>
    <Content Include="AxClass\\ExistingClass">
      <SubType>Content</SubType>
      <Name>ExistingClass</Name>
      <Link>Classes\\ExistingClass</Link>
    </Content>
  </ItemGroup>
  <Import Project="$(MSBuildExtensionsPath)\\Dynamics365\\Microsoft.Dynamics.Framework.Tools.BuildTasks.Xpp.targets" />
</Project>`;

    it('leaves a pre-existing orphan folder entry alone', async () => {
      const projectPath = 'K:\\Test\\Test.rnrproj';
      fileStore.set(projectPath, RNRPROJ_WITH_ORPHAN_FOLDER);

      const manager = new ProjectFileManager();
      await manager.addToProject(projectPath, 'table', 'NewTable', 'K:\\Pkg\\AxTable\\NewTable.xml');
      const removed = await manager.removeFromProject(projectPath, 'table', 'NewTable');

      expect(removed).toBe(true);
      const xml = fileStore.get(projectPath)!;
      expect(xml).not.toContain('AxTable\\NewTable');
      expect(xml).toContain('Folder Include="Tables\\"');
    });

    it('add + remove is a byte-identical round trip', async () => {
      const projectPath = 'K:\\Test\\Test.rnrproj';
      fileStore.set(projectPath, RNRPROJ_WITH_ORPHAN_FOLDER);

      const manager = new ProjectFileManager();
      // No normalising pass first: the project is edited as text now, so the
      // round trip returns the very bytes the file started with.
      await manager.addToProject(projectPath, 'class', 'Probe', 'K:\\Pkg\\AxClass\\Probe.xml');
      await manager.removeFromProject(projectPath, 'class', 'Probe');
      expect(fileStore.get(projectPath)).toBe(RNRPROJ_WITH_ORPHAN_FOLDER);

      await manager.addToProject(projectPath, 'data-entity', 'ProbeEntity', 'K:\\Pkg\\AxDataEntityView\\ProbeEntity.xml');
      await manager.removeFromProject(projectPath, 'data-entity', 'ProbeEntity');

      expect(fileStore.get(projectPath)).toBe(RNRPROJ_WITH_ORPHAN_FOLDER);
    });

    it('removes the folder entry it added itself', async () => {
      const projectPath = 'K:\\Test\\Test.rnrproj';
      fileStore.set(projectPath, REALISTIC_RNRPROJ_WITH_BOM);

      const manager = new ProjectFileManager();
      await manager.addToProject(projectPath, 'data-entity', 'ProbeEntity', 'K:\\Pkg\\AxDataEntityView\\ProbeEntity.xml');
      expect(fileStore.get(projectPath)!).toContain('Folder Include="Data Entities\\"');

      await manager.removeFromProject(projectPath, 'data-entity', 'ProbeEntity');
      expect(fileStore.get(projectPath)!).not.toContain('Data Entities\\');
    });

    it('removes the folder entry it added once the last of two new objects is undone', async () => {
      // The record was consumed by the first removal, while a sibling still used the
      // folder, so the second removal left an empty Data Entities\ entry behind.
      const projectPath = 'K:\\Test\\Test.rnrproj';
      fileStore.set(projectPath, REALISTIC_RNRPROJ_WITH_BOM);

      const manager = new ProjectFileManager();
      await manager.addToProject(projectPath, 'data-entity', 'ContosoFirstEntity', 'K:\\Pkg\\AxDataEntityView\\ContosoFirstEntity.xml');
      await manager.addToProject(projectPath, 'data-entity', 'ContosoSecondEntity', 'K:\\Pkg\\AxDataEntityView\\ContosoSecondEntity.xml');

      await manager.removeFromProject(projectPath, 'data-entity', 'ContosoSecondEntity');
      expect(fileStore.get(projectPath)!).toContain('Folder Include="Data Entities\\"');

      await manager.removeFromProject(projectPath, 'data-entity', 'ContosoFirstEntity');
      expect(fileStore.get(projectPath)).toBe(REALISTIC_RNRPROJ_WITH_BOM);
    });

    it('keeps a folder entry that still hosts a sibling object', async () => {
      const projectPath = 'K:\\Test\\Test.rnrproj';
      fileStore.set(projectPath, REALISTIC_RNRPROJ_WITH_BOM);

      const manager = new ProjectFileManager();
      await manager.addToProject(projectPath, 'table', 'TableOne', 'K:\\Pkg\\AxTable\\TableOne.xml');
      await manager.addToProject(projectPath, 'table', 'TableTwo', 'K:\\Pkg\\AxTable\\TableTwo.xml');
      await manager.removeFromProject(projectPath, 'table', 'TableOne');

      const xml = fileStore.get(projectPath)!;
      expect(xml).not.toContain('AxTable\\TableOne');
      expect(xml).toContain('AxTable\\TableTwo');
      expect(xml).toContain('Folder Include="Tables\\"');
    });

    it('returns false and rewrites nothing when the Content entry is absent', async () => {
      const projectPath = 'K:\\Test\\Test.rnrproj';
      fileStore.set(projectPath, REALISTIC_RNRPROJ_WITH_BOM);

      const manager = new ProjectFileManager();
      const removed = await manager.removeFromProject(projectPath, 'table', 'NeverExisted');

      expect(removed).toBe(false);
      expect(fileStore.get(projectPath)).toBe(REALISTIC_RNRPROJ_WITH_BOM);
    });
  });

  /**
   * The remover has to answer the same question resolveMembership answers, or
   * `delete` unlinks a file whose include it then fails to find — and reports
   * "no project referenced it", which is the dangling include the step exists to
   * prevent, dressed as success.
   *
   * Case really does drift between disk and project XML (see the comment on
   * AX_FOLDER_BY_OBJECT_TYPE), and a hand-edited project may carry `.xml`.
   * readProjectIncludes tolerates both; this must too.
   */
  describe('removeFromProject — include matching agrees with resolveMembership', () => {
    const projectWithInclude = (include: string) => '\uFEFF' +
`<?xml version="1.0" encoding="utf-8"?>
<Project ToolsVersion="14.0" DefaultTargets="Build" xmlns="http://schemas.microsoft.com/developer/msbuild/2003">
  <ItemGroup>
    <Content Include="${include}">
      <SubType>Content</SubType>
      <Name>ConDemoTicketTable</Name>
    </Content>
  </ItemGroup>
</Project>`;

    it.each([
      ['exact spelling', 'AxForm\\ConDemoTicketTable'],
      ['different case', 'AxForm\\condemoticketTABLE'],
      ['lowercased folder', 'axform\\ConDemoTicketTable'],
      ['a hand-added .xml extension', 'AxForm\\ConDemoTicketTable.xml'],
    ])('removes an include written with %s', async (_label, include) => {
      const projectPath = 'K:\\Test\\Test.rnrproj';
      fileStore.set(projectPath, projectWithInclude(include));

      const removed = await new ProjectFileManager()
        .removeFromProject(projectPath, 'form', 'ConDemoTicketTable');

      expect(removed).toBe(true);
      expect(fileStore.get(projectPath)!).not.toContain('Content Include');
    });

    it('still leaves a DIFFERENT object of the same type alone', async () => {
      const projectPath = 'K:\\Test\\Test.rnrproj';
      fileStore.set(projectPath, projectWithInclude('AxForm\\ConDemoTicketTableListPage'));

      const removed = await new ProjectFileManager()
        .removeFromProject(projectPath, 'form', 'ConDemoTicketTable');

      expect(removed).toBe(false);
      expect(fileStore.get(projectPath)!).toContain('AxForm\\ConDemoTicketTableListPage');
    });

    it('does not add a SECOND item for an object already listed in another case', async () => {
      // The other half of the same rule. VS resolves both spellings to one item;
      // a duplicate <Content Include> is what MSBuild fails the build over, and
      // it is written by the tool that was asked to register the object once.
      const projectPath = 'K:\\Test\\Test.rnrproj';
      fileStore.set(projectPath, projectWithInclude('axform\\condemoticketTABLE'));

      const added = await new ProjectFileManager()
        .addToProject(projectPath, 'form', 'ConDemoTicketTable', 'K:\\Pkg\\AxForm\\ConDemoTicketTable.xml');

      expect(added).toBe(false);
      const xml = fileStore.get(projectPath)!;
      expect(xml.match(/<Content Include=/g) ?? []).toHaveLength(1);
      // The spelling that was already there is left alone, not rewritten.
      expect(xml).toContain('axform\\condemoticketTABLE');
    });

    it('does not add a second item for an include carrying .xml', async () => {
      const projectPath = 'K:\\Test\\Test.rnrproj';
      fileStore.set(projectPath, projectWithInclude('AxForm\\ConDemoTicketTable.xml'));

      const added = await new ProjectFileManager()
        .addToProject(projectPath, 'form', 'ConDemoTicketTable', 'K:\\Pkg\\AxForm\\ConDemoTicketTable.xml');

      expect(added).toBe(false);
      expect((fileStore.get(projectPath)!.match(/<Content Include=/g) ?? [])).toHaveLength(1);
    });

    it('does not add a second Folder entry for a differently-cased one', async () => {
      const projectPath = 'K:\\Test\\Test.rnrproj';
      fileStore.set(projectPath, '\uFEFF' +
`<?xml version="1.0" encoding="utf-8"?>
<Project ToolsVersion="14.0" DefaultTargets="Build" xmlns="http://schemas.microsoft.com/developer/msbuild/2003">
  <ItemGroup>
    <Folder Include="tables\\" />
  </ItemGroup>
  <ItemGroup />
</Project>`);

      await new ProjectFileManager()
        .addToProject(projectPath, 'table', 'NewTable', 'K:\\Pkg\\AxTable\\NewTable.xml');

      const xml = fileStore.get(projectPath)!;
      expect(xml.match(/<Folder Include=/g) ?? []).toHaveLength(1);
      expect(xml).toContain('tables\\');
    });

    it('keeps a folder entry whose remaining sibling is spelled in another case', async () => {
      const projectPath = 'K:\\Test\\Test.rnrproj';
      fileStore.set(projectPath, REALISTIC_RNRPROJ_WITH_BOM);

      const manager = new ProjectFileManager();
      await manager.addToProject(projectPath, 'table', 'TableOne', 'K:\\Pkg\\AxTable\\TableOne.xml');
      await manager.addToProject(projectPath, 'table', 'TableTwo', 'K:\\Pkg\\AxTable\\TableTwo.xml');
      // As a hand-edit or another generator would leave it.
      fileStore.set(projectPath, fileStore.get(projectPath)!.replace('AxTable\\TableTwo', 'axtable\\TableTwo'));

      await manager.removeFromProject(projectPath, 'table', 'TableOne');

      const xml = fileStore.get(projectPath)!;
      expect(xml).toContain('axtable\\TableTwo');
      expect(xml).toContain('Folder Include="Tables\\"');
    });
  });

  describe('addLabelToProject', () => {
    it('adds both descriptor and resource entries per language', async () => {
      const projectPath = 'K:\\Test\\Test.rnrproj';
      fileStore.set(projectPath, REALISTIC_RNRPROJ_WITH_BOM);

      const manager = new ProjectFileManager();
      const added = await manager.addLabelToProject(projectPath, 'TestLabels', ['en-US', 'de']);

      expect(added).toEqual(['TestLabels_en-US', 'TestLabels_de']);
      const xml = fileStore.get(projectPath)!;

      // Descriptor entries
      expect(xml).toContain('AxLabelFile\\TestLabels_en-US');
      expect(xml).toContain('Label Files\\TestLabels_en-US');
      expect(xml).toContain('AxLabelFile\\TestLabels_de');
      expect(xml).toContain('Label Files\\TestLabels_de');

      // Resource entries with DependentUpon
      expect(xml).toContain('TestLabels.en-US.label.txt');
      expect(xml).toContain('<DependentUpon>AxLabelFile\\TestLabels_en-US</DependentUpon>');
      expect(xml).toContain('TestLabels.de.label.txt');
      expect(xml).toContain('<DependentUpon>AxLabelFile\\TestLabels_de</DependentUpon>');

      // Folder entry
      expect(xml).toContain('Label Files\\');
    });

    it('keeps the CRLF line endings Visual Studio writes the project with', async () => {
      const projectPath = 'K:\\Test\\Test.rnrproj';
      fileStore.set(projectPath, REALISTIC_RNRPROJ_WITH_BOM.replace(/\n/g, '\r\n'));

      await new ProjectFileManager().addLabelToProject(projectPath, 'TestLabels', ['en-US']);

      const xml = fileStore.get(projectPath)!;
      expect(xml.startsWith('\uFEFF')).toBe(true);
      expect(xml).toContain('\r\n');
      expect(xml.replace(/\r\n/g, '')).not.toContain('\n');
    });

    it('keeps LF line endings when the project already uses them', async () => {
      const projectPath = 'K:\\Test\\Test.rnrproj';
      fileStore.set(projectPath, REALISTIC_RNRPROJ_WITH_BOM);

      await new ProjectFileManager().addLabelToProject(projectPath, 'TestLabels', ['en-US']);

      expect(fileStore.get(projectPath)!).not.toContain('\r\n');
    });

    it('returns empty array when all entries already exist', async () => {
      const projectPath = 'K:\\Test\\Test.rnrproj';
      fileStore.set(projectPath, REALISTIC_RNRPROJ_WITH_BOM);

      const manager = new ProjectFileManager();
      // First call adds
      await manager.addLabelToProject(projectPath, 'TestLabels', ['en-US']);
      // Second call should detect duplicates
      const added2 = await manager.addLabelToProject(projectPath, 'TestLabels', ['en-US']);
      expect(added2).toEqual([]);
    });

    it('does not duplicate entries whose language tag is cased differently', async () => {
      // "en-US" against "en-us" is the same label file to VS and to the label
      // compiler, and a language tag is exactly where the casing drifts between a
      // hand-edit, another generator and this one.
      const projectPath = 'K:\\Test\\Test.rnrproj';
      fileStore.set(projectPath, REALISTIC_RNRPROJ_WITH_BOM);

      const manager = new ProjectFileManager();
      await manager.addLabelToProject(projectPath, 'TestLabels', ['en-US']);
      fileStore.set(projectPath, fileStore.get(projectPath)!.replace(/en-US/g, 'en-us'));

      const added2 = await manager.addLabelToProject(projectPath, 'TestLabels', ['en-US']);

      expect(added2).toEqual([]);
      const xml = fileStore.get(projectPath)!;
      expect(xml.match(/AxLabelFile\\TestLabels_en-us/gi) ?? []).toHaveLength(2); // Include + DependentUpon
      expect(xml).not.toContain('TestLabels_en-US');
    });

    it('writes resource entry even when descriptor already exists', async () => {
      const projectPath = 'K:\\Test\\Test.rnrproj';
      fileStore.set(projectPath, REALISTIC_RNRPROJ_WITH_BOM);

      const manager = new ProjectFileManager();
      // First call adds both descriptor + resource
      await manager.addLabelToProject(projectPath, 'TestLabels', ['en-US']);
      let xml = fileStore.get(projectPath)!;
      expect(xml).toContain('TestLabels.en-US.label.txt');

      // Simulate resource entry being manually removed (descriptor remains)
      xml = xml.replace(/<Content Include="TestLabels\.en-US\.label\.txt">[\s\S]*?<\/Content>/, '');
      fileStore.set(projectPath, xml);
      expect(fileStore.get(projectPath)).not.toContain('TestLabels.en-US.label.txt');

      // Second call: descriptor exists → added=[], but resource must still be written
      const added2 = await manager.addLabelToProject(projectPath, 'TestLabels', ['en-US']);
      expect(added2).toEqual([]); // no NEW descriptors
      const xml2 = fileStore.get(projectPath)!;
      // But resource entry must be restored
      expect(xml2).toContain('TestLabels.en-US.label.txt');
      expect(xml2).toContain('<DependentUpon>AxLabelFile\\TestLabels_en-US</DependentUpon>');
    });
  });
});
