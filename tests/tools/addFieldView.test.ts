/**
 * add-field on a VIEW writes an AxViewFieldBound — a field of one of the view's data
 * sources, with no EDT of its own.
 *
 * Views used to fall through to the table path: dataField + dataSource (the natural
 * guess — it is the data-entity shape) were refused as "data-entity only", and
 * fieldType reached the bridge, whose AddField resolves tables and table extensions
 * only ("Table or table-extension 'X' not found", misread as a same-session problem).
 *
 * Shape from the 2,987 shipped views: 25,946 of 28,493 bound fields are exactly
 * Name, DataField, DataSource; an optional Label sits between Name and DataField.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { modifyD365FileTool } from '../../src/tools/write/modifyD365File';
import type { XppServerContext } from '../../src/types/context';
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';

const { mockBridgeAddField } = vi.hoisted(() => ({ mockBridgeAddField: vi.fn() }));

vi.mock('../../src/bridge/bridgeAdapter', async (orig) => {
  const actual = await orig<typeof import('../../src/bridge/bridgeAdapter')>();
  return {
    ...actual,
    bridgeAddField: mockBridgeAddField,
    bridgeRefreshProvider: vi.fn(async () => ({ success: true, elapsedMs: 1 })),
    bridgeValidateAfterWrite: vi.fn(async () => null),
  };
});

/** A view over embedded data sources, the shape of every shipped view with ViewMetadata. */
const EMBEDDED_VIEW_XML = `<?xml version="1.0" encoding="utf-8"?>
<AxView xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
\t<Name>CRItemFieldsView</Name>
\t<SourceCode>
\t\t<Methods xmlns="" />
\t</SourceCode>
\t<FieldGroups>
\t\t<AxTableFieldGroup>
\t\t\t<Name>AutoReport</Name>
\t\t\t<Fields />
\t\t</AxTableFieldGroup>
\t</FieldGroups>
\t<Fields>
\t\t<AxViewField xmlns=""
\t\t\ti:type="AxViewFieldBound">
\t\t\t<Name>ItemId</Name>
\t\t\t<DataField>ItemId</DataField>
\t\t\t<DataSource>InventTable</DataSource>
\t\t</AxViewField>
\t</Fields>
\t<Indexes />
\t<Mappings />
\t<Relations />
\t<StateMachines />
\t<ViewMetadata>
\t\t<Name>Metadata</Name>
\t\t<SourceCode>
\t\t\t<Methods />
\t\t</SourceCode>
\t\t<DataSources>
\t\t\t<AxQuerySimpleRootDataSource>
\t\t\t\t<Name>InventTable</Name>
\t\t\t\t<Table>InventTable</Table>
\t\t\t\t<DataSources>
\t\t\t\t\t<AxQuerySimpleEmbeddedDataSource>
\t\t\t\t\t\t<Name>EcoResProductTranslation</Name>
\t\t\t\t\t\t<Table>EcoResProductTranslation</Table>
\t\t\t\t\t\t<DataSources />
\t\t\t\t\t</AxQuerySimpleEmbeddedDataSource>
\t\t\t\t</DataSources>
\t\t\t</AxQuerySimpleRootDataSource>
\t\t</DataSources>
\t</ViewMetadata>
</AxView>`;

/** What create writes for a view with no fields yet. */
const EMPTY_VIEW_XML = `<?xml version="1.0" encoding="utf-8"?>
<AxView xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
\t<Name>CRItemFieldsView</Name>
\t<Label>CRItemFieldsView</Label>
\t<Fields />
\t<Mappings />
\t<ViewMetadata />
</AxView>`;

/** A view built on an AxQuery: its data sources live in the query, not here. */
const QUERY_VIEW_XML = `<?xml version="1.0" encoding="utf-8"?>
<AxView xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
\t<Name>CRItemFieldsView</Name>
\t<Query>CRItemQuery</Query>
\t<Fields />
\t<Mappings />
\t<ViewMetadata />
</AxView>`;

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

