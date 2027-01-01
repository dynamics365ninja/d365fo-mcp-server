/**
 * Code Generation Tools Tests
 * Covers: generate_code, code_completion, generate_d365fo_xml,
 *         generate_smart_table, generate_smart_form, suggest_edt,
 *         analyze_code_patterns, suggest_method_implementation,
 *         analyze_class_completeness, get_api_usage_patterns,
 *         get_table_patterns, get_form_patterns
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { codeGenTool } from '../../src/tools/smart/codeGen';
import { completionTool } from '../../src/tools/readers/completion';
import { handleGenerateD365Xml, XmlTemplateGenerator as generateGenerator } from '../../src/tools/xml/generateD365Xml';
import { XmlTemplateGenerator, XmlTemplateGenerator as createGenerator } from '../../src/tools/write/createD365File';
import { handleGenerateSmartTable, selectUnbuildableEdts } from '../../src/tools/smart/generateSmartTable';
import { handleGenerateSmartForm } from '../../src/tools/smart/generateSmartForm';
import { handleSuggestEdt } from '../../src/tools/smart/suggestEdt';
import { analyzeCodePatternsTool } from '../../src/tools/knowledge/analyzePatterns';
import { suggestMethodImplementationTool } from '../../src/tools/smart/suggestImplementation';
import { analyzeClassCompletenessTool } from '../../src/tools/analysis/analyzeCompleteness';
import { XppSymbolIndex } from '../../src/metadata/symbolIndex';
import { getApiUsagePatternsTool } from '../../src/tools/knowledge/apiUsagePatterns';
import { handleGetTablePatterns } from '../../src/tools/knowledge/getTablePatterns';
import { handleGetFormPatterns } from '../../src/tools/knowledge/getFormPatterns';
import type { XppServerContext } from '../../src/types/context';
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';

// ─── Helpers ────────────────────────────────────────────────────────────────

const req = (name: string, args: Record<string, unknown> = {}): CallToolRequest => ({
  method: 'tools/call',
  params: { name, arguments: args },
});

const makeSymbol = (overrides: Partial<any> = {}) => ({
  id: 1, name: 'TestClass', type: 'class' as const,
  parentName: undefined, signature: undefined,
  filePath: '/Classes/TestClass.xml', model: 'MyModel',
  ...overrides,
});

const buildContext = (overrides: Partial<XppServerContext> = {}): XppServerContext => ({
  symbolIndex: {
    searchSymbols: vi.fn(() => []),
    getSymbolByName: vi.fn(() => undefined),
    getClassMethods: vi.fn(() => []),
    getTableFields: vi.fn(() => []),
    searchLabels: vi.fn(() => []),
    getCustomModels: vi.fn(() => ['MyModel']),
    getAllSymbolNames: vi.fn(() => []),
    getCompletions: vi.fn(() => []),
    analyzeCodePatterns: vi.fn(() => ({ scenario: '', totalMatches: 0, patterns: [], exampleClasses: [] })),
    findSimilarMethods: vi.fn(() => []),
    suggestMissingMethods: vi.fn(() => []),
    getApiUsagePatterns: vi.fn(() => []),
    // The nocase symbol lookup (utils/symbolLookup) probes via .all() with
    // `parent_name IS NULL`; echo a hit for any name — same "every object
    // exists" behavior the old .get() echo provided.
    db: { prepare: vi.fn((sql: string) => ({
      all: vi.fn((...args: any[]) =>
        typeof sql === 'string' && sql.includes('parent_name IS NULL') && typeof args[0] === 'string'
          ? [{ name: args[0], type: 'table', model: 'MyModel', extends_class: null, file_path: null }]
          : []),
      get: vi.fn((...args: any[]) => typeof args[0] === 'string' ? { name: args[0] } : undefined),
      run: vi.fn(),
    })) },
    getReadDb: vi.fn(function(this: any) { return this.db; }),
  } as any,
  parser: {
    parseClassFile: vi.fn(async () => ({ success: false })),
    parseTableFile: vi.fn(async () => ({ success: false })),
  } as any,
  workspaceScanner: {} as any,
  hybridSearch: { searchWorkspace: vi.fn(async () => []) } as any,
  ...overrides,
});

// ─── generate_code ───────────────────────────────────────────────────────────

describe('generate_code', () => {
  it('generates a class template', async () => {
    const result = await codeGenTool(
      req('generate_code', { pattern: 'class', name: 'MyHelper', modelName: 'MyModel' }),
    );
    expect(result.isError).toBeFalsy();
    const text = result.content[0].text;
    expect(text).toContain('class');
    expect(text).toContain('MyHelper');
  });

  it('generates a runnable class template', async () => {
    const result = await codeGenTool(
      req('generate_code', { pattern: 'runnable', name: 'MyRunnable', modelName: 'MyModel' }),
    );
    expect(result.isError).toBeFalsy();
    expect(result.content[0].text).toMatch(/static void main|RunBaseBatch|runnable/i);
  });

  it('generates a SysOperation batch job (all three classes)', async () => {
    const result = await codeGenTool(
      req('generate_code', { pattern: 'sysoperation', name: 'VendPaymCalc', modelName: 'MyModel' }),
    );
    expect(result.isError).toBeFalsy();
    const text = result.content[0].text;
    expect(text).toMatch(/DataContract|Controller|Service/);
  });

  it('generates a table-extension template', async () => {
    const result = await codeGenTool(
      req('generate_code', { pattern: 'table-extension', name: 'CustTable', modelName: 'MyModel' }),
    );
    expect(result.isError).toBeFalsy();
    expect(result.content[0].text).toMatch(/ExtensionOf.*tableStr.*CustTable|CustTable.*Extension/i);
  });

  it('generates an event-handler class', async () => {
    const result = await codeGenTool(
      req('generate_code', { pattern: 'event-handler', name: 'SalesLine', modelName: 'MyModel' }),
    );
    expect(result.isError).toBeFalsy();
    expect(result.content[0].text).toMatch(/SubscribesTo|static void/);
  });

  it('ssrs-report-full controller uses the same design name as the scaffolded AxReport', async () => {
    const result = await codeGenTool(
      req('generate_code', { pattern: 'ssrs-report-full', name: 'TestRpt', modelName: 'MyModel' }),
    );
    expect(result.isError).toBeFalsy();
    const text = result.content[0].text;
    // ssrsReportStr(report, design) is compile-time checked against the AxReport design name
    expect(text).toMatch(/ssrsReportStr\(\w*TestRpt, Report\)/);
    expect(text).not.toContain(', Design)');
    // The AxReport generator's default design name — the two paths must agree
    const xml = XmlTemplateGenerator.generateAxReportXml('TestRpt');
    expect(xml).toContain('<Name>Report</Name>');
  });

  it('generates a security-privilege XML', async () => {
    const result = await codeGenTool(
      req('generate_code', { pattern: 'security-privilege', name: 'MyPrivilege', modelName: 'MyModel' }),
    );
    expect(result.isError).toBeFalsy();
    expect(result.content[0].text).toMatch(/<AxSecurityPrivilege|security.*privilege/i);
  });

  it('returns error on missing name', async () => {
    const result = await codeGenTool(req('generate_code', { pattern: 'class' }));
    expect(result.isError).toBe(true);
  });

  it('returns error on invalid pattern', async () => {
    const result = await codeGenTool(
      req('generate_code', { pattern: 'invalid-pattern', name: 'Foo', modelName: 'MyModel' }),
    );
    expect(result.isError).toBe(true);
  });

  it('rejects extension pattern when GROUNDING_ENFORCE=true and no token', async () => {
    const original = process.env.GROUNDING_ENFORCE;
    process.env.GROUNDING_ENFORCE = 'true';
    try {
      const result = await codeGenTool(
        req('generate_code', { pattern: 'table-extension', name: 'CustTable', modelName: 'MyModel' }),
      );
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toMatch(/grounding|prepare_change/i);
    } finally {
      if (original === undefined) delete process.env.GROUNDING_ENFORCE;
      else process.env.GROUNDING_ENFORCE = original;
    }
  });

  it('generates a business-event template', async () => {
    const result = await codeGenTool(
      req('generate_code', { pattern: 'business-event', name: 'OrderConfirmed', modelName: 'MyModel' }),
    );
    expect(result.isError).toBeFalsy();
    const text = result.content[0].text;
    expect(text).toMatch(/BusinessEventsBase|BusinessEventsContract/);
    // The attribute's first argument is the contract, its label ids have no '@'.
    expect(text).toContain('[BusinessEvents(classStr(MyModelOrderConfirmedBusinessEventContract),');
    expect(text).not.toMatch(/'@MyModel:/);
    expect(text).toContain('public BusinessEventsContract buildContract()');
  });

  it('generates a number sequence module the framework loads', async () => {
    const text = (await codeGenTool(
      req('generate_code', { pattern: 'number-seq-handler', name: 'ContosoRent', modelName: 'MyModel' }),
    )).content[0].text;
    expect(text).toContain('[SubscribesTo(classStr(NumberSeqGlobal), delegateStr(NumberSeqGlobal, buildModulesMapDelegate))]');
    expect(text).toMatch(/NumberSeqGlobal::addModuleToMap\(classNum\(NumberSeqModule\w*ContosoRent\), /);
    expect(text).not.toContain('initModules');
    // newForm(RefRecId, ObjectRun, FormDataSource, FieldId)
    expect(text).toMatch(/element,[^\n]*\n\/\/ +\w*ContosoRent_ds, /);
  });

  it('generates a custom-telemetry template', async () => {
    const result = await codeGenTool(
      req('generate_code', { pattern: 'custom-telemetry', name: 'OrderProcessing', modelName: 'MyModel' }),
    );
    expect(result.isError).toBeFalsy();
    const text = result.content[0].text;
    expect(text).toMatch(/ApplicationInsights|logCustomEvent|emitEvent/);
  });

  it('generates a feature-class template', async () => {
    const result = await codeGenTool(
      req('generate_code', { pattern: 'feature-class', name: 'EnhancedValidation', modelName: 'MyModel' }),
    );
    expect(result.isError).toBeFalsy();
    const text = result.content[0].text;
    // Registration as the shipped IFeatureMetadata classes do it: there is no FeatureClassAttribute.
    expect(text).toContain('[ExportAttribute(identifierStr(Microsoft.Dynamics.ApplicationPlatform.FeatureExposure.IFeatureMetadata))]');
    expect(text).toMatch(/final class \w+Feature implements IFeatureMetadata/);
    expect(text).not.toContain('FeatureClassAttribute');
    // All six interface members, as [Hookable(false)] instance methods with the interface's return types.
    for (const member of [
      'public FeatureLabelId label()',
      'public FeatureLabelId summary()',
      'public int module()',
      'public WebSiteURL learnMoreUrl()',
      'public boolean isEnabledByDefault()',
      'public boolean canDisable()',
    ]) {
      expect(text).toContain(`[Hookable(false)]\n    ${member}`);
    }
    expect(text).not.toMatch(/\bdescription\(\)/);
    expect(text).toMatch(/return FeatureModuleV0::\w+;/);
    // The state check takes the feature instance, not classStr().
    expect(text).toMatch(/FeatureStateProvider::isFeatureEnabled\(\w+Feature::instance\(\)\)/);
    expect(text).not.toMatch(/isFeatureEnabled\(\s*classStr/);
  });

  it('generates a composite-entity template', async () => {
    const result = await codeGenTool(
      req('generate_code', { pattern: 'composite-entity', name: 'SalesOrder', modelName: 'MyModel' }),
    );
    expect(result.isError).toBeFalsy();
    const text = result.content[0].text;
    expect(text).toMatch(/HeaderEntity|LineEntity|Composite/);
  });

  it('generates a custom-service template', async () => {
    const result = await codeGenTool(
      req('generate_code', { pattern: 'custom-service', name: 'Inventory', modelName: 'MyModel' }),
    );
    expect(result.isError).toBeFalsy();
    const text = result.content[0].text;
    expect(text).toMatch(/ServiceRequest|ServiceResponse|SysEntryPointAttribute|ServiceGroup/);
  });

  it('generates an er-custom-function template', async () => {
    const result = await codeGenTool(
      req('generate_code', { pattern: 'er-custom-function', name: 'CustomFormats', modelName: 'MyModel' }),
    );
    expect(result.isError).toBeFalsy();
    const text = result.content[0].text;
    expect(text).toMatch(/ERExpressionCustomFunction|FormatValue|formula designer/i);
  });
});

// ─── code_completion ─────────────────────────────────────────────────────────

describe('code_completion', () => {
  let ctx: XppServerContext;

  beforeEach(() => { ctx = buildContext(); });

  it('returns completions for a partial method call', async () => {
    (ctx.symbolIndex.getCompletions as any).mockReturnValueOnce([
      { kind: 'Method', label: 'CustTable_find', detail: 'CustTable find()' },
    ]);

    const result = await completionTool(
      req('code_completion', { className: 'InvoiceService' }),
      ctx,
    );
    expect(result.isError).toBeFalsy();
    expect(result.content[0].text).toContain('Cust');
  });

  it('returns empty completions on no match', async () => {
    // Make the class exist but have no methods
    (ctx.symbolIndex.getSymbolByName as any).mockImplementation((_name: string, type: string) =>
      type === 'class' ? makeSymbol({ name: 'ZZZNothing', type: 'class' }) : null
    );
    const result = await completionTool(
      req('code_completion', { className: 'ZZZNothing' }),
      ctx,
    );
    expect(result.isError).toBeFalsy();
  });

  it('returns error when code is missing', async () => {
    const result = await completionTool(req('code_completion', {}), ctx);
    expect(result.isError).toBe(true);
  });
});

// ─── generate_d365fo_xml ─────────────────────────────────────────────────────

describe('generate_d365fo_xml', () => {
  it('generates class XML', async () => {
    const result = await handleGenerateD365Xml(
      req('generate_d365fo_xml', { objectType: 'class', objectName: 'MyClass', modelName: 'MyModel' }),
    );
    expect(result.isError).toBeFalsy();
    expect(result.content[0].text).toContain('MyClass');
  });

  it('generates table XML', async () => {
    const result = await handleGenerateD365Xml(
      req('generate_d365fo_xml', { objectType: 'table', objectName: 'MyTable', modelName: 'MyModel' }),
    );
    expect(result.isError).toBeFalsy();
    expect(result.content[0].text).toMatch(/<AxTable|MyTable/i);
  });

  it('generates enum XML', async () => {
    const result = await handleGenerateD365Xml(
      req('generate_d365fo_xml', { objectType: 'enum', objectName: 'MyStatus', modelName: 'MyModel' }),
    );
    expect(result.isError).toBeFalsy();
    expect(result.content[0].text).toMatch(/<AxEnum|MyStatus/i);
  });

  it('extensible enum gets UseEnumValue=No, and keeps its numbers', async () => {
    // Regression for eval/corpus L0-enum-basic: IsExtensible=true + UseEnumValue=Yes
    // caused the "UseEnumValue property must be set to 'No'" build failure. The
    // <Value> elements were never part of that — an xppc probe on this VM
    // (2026-09-01) compiled IsExtensible=true + UseEnumValue=No + non-positional
    // values clean, and dropping them is what makes every member 0.
    const xml = XmlTemplateGenerator.generateAxEnumXml('MyStatus', {
      isExtensible: true,
      enumValues: [
        { name: 'Draft', value: 0, label: 'Draft' },
        { name: 'Active', value: 1, label: 'Active' },
        { name: 'Archived', value: 2, label: 'Archived' },
      ],
    });
    expect(xml).toContain('<UseEnumValue>No</UseEnumValue>');
    expect(xml).toContain('<IsExtensible>true</IsExtensible>');
    expect(xml).toContain('<Value>1</Value>');
    expect(xml).toContain('<Value>2</Value>');
    expect(xml).not.toContain('<Value>0</Value>');
  });

  it('returns error on missing objectType', async () => {
    const result = await handleGenerateD365Xml(
      req('generate_d365fo_xml', { objectName: 'Foo', modelName: 'MyModel' }),
    );
    expect(result.isError).toBe(true);
  });

  it('generates security-duty-extension XML (Azure/Linux fallback for the create gap)', async () => {
    const result = await handleGenerateD365Xml(
      req('generate_d365fo_xml', {
        objectType: 'security-duty-extension',
        objectName: 'SalesOrderProgressInquire.MyExtension',
        modelName: 'MyModel',
        properties: { privileges: ['MyAuditLogView'] },
      }),
    );
    expect(result.isError).toBeFalsy();
    expect(result.content[0].text).toContain('<AxSecurityDutyExtension');
    expect(result.content[0].text).toContain('<Name>MyAuditLogView</Name>');
  });

  it('generates security-role-extension XML (Azure/Linux fallback for the create gap)', async () => {
    const result = await handleGenerateD365Xml(
      req('generate_d365fo_xml', {
        objectType: 'security-role-extension',
        objectName: 'SystemUser.MyExtension',
        modelName: 'MyModel',
        properties: { duties: ['MyAuditInquireDuty'] },
      }),
    );
    expect(result.isError).toBeFalsy();
    expect(result.content[0].text).toContain('<AxSecurityRoleExtension');
    expect(result.content[0].text).toContain('<Name>MyAuditInquireDuty</Name>');
  });
});

// ─── XmlTemplateGenerator.generateAxDataEntityXml ───────────────────────────

describe('XmlTemplateGenerator.generateAxDataEntityXml', () => {
  it('REFUSES the inert skeleton when primaryTable/fields are omitted (audit 15)', () => {
    // Used to return a well-formed but non-functional entity (<Fields />, no
    // ViewMetadata query) which the create tool reported as ✅ created. The raw
    // builder still emits that skeleton — it is the pinned element-order baseline
    // in dataEntityXml.test.ts — but this entry point writes what it returns.
    expect(() => XmlTemplateGenerator.generateAxDataEntityXml('MyEntity', { label: 'My entity' }))
      .toThrow(/missing primaryTable and fields/);
    expect(() => XmlTemplateGenerator.generateAxDataEntityXml('MyEntity', { primaryTable: 'T' }))
      .toThrow(/missing fields/);
    expect(() => XmlTemplateGenerator.generateAxDataEntityXml('MyEntity', { fields: [{ name: 'A' }] }))
      .toThrow(/missing primaryTable/);
  });

  it('populates Fields/Keys/ViewMetadata when primaryTable + fields are given (TOOL_DEFECT fix)', () => {
    // Regression for eval/corpus/runs/2026-06-30T19__L4-entity-security__fc090d0.json:
    // the entity previously came out empty with no query at all — non-functional.
    const xml = XmlTemplateGenerator.generateAxDataEntityXml('MyNoteHeaderEntity', {
      label: '@MyModel:MyLabel',
      primaryTable: 'MyNoteHeader',
      fields: [{ name: 'NoteId' }, { name: 'Subject' }],
    });

    expect(xml).toContain('<PrimaryKey>EntityKey</PrimaryKey>');
    expect(xml).toContain('<Name>NoteId</Name>');
    expect(xml).toContain('<DataSource>MyNoteHeader</DataSource>');
    expect(xml).toMatch(/<AxDataEntityViewKeyField>\s*<DataField>NoteId<\/DataField>/);
    expect(xml).toContain('AxQuerySimpleRootDataSource');
    expect(xml).toContain('<Table>MyNoteHeader</Table>');
    // Both entity fields must also appear as query datasource fields.
    expect(xml).toMatch(/<AxQuerySimpleDataSourceField>\s*<Name>NoteId<\/Name>\s*<Field>NoteId<\/Field>/);
    expect(xml).toMatch(/<AxQuerySimpleDataSourceField>\s*<Name>Subject<\/Name>\s*<Field>Subject<\/Field>/);
  });

  it('honors an explicit primaryKeyField instead of defaulting to the first field', () => {
    const xml = XmlTemplateGenerator.generateAxDataEntityXml('MyEntity', {
      primaryTable: 'MyTable',
      fields: [{ name: 'A' }, { name: 'B' }],
      primaryKeyField: 'B',
    });
    expect(xml).toMatch(/<AxDataEntityViewKeyField>\s*<DataField>B<\/DataField>/);
  });

  it('maps a field with a distinct dataField name (alias) correctly', () => {
    const xml = XmlTemplateGenerator.generateAxDataEntityXml('MyEntity', {
      primaryTable: 'MyTable',
      fields: [{ name: 'DisplayName', dataField: 'Txt' }],
    });
    expect(xml).toMatch(/<Name>DisplayName<\/Name>\s*<DataField>Txt<\/DataField>/);
    expect(xml).toMatch(/<Name>Txt<\/Name>\s*<Field>Txt<\/Field>/);
  });
});

// ─── generate('data-entity', …) drops the caller's X++ ──────────────────────

/**
 * Regression: eval/corpus/runs/2026-07-29T12__L3-dualwrite-entity-mapping__483852c.json
 * and the L3-dmf-entity-import-slice blocker — X++ handed to
 * d365fo_file(action="create", objectType="data-entity") was silently dropped, so
 * validateWrite()/postLoad() overrides never reached <SourceCode>. Both dispatchers
 * (createD365File.ts and generateD365Xml.ts) must split it and pass it to the
 * shared builder.
 */
