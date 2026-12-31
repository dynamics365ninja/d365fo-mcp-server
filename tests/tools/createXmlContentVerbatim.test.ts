/**
 * create with xmlContent: an existing object is written as sent, a new one gets the defaults.
 *
 * Overwriting a staging table with its own XML used to add OperationalDomain, a
 * SubscriberAccessLevel that denies all six rights, key field and relation properties. Only new
 * relations and new fields of an existing table are completed now.
 */
import * as path from 'path';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { handleCreateD365File } from '../../src/tools/write/createD365File';
import { resolveOrCreateLabelRef } from '../../src/tools/write/createLabel';

// ─── In-memory filesystem ────────────────────────────────────────────────────
// The reconcile step re-reads what the writer actually produced, so the mock has
// to behave like a disk, not like a stub that always answers the same string.

const { files } = vi.hoisted(() => ({ files: new Map<string, string>() }));

vi.mock('fs/promises', () => ({
  readFile: vi.fn(async (p: string) => {
    if (files.has(p)) return files.get(p)!;
    if (p.endsWith('.rnrproj')) return `<Project><ItemGroup /></Project>`;
    throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
  }),
  writeFile: vi.fn(async (p: string, content: string) => {
    files.set(p, content);
  }),
  copyFile: vi.fn(async () => {}),
  mkdir: vi.fn(async () => {}),
  access: vi.fn(async (p: string) => {
    if (/^[A-Za-z]:[\\/]?$/.test(p) || p === '/' || files.has(p)) return;
    throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
  }),
  stat: vi.fn(async () => ({ isFile: () => true, isDirectory: () => false, size: 1024 })),
  readdir: vi.fn(async () => []),
  // The direct-XML writes go through writeFileAtomic: a temp sibling written with
  // writeFile, then renamed over the target (rm cleans the temp up on failure).
  // The rename has to MOVE the entry, not merely succeed: a no-op leaves the
  // content parked under the temp path, so the target reads back as whatever it
  // held before the write and the assertions below silently test nothing.
  rename: vi.fn(async (from: string, to: string) => {
    const content = files.get(from);
    if (content === undefined) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    files.set(to, content);
    files.delete(from);
  }),
  rm: vi.fn(async (p: string) => {
    files.delete(p);
  }),
}));

vi.mock('../../src/bridge/bridgeAdapter', async orig => {
  const actual = await orig<typeof import('../../src/bridge/bridgeAdapter')>();
  return { ...actual, bridgeValidateAfterWrite: vi.fn(async () => null) };
});

vi.mock('../../src/utils/configManager', () => ({
  getConfigManager: vi.fn(() => ({
    ensureLoaded: vi.fn(async () => {}),
    getPackagePath: vi.fn(() => 'K:\\PackagesLocalDirectory'),
    getModelName: vi.fn(() => 'ContosoExt'),
    // Writes are measured against the anchor, not the active model (see getWriteAnchorModel).
    getWriteAnchorModel: vi.fn(() => 'ContosoExt'),
    getToolProjectSwitch: vi.fn(() => null),
    getPackageNameFromWorkspacePath: vi.fn(() => 'ContosoExt'),
    getProjectPath: vi.fn(async () => null),
    getSolutionPath: vi.fn(async () => null),
    getDevEnvironmentType: vi.fn(async () => 'traditional'),
    getCustomPackagesPath: vi.fn(async () => null),
    getMicrosoftPackagesPath: vi.fn(async () => null),
  })),
  fallbackPackagePath: vi.fn(() => 'C:\\AosService\\PackagesLocalDirectory'),
  extractModelFromFilePath: vi.fn(() => null),
}));

vi.mock('../../src/utils/packageResolver', () => ({
  PackageResolver: vi.fn(function () {
    return {
      resolve: vi.fn(async (modelName: string) => ({
        packageName: modelName,
        modelName,
        rootPath: 'K:\\PackagesLocalDirectory',
      })),
      resolveWithPackage: vi.fn((m: string, p: string) => ({
        packageName: p,
        modelName: m,
        rootPath: 'K:\\PackagesLocalDirectory',
      })),
    };
  }),
}));

vi.mock('../../src/utils/modelClassifier', () => ({
  registerCustomModel: vi.fn(),
  isAsGivenNamingMode: vi.fn(() => false),
  resolveObjectPrefix: vi.fn(() => ''),
  applyObjectPrefix: vi.fn((name: string) => name),
  getObjectSuffix: vi.fn(() => ''),
  applyObjectSuffix: vi.fn((name: string) => name),
  getExtensionNamingStyle: vi.fn(() => 'prefix'),
  // Unset EXTENSION_CLASS_NAMING_STYLE inherits the style above; these tests never switch it.
  getExtensionClassNamingStyle: vi.fn(() => 'prefix'),
  isCustomModel: vi.fn(() => true),
  isStandardModel: vi.fn(() => false),
}));

vi.mock('../../src/tools/write/createLabel', async orig => ({
  ...(await orig<typeof import('../../src/tools/write/createLabel')>()),
  resolveOrCreateLabelRef: vi.fn(async () => ({ ref: '@ContosoExt:Derived', note: 'label created' })),
}));

