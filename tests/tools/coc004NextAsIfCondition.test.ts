/**
 * COC004: `next` as the `if` condition itself is unconditional.
 *
 * `if (next validateWrite())` evaluates the condition, and with it the call, on
 * every path, so the compiler accepts it. The rule saw an `if` on the line and
 * reported SYS10028. Shipped code uses this shape. What stays conditional: `next`
 * after a short-circuit operand, under `else if`, and inside an `if` block.
 */
import { describe, it, expect } from 'vitest';
import { runRules } from '../../src/tools/analysis/validateXpp';

const coc = (body: string): string =>
  `[ExtensionOf(tableStr(CustTable))]
final class ContosoCustTable_Extension
{
${body}
}`;

const coc004 = (code: string) => runRules(code, 'xpp').filter(v => v.rule === 'COC004');

describe('COC004 with next as the if condition', () => {
  it('accepts if (next x())', () => {
    expect(coc004(coc(`    public boolean validateWrite()
    {
        boolean ret = true;
        if (next validateWrite())
        {
            ret = this.contosoCheck();
        }
        else
        {
            ret = false;
        }
        return ret;
    }`))).toHaveLength(0);
  });

  it('accepts if (!next x()) with a same-line statement', () => {
    expect(coc004(coc(`    public boolean validateDelete()
    {
        if (!next validateDelete()) return false;
        return this.contosoCanDelete();
    }`))).toHaveLength(0);
  });

  it('accepts next as the first operand of a longer condition', () => {
    expect(coc004(coc(`    public boolean validateWrite()
    {
        if (next validateWrite() && this.AccountNum)
        {
            return this.contosoCheck();
        }
        return false;
    }`))).toHaveLength(0);
  });

  it('still flags next after a short-circuit operand', () => {
    expect(coc004(coc(`    public boolean validateWrite()
    {
        boolean ret = this.contosoCheck();
        if (ret && next validateWrite())
        {
            return true;
        }
        return false;
    }`))).toHaveLength(1);
  });

  it('still flags next in an else if condition', () => {
    expect(coc004(coc(`    public boolean validateWrite()
    {
        boolean ret;
        if (this.AccountNum == '')
        {
            ret = false;
        }
        else if (next validateWrite())
        {
            ret = true;
        }
        return ret;
    }`))).toHaveLength(1);
  });

  it('still flags if (next x()) nested in a conditional block', () => {
    expect(coc004(coc(`    public boolean validateWrite()
    {
        boolean ret = true;
        if (this.AccountNum)
        {
            if (next validateWrite())
            {
                ret = true;
            }
        }
        return ret;
    }`))).toHaveLength(1);
  });
});
