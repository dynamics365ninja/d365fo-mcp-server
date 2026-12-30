/** find_references: the reports that use a field, table method, enum, label or report. */

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearObjectRows, writeObjectRows } from '../../src/metadata/objectRows';
import { reportReferences } from '../../src/metadata/reportReferences';
import { XppSymbolIndex } from '../../src/metadata/symbolIndex';
import { findReferencesTool } from '../../src/tools/analysis/findReferences';
import { reportTarget } from '../../src/tools/analysis/reportUses';
import { indexOneFile } from '../../src/tools/sdlc/updateSymbolIndex';
import { structuredSize, withStructuredContent } from '../../src/utils/structuredOutput';

const dataSet = (name: string, ...fields: Array<[name: string, alias: string]>) =>
  `<AxReportDataSet xmlns=""><Name>${name}</Name><Fields>${fields
    .map(
      ([n, a]) =>
        `<AxReportDataSetField><Name>${n}</Name><Alias>${a}</Alias><Caption>@SYS1</Caption></AxReportDataSetField>`,
    )
    .join('')}</Fields></AxReportDataSet>`;
const value = (expression: string, element = 'Value') => `&lt;${element}&gt;=${expression}&lt;/${element}&gt;`;

describe('reportReferences', () => {
  it('links a data set field to its table field and counts its uses in the design', () => {
    const xml =
      dataSet('CustDS', ['Amount', 'CustTrans.1.AmountCur'], ['Voucher', 'CustTrans.1.Voucher']) +
      value('Sum(Fields!Amount.Value) + fields!amount.Value') +
      value('Fields!Amount.Value');
    expect(reportReferences(xml)).toEqual([
      { kind: 'field', target: 'CustTrans.AmountCur', place: 'CustDS.Amount', uses: 3 },
      { kind: 'field', target: 'CustTrans.Voucher', place: 'CustDS.Voucher', uses: 0 },
    ]);
  });

  it('reads a table method, an array element and an enum shown by name or label', () => {
    const xml = dataSet(
      'DS',
      ['itemName', 'InventTable.1.itemName()'],
      ['Dim2', 'LedgerTmp.2.Dimension[2]'],
      ['Cost', 'LedgerTmp.1.LedgerDimension.CostCenter-x'],
      ['Blocked', 'CustTable.1.Blocked:NAME(CustVendorBlocked)'],
    );
    expect(reportReferences(xml).map(r => `${r.kind} ${r.target}`)).toEqual([
      'method InventTable.itemName',
      'field LedgerTmp.Dimension',
      'field LedgerTmp.LedgerDimension',
      'field CustTable.Blocked',
      'enum CustVendorBlocked',
    ]);
  });

  it('does not guess which data set a field name of the design means', () => {
    const xml =
      dataSet('A', ['ItemId', 'InventTable.1.ItemId']) +
      dataSet('B', ['ItemId', 'SalesLine.1.ItemId']) +
      value('Fields!ItemId.Value');
    expect(reportReferences(xml).map(r => r.uses)).toEqual([null, null]);
  });

  it('leaves out parameters and the values of an enum data set', () => {
    const xml = `${dataSet('EnumDS', ['Name', 'Name'])}<AxReportDataSetParameter><Name>P</Name><Alias>AX_CompanyName</Alias></AxReportDataSetParameter>`;
    expect(reportReferences(xml)).toEqual([]);
  });

  it('reads labels in expressions, escaped or plain, but not a caption that is only a label', () => {
    const xml =
      `<Caption>=Labels!@SYS2</Caption><Caption>@SYS1</Caption>${value('iif(1 &amp;lt;&amp;gt; 2, Labels!@SYS5209, Labels!@SYS5209)', 'Hidden')}` +
      `&lt;Value Name="a"&gt;=Labels!@ContosoExt:Order.Value&lt;/Value&gt;`;
    expect(reportReferences(xml)).toEqual([
      { kind: 'label', target: '@SYS2', place: 'Caption', uses: 1 },
      { kind: 'label', target: '@SYS5209', place: 'Hidden', uses: 2 },
      { kind: 'label', target: '@ContosoExt:Order', place: 'Value', uses: 1 },
    ]);
  });

  it('reads the reports it opens', () => {
    const xml =
      '&lt;Drillthrough&gt;\n&lt;ReportName&gt;CustInvoice.Report&lt;/ReportName&gt;\n&lt;/Drillthrough&gt;' +
      '&lt;Subreport Name="S"&gt;&lt;Left&gt;Drillthrough&lt;/Left&gt;&lt;ReportName&gt;CustAging.Report&lt;/ReportName&gt;';
    expect(reportReferences(xml)).toEqual([
      { kind: 'report', target: 'CustInvoice', place: 'Drillthrough', uses: 1 },
      { kind: 'report', target: 'CustAging', place: 'Subreport', uses: 1 },
    ]);
  });
});