describe.each([
  ['createD365File', createGenerator],
  ['generateD365Xml', generateGenerator],
])('%s.generate("data-entity") — X++ passthrough', (_name, Generator: any) => {
  const xpp = `public class ConDemoImportTargetEntity extends common
{
}

public boolean validateWrite()
{
    boolean ret = super();
    return ret;
}`;

  it('splits the caller X++ into Declaration + Methods instead of dropping it', () => {
    const xml = Generator.generate('data-entity', 'ConDemoImportTargetEntity', xpp, {
      primaryTable: 'ConDemoImportTarget',
      fields: [{ name: 'DocumentCode' }],
    });
    expect(xml).toContain('public class ConDemoImportTargetEntity extends common');
    expect(xml).toContain('<Name>validateWrite</Name>');
    expect(xml).toContain('boolean ret = super();');
    // Passing source implies the AOT-canonical skeleton.
    expect(xml).toContain('\t<DeleteActions />\n');
    expect(xml).toContain('\t<StateMachines />\n');
  });

  it('also accepts the X++ inside properties.sourceCode', () => {
    const xml = Generator.generate('data-entity', 'ConDemoImportTargetEntity', undefined, {
      primaryTable: 'ConDemoImportTarget',
      fields: [{ name: 'DocumentCode' }],
      sourceCode: xpp,
    });
    expect(xml).toContain('<Name>validateWrite</Name>');
  });

  it('emits a default class declaration at entity level when no X++ is supplied', () => {
    const xml = Generator.generate('data-entity', 'ConDemoImportTargetEntity', undefined, {
      primaryTable: 'ConDemoImportTarget',
      fields: [{ name: 'DocumentCode' }],
    });
    expect(xml).toMatch(/^\t<SourceCode>/m);
    expect(xml).toContain('public class ConDemoImportTargetEntity extends common');
    expect(xml).toMatch(/^\t<DeleteActions \/>/m);
  });
});

