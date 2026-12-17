/**
 * add-field / modify-field on a DATA-ENTITY-EXTENSION edit the file in place.
 *
 * The bridge re-serialises the whole extension, which dropped an existing field's <Label> and
 * changed the BOM and indentation of other elements. Both operations now insert or replace
 * only the element they own, so the rest of the file stays byte for byte as it was.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { modifyD365FileTool } from '../../src/tools/write/modifyD365File';
import type { XppServerContext } from '../../src/types/context';
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';

const { mockBridgeAddField, mockBridgeModifyField } = vi.hoisted(() => ({ mockBridgeAddField: vi.fn(), mockBridgeModifyField: vi.fn() }));

vi.mock('../../src/bridge/bridgeAdapter', async (orig) => {
  const actual = await orig<typeof import('../../src/bridge/bridgeAdapter')>();
  return {
    ...actual,
    bridgeAddField: mockBridgeAddField,
    bridgeModifyField: mockBridgeModifyField,
    bridgeRefreshProvider: vi.fn(async () => ({ success: true, elapsedMs: 1 })),
    bridgeValidateAfterWrite: vi.fn(async () => null),
  };
});
const { fixture, mockWriteFile } = vi.hoisted(() => ({
  fixture: { xml: '' },
  mockWriteFile: vi.fn(async (..._args: any[]) => {}),
}));

vi.mock('fs/promises', () => ({
  readFile: vi.fn(async (p: string) => {
    if (typeof p === 'string' && p.endsWith('.xml')) return fixture.xml;
    throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
  }),
  writeFile: mockWriteFile,
  mkdir: vi.fn(async () => {}),
  access: vi.fn(async () => {}),
  stat: vi.fn(async () => ({ isFile: () => true, isDirectory: () => false, size: 100 })),
  readdir: vi.fn(async () => []),
  copyFile: vi.fn(async () => {}),
  rename: vi.fn(async () => {}),
  rm: vi.fn(async () => {}),
}));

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

const buildContext = (): XppServerContext => {
  const stmt = { all: vi.fn(() => []), get: vi.fn(() => undefined), run: vi.fn() };
  return {
    symbolIndex: {
      searchSymbols: vi.fn(() => []),
      getSymbolByName: vi.fn(() => undefined),
      getCustomModels: vi.fn(() => ['MyModel']),
      db: { prepare: vi.fn((..._args: any[]) => stmt) },
      getReadDb: vi.fn(function (this: any) { return this.db; }),
    } as any,
    parser: {} as any,
    workspaceScanner: {} as any,
    hybridSearch: {} as any,
    bridge: { isReady: true, metadataAvailable: true } as any,
  };
};

const textOf = (r: any): string => r.content.map((c: any) => c.text).join('\n');

const EXT_FILE_PATH = 'K:\\PackagesLocalDirectory\\MyPackage\\MyModel\\AxDataEntityViewExtension\\SomeEntity.MyExtension.xml';
const BOM = '\uFEFF';

/** An extension that already holds a labelled field, written the way Visual Studio does: BOM + CRLF. */
const EXTENSION_XML = BOM + [
  '<?xml version="1.0" encoding="utf-8"?>',
  '<AxDataEntityViewExtension xmlns:i="http://www.w3.org/2001/XMLSchema-instance">',
  '\t<Name>SomeEntity.MyExtension</Name>',
  '\t<FieldGroupExtensions />',
  '\t<Fields>',
  '\t\t<AxDataEntityViewField xmlns=""',
  '\t\t\ti:type="AxDataEntityViewMappedField">',
  '\t\t\t<Name>ExistingField</Name>',
  '\t\t\t<Label>@SomeModel:SomeLabel</Label>',
  '\t\t\t<DataField>ExistingField</DataField>',
  '\t\t\t<DataSource>SomeTable</DataSource>',
  '\t\t</AxDataEntityViewField>',
  '\t</Fields>',
  '\t<Keys />',
  '\t<Mappings />',
  '</AxDataEntityViewExtension>',
].join('\r\n');

const call = (operation: string, params: Record<string, unknown>): CallToolRequest => ({
  method: 'tools/call',
  params: {
    name: 'modify_d365fo_file',
    arguments: {
      objectType: 'data-entity-extension', objectName: 'SomeEntity.MyExtension', operation,
      filePath: EXT_FILE_PATH, ...params,
    },
  },
});

const writtenXml = (): string | undefined =>
  mockWriteFile.mock.calls.find(
    (c: any[]) => typeof c[1] === 'string' && c[1].includes('<AxDataEntityViewExtension'),
  )?.[1] as string | undefined;

beforeEach(() => {
  fixture.xml = EXTENSION_XML;
  mockWriteFile.mockClear();
  mockBridgeAddField.mockReset();
  mockBridgeModifyField.mockReset();
});

