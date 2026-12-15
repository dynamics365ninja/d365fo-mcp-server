/**
 * TYP001 — operand type errors decided from one method's local
 * declarations. Each positive shape was rejected by xppc 7.0.8358.21; the
 * negative shapes are the ones that compile (or that a text scan cannot type),
 * and the shipped-code sweep holds this error rule to zero findings.
 */
import { describe, expect, it } from 'vitest';
import { runRules } from '../../src/tools/analysis/validateXpp.js';

const rulesOn = (code: string) => runRules(code, 'xpp').map(v => v.rule);
const find = (code: string, rule: string) => runRules(code, 'xpp').find(v => v.rule === rule);

describe('TYP001 — utcdatetime + int, date + date', () => {
  it('flags utcdatetime + an int local or literal, in either order', () => {
    const code = `
    void run()
    {
        utcdatetime now = DateTimeUtil::utcNow();
        int seconds = 60;
        utcdatetime later = now + seconds;
    }`;
    const v = find(code, 'TYP001');
    expect(v?.severity).toBe('error');
    expect(v?.line).toBe(6);
    expect(v?.fix).toMatch(/DateTimeUtil::addSeconds/);
    expect(v?.fix).toMatch(/xpp-data-primitive/);
    expect(rulesOn('void run() { utcdatetime u; u = 1 + u; }')).toContain('TYP001');
    expect(rulesOn('void run(utcdatetime _from) { utcdatetime u = _from + 3600; }')).toContain('TYP001');
  });

  it('flags two date locals added', () => {
    expect(rulesOn(`
    void run()
    {
        date d1 = DateTimeUtil::getToday(DateTimeUtil::getUserPreferredTimeZone());
        date d2 = d1;
        info(date2StrUsr(d1 + d2));
    }`)).toContain('TYP001');
  });

  it('accepts date - date, date + int and the DateTimeUtil calls', () => {
    expect(rulesOn(`
    void run()
    {
        date d1, d2;
        int days = d2 - d1;
        date next = d1 + 7;
        utcdatetime u = DateTimeUtil::addSeconds(DateTimeUtil::utcNow(), 60);
        utcdatetime v = DateTimeUtil::addDays(u, days);
    }`)).not.toContain('TYP001');
  });

  it('leaves names it cannot type alone: fields, members, calls, other methods', () => {
    expect(rulesOn(`
    void a()
    {
        utcdatetime stamp;
    }
    void b()
    {
        int stamp;
        int total = stamp + 1;
        int x = this.stamp + 1;
        int y = stamp() + 1;
        int z = record.stamp + 1;
    }`)).not.toContain('TYP001');
  });

  it('does not report utcdatetime - int, which was not probed', () => {
    expect(rulesOn('void run() { utcdatetime u; int n; u = u - n; }')).not.toContain('TYP001');
  });

  it('ignores a name declared with two types in one method', () => {
    expect(rulesOn(`
    void run()
    {
        if (true) { utcdatetime t; }
        else { int t; int s = t + 1; }
    }`)).not.toContain('TYP001');
  });
});
