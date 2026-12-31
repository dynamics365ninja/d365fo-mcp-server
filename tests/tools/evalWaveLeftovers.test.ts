/** Replies the eval wave of 2026-12-31 found incomplete or misleading. */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runRules } from '../../src/tools/analysis/validateXpp';
import { TABLE_EVENTS } from '../../src/tools/knowledge/eventHandlerRows';
import { getKnowledgeTool } from '../../src/tools/knowledge/getKnowledge';
import { tryBridgeApiUsageCallers, tryBridgeReport, tryBridgeTable } from '../../src/bridge/bridgeAdapter';
import { xppKnowledgeTool } from '../../src/tools/knowledge/xppKnowledge';
import { buildFindMethods } from '../../src/tools/smart/generateFindMethods';
import { replaceReferences } from '../../src/tools/write/renameLabel';
import { ModifyD365FileArgsSchema } from '../../src/tools/write/modifyD365File';
import { suggestMethodImplementationTool } from '../../src/tools/smart/suggestImplementation';
import { codeGenTool } from '../../src/tools/smart/codeGen';
import { FormPatternTemplates } from '../../src/utils/formPatternTemplates';
import { inGitWorkTree } from '../../src/utils/gitWorkTree';
import { ensureXppDocComment } from '../../src/utils/xppDocGen';
import { reindentXppSource } from '../../src/utils/xppFormat';

const textOf = (r: any): string => r.content[0].text;

describe('an attribute list over several lines', () => {
  const method = [
    '[',
    '        DataMemberAttribute(\'Names\'),',
    '        SysOperationLabelAttribute(literalStr("[x"))',
    '    ]',
    '    public int parmNames(int _names = names)',
    '    {',
    '        return names;',
    '    }',
  ].join('\n');

  it('keeps the signature at the level of the method', () => {
    const lines = reindentXppSource(method).split('\n');
    expect(lines.slice(0, 6)).toEqual([
      '    [',
      '        DataMemberAttribute(\'Names\'),',
      '        SysOperationLabelAttribute(literalStr("[x"))',
      '    ]',
      '    public int parmNames(int _names = names)',
      '    {',
    ]);
    expect(reindentXppSource(lines.join('\n'))).toBe(lines.join('\n'));
  });

  it('gets the documentation of its method', () => {
    const documented = ensureXppDocComment(method);
    expect(documented).toMatch(/^\s*\/\/\/ <summary>/);
    expect(documented).toContain('<param name="_names">');
    expect(documented).toContain('/// <returns>');
  });

  it('is not a container assignment in a body', () => {
    const source = '    void run()\n    {\n        [first,\n         second] = this.pair();\n        first = 1;\n    }';
    expect(reindentXppSource(source)).toBe(source);
  });
});

