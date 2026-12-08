/**
 * Modify on a data-entity through the real dispatcher, with the bridge mocked to refuse as the
 * real one does: modify-property for ConfigurationKey / PrimaryCompanyContext, add-data-source
 * and add-field with a dataField + dataSource binding.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { modifyD365FileTool } from '../../src/tools/write/modifyD365File';
import { buildAxDataEntityXml } from '../../src/tools/xml/dataEntityXml';
import type { XppServerContext } from '../../src/types/context';
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';

const { mockSetProperty, mockAddDataSource, mockAddField, mockRefresh, mockAddIndex } = vi.hoisted(() => ({
  mockAddIndex: vi.fn(),
  mockSetProperty: vi.fn(),
  mockAddDataSource: vi.fn(),
  mockAddField: vi.fn(),
  mockRefresh: vi.fn(async () => ({ success: true, elapsedMs: 1 })),
}));

vi.mock('../../src/bridge/bridgeAdapter', async (orig) => {
  const actual = await orig<typeof import('../../src/bridge/bridgeAdapter')>();
  return {
    ...actual,
    bridgeSetProperty: mockSetProperty,
    bridgeAddDataSource: mockAddDataSource,
    bridgeAddField: mockAddField,
    bridgeAddIndex: mockAddIndex,
    bridgeRefreshProvider: mockRefresh,
    bridgeValidateAfterWrite: vi.fn(async () => null),
  };
});

const { fixture, mockWriteFile } = vi.hoisted(() => ({
  fixture: { xml: '' },
  mockWriteFile: vi.fn(async () => {}),
}));

vi.mock('fs/promises', () => {
  const api = {
  readFile: vi.fn(async (p: string) => {
    if (typeof p === 'string' && p.endsWith('.xml')) return fixture.xml;
    if (typeof p === 'string' && p.endsWith('.rnrproj')) return '<Project><ItemGroup></ItemGroup></Project>';
    throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
  }),
  writeFile: mockWriteFile,
  mkdir: vi.fn(async () => {}),
  access: vi.fn(async () => {}),
  stat: vi.fn(async () => ({ isFile: () => true, isDirectory: () => false })),
  readdir: vi.fn(async () => []),
  copyFile: vi.fn(async () => {}),
  rename: vi.fn(async () => {}),
  rm: vi.fn(async () => {}),
  };
  return { ...api, default: api };
});

vi.mock('../../src/utils/configManager', () => ({
  getConfigManager: vi.fn(() => ({
    ensureLoaded: vi.fn(async () => {}),
    getPackagePath: vi.fn(() => 'K:\\PackagesLocalDirectory'),
    getModelName: vi.fn(() => 'MyModel'),
    getWriteAnchorModel: vi.fn(() => 'MyModel'),
    getToolProjectSwitch: vi.fn(() => null),
    getPackageNameFromWorkspacePath: vi.fn(() => 'MyPackage'),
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
  PackageResolver: vi.fn().mockImplementation(() => ({
    resolve: vi.fn(async (m: string) => ({ packageName: m, modelName: m, rootPath: 'K:\\PackagesLocalDirectory' })),
    resolveWithPackage: vi.fn((m: string, p: string) => ({ packageName: p, modelName: m, rootPath: 'K:\\PackagesLocalDirectory' })),
  })),
}));

vi.mock('../../src/utils/modelClassifier', () => ({
  registerCustomModel: vi.fn(),
  resolveObjectPrefix: vi.fn(() => ''),
  applyObjectPrefix: vi.fn((name: string) => name),
  resolveRegularObjectPrefixToken: vi.fn(() => ''),
  getObjectSuffix: vi.fn(() => ''),
  applyObjectSuffix: vi.fn((name: string) => name),
  isCustomModel: vi.fn(() => true),
  isStandardModel: vi.fn(() => false),
}));

const FILE_PATH = 'K:\\PackagesLocalDirectory\\MyPackage\\MyModel\\AxDataEntityView\\MyEntity.xml';

const req = (args: Record<string, unknown>): CallToolRequest => ({
  method: 'tools/call',
  params: { name: 'modify_d365fo_file', arguments: args },
});
const base = { objectType: 'data-entity', objectName: 'MyEntity', filePath: FILE_PATH };

const buildContext = (): XppServerContext => {
  const stmt = { all: vi.fn(() => []), get: vi.fn(() => undefined), run: vi.fn() };
  return {
    symbolIndex: {
      searchSymbols: vi.fn(() => []),
      getSymbolByName: vi.fn(() => undefined),
      getCustomModels: vi.fn(() => ['MyModel']),
      db: { prepare: vi.fn(() => stmt) },
      getReadDb: vi.fn(function (this: any) { return this.db; }),
    } as any,
    parser: {} as any,
    cache: { get: vi.fn(async () => null), set: vi.fn(async () => {}), generateSearchKey: vi.fn(() => 'k') } as any,
    workspaceScanner: {} as any,
    hybridSearch: {} as any,
    bridge: { isReady: true, metadataAvailable: true } as any,
  };
};

const text = (r: any) => r.content.map((c: any) => c.text).join('\n');
/** The XML of the last writeFile that carried an entity. */
const written = (): string => {
  const calls = mockWriteFile.mock.calls.filter((c: any[]) => typeof c[1] === 'string' && c[1].includes('AxDataEntityView'));
  return (calls.at(-1)?.[1] as string | undefined) ?? '';
};