const VIEW_FILE_PATH = 'K:\\PackagesLocalDirectory\\MyPackage\\MyModel\\AxView\\CRItemFieldsView.xml';

const addField = (params: Record<string, unknown>): CallToolRequest => ({
  method: 'tools/call',
  params: {
    name: 'modify_d365fo_file',
    arguments: {
      objectType: 'view', objectName: 'CRItemFieldsView', operation: 'add-field',
      filePath: VIEW_FILE_PATH, fieldName: 'ProductName', ...params,
    },
  },
});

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

/** The view XML the write landed (writeFileAtomic writes a temp sibling, then renames). */
const writtenXml = (): string | undefined =>
  mockWriteFile.mock.calls.find(
    (c: any[]) => typeof c[1] === 'string' && c[1].includes('<AxView'),
  )?.[1] as string | undefined;

/** The <AxViewField> element named `name` in `xml`. */
const viewField = (xml: string, name: string): string | undefined =>
  new RegExp(`<AxViewField xmlns=""\\s+i:type="AxViewFieldBound">\\s*<Name>${name}</Name>[\\s\\S]*?</AxViewField>`)
    .exec(xml)?.[0];

beforeEach(() => {
  fixture.xml = EMBEDDED_VIEW_XML;
  mockWriteFile.mockClear();
  mockBridgeAddField.mockReset();
});

describe('add-field on a view', () => {
  it('writes an AxViewFieldBound into the view\'s own <Fields>, without the bridge', async () => {
    const r = await modifyD365FileTool(
      addField({ dataField: 'Name', dataSource: 'EcoResProductTranslation' }), buildContext());

    expect(r.isError, textOf(r)).toBeFalsy();
    expect(mockBridgeAddField).not.toHaveBeenCalled();
    const xml = writtenXml()!;
    const field = viewField(xml, 'ProductName')!;
    expect(field).toMatch(/<Name>ProductName<\/Name>\s*<DataField>Name<\/DataField>\s*<DataSource>EcoResProductTranslation<\/DataSource>/);
    // Appended after the existing field, in the top-level <Fields> — not in the
    // field group's nested one, which comes first in the file.
    expect(xml.indexOf('<Name>ItemId</Name>')).toBeLessThan(xml.indexOf('<Name>ProductName</Name>'));
    expect(xml).toMatch(/<AxTableFieldGroup>\s*<Name>AutoReport<\/Name>\s*<Fields \/>/);
    expect(textOf(r)).not.toContain('IMetadataProvider');
  });

  it('puts a label between Name and the binding, as shipped views do', async () => {
    await modifyD365FileTool(
      addField({ dataField: 'Name', dataSource: 'EcoResProductTranslation', fieldLabel: '@SYS7399' }), buildContext());

    expect(viewField(writtenXml()!, 'ProductName'))
      .toMatch(/<Name>ProductName<\/Name>\s*<Label>@SYS7399<\/Label>\s*<DataField>Name<\/DataField>/);
  });

  it('defaults dataField to fieldName', async () => {
    await modifyD365FileTool(addField({ fieldName: 'Name', dataSource: 'EcoResProductTranslation' }), buildContext());
    expect(viewField(writtenXml()!, 'Name')).toContain('<DataField>Name</DataField>');
  });

  it('takes the data source\'s declared casing', async () => {
    await modifyD365FileTool(addField({ dataField: 'Name', dataSource: 'ecoresproducttranslation' }), buildContext());
    expect(viewField(writtenXml()!, 'ProductName')).toContain('<DataSource>EcoResProductTranslation</DataSource>');
  });

  it('refuses a data source the view does not declare, naming the ones it does', async () => {
    const r = await modifyD365FileTool(addField({ dataField: 'Name', dataSource: 'EcoResProduct' }), buildContext());

    expect(r.isError).toBe(true);
    expect(textOf(r)).toContain('InventTable, EcoResProductTranslation');
    expect(writtenXml()).toBeUndefined();
  });

  it('refuses fieldType, with the view contract instead of the table one', async () => {
    const r = await modifyD365FileTool(addField({ fieldType: 'Name' }), buildContext());

    expect(r.isError).toBe(true);
    expect(textOf(r)).toContain('add-field on a view needs dataSource');
    expect(textOf(r)).toContain('fieldType/fieldEnumType do not apply to a view field');
    expect(mockBridgeAddField).not.toHaveBeenCalled();
    expect(writtenXml()).toBeUndefined();
  });

  it('skips an identical field and refuses a same-named one bound elsewhere', async () => {
    const same = await modifyD365FileTool(
      addField({ fieldName: 'ItemId', dataField: 'ItemId', dataSource: 'InventTable' }), buildContext());
    expect(same.isError).toBeFalsy();
    expect(textOf(same)).toContain('SKIPPED');

    const clash = await modifyD365FileTool(
      addField({ fieldName: 'ItemId', dataField: 'Name', dataSource: 'EcoResProductTranslation' }), buildContext());
    expect(clash.isError).toBe(true);
    expect(textOf(clash)).toContain('different binding');
    expect(writtenXml()).toBeUndefined();
  });

  it('expands an empty <Fields />', async () => {
    fixture.xml = EMPTY_VIEW_XML;
    const r = await modifyD365FileTool(addField({ dataField: 'Name', dataSource: 'EcoResProductTranslation' }), buildContext());

    expect(r.isError, textOf(r)).toBeFalsy();
    expect(writtenXml()).toMatch(/<Fields>\s*<AxViewField xmlns=""\s+i:type="AxViewFieldBound">\s*<Name>ProductName<\/Name>/);
  });

  it('writes on a query-based view and says the data source was not checked', async () => {
    fixture.xml = QUERY_VIEW_XML;
    const r = await modifyD365FileTool(addField({ dataField: 'Name', dataSource: 'InventTable' }), buildContext());

    expect(r.isError, textOf(r)).toBeFalsy();
    expect(viewField(writtenXml()!, 'ProductName')).toContain('<DataSource>InventTable</DataSource>');
    expect(textOf(r)).toContain('was not checked here');
  });
});