describe('get_object_info(table)', () => {
  const table = {
    name: 'ContosoRent', tabletype: 'TempDB', relations: [], methods: [],
    fields: [{ name: 'Status', fieldType: 'Enum', enumType: 'ContosoStatus', mandatory: false }],
    fieldGroups: [{ name: 'Overview', fields: ['Status', 'RentId'] }],
    indexes: [{ name: 'RentIdx', allowDuplicates: false, alternateKey: true, fields: ['RentId'] }],
  };
  const read = async (xml: string | null) => textOf(await tryBridgeTable(
    { isReady: true, metadataAvailable: true, readTable: vi.fn(async () => table) } as any,
    'ContosoRent', 0, 0, undefined, { readXml: async () => xml }));

  it('names the enum, the field groups and the alternate key', async () => {
    const text = await read(null);
    expect(text).toContain('- **Status**: Enum: ContosoStatus');
    expect(text).toContain('- **Overview**: Status, RentId');
    expect(text).toContain('**(unique)** **(alternate key)**');
    expect(text).toContain('**TableType:** TempDB');
  });

  it('reads the properties of the table, not those of a field', async () => {
    const text = await read('<AxTable><Name>ContosoRent</Name><TitleField1>RentId</TitleField1><FieldGroups />' +
      '<Fields><AxTableField><ConfigurationKey>LedgerBasic</ConfigurationKey></AxTableField></Fields></AxTable>');
    expect(text).toContain('**TitleField1:** RentId');
    expect(text).not.toContain('LedgerBasic');
  });

  it('shows the delete rules, which only the XML has', async () => {
    const parent = await read('<AxTable><FormRef>ContosoRentMI</FormRef><DeleteActions>\r\n<AxTableDeleteAction>\r\n<Name>Lines</Name>\r\n' +
      '<DeleteAction>Cascade</DeleteAction>\r\n<Table>ContosoRentLine</Table>\r\n</AxTableDeleteAction>\r\n</DeleteActions><Fields /></AxTable>');
    expect(parent).toContain('**FormRef:** ContosoRentMI');
    expect(parent).toContain('**Delete actions:** ContosoRentLine (Cascade)');
    const relation = (name: string, rule = '') => `<AxTableRelation>\n<Name>${name}</Name>\n${rule}<RelatedTable>CustTable</RelatedTable>\n</AxTableRelation>`;
    const line = textOf(await tryBridgeTable(
      { isReady: true, metadataAvailable: true, readTable: vi.fn(async () => ({ ...table, relations: ['Header', 'Cust'].map(name => ({ name, relatedTable: 'CustTable', constraints: [] })) })) } as any,
      'ContosoRent', 0, 0, undefined,
      { relations: true, readXml: async () => `<AxTable><Relations>${relation('Header', '<OnDelete>Cascade</OnDelete>\n')}${relation('Cust')}</Relations></AxTable>` }));
    expect(line).toContain('- **Header** → CustTable (OnDelete Cascade)\n');
    expect(line).toContain('- **Cust** → CustTable\n');
  });
});

