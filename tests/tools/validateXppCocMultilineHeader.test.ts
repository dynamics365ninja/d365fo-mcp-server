/**
 * COC001 and COC004 read a CoC wrapper whose method header spans lines. A long
 * parameter list is usually written one parameter per line, as in
 * AssetJournal_ApplicationSuite_Extension.populateLedgerJournalTrans
 * (ApplicationSuite), and both rules required the whole `(...)` on one line, so such
 * a wrapper was never checked. COC004 also missed a dotted (.NET) return type and a
 * `next` spelled in another case.
 */
import { describe, expect, it } from 'vitest';
import { runRules } from '../../src/tools/analysis/validateXpp.js';

const rules = (code: string, id: string) => runRules(code, 'xpp').filter(v => v.rule === id);

describe('COC001 — multi-line wrapper header', () => {
  it('flags a default value on a parameter on its own line', () => {
    const code = `[ExtensionOf(classStr(ContosoRentJournal))]
final class ContosoRentJournal_Extension
{
    public void populateLine(
        AmountCur _amount,
        TransDate _transDate,
        boolean _isPriorYear = false)
    {
        next populateLine(_amount, _transDate, _isPriorYear);
    }
}`;
    const hits = rules(code, 'COC001');
    expect(hits).toHaveLength(1);
    expect(hits[0].line).toBe(7);
    expect(hits[0].excerpt).toBe('boolean _isPriorYear = false)');
  });

  it('leaves a multi-line wrapper without defaults alone (shipped shape)', () => {
    const code = `[ExtensionOf(classStr(ContosoRentJournal))]
internal final class ContosoRentJournal_Extension
{
    public void populateLine(
    AmountCur _amount,
    TransDate _transDate,
    DimensionDefault _defaultDimension)
    {
        next populateLine(_amount, _transDate,
            _defaultDimension);
    }
}`;
    expect(rules(code, 'COC001')).toEqual([]);
  });

  it('still leaves a new method with a default alone', () => {
    const code = `[ExtensionOf(classStr(ContosoRentJournal))]
final class ContosoRentJournal_Extension
{
    public static ContosoRentJournal findByJournal(
        JournalId _journalId,
        boolean _forUpdate = false)
    {
        return null;
    }
}`;
    expect(rules(code, 'COC001')).toEqual([]);
  });
});

describe('COC004 — multi-line wrapper header', () => {
  it('flags a conditional next in a wrapper whose header spans lines', () => {
    const code = `[ExtensionOf(classStr(ContosoRentJournal))]
final class ContosoRentJournal_Extension
{
    public void populateLine(
        AmountCur _amount,
        TransDate _transDate)
    {
        if (_amount)
        {
            next populateLine(_amount, _transDate);
        }
    }
}`;
    const hits = rules(code, 'COC004');
    expect(hits).toHaveLength(1);
    expect(hits[0].line).toBe(10);
  });

  it('reads a dotted return type and a next in another case', () => {
    const code = `[ExtensionOf(classStr(ContosoRentExport))]
final class ContosoRentExport_Extension
{
    public System.String fileName()
    {
        System.String ret;
        if (ret == '')
        {
            ret = next FileName();
        }
        return ret;
    }
}`;
    expect(rules(code, 'COC004')).toHaveLength(1);
  });

  it('reads a header below a class-level macro, a doc comment and a trailing comment', () => {
    const code = `[ExtensionOf(classStr(ContosoRentTax))]
final class ContosoRentTax_Extension
{
    #ContosoCountryRegionCodes

    /// <summary>
    /// Gets the tax amount.
    /// </summary>
    TaxAmountCur calcTax(TradeTotalsBase _totals) // wraps the base
    {
        if (ContosoTaxFeature::isEnabled())
        {
            return 0;
        }
        return next calcTax(_totals);
    }
}`;
    expect(rules(code, 'COC004').length).toBeGreaterThan(0);
  });

  it('accepts an unconditional next after a multi-line header', () => {
    const code = `[ExtensionOf(classStr(ContosoRentJournal))]
final class ContosoRentJournal_Extension
{
    [SysObsolete('Use populateLines instead.', false)]
    public void populateLine(
        AmountCur _amount,
        TransDate _transDate)
    {
        next populateLine(_amount, _transDate);
    }
}`;
    expect(rules(code, 'COC004')).toEqual([]);
  });
});
