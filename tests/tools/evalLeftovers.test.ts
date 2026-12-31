/** H-082 to H-086 and the small findings of the eval runs of 2026-12-17. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { XppSymbolIndex } from '../../src/metadata/symbolIndex.js';
import { getKnowledgeTool, renderTopicBatch } from '../../src/tools/knowledge/getKnowledge';
import { lookupErrorFix } from '../../src/tools/knowledge/d365foErrorHelp';
import { getLabelInfoTool } from '../../src/tools/readers/getLabelInfo';
import { codeGenTool } from '../../src/tools/smart/codeGen';
import { handleGenerateSmartForm } from '../../src/tools/smart/generateSmartForm';
import { handleGenerateSmartReport } from '../../src/tools/smart/generateSmartReport';
import { prepareCreateTool } from '../../src/tools/prepare/prepareCreate';
import { runRules } from '../../src/tools/analysis/validateXpp';
import { XmlTemplateGenerator } from '../../src/tools/xml/xmlTemplateGenerator';
import { FormPatternTemplates } from '../../src/utils/formPatternTemplates';

const call = (args: Record<string, unknown>) => ({ method: 'tools/call', params: { name: 'x', arguments: args } }) as any;
const textOf = (r: any): string => r.content[0].text;
const knowledge = async (args: Record<string, unknown>) => textOf(await getKnowledgeTool(call({ kind: 'knowledge', ...args })));

const open: XppSymbolIndex[] = [];
const originalPlatform = process.platform;
// Off Windows the scaffolds return the XML; on it, they write the files.
beforeEach(() => Object.defineProperty(process, 'platform', { value: 'linux' }));
afterEach(() => {
  Object.defineProperty(process, 'platform', { value: originalPlatform });
  for (const i of open.splice(0)) i.close?.();
});
function makeIndex(rows: Array<[name: string, type: string, parent: string | null, snippet?: string]>): XppSymbolIndex {
  const index: any = new XppSymbolIndex(':memory:', ':memory:');
  open.push(index);
  const ins = index.db.prepare(`INSERT INTO symbols (name, type, parent_name, source_snippet, model, file_path) VALUES (?, ?, ?, ?, 'ContosoCore', 'K:\\none.xml')`);
  for (const [name, type, parent, snippet] of rows) ins.run(name, type, parent, snippet ?? null);
  return index;
}

describe('get_knowledge', () => {
  it('does not find the keyword "er" inside a word', async () => {
    for (const topic of ['event-handlers', 'number sequence']) {
      expect(await knowledge({ topic }), topic).not.toContain('Electronic Reporting (ER) —');
    }
    expect(await knowledge({ topic: 'ER' })).toContain('Electronic Reporting (ER) —');
  });

  it('answers every topic of a batch', async () => {
    const text = await knowledge({ topics: ['collections Set Map', 'string functions', 'systest'] });
    expect(text).toContain('SysTestCase');
    expect(text).not.toContain('NOT included');
    expect(text.length).toBeLessThan(16_000);
  });

  it('gives whole entries within the cap and names the rest by id', async () => {
    const text = await knowledge({ topic: 'ssrs report' });
    expect(text.length).toBeLessThan(16_000);
    expect(text).toMatch(/_Also matched, not shown: `[\w-]+`.*Ask for one by its id\._$/);
  });

  it('says first what a batch left out, where the response cap cannot cut it', () => {
    const text = renderTopicBatch([{ topic: 'a', text: 'x'.repeat(90) }, { topic: 'b', text: 'y'.repeat(90) }], 'knowledge', 100);
    expect(text.indexOf('Not included: b')).toBeLessThan(text.indexOf('xxx'));
  });

  it('knows the two errors the evals met', () => {
    expect(lookupErrorFix('BPErrorEDTNotMigrated: CustGroup')?.fix.join(' ')).toContain('fieldIgnoreEdtRelation');
    expect(lookupErrorFix("'pattern' is not declared.")?.title).toBe('NotDeclared');
    expect(lookupErrorFix('COC002 [ExtensionOf] class not declared final')?.title ?? '').not.toMatch(/not ?declared/i);
  });
});

describe('generate_object(pattern="systest")', () => {
  const index = () => makeIndex([
    ['ContosoDiscount', 'class', null],
    ['percentFor', 'method', 'ContosoDiscount', '/// <summary>Not a static text.</summary>\npublic static Percent percentFor(Qty _qty)\n{'],
    ['apply', 'method', 'ContosoDiscount', '/// <summary>No static here.</summary>\npublic void apply()\n{\n    static'],
  ]);
  const scaffold = async (args: Record<string, unknown>) =>
    textOf(await codeGenTool(call({ pattern: 'systest', name: 'ContosoDiscount', ...args }), { symbolIndex: index() }));

  it('names the test class as asked', async () => {
    const text = await scaffold({ className: 'ContosoDiscountOwnTest', testMethods: ['apply'] });
    expect(text).toContain('class ContosoDiscountOwnTest extends SysTestCase');
    expect(text).toContain('run_systest_class(className="ContosoDiscountOwnTest")');
    expect(text).not.toContain('ContosoDiscountTest');
  });

  it('calls a static method on the class, an instance method on an instance', async () => {
    const both = await scaffold({ testMethods: ['percentFor', 'apply'] });
    expect(both).toContain('ContosoDiscount::percentFor(...)');
    expect(both).toContain('instance.apply(...)');
    expect(await scaffold({ testMethods: ['percentFor'] })).not.toContain('new ContosoDiscount()');
  });
});

describe('scaffolded report', () => {
  it('heads a column with the label of its EDT and keeps a parameter off the name of a table', async () => {
    const index: any = makeIndex([['CustGroup', 'table', null]]);
    const edt = index.db.prepare(`INSERT INTO edt_metadata (edt_name, extends, label, model) VALUES (?, ?, ?, 'ContosoCore')`);
    edt.run('ContosoGroupId', 'ContosoGroupBase', null);
    edt.run('ContosoGroupBase', null, '@SYS11904');
    const text = textOf(await handleGenerateSmartReport({
      name: 'ContosoGroups', modelName: 'MyModel',
      fields: [{ name: 'CustGroup', edt: 'ContosoGroupId' }, { name: 'Note', edt: 'ContosoNote', label: 'Our <note>' }],
      contractParams: [{ name: 'CustGroup', type: 'CustGroupId' }, { name: 'FromDate', type: 'TransDate' }],
    } as any, index));
    expect(text).toContain('<Value>=Labels!@SYS11904</Value>');
    expect(text).toContain('<Value>Our &lt;note&gt;</Value>');
    expect(text).toContain('CustGroupId custGroupFilter = contract.parmCustGroup();');
    expect(text).toContain('TransDate FromDate = contract.parmFromDate();');
    expect(text).toContain('public TransDate parmFromDate(TransDate _fromDate = fromDate)');
  });

  it('defines a contract parameter alike in the report and in its RDL', () => {
    const xml = XmlTemplateGenerator.generateAxReportXml('ContosoRentReport', {
      contractParams: [
        { name: 'CustGroup', dataType: 'System.String' }, { name: 'FromDate', dataType: 'System.DateTime' },
        { name: 'Copies', dataType: 'System.Int32' }, { name: 'ShowAll', dataType: 'System.Boolean' },
      ],
    }).replace(/&lt;/g, '<').replace(/&gt;/g, '>');
    const read = (name: string) => {
      const own = new RegExp(`<AxReportParameterBase[^>]*>\\s*<Name>${name}</Name>[\\s\\S]*?</AxReportParameterBase>`).exec(xml)![0];
      const rdl = new RegExp(`<ReportParameter Name="${name}">[\\s\\S]*?</ReportParameter>`).exec(xml)![0];
      const flags = (part: string) => ['AllowBlank', 'Nullable'].map(f => part.includes(`<${f}>true</${f}>`));
      return [/<DataType>(\w+)/.exec(rdl)![1], flags(own), flags(rdl)];
    };
    expect(read('CustGroup')).toEqual(['String', [true, true], [true, true]]);
    expect(read('FromDate')).toEqual(['DateTime', [true, true], [true, true]]);
    expect(read('Copies')).toEqual(['Integer', [false, false], [false, false]]);
    expect(read('ShowAll')).toEqual(['Boolean', [false, false], [false, false]]);
  });
});

describe('replies the eval wave of 2026-12-31 found misleading', () => {
  it('suggests the EDT that fields of the same name use', async () => {
    const index = makeIndex([['SysGroup', 'edt', null], ['CustGroupId', 'edt', null]]);
    index.addSymbol({ name: 'CustGroup', type: 'field', parentName: 'CustTable', signature: 'CustGroupId', filePath: 'x', model: 'Foundation' });
    const text = textOf(await prepareCreateTool({ method: 'tools/call', params: { name: 'prepare_create', arguments: {
      goal: 'rent', objectType: 'table', objectName: 'ContosoRent', fieldsHint: ['CustGroup'] } } } as any, { symbolIndex: index } as any));
    expect(text).toContain('CustGroup → CustGroupId (used by existing CustGroup fields), SysGroup');
  });

  it('asks for no alternate key on a temporary table', () => {
    const rules = (type: string) => runRules(`<AxTable><Name>ContosoTmp</Name><Indexes />${type}</AxTable>`, 'xml-table').map(v => v.rule);
    expect(rules('')).toContain('XML001');
    expect(rules('<TableType>TempDB</TableType>')).not.toContain('XML001');
    expect(rules('<TableType>InMemory</TableType>')).not.toContain('XML001');
  });
});

describe('scaffolded form', () => {
  it('takes the fields in the order the table declares them', async () => {
    const index = makeIndex([
      ['ContosoRent', 'table', null],
      ['RentId', 'field', 'ContosoRent'], ['Status', 'field', 'ContosoRent'], ['Amount', 'field', 'ContosoRent'],
    ]);
    const text = textOf(await handleGenerateSmartForm({ name: 'ContosoRentForm', formPattern: 'SimpleList', dataSource: 'ContosoRent', modelName: 'MyModel' } as any, index));
    const bound = [...text.matchAll(/<DataField>(\w+)<\/DataField>/g)].map(m => m[1]);
    expect([...new Set(bound)]).toEqual(['RentId', 'Status', 'Amount']);
  });

  it('shows each field on one tab of a DetailsMaster', () => {
    const xml = FormPatternTemplates.buildDetailsMaster({ formName: 'ContosoRent', gridFields: ['A1', 'B1', 'C1'] });
    const tabs = [...xml.matchAll(/<Name>((?:Overview|General)_\w+)<\/Name>/g)].map(m => m[1]);
    expect(tabs).toEqual(['Overview_A1', 'Overview_B1', 'General_C1']);
  });
});

describe('labels(action="info") with no filter', () => {
  it('stays under the response cap and says how many files it leaves out', async () => {
    const files = Array.from({ length: 900 }, (_, i) => ({ labelFileId: `Contoso${i}`, model: `ContosoModel${i}`, languages: 'en-US' }));
    const text = textOf(await getLabelInfoTool(call({}), { symbolIndex: { getLabelFileIds: () => files } } as any));
    expect(text.length).toBeLessThan(12_000);
    expect(text).toContain('860 more label files are not listed. Pass model or labelFileId');
  });
});