describe('get_knowledge', () => {
  it('answers an id with that entry only', async () => {
    const text = textOf(await xppKnowledgeTool({ params: { arguments: { topic: 'sysoperation-ui-attributes' } } } as any));
    expect(text.match(/^## .*/gm)).toEqual(['## SysOperation dialog: grouping, order and visibility from the contract']);
  });

  it('knows an attribute by its full name', async () => {
    const text = textOf(await xppKnowledgeTool({ params: { arguments: { topic: 'SysOperationGroupAttribute' } } } as any));
    expect(text.split('\n')[0]).toBe('## SysOperation dialog: grouping, order and visibility from the contract');
  });

  it.each([['delete actions', '## Delete rules of a table'], ['data contracts', '## SysOperation Framework'], ['string functions', '## Run-Time (Predefined) Functions']])(
    '%s: the topic about it comes first', async (topic, title) => {
      const text = textOf(await xppKnowledgeTool({ params: { arguments: { topic } } } as any));
      expect(text.slice(0, title.length)).toBe(title);
    });
});

describe('table events', () => {
  it('are values of DataEventType', () => {
    // From the shipped enum; ValidatedInsert, Initialized and InitValue are none of them.
    const shipped = 'Inserting Inserted Updating Updated Deleting Deleted ValidatingWrite ValidatedWrite ValidatingDelete ValidatedDelete ' +
      'InitializingRecord InitializedRecord ValidatingField ValidatedField ModifyingField ModifiedField ValidatingFieldValue ValidatedFieldValue ' +
      'ModifyingFieldValue ModifiedFieldValue DefaultingField DefaultedField DefaultingRow DefaultedRow';
    expect([...TABLE_EVENTS].sort()).toEqual(shipped.split(' ').sort());
  });
});

describe('several topics in one call', () => {
  it('gives an entry once when two topics mean it', async () => {
    const text = textOf(await getKnowledgeTool(
      { method: 'tools/call', params: { name: 'get_knowledge', arguments: { topics: ['event-handlers', 'event handlers'] } } } as any));
    expect(text.match(/^## Event Handlers & Delegates/gm)).toHaveLength(1);
    expect(text).toContain("(`event-handlers`): given above.");
  });
});

describe('API usage', () => {
  it('says that the list was cut at the limit', async () => {
    const usage = (totalCallers: number) => ({ apiName: 'X', totalCallers, uniqueClasses: 1, callersByClass: [{ callerClass: 'ContosoRent', callCount: totalCallers, methods: [] }] });
    const read = async (n: number) => textOf(await tryBridgeApiUsageCallers({ isReady: true, xrefAvailable: true, findApiUsageCallers: async () => usage(n) } as any, 'X'));
    expect(await read(200)).toContain('200+ from');
    expect(await read(199)).toContain('199 from');
  });
});

describe('generated code', () => {
  const generate = async (args: Record<string, unknown>) =>
    textOf(await codeGenTool({ method: 'tools/call', params: { name: 'generate_code', arguments: args } } as any));

  it('advises DataEventHandler for table events', async () => {
    const text = await generate({ pattern: 'event-handler', name: 'ContosoRent' });
    expect(text).toContain('repeating the [DataEventHandler] method');
    expect(text).not.toContain('repeating the [SubscribesTo]');
  });

  it('handles the table events asked for, and only those', async () => {
    const text = await generate({ pattern: 'event-handler', name: 'ContosoRent', events: ['onInserting', 'DataEventType::ModifiedField', 'validatingwrite'] });
    expect([...text.matchAll(/DataEventType::(\w+)\)\]/g)].map(m => m[1])).toEqual(['Inserting', 'ModifiedField', 'ValidatingWrite']);
    expect(text).toContain('ModifyFieldEventArgs modifyArgs = _e as ModifyFieldEventArgs;');
    expect(text).toContain('ValidateEventArgs validateArgs = _e as ValidateEventArgs;');
    expect(text).toContain('Handles Inserting, ModifiedField, ValidatingWrite of');
  });

  it('keeps its two events without a list, and says how to choose', async () => {
    const text = await generate({ pattern: 'event-handler', name: 'ContosoRent' });
    expect([...text.matchAll(/DataEventType::(\w+)\)\]/g)].map(m => m[1])).toEqual(['Inserted', 'ValidatedWrite']);
    expect(text).toContain('params: {"events": ["Inserting"]}');
  });

  it('refuses an event that no table has', async () => {
    const text = await generate({ pattern: 'event-handler', name: 'ContosoRent', events: 'Inserting, onInitValue' });
    expect(text).toContain('Not an event of a table: onInitValue. Nothing was generated.');
    expect(text).toContain('InitializedRecord');
  });

  it('says that raw texts are placeholders for labels', async () => {
    expect(await generate({ pattern: 'sysoperation', name: 'ContosoRentJob' })).toContain('replace them with labels');
  });

  it('asks for TestEssentials only with the attributes that need it', async () => {
    const text = await generate({ pattern: 'systest', name: 'ContosoRentJob' });
    expect(text).not.toContain('must reference **TestEssentials**');
    expect(text).toContain('only if you add [SysTestCategory]');
  });
});

describe('analyze_code(mode="implementations")', () => {
  it('suggests the access and super() of the examples', async () => {
    const example = { className: 'ContosoRentModule', methodName: 'loadModule', signature: 'void loadModule()', sourceSnippet: 'protected void loadModule()\n{\n    super();\n}' };
    const ctx = { symbolIndex: { findSimilarMethods: () => [example, example] } } as any;
    const text = textOf(await suggestMethodImplementationTool(
      { method: 'tools/call', params: { name: 'x', arguments: { className: 'ContosoRentModule', methodName: 'loadModule' } } } as any, ctx));
    expect(text).toContain('```xpp\nprotected void loadModule()\n{\n    super();');
  });
});

describe('validate_code on the XML of a table', () => {
  const xml = (method: string) => [
    '<?xml version="1.0" encoding="utf-8"?>', '<AxTable xmlns:i="http://www.w3.org/2001/XMLSchema-instance">', '\t<Name>ContosoRent</Name>',
    '\t<SourceCode>', '\t\t<Declaration><![CDATA[', 'public class ContosoRent extends common', '{', '}', ']]></Declaration>',
    '\t\t<Methods>', '\t\t\t<Method>', '\t\t\t\t<Name>init</Name>', '\t\t\t\t<Source><![CDATA[', ...method.split('\n'), ']]></Source>',
    '\t\t\t</Method>', '\t\t</Methods>', '\t</SourceCode>', '</AxTable>'].join('\n');

  it('takes the CDATA markers for no bracket', () => {
    expect(runRules(xml('public void init()\n{\n    super();\n}'), 'xml-table').filter(v => v.severity === 'error')).toEqual([]);
  });

  it('still finds an error in a method, on its line of the file', () => {
    const found = runRules(xml('public void init()\n{\n    int i = strLen("a";\n}'), 'xml-table').filter(v => v.rule === 'LEX001');
    expect(found.map(v => v.line)).toEqual([16]);
  });
});