const TABLE = `<?xml version="1.0" encoding="utf-8"?>
<AxTable xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
	<Name>ContosoRentStaging</Name>
	<SourceCode>
		<Declaration><![CDATA[
public class ContosoRentStaging extends common
{
}
]]></Declaration>
		<Methods />
	</SourceCode>
	<Label>@ContosoExt:RentStaging</Label>
	<PrimaryIndex>StagingIdx</PrimaryIndex>
	<TableGroup>Staging</TableGroup>
	<DeleteActions />
	<FieldGroups>
		<AxTableFieldGroup>
			<Name>AutoReport</Name>
			<Fields />
		</AxTableFieldGroup>
	</FieldGroups>
	<Fields>
		<AxTableField xmlns=""
			i:type="AxTableFieldString">
			<Name>RentId</Name>
		</AxTableField>
	</Fields>
	<FullTextIndexes />
	<Indexes>
		<AxTableIndex>
			<Name>StagingIdx</Name>
			<AlternateKey>Yes</AlternateKey>
			<Fields>
				<AxTableIndexField>
					<DataField>RentId</DataField>
				</AxTableIndexField>
			</Fields>
		</AxTableIndex>
	</Indexes>
	<Mappings />
	<Relations>
		<AxTableRelation>
			<Name>CustTable</Name>
			<RelatedTable>CustTable</RelatedTable>
			<Constraints />
		</AxTableRelation>
	</Relations>
	<StateMachines />
</AxTable>
`;

const MENU_ITEM = `<?xml version="1.0" encoding="utf-8"?>
<AxMenuItemAction xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V1">
	<Name>ContosoRentPost</Name>
	<Label>@ContosoExt:RentPost</Label>
	<Object>ContosoRentPost</Object>
	<ObjectType>Class</ObjectType>
</AxMenuItemAction>
`;

const lf = (s: string) =>
  s
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .trimEnd();
const FOLDER = { table: 'AxTable', enum: 'AxEnum', 'menu-item-action': 'AxMenuItemAction' } as const;

async function write(
  objectType: keyof typeof FOLDER,
  objectName: string,
  extra: Record<string, unknown>,
  onDisk?: string,
) {
  // The path the tool reads and writes: joined natively, so the file is found on Linux too.
  const target = path.join('K:\\PackagesLocalDirectory', 'ContosoExt', 'ContosoExt', FOLDER[objectType], `${objectName}.xml`);
  if (onDisk) files.set(target, onDisk);
  const r: any = await handleCreateD365File({
    method: 'tools/call',
    params: {
      name: 'd365fo_file',
      arguments: {
        objectType,
        objectName,
        modelName: 'ContosoExt',
        packageName: 'ContosoExt',
        packagePath: 'K:\\PackagesLocalDirectory',
        addToProject: false,
        ...extra,
      },
    },
  } as any);
  const xml = [...files].find(([p]) => p.endsWith(`${objectName}.xml`))?.[1] ?? '';
  return { text: r.content[0].text as string, isError: r.isError, xml: lf(xml) };
}

beforeEach(() => {
  files.clear();
  vi.mocked(resolveOrCreateLabelRef).mockClear();
});

const NEW_FIELD = `		<AxTableField xmlns=""
			i:type="AxTableFieldString">
			<Name>Note</Name>
		</AxTableField>
	</Fields>
	<FullTextIndexes />`;
const NEW_RELATION = `		<AxTableRelation>
			<Name>VendTable</Name>
			<RelatedTable>VendTable</RelatedTable>
			<Constraints />
		</AxTableRelation>
	</Relations>`;
const relation = (xml: string, name: string) =>
  xml.split('<AxTableRelation>').find(r => r.includes(`<Name>${name}</Name>`)) ?? '';