beforeEach(() => {
  vi.clearAllMocks();
  fixture.xml = buildAxDataEntityXml('MyEntity', {
    primaryTable: 'AssetTrans', dynamicFields: true, fields: [{ name: 'AssetId' }, { name: 'DefaultDimension' }],
  });
  // What the real bridge does for these three: refuse.
  mockSetProperty.mockResolvedValue({
    success: false,
    message: "Unknown AxDataEntityView property 'ConfigurationKey' — nothing was written.",
  });
  mockAddDataSource.mockResolvedValue({
    success: false,
    message: "add-data-source not supported for objectType 'data-entity' via bridge",
  });
  mockAddField.mockResolvedValue({ success: false, message: 'bridge cannot add a mapped field to an entity' });
});

describe('modify-property on a data-entity', () => {
  it('writes ConfigurationKey in canonical position', async () => {
    const r: any = await modifyD365FileTool(
      req({ ...base, operation: 'modify-property', propertyPath: 'ConfigurationKey', propertyValue: 'Asset' }),
      buildContext(),
    );
    expect(r.isError).not.toBe(true);
    const xml = written();
    expect(xml).toContain('<ConfigurationKey>Asset</ConfigurationKey>');
    expect(xml.indexOf('<ConfigurationKey>')).toBeLessThan(xml.indexOf('<Label>'));
  });
  it('writes PrimaryCompanyContext before PrimaryKey', async () => {
    const r: any = await modifyD365FileTool(
      req({ ...base, operation: 'modify-property', propertyPath: 'PrimaryCompanyContext', propertyValue: 'DataAreaId' }),
      buildContext(),
    );
    expect(r.isError).not.toBe(true);
    const xml = written();
    expect(xml.indexOf('<PrimaryCompanyContext>')).toBeGreaterThan(-1);
    expect(xml.indexOf('<PrimaryCompanyContext>')).toBeLessThan(xml.indexOf('<PrimaryKey>'));
  });
});

describe('add-data-source + add-field on a data-entity', () => {
  it('add-data-source writes the outer-joined datasource', async () => {
    const r: any = await modifyD365FileTool(
      req({
        ...base, operation: 'add-data-source', dataSourceName: 'DefaultDimensionDAVS',
        dataSourceTable: 'DimensionSetEntity', linkType: 'OuterJoin',
        joinField: 'DefaultDimension', relatedField: 'RecId', dataSourceReadOnly: true,
      }),
      buildContext(),
    );
    expect(r.isError, text(r)).not.toBe(true);
    const xml = written();
    expect(xml).toContain('<Name>DefaultDimensionDAVS</Name>');
    expect(xml).toContain('<JoinMode>OuterJoin</JoinMode>');
    expect(xml).toContain('<IsReadOnly>Yes</IsReadOnly>');
  });
  it('add-data-source without its relation is refused, nothing written', async () => {
    const r: any = await modifyD365FileTool(
      req({ ...base, operation: 'add-data-source', dataSourceName: 'X', dataSourceTable: 'T' }),
      buildContext(),
    );
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/joinField/);
    expect(written()).toBe('');
  });
  it('add-field with dataField+dataSource maps a field onto an entity datasource', async () => {
    const r: any = await modifyD365FileTool(
      req({ ...base, operation: 'add-field', fieldName: 'AssetIdCopy', dataField: 'AssetId', dataSource: 'AssetTrans' }),
      buildContext(),
    );
    expect(r.isError, text(r)).not.toBe(true);
    expect(written()).toMatch(/<Name>AssetIdCopy<\/Name>\s*<DataField>AssetId<\/DataField>\s*<DataSource>AssetTrans<\/DataSource>/);
  });
  it('add-field on an entity without the binding says so instead of writing an AxTableField', async () => {
    const r: any = await modifyD365FileTool(
      req({ ...base, operation: 'add-field', fieldName: 'Foo', dataField: 'Foo' }),
      buildContext(),
    );
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/BOTH dataField and dataSource/);
  });
});