/** A view that already carries a static method to compute from. */
const VIEW_WITH_METHOD_XML = EMBEDDED_VIEW_XML.replace(
  '<Methods xmlns="" />',
  `<Methods xmlns="">
\t\t\t<Method>
\t\t\t\t<Name>getDefaultStringValue</Name>
\t\t\t\t<Source><![CDATA[
    private static str getDefaultStringValue()
    {
        return '';
    }
]]></Source>
\t\t\t</Method>
\t\t</Methods>`,
);

const computedField = (xml: string, name: string): string | undefined =>
  new RegExp(`<AxViewField xmlns=""\\s+i:type="AxViewFieldComputed\\w+">\\s*<Name>${name}</Name>[\\s\\S]*?</AxViewField>`)
    .exec(xml)?.[0];

describe('add-field on a view: computed field', () => {
  const computed = (params: Record<string, unknown> = {}) => addField({
    fieldName: 'SomeInventJournalName', fieldType: 'InventJournalNameId',
    fieldBaseType: 'String', computedFieldMethod: 'getDefaultStringValue', ...params,
  });

  it('writes an AxViewFieldComputedString with ViewMethod, in serializer order, without dataSource', async () => {
    fixture.xml = VIEW_WITH_METHOD_XML;
    const r = await modifyD365FileTool(computed(), buildContext());

    expect(r.isError, textOf(r)).toBeFalsy();
    const xml = writtenXml()!;
    expect(xml).toMatch(/i:type="AxViewFieldComputedString">\s*<Name>SomeInventJournalName<\/Name>\s*<ExtendedDataType>InventJournalNameId<\/ExtendedDataType>\s*<ViewMethod>getDefaultStringValue<\/ViewMethod>/);
    expect(xml.indexOf('<Name>ItemId</Name>')).toBeLessThan(xml.indexOf('<Name>SomeInventJournalName</Name>'));
    expect(xml).toMatch(/<AxTableFieldGroup>\s*<Name>AutoReport<\/Name>\s*<Fields \/>/);
    expect(mockBridgeAddField).not.toHaveBeenCalled();
  });

  it('puts Label and HelpText before the EDT', async () => {
    fixture.xml = VIEW_WITH_METHOD_XML;
    await modifyD365FileTool(computed({ fieldLabel: '@SYS7399', fieldHelpText: '@SYS7400' }), buildContext());
    expect(computedField(writtenXml()!, 'SomeInventJournalName'))
      .toMatch(/<Name>[^<]+<\/Name>\s*<HelpText>@SYS7400<\/HelpText>\s*<Label>@SYS7399<\/Label>\s*<ExtendedDataType>/);
  });

  it('picks the element from the base type', async () => {
    fixture.xml = VIEW_WITH_METHOD_XML;
    await modifyD365FileTool(
      addField({ fieldName: 'Qty', fieldBaseType: 'Integer', computedFieldMethod: 'getDefaultStringValue' }), buildContext());
    expect(writtenXml()).toContain('i:type="AxViewFieldComputedInt"');
  });

  it('adds the method from sourceCode when the view lacks it', async () => {
    const r = await modifyD365FileTool(
      computed({ sourceCode: 'private static str getDefaultStringValue()\n{\n    return "";\n}' }), buildContext());

    expect(r.isError, textOf(r)).toBeFalsy();
    const xml = writtenXml()!;
    expect(xml).toContain('<Name>getDefaultStringValue</Name>');
    expect(xml).toContain('<ViewMethod>getDefaultStringValue</ViewMethod>');
  });

  it('refuses a method the view does not have', async () => {
    const r = await modifyD365FileTool(computed(), buildContext());

    expect(r.isError).toBe(true);
    expect(textOf(r)).toContain("no method 'getDefaultStringValue'");
    expect(writtenXml()).toBeUndefined();
  });

  it('refuses a type it cannot tell', async () => {
    fixture.xml = VIEW_WITH_METHOD_XML;
    const r = await modifyD365FileTool(
      addField({ fieldName: 'X', computedFieldMethod: 'getDefaultStringValue' }), buildContext());
    expect(r.isError).toBe(true);
    expect(textOf(r)).toContain('cannot tell the type');
    expect(writtenXml()).toBeUndefined();
  });

  it('refuses a mix with a bound-field binding', async () => {
    fixture.xml = VIEW_WITH_METHOD_XML;
    const r = await modifyD365FileTool(computed({ dataSource: 'InventTable' }), buildContext());
    expect(r.isError).toBe(true);
    expect(textOf(r)).toContain('cannot be combined with dataField/dataSource');
    expect(writtenXml()).toBeUndefined();
  });

  it('is idempotent, and refuses a same-named field that is something else', async () => {
    fixture.xml = VIEW_WITH_METHOD_XML;
    const first = await modifyD365FileTool(computed(), buildContext());
    fixture.xml = writtenXml()!;
    mockWriteFile.mockClear();

    const again = await modifyD365FileTool(computed(), buildContext());
    expect(again.isError).toBeFalsy();
    expect(textOf(again)).toContain('SKIPPED');
    expect(first.isError).toBeFalsy();

    const clash = await modifyD365FileTool(computed({ fieldName: 'ItemId' }), buildContext());
    expect(clash.isError).toBe(true);
    expect(writtenXml()).toBeUndefined();
  });

  it('expands an empty <Fields /> and creates <SourceCode> on a view as create writes it', async () => {
    fixture.xml = EMPTY_VIEW_XML;
    const r = await modifyD365FileTool(
      computed({ sourceCode: 'private static str getDefaultStringValue()\n{\n    return "";\n}' }), buildContext());
    expect(r.isError, textOf(r)).toBeFalsy();
    const xml = writtenXml()!;
    expect(xml).toMatch(/<Name>CRItemFieldsView<\/Name>\s*<SourceCode>\s*<Methods[^>]*>\s*<Method>/);
    expect(xml).toMatch(/<Fields>\s*<AxViewField xmlns=""\s+i:type="AxViewFieldComputedString">/);
  });

  it('writes ViewMethod before EnumType for an enum field, and needs fieldEnumType', async () => {
    fixture.xml = VIEW_WITH_METHOD_XML;
    const ok = await modifyD365FileTool(
      addField({ fieldName: 'Flag', fieldEnumType: 'NoYes', computedFieldMethod: 'getDefaultStringValue' }), buildContext());
    expect(ok.isError, textOf(ok)).toBeFalsy();
    expect(computedField(writtenXml()!, 'Flag'))
      .toMatch(/i:type="AxViewFieldComputedEnum">\s*<Name>Flag<\/Name>\s*<ViewMethod>getDefaultStringValue<\/ViewMethod>\s*<EnumType>NoYes<\/EnumType>/);
    mockWriteFile.mockClear();

    const bad = await modifyD365FileTool(
      addField({ fieldName: 'Flag', fieldBaseType: 'Enum', computedFieldMethod: 'getDefaultStringValue' }), buildContext());
    expect(bad.isError).toBe(true);
    expect(textOf(bad)).toContain('needs fieldEnumType');
  });

  it('refuses sourceCode that does not declare the named static method', async () => {
    fixture.xml = VIEW_WITH_METHOD_XML;
    const other = await modifyD365FileTool(
      computed({ sourceCode: 'private static str somethingElse()\n{\n    return "";\n}' }), buildContext());
    expect(other.isError).toBe(true);
    expect(textOf(other)).toContain("static method named 'getDefaultStringValue'");

    const nonStatic = await modifyD365FileTool(
      computed({ sourceCode: 'private str getDefaultStringValue()\n{\n    return "";\n}' }), buildContext());
    expect(nonStatic.isError).toBe(true);
    expect(writtenXml()).toBeUndefined();
  });

  it('says when sourceCode replaced an existing method', async () => {
    fixture.xml = VIEW_WITH_METHOD_XML;
    const r = await modifyD365FileTool(
      computed({ sourceCode: 'private static str getDefaultStringValue()\n{\n    return "x";\n}' }), buildContext());
    expect(r.isError, textOf(r)).toBeFalsy();
    expect(textOf(r)).toContain('was replaced by sourceCode');
  });

  it('writes StringSize after ViewMethod for a String field without an EDT, and refuses it elsewhere', async () => {
    fixture.xml = VIEW_WITH_METHOD_XML;
    await modifyD365FileTool(addField({
      fieldName: 'Code', fieldBaseType: 'String', fieldStringSize: '10', computedFieldMethod: 'getDefaultStringValue',
    }), buildContext());
    expect(computedField(writtenXml()!, 'Code'))
      .toMatch(/<ViewMethod>getDefaultStringValue<\/ViewMethod>\s*<StringSize>10<\/StringSize>/);
    mockWriteFile.mockClear();

    const bad = await modifyD365FileTool(addField({
      fieldName: 'Qty', fieldBaseType: 'Integer', fieldStringSize: '10', computedFieldMethod: 'getDefaultStringValue',
    }), buildContext());
    expect(bad.isError).toBe(true);
    expect(textOf(bad)).toContain('applies to String fields only');
  });

  it('does not skip a re-run whose EDT differs', async () => {
    fixture.xml = VIEW_WITH_METHOD_XML;
    await modifyD365FileTool(computed(), buildContext());
    fixture.xml = writtenXml()!;
    mockWriteFile.mockClear();

    const r = await modifyD365FileTool(computed({ fieldType: 'ItemId' }), buildContext());
    expect(r.isError).toBe(true);
    expect(textOf(r)).toContain('differs from this computed field');
  });

  it.each(['Time', 'Guid', 'Container'])('refuses %s: a view has no such computed field', async (t) => {
    fixture.xml = VIEW_WITH_METHOD_XML;
    const r = await modifyD365FileTool(
      addField({ fieldName: 'X', fieldBaseType: t, computedFieldMethod: 'getDefaultStringValue' }), buildContext());
    expect(r.isError).toBe(true);
    expect(textOf(r)).toContain('has no computed');
    expect(writtenXml()).toBeUndefined();
  });
});