describe('xmlContent over an existing object', () => {
  it('writes a table as sent', async () => {
    const old = TABLE.replace('RentStaging</Label>', 'OldLabel</Label>');
    const r = await write('table', 'ContosoRentStaging', { xmlContent: TABLE, overwrite: true }, old);
    expect(r.isError, r.text).toBeFalsy();
    expect(r.xml).toBe(lf(TABLE));
    expect(r.text).not.toContain('BP defaults');
  });

  it('adds no blank line between the methods', async () => {
    const method = (name: string) =>
      `\t\t\t<Method>\n\t\t\t\t<Name>${name}</Name>\n\t\t\t\t<Source><![CDATA[\n    public void ${name}()\n    {\n    }\n\n]]></Source>\n\t\t\t</Method>`;
    const table = lf(TABLE).replace(/\t\t<Methods \/>|\t\t<Methods>[\s\S]*?<\/Methods>/,
      `\t\t<Methods>\n${method('insert')}\n${method('update')}\n\t\t</Methods>`);
    expect(table).toContain('update');
    const r = await write('table', 'ContosoRentStaging', { xmlContent: table, overwrite: true }, TABLE);
    expect(r.xml).toBe(table);
  });

  it('ends each method with the blank line the editor shows between methods', async () => {
    const table = (gap: string) => lf(TABLE).replace(/\t\t<Methods \/>|\t\t<Methods>[\s\S]*?<\/Methods>/,
      `\t\t<Methods>\n\t\t\t<Method>\n\t\t\t\t<Name>insert</Name>\n\t\t\t\t<Source><![CDATA[\n    void insert()\n    {\n    }${gap}]]></Source>\n\t\t\t</Method>\n\t\t</Methods>`);
    for (const gap of ['', '\n', '\n\n']) {
      files.clear();
      const r = await write('table', 'ContosoRentStaging', { xmlContent: table(gap), overwrite: true }, TABLE);
      expect(r.xml).toBe(table('\n\n'));
    }
  });

  it('writes a menu item as sent', async () => {
    const r = await write('menu-item-action', 'ContosoRentPost', { xmlContent: MENU_ITEM, overwrite: true }, MENU_ITEM);
    expect(r.isError, r.text).toBeFalsy();
    expect(r.xml).toBe(lf(MENU_ITEM));
  });

  it('completes only the new relation and puts only the new field in AutoReport', async () => {
    const sent = TABLE.replace('	</Fields>\n	<FullTextIndexes />', NEW_FIELD).replace('	</Relations>', NEW_RELATION);
    const r = await write('table', 'ContosoRentStaging', { xmlContent: sent, overwrite: true }, TABLE);
    expect(r.isError, r.text).toBeFalsy();
    expect(relation(r.xml, 'VendTable')).toContain('<OnDelete>Restricted</OnDelete>');
    expect(relation(r.xml, 'VendTable')).toContain('<Cardinality>ZeroMore</Cardinality>');
    expect(relation(r.xml, 'CustTable')).not.toContain('OnDelete');
    const autoReport = /<Name>AutoReport<[\s\S]*?<\/AxTableFieldGroup>/.exec(r.xml)![0];
    expect([...autoReport.matchAll(/<DataField>(\w+)</g)].map(m => m[1])).toEqual(['Note']);
    expect(r.xml).not.toMatch(/OperationalDomain|SubscriberAccessLevel|AllowEdit|Mandatory/);
    expect(r.text).toContain('new fields added to field group AutoReport: Note');
  });

  it('still sets a property that was asked for, and nothing beside it', async () => {
    const r = await write(
      'table',
      'ContosoRentStaging',
      { xmlContent: TABLE, overwrite: true, properties: { operationalDomain: 'Shared' } },
      TABLE,
    );
    expect(r.xml).toContain('<OperationalDomain>Shared</OperationalDomain>');
    expect(r.xml).not.toContain('SubscriberAccessLevel');
  });
});

describe('xmlContent over an existing object, less usual files', () => {
  it('makes AutoReport when the table has no field groups section', async () => {
    const bare = (xml: string) => xml.replace(/\t<FieldGroups>[\s\S]*<\/FieldGroups>\n/, '');
    const sent = bare(TABLE).replace('	</Fields>\n	<FullTextIndexes />', NEW_FIELD);
    const r = await write('table', 'ContosoRentStaging', { xmlContent: sent, overwrite: true }, bare(TABLE));
    expect(r.xml).toMatch(
      /<FieldGroups>\s*<AxTableFieldGroup>\s*<Name>AutoReport<[\s\S]*<DataField>Note<[\s\S]*<\/FieldGroups>\n\t<Fields>/,
    );
    expect(r.text).toContain('AutoReport: Note');
  });

  it('completes nothing when the old file cannot be read', async () => {
    const sent = TABLE.replace('	</Relations>', NEW_RELATION);
    const r = await write('table', 'ContosoRentStaging', { xmlContent: sent, overwrite: true }, ' ');
    expect(r.xml).toBe(lf(sent));
  });

  it('sets a menu item property that was asked for, and nothing beside it', async () => {
    const r = await write(
      'menu-item-action',
      'ContosoRentPost',
      { xmlContent: MENU_ITEM, overwrite: true, properties: { operationalDomain: 'Shared' } },
      MENU_ITEM,
    );
    expect(r.xml).toContain('<OperationalDomain>Shared</OperationalDomain>');
    expect(r.xml).not.toContain('SubscriberAccessLevel');
  });

  it('says that an invalid menu item property was not written', async () => {
    const r = await write(
      'menu-item-action',
      'ContosoRentPost',
      { xmlContent: MENU_ITEM, overwrite: true, properties: { operationalDomain: 'Global' } },
      MENU_ITEM,
    );
    expect(r.xml).toBe(lf(MENU_ITEM));
    expect(r.text).toContain('It was NOT written.');
    expect(r.text).not.toContain('was written instead');
  });
});

describe('xmlContent for a new object', () => {
  it('keeps the defaults of a new table and menu item', async () => {
    const t = await write('table', 'ContosoRentStaging', { xmlContent: TABLE });
    expect(t.xml).toContain('<OperationalDomain>Local</OperationalDomain>');
    expect(t.xml).toContain('<OnDelete>Restricted</OnDelete>');
    const m = await write('menu-item-action', 'ContosoRentPost', { xmlContent: MENU_ITEM });
    expect(m.xml).toContain('<OperationalDomain>Local</OperationalDomain>');
  });
});
