/**
 * Rules for X++ that compiles cleanly and is wrong at run time (SEL012, SEL016,
 * SEL017, EXC001, EXC002, TYP002, COL001, EVT003).
 *
 * Each shape was accepted by xppc 7.0.8358.21 and misbehaved on a 10.0.2919.42
 * runtime. The negative cases matter as much as the positive ones: they are the
 * shapes shipped code uses correctly, and the sweep over shipped source
 * (`npm run oracle:sweep`) is what keeps them quiet.
 */
import { describe, expect, it } from 'vitest';
import { runRules } from '../../src/tools/analysis/validateXpp.js';

const rulesOn = (code: string) => runRules(code, 'xpp').map(v => v.rule);
const find = (code: string, rule: string) => runRules(code, 'xpp').find(v => v.rule === rule);

describe('SEL012 — next after select firstOnly', () => {
  it('flags next on a buffer fetched with firstOnly', () => {
    const code = `
    void run()
    {
        CustTable custTable;
        select firstOnly custTable where custTable.CustGroup == '10';
        while (custTable)
        {
            next custTable;
        }
    }`;
    const v = find(code, 'SEL012');
    expect(v?.severity).toBe('warning');
    expect(v?.line).toBe(8);
    expect(v?.fix).toMatch(/xpp-select-statement/);
  });

  it('accepts next after a plain select or firstOnly10', () => {
    expect(rulesOn(`
    void run()
    {
        CustTable custTable;
        select custTable;
        next custTable;
        select firstOnly10 custTable;
        next custTable;
    }`)).not.toContain('SEL012');
  });

  it('ignores a next that runs before the firstOnly select, or on a buffer it did not declare', () => {
    expect(rulesOn(`
    boolean getNext(InventTrans _inventTrans)
    {
        if (!list)
        {
            next _inventTrans;
            return _inventTrans.RecId != 0;
        }
        select firstonly forupdate _inventTrans where _inventTrans.RecId == list.current();
        return true;
    }`)).not.toContain('SEL012');
  });

  it('uses the latest select of the buffer', () => {
    expect(rulesOn(`
    void run()
    {
        CustTable custTable;
        select firstOnly custTable;
        select custTable where custTable.CustGroup == '10';
        next custTable;
    }`)).not.toContain('SEL012');
  });

  it('does not carry a firstOnly from one method to another', () => {
    expect(rulesOn(`
    class C
    {
        void a()
        {
            CustTable custTable;
            select firstOnly custTable;
        }
        void b(CustTable custTable)
        {
            next custTable;
        }
    }`)).not.toContain('SEL012');
  });
});

describe('SEL016 — while select whose where tests no field', () => {
  it('flags a where on local variables only', () => {
    const code = `
    void run()
    {
        CustTable custTable;
        boolean found;
        while select custTable where !found
        {
            found = true;
        }
    }`;
    const v = find(code, 'SEL016');
    expect(v?.severity).toBe('warning');
    expect(v?.fix).toMatch(/xpp-while-select/);
  });

  it('accepts a field compared to a local', () => {
    expect(rulesOn(`
    void run(CustGroupId _group)
    {
        CustTable custTable;
        while select custTable where custTable.CustGroup == _group && !stop
        {
        }
    }`)).not.toContain('SEL016');
  });

  it('accepts a field of a joined buffer', () => {
    expect(rulesOn(`
    void run()
    {
        SalesTable salesTable;
        SalesLine salesLine;
        while select salesTable
            join salesLine where salesLine.SalesId == salesTable.SalesId
        {
        }
    }`)).not.toContain('SEL016');
  });

  it('accepts the field-id form buf.(fieldId)', () => {
    expect(rulesOn(`
    void run(Common _common, FieldId _fieldId, RecId _id)
    {
        while select _common where _common.(_fieldId) == _id
        {
        }
    }`)).not.toContain('SEL016');
  });

  it('accepts an unqualified field name, and a field named Group or Index', () => {
    expect(rulesOn(`
    void run(str containerName, RecId _group)
    {
        RetailStorageSecurity storageSecurity;
        WorkerGroupAssignment groupAssignment;
        while select storageSecurity where ContainerName == containerName
        {
        }
        while select groupAssignment where groupAssignment.Group == _group
        {
        }
    }`)).not.toContain('SEL016');
  });

  it('accepts a crosscompany list before the buffer', () => {
    expect(rulesOn(`
    void run(DataAreaId _company)
    {
        ProjCategory projCategory;
        while select crosscompany : [_company] projCategory where projCategory.CategoryType == 1
        {
        }
    }`)).not.toContain('SEL016');
  });

  it('accepts a while select with no where', () => {
    expect(rulesOn('void run() { CustTable c; while select c { } }')).not.toContain('SEL016');
  });

  it('flags a where that tests another, unselected buffer', () => {
    expect(rulesOn(`
    void run(CustTable _other)
    {
        CustTable custTable;
        while select custTable where _other.CustGroup == '10'
        {
        }
    }`)).toContain('SEL016');
  });
});

