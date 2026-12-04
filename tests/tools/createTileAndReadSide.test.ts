/**
 * d365fo_file(action="create") for the read side: tile, view and the query / tile contracts.
 *
 * A create(tile) answered ✅ and wrote a file xppc cannot load: root namespace
 * Metadata.V6 (all 564 shipped tiles use V1), `<TileType>` instead of `<Type>` and
 * `<RefreshFrequency>600`, which is not a member of TileRefreshFrequency. It read
 * `menuItem` although the AOT property is MenuItemName, hardcoded Size=Wide, wrote
 * `@TODO:` labels, and the op-spec said a tile takes no properties at all.
 *
 * Element order is the DataContract order of the platform's AxTile class (Name, then
 * alphabetical): an element out of order is dropped on deserialization without a word.
 *
 * The create harness (in-memory disk, config and package mocks) is the one
 * createBpDefaultsEndToEnd.test.ts uses.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import { handleCreateD365File } from '../../src/tools/write/createD365File';
import { XmlTemplateGenerator } from '../../src/tools/xml/xmlTemplateGenerator';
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

const tile = (properties?: Record<string, unknown>) =>
  XmlTemplateGenerator.generate('tile', 'ContosoRentTile', undefined, properties);

/** Direct children of the root, in file order. */
const rootChildren = (xml: string) => [...xml.matchAll(/^\t<(\w+)/gm)].map(m => m[1]);

describe('create tile — a file the platform can deserialize', () => {
  const counting = {
    label: '@ContosoExt:BlockedCustomers',
    size: 'Wide',
    menuItemName: 'ContosoRentBlocked',
    query: 'ContosoRentBlockedQuery',
  };

  it('writes the V1 namespace and the shipped element names, in serializer order', () => {
    const xml = tile(counting);
    expect(xml).toContain('xmlns="Microsoft.Dynamics.AX.Metadata.V1"');
    expect(rootChildren(xml)).toEqual(['Name', 'Label', 'MenuItemName', 'Query', 'Size', 'Type']);
    expect(xml).toContain('<MenuItemName>ContosoRentBlocked</MenuItemName>');
    expect(xml).toContain('<Size>Wide</Size>');
    // A tile with a query counts over it; the platform default (Standard) would not.
    expect(xml).toContain('<Type>Count</Type>');
  });

  it('writes only what the caller asked for — no placeholders, no invented values', () => {
    const xml = tile({ menuItemName: 'ContosoRentBlocked' });
    expect(rootChildren(xml)).toEqual(['Name', 'MenuItemName']);
    expect(xml).not.toContain('@TODO');
  });

  it('writes every supported property in serializer order, canonically cased', () => {
    const xml = tile({
      url: 'https://contoso.example', type: 'link', tileDisplay: 'textonly', size: 'shortwide',
      refreshFrequency: 'twentyfourhours', query: 'ContosoRentQuery', parameters: 'a', openMode: 'view',
      normalImage: 'New', menuItemType: 'action', menuItemName: 'ContosoRentPost', label: '@ContosoExt:Tile',
      kpi: 'ContosoRentKpi', imageLocation: 'aotresource', helpText: '@ContosoExt:TileHelp',
      formViewOption: 'grid', copyCallerQuery: 'yes', configurationKey: 'ContosoRentKey',
    });
    expect(rootChildren(xml)).toEqual([
      'Name', 'ConfigurationKey', 'CopyCallerQuery', 'FormViewOption', 'HelpText', 'ImageLocation', 'KPI',
      'Label', 'MenuItemName', 'MenuItemType', 'NormalImage', 'OpenMode', 'Parameters', 'Query',
      'RefreshFrequency', 'Size', 'TileDisplay', 'Type', 'URL',
    ]);
    expect(xml).toContain('<Size>ShortWide</Size>');
    expect(xml).toContain('<Type>Link</Type>');
    expect(xml).toContain('<MenuItemType>Action</MenuItemType>');
    expect(xml).toContain('<RefreshFrequency>TwentyFourHours</RefreshFrequency>');
  });

  it('still accepts menuItem and tileType, the names the generator used to read', () => {
    const xml = tile({ menuItem: 'ContosoRentBlocked', tileType: 'Count' });
    expect(xml).toContain('<MenuItemName>ContosoRentBlocked</MenuItemName>');
    expect(xml).toContain('<Type>Count</Type>');
  });

  it.each([
    ['size', 'Small'],
    ['type', 'Summary'],
    ['refreshFrequency', 600],
    ['menuItemType', 'Menu'],
  ])('refuses %s=%s instead of writing a value the platform cannot read', (key, value) => {
    expect(() => tile({ [key]: value })).toThrow(/is not a valid value/);
  });

  it('lists the property keys it did not write, and says a label is missing', async () => {
    const result = await createInContoso('tile', 'ContosoRentTile', {
      menuItemName: 'ContosoRentBlocked', color: 'Red',
    });
    const text = result.content[0].text as string;
    expect(result.isError).toBeFalsy();
    expect(text).toMatch(/NOT written[^\n]*color/);
    expect(text).not.toMatch(/NOT written[^\n]*menuItemName/);
    expect(text).toMatch(/no <Label>/i);
  });

  it('documents the properties it reads', () => {
    const spec = renderCreatePropertySpec('tile');
    expect(spec).not.toContain('takes no extra');
    for (const key of ['label', 'menuItemName', 'query', 'size', 'type']) expect(spec).toContain(key);
  });
});

