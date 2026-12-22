/**
 * d365fo_file(action="create", objectType="view-extension"): the AxViewExtension of a
 * standard view, empty or with bound fields on the base view's data sources. Shapes from
 * the 17 shipped view extensions. Harness as in createWorkflowObjects.test.ts.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import { handleCreateD365File } from '../../src/tools/write/createD365File';
import { renderCreatePropertySpec } from '../../src/tools/specs/d365foFileOpSpecs';

const { files } = vi.hoisted(() => ({ files: new Map<string, string>() }));

vi.mock('fs/promises', () => ({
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
}));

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
import { DOT_NOTATION_EXTENSION_TYPES } from '../../src/utils/objectNaming';
import { buildAxViewExtensionXml } from '../../src/tools/xml/viewExtensionXml';
import { d365foFileTool } from '../../src/server/toolSchemas/d365foFile';

const rootChildren = (xml: string) => [...xml.matchAll(/^\t<(\w+)/gm)].map(m => m[1]);

describe('view-extension is a create objectType with a folder', () => {
  it('is published and lives in AxViewExtension, "View Extensions" in the project', () => {
    expect((d365foFileTool.inputSchema.properties as any).objectType.enum).toContain('view-extension');
    expect(aotFolderFor('view-extension')).toBe('AxViewExtension');
    expect((new ProjectFileManager() as any).getFolderName('view-extension')).toBe('View Extensions');
    expect(DOT_NOTATION_EXTENSION_TYPES.has('view-extension')).toBe(true);
    expect(renderCreatePropertySpec('view-extension')).toContain('dataSource');
  });
});

describe('view-extension XML has the shipped shape', () => {
  it('empty: Name and the eight collections, self-closing, in the shipped order', () => {
    const xml = buildAxViewExtensionXml('CustAgingLegalEntityView.ContosoExtension');
    expect(xml).toBe(
      '<?xml version="1.0" encoding="utf-8"?>\n' +
      '<AxViewExtension xmlns:i="http://www.w3.org/2001/XMLSchema-instance">\n' +
      '\t<Name>CustAgingLegalEntityView.ContosoExtension</Name>\n' +
      '\t<DataSources />\n\t<FieldGroupExtensions />\n\t<FieldGroups />\n\t<FieldModifications />\n' +
      '\t<Fields />\n\t<Mappings />\n\t<PropertyModifications />\n\t<Ranges />\n' +
      '</AxViewExtension>\n',
    );
  });

  it('a bound field: Name, Label, Aggregation, DataField, DataSource (CustAgingLegalEntityView.CredMan)', () => {
    const xml = buildAxViewExtensionXml('CustAgingLegalEntityView.ContosoExtension', {
      fields: [
        { name: 'MaxOfContosoInCreditControl', dataSource: 'CustAgingLegalEntity', dataField: 'ContosoInCreditControl', label: '@ContosoExt:InCredit', aggregation: 'max' },
        { name: 'ContosoRegion', dataSource: 'CustAgingLegalEntity' },
      ],
    });
    expect(rootChildren(xml)).toEqual([
      'Name', 'DataSources', 'FieldGroupExtensions', 'FieldGroups', 'FieldModifications', 'Fields', 'Mappings', 'PropertyModifications', 'Ranges',
    ]);
    expect(xml).toContain(
      '\t<Fields>\n' +
      '\t\t<AxViewField xmlns=""\n\t\t\ti:type="AxViewFieldBound">\n' +
      '\t\t\t<Name>MaxOfContosoInCreditControl</Name>\n' +
      '\t\t\t<Label>@ContosoExt:InCredit</Label>\n' +
      '\t\t\t<Aggregation>Max</Aggregation>\n' +
      '\t\t\t<DataField>ContosoInCreditControl</DataField>\n' +
      '\t\t\t<DataSource>CustAgingLegalEntity</DataSource>\n' +
      '\t\t</AxViewField>\n' +
      '\t\t<AxViewField xmlns=""\n\t\t\ti:type="AxViewFieldBound">\n' +
      '\t\t\t<Name>ContosoRegion</Name>\n' +
      '\t\t\t<DataField>ContosoRegion</DataField>\n' +
      '\t\t\t<DataSource>CustAgingLegalEntity</DataSource>\n' +
      '\t\t</AxViewField>\n' +
      '\t</Fields>\n',
    );
  });

  it('refuses a field without a data source, a bad name, a duplicate and an unknown aggregation', () => {
    const b = (fields: unknown) => () => buildAxViewExtensionXml('CustAgingLegalEntityView.ContosoExtension', { fields });
    expect(b([{ name: 'A' }])).toThrow(/needs name and dataSource/);
    expect(b([{ name: 'A b', dataSource: 'D' }])).toThrow(/not a valid AOT name/);
    expect(b([{ name: 'A', dataSource: 'D' }, { name: 'a', dataSource: 'D' }])).toThrow(/two fields are called/);
    expect(b([{ name: 'A', dataSource: 'D', aggregation: 'Median' }])).toThrow(/not a valid value/);
  });
});

describe('create writes the view extension into its folder', () => {
  it('writes an AxViewExtension under its dotted name', async () => {
    const r = await createInContoso('view-extension', 'CustAgingLegalEntityView.ContosoExtension', {
      fields: [{ name: 'ContosoRegion', dataSource: 'CustAgingLegalEntity' }],
    });
    expect(r.isError, r.content[0].text as string).toBeFalsy();
    const written = [...files.entries()].find(([p]) => /[\\/]AxViewExtension[\\/]CustAgingLegalEntityView\.\w+\.xml$/.test(p));
    expect(written, [...files.keys()].join(', ')).toBeDefined();
    expect(written![1]).toContain('<DataSource>CustAgingLegalEntity</DataSource>');
  });

  it('lists the keys it did not write', async () => {
    const r = await createInContoso('view-extension', 'CustAgingLegalEntityView.ContosoExtension', { label: '@ContosoExt:L' });
    expect(r.isError).toBeFalsy();
    expect(r.content[0].text as string).toMatch(/NOT written[^\n]*label/);
  });

  it('refuses a field without a data source and writes nothing', async () => {
    const r = await createInContoso('view-extension', 'CustAgingLegalEntityView.ContosoExtension', { fields: [{ name: 'ContosoRegion' }] });
    expect(r.isError).toBe(true);
    expect([...files.keys()].filter(p => p.endsWith('.xml'))).toEqual([]);
  });
});