describe('SEL017 — forUpdate select and update in different tts blocks', () => {
  it('flags the shape Learn documents for the ttsLevel check', () => {
    const code = `
    void run()
    {
        MyTable myTable;
        ttsbegin;
        select forUpdate myTable;
        myTable.MyField = 'xyz';
        ttscommit;

        ttsbegin;
        myTable.update();
        ttscommit;
    }`;
    const v = find(code, 'SEL017');
    expect(v?.severity).toBe('warning');
    expect(v?.line).toBe(11);
    expect(v?.fix).toMatch(/xpp-transaction/);
    expect(v?.fix).toMatch(/UpdateConflict/);
    expect(v?.fix).toMatch(/pessimistic lock the ttsLevel check rejects/);
  });

  it('accepts select and update in one block, even with nested tts', () => {
    expect(rulesOn(`
    void run()
    {
        MyTable myTable;
        ttsbegin;
        select forUpdate myTable;
        ttsbegin;
        myTable.update();
        ttscommit;
        myTable.delete();
        ttscommit;
    }`)).not.toContain('SEL017');
  });

  it('accepts a reselect inside the second block', () => {
    expect(rulesOn(`
    void run()
    {
        MyTable myTable;
        ttsbegin;
        select forUpdate myTable;
        ttscommit;
        ttsbegin;
        select forUpdate myTable where myTable.RecId == 5;
        myTable.update();
        ttscommit;
    }`)).not.toContain('SEL017');
  });

  it('accepts a buffer reassigned in between', () => {
    expect(rulesOn(`
    void run()
    {
        MyTable myTable;
        ttsbegin;
        select forUpdate myTable;
        ttscommit;
        ttsbegin;
        myTable = MyTable::find(1, true);
        myTable.update();
        ttscommit;
    }`)).not.toContain('SEL017');
  });

  it('ignores a forUpdate select made outside any transaction', () => {
    expect(rulesOn(`
    void run()
    {
        MyTable myTable;
        select forUpdate myTable;
        ttsbegin;
        myTable.update();
        ttscommit;
    }`)).not.toContain('SEL017');
  });
});

