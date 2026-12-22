/**
 * RPT001 and RPT002 accept the short attribute names. X++ lets an attribute drop
 * its "Attribute" suffix, and shipped report data providers use both spellings:
 * BankPaymentByDateDP (ApplicationSuite) declares `[SRSReportDataSet(tableStr(...))]`.
 */
import { describe, expect, it } from 'vitest';
import { runRules } from '../../src/tools/analysis/validateXpp.js';

const rpt = (code: string) =>
  runRules(code, 'xpp').filter(v => v.rule === 'RPT001' || v.rule === 'RPT002').map(v => v.rule);

describe('RPT001/RPT002 — short attribute names', () => {
  it('accepts [SRSReportParameter] and [SRSReportDataSet]', () => {
    const code = `
[SRSReportParameter(classStr(ContosoRentReportContract))]
public class ContosoRentReportDP extends SRSReportDataProviderBase
{
    ContosoRentReportTmp reportTmp;

    [SRSReportDataSet(tableStr(ContosoRentReportTmp))]
    public ContosoRentReportTmp getReportTmp()
    {
        select reportTmp;
        return reportTmp;
    }

    public void processReport()
    {
        ContosoRentReportContract contract = this.parmDataContract() as ContosoRentReportContract;
    }
}`;
    expect(rpt(code)).toEqual([]);
  });

  it('accepts the short dataset name in a DP with a query and no contract (shipped shape)', () => {
    const code = `
[SRSReportQuery(queryStr(ContosoRentByDate))]
public class ContosoRentByDateDP extends SRSReportDataProviderBase
{
    ContosoRentByDateTmp rentByDateTmp;

    [SRSReportDataSet(tableStr(ContosoRentByDateTmp))]
    public ContosoRentByDateTmp getRentByDateTmp()
    {
        select rentByDateTmp;
        return rentByDateTmp;
    }

    public void processReport()
    {
    }
}`;
    expect(rpt(code)).toEqual([]);
  });

  it('does not take an attribute name in a comment for the attribute', () => {
    const code = `
// TODO: add [SRSReportParameter(...)] and [SRSReportDataSet(...)]
public class ContosoRentReportDP extends SRSReportDataProviderBase
{
    public void processReport()
    {
        ContosoRentReportContract contract = this.parmDataContract() as ContosoRentReportContract;
    }
}`;
    expect(rpt(code).sort()).toEqual(['RPT001', 'RPT002']);
  });
});
