/**
 * A form scaffolded or created without a data source. The templates used to write the form's
 * own name as the table, which only builds when the two happen to match.
 */
import { describe, expect, it, vi } from 'vitest';
import { FORM_PATTERN_CATALOG } from '../../src/knowledge/formPatterns/index';
import { handleGenerateSmartForm } from '../../src/tools/smart/generateSmartForm';
import { buildAxFormXml, unappliedFormProperties, withFormDataSource } from '../../src/tools/xml/formXml';
import { listTableNames } from '../../src/utils/fieldControlTypes';
import { matchTablesToFormName } from '../../src/utils/formTableFromName';

const FORM_CATALOG = FORM_PATTERN_CATALOG.patterns;

vi.mock('../../src/utils/fieldControlTypes', async orig => ({
  ...(await orig<typeof import('../../src/utils/fieldControlTypes')>()),
  listTableNames: vi.fn(() => []),
}));

describe('matchTablesToFormName', () => {
  const tables = [
    'CustInvoiceJour', 'CustInvoiceTrans', 'CustInvoiceTable', 'CustGroup', 'CustTable',
    'ContosoRentTable', 'ContosoRentLine', 'ContosoPayment', 'ContosoPaymSched', 'ContosoPaymentSchedule', 'ContosoStockTrans',
  ];
  it.each([
    ['CustGroup', ['CustGroup']],
    ['custgroup', ['CustGroup']],
    // An abbreviated word.
    ['CustInvoiceJournal', ['CustInvoiceJour']],
    ['ContosoRentLines', ['ContosoRentLine']],
    // A form suffix, and the Table suffix.
    ['CustTableListPage', ['CustTable']],
    ['CustGroupLookup', ['CustGroup']],
    ['ContosoRent', ['ContosoRentTable']],
    // Several fit equally well: all are returned for the caller to choose.
    ['ContosoPaymentSched', ['ContosoPaymSched', 'ContosoPaymentSchedule']],
    ['ContosoUnrelated', []],
    ['Contoso', []],
    // Trans is Transaction(s), never Transfer.
    ['ContosoStockTransfer', []],
    ['ContosoStockTransactions', ['ContosoStockTrans']],
  ])('%s → %j', (form, expected) => {
    expect(matchTablesToFormName([form], tables)).toEqual(expected);
  });

  it('prefers the name itself over an abbreviation of it', () => {
    expect(matchTablesToFormName(['CustInvoiceJournal'], [...tables, 'CustInvoiceJournal']))
      .toEqual(['CustInvoiceJournal']);
  });
});

/** An index that holds only these tables. */
const index = (tables: string[]) => {
  const db = {
    prepare: (sql: string) => ({
      get: (name: unknown) => {
        const hit = tables.find(t => t === name);
        return sql.includes('name = ?') && hit ? { name: hit, type: 'table' } : undefined;
      },
      all: (type: unknown, from: unknown, to: unknown) =>
        sql.includes('name >= ?') && type === 'table'
          ? tables.filter(t => t >= String(from) && t < String(to)).map(name => ({ name }))
          : [],
      run: () => undefined,
    }),
  };
  return { db, getReadDb: () => db, getSymbolByName: () => undefined, searchSymbols: () => [], getTableFields: () => [], getCustomModels: () => [] } as any;
};

describe('generate_object(scaffold, form) without a dataSource', () => {
  it.each(['SimpleList', 'DetailsMaster', 'ListPage', 'Lookup', 'TaskParentChild'])(
    'refuses a %s form when no table fits the name',
    async formPattern => {
      const r = await handleGenerateSmartForm({ name: 'ContosoNothing', formPattern, modelName: 'MyModel' } as any, index([]));
      expect(r.isError).toBe(true);
      expect(r.content[0].text).toContain('needs a table');
      expect(r.content[0].text).toContain('Nothing was written');
      expect(r.content[0].text).not.toContain('<AxForm');
    },
  );

  it('lists the tables when several fit', async () => {
    const r = await handleGenerateSmartForm(
      { name: 'ContosoPaymentSched', formPattern: 'SimpleList', modelName: 'MyModel' } as any,
      index(['ContosoPaymSched', 'ContosoPaymentSchedule']),
    );
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain('ContosoPaymSched, ContosoPaymentSchedule');
  });
});