describe('EXC001 — throw Exception::Error with no message', () => {
  it('flags a bare throw with nothing logged', () => {
    const code = `
    void run(int _qty)
    {
        if (_qty < 0)
        {
            throw Exception::Error;
        }
    }`;
    const v = find(code, 'EXC001');
    expect(v?.severity).toBe('warning');
    expect(v?.fix).toMatch(/throw error\(/);
    expect(v?.fix).toMatch(/xpp-exceptions/);
  });

  it('accepts throw error(...)', () => {
    expect(rulesOn('void run() { throw error("@SYS1"); }')).not.toContain('EXC001');
  });

  it('accepts a throw after a message was written', () => {
    expect(rulesOn(`
    void run()
    {
        error("@SYS1");
        throw Exception::Error;
    }`)).not.toContain('EXC001');
  });

  it('accepts a throw after a validate call that may have logged', () => {
    expect(rulesOn(`
    void run(CustTable _c)
    {
        if (!_c.validateWrite())
        {
            throw Exception::Error;
        }
    }`)).not.toContain('EXC001');
  });

  it('accepts a rethrow inside catch', () => {
    expect(rulesOn(`
    void run()
    {
        try
        {
            this.doWork();
        }
        catch (Exception::Error)
        {
            throw Exception::Error;
        }
    }`)).not.toContain('EXC001');
  });

  it('accepts a throw inside a try, which jumps to this method\'s own catch', () => {
    expect(rulesOn(`
    void run(str _url)
    {
        try
        {
            if (_url == '')
            {
                throw Exception::Error;
            }
        }
        catch
        {
            error('@SYS1');
        }
    }`)).not.toContain('EXC001');
  });

  it('accepts a throw guarded by an if that calls a method', () => {
    expect(rulesOn(`
    void run()
    {
        if (!this.canPost())
        {
            throw Exception::Error;
        }
    }`)).not.toContain('EXC001');
  });

  it('is not fooled by comments next to the catch or inside the guarded block', () => {
    expect(rulesOn(`
    void run()
    {
        try
        {
            this.calc();
        }
        catch (errorEx) // the same as Exception::Error
        {
            throw Exception::Error;
        }
    }`)).not.toContain('EXC001');
    expect(rulesOn(`
    boolean validateDelete()
    {
        if (!super())
        {
            // delete needs an exception to abort the transaction
            throw Exception::Error;
        }
        return true;
    }`)).not.toContain('EXC001');
  });

  it('leaves the other exception kinds alone', () => {
    expect(rulesOn('void run() { throw Exception::UpdateConflict; }')).not.toContain('EXC001');
  });
});

describe('EXC002 — empty catch block', () => {
  it('flags catch { } and catch (Exception::Error) { }', () => {
    const code = `
    void run()
    {
        try { this.a(); }
        catch { }
        try { this.b(); }
        catch (Exception::Error)
        {
        }
    }`;
    const hits = runRules(code, 'xpp').filter(v => v.rule === 'EXC002');
    expect(hits).toHaveLength(2);
    expect(hits[0].severity).toBe('warning');
    expect(hits[0].fix).toMatch(/xpp-exceptions/);
  });

  it('accepts a catch that explains itself in a comment', () => {
    expect(rulesOn(`
    void run()
    {
        try { this.a(); }
        catch (Exception::Error)
        {
            // Optional cleanup: a failure here is not the caller's concern.
        }
    }`)).not.toContain('EXC002');
  });

  it('accepts a catch that does something', () => {
    expect(rulesOn('void run() { try { this.a(); } catch { exceptionTextFallThrough(); } }')).not.toContain('EXC002');
  });
});

describe('TYP002 — conPeek at position 0', () => {
  it('flags conPeek(c, 0)', () => {
    const v = find('void run(container _c) { str s = conPeek(_c, 0); }', 'TYP002');
    expect(v?.severity).toBe('warning');
    expect(v?.excerpt).toBe('conPeek(_c, 0)');
    expect(v?.fix).toMatch(/xpp-data-composite/);
  });

  it('accepts positions from 1 and expressions', () => {
    expect(rulesOn('void run(container _c, int i) { str s = conPeek(_c, 1); s = conPeek(_c, i - 0); s = conPeek(_c, 10); }'))
      .not.toContain('TYP002');
  });

  it('reads the second argument past a nested call', () => {
    expect(rulesOn('void run() { str s = conPeek(this.pack(1, 2), 0); }')).toContain('TYP002');
  });
});

describe('COL001 — a Map constructed with one type', () => {
  it('flags new Map with only one Types argument', () => {
    const v = find('void run() { Map m = new Map(Types::String); }', 'COL001');
    expect(v?.severity).toBe('error');
    expect(v?.fix).toMatch(/two types/);
    expect(v?.fix).toMatch(/xpp-data-collection/);
  });

  it('accepts two types, Types::AnyType values and other constructors', () => {
    // Types::AnyType is shipped 569 times in List, Set, Array and Map: not a defect.
    expect(rulesOn(`
    void run(container _packed)
    {
        List l = new List(Types::AnyType);
        Set s = new Set(Types::AnyType);
        Map m = new Map(Types::String, Types::AnyType);
        Map u = Map::create(_packed);
    }`)).not.toContain('COL001');
  });
});

describe('EVT003 — delegate shape', () => {
  it('flags a delegate that returns a value', () => {
    const v = find('delegate boolean onValidating(Common _record) { }', 'EVT003');
    expect(v?.severity).toBe('error');
    expect(v?.fix).toMatch(/EventHandlerResult/);
    expect(v?.fix).toMatch(/xpp-data-composite/);
  });

  it('flags a delegate with code in its body', () => {
    expect(find('delegate void onPosted(Common _record) { info("x"); }', 'EVT003')?.fix).toMatch(/never runs/);
  });

  it('accepts void delegates with empty bodies, comments included', () => {
    expect(rulesOn(`
    delegate void onPosted(Common _record, EventHandlerResult _result)
    {
        // Subscribers set the result.
    }`)).not.toContain('EVT003');
  });
});