describe('add-field on a data-entity-extension', () => {
  it('inserts the new field and leaves every other byte alone, BOM and CRLF included', async () => {
    const r = await modifyD365FileTool(
      call('add-field', { fieldName: 'NewField', dataField: 'NewField', dataSource: 'SomeTable', fieldLabel: '@SomeModel:NewLabel' }),
      buildContext());

    expect(r.isError, textOf(r)).toBeFalsy();
    expect(mockBridgeAddField).not.toHaveBeenCalled();
    const xml = writtenXml()!;
    const cut = EXTENSION_XML.indexOf('\t</Fields>');
    expect(xml.slice(0, cut)).toBe(EXTENSION_XML.slice(0, cut));          // existing field, label, BOM untouched
    expect(xml.endsWith(EXTENSION_XML.slice(cut))).toBe(true);            // everything after <Fields> untouched
    expect(xml.charCodeAt(0)).toBe(0xFEFF);
    expect(xml).not.toMatch(/[^\r]\n/);                                   // no bare LF introduced
    const inserted = xml.slice(cut, xml.length - (EXTENSION_XML.length - cut));
    expect(inserted).toMatch(/<Name>NewField<\/Name>\s*<Label>@SomeModel:NewLabel<\/Label>\s*<DataField>NewField<\/DataField>\s*<DataSource>SomeTable<\/DataSource>/);
    expect(xml).toContain('<Label>@SomeModel:SomeLabel</Label>');
  });

  it('keeps LF files LF and BOM-less files BOM-less', async () => {
    fixture.xml = EXTENSION_XML.replace(BOM, '').replace(/\r\n/g, '\n');
    await modifyD365FileTool(
      call('add-field', { fieldName: 'NewField', dataField: 'NewField', dataSource: 'SomeTable' }), buildContext());
    const xml = writtenXml()!;
    expect(xml.charCodeAt(0)).not.toBe(0xFEFF);
    expect(xml).not.toContain('\r');
  });

  it('skips a field that is already there without writing', async () => {
    const r = await modifyD365FileTool(
      call('add-field', { fieldName: 'ExistingField', dataField: 'ExistingField', dataSource: 'SomeTable' }), buildContext());
    expect(r.isError, textOf(r)).toBeFalsy();
    expect(textOf(r)).toContain('already present');
    expect(writtenXml()).toBeUndefined();
  });
});

describe('modify-field on a data-entity-extension', () => {
  it('replaces an existing label in place and touches nothing else', async () => {
    const r = await modifyD365FileTool(
      call('modify-field', { fieldName: 'ExistingField', fieldLabel: '@SomeModel:Changed' }), buildContext());

    expect(r.isError, textOf(r)).toBeFalsy();
    expect(mockBridgeModifyField).not.toHaveBeenCalled();
    expect(writtenXml()).toBe(EXTENSION_XML.replace('@SomeModel:SomeLabel', '@SomeModel:Changed'));
  });

  it('inserts a missing HelpText before the Label, in serializer order', async () => {
    await modifyD365FileTool(
      call('modify-field', { fieldName: 'ExistingField', fieldHelpText: '@SomeModel:SomeHelp' }), buildContext());
    expect(writtenXml()).toMatch(
      /<Name>ExistingField<\/Name>\r\n\t\t\t<HelpText>@SomeModel:SomeHelp<\/HelpText>\r\n\t\t\t<Label>@SomeModel:SomeLabel<\/Label>\r\n\t\t\t<DataField>/);
  });

  it('inserts Mandatory after the Label', async () => {
    await modifyD365FileTool(call('modify-field', { fieldName: 'ExistingField', fieldMandatory: true }), buildContext());
    expect(writtenXml()).toMatch(/<Label>@SomeModel:SomeLabel<\/Label>\r\n\t\t\t<Mandatory>Yes<\/Mandatory>\r\n\t\t\t<DataField>/);
  });

  it('says so when the extension has no such field', async () => {
    const r = await modifyD365FileTool(call('modify-field', { fieldName: 'Nope', fieldLabel: '@SomeModel:X' }), buildContext());
    expect(r.isError).toBe(true);
    expect(textOf(r)).toContain("no field 'Nope'");
    expect(writtenXml()).toBeUndefined();
  });

  it('refuses what it cannot do, naming it', async () => {
    const r = await modifyD365FileTool(
      call('modify-field', { fieldName: 'ExistingField', fieldLabel: '@SomeModel:X', fieldType: 'SomeEdt' }), buildContext());
    expect(r.isError).toBe(true);
    expect(textOf(r)).toContain('fieldType');
    expect(textOf(r)).toContain('not supported');
    expect(writtenXml()).toBeUndefined();
  });
});

