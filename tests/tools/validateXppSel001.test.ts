/**
 * SEL001 (today() is deprecated) must look at code only. A trailing comment that
 * names the old call is not a call: RetailKitConfigurator (ApplicationSuite) has
 * "... with ToDate = today()" in a comment and calls DateTimeUtil::getToday everywhere.
 */
import { describe, expect, it } from 'vitest';
import { runRules } from '../../src/tools/analysis/validateXpp.js';

const sel001 = (code: string) => runRules(code, 'xpp').filter(v => v.rule === 'SEL001');

describe('SEL001 — today() in code only', () => {
  it('still flags a real call', () => {
    const code = `
    public void run()
    {
        TransDate d = today();
    }`;
    const hits = sel001(code);
    expect(hits).toHaveLength(1);
    expect(hits[0].line).toBe(4);
  });

  it('ignores today() in a trailing comment (shipped shape)', () => {
    const code = `
    public void expire(ContosoPriceAgreement _agreement)
    {
        if (_agreement.Amount != 0)
        {
        }
        else  // otherwise expire the agreement with ToDate = today()
        {
            _agreement.ToDate = DateTimeUtil::getToday(DateTimeUtil::getUserPreferredTimeZone());
        }
    }`;
    expect(sel001(code)).toEqual([]);
  });

  it('ignores today() in a block comment and in a string', () => {
    const code = `
    public void run()
    {
        /* The old code called today() here. */
        info("today() is not used");
    }`;
    expect(sel001(code)).toEqual([]);
  });
});
