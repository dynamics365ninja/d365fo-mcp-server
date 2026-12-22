/**
 * SEL004 reports a while select only when it runs inside the body of another one.
 * Loops that follow one another in a method are not N+1: AssetRetirementSummaryDP_JP
 * (ApplicationSuite) loops over four buffers in turn in processReport, and the old
 * rule (two while selects and no join anywhere) reported it.
 */
import { describe, expect, it } from 'vitest';
import { runRules } from '../../src/tools/analysis/validateXpp.js';

const sel004 = (code: string) => runRules(code, 'xpp').filter(v => v.rule === 'SEL004');

describe('SEL004 — nested while select only', () => {
  it('leaves loops that follow one another alone (shipped shape)', () => {
    const code = `
    public void processReport()
    {
        ContosoRentTrans startingAll;
        ContosoRentTrans periodAll;

        while select sum(Amount) from startingAll
            group by startingAll.DocumentId
        {
            this.addOpening(startingAll.DocumentId, startingAll.Amount);
        }

        while select periodAll
        {
            switch (periodAll.Type)
            {
                case ContosoRentTransType::Rent:
                    this.addRent(periodAll.DocumentId, periodAll.Amount);
                    break;
            }
        }
    }`;
    expect(sel004(code)).toEqual([]);
  });

  it('flags a while select inside the body of another, on the inner line', () => {
    const code = `
    public void run()
    {
        ContosoRentTable rentTable;
        ContosoRentLine rentLine;

        while select rentTable
        {
            while select rentLine
                where rentLine.RentId == rentTable.RentId
            {
                this.process(rentLine);
            }
        }
    }`;
    const hits = sel004(code);
    expect(hits).toHaveLength(1);
    expect(hits[0].line).toBe(9);
    expect(hits[0].excerpt).toContain('line 7');
  });

  it('flags nesting also when the method has a join elsewhere', () => {
    const code = `
    public void run()
    {
        while select rentTable
            join rentCustomer
                where rentCustomer.CustAccount == rentTable.CustAccount
        {
            while select rentLine
                where rentLine.RentId == rentTable.RentId
            {
            }
        }
    }`;
    expect(sel004(code)).toHaveLength(1);
  });

  it('flags the inner loop of a body-less outer loop', () => {
    const code = `
    public void run()
    {
        while select rentTable
            while select rentLine
                where rentLine.RentId == rentTable.RentId
            {
                this.process(rentLine);
            }
    }`;
    expect(sel004(code)).toHaveLength(1);
  });

  it('does not take a body-less loop for the outer loop of the next one', () => {
    const code = `
    public void run()
    {
        while select rentTable
            this.count(rentTable);

        while select rentLine
        {
            this.process(rentLine);
        }
    }`;
    expect(sel004(code)).toEqual([]);
  });
});