describe('create form without a dataSource', () => {
  it('takes the table whose name the form name abbreviates', () => {
    vi.mocked(listTableNames).mockReturnValueOnce(['CustInvoiceJour', 'CustTable']);
    const xml = buildAxFormXml('CustInvoiceJournal', { pattern: 'SimpleList' });
    expect(xml).toContain('<Table>CustInvoiceJour</Table>');
    expect(xml).not.toContain('<Table>CustInvoiceJournal</Table>');
  });

  it('looks for the name as the caller gave it, not only the prefixed one', () => {
    vi.mocked(listTableNames).mockReturnValueOnce(['CustInvoiceJour']);
    const { properties, tableFromName } = withFormDataSource(['ContosoCustInvoiceJournal', 'CustInvoiceJournal']);
    expect(tableFromName).toBe('CustInvoiceJour');
    expect(properties).toMatchObject({ dataSource: 'CustInvoiceJour' });
  });

  it.each(['dataSourceTable', 'table'])('hands both writers the table named as %s', key => {
    expect(withFormDataSource(['ContosoForm'], { [key]: 'CustTable' }).properties?.dataSource).toBe('CustTable');
  });

  it.each(['SimpleList', 'DetailsMasterTabs'])('refuses a %s form when no table fits', pattern => {
    expect(() => buildAxFormXml('ContosoNothing', { pattern })).toThrow('needs a table');
  });

  it.each(['Dialog', 'TableOfContents', 'DropDialog', 'Wizard', 'Workspace'])('writes a %s form with no data source', pattern => {
    expect(buildAxFormXml('ContosoNothing', { pattern })).not.toContain('<Table>');
  });
});

describe('the requested pattern is the pattern written', () => {
  const patternOf = (xml: string) => xml.match(/<Pattern xmlns="">([^<]+)<\/Pattern>/)?.[1];
  const written = FORM_CATALOG.filter(p => p.id !== 'Custom' && p.id !== 'HubPartChart');

  it.each(written.map(p => [p.id, p.xmlName]))('%s', (id, xmlName) => {
    const xml = buildAxFormXml('ContosoForm', { pattern: id, dataSource: 'CustTable', linesDataSource: 'CustTrans' });
    expect(patternOf(xml)).toBe(xmlName);
  });

  it.each(['ContosoNonsense', 'Custom', 'HubPartChart'])('refuses %s on create and on scaffold', async pattern => {
    expect(() => buildAxFormXml('ContosoForm', { pattern, dataSource: 'CustTable' })).toThrow('Form pattern');
    const r = await handleGenerateSmartForm({ name: 'ContosoForm', formPattern: pattern, modelName: 'MyModel' } as any, index([]));
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain('Nothing was written');
  });

  it.each(['DetailsTransaction', 'TaskParentChild'])('refuses a %s create with no lines table', pattern => {
    expect(() => buildAxFormXml('ContosoForm', { pattern, dataSource: 'CustTable' })).toThrow('lines table');
  });

  it('reports the properties the pattern has no place for', () => {
    const properties = {
      pattern: 'WorkspaceOperational', dataSource: 'CustTable', sections: [{ name: 'Overdue', caption: '@SYS1' }],
    };
    expect(unappliedFormProperties(properties, buildAxFormXml('ContosoForm', properties))).toEqual(['sections']);
    const list = { pattern: 'SimpleList', dataSource: 'CustTable', gridFields: ['AccountNum'], helpText: 'x' };
    expect(unappliedFormProperties(list, buildAxFormXml('ContosoForm', list))).toEqual(['helpText']);
  });

  it('writes label as the caption, as the bridge does', () => {
    expect(buildAxFormXml('ContosoForm', { dataSource: 'CustTable', label: '@SYS1' }))
      .toContain('<Caption xmlns="">@SYS1</Caption>');
  });
});

describe('create form with sourceCode', () => {
  const source = `[Form]
public class ContosoForm extends FormRun
{
    str note;
}

public void init()
{
    super();
    note = '$& ]]> ';
}

public void run()
{
    super();
}`;

  it('writes the class and every method', () => {
    const xml = buildAxFormXml('ContosoForm', { pattern: 'Dialog' }, source);
    expect([...xml.matchAll(/<Method>\s*<Name>(\w+)<\/Name>/g)].map(m => m[1])).toEqual(['classDeclaration', 'init', 'run']);
    expect(xml).toContain('str note;');
    expect(xml).toContain("'$& ]]]]><![CDATA[> '");
    expect(xml.match(/public class ContosoForm/g)).toHaveLength(1);
  });

  it('names the class after the form written', () => {
    expect(buildAxFormXml('ContosoExtForm', { pattern: 'Dialog' }, source)).toContain('public class ContosoExtForm extends');
  });

  it.each([
    ['public class ContosoForm extends FormRun\n{\n}', '[Form]\npublic class ContosoForm'],
    ['/// <summary>[x]</summary>\npublic class ContosoForm extends FormRun\n{\n}', '</summary>\n[Form]\npublic class'],
    ['[SysObsolete]\npublic class ContosoForm extends FormRun\n{\n}', '[Form, SysObsolete]'],
  ])('gives the class the [Form] attribute it needs to compile', (declaration, written) => {
    expect(buildAxFormXml('ContosoForm', { pattern: 'Dialog' }, declaration)).toContain(written);
  });

  it('refuses methods with no class declaration', () => {
    expect(() => buildAxFormXml('ContosoForm', { pattern: 'Dialog' }, 'public void init()\n{\n    super();\n}'))
      .toThrow('its class followed by the methods');
  });
});
