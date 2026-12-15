/**
 * SEL013, SEL014, SEL015 — compile errors in set-based statements and select
 * expressions. Each positive shape was rejected by xppc 7.0.8358.21; each
 * negative shape is one Microsoft's shipped code uses (and the shipped-code sweep,
 * `npm run oracle:sweep`, holds these error rules to zero findings).
 */
import { describe, expect, it } from 'vitest';
import { runRules } from '../../src/tools/analysis/validateXpp.js';

const rulesOn = (code: string) => runRules(code, 'xpp').map(v => v.rule);
const find = (code: string, rule: string) => runRules(code, 'xpp').find(v => v.rule === rule);

describe('SEL013 — delete_from with a join that is not exists/notexists', () => {
  it('flags a plain join', () => {
    const code = `
    void run()
    {
        SalesTable salesTable;
        SalesLine salesLine;
        delete_from salesTable
            join salesLine
            where salesLine.SalesId == salesTable.SalesId;
    }`;
    const v = find(code, 'SEL013');
    expect(v?.severity).toBe('error');
    expect(v?.line).toBe(7);
    expect(v?.fix).toMatch(/Only exists or notexists/);
    expect(v?.fix).toMatch(/xpp-data\/xpp-delete\.$/);
  });

  it('flags an outer join', () => {
    expect(rulesOn(`
        delete_from salesTable
            outer join salesLine
            where salesLine.SalesId == salesTable.SalesId;`)).toContain('SEL013');
  });

  it('accepts exists join and notexists join, in any case', () => {
    expect(rulesOn(`
        delete_from salesTable
            where salesTable.SalesStatus == SalesStatus::Canceled
            exists join salesLine
            where salesLine.SalesId == salesTable.SalesId;
        delete_from salesTable
            notExists join salesLine
            where salesLine.SalesId == salesTable.SalesId;
        delete_from salesTable
            NOTEXISTS
            JOIN salesLine
            where salesLine.SalesId == salesTable.SalesId;`)).not.toContain('SEL013');
  });

  it('accepts plain joins nested under an exists join, as shipped code does', () => {
    // InventoryOnHandLedgerReconciliationProcessor and about 50 other shipped
    // statements: the first join decides, later joins hang off it.
    expect(rulesOn(`
        delete_from tmpConflict
            where tmpConflict.ItemId != ''
            exists join existingException
                where existingException.ItemId == tmpConflict.ItemId
                join voucherSummary
                    where voucherSummary.RecId == existingException.VoucherSummary;`)).not.toContain('SEL013');
  });

  it('does not read a join of the next statement or inside a string or comment', () => {
    expect(rulesOn(`
        delete_from salesTable where salesTable.SalesId == '1';
        while select salesTable join salesLine where salesLine.SalesId == salesTable.SalesId
        {
        }
        info("delete_from x join y"); // delete_from a join b`)).not.toContain('SEL013');
  });
});

describe('SEL014 — a literal in the select that feeds insert_recordset', () => {
  it('flags a number literal', () => {
    const code = `
    void run()
    {
        NameValuePair nameValuePair;
        CustTable custTable;
        insert_recordset nameValuePair (Name, Value)
            select AccountNum, 1 from custTable;
    }`;
    const v = find(code, 'SEL014');
    expect(v?.severity).toBe('error');
    expect(v?.line).toBe(7);
    expect(v?.fix).toMatch(/xpp-insert/);
  });

  it('flags a string literal, in a join field list too', () => {
    expect(rulesOn(`
        insert_recordset t (A, B)
            select firstonly AccountNum from custTable
            join 'x' from custGroup where custGroup.CustGroup == custTable.CustGroup;`)).toContain('SEL014');
    expect(rulesOn(`
        insert_recordset t (A, B)
            select AccountNum, "fixed" from custTable;`)).toContain('SEL014');
  });

  it('accepts fields, variables, aggregates and enum values', () => {
    expect(rulesOn(`
        int one = 1;
        str name = 'Name1';
        insert_recordset nameValuePair (Id, Name, Value)
            select firstonly one, name, RecId from custTable;
        insert_recordset valueSumName (Name, ValueSum)
            select Name, sum(Value) from nameValuePair group by Name;
        insert_recordset t (A, B)
            select AccountNum, NoYes::Yes from custTable;`)).not.toContain('SEL014');
  });

  it('ignores a literal in the where clause', () => {
    expect(rulesOn(`
        insert_recordset t (A)
            select AccountNum from custTable where custTable.CreditMax > 100;`)).not.toContain('SEL014');
  });
});

describe('SEL015 — a select expression that joins', () => {
  it('flags a join inside (select … ).Field', () => {
    const code = `
    void run()
    {
        real qty = (select sum(Qty) from InventTrans
                        join InventDim
                        where InventDim.inventDimId == InventTrans.inventDimId).Qty;
    }`;
    const v = find(code, 'SEL015');
    expect(v?.severity).toBe('error');
    expect(v?.line).toBe(4);
    expect(v?.fix).toMatch(/xpp-select-expression/);
  });

  it('flags an exists join too', () => {
    expect(rulesOn(
      'if ((select firstonly CustTable exists join CustGroup where CustGroup.CustGroup == CustTable.CustGroup).RecId) {}',
    )).toContain('SEL015');
  });

  it('accepts a single-table select expression', () => {
    expect(rulesOn(`
        int64 n = (select count(RecId) from CustTable where CustTable.Blocked == CustVendorBlocked::No).RecId;
        info(strFmt("%1", (select CustTable order by AccountStatement).AccountStatement));`))
      .not.toContain('SEL015');
  });
});