describe('review follow-ups', () => {
  it('add-field keeps fieldMandatory on the direct path', async () => {
    await modifyD365FileTool(
      call('add-field', { fieldName: 'NewField', dataField: 'NewField', dataSource: 'SomeTable', fieldMandatory: true }), buildContext());
    expect(writtenXml()).toMatch(/<Name>NewField<\/Name>\r\n\t\t\t<Mandatory>Yes<\/Mandatory>\r\n\t\t\t<DataField>NewField/);
  });

  it('indents the inserted element like its siblings', async () => {
    await modifyD365FileTool(call('add-field', { fieldName: 'NewField', dataField: 'NewField', dataSource: 'SomeTable' }), buildContext());
    expect(writtenXml()).toMatch(/\r\n\t\t<AxDataEntityViewField xmlns=""\r\n\t\t\ti:type="AxDataEntityViewMappedField">\r\n\t\t\t<Name>NewField/);
  });

  it('treats a differently-cased field name as the same field', async () => {
    const add = await modifyD365FileTool(
      call('add-field', { fieldName: 'existingfield', dataField: 'ExistingField', dataSource: 'SomeTable' }), buildContext());
    expect(add.isError, textOf(add)).toBeFalsy();
    expect(writtenXml()).toBeUndefined();

    const mod = await modifyD365FileTool(call('modify-field', { fieldName: 'existingfield', fieldLabel: '@SomeModel:Changed' }), buildContext());
    expect(mod.isError, textOf(mod)).toBeFalsy();
    expect(writtenXml()).toContain('@SomeModel:Changed');
  });

  it('marks an idempotent add as skipped, so tags are not applied to the existing field', async () => {
    const r = await modifyD365FileTool(
      call('add-field', { fieldName: 'ExistingField', dataField: 'ExistingField', dataSource: 'SomeTable', tags: 'SomeTag' }), buildContext());
    expect(r.isError, textOf(r)).toBeFalsy();
    expect(writtenXml()).toBeUndefined();
  });

  it('says so when the field group cannot be registered', async () => {
    fixture.xml = EXTENSION_XML.replace('\t<FieldGroupExtensions />\r\n', '');
    const r = await modifyD365FileTool(
      call('add-field', { fieldName: 'NewField', dataField: 'NewField', dataSource: 'SomeTable', fieldGroupName: 'AutoReport' }), buildContext());
    expect(r.isError, textOf(r)).toBeFalsy();
    expect(textOf(r)).toContain("NOT registered in field group 'AutoReport'");
  });

  it('replaces an empty <Label /> instead of adding a second one', async () => {
    fixture.xml = EXTENSION_XML.replace('<Label>@SomeModel:SomeLabel</Label>', '<Label />');
    await modifyD365FileTool(call('modify-field', { fieldName: 'ExistingField', fieldLabel: '@SomeModel:New' }), buildContext());
    const xml = writtenXml()!;
    expect(xml).toContain('<Label>@SomeModel:New</Label>');
    expect(xml).not.toContain('<Label />');
  });

  it('puts a new Label BEFORE the Tags element (the metamodel serializes Label, Mandatory, …, Tags, then the binding)', async () => {
    fixture.xml = EXTENSION_XML.replace('\t\t\t<Name>ExistingField</Name>\r\n\t\t\t<Label>@SomeModel:SomeLabel</Label>\r\n',
      '\t\t\t<Name>ExistingField</Name>\r\n\t\t\t<Tags>SomeTag</Tags>\r\n');
    await modifyD365FileTool(call('modify-field', { fieldName: 'ExistingField', fieldLabel: '@SomeModel:New' }), buildContext());
    expect(writtenXml()).toMatch(/<Name>ExistingField<\/Name>\r\n\t\t\t<Label>@SomeModel:New<\/Label>\r\n\t\t\t<Tags>SomeTag<\/Tags>/);
  });

  it('keeps BOM and CRLF when tags are applied in the same call', async () => {
    await modifyD365FileTool(
      call('modify-field', { fieldName: 'ExistingField', fieldLabel: '@SomeModel:New', tags: 'SomeTag' }), buildContext());
    const last = [...mockWriteFile.mock.calls].reverse()
      .find((c: any[]) => typeof c[1] === 'string' && c[1].includes('<AxDataEntityViewExtension'))?.[1] as string;
    expect(last.charCodeAt(0)).toBe(0xFEFF);
    expect(last).not.toMatch(/[^\r]\n/);
  });

  it('returns a clean result instead of throwing when the file is missing', async () => {
    fixture.xml = '';
    const r = await modifyD365FileTool(call('modify-field', { fieldName: 'ExistingField', fieldLabel: '@SomeModel:New' }), buildContext());
    expect(textOf(r)).not.toContain('ENOENT');
  });
});
