/**
 * d365fo_file(action="create", objectType="aggregate-dimension" | "aggregate-data-entity"):
 * AxAggregateDimension and AxAggregateDataEntity. Shapes from the 269 shipped dimensions and
 * the 24 shipped aggregate data entities. Harness as in createWorkflowObjects.test.ts.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import { handleCreateD365File } from '../../src/tools/write/createD365File';

const { files } = vi.hoisted(() => ({ files: new Map<string, string>() }));

vi.mock('fs/promises', () => {
  const fsMock = {
  readFile: vi.fn(async (p: string) => {
    if (files.has(p)) return files.get(p)!;
    if (p.endsWith('.rnrproj')) return `<Project><ItemGroup /></Project>`;
    throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
  }),
  writeFile: vi.fn(async (p: string, content: string) => { files.set(p, content); }),
  copyFile: vi.fn(async () => {}),
  mkdir: vi.fn(async () => {}),
  access: vi.fn(async (p: string) => {
    if (/^[A-Za-z]:[\\/]?$/.test(p) || p === '/') return;
    throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
  }),
  stat: vi.fn(async () => ({ isFile: () => true, isDirectory: () => false, size: 1024 })),
  readdir: vi.fn(async () => []),
  rename: vi.fn(async (from: string, to: string) => {
    const content = files.get(from);
    if (content === undefined) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    files.set(to, content);
    files.delete(from);
  }),
  rm: vi.fn(async (p: string) => { files.delete(p); }),
  };
  // tagsApply imports the default export
  return { ...fsMock, default: fsMock };
});

vi.mock('../../src/bridge/bridgeAdapter', async (orig) => {
  const actual = await orig<typeof import('../../src/bridge/bridgeAdapter')>();
  return { ...actual, bridgeValidateAfterWrite: vi.fn(async () => null) };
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
    resolve: vi.fn(async (modelName: string) => ({
      packageName: modelName, modelName, rootPath: 'K:\\PackagesLocalDirectory',
    })),
    resolveWithPackage: vi.fn((m: string, p: string) => ({
      packageName: p, modelName: m, rootPath: 'K:\\PackagesLocalDirectory',
    })),
  })),
}));

vi.mock('../../src/utils/modelClassifier', () => ({
  registerCustomModel: vi.fn(),
  isAsGivenNamingMode: vi.fn(() => false),
  resolveObjectPrefix: vi.fn(() => ''),
  applyObjectPrefix: vi.fn((name: string) => name),
  getObjectSuffix: vi.fn(() => ''),
  applyObjectSuffix: vi.fn((name: string) => name),
  getExtensionNamingStyle: vi.fn(() => 'prefix'),
  getExtensionClassNamingStyle: vi.fn(() => 'prefix'),
  isCustomModel: vi.fn(() => true),
  isStandardModel: vi.fn(() => false),
}));

// The fixtures create into model "Contoso" while the mocked workspace targets "MyModel".
beforeEach(() => {
  process.env.D365FO_CROSS_MODEL_WRITE_MODELS = 'Contoso';
  files.clear();
  vi.clearAllMocks();
});
afterEach(() => { delete process.env.D365FO_CROSS_MODEL_WRITE_MODELS; });

const req = (args: Record<string, unknown>): CallToolRequest => ({
  method: 'tools/call',
  params: { name: 'create_d365fo_file', arguments: args },
});

const createInContoso = (objectType: string, objectName: string, properties: Record<string, unknown>) =>
  handleCreateD365File(req({
    objectType, objectName, modelName: 'Contoso', packageName: 'Contoso',
    packagePath: 'K:\\PackagesLocalDirectory', addToProject: false, properties,
  }), undefined as any);

import { aotFolderFor } from '../../src/metadata/aotFolders';
import { ProjectFileManager } from '../../src/workspace/projectFile';
import { buildAxAggregateDataEntityXml, buildAxAggregateDimensionXml } from '../../src/tools/xml/aggregateXml';
import { d365foFileTool } from '../../src/server/toolSchemas/d365foFile';
import { renderCreatePropertySpec } from '../../src/tools/specs/d365foFileOpSpecs';

const rootChildren = (xml: string) => [...xml.matchAll(/^\t<(\w+)/gm)].map(m => m[1]);

describe('aggregate-dimension and aggregate-data-entity are create objectTypes with folders', () => {
  it('are published, with their AOT and project folders and an op-spec', () => {
    const published = (d365foFileTool.inputSchema.properties as any).objectType.enum;
    const pfm = new ProjectFileManager() as any;
    expect(published).toEqual(expect.arrayContaining(['aggregate-dimension', 'aggregate-data-entity']));
    expect(aotFolderFor('aggregate-dimension')).toBe('AxAggregateDimension');
    expect(aotFolderFor('aggregate-data-entity')).toBe('AxAggregateDataEntity');
    expect(pfm.getFolderName('aggregate-dimension')).toBe('Aggregate Dimensions');
    expect(pfm.getFolderName('aggregate-data-entity')).toBe('Aggregate Data Entities');
    expect(renderCreatePropertySpec('aggregate-dimension')).toContain('attributes');
    expect(renderCreatePropertySpec('aggregate-data-entity')).toContain('measurement');
  });
});

describe('aggregate dimension XML has the shipped shape', () => {
  it('a company key and a plain attribute: the QMSInventQualityOrderTable layout', () => {
    const xml = buildAxAggregateDimensionXml('ContosoRentalDimension', {
      table: 'ContosoRentalTable', label: '@ContosoExt:Rental', keyErrorAction: 'convertToUnknown',
      attributes: [
        { name: 'RentalId', fields: ['DataAreaId', 'RentalId'], nameField: 'RentalId', usage: 'Key' },
        'Status',
      ],
    });
    expect(xml).toBe(
      '<?xml version="1.0" encoding="utf-8"?>\n' +
      '<AxAggregateDimension xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V2">\n' +
      '\t<Name>ContosoRentalDimension</Name>\n' +
      '\t<KeyErrorAction>ConvertToUnknown</KeyErrorAction>\n' +
      '\t<Label>@ContosoExt:Rental</Label>\n' +
      '\t<Table>ContosoRentalTable</Table>\n' +
      '\t<Attributes>\n' +
      '\t\t<AxDimensionAttribute xmlns="">\n' +
      '\t\t\t<Name>RentalId</Name>\n' +
      '\t\t\t<NameField>RentalId</NameField>\n' +
      '\t\t\t<Usage>Key</Usage>\n' +
      '\t\t\t<KeyFields>\n' +
      '\t\t\t\t<AxDimensionFieldReference>\n\t\t\t\t\t<DimensionField>DataAreaId</DimensionField>\n\t\t\t\t</AxDimensionFieldReference>\n' +
      '\t\t\t\t<AxDimensionFieldReference>\n\t\t\t\t\t<DimensionField>RentalId</DimensionField>\n\t\t\t\t</AxDimensionFieldReference>\n' +
      '\t\t\t</KeyFields>\n' +
      '\t\t</AxDimensionAttribute>\n' +
      '\t\t<AxDimensionAttribute xmlns="">\n' +
      '\t\t\t<Name>Status</Name>\n' +
      '\t\t\t<KeyFields>\n' +
      '\t\t\t\t<AxDimensionFieldReference>\n\t\t\t\t\t<DimensionField>Status</DimensionField>\n\t\t\t\t</AxDimensionFieldReference>\n' +
      '\t\t\t</KeyFields>\n' +
      '\t\t</AxDimensionAttribute>\n' +
      '\t</Attributes>\n' +
      '\t<Hierarchies />\n' +
      '</AxAggregateDimension>\n',
    );
  });

  it('marks the first attribute Key when none is, members in the shipped order', () => {
    const xml = buildAxAggregateDimensionXml('ContosoRentalDimension', {
      table: 'ContosoRentalTable',
      attributes: [{ name: 'RentalId', label: '@ContosoExt:RentalId', nameField: 'Description', orderBy: 'name' }, { name: 'Status' }],
    });
    expect(rootChildren(xml)).toEqual(['Name', 'Table', 'Attributes', 'Hierarchies']);
    expect(xml).toContain(
      '\t\t\t<Name>RentalId</Name>\n\t\t\t<Label>@ContosoExt:RentalId</Label>\n\t\t\t<NameField>Description</NameField>\n' +
      '\t\t\t<OrderBy>Name</OrderBy>\n\t\t\t<Usage>Key</Usage>\n\t\t\t<KeyFields>\n',
    );
    expect(xml.match(/<Usage>/g)).toHaveLength(1);
  });

  it('refuses a missing table or attributes, two Key attributes, duplicates and unknown enum values', () => {
    const b = (p: Record<string, unknown>) => () => buildAxAggregateDimensionXml('ContosoRentalDimension', p);
    expect(b({ attributes: ['A'] })).toThrow(/table is REQUIRED/);
    expect(b({ table: 'T' })).toThrow(/attributes is REQUIRED/);
    expect(b({ table: 'T', attributes: [{ name: 'A', usage: 'Key' }, { name: 'B', usage: 'Key' }] })).toThrow(/only one attribute may have usage Key/);
    expect(b({ table: 'T', attributes: ['A', 'a'] })).toThrow(/two attributes are called 'a'/);
    expect(b({ table: 'T', attributes: [{ name: 'A', usage: 'Hidden' }] })).toThrow(/not a valid value/);
    expect(b({ table: 'T', keyErrorAction: 'Ignore', attributes: ['A'] })).toThrow(/not a valid value/);
  });
});

describe('aggregate data entity XML has the shipped shape', () => {
  const fields = [
    { name: 'RentalAmount', measure: 'RentalAmount', edt: 'AmountMST' },
    { name: 'RentalId', attribute: 'RentalId', dimension: 'ContosoRentalDimension', edt: 'ContosoRentalId' },
  ];

  it('a public entity: the BudgetActivityEntity layout', () => {
    const xml = buildAxAggregateDataEntityXml('ContosoRentalAggregateEntity', {
      measurement: 'ContosoRentalMeasure', measureGroup: 'ContosoRentalMeasureGroup', fields,
      keyFields: ['RentalId'], isPublic: true, publicEntityName: 'RentalAggregate', publicCollectionName: 'RentalAggregates',
      entityCategory: 'transaction',
    });
    expect(rootChildren(xml)).toEqual([
      'Name', 'SourceCode', 'EntityCategory', 'IsPublic', 'IsReadOnly', 'PrimaryKey', 'PublicCollectionName', 'PublicEntityName',
      'AggregateViewDataSource', 'FieldGroups', 'Fields', 'Keys', 'Relations',
    ]);
    expect(xml).toContain('public class ContosoRentalAggregateEntity extends common\n{\n}\n]]>');
    expect(xml).toContain(
      '\t<AggregateViewDataSource>\n\t\t<Name>DataSource</Name>\n\t\t<Measurement>ContosoRentalMeasure</Measurement>\n' +
      '\t\t<MeasureGroups />\n\t</AggregateViewDataSource>\n',
    );
    expect(xml.match(/<AxTableFieldGroup>/g)).toHaveLength(5);
    expect(xml).toContain('\t\t\t<Name>AutoIdentification</Name>\n\t\t\t<AutoPopulate>Yes</AutoPopulate>\n\t\t\t<Fields />\n');
    expect(xml).toContain(
      '\t\t<AxAggregateDataEntityField xmlns:d3p1="Microsoft.Dynamics.AX.Metadata.V2"\n' +
      '\t\t\ti:type="d3p1:AxAggregateDataEntityMappedField">\n' +
      '\t\t\t<Name>RentalAmount</Name>\n' +
      '\t\t\t<d3p1:ExtendedDataType>AmountMST</d3p1:ExtendedDataType>\n' +
      '\t\t\t<d3p1:Measure>RentalAmount</d3p1:Measure>\n' +
      '\t\t\t<d3p1:MeasureGroup>ContosoRentalMeasureGroup</d3p1:MeasureGroup>\n' +
      '\t\t</AxAggregateDataEntityField>\n' +
      '\t\t<AxAggregateDataEntityField xmlns:d3p1="Microsoft.Dynamics.AX.Metadata.V2"\n' +
      '\t\t\ti:type="d3p1:AxAggregateDataEntityMappedField">\n' +
      '\t\t\t<Name>RentalId</Name>\n' +
      '\t\t\t<d3p1:Attribute>RentalId</d3p1:Attribute>\n' +
      '\t\t\t<d3p1:Dimension>ContosoRentalDimension</d3p1:Dimension>\n' +
      '\t\t\t<d3p1:ExtendedDataType>ContosoRentalId</d3p1:ExtendedDataType>\n' +
      '\t\t\t<d3p1:MeasureGroup>ContosoRentalMeasureGroup</d3p1:MeasureGroup>\n' +
      '\t\t</AxAggregateDataEntityField>\n',
    );
    expect(xml).toContain(
      '\t<Keys>\n\t\t<AxAggregateDataEntityKey>\n\t\t\t<Name>EntityKey</Name>\n\t\t\t<Fields>\n' +
      '\t\t\t\t<AxDataEntityViewKeyField>\n\t\t\t\t\t<DataField>RentalId</DataField>\n\t\t\t\t</AxDataEntityViewKeyField>\n' +
      '\t\t\t</Fields>\n\t\t</AxAggregateDataEntityKey>\n\t</Keys>\n\t<Relations />\n',
    );
  });

  it('an internal entity: read-only, no keys, company context and configuration key in place', () => {
    const xml = buildAxAggregateDataEntityXml('ContosoRentalAggregateEntity', {
      measurement: 'ContosoRentalMeasure', measureGroup: 'ContosoRentalMeasureGroup', fields,
      configurationKey: 'LogisticsBasic', primaryCompanyContext: 'DataAreaId',
    });
    expect(rootChildren(xml)).toEqual([
      'Name', 'SourceCode', 'ConfigurationKey', 'IsReadOnly', 'PrimaryCompanyContext',
      'AggregateViewDataSource', 'FieldGroups', 'Fields', 'Keys', 'Relations',
    ]);
    expect(xml).toContain('\t<Keys />\n');
  });

  it('refuses what would not build or not be addressable', () => {
    const b = (p: Record<string, unknown>) => () =>
      buildAxAggregateDataEntityXml('ContosoRentalAggregateEntity', { measurement: 'M', measureGroup: 'G', fields, ...p });
    expect(b({ measurement: undefined })).toThrow(/measurement is REQUIRED/);
    expect(b({ fields: [] })).toThrow(/fields is REQUIRED/);
    expect(b({ fields: [{ name: 'F' }] })).toThrow(/exactly one of measure/);
    expect(b({ fields: [{ name: 'F', measure: 'M', attribute: 'A' }] })).toThrow(/exactly one of measure/);
    expect(b({ fields: [{ name: 'F', measure: 'M', dimension: 'D' }] })).toThrow(/takes no dimension/);
    expect(b({ measureGroup: undefined })).toThrow(/needs measureGroup/);
    expect(b({ fields: [{ name: 'F', measure: 'M' }] })).toThrow(/needs edt/);
    expect(b({ keyFields: ['Nope'] })).toThrow(/not one of the entity's fields/);
    expect(b({ isPublic: true, publicEntityName: 'R', publicCollectionName: 'Rs' })).toThrow(/needs keyFields/);
    expect(b({ isPublic: true, keyFields: ['RentalId'] })).toThrow(/publicEntityName and publicCollectionName/);
  });
});

describe('create writes the aggregate objects into their folders', () => {
  it('writes a dimension and an aggregate data entity', async () => {
    const d = await createInContoso('aggregate-dimension', 'ContosoRentalDimension', { table: 'ContosoRentalTable', attributes: ['RentalId'] });
    expect(d.isError, d.content[0].text as string).toBeFalsy();
    const e = await createInContoso('aggregate-data-entity', 'ContosoRentalAggregateEntity', {
      measurement: 'ContosoRentalMeasure', measureGroup: 'ContosoRentalMeasureGroup',
      fields: [{ name: 'RentalAmount', measure: 'RentalAmount', edt: 'AmountMST' }],
    });
    expect(e.isError, e.content[0].text as string).toBeFalsy();
    const paths = [...files.keys()];
    expect(paths.some(p => /[\\/]AxAggregateDimension[\\/]ContosoRentalDimension\.xml$/.test(p)), paths.join(', ')).toBe(true);
    expect(paths.some(p => /[\\/]AxAggregateDataEntity[\\/]ContosoRentalAggregateEntity\.xml$/.test(p)), paths.join(', ')).toBe(true);
  });

  it('refuses a dimension without its table and writes nothing', async () => {
    const r = await createInContoso('aggregate-dimension', 'ContosoRentalDimension', { attributes: ['RentalId'] });
    expect(r.isError).toBe(true);
    expect([...files.keys()].filter(p => p.endsWith('.xml'))).toEqual([]);
  });

  it('lists the keys it did not write', async () => {
    const r = await createInContoso('aggregate-dimension', 'ContosoRentalDimension', {
      table: 'ContosoRentalTable', attributes: ['RentalId'], hierarchies: [{ name: 'H' }],
    });
    expect(r.isError).toBeFalsy();
    expect(r.content[0].text as string).toMatch(/NOT written[^\n]*hierarchies/);
  });
});