describe('add-relation / remove-relation on a data-entity', () => {
  const rel = {
    operation: 'add-relation', relationName: 'ContosoParent', relatedTable: 'ContosoParentEntity',
    relationshipType: 'Composition', role: 'ContosoLines',
    relationConstraints: [{ fieldName: 'AssetId', relatedFieldName: 'AssetId' }],
  };

  it('writes the relation without touching the bridge, and removes it again', async () => {
    const add: any = await modifyD365FileTool(req({ ...base, ...rel }), buildContext());
    expect(add.isError, text(add)).toBeFalsy();
    const xml = written();
    expect(xml).toContain('<Role>ContosoLines</Role>');
    expect(xml).toContain('<RelationshipType>Composition</RelationshipType>');
    expect(xml).toContain('<Field>AssetId</Field>');
    expect(xml).not.toContain('<Relations />');

    fixture.xml = xml;
    const rm: any = await modifyD365FileTool(req({ ...base, operation: 'remove-relation', relationName: 'ContosoParent' }), buildContext());
    expect(rm.isError, text(rm)).toBeFalsy();
    expect(written()).toContain('<Relations />');
  });

  it('retags an existing relation of the same definition, and writes nothing without tags', async () => {
    const add: any = await modifyD365FileTool(req({ ...base, ...rel, tags: 'C-1' }), buildContext());
    expect(add.isError, text(add)).toBeFalsy();
    fixture.xml = written();
    mockWriteFile.mockClear();

    const same: any = await modifyD365FileTool(req({ ...base, ...rel }), buildContext());
    expect(text(same)).toContain('SKIPPED');
    expect(written()).toBe('');

    const retag: any = await modifyD365FileTool(req({ ...base, ...rel, tags: 'C-9' }), buildContext());
    expect(retag.isError, text(retag)).toBeFalsy();
    expect(text(retag)).not.toContain('SKIPPED');
    const xml = written();
    expect(xml).toContain('<Tags>C-9</Tags>');
    expect(xml).not.toContain('C-1<');
    expect(xml).toContain('<Role>ContosoLines</Role>');
    expect((xml.match(/<AxDataEntityViewRelation[\s>]/g) ?? []).length).toBe(1);
  });

  it('refuses a constraint field the entity does not have', async () => {
    const r: any = await modifyD365FileTool(req({
      ...base, ...rel, relationConstraints: [{ fieldName: 'Missing', relatedFieldName: 'AssetId' }],
    }), buildContext());
    expect(r.isError).toBe(true);
    expect(text(r)).toContain("'Missing' is not a field of this entity");
  });
});