describe('reportTarget', () => {
  it.each([
    ['CustTrans.AmountCur', undefined, undefined, ['field', 'method'], 'CustTrans.AmountCur'],
    ['CustTrans.AmountCur', 'field', undefined, ['field'], 'CustTrans.AmountCur'],
    ['itemName()', 'method', 'InventTable', ['method'], 'InventTable.itemName'],
    ['/Tables/CustTrans/Fields/AmountCur', undefined, undefined, ['field'], 'CustTrans.AmountCur'],
    ['/Enums/NoYes', undefined, undefined, ['enum'], 'NoYes'],
    ['NoYes', 'enum', undefined, ['enum'], 'NoYes'],
    ['CustInvoice', 'report', undefined, ['report'], 'CustInvoice'],
    ['/Labels/@SYS1', undefined, undefined, ['label'], '@SYS1'],
    ['SYS1', 'label', undefined, ['label'], '@SYS1'],
  ])('%s (%s)', (target, type, owner, kinds, name) => {
    expect(reportTarget(target, type, owner)).toEqual({ kinds, name });
  });

  it.each([
    ['CustTable', 'table'],
    ['/Tables/CustTable', undefined],
    ['CustTable.AccountIdx', 'index'],
    ['NoYes::Yes', 'enum'],
    ['Form.DataSource.method', undefined],
    ['CustTable', 'class'],
  ])('is nothing a report names: %s (%s)', (target, type) => {
    expect(reportTarget(target, type)).toBeNull();
  });
});

