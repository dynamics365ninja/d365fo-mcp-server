/**
 * SEL010 and TTS001 judge each method on its own, also when a whole class is pasted
 * with its methods inside the class braces. Both took the top-level brace block as
 * "the method", which for a pasted class is the class itself, so one method's buffer
 * or transaction decided another method's result.
 *
 * Shipped shapes: xUtilIdElements (ApplicationFoundation) declares a
 * `UtilIdElements utilElements;` buffer in some methods and uses the table name in a
 * select expression in another; PurchFormletterParmDataInvoice (ApplicationSuite)
 * opens a transaction in one method and commits it in another.
 */
import { describe, expect, it } from 'vitest';
import { runRules } from '../../src/tools/analysis/validateXpp.js';

const rules = (code: string, id: string) => runRules(code, 'xpp').filter(v => v.rule === id);

describe('SEL010 — per method in a pasted class', () => {
  const pasted = `
public class ContosoRentElements
{
    public boolean exists(ContosoRentId _id)
    {
        return (select contosoRentTable where contosoRentTable.RentId == _id).RecId != 0;
    }

    public void list()
    {
        ContosoRentTableView contosoRentTable;

        while select contosoRentTable
        {
        }
    }
}`;

  it('does not let a buffer in one method rename the table in another', () => {
    expect(rules(pasted, 'SEL010')).toEqual([]);
  });

  it('still flags a buffer in the same method', () => {
    const code = `
public class ContosoRentElements
{
    public boolean exists(ContosoRentId _id)
    {
        ContosoRentTableView contosoRentTable;
        return (select contosoRentTable where contosoRentTable.RentId == _id).RecId != 0;
    }
}`;
    expect(rules(code, 'SEL010')).toHaveLength(1);
  });

  it('still sees a class field in every method', () => {
    const code = `
public class ContosoRentElements
{
    ContosoRentTableView contosoRentTable;

    public boolean exists(ContosoRentId _id)
    {
        return (select contosoRentTable where contosoRentTable.RentId == _id).RecId != 0;
    }
}`;
    expect(rules(code, 'SEL010')).toHaveLength(1);
  });
});

describe('TTS001 — per method in a pasted class', () => {
  it('does not add up transactions across methods', () => {
    const code = `
public class ContosoRentPosting
{
    public void begin()
    {
        ttsbegin;
        this.prepare();
    }

    public void end()
    {
        this.finish();
        ttscommit;
    }

    public void prepare()
    {
        ttsbegin;
        ttscommit;
    }
}`;
    // Each method is reported on its own: begin() and end() are unbalanced, prepare() is not.
    const hits = rules(code, 'TTS001');
    expect(hits.map(h => h.line)).toEqual([4, 10]);
  });

  it('reports nothing for a pasted class whose methods are each balanced', () => {
    const code = `
public class ContosoRentPosting
{
    public void post()
    {
        ttsbegin;
        this.write();
        ttscommit;
    }

    public void reverse()
    {
        ttsbegin;
        ttsbegin;
        this.write();
        ttscommit;
        ttscommit;
    }
}`;
    expect(rules(code, 'TTS001')).toEqual([]);
  });
});
