/**
 * SEL005 (a function call in a where clause) must stay inside the where clause.
 * Shipped shapes it reported:
 * - CFDIWithholdingXMLFormat_MX: `join sum(TaxBaseAmount), sum(TaxAmount) from taxTrans`
 *   after a where clause — the aggregates belong to the join, not the clause;
 * - InventModelType_MovingAverage: `#inventDimExistsJoin(...)`, a macro, ends a clause;
 * - BudgetControlBudgetTransNoCheckProvider: SysDa's `.where(...)` builder method is not
 *   the where keyword.
 */
import { describe, expect, it } from 'vitest';
import { runRules } from '../../src/tools/analysis/validateXpp.js';

const sel005 = (code: string) => runRules(code, 'xpp').filter(v => v.rule === 'SEL005');

describe('SEL005 — the where clause ends where the select says', () => {
  it('stops at join, so aggregates in the joined field list are not calls in the clause', () => {
    const code = `
    public void run()
    {
        while select rentTrans
            where rentTrans.RentJour == rentJour.RecId
        join sum(BaseAmount), sum(TaxAmount) from taxTrans
            where taxTrans.RecId == rentTrans.TaxTrans
        join TaxCode from taxTable
            group by taxTable.TaxCode
        {
        }
    }`;
    expect(sel005(code)).toEqual([]);
  });

  it('stops at order by and group by', () => {
    const code = `
    public void run()
    {
        while select rentTrans
            where rentTrans.RentId == _rentId
            order by rentTrans.TransDate desc
        {
        }
        select firstonly rentTrans where rentTrans.RentId == _rentId group by count(RecId);
    }`;
    expect(sel005(code)).toEqual([]);
  });

  it('skips a macro call in the clause', () => {
    const code = `
    public void run()
    {
        select firstonly rentTrans
            where rentTrans.ItemId == _itemId
                #ContosoDimExistsJoin(rentTrans.InventDimId, inventDim, inventDimCriteria);
    }`;
    expect(sel005(code)).toEqual([]);
  });

  it('skips the SysDa .where() builder method', () => {
    const code = `
    private SysDaQueryObjectBuilder addWhere(SysDaQueryObjectBuilder _builder)
    {
        return _builder
            .where(rentLine, fieldStr(ContosoRentLine, RentType)).isEqualToLiteral(enum2int(ContosoRentType::Daily));
    }`;
    expect(sel005(code)).toEqual([]);
  });

  it('does not end the clause at a field named Index', () => {
    const code = `
    public void run()
    {
        select firstonly rentTrans
            where rentTrans.Index == 1
               && rentTrans.RentId == ContosoRentTable::defaultRentId();
    }`;
    expect(sel005(code)).toHaveLength(1);
  });

  it('still flags a call in a where clause after a join', () => {
    const code = `
    public void run()
    {
        while select rentTable
        join rentLine
            where rentLine.RentId == rentTable.RentId
               && rentLine.TransDate == ContosoRentCalendar::lastDay()
        {
        }
    }`;
    const hits = sel005(code);
    expect(hits).toHaveLength(1);
    expect(hits[0].line).toBe(7);
  });

  it('no longer claims the call prevents index usage', () => {
    const code = `
    public void run()
    {
        select firstonly rentTable where rentTable.RentId == ContosoRentTable::defaultRentId();
    }`;
    const hit = sel005(code)[0];
    expect(hit.fix).not.toContain('index usage');
    expect(hit.fix).toContain('before the query is sent');
  });
});