const open: XppSymbolIndex[] = [];
const dirs: string[] = [];
afterEach(() => {
  for (const ix of open.splice(0)) ix.close();
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

/** Reports as [name, model, xml]; without xml: indexed before their references were read. */
function makeIndex(...reports: Array<[name: string, model: string, xml?: string]>): XppSymbolIndex {
  const ix = new XppSymbolIndex(':memory:', ':memory:');
  open.push(ix);
  ix.addSymbol({ name: 'CustTrans', type: 'table', filePath: 't.xml', model: 'Foundation' });
  ix.addSymbol({ name: 'ContosoJob', type: 'class', filePath: 'c.xml', model: 'ContosoExt' });
  for (const [name, model, xml] of reports) {
    const data = xml === undefined ? {} : { reportReferences: reportReferences(xml) };
    writeObjectRows(ix, { type: 'report', name, model, filePath: `${name}.xml`, data });
  }
  return ix;
}

const LABEL = value('Labels!@SYS5209', 'Hidden');
const FIELD = dataSet('CustDS', ['Amount', 'CustTrans.1.AmountCur']) + value('Fields!Amount.Value');
const RECORDED = [{ sourcePath: 'Enum/ABC/EnumValue/A?Label', sourceModule: 'ApplicationSuite', line: 0, column: 0 }];

async function ask(
  symbolIndex: unknown,
  args: Record<string, unknown>,
  references: unknown[] = [],
  xrefAvailable = true,
): Promise<any> {
  const bridge = {
    isReady: true,
    metadataAvailable: true,
    xrefAvailable,
    findReferences: vi.fn(async () => ({ count: references.length, references })),
  };
  return findReferencesTool(
    { method: 'tools/call', params: { name: 'find_references', arguments: args } } as CallToolRequest,
    { symbolIndex, bridge } as any,
  );
}
const textOf = async (...args: Parameters<typeof ask>): Promise<string> => (await ask(...args)).content[0].text;

describe('find_references with reports', () => {
  it.each([
    ['CustTrans.AmountCur', undefined, FIELD, 'CustDS.Amount, used 1x in the design'],
    ['custtrans.amountcur', 'field', FIELD, 'CustDS.Amount, used 1x in the design'],
    [
      'InventTable.itemName',
      'method',
      dataSet('DS', ['N', 'InventTable.1.itemName()']),
      'DS.N, not used in the design',
    ],
    ['NoYes', 'enum', dataSet('DS', ['B', 'T.1.B:LABEL(NoYes)']), 'DS.B, not used in the design'],
    ['@SYS5209', undefined, LABEL, 'Hidden'],
    [
      'CustAging',
      'report',
      '&lt;Drillthrough&gt;&lt;ReportName&gt;CustAging.Report&lt;/ReportName&gt;',
      'Drillthrough',
    ],
  ])('lists the report for %s (%s)', async (targetName, targetType, xml, place) => {
    const text = await textOf(makeIndex(['CustInvoice', 'Foundation', xml]), { targetName, targetType });
    expect(text).toContain('**In reports:** 1 report(s), not part of the total');
    expect(text).toContain(`## Reports (1)`);
    expect(text).toContain(`- CustInvoice [Foundation]: ${place}`);
  });

  it('does not say "no references found" above a report', async () => {
    for (const targetName of ['@SYS5209', 'CustTrans.AmountCur']) {
      const text = await textOf(makeIndex(['CustInvoice', 'Foundation', LABEL + FIELD]), { targetName });
      expect(text).toContain('The cross-reference database has no reference; the reports below use it.');
      expect(text).not.toMatch(/^No (references|callers) found|Verify the label id/m);
    }
    const opens = '&lt;Drillthrough&gt;&lt;ReportName&gt;CustAging.Report&lt;/ReportName&gt;';
    const text = await textOf(makeIndex(['CustInvoice', 'Foundation', opens]), {
      targetName: 'CustAging',
      targetType: 'report',
    });
    expect(text).toContain('the reports below use it.');
    expect(text).not.toContain('entire answer');
  });

  it('keeps the total of the database and gives the reports their own number', async () => {
    const ix = makeIndex(['CustInvoice', 'Foundation', LABEL + FIELD]);
    for (const targetName of ['@SYS5209', 'CustTrans.AmountCur']) {
      const result = await ask(ix, { targetName }, RECORDED);
      expect(result.content[0].text).toMatch(/^\*\*Total:\*\* \d+ .*\n\*\*In reports:\*\* 1 report/m);
      expect(withStructuredContent('find_references', result).structuredContent).toMatchObject({
        // The mock answers for each path, and "Owner.member" can be a field or a method.
        total: targetName.startsWith('@') ? 1 : 2,
        reports: 1,
      });
    }
  });

  it('does not take a longer name for the target', async () => {
    const ix = makeIndex([
      'CustInvoice',
      'Foundation',
      value('Labels!@SYS52091') + dataSet('D', ['A', 'CustTrans.1.AmountCurDebit']),
    ]);
    expect(await textOf(ix, { targetName: '@SYS5209' })).not.toContain('CustInvoice');
    expect(await textOf(ix, { targetName: 'CustTrans.AmountCur' })).not.toContain('CustInvoice');
  });

  it('leaves the reports out when only code is asked for', async () => {
    const ix = makeIndex(['CustInvoice', 'Foundation', FIELD]);
    expect(await textOf(ix, { targetName: 'CustTrans.AmountCur', referencedFrom: 'code' })).not.toContain(
      'CustInvoice',
    );
  });

  it('lists them without a cross-reference database too', async () => {
    const ix = makeIndex(['CustInvoice', 'Foundation', LABEL + FIELD]);
    for (const targetName of ['@SYS5209', 'CustTrans.AmountCur']) {
      expect(await textOf(ix, { targetName }, [], false)).toContain('- CustInvoice [Foundation]');
    }
  });

  it('says how many reports were not read', async () => {
    const ix = makeIndex(['CustInvoice', 'Foundation', FIELD], ['CustAging', 'Foundation']);
    const text = await textOf(ix, { targetName: 'CustTrans.AmountCur' });
    expect(text).toContain('> 1 report(s) were not searched');
    expect(await textOf(ix, { targetName: '@SYS1' })).toContain('> 1 report(s) were not searched');
    for (const targetType of ['method', undefined]) {
      expect(await textOf(ix, { targetName: 'CustTrans.name', targetType })).toContain(
        '> 1 report(s) were not searched',
      );
    }
  });

  it('has the number of reports as data only when it is known', async () => {
    const data = async (ix: XppSymbolIndex) =>
      withStructuredContent('find_references', await ask(ix, { targetName: '@SYS1' }, RECORDED)).structuredContent;
    expect((await data(makeIndex(['CustAging', 'Foundation', '']))).reports).toBe(0);
    expect(await data(makeIndex(['CustAging', 'Foundation']))).not.toHaveProperty('reports');
  });

  it('has no number of reports for a table, a class or a class method', async () => {
    const ix = makeIndex(['CustInvoice', 'Foundation', FIELD]);
    for (const targetName of ['CustTrans', 'ContosoJob', 'ContosoJob.run']) {
      const result = withStructuredContent('find_references', await ask(ix, { targetName }, RECORDED));
      expect(result.structuredContent, targetName).toHaveProperty('total');
      expect(result.structuredContent, targetName).not.toHaveProperty('reports');
    }
  });

  it('does not list a report twice that the search in the files found', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'report-uses-'));
    dirs.push(dir);
    const file = path.join(dir, 'ContosoExt', 'ContosoExt', 'AxReport', 'ContosoReport.xml');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `<AxReport><Name>ContosoReport</Name><Text>${LABEL}</Text></AxReport>`);
    const ix = makeIndex(['CustInvoice', 'Foundation', LABEL]);
    await indexOneFile(file, { symbolIndex: ix } as any);
    ix.getCustomModels = () => ['ContosoExt'];
    ix.getModelFilePaths = () => [file];
    const result = await ask(ix, { targetName: '@SYS5209' }, [], false);
    expect(result).not.toHaveProperty('modelsRead');
    const text = result.content[0].text;
    expect(text).toContain('**Total References Found:** 1 in 1 object(s)\n**In reports:** 1 report(s)');
    expect(text.split('## Reports (1)')[0]).toContain('ContosoReport');
    expect(text.split('## Reports (1)')[1]).not.toContain('ContosoReport');
    expect(text).toContain('- CustInvoice [Foundation]');
  });

  it('does not say it for a method of a class, or for a report that uses nothing', async () => {
    const unread = makeIndex(['CustAging', 'Foundation']);
    for (const targetName of ['ContosoJob.run', 'ContosoJob', 'CustTrans']) {
      expect(await textOf(unread, { targetName })).not.toContain('were not searched');
    }
    const read = makeIndex(['CustAging', 'Foundation', '']);
    expect(await textOf(read, { targetName: '@SYS5209' })).not.toContain('were not searched');
  });

  it('says so when the index is from before the table', async () => {
    const ix = makeIndex(['CustAging', 'Foundation', '']);
    ix.db.exec('DROP TABLE report_references');
    expect(await textOf(ix, { targetName: '@SYS5209' }, RECORDED)).toContain('> The report(s) were not searched');
  });

  it('counts a report whose file could not be read as not searched', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'report-uses-'));
    dirs.push(dir);
    const file = path.join(dir, 'ContosoExt', 'ContosoExt', 'AxReport', 'ContosoReport.xml');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '');
    const ix = makeIndex();
    await indexOneFile(file, { symbolIndex: ix } as any);
    expect(await textOf(ix, { targetName: '@SYS5209' })).toContain('> 1 report(s) were not searched');
  });

  it('lists the same report of two models, respects the limit and removes only what goes', async () => {
    const ix = makeIndex(['CustInvoice', 'Foundation', LABEL], ['CustInvoice', 'ContosoExt', LABEL]);
    expect(await textOf(ix, { targetName: '@SYS5209' })).toContain('## Reports (2)');
    expect(await textOf(ix, { targetName: '@SYS5209', limit: 1 })).toMatch(/## Reports \(1 of 2\)[^#]*Raise `limit`/);
    clearObjectRows(ix.db, 'report', 'CustInvoice', 'contosoext');
    const text = await textOf(ix, { targetName: '@SYS5209' });
    expect(text).toContain('CustInvoice [Foundation]');
    expect(text).not.toContain('[ContosoExt]');
  });

  it('lists custom models first and leaves out those outside MODEL_SCOPE', async () => {
    vi.stubEnv('CUSTOM_MODELS', 'ZContosoExt,ContosoOther');
    vi.stubEnv('MODEL_SCOPE', 'ZContosoExt');
    const text = await textOf(
      makeIndex(
        ['CustInvoice', 'Foundation', LABEL],
        ['ContosoReport', 'ZContosoExt', LABEL],
        ['ContosoOtherReport', 'ContosoOther', LABEL],
      ),
      { targetName: '@SYS5209' },
    );
    expect(text.indexOf('- ContosoReport')).toBeLessThan(text.indexOf('- CustInvoice'));
    expect(text).not.toContain('ContosoOtherReport');
    expect(text).toContain('Model scope: 1 result');
  });

  it('shortens a report with many places', async () => {
    const fields = Array.from({ length: 6 }, (_, i): [string, string] => [`B${i}`, `T.1.B${i}:NAME(NoYes)`]);
    const text = await textOf(makeIndex(['CustInvoice', 'Foundation', dataSet('DS', ...fields)]), {
      targetName: 'NoYes',
    });
    expect(text).toContain('DS.B2, not used in the design; and 3 more');
  });

  it('stays within the reply cap with many rows on both sides', async () => {
    const ix = makeIndex(
      ...Array.from({ length: 120 }, (_, i): [string, string, string] => [
        `ContosoAgreementReport${i}`,
        'Foundation',
        FIELD,
      ]),
    );
    const many = Array.from({ length: 400 }, (_, i) => ({
      sourcePath: `Form/ContosoRentWorkspace${i}/FormDesign/FormDesign/FormGroupControl/Main/FormButtonControl/Open?Text`,
      sourceModule: 'ContosoExt',
      line: 0,
      column: 0,
    }));
    const result = await ask(ix, { targetName: 'CustTrans.AmountCur', limit: 1000 }, many);
    expect(result.content[0].text).toMatch(/## Reports \(\d+ of 120\)/);
    expect(result.content[0].text).toContain('do not fit in the reply');
    expect(structuredSize('find_references', result)).toBeLessThanOrEqual(16_000);
  });
});
