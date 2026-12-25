/**
 * RPT002 exempts an abstract DP base, as RPT001 already does.
 *
 * An abstract data-provider base holds the shared processReport() work and leaves
 * the dataset getters to its concrete subclasses. Shipped example:
 * `abstract class CustVendAdvanceInvoiceDP extends SRSReportDataProviderBase`, whose
 * getters live in CustAdvanceInvoiceDP and VendAdvanceInvoiceDP. RPT002 warned on it.
 */
import { describe, expect, it } from 'vitest';
import { runRules } from '../../src/tools/analysis/validateXpp.js';

const rpt002 = (code: string) => runRules(code, 'xpp').filter(v => v.rule === 'RPT002');

describe('RPT002 and abstract DP bases', () => {
  it('does not warn on an abstract DP base without a dataset getter', () => {
    expect(rpt002(`
abstract class ContosoRentInvoiceDPBase extends SRSReportDataProviderBase
{
    public void processReport()
    {
        this.contosoInsertLines();
    }

    abstract protected void contosoInsertLines()
    {
    }
}`)).toHaveLength(0);
  });

  it('still warns on a concrete DP without a dataset getter', () => {
    expect(rpt002(`
public class ContosoRentInvoiceDP extends SRSReportDataProviderBase
{
    public void processReport()
    {
    }
}`)).toHaveLength(1);
  });
});