// ─── XmlTemplateGenerator.generateAxQueryXml / generateAxViewXml ────────────

describe('XmlTemplateGenerator.generateAxQueryXml', () => {
  it('emits an inert skeleton (no datasource) when dataSource is omitted — backward compat', () => {
    const xml = XmlTemplateGenerator.generateAxQueryXml('MyQuery', { title: 'My query' });
    expect(xml).toContain('<DataSources />');
  });

  it('populates a real AxQuerySimpleRootDataSource when dataSource is given (TOOL_DEFECT fix)', () => {
    const xml = XmlTemplateGenerator.generateAxQueryXml('MyNoteHeaderQuery', {
      title: 'My note header query',
      dataSource: 'MyNoteHeader',
    });
    expect(xml).toContain('AxQuerySimpleRootDataSource');
    expect(xml).toContain('<Table>MyNoteHeader</Table>');
    expect(xml).toContain('<Title>My note header query</Title>');
    expect(xml).toContain('i:type="AxQuerySimple"');
  });

  it('includes explicit query fields when given', () => {
    const xml = XmlTemplateGenerator.generateAxQueryXml('MyQuery', {
      dataSource: 'MyTable',
      fields: [{ name: 'NoteId' }, { name: 'Subject' }],
    });
    expect(xml).toMatch(/<AxQuerySimpleDataSourceField>\s*<Name>NoteId<\/Name>\s*<Field>NoteId<\/Field>/);
    expect(xml).toMatch(/<AxQuerySimpleDataSourceField>\s*<Name>Subject<\/Name>\s*<Field>Subject<\/Field>/);
  });
});

describe('XmlTemplateGenerator.generateAxViewXml', () => {
  it('emits an inert skeleton (no query reference) when query/fields are omitted — backward compat', () => {
    const xml = XmlTemplateGenerator.generateAxViewXml('MyView', { label: 'My view' });
    expect(xml).toContain('<Fields />');
    expect(xml).not.toContain('<Query>');
  });

  it('references the query and populates bound fields when query + fields are given (TOOL_DEFECT fix)', () => {
    const xml = XmlTemplateGenerator.generateAxViewXml('MyNoteHeaderView', {
      query: 'MyNoteHeaderQuery',
      fields: [{ name: 'NoteId' }, { name: 'Subject' }],
    });
    expect(xml).toContain('<Query>MyNoteHeaderQuery</Query>');
    expect(xml).toContain('AxViewFieldBound');
    expect(xml).toMatch(/<Name>NoteId<\/Name>\s*<DataField>NoteId<\/DataField>\s*<DataSource>MyNoteHeaderQuery<\/DataSource>/);
  });

  it('honors an explicit dataSource distinct from the query name', () => {
    const xml = XmlTemplateGenerator.generateAxViewXml('MyView', {
      query: 'MyQuery',
      dataSource: 'CustomAlias',
      fields: [{ name: 'A' }],
    });
    expect(xml).toMatch(/<DataSource>CustomAlias<\/DataSource>/);
  });
});

// ─── XmlTemplateGenerator.generateAxMapXml ──────────────────────────────────

