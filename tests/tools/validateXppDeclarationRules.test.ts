/**
 * VAR001 — declarations that do not compile: var without a value, and a const
 * initialised from a method call (both rejected by xppc 7.0.8358.21). The
 * shipped-code sweep holds this error rule to zero findings.
 */
import { describe, expect, it } from 'vitest';
import { runRules } from '../../src/tools/analysis/validateXpp.js';

const rulesOn = (code: string) => runRules(code, 'xpp').map(v => v.rule);
const find = (code: string, rule: string) => runRules(code, 'xpp').find(v => v.rule === rule);

describe('VAR001 — var without a value', () => {
  it('flags var with no initializer', () => {
    const code = `
    void run()
    {
        var total;
        total = 1;
    }`;
    const v = find(code, 'VAR001');
    expect(v?.severity).toBe('error');
    expect(v?.line).toBe(4);
    expect(v?.excerpt).toBe('var total;');
    expect(v?.fix).toMatch(/xpp-variables-data-types#var/);
  });

  it('flags the first name of a var list', () => {
    expect(rulesOn('void run() { var a, b = 1; }')).toContain('VAR001');
  });

  it('accepts var with a value, in a for loop and in a using statement', () => {
    expect(rulesOn(`
    void run()
    {
        var total = 0;
        var list = new List(Types::String);
        for (var i = 1; i <= 3; i++) { total += i; }
        using (var stream = new System.IO.MemoryStream()) { }
    }`)).not.toContain('VAR001');
  });

  it('ignores var in strings, comments and member names', () => {
    expect(rulesOn(`
    void run()
    {
        info("var x;"); // var y;
        this.var;
        obj.var(1);
    }`)).not.toContain('VAR001');
  });
});

describe('VAR001 — const initialised from a method call', () => {
  it('flags a static method call, an instance call and new', () => {
    const code = `
    class MyClass
    {
        const str Today = DateTimeUtil::toStr(DateTimeUtil::utcNow());
        void run()
        {
            const int Count = list.elements();
            const List L = new List(Types::String);
        }
    }`;
    const v = find(code, 'VAR001');
    expect(v?.severity).toBe('error');
    expect(v?.line).toBe(4);
    expect(v?.fix).toMatch(/readonly/);
    expect(rulesOn(code).filter(r => r === 'VAR001')).toHaveLength(3);
  });

  it('accepts constant expressions, macros and other consts', () => {
    expect(rulesOn(`
    class MyClass
    {
        private const int Blue = 0x0000FF;
        public const str Name = 'MyClass';
        private const int RetryNum = #OCCRetryCount;
        private const int Twice = Blue * 2 + (1 - 1);
        private const real Rate = 1.5;
        private const str Other = MyOtherClass::Name;
        private const int Size = enumCnt(NoYes);
    }`)).not.toContain('VAR001');
  });
});

describe('VAR001 — what the shipped-code sweep taught', () => {
  it('accepts a local const container whose literal holds a call, as WHSTests ships', () => {
    expect(runRules(`
    void run()
    {
        const container InventoryStatuses = [inventStatusAvailable, whs.inventStatuses().findOrCreateInventStatus('x')];
    }`, 'xpp').map(v => v.rule)).not.toContain('VAR001');
  });
});
