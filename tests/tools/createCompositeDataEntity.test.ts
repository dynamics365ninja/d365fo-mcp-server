/**
 * d365fo_file(action="create", objectType="composite-data-entity"): an
 * AxCompositeDataEntityView with a root entity and the entities embedded under it.
 * Shapes from the 66 shipped composite entities. Harness as in createWorkflowObjects.test.ts.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import { handleCreateD365File } from '../../src/tools/write/createD365File';
import { renderCreatePropertySpec } from '../../src/tools/specs/d365foFileOpSpecs';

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
import { buildAxCompositeDataEntityXml } from '../../src/tools/xml/compositeDataEntityXml';
import { d365foFileTool } from '../../src/server/toolSchemas/d365foFile';

const rootChildren = (xml: string) => [...xml.matchAll(/^\t<(\w+)/gm)].map(m => m[1]);

describe('composite-data-entity is a create objectType with a folder', () => {
  it('is published and lives in AxCompositeDataEntityView, "Composite Data Entities" in the project', () => {
    expect((d365foFileTool.inputSchema.properties as any).objectType.enum).toContain('composite-data-entity');
    expect(aotFolderFor('composite-data-entity')).toBe('AxCompositeDataEntityView');
    expect((new ProjectFileManager() as any).getFolderName('composite-data-entity')).toBe('Composite Data Entities');
    expect(renderCreatePropertySpec('composite-data-entity')).toContain('rootDataEntity');
  });
});

describe('composite entity XML has the shipped shape', () => {
  it('header with one line: the DMFTestCompositeHeaderLineEntity layout', () => {
    const xml = buildAxCompositeDataEntityXml('ContosoRentalHeaderLineEntity', {
      rootDataEntity: 'ContosoRentalHeaderEntity',
      embedded: [{ dataEntity: 'ContosoRentalLineEntity', relation: 'ContosoRentalHeader' }],
    });
    expect(xml).toBe(
      '<?xml version="1.0" encoding="utf-8"?>\n' +
      '<AxCompositeDataEntityView xmlns:i="http://www.w3.org/2001/XMLSchema-instance">\n' +
      '\t<Name>ContosoRentalHeaderLineEntity</Name>\n' +
      '\t<SourceCode>\n\t\t<Declaration><![CDATA[\n[CompositeDataEntityView]\npublic class ContosoRentalHeaderLineEntity\n{\n}\n\n]]></Declaration>\n' +
      '\t\t<Methods />\n\t</SourceCode>\n' +
      '\t<RootDataEntities>\n' +
      '\t\t<AxDataEntityViewReferenceRoot>\n' +
      '\t\t\t<Name>ContosoRentalHeaderEntity</Name>\n' +
      '\t\t\t<DataEntity>ContosoRentalHeaderEntity</DataEntity>\n' +
      '\t\t\t<EmbeddedDataEntities>\n' +
      '\t\t\t\t<AxDataEntityViewReferenceEmbedded>\n' +
      '\t\t\t\t\t<Name>ContosoRentalLineEntity</Name>\n' +
      '\t\t\t\t\t<DataEntity>ContosoRentalLineEntity</DataEntity>\n' +
      '\t\t\t\t\t<EmbeddedDataEntities />\n' +
      '\t\t\t\t\t<Relation>ContosoRentalHeader</Relation>\n' +
      '\t\t\t\t</AxDataEntityViewReferenceEmbedded>\n' +
      '\t\t\t</EmbeddedDataEntities>\n' +
      '\t\t</AxDataEntityViewReferenceRoot>\n' +
      '\t</RootDataEntities>\n' +
      '</AxCompositeDataEntityView>\n',
    );
  });

  it('scalars in the shipped order, a named root and a nested level', () => {
    const xml = buildAxCompositeDataEntityXml('ContosoRentalEntity', {
      rootDataEntity: { dataEntity: 'ContosoRentalHeaderEntity', name: 'Header' },
      embedded: [{
        dataEntity: 'ContosoRentalLineEntity', name: 'Line', relation: 'Header',
        embedded: [{ dataEntity: 'ContosoRentalLineChargeEntity', relation: 'Line' }],
      }],
      label: '@ContosoExt:Rental', configurationKey: 'LogisticsBasic', developerDocumentation: '@ContosoExt:RentalDoc',
      formRef: 'ContosoRentalTable', entityCategory: 'document', isReadOnly: true,
    });
    expect(rootChildren(xml)).toEqual([
      'Name', 'SourceCode', 'ConfigurationKey', 'DeveloperDocumentation', 'FormRef', 'Label', 'EntityCategory', 'IsReadOnly', 'RootDataEntities',
    ]);
    expect(xml).toContain('<EntityCategory>Document</EntityCategory>');
    expect(xml).toContain(
      '\t\t\t\t\t<EmbeddedDataEntities>\n' +
      '\t\t\t\t\t\t<AxDataEntityViewReferenceEmbedded>\n' +
      '\t\t\t\t\t\t\t<Name>ContosoRentalLineChargeEntity</Name>\n' +
      '\t\t\t\t\t\t\t<DataEntity>ContosoRentalLineChargeEntity</DataEntity>\n' +
      '\t\t\t\t\t\t\t<EmbeddedDataEntities />\n' +
      '\t\t\t\t\t\t\t<Relation>Line</Relation>\n' +
      '\t\t\t\t\t\t</AxDataEntityViewReferenceEmbedded>\n' +
      '\t\t\t\t\t</EmbeddedDataEntities>\n' +
      '\t\t\t\t\t<Relation>Header</Relation>\n',
    );
  });

  it('refuses a missing root, a missing relation, a duplicate reference name and an unknown category', () => {
    const b = (p: Record<string, unknown>) => () => buildAxCompositeDataEntityXml('ContosoRentalEntity', p);
    expect(b({})).toThrow(/rootDataEntity is REQUIRED/);
    expect(b({ rootDataEntity: 'H', embedded: [{ dataEntity: 'L' }] })).toThrow(/needs relation/);
    expect(b({ rootDataEntity: 'H', embedded: [{ dataEntity: 'H', relation: 'R' }] })).toThrow(/two data entity references are called 'H'/);
    expect(b({ rootDataEntity: 'H', entityCategory: 'Lines' })).toThrow(/not a valid value/);
    expect(b({ rootDataEntity: 'H x' })).toThrow(/not a valid AOT name/);
  });
});

describe('create writes the composite entity into its folder', () => {
  it('writes the file and puts Tags in its place', async () => {
    const r = await createInContoso('composite-data-entity', 'ContosoRentalEntity', {
      rootDataEntity: 'ContosoRentalHeaderEntity', label: '@ContosoExt:Rental', tags: 'Rental',
      embedded: [{ dataEntity: 'ContosoRentalLineEntity', relation: 'ContosoRentalHeader' }],
    });
    expect(r.isError, r.content[0].text as string).toBeFalsy();
    const written = [...files.entries()].find(([p]) => /[\\/]AxCompositeDataEntityView[\\/]ContosoRentalEntity\.xml$/.test(p));
    expect(written, [...files.keys()].join(', ')).toBeDefined();
    const xml = written![1].replace(/\r\n/g, '\n');
    expect(xml).toContain('<Relation>ContosoRentalHeader</Relation>');
    expect(rootChildren(xml)).toEqual(['Name', 'SourceCode', 'Label', 'Tags', 'RootDataEntities']);
  });

  it('refuses a composite without its root entity and writes nothing', async () => {
    const r = await createInContoso('composite-data-entity', 'ContosoRentalEntity', { label: '@ContosoExt:Rental' });
    expect(r.isError).toBe(true);
    expect([...files.keys()].filter(p => p.endsWith('.xml'))).toEqual([]);
  });

  it('lists the keys it did not write', async () => {
    const r = await createInContoso('composite-data-entity', 'ContosoRentalEntity', { rootDataEntity: 'ContosoRentalHeaderEntity', publicEntityName: 'Rental' });
    expect(r.isError).toBeFalsy();
    expect(r.content[0].text as string).toMatch(/NOT written[^\n]*publicEntityName/);
  });
});