describe('create query — ranges and dynamic fields are part of the documented contract', () => {
  it('names properties.ranges and properties.dynamicFields', () => {
    const spec = renderCreatePropertySpec('query');
    expect(spec).toContain('ranges?[{field,value?,name?}]');
    expect(spec).toContain('dynamicFields?');
  });
});

describe('create view — the label is the caller’s or nothing', () => {
  const fields = [{ name: 'AccountNum' }];

  it('writes no <Label> when none is given (the object name is a literal, not a label)', () => {
    for (const properties of [{ query: 'ContosoRentQuery', fields }, {}]) {
      expect(XmlTemplateGenerator.generate('view', 'ContosoRentView', undefined, properties))
        .not.toContain('<Label>');
    }
  });

  it('writes the label it is given', () => {
    expect(XmlTemplateGenerator.generate('view', 'ContosoRentView', undefined, {
      query: 'ContosoRentQuery', fields, label: '@ContosoExt:View',
    })).toContain('<Label>@ContosoExt:View</Label>');
  });

  it('documents the label, and what dataSource really defaults to', () => {
    const spec = renderCreatePropertySpec('view');
    expect(spec).toContain('label?');
    expect(spec).toContain('root data source');
  });
});

describe('create query / view — an entry that names no field', () => {
  it.each([
    ['query', 'ContosoRentQuery', { dataSource: 'CustTable', fields: [{}] }, 'properties.fields[0]'],
    ['query', 'ContosoRentQuery', { dataSource: 'CustTable', ranges: [{ value: 'All' }] }, 'properties.ranges[0]'],
    ['view', 'ContosoRentView', { query: 'ContosoRentQuery', fields: [{}] }, 'properties.fields[0]'],
  ])('refuses the %s create and writes nothing', async (objectType, name, properties, where) => {
    const r = await createInContoso(objectType, name, properties);
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain(`${where} =`);
    expect(r.content[0].text).toContain('names no field');
    expect(files.size).toBe(0);
  });
});


describe('create form with no dataSource and no table of that name', () => {
  it.each([
    ['the XML writer', undefined],
    ['the bridge', { bridge: { isReady: true, metadataAvailable: true, createObject: vi.fn() } }],
  ])('is refused before %s runs', async (_writer, context) => {
    const r = await handleCreateD365File(req({
      objectType: 'form', objectName: 'ContosoNothing', modelName: 'Contoso', packageName: 'Contoso',
      packagePath: 'K:\\PackagesLocalDirectory', addToProject: false, properties: { pattern: 'SimpleList' },
    }), context as any);
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain('needs a table');
    expect(files.size).toBe(0);
    if (context) expect(context.bridge.createObject).not.toHaveBeenCalled();
  });
});

describe('create form with a pattern and a connected bridge', () => {
  const create = (properties: Record<string, unknown>, bridge: unknown) =>
    handleCreateD365File(req({
      objectType: 'form', objectName: 'ContosoRentForm', modelName: 'Contoso', packageName: 'Contoso',
      packagePath: 'K:\\PackagesLocalDirectory', addToProject: false, properties,
    }), { bridge } as any);

  it('writes the pattern itself instead of handing the create to the bridge', async () => {
    const bridge = { isReady: true, metadataAvailable: true, createObject: vi.fn() };
    const r = await create({ pattern: 'DropDialog', helpText: 'x' }, bridge);
    expect(r.isError).toBeFalsy();
    expect(bridge.createObject).not.toHaveBeenCalled();
    expect([...files.values()].join()).toContain('<Pattern xmlns="">DropDialog</Pattern>');
    expect(r.content[0].text).toContain('Not applied: helpText');
  });

  it('writes sourceCode itself instead of handing the create to the bridge', async () => {
    const bridge = { isReady: true, metadataAvailable: true, createObject: vi.fn() };
    const sourceCode = '[Form]\npublic class ContosoRentForm extends FormRun\n{\n}\npublic void run()\n{\n    super();\n}';
    const r = await handleCreateD365File(req({
      objectType: 'form', objectName: 'ContosoRentForm', modelName: 'Contoso', packageName: 'Contoso',
      packagePath: 'K:\\PackagesLocalDirectory', addToProject: false, properties: { dataSource: 'CustTable' }, sourceCode,
    }), { bridge } as any);
    expect(r.isError).toBeFalsy();
    expect(bridge.createObject).not.toHaveBeenCalled();
    expect([...files.values()].join()).toContain('<Name>run</Name>');
  });

  it('refuses an unknown pattern', async () => {
    const bridge = { isReady: true, metadataAvailable: true, createObject: vi.fn() };
    const r = await create({ pattern: 'ContosoNonsense', dataSource: 'CustTable' }, bridge);
    expect(r.isError).toBe(true);
    expect(files.size).toBe(0);
    expect(bridge.createObject).not.toHaveBeenCalled();
  });
});