describe('XmlTemplateGenerator.generateAxMapXml', () => {
  it('emits an empty map (no mappings) when mappingTable is omitted', () => {
    const xml = XmlTemplateGenerator.generateAxMapXml('MyMap', {
      label: 'My map',
      fields: [{ name: 'Id', type: 'Int' }],
    });
    expect(xml).toContain('<Mappings />');
    expect(xml).toContain('i:type="AxMapFieldInt"');
    expect(xml).toContain('<Name>Id</Name>');
  });

  it('wires an AxTableMapping with per-field connections when mappingTable is given', () => {
    const xml = XmlTemplateGenerator.generateAxMapXml('MyLogMap', {
      fields: [
        { name: 'RefRecId', type: 'Int64', extendedDataType: 'RefRecId' },
        { name: 'Data', type: 'Container' },
      ],
      mappingTable: 'MyLogTable',
    });
    expect(xml).toContain('<MappingTable>MyLogTable</MappingTable>');
    expect(xml).toMatch(/<MapField>RefRecId<\/MapField>\s*<MapFieldTo>RefRecId<\/MapFieldTo>/);
    expect(xml).toMatch(/<MapField>Data<\/MapField>\s*<MapFieldTo>Data<\/MapFieldTo>/);
    expect(xml).toContain('i:type="AxMapFieldInt64"');
    expect(xml).toContain('<ExtendedDataType>RefRecId</ExtendedDataType>');
  });

  it('honors explicit mappings distinct from field names', () => {
    const xml = XmlTemplateGenerator.generateAxMapXml('MyMap', {
      fields: [{ name: 'CudTableId', type: 'Int' }],
      mappingTable: 'SysDataBaseLog',
      mappings: [{ mapField: 'CudTableId', mapFieldTo: 'table' }],
    });
    expect(xml).toMatch(/<MapField>CudTableId<\/MapField>\s*<MapFieldTo>table<\/MapFieldTo>/);
  });
});

// ─── XmlTemplateGenerator.generateAxSecurityPrivilegeXml ────────────────────

describe('XmlTemplateGenerator.generateAxSecurityPrivilegeXml', () => {
  it('emits empty DataEntityPermissions when no dataEntity is provided (backward compat)', () => {
    const xml = XmlTemplateGenerator.generateAxSecurityPrivilegeXml('MyPrivilegeMaintain', {
      label: '@MyModel:MyLabel',
      targetObject: 'MyMenuItem',
      accessLevel: 'maintain',
    });
    expect(xml).toContain('<DataEntityPermissions />');
    expect(xml).not.toContain('AxSecurityDataEntityPermission');
  });

  it('generates DataEntityPermissions with Read-only Grant for view privilege', () => {
    const xml = XmlTemplateGenerator.generateAxSecurityPrivilegeXml('MyPrivilegeView', {
      label: '@MyModel:MyLabel',
      dataEntity: 'MyEntityView',
      accessLevel: 'view',
    });
    expect(xml).toContain('<AxSecurityDataEntityPermission>');
    expect(xml).toContain('<Name>MyEntityView</Name>');
    expect(xml).toContain('<Grant>');
    expect(xml).toContain('<Read>Allow</Read>');
    expect(xml).not.toContain('<Create>');
    expect(xml).not.toContain('<Delete>');
    expect(xml).toContain('<Fields />');
    expect(xml).toContain('<Methods />');
  });

  it('generates DataEntityPermissions with full CRUD + Correct for maintain privilege', () => {
    const xml = XmlTemplateGenerator.generateAxSecurityPrivilegeXml('MyPrivilegeMaintain', {
      label: '@MyModel:MyLabel',
      dataEntity: 'MyEntityMaintain',
      accessLevel: 'maintain',
    });
    expect(xml).toContain('<Read>Allow</Read>');
    expect(xml).toContain('<Create>Allow</Create>');
    expect(xml).toContain('<Update>Allow</Update>');
    expect(xml).toContain('<Delete>Allow</Delete>');
    expect(xml).toContain('<Correct>Allow</Correct>');
    expect(xml).toContain('<Fields />');
    expect(xml).toContain('<Methods />');
    // Canonical Microsoft serializer order (verified against shipped
    // ApplicationCommon privileges): Grant before Name, CRUD alphabetical.
    expect(xml).toMatch(
      /<AxSecurityDataEntityPermission>\s*<Grant>\s*<Correct>Allow<\/Correct>\s*<Create>Allow<\/Create>\s*<Delete>Allow<\/Delete>\s*<Read>Allow<\/Read>\s*<Update>Allow<\/Update>\s*<\/Grant>\s*<Name>MyEntityMaintain<\/Name>\s*<Fields \/>\s*<Methods \/>/,
    );
  });

  it('defaults to view (Read only) when accessLevel is omitted', () => {
    const xml = XmlTemplateGenerator.generateAxSecurityPrivilegeXml('MyPrivilegeView', {
      dataEntity: 'MyEntity',
    });
    expect(xml).toContain('<Read>Allow</Read>');
    expect(xml).not.toContain('<Create>');
  });

  /**
   * The `security-privilege` scaffold is a SECOND emitter of an entry-point
   * <Grant>, independent of buildAxSecurityPrivilegeXml, and it carried the same
   * out-of-alphabetical-order bug — silently dropping Create and Delete on the
   * Maintain privilege it advertises as "Update/Create/Delete". Untested until
   * now, which is why fixing the other emitter would have left this one wrong.
   * See tests/tools/securityPrivilegeXml.test.ts for the measurement.
   */
  it('scaffolds both privileges with an ALPHABETICAL entry-point grant', async () => {
    const result = await codeGenTool(
      req('generate_code', {
        pattern: 'security-privilege',
        name: 'MyAsset',
        targetObject: 'MyAssetMenuItem',
        modelName: 'MyModel',
      }),
    );
    expect(result.isError).toBeFalsy();
    const xml = result.content[0].text as string;
    expect(xml).toContain('MyAssetView');
    expect(xml).toContain('MyAssetMaintain');

    const grants = [...xml.matchAll(/<Grant>([\s\S]*?)<\/Grant>/g)]
      .map(m => [...m[1].matchAll(/<([A-Za-z]+)>/g)].map(e => e[1]));
    expect(grants.length).toBeGreaterThanOrEqual(2);
    for (const g of grants) {
      expect(g, `grant out of alphabetical order: ${g.join(',')}`).toEqual([...g].sort());
    }
    // The Maintain half must really carry the whole shape, not just be ordered.
    // `Correct` belongs here: measured over PackagesLocalDirectory, 14034 of the
    // full-CRUD entry-point grants Microsoft ships carry it, and ZERO match the
    // Correct-less shape this line used to assert.
    expect(grants.some(g => g.join(',') === 'Correct,Create,Delete,Read,Update')).toBe(true);
  });
});

// ─── XmlTemplateGenerator.splitXppClassSource ────────────────────────────────

describe('XmlTemplateGenerator.splitXppClassSource', () => {
  it('adds a blank line before } when member vars have no trailing blank line', () => {
    const source = [
      '[DataContractAttribute]',
      'public final class ContosoVendPaymTermRecalcContract',
      '{',
      '    VendGroupId vendGroupId;',
      '}',
    ].join('\n');
    const { declaration, methods } = XmlTemplateGenerator.splitXppClassSource(source);
    expect(methods).toHaveLength(0);
    // Must end with a blank line before the closing brace
    expect(declaration).toMatch(/VendGroupId vendGroupId;\n\n}$/);
  });

  it('does not double-add the blank line when one is already present', () => {
    const source = [
      'public class MyContract',
      '{',
      '    str myField;',
      '',
      '}',
    ].join('\n');
    const { declaration } = XmlTemplateGenerator.splitXppClassSource(source);
    // Should still be exactly \n\n} — not \n\n\n}
    expect(declaration).toMatch(/myField;\n\n}$/);
    expect(declaration).not.toMatch(/myField;\n\n\n}/);
  });

  it('does not add a blank line for an empty class body', () => {
    const source = 'public class MyEmpty\n{\n}';
    const { declaration } = XmlTemplateGenerator.splitXppClassSource(source);
    // Empty body: no extra blank line injected
    expect(declaration).toMatch(/{\n}$/);
  });
});

