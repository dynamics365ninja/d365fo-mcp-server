/**
 * COC004 (next not called once and unconditionally, SYS10028) and the two shapes
 * the compiler accepts:
 * - a wrapper of a [Replaceable] base method may skip next. Microsoft Learn: "The
 *   compiler doesn't enforce calls to next for methods with the attribute,
 *   Replaceable." Shipped: PurchCalcTax_PurchReq_GTE_Extension.calcTax wraps the
 *   Replaceable PurchCalcTax_PurchReq.calcTax and returns before next on one branch;
 * - a form wrapper, or one on a form data source, control or data field, is not held
 *   to SYS10028: GUPRetailPeriodicDiscountFormRuleHeaderDS_Extension.write calls next
 *   in an if, MCRReturnRecap_GlobalUnifiedPricing_Extension returns before next.
 */
import { describe, expect, it } from 'vitest';
import { runRules, validateXppTool } from '../../src/tools/analysis/validateXpp.js';
import { replaceableLookup, sourceDeclaresReplaceable } from '../../src/tools/analysis/replaceableLookup.js';
import type { DbLike } from '../../src/utils/symbolLookup.js';

/** A symbol index with a class hierarchy and the source of some methods. */
function fakeIndex(
  hierarchy: Record<string, string | null>,
  methods: Record<string, Record<string, string>>,
): DbLike {
  const find = (name: string) => Object.keys(hierarchy).find(k => k.toLowerCase() === name.toLowerCase());
  return {
    prepare: (sql: string) => ({
      all: (...p: unknown[]) => {
        if (!/s\.name = \?/.test(sql) || /symbols_fts/.test(sql)) return [];
        const key = find(String(p[0]));
        return key === undefined
          ? []
          : [{ name: key, type: 'class', model: 'ContosoCore', extends_class: hierarchy[key], file_path: null }];
      },
      get: (...p: unknown[]) => {
        if (!/type = 'method' AND parent_name = \?/.test(sql)) return undefined;
        const owner = methods[String(p[0])];
        const name = owner && Object.keys(owner).find(k => k.toLowerCase() === String(p[1]).toLowerCase());
        return name ? { source: owner[name], source_snippet: null } : undefined;
      },
    }),
  };
}

const HIERARCHY = {
  ContosoTaxCalc: null,
  ContosoTaxCalc_Rent: 'ContosoTaxCalc',
};
const METHODS = {
  ContosoTaxCalc: {
    calcTax: '    [Replaceable]\n    TaxAmountCur calcTax(TradeTotalsBase _totals)\n    {\n        return 0;\n    }',
    post: '    public void post()\n    {\n    }',
  },
};
const db = () => fakeIndex(HIERARCHY, METHODS);
const ctx = () => ({ symbolIndex: { getReadDb: db } }) as any;
const req = (code: string) => ({ params: { name: 'validate_code', arguments: { code } } });
const text = (r: any): string => r.content?.[0]?.text ?? '';

/** The shipped shape: return before next on one branch, next in the else. */
const WRAPPER = (method: string) => `[ExtensionOf(classStr(ContosoTaxCalc_Rent))]
final class ContosoTaxCalc_Rent_Contoso_Extension
{
    TaxAmountCur ${method}(TradeTotalsBase _totals)
    {
        if (ContosoTaxFeature::isEnabled())
        {
            return 0;
        }
        else
        {
            return next ${method}(_totals);
        }
    }
}`;

describe('COC004 — [Replaceable] base methods', () => {
  it('reports nothing when the inherited base method is Replaceable (shipped shape)', async () => {
    const result = await validateXppTool(req(WRAPPER('calcTax')), ctx());
    expect(text(result)).not.toContain('COC004');
  });

  it('still reports an error when the base method is not Replaceable', async () => {
    const result = await validateXppTool(req(WRAPPER('post')), ctx());
    expect(text(result)).toContain('COC004');
    expect(result.isError).toBe(true);
    expect(text(result)).not.toContain('[Replaceable]');
  });

  it('without the index keeps the error and says Replaceable is the exception', () => {
    const hits = runRules(WRAPPER('calcTax'), 'xpp').filter(v => v.rule === 'COC004');
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.every(h => h.severity === 'error')).toBe(true);
    expect(hits[0].fix).toContain('[Replaceable]');
  });

  it('reads the attribute forms', () => {
    expect(sourceDeclaresReplaceable('[Replaceable]\nvoid a()\n{\n}')).toBe(true);
    expect(sourceDeclaresReplaceable('[Replaceable(true)]\nvoid a()\n{\n}')).toBe(true);
    expect(sourceDeclaresReplaceable('[Wrappable(true), Replaceable(false)]\nvoid a()\n{\n}')).toBe(false);
    expect(sourceDeclaresReplaceable('[Hookable(false)]\nvoid a()\n{\n    this.Replaceable();\n}')).toBe(false);
  });

  it('answers undefined for a type the index does not know', () => {
    expect(replaceableLookup(db())('ContosoUnknown', 'calcTax')).toBeUndefined();
    expect(replaceableLookup(db())('ContosoTaxCalc_Rent', 'calcTax')).toBe(true);
    expect(replaceableLookup(db())('contosotaxcalc', 'POST')).toBe(false);
  });
});

describe('COC004 — form-nested wrappers', () => {
  it('reports a conditional next in a form data source wrapper as a warning (shipped shape)', () => {
    const code = `[ExtensionOf(formDataSourceStr(ContosoRentDiscount, ContosoRentRuleHeader))]
internal final class ContosoRentDiscountFormRuleHeaderDS_Extension
{
    public void write()
    {
        if (!ContosoRentSkipWriteFlight::instance().isEnabled())
        {
            next write();
        }
    }
}`;
    const hits = runRules(code, 'xpp').filter(v => v.rule === 'COC004');
    expect(hits).toHaveLength(1);
    expect(hits[0].severity).toBe('warning');
    expect(hits[0].fix).toContain('form data source');
  });

  it('reports an early return in a form wrapper as a warning (shipped shape)', () => {
    const code = `[ExtensionOf(formStr(ContosoRentRecap))]
final class ContosoRentRecap_Extension
{
    public ContosoRentTotals getTotals()
    {
        if (ContosoRentFeature::isEnabled())
        {
            return new ContosoRentTotals(rentTable);
        }
        return next getTotals();
    }
}`;
    const hits = runRules(code, 'xpp').filter(v => v.rule === 'COC004');
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.every(h => h.severity === 'warning')).toBe(true);
  });

  it('keeps the error for a class wrapper', () => {
    const code = `[ExtensionOf(classStr(ContosoRentPosting))]
final class ContosoRentPosting_Extension
{
    public void run()
    {
        if (this.parmPost())
        {
            next run();
        }
    }
}`;
    const hits = runRules(code, 'xpp').filter(v => v.rule === 'COC004');
    expect(hits.map(h => h.severity)).toEqual(['error']);
  });
});
