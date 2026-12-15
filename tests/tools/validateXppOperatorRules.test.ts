/**
 * OP002 — `%`/`%=` and `++`/`--` used as a value. Both rejected by xppc
 * 7.0.8358.21 ("Invalid token '%'", and ++/-- are statements only); `mod` and
 * `div` compile. The shipped-code sweep holds this error rule to zero findings.
 */
import { describe, expect, it } from 'vitest';
import { runRules } from '../../src/tools/analysis/validateXpp.js';

const op002 = (code: string) => runRules(code, 'xpp').filter(v => v.rule === 'OP002');

describe('OP002 — % and %=', () => {
  it('flags % and %=', () => {
    const v = op002(`
    void run()
    {
        int x = 7 % 2;
        x %= 2;
    }`);
    expect(v).toHaveLength(2);
    expect(v[0].severity).toBe('error');
    expect(v[0].line).toBe(4);
    expect(v[0].fix).toMatch(/mod/);
    expect(v[1].fix).toMatch(/%=/);
    expect(v[0].fix).toMatch(/xpp-operators#arithmetic-operators/);
    expect(op002('int r = (a + b)%c;')).toHaveLength(1);
  });

  it('accepts mod and div, % in strings and comments, and macro parameters', () => {
    expect(op002(`
    void run()
    {
        int x = 7 mod 2;
        int y = 7 div 2;
        info(strFmt("%1 of %2 (100%)", x, y)); // 50% done
        #define.Fmt('%1')
        #localmacro.Range
            %1.%2 == %3
        #endmacro
    }`)).toHaveLength(0);
  });
});

describe('OP002 — ++ and -- as a value', () => {
  it('flags ++ on the right of =, as an argument, in a condition and after return', () => {
    const v = op002(`
    void run()
    {
        int x, y;
        x = y++;
        info(int2Str(y++));
        if (y-- > 3) { }
        while (++y < 10) { }
        return ++x;
    }`);
    expect(v.map(f => f.line)).toEqual([5, 6, 7, 8, 9]);
    expect(v[0].excerpt).toBe('y++');
    expect(v[0].fix).toMatch(/xpp-cs-comparison#comparison-operators/);
  });

  it('accepts ++ and -- as statements, in a for header and after if/else/case', () => {
    expect(op002(`
    void run()
    {
        int i, j;
        int arr[3];
        i++;
        ++i;
        --j;
        arr[i]++;
        this.counter++;
        obj.parm().count--;
        for (i = 0; i < 3; i++) { j--; }
        for (i = 0, j = 9; i < j; i++, j--) { }
        for (++i; i < 3; ++i) { }
        if (i > 1) i++;
        else j--;
        while (i < 9) i++;
        switch (i) { case 1: i++; break; default: j--; }
        do i++; while (i < 3);
    }`)).toHaveLength(0);
  });

  it('ignores -- and ++ in strings and comments', () => {
    expect(op002(`
        str sql = "select x -- comment";
        // i = j++;
        /* f(i--) */`)).toHaveLength(0);
  });
});

describe('OP002 — what the shipped-code sweep taught', () => {
  it('reads a statement after a line comment or a block comment as a statement', () => {
    expect(runRules(`
    void run()
    {
        // count the line
        idx++;
        /* and again */ idx--;
    }`, 'xpp').map(v => v.rule)).not.toContain('OP002');
  });
});