describe('get_object_info(report)', () => {
  it('names the source of the fields and the own parameters', async () => {
    const field = (name: string) => `<AxReportDataSetField>\n<Name>${name}</Name>\n<Alias>ContosoRentTmp.1.${name}</Alias>\n</AxReportDataSetField>`;
    const parameter = (name: string) => `<AxReportDataSetParameter>\n<Name>${name}</Name>\n<DataType>System.String</DataType>\n</AxReportDataSetParameter>`;
    const xml = `<AxReport><DataSets><AxReportDataSet xmlns="">\n<Name>RentDS</Name>\n<Fields>${field('RentId')}</Fields><Parameters>${parameter('AX_CompanyName')}${parameter('CustGroup')}</Parameters></AxReportDataSet></DataSets></AxReport>`;
    const bridge = { isReady: true, metadataAvailable: true, readReport: async () => ({ name: 'ContosoRent', dataSets: [{ name: 'RentDS', fields: [{ name: 'RentId' }] }] }) } as any;
    const text = textOf(await tryBridgeReport(bridge, 'ContosoRent', async () => xml));
    expect(text).toContain('| RentId | ContosoRentTmp.1.RentId |');
    expect(text).toContain('Parameters: CustGroup (System.String)\n');
  });
});

describe('renaming a label', () => {
  it('follows both forms of its id', () => {
    const r = replaceReferences('literalStr("@ContosoExt:Old") \'ContosoExt:Old\' "ContosoExt:OldToo" x ContosoExt:Old y', 'ContosoExt', 'Old', 'New');
    expect(r).toEqual({ newContent: 'literalStr("@ContosoExt:New") \'ContosoExt:New\' "ContosoExt:OldToo" x ContosoExt:Old y', count: 2 });
  });
});

describe('generated find methods', () => {
  it('document their parameters and result', () => {
    const code = buildFindMethods({ name: 'ContosoRent' } as any, [{ field: 'RentId', type: 'ContosoRentId' }] as any);
    expect(code.match(/<param name="_rentId">/g)).toHaveLength(2);
    expect(code.match(/<param name="_forUpdate">/g)).toHaveLength(2);
    expect(code.match(/<returns>/g)).toHaveLength(3);
  });
});

describe('bpCheck of d365fo_file', () => {
  it('survives the parsing of the arguments', () => {
    expect(ModifyD365FileArgsSchema.parse({ objectType: 'class', objectName: 'ContosoRent', operation: 'add-method', bpCheck: true }).bpCheck).toBe(true);
  });
});

describe('DetailsMaster overview group', () => {
  const overview = (gridFields: string[]) =>
    FormPatternTemplates.buildDetailsMaster({ formName: 'ContosoRent', gridFields, gridDataGroup: 'Overview' })
      .split('<Name>OverviewGroup</Name>')[1].split('<Name>TabPageGeneral</Name>')[0];

  it('is bound to the field group only when it holds all its fields', () => {
    expect(overview(['A1'])).toContain('<DataGroup>Overview</DataGroup>');
    expect(overview(['A1', 'B1', 'C1'])).not.toContain('<DataGroup>');
  });
});

describe('inGitWorkTree', () => {
  let dir = '';
  afterEach(() => { if (dir) fs.rmSync(dir, { recursive: true, force: true }); dir = ''; });

  it('finds the repository above a deleted file', () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'git-work-tree-'));
    const file = path.join(dir, 'ContosoExt', 'AxClass', 'ContosoRent.xml');
    expect(inGitWorkTree(file)).toBe(false);
    fs.mkdirSync(path.join(dir, '.git'));
    expect(inGitWorkTree(file)).toBe(true);
  });
});
