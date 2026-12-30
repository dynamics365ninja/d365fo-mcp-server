/**
 * INT002, MOD001, SEL019 to SEL021 and XML013: each shape was answered by xppc, by
 * 7.0.7996.33 or by 7.0.8358.21 (10.0.50); probes in scripts/oracles/probes/aot-audit-2026-12.ts.
 */
import { describe, expect, it } from 'vitest';
import { runRules } from '../../src/tools/analysis/validateXpp';

const hits = (rule: string, code: string, type: 'xpp' | 'xml-table' = 'xpp') =>
  runRules(code, type).filter(v => v.rule === rule);

describe('INT002 — abstract method or delegate without a body', () => {
  it('reports the header line', () => {
    const v = hits('INT002', [
      'public abstract class ContosoRentPricing',
      '{',
      '    /// <summary>Price; of a day.</summary>',
      '    public abstract real price(date _from = today(), str _note = ");");',
      '    delegate void priced(real _price);',
      '}',
    ].join('\n'));
    expect(v.map(x => x.line)).toEqual([4, 5]);
    expect(v[0]).toMatchObject({ severity: 'error', excerpt: expect.stringContaining('price(') });
  });

  it('accepts an empty body, on the same line or not', () => {
    expect(hits('INT002', 'abstract class A\n{\n    abstract void a() { }\n    delegate void d(int _i)\n    {\n    }\n}')).toEqual([]);
  });

  it('leaves interface methods to INT001', () => {
    const code = 'interface A\n{\n    public abstract void a();\n}';
    expect(hits('INT002', code)).toEqual([]);
    expect(hits('INT001', code)).toHaveLength(1);
  });

  it('does not read a commented-out header', () => {
    expect(hits('INT002', 'abstract class A\n{\n    // public abstract void a();\n}')).toEqual([]);
  });
});

describe('MOD001 — client and server modifiers', () => {
  it.each(['public static server void run()', 'server static void main(Args _args)', 'client display Name x()'])(
    'reports %s', header => {
      expect(hits('MOD001', `class A\n{\n    ${header}\n    {\n    }\n}`)).toMatchObject([{ severity: 'error', line: 3 }]);
    });

  it('does not report the words elsewhere', () => {
    expect(hits('MOD001', 'class A\n{\n    // server static void a()\n    void serverName()\n    {\n        info("client static void b()");\n    }\n}')).toEqual([]);
  });
});

describe('SEL019 — exclusive lock hints', () => {
  it.each([
    'select forupdate optimisticlock custTable;',
    'select firstonly pessimisticLock forUpdate custTable;',
    'while select repeatableread crosscompany : companies forupdate custTable { }',
    'select custTable join forupdate pessimisticlock custTrans;',
  ])('reports %s', code => {
    expect(hits('SEL019', code)).toMatchObject([{ severity: 'error', line: 1 }]);
  });

  it.each([
    'select pessimisticlock firstonly custTable;',
    'select forupdate custTable join pessimisticlock custTrans;',
    'custTable.concurrencyModel(ConcurrencyModel::Optimistic); select forupdate custTable;',
  ])('accepts %s', code => {
    expect(hits('SEL019', code)).toEqual([]);
  });
});

describe('XML013 — index over a field that is not stored', () => {
  const table = (indexExtra: string, save: string) => `<?xml version="1.0" encoding="utf-8"?>
<AxTable xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
	<Name>ContosoRentTable</Name>
	<Fields>
		<AxTableField xmlns="" i:type="AxTableFieldString">
			<Name>RentId</Name>
		</AxTableField>
		<AxTableField xmlns="" i:type="AxTableFieldString">
			<Name>Marked</Name>
			<SaveContents>${save}</SaveContents>
		</AxTableField>
	</Fields>
	<Indexes>
		<AxTableIndex>
			<Name>RentIdx</Name>${indexExtra}
			<Fields>
				<AxTableIndexField>
					<DataField>RentId</DataField>
				</AxTableIndexField>
				<AxTableIndexField>
					<DataField>marked</DataField>
				</AxTableIndexField>
			</Fields>
		</AxTableIndex>
	</Indexes>
</AxTable>`;

  it('names the index and the field', () => {
    expect(hits('XML013', table('', 'No'), 'xml-table')).toMatchObject([
      { severity: 'error', excerpt: 'index "RentIdx": field marked has SaveContents = No' },
    ]);
  });

  it('reports a disabled index too, as the compiler does', () => {
    expect(hits('XML013', table('\n\t\t\t<Enabled>No</Enabled>', 'No'), 'xml-table')).toHaveLength(1);
  });

  it('accepts a stored field', () => {
    expect(hits('XML013', table('', 'Yes'), 'xml-table')).toEqual([]);
  });
});

describe('SEL020 — aggregate of a join in an update_recordset setting', () => {
  const totals = (setting: string) => `update_recordset summary
    setting Amount = ${setting}
    join sum(AmountMST) from custTrans
    where custTrans.AccountNum == summary.AccountNum;`;

  it.each(['custTrans.AmountMST', 'summary.Amount + CustTrans.amountMST'])('warns about %s', setting => {
    expect(hits('SEL020', totals(setting))).toMatchObject([{ severity: 'warning', line: 2 }]);
  });

  it('accepts a field that is not aggregated', () => {
    expect(hits('SEL020', totals('custTrans.AmountCur'))).toEqual([]);
    expect(hits('SEL020', 'update_recordset a setting F = b.F join b where b.Id == a.Id;')).toEqual([]);
  });

  it('leaves the select that feeds insert_recordset alone', () => {
    expect(hits('SEL020', 'insert_recordset a (F) select sum(F) from b group by b.Id join c;')).toEqual([]);
  });
});

describe('SEL021 — group by or order by in update_recordset', () => {
  it('reports the clause', () => {
    expect(hits('SEL021', 'update_recordset a\n    setting F = 1\n    join b\n    group by Id\n    where b.Id == a.Id;'))
      .toMatchObject([{ severity: 'error', line: 4 }]);
  });

  it('does not run into the next statement', () => {
    expect(hits('SEL021', 'update_recordset a setting F = 1; select b order by Id;')).toEqual([]);
  });
});