describe('in-place edits of an existing table relation, field group and index', () => {
  const TABLE_PATH = 'K:\\PackagesLocalDirectory\\MyPackage\\MyModel\\AxTable\\ContosoRentTable.xml';
  const tableXml = (): string => [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<AxTable xmlns:i="http://www.w3.org/2001/XMLSchema-instance">',
    '\t<Name>ContosoRentTable</Name>',
    '\t<FieldGroups>',
    '\t\t<AxTableFieldGroup>',
    '\t\t\t<Name>Overview</Name>',
    '\t\t\t<Tags>JIRA-1</Tags>',
    '\t\t\t<Fields />',
    '\t\t</AxTableFieldGroup>',
    '\t</FieldGroups>',
    '\t<Fields />',
    '\t<Indexes>',
    '\t\t<AxTableIndex>',
    '\t\t\t<Name>ContosoIdx</Name>',
    '\t\t\t<Tags>JIRA-1</Tags>',
    '\t\t\t<Fields>',
    '\t\t\t\t<AxTableIndexField><DataField>A</DataField></AxTableIndexField>',
    '\t\t\t</Fields>',
    '\t\t</AxTableIndex>',
    '\t</Indexes>',
    '\t<Relations>',
    '\t\t<AxTableRelation>',
    '\t\t\t<Name>ContosoCust</Name>',
    '\t\t\t<Cardinality>ZeroMore</Cardinality>',
    '\t\t\t<OnDelete>Restricted</OnDelete>',
    '\t\t\t<RelatedTable>CustTable</RelatedTable>',
    '\t\t\t<RelatedTableCardinality>ExactlyOne</RelatedTableCardinality>',
    '\t\t\t<RelationshipType>Association</RelationshipType>',
    '\t\t\t<Tags>JIRA-1</Tags>',
    '\t\t\t<Validate>No</Validate>',
    '\t\t\t<Constraints>',
    '\t\t\t\t<AxTableRelationConstraint xmlns=""',
    '\t\t\t\t\ti:type="AxTableRelationConstraintField">',
    '\t\t\t\t\t<Name>CustAccount</Name>',
    '\t\t\t\t\t<Tags>JIRA-1</Tags>',
    '\t\t\t\t\t<Field>CustAccount</Field>',
    '\t\t\t\t\t<RelatedField>AccountNum</RelatedField>',
    '\t\t\t\t</AxTableRelationConstraint>',
    '\t\t\t</Constraints>',
    '\t\t</AxTableRelation>',
    '\t</Relations>',
    '</AxTable>',
    '',
  ].join('\n');
  const tbl = { objectType: 'table', objectName: 'ContosoRentTable', filePath: TABLE_PATH };
  const writtenTable = (): string => {
    const calls = mockWriteFile.mock.calls.filter((c: any[]) => typeof c[1] === 'string' && c[1].includes('<AxTable '));
    return (calls.at(-1)?.[1] as string | undefined) ?? '';
  };
  const unix = (s: string) => s.replace(/\r\n/g, '\n');

  beforeEach(() => { fixture.xml = tableXml(); });

  it('retags a relation, its constraint, and keeps Validate and OnDelete (no remove + re-add)', async () => {
    const r: any = await modifyD365FileTool(req({ ...tbl, operation: 'add-relation', relationName: 'ContosoCust', tags: 'C-7' }), buildContext());
    expect(r.isError, text(r)).toBeFalsy();
    expect(text(r)).not.toContain('SKIPPED');
    const xml = unix(writtenTable());
    expect(xml).toContain('<Validate>No</Validate>');
    expect(xml).toContain('<OnDelete>Restricted</OnDelete>');
    // The mocked file system does not feed a write back to the next read, so the relation tag and
    // the constraint tag arrive in two separate writes: look at all of them.
    const all = mockWriteFile.mock.calls.map((c: any[]) => unix(String(c[1])));
    expect(all.some(w => w.includes('<Tags>C-7</Tags>\n\t\t\t<Validate>No</Validate>'))).toBe(true);
    expect(all.some(w => w.includes('<Name>CustAccount</Name>\n\t\t\t\t\t<Tags>C-7</Tags>'))).toBe(true);
  });

  it('sets only Validate on an existing relation', async () => {
    const r: any = await modifyD365FileTool(req({ ...tbl, operation: 'add-relation', relationName: 'ContosoCust', validate: true }), buildContext());
    expect(r.isError, text(r)).toBeFalsy();
    const xml = unix(writtenTable());
    expect(xml).toContain('<Validate>Yes</Validate>');
    expect(xml).toContain('<Tags>JIRA-1</Tags>');
  });

  it('refuses a different relatedTable instead of ignoring it', async () => {
    const r: any = await modifyD365FileTool(req({
      ...tbl, operation: 'add-relation', relationName: 'ContosoCust', relatedTable: 'VendTable', tags: 'C-7',
    }), buildContext());
    expect(r.isError).toBe(true);
    expect(text(r)).toContain('different definition');
    expect(writtenTable()).toBe('');
  });

  it('retags an existing field group given only tags', async () => {
    const r: any = await modifyD365FileTool(req({ ...tbl, operation: 'add-field-group', fieldGroupName: 'Overview', tags: 'C-7' }), buildContext());
    expect(r.isError, text(r)).toBeFalsy();
    expect(text(r)).not.toContain('SKIPPED');
    expect(unix(writtenTable())).toContain('<Name>Overview</Name>\n\t\t\t<Tags>C-7</Tags>');
  });

  it('retags an existing index with the same fields, and does not take over a different definition', async () => {
    mockAddIndex.mockResolvedValue({ success: true, skipped: true, message: 'Index already exists' });
    const same: any = await modifyD365FileTool(req({
      ...tbl, operation: 'add-index', indexName: 'ContosoIdx', indexFields: [{ fieldName: 'A' }], tags: 'C-7',
    }), buildContext());
    expect(same.isError, text(same)).toBeFalsy();
    expect(text(same)).not.toContain('SKIPPED');
    expect(mockAddIndex).not.toHaveBeenCalled();
    expect(unix(writtenTable())).toContain('<Name>ContosoIdx</Name>\n\t\t\t<Tags>C-7</Tags>');

    mockWriteFile.mockClear();
    const different: any = await modifyD365FileTool(req({
      ...tbl, operation: 'add-index', indexName: 'ContosoIdx', indexFields: [{ fieldName: 'A' }, { fieldName: 'B' }], tags: 'C-7',
    }), buildContext());
    expect(mockAddIndex).toHaveBeenCalled();
    expect(text(different)).toContain('SKIPPED');
    expect(writtenTable()).toBe('');
  });
});