// ─── XmlTemplateGenerator.normalizeSelfReferenceName ────────────────────────
//
// Regression for eval/corpus/runs/2026-07-06T16__L1-class-basic__73707ff.json
// (classification: TOOL_DEFECT, build.succeeded: false): the caller passed an
// already-fully-resolved objectName ("ContosoXyzNoteFormatter") but sourceCode's
// own `class XyzNoteFormatter` used the bare, unprefixed name. Because
// objectName itself needed no prefix-normalizing (finalObjectName ===
// args.objectName), the existing xmlContent-only "CRITICAL FIX" guard in
// create_d365fo_file (keyed on finalObjectName !== args.objectName) never
// fired, so the AOT object's <Name> disagreed with its own X++ class keyword
// — a hard xppc build error.
describe('XmlTemplateGenerator.normalizeSelfReferenceName', () => {
  it('renames a stale self-reference in the header and in method bodies (construct pattern)', () => {
    const declaration = 'public class XyzNoteFormatter\n{\n    str prefix;\n\n}';
    const methods = [
      { name: 'new', source: 'public void new(str _prefix)\n    {\n        prefix = _prefix;\n    }' },
      {
        name: 'construct',
        source: 'public static XyzNoteFormatter construct(str _prefix)\n    {\n        return new XyzNoteFormatter(_prefix);\n    }',
      },
    ];

    const result = XmlTemplateGenerator.normalizeSelfReferenceName('ContosoXyzNoteFormatter', declaration, methods);

    expect(result.declaration).toContain('public class ContosoXyzNoteFormatter');
    expect(result.declaration).not.toMatch(/(?<!Contoso)XyzNoteFormatter/);
    const construct = result.methods.find(m => m.name === 'construct')!;
    expect(construct.source).toContain('public static ContosoXyzNoteFormatter construct');
    expect(construct.source).toContain('return new ContosoXyzNoteFormatter(_prefix);');
    expect(construct.source).not.toMatch(/\bXyzNoteFormatter\b/);
  });

  it('is a no-op when the declared name already matches className', () => {
    const declaration = 'public class ContosoFoo\n{\n}';
    const methods = [{ name: 'run', source: 'public void run()\n    {\n    }' }];
    const result = XmlTemplateGenerator.normalizeSelfReferenceName('ContosoFoo', declaration, methods);
    expect(result.declaration).toBe(declaration);
    expect(result.methods).toEqual(methods);
  });

  it('generateAxClassXml applies the correction end-to-end (Name element + Declaration + method Source agree)', () => {
    const sourceCode =
      'public class XyzNoteFormatter\n{\n    str prefix;\n}\n\n' +
      'public static XyzNoteFormatter construct(str _prefix)\n{\n    return new XyzNoteFormatter(_prefix);\n}';
    const xml = XmlTemplateGenerator.generateAxClassXml('ContosoXyzNoteFormatter', sourceCode);

    expect(xml).toContain('<Name>ContosoXyzNoteFormatter</Name>');
    expect(xml).toContain('public class ContosoXyzNoteFormatter');
    expect(xml).toContain('public static ContosoXyzNoteFormatter construct');
    expect(xml).toContain('return new ContosoXyzNoteFormatter(_prefix);');
    // No leftover reference to the stale, unprefixed self-name anywhere in the XML.
    expect(xml).not.toMatch(/\bXyzNoteFormatter\b/);
  });

  it('parseSourceForBridge applies the correction when className is passed (bridge CREATE path)', () => {
    const sourceCode =
      'class XyzNoteFormatter\n{\n    str prefix;\n}\n\n' +
      'public static XyzNoteFormatter construct(str _prefix)\n{\n    return new XyzNoteFormatter(_prefix);\n}';
    const parsed = XmlTemplateGenerator.parseSourceForBridge(sourceCode, 'ContosoXyzNoteFormatter');

    expect(parsed.declaration).toContain('class ContosoXyzNoteFormatter');
    const construct = parsed.methods.find(m => m.name === 'construct')!;
    expect(construct.source).toContain('ContosoXyzNoteFormatter construct');
    expect(construct.source).toContain('new ContosoXyzNoteFormatter(_prefix)');
  });

  it('parseSourceForBridge without className (legacy callers) leaves self-references untouched', () => {
    const sourceCode = 'class Foo\n{\n}\n\npublic static Foo construct()\n{\n    return new Foo();\n}';
    const parsed = XmlTemplateGenerator.parseSourceForBridge(sourceCode);
    expect(parsed.declaration).toContain('class Foo');
  });
});

// ─── XmlTemplateGenerator security generators ───────────────────────────────

describe('XmlTemplateGenerator security duty/role generators', () => {
  it('emits privilege references on a duty from properties.privileges', () => {
    const xml = XmlTemplateGenerator.generateAxSecurityDutyXml('MyDuty', {
      label: '@My:Duty',
      privileges: ['MyView', 'MyMaintain'],
    });
    // AxSecurityPrivilegeReference, NOT AxSecurityRolePermissionSet: the latter
    // deserializes into an empty privilege list, so xppbp reports
    // BPErrorDutyHasNoPrivileges / BPErrorPrivilegeNotCoveredByDuty for privileges
    // that are physically in the file (the 2026-07-21 eval sweep, finding #31).
    expect(xml).toContain('<AxSecurityPrivilegeReference>\n\t\t\t<Name>MyView</Name>');
    expect(xml).not.toContain('AxSecurityRolePermissionSet');
    expect(xml).toContain('<Name>MyMaintain</Name>');
    expect(xml).not.toContain('<Privileges />');
  });

  it('accepts a comma-separated privilege string', () => {
    const xml = XmlTemplateGenerator.generateAxSecurityDutyXml('MyDuty', {
      privileges: 'MyView, MyMaintain',
    });
    expect(xml).toContain('<Name>MyView</Name>');
    expect(xml).toContain('<Name>MyMaintain</Name>');
  });

  it('keeps an empty self-closing Privileges when none are given', () => {
    const xml = XmlTemplateGenerator.generateAxSecurityDutyXml('MyDuty', {});
    expect(xml).toContain('<Privileges />');
  });

  it('emits duty references on a role from properties.duties', () => {
    const xml = XmlTemplateGenerator.generateAxSecurityRoleXml('MyRole', {
      duties: ['MyDuty1', 'MyDuty2'],
    });
    // AxSecurityDutyReference — see the duty test above (findings #31).
    expect(xml).toContain('<AxSecurityDutyReference>\n\t\t\t<Name>MyDuty1</Name>');
    expect(xml).not.toContain('AxSecurityRoleDutyPermission');
    expect(xml).toContain('<Name>MyDuty2</Name>');
    expect(xml).not.toContain('<Duties />');
  });
});

// ─── security-duty-extension / security-role-extension generators ───────────
// AxSecurityDutyExtension/AxSecurityRoleExtension add privileges/duties to an
// EXISTING (often Microsoft-owned) duty/role without overlaying it — confirmed
// against real shipped objects, e.g.
// ApplicationCommon\AxSecurityDutyExtension\BatchJobMaintain.ApplicationCommon.xml
// and ApplicationCommon\AxSecurityRoleExtension\SystemUser.ApplicationCommon.xml.
describe('XmlTemplateGenerator security duty/role EXTENSION generators', () => {
  it('emits AxSecurityPrivilegeReference entries on a duty extension', () => {
    const xml = XmlTemplateGenerator.generateAxSecurityDutyExtensionXml(
      'SalesOrderProgressInquire.ContosoExtension',
      { privileges: ['ContosoSalesPostingAuditLogView'] },
    );
    expect(xml).toContain('<AxSecurityDutyExtension');
    expect(xml).toContain('<Name>SalesOrderProgressInquire.ContosoExtension</Name>');
    expect(xml).toContain('<AxSecurityPrivilegeReference>\n\t\t\t<Name>ContosoSalesPostingAuditLogView</Name>');
    expect(xml).toContain('<PropertyModifications />');
    // No <Label> — duty extensions don't carry one (only the base duty does).
    expect(xml).not.toContain('<Label>');
  });

  it('accepts a comma-separated privilege string on a duty extension', () => {
    const xml = XmlTemplateGenerator.generateAxSecurityDutyExtensionXml('MyDuty.Extension', {
      privileges: 'MyView, MyMaintain',
    });
    expect(xml).toContain('<Name>MyView</Name>');
    expect(xml).toContain('<Name>MyMaintain</Name>');
  });

  it('keeps an empty self-closing Privileges when none are given on a duty extension', () => {
    const xml = XmlTemplateGenerator.generateAxSecurityDutyExtensionXml('MyDuty.Extension', {});
    expect(xml).toContain('<Privileges />');
  });

  it('emits duty + privilege references on a role extension', () => {
    const xml = XmlTemplateGenerator.generateAxSecurityRoleExtensionXml(
      'SystemUser.ContosoExtension',
      { duties: ['MyDuty1'], privileges: ['MyPrivilege1'] },
    );
    expect(xml).toContain('<AxSecurityRoleExtension');
    expect(xml).toContain('<Name>SystemUser.ContosoExtension</Name>');
    expect(xml).toContain('<DirectAccessPermissions />');
    expect(xml).toContain('<AxSecurityDutyReference>\n\t\t\t<Name>MyDuty1</Name>');
    expect(xml).toContain('<AxSecurityPrivilegeReference>\n\t\t\t<Name>MyPrivilege1</Name>');
    expect(xml).toContain('<PropertyModifications />');
  });

  it('keeps empty self-closing Duties/Privileges when none are given on a role extension', () => {
    const xml = XmlTemplateGenerator.generateAxSecurityRoleExtensionXml('MyRole.Extension', {});
    expect(xml).toContain('<Duties />');
    expect(xml).toContain('<Privileges />');
  });
});

// ─── table create: enum field generation ─────────────────────────────────────

describe('XmlTemplateGenerator.generateAxTableXml enum fields', () => {
  it('emits AxTableFieldEnum + EnumType from enumType (extension-style field spec)', () => {
    const xml = XmlTemplateGenerator.generateAxTableXml('ContosoRentEquipment', {
      fields: [{ name: 'EquipmentStatus', enumType: 'NoYes', label: '@Contoso:Status' }],
    });
    expect(xml).toContain('i:type="AxTableFieldEnum"');
    expect(xml).toContain('<EnumType>NoYes</EnumType>');
    expect(xml).not.toContain('AxTableFieldString');
  });

  it('honors an explicit fieldType="AxTableFieldEnum"', () => {
    const xml = XmlTemplateGenerator.generateAxTableXml('ContosoRentEquipment', {
      fields: [{ name: 'EquipmentStatus', fieldType: 'AxTableFieldEnum', enumType: 'NoYes' }],
    });
    expect(xml).toContain('i:type="AxTableFieldEnum"');
    expect(xml).toContain('<EnumType>NoYes</EnumType>');
  });

  it('still maps the primitive type="Enum" spec to an enum field', () => {
    const xml = XmlTemplateGenerator.generateAxTableXml('ContosoRentEquipment', {
      fields: [{ name: 'EquipmentStatus', type: 'Enum', enumType: 'NoYes' }],
    });
    expect(xml).toContain('i:type="AxTableFieldEnum"');
    expect(xml).toContain('<EnumType>NoYes</EnumType>');
  });

  it('leaves plain string fields untouched', () => {
    const xml = XmlTemplateGenerator.generateAxTableXml('ContosoRentEquipment', {
      fields: [{ name: 'EquipmentName', edt: 'Name' }],
    });
    expect(xml).toContain('i:type="AxTableFieldString"');
    expect(xml).not.toContain('<EnumType>');
  });
});

// ─── generate_smart_table ────────────────────────────────────────────────────

describe('generate_smart_table', () => {
  let ctx: XppServerContext;

  beforeEach(() => {
    ctx = buildContext();
    // Force non-Windows code path so tools return XML as text instead of writing to disk.
    // Also clear EXTENSION_PREFIX so generated names stay unprefixed and match test assertions.
    Object.defineProperty(process, 'platform', { value: 'linux', configurable: true });
    vi.stubEnv('EXTENSION_PREFIX', '');
  });

  afterEach(() => {
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
    vi.unstubAllEnvs();
  });

  it('generates table XML from field definitions', async () => {
    const result = await handleGenerateSmartTable(
      {
        name: 'MyCustomTable',
        modelName: 'MyModel',
        fieldsHint: 'Description,Amount',
      },
      ctx.symbolIndex,
    );
    expect(result?.content[0].text).toContain('MyCustomTable');
    expect(result?.content[0].text).toMatch(/Description|Amount/);
  });

  it('refuses a table group or type the metamodel does not have, and spells the one it has (H-050)', async () => {
    const make = async (args: Record<string, string>) =>
      handleGenerateSmartTable({ name: 'MyCustomTable', modelName: 'MyModel', fieldsHint: 'Description', ...args }, ctx.symbolIndex);
    expect((await make({ tableGroup: '99' })).isError).toBe(true);
    expect((await make({ tableType: 'Bogus' })).content[0].text).toContain("'Bogus' is not a value of AxTable.TableType");
    expect((await make({ tableGroup: 'transaction', tableType: 'tempdb' })).content[0].text).toMatch(/<TableGroup>Transaction<[\s\S]*<TableType>TempDB</);
    expect((await make({ tableType: 'RegularTable' })).content[0].text).not.toContain('<TableType>');
  });

  // eval #21: fieldsHint carries only names, so an enum-backed field or an explicit
  // EDT could not be expressed and was silently mis-typed as a String EDT.
  it('accepts structured fields[] and keeps enum fields as AxTableFieldEnum', async () => {
    const result = await handleGenerateSmartTable(
      {
        name: 'ConDemoNote',
        modelName: 'MyModel',
        fields: [
          { name: 'NoteId', edt: 'Description', mandatory: true },
          { name: 'Status', enumType: 'ConDemoNoteStatus' },
        ],
      },
      ctx.symbolIndex,
    );
    const text = result?.content[0].text as string;
    expect(text).toContain('<EnumType>ConDemoNoteStatus</EnumType>');
    expect(text).toContain('i:type="AxTableFieldEnum"');
    // The caller's enum name survives; fieldsHint could never have expressed it.
    expect(text).toContain('<Name>NoteId</Name>');
    expect(text).toContain('<Mandatory>Yes</Mandatory>');
  });

  // eval #21: scaffold is generation-only by name but the Windows path writes the
  // file, and undo_last_modification cannot clean that up (PackagesLocalDirectory
  // is not a git repo). preview=true is the no-write route.
  it('preview=true returns XML without writing on Windows', async () => {
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
    const result = await handleGenerateSmartTable(
      {
        name: 'ConDemoPreview',
        modelName: 'MyModel',
        preview: true,
        fields: [{ name: 'NoteId', edt: 'Description' }],
      },
      ctx.symbolIndex,
    );
    const text = result?.content[0].text as string;
    expect(text).toContain('nothing was written to disk');
    expect(text).toContain('<AxTable');
  });

  it('fields[] wins over fieldsHint', async () => {
    const result = await handleGenerateSmartTable(
      {
        name: 'ConDemoNote',
        modelName: 'MyModel',
        fieldsHint: 'ShouldBeIgnored',
        fields: [{ name: 'OnlyThis', edt: 'Description' }],
      },
      ctx.symbolIndex,
    );
    const text = result?.content[0].text as string;
    expect(text).toContain('OnlyThis');
    expect(text).not.toContain('ShouldBeIgnored');
  });

  it('rejects reserved system field names passed via fields[]', async () => {
    const result = await handleGenerateSmartTable(
      {
        name: 'ConDemoNote',
        modelName: 'MyModel',
        fields: [{ name: 'CreatedDateTime' }],
      },
      ctx.symbolIndex,
    );
    expect(result?.isError).toBe(true);
    expect(result?.content[0].text).toContain('Reserved system field name');
    expect(result?.content[0].text).toContain('`fields`');
  });

  it('includes an index when uniqueIndex is specified', async () => {
    const result = await handleGenerateSmartTable(
      {
        name: 'MyTable',
        modelName: 'MyModel',
        fieldsHint: 'AccountNum,Name',
        primaryKeyFields: ['AccountNum'],
      },
      ctx.symbolIndex,
    );
    expect(result?.content[0].text).toMatch(/<Indexes>|UniqueIndex|Idx/i);
  });

  it('preserves both fields when the same hint name appears twice (dedup regression #2)', async () => {
    // Agent passed the EDT name twice ("AmountMST, AmountMST") instead of distinct
    // field names. The second occurrence must be renamed AmountMST2, not dropped.
    const result = await handleGenerateSmartTable(
      {
        name: 'RentalLine',
        modelName: 'MyModel',
        fieldsHint: 'AgreementId, AmountMST, AmountMST',
      },
      ctx.symbolIndex,
    );
    expect(result?.isError).toBeFalsy();
    const xml = result?.content[0].text ?? '';
    // Both amount fields present under different names
    expect(xml).toContain('AmountMST');
    expect(xml).toContain('AmountMST2');
    // Not silently collapsed to a single AmountMST
    const count = (xml.match(/AmountMST(?!2)/g) ?? []).length;
    expect(count).toBeGreaterThanOrEqual(1); // original present
    expect(xml).toContain('AmountMST2');     // duplicate renamed
  });
});

// ─── scaffold pre-write EDT gate ─────────────────────────────────────────────

describe('selectUnbuildableEdts (scaffold pre-write gate)', () => {
  const modelDir = 'K:\\Pkg\\MyModel\\MyModel';

  it('blocks an EDT that exists neither in the index nor on disk', () => {
    const blocked = selectUnbuildableEdts(
      [{ field: 'Foo', edt: 'GhostEdt' }],
      modelDir,
      () => false, // nothing on disk
    );
    expect(blocked).toEqual([{ field: 'Foo', edt: 'GhostEdt' }]);
  });

  it('allows a same-session EDT that is on disk but unindexed (xppc reads disk)', () => {
    // Separator-agnostic so this holds on both Windows (path.join → "\") and Linux CI ("/").
    const onDisk = (p: string) => p.replace(/\\/g, '/').endsWith('AxEdt/ContosoSessionEdt.xml');
    const blocked = selectUnbuildableEdts(
      [{ field: 'A', edt: 'ContosoSessionEdt' }, { field: 'B', edt: 'GhostEdt' }],
      modelDir,
      onDisk,
    );
    // Only the truly-missing one is blocked; the on-disk same-session EDT passes.
    expect(blocked).toEqual([{ field: 'B', edt: 'GhostEdt' }]);
  });

  it('returns nothing when there are no missing EDTs', () => {
    expect(selectUnbuildableEdts([], modelDir, () => false)).toEqual([]);
  });
});

// ─── generate_smart_form ─────────────────────────────────────────────────────

describe('generate_smart_form', () => {
  let ctx: XppServerContext;

  beforeEach(() => {
    ctx = buildContext();
    Object.defineProperty(process, 'platform', { value: 'linux', configurable: true });
    vi.stubEnv('EXTENSION_PREFIX', '');
  });

  afterEach(() => {
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
    vi.unstubAllEnvs();
  });

  it('generates form XML from a table datasource', async () => {
    const result = await handleGenerateSmartForm(
      {
        name: 'MyCustomForm',
        modelName: 'MyModel',
        dataSource: 'MyCustomTable',
      },
      ctx.symbolIndex,
    );
    expect(result?.content[0].text).toContain('MyCustomForm');
    expect(result?.content[0].text).toContain('MyCustomTable');
  });

  it('defaults the Caption to the bound table\'s own reused Label, not the raw object name', async () => {
    // Regression: eval/corpus/runs/2026-07-06T17__L1-form-listpage__cb1b73d.json (cross-
    // referenced by L1-form-dialog and L1-form-lookup as "a systemic scaffold default, not
    // a one-off"): with no explicit caption/label given, Caption used to fall back to the
    // raw object name ("PFXDemoNoteHeaderListPage") instead of the table's real Label,
    // even though that Label is resolvable via the symbol index.
    const labelCtx = buildContext({
      symbolIndex: {
        ...ctx.symbolIndex,
        getSymbolByName: vi.fn((name: string, type: string) =>
          type === 'table' && name === 'ConDemoNoteHeader'
            ? { name, type: 'table', signature: '@TaxTransactionInquiry:HeaderNote' }
            : undefined,
        ),
      } as any,
    });

    const result = await handleGenerateSmartForm(
      {
        name: 'ConDemoNoteHeaderListPage',
        modelName: 'MyModel',
        dataSource: 'ConDemoNoteHeader',
        formPattern: 'ListPage',
      },
      labelCtx.symbolIndex,
    );
    const text = result?.content[0].text as string;
    expect(text).toContain('<Caption xmlns="">@TaxTransactionInquiry:HeaderNote</Caption>');
    expect(text).not.toContain('<Caption xmlns="">ConDemoNoteHeaderListPage</Caption>');
    expect(text).not.toContain('<Caption xmlns="">PFXConDemoNoteHeaderListPage</Caption>');
  });

  it('an explicit caption argument still wins over the table Label', async () => {
    const labelCtx = buildContext({
      symbolIndex: {
        ...ctx.symbolIndex,
        getSymbolByName: vi.fn((name: string, type: string) =>
          type === 'table' && name === 'ConDemoNoteHeader'
            ? { name, type: 'table', signature: '@TaxTransactionInquiry:HeaderNote' }
            : undefined,
        ),
      } as any,
    });

    const result = await handleGenerateSmartForm(
      {
        name: 'ConDemoNoteHeaderListPage',
        modelName: 'MyModel',
        dataSource: 'ConDemoNoteHeader',
        formPattern: 'ListPage',
        caption: '@MyModel:ExplicitCaption',
      },
      labelCtx.symbolIndex,
    );
    const text = result?.content[0].text as string;
    expect(text).toContain('<Caption xmlns="">@MyModel:ExplicitCaption</Caption>');
  });

  it('falls back to the (resolved) object name when the table has no indexed Label (unchanged behaviour)', async () => {
    const result = await handleGenerateSmartForm(
      {
        name: 'MyUnlabeledForm',
        modelName: 'MyModel',
        dataSource: 'UnindexedTable',
        formPattern: 'ListPage',
      },
      ctx.symbolIndex, // default mock: getSymbolByName always returns undefined
    );
    const text = result?.content[0].text as string;
    // No table Label available — falls back to the resolved object name, same as before
    // this fix (no @Label-style caption is emitted; whatever name the object resolved to).
    expect(text).toMatch(/<Caption xmlns="">[^@<]*MyUnlabeledForm<\/Caption>/);
  });

  it('warns about a STALE datasource table (indexed row, but its file no longer exists on disk)', async () => {
    // Regression: eval/corpus/runs/2026-07-06T17__L1-form-dialog__cb1b73d.json — a
    // rolled-back prior run's table left a phantom `symbols` row. The existence
    // check used to be a bare `SELECT 1 ... WHERE name = ?`, which matched the
    // stale row and silently skipped the warning — the scaffold then produced a
    // form bound to a table with no file on disk (4 build errors, no warning).
    // The packages folder is here and holds another table, so the missing file was deleted.
    const packages = fs.mkdtempSync(path.join(os.tmpdir(), 'stale-table-'));
    const tables = path.join(packages, 'MyModel', 'MyModel', 'AxTable');
    fs.mkdirSync(tables, { recursive: true });
    const staleCtx = buildContext({
      symbolIndex: {
        ...ctx.symbolIndex,
        getReadDb: vi.fn(() => ({
          prepare: vi.fn((sql: string) => ({
            // The nocase symbol lookup (both the dataSource resolution and the
            // staleness check) probes via .all() with `parent_name IS NULL` and
            // carries file_path in the hit. Echo the stale row: it still matches
            // by name — same as a real un-invalidated `symbols` row would — and
            // is only discovered to be gone by the check on its file_path.
            all: vi.fn(() =>
              sql.includes('parent_name IS NULL')
                ? [{ name: 'GoneTable', type: 'table', model: 'MyModel', extends_class: null,
                     file_path: path.join(tables, 'GoneTable.xml') }]
                : []),
            // "closest alternate name" suggestion lookup — no suggestion.
            get: vi.fn(() => undefined),
          })),
        })),
      } as any,
    });

    const result = await handleGenerateSmartForm(
      { name: 'MyStaleForm', modelName: 'MyModel', dataSource: 'GoneTable' },
      staleCtx.symbolIndex,
    );
    fs.rmSync(packages, { recursive: true, force: true });
    const text = result?.content[0].text as string;
    expect(text).toContain('is stale in the index');
    expect(text).toContain('GoneTable');
    expect(text).toContain('update_symbol_index');
  });

  it('expands a template-less pattern deterministically from the catalog', async () => {
    // "Task" has a catalog spec but no hand-written builder
    // template. It used to silently degrade to SimpleList; now the deterministic
    // expander emits the platform's Task structure (single source of truth
    // with the validator) instead of the wrong pattern.
    const result = await handleGenerateSmartForm(
      {
        name: 'MyTaskForm',
        modelName: 'MyModel',
        dataSource: 'MyCustomTable',
        formPattern: 'Task',
      },
      ctx.symbolIndex,
    );
    const text = result?.content[0].text as string;
    // Correct pattern emitted (not degraded to SimpleList) …
    // The platform name is "Task" (alias "Task Single"); "TaskSingle" does not compile.
    expect(text).toContain('<Pattern xmlns="">Task</Pattern>');
    expect(text).not.toContain('<Pattern xmlns="">SimpleList</Pattern>');
    // … and the deterministic-catalog note is shown, not the degrade warning.
    expect(text).toContain('Generated deterministically from the form-pattern catalog');
    expect(text).not.toContain('No dedicated template');
  });

  it('DetailsMaster warns that the Overview FastTab needs a matching table field group', async () => {
    // Regression: eval/corpus/runs/2026-07-07T11__L3-form-add-datasource-lines__cb1b73d.json,
    // eval/corpus/runs/2026-07-07T15__L4-master-security-slice__cb1b73d.json — DetailsMaster's
    // FieldsFieldGroups TabPage always emits <DataGroup>Overview</DataGroup> on its inner Group
    // control, but the scaffold never creates (or checks for) a matching AxTableFieldGroup named
    // "Overview" on the bound table. A brand-new custom table almost never has one, so the very
    // next build silently fails with "Field group 'Overview' does not exist" and no pointer back
    // to this control. This tool has no table-write access to auto-create the field group (and a
    // prior investigation found even a same-session add-field-group call unreliable against
    // xppc's build — unconfirmed without a live VM re-check), so it must surface the dependency
    // loudly instead.
    const result = await handleGenerateSmartForm(
      {
        name: 'MyDetailsForm',
        modelName: 'MyModel',
        dataSource: 'MyCustomTable',
        formPattern: 'DetailsMaster',
      },
      ctx.symbolIndex,
    );
    const text = result?.content[0].text as string;
    expect(text).toContain('<DataGroup>Overview</DataGroup>');
    expect(text).toContain('references a field group named "Overview"');
    expect(text).toContain('MyCustomTable');
    expect(text).toContain('add-field-group');
  });

  it('Dialog (no DataGroup="Overview" anywhere in its template) does NOT emit the field-group warning', async () => {
    // Unlike SimpleList/SimpleListDetails/DetailsMaster (all of which reference a field group
    // named "Overview" somewhere — Grid.DataGroup or the FieldsFieldGroups Group.DataGroup),
    // Dialog's template has no such reference, so the warning must not fire unconditionally.
    const result = await handleGenerateSmartForm(
      {
        name: 'MyDialogForm',
        modelName: 'MyModel',
        dataSource: 'MyCustomTable',
        formPattern: 'Dialog',
      },
      ctx.symbolIndex,
    );
    const text = result?.content[0].text as string;
    expect(text).not.toContain('<DataGroup>Overview</DataGroup>');
    expect(text).not.toContain('references a field group named "Overview"');
  });
});

// ─── suggest_edt ─────────────────────────────────────────────────────────────

describe('suggest_edt', () => {
  let ctx: XppServerContext;

  beforeEach(() => { ctx = buildContext(); });

  it('returns EDT suggestions for a field description', async () => {
    const result = await handleSuggestEdt(
      { fieldName: 'CustAccount' },
      ctx.symbolIndex,
    );
    expect(result?.content[0].text).toContain('CustAccount');
  });

  it('returns no-suggestions message when nothing matches', async () => {
    const result = await handleSuggestEdt(
      { fieldName: 'XyzBizarroObscure999' },
      ctx.symbolIndex,
    );
    // Function always returns JSON with fieldName and suggestions array
    expect(result?.content[0].text).toContain('XyzBizarroObscure999');
  });
});

// ─── analyze_code_patterns ───────────────────────────────────────────────────

describe('analyze_code_patterns', () => {
  let ctx: XppServerContext;

  beforeEach(() => { ctx = buildContext(); });

  it('returns pattern analysis results', async () => {
    (ctx.symbolIndex.analyzeCodePatterns as any).mockReturnValueOnce({
      scenario: 'batch-job',
      totalMatches: 2,
      patterns: [],
      exampleClasses: ['SalesFormLetter', 'SalesFormLetterPost'],
    });

    const result = await analyzeCodePatternsTool(
      req('analyze_code_patterns', { scenario: 'batch-job', classPattern: 'SalesFormLetter' }),
      ctx,
    );
    expect(result.isError).toBeFalsy();
    expect(result.content[0].text).toContain('SalesFormLetter');
  });

  it('returns error when pattern is missing', async () => {
    const result = await analyzeCodePatternsTool(req('analyze_code_patterns', {}), ctx);
    expect(result.isError).toBe(true);
  });
});

// ─── suggest_method_implementation ───────────────────────────────────────────

describe('suggest_method_implementation', () => {
  let ctx: XppServerContext;

  beforeEach(() => { ctx = buildContext(); });

  it('returns implementation suggestions', async () => {
    (ctx.symbolIndex.searchSymbols as any).mockReturnValue([
      makeSymbol({ name: 'validateWrite', type: 'method', parentName: 'CustTable', signature: 'public boolean validateWrite()' }),
    ]);

    const result = await suggestMethodImplementationTool(
      req('suggest_method_implementation', { className: 'CustTable', methodName: 'validateWrite' }),
      ctx,
    );
    expect(result.isError).toBeFalsy();
  });

  it('returns error when required fields are missing', async () => {
    const result = await suggestMethodImplementationTool(req('suggest_method_implementation', {}), ctx);
    expect(result.isError).toBe(true);
  });
});

// ─── analyze_class_completeness ──────────────────────────────────────────────

describe('analyze_class_completeness', () => {
  let ctx: XppServerContext;

  beforeEach(() => { ctx = buildContext(); });

  it('returns completeness report for a class', async () => {
    (ctx.symbolIndex.getSymbolByName as any).mockReturnValue(
      makeSymbol({ name: 'MyHelper', type: 'class' }),
    );
    (ctx.symbolIndex.getClassMethods as any).mockReturnValue([
      makeSymbol({ name: 'run', type: 'method', parentName: 'MyHelper', signature: 'void run()' }),
    ]);

    const result = await analyzeClassCompletenessTool(
      req('analyze_class_completeness', { className: 'MyHelper' }),
      ctx,
    );
    expect(result.isError).toBeFalsy();
    expect(result.content[0].text).toContain('MyHelper');
  });

  it('returns error when className is missing', async () => {
    const result = await analyzeClassCompletenessTool(req('analyze_class_completeness', {}), ctx);
    expect(result.isError).toBe(true);
  });

  it('says nothing was compared when the class has no known pattern', async () => {
    (ctx.symbolIndex.getSymbolByName as any).mockReturnValue(
      makeSymbol({ name: 'ContosoRentalJournal', type: 'class' }),
    );
    (ctx.symbolIndex.getClassMethods as any).mockReturnValue([
      makeSymbol({ name: 'post', type: 'method', parentName: 'ContosoRentalJournal', signature: 'void post()' }),
    ]);

    const result = await analyzeClassCompletenessTool(
      req('analyze_class_completeness', { className: 'ContosoRentalJournal' }),
      ctx,
    );
    const text = result.content[0].text;
    expect(result.isError).toBeFalsy();
    expect(text).toContain('No method suggestions: this class has no known pattern');
    expect(text).not.toContain('appears complete');
    expect(text).not.toContain('Suggested Missing Methods');
    expect(text).toContain('`void post()`');
  });

  it('keeps the "appears complete" wording for a known pattern with nothing missing', async () => {
    (ctx.symbolIndex.getSymbolByName as any).mockReturnValue(
      makeSymbol({ name: 'ContosoRentalHelper', type: 'class' }),
    );
    const result = await analyzeClassCompletenessTool(
      req('analyze_class_completeness', { className: 'ContosoRentalHelper' }),
      ctx,
    );
    expect(result.content[0].text).toContain('No commonly missing methods detected');
    expect(result.content[0].text).not.toContain('no known pattern');
  });

  describe('suggestMissingMethods on a real index', () => {
    let index: XppSymbolIndex;
    let prepared: string[];
    let restore: () => void;

    beforeEach(() => {
      index = new XppSymbolIndex(':memory:', ':memory:');
      const add = (name: string, type: string, parentName?: string, patternType?: string) =>
        index.addSymbol({ name, type, parentName, patternType, filePath: '/x.xml', model: 'ContosoExt' } as any);

      // Known pattern by name suffix.
      add('ContosoRentalHelper', 'class');
      add('run', 'method', 'ContosoRentalHelper');
      for (const peer of ['ContosoBillingHelper', 'ContosoStockHelper']) {
        add(peer, 'class');
        add('run', 'method', peer);
        add('validate', 'method', peer);
      }
      // Known pattern by indexed pattern type.
      add('ContosoRentalPosting', 'class', undefined, 'Service');
      add('ContosoBillingService', 'class');
      add('process', 'method', 'ContosoBillingService');
      // No pattern, and a class whose name merely ends in "Unknown".
      add('ContosoRentalJournal', 'class');
      add('post', 'method', 'ContosoRentalJournal');
      add('ContosoRentalStateUnknown', 'class');
      add('describeState', 'method', 'ContosoRentalStateUnknown');

      // Record the SQL prepared from here on.
      prepared = [];
      const db = (index as any).db;
      const real = db.prepare.bind(db);
      const spy = vi.spyOn(db, 'prepare').mockImplementation(((sql: string) => {
        prepared.push(sql);
        return real(sql);
      }) as any);
      restore = () => spy.mockRestore();
    });

    afterEach(() => { restore(); index.close(); });

    const similarClassQueries = () => prepared.filter(sql => /parent_name LIKE/.test(sql));

    it('suggests methods from classes with the same name suffix', () => {
      const suggestions = index.suggestMissingMethods('ContosoRentalHelper');
      expect(suggestions.map(s => s.methodName)).toEqual(['validate']);
      expect(suggestions[0]).toMatchObject({ frequency: 2, totalClasses: 2, percentage: 100 });
      expect(similarClassQueries()).toHaveLength(1);
    });

    it('suggests methods for a class whose pattern comes from the index', () => {
      expect(index.suggestMissingMethods('ContosoRentalPosting').map(s => s.methodName))
        .toEqual(['process']);
    });

    it('returns nothing, and issues no similar-class query, for an unknown pattern', () => {
      expect(index.suggestMissingMethods('ContosoRentalJournal')).toEqual([]);
      expect(similarClassQueries()).toEqual([]);
    });

    it('no longer suggests methods from a class that is only named "…Unknown"', () => {
      const names = index.suggestMissingMethods('ContosoRentalJournal').map(s => s.methodName);
      expect(names).not.toContain('describeState');
    });

    it('returns nothing for a class that is not in the index', () => {
      expect(index.suggestMissingMethods('ContosoNoSuchClass')).toEqual([]);
    });
  });
});

// ─── get_api_usage_patterns ──────────────────────────────────────────────────

describe('get_api_usage_patterns', () => {
  let ctx: XppServerContext;

  beforeEach(() => { ctx = buildContext(); });

  it('returns API usage patterns for a class', async () => {
    (ctx.symbolIndex.searchSymbols as any).mockReturnValue([
      makeSymbol({ name: 'LedgerJournalCheckPost', type: 'class', model: 'ApplicationSuite' }),
    ]);

    const result = await getApiUsagePatternsTool(
      req('get_api_usage_patterns', { apiName: 'LedgerJournalCheckPost' }),
      ctx,
    );
    expect(result.isError).toBeFalsy();
  });

  it('returns error when apiName is missing', async () => {
    const result = await getApiUsagePatternsTool(req('get_api_usage_patterns', {}), ctx);
    expect(result.isError).toBe(true);
  });
});

// ─── get_table_patterns ──────────────────────────────────────────────────────

describe('get_table_patterns', () => {
  let ctx: XppServerContext;

  beforeEach(() => { ctx = buildContext(); });

  it('returns table creation patterns', async () => {
    const result = await handleGetTablePatterns({ tableGroup: 'Main' }, ctx.symbolIndex);
    expect(result?.content[0].text).toMatch(/pattern/i);
  });
});

// ─── get_form_patterns ───────────────────────────────────────────────────────

describe('get_form_patterns', () => {
  let ctx: XppServerContext;

  beforeEach(() => { ctx = buildContext(); });

  it('returns form creation patterns', async () => {
    (ctx.symbolIndex.searchSymbols as any).mockReturnValue([
      makeSymbol({ name: 'SalesTable', type: 'form', model: 'ApplicationSuite' }),
    ]);

    const result = await handleGetFormPatterns({ tableName: 'SalesTable' }, ctx.symbolIndex);
    expect(result?.content[0].text).toMatch(/SalesTable|pattern|form/i);
  });
});
