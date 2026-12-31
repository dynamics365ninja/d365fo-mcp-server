/**
 * Rules for headers and statements that do not compile (memberShapeRules, statementShapeRules,
 * extensionShapeRules). The broken code is the probe set of oracle:recall, each compiled by
 * xppc; the valid code below is modelled on shapes that ship with 10.0.50 and that an earlier
 * version of a rule reported.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import probes from '../../scripts/oracles/probes/compiler-messages-2026-12';
import { sourceOf } from '../../scripts/oracles/validatorRecall';
import { runRules } from '../../src/tools/analysis/validateXpp';

const recorded: Array<{ id: string; message: string; rules: string[] }> = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'compilerMessages.json'), 'utf8'),
);
const rulesOf = (code: string) => [...new Set(runRules(code, 'xpp').map(v => v.rule))];
const errorsOf = (code: string) => runRules(code, 'xpp').filter(v => v.severity === 'error').map(v => `${v.rule}: ${v.excerpt}`);

describe('defects the compiler reports', () => {
  const caught = recorded.filter(r => r.rules.length > 0);

  it('reports at least as many of them as recorded', () => {
    expect(caught.length).toBeGreaterThanOrEqual(168);
  });

  it.each(caught.map(r => [r.id, r.rules] as const))('%s', (id, rules) => {
    const probe = probes.find(p => p.id === id)!;
    expect(rulesOf(sourceOf(probe))).toEqual(expect.arrayContaining([...rules]));
  });
});

/** A class in the layout of an AOT file: the declaration, then every method by itself. */
const VALID: Record<string, string> = {
  'instance form handlers in a form extension': `[ExtensionOf(formStr(CustTable))]
internal final class CustTableFormContoso_Extension
{
    [FormEventHandler(formStr(CustTable), FormEventType::Initialized)]
    public void contosoInitialized(xFormRun _sender, FormEventArgs _e)
    {
    }
}`,
  'static display and edit methods of a table extension': `[ExtensionOf(tableStr(CustTable))]
final class CustTableContoso_Extension
{
    public static display Name contosoName(CustTable _this)
    {
        return _this.name();
    }

    internal static edit Name contosoEdit(CustTable _this, boolean _set, Name _value)
    {
        return _value;
    }
}`,
  'an internal handler and a post handler that returns a value': `internal final class ContosoHandlers
{
    [DataEventHandler(tableStr(CustTable), DataEventType::Inserted)]
    internal static void onInserted(Common _sender, DataEventArgs _e)
    {
    }

    [PostHandlerFor(classStr(SalesFormLetter), methodStr(SalesFormLetter, run))]
    public static int postRun(XppPrePostArgs _args)
    {
        return 1;
    }
}`,
  'an enum value called Return, and the same enum value twice': `class ContosoSwitch
{
    public void run(WorkflowTrackingType _type)
    {
        switch (_type)
        {
            case WorkflowTrackingType::Return:
                break;
            case WorkflowTrackingType::Return:
                break;
            default:
                break;
        }
    }
}`,
  'an abstract method with skipped code': `abstract class ContosoCopy
{
}

    public abstract void copy()
    {
        #if.never
        ttsbegin;
        #endif
    }
`,
  'a call whose name is a keyword': `class ContosoColumn
{
    public static str column()
    {
        return SysComputedColumn::
            if (SysComputedColumn::isNullExpression('a'), 'b', 'c');
    }
}`,
  'firstonly in the select and in its join': `class ContosoSelect
{
    public void run()
    {
        CustTable custTable;
        CustGroup custGroup;

        select firstonly AccountNum from custTable
            where custTable.AccountNum == '1'
            join firstonly Name from custGroup
                where custGroup.CustGroup == custTable.CustGroup;
    }
}`,
  'insert_recordset from a join': `class ContosoInsert
{
    public void run()
    {
        ContosoTmp tmp;
        CustTable custTable;
        CustGroup custGroup;

        insert_recordset tmp (AccountNum, Name)
            select AccountNum from custTable
                join Name from custGroup
                    where custGroup.CustGroup == custTable.CustGroup;
        insert_recordset tmp (AccountNum, Name)
            select firstonly AccountNum, CustGroup from custTable;
    }
}`,
  'a real in a conditional expression, a do-while and a container assignment after if': `class ContosoStatements
{
    public void run(boolean _half)
    {
        real factor = _half ?.5 : 1.0;
        int a;
        int b;

        do
        {
            a++;
        }
        while (a < 10);

        if (_half) [a, b] = [1, 2];
    }
}`,
  'a break behind a return, also in a nested switch': `class ContosoReturns
{
    public static int one(NoYes _a, NoYes _b)
    {
        switch (_a)
        {
            case NoYes::Yes:
                return 1;
                break;
            default:
                switch (_b)
                {
                    case NoYes::Yes:
                        return 2;
                    default:
                        throw error('x');
                }
                break;
        }
    }
}`,
  'fields of an aggregate used in setting, and group by in two parts of a join': `class ContosoSum
{
    public void run()
    {
        ContosoTmp tmp;
        CustTrans trans;
        CustTable custTable;

        update_recordset tmp
            setting Amount = trans.AmountMST
            join sum(AmountMST) from trans
                where trans.AccountNum == tmp.AccountNum;
        insert_recordset tmp (AccountNum, Amount)
            select AccountNum from custTable
                group by custTable.AccountNum
                join sum(AmountMST) from trans
                    group by trans.CurrencyCode
                    where trans.AccountNum == custTable.AccountNum;
    }
}`,
  'a statement and a loop header that go on in the next line': `class ContosoLines
{
    public void run(Map _map)
    {
        ContosoLines lines = new
            ContosoLines();
        CustTable t;

        for
        (
            t = CustTable::find('1') ? CustTable::find('1') : CustTable::find('2');
            t;
            t = CustTable::find('3')
        )
        {
            lines.run(_map);
        }
    }
}`,
  'fields on both sides of an #if, and one with an odd type': `class ContosoFields
{
    #if.Never
    str text;
    #endif
    #ifnot.Never
    str text;
    #endif
    System.Int32[,] matrix;
}`,
  'a table without extends common that overrides kernel methods': `public class ContosoTable
{
}

    public void insert()
    {
        super();
    }

    public boolean validateWrite()
    {
        boolean ret = super();
        return ret;
    }
`,
  'the same variable name in blocks beside each other, and in a local function': `class ContosoScopes
{
    public void run()
    {
        void inner()
        {
            int i = 1;
            info(int2Str(i));
        }

        for (int i = 0; i < 2; i++)
        {
            inner();
        }
        if (true)
        {
            int i = 3;
            info(int2Str(i));
        }
    }
}`,
  'conversions the compiler accepts': `class ContosoConversions
{
    public void run()
    {
        int i = 1;
        int64 big = i;
        real part = i;
        boolean flag = 1;
        str text = strFmt('%1', part);
        anytype any = 'a';
        str other = any;
        text = text + other;
        NoYes answer = flag;
        info(text + int2Str(big mod 2) + enum2Str(answer));
    }
}`,
};

describe('code that compiles', () => {
  it.each(Object.entries(VALID))('says nothing about %s', (_name, code) => {
    expect(errorsOf(code)).toEqual([]);
  });
});

describe('COC004 for a wrapper without next', () => {
  const wrapper = (target: string, method: string) => `[ExtensionOf(${target})]
final class ContosoTarget_Extension
{
    public void ${method}()
    {
        info("@ContosoExt:Done");
    }
}`;
  const coc = (code: string, declares?: boolean) =>
    runRules(code, 'xpp', undefined, { declaresMethod: () => declares }).filter(v => v.rule === 'COC004');

  it('reports a data method of a table without the index', () => {
    expect(coc(wrapper('tableStr(CustTable)', 'insert'))).toHaveLength(1);
  });

  it('reports a method the index knows on the target', () => {
    expect(coc(wrapper('classStr(SalesFormLetter)', 'run'), true)).toHaveLength(1);
  });

  it('leaves a new method alone, and one the index cannot decide', () => {
    expect(coc(wrapper('classStr(SalesFormLetter)', 'contosoRun'), false)).toEqual([]);
    expect(coc(wrapper('classStr(SalesFormLetter)', 'contosoRun'))).toEqual([]);
  });
});

describe('a field that a select lists twice', () => {
  const select = "select AccountNum, AccountNum from custTable;";
  const inMethod = (body: string) => `class ContosoTwice\n{\n    public void run()\n    {\n        CustTable custTable;\n        ContosoTmp tmp;\n        ${body}\n    }\n}`;

  it('is a mistake in a plain select', () => {
    expect(rulesOf(inMethod(select))).toContain('SEL024');
  });

  it('fills two fields in insert_recordset', () => {
    expect(rulesOf(inMethod(`insert_recordset tmp (AccountNum, Name) ${select}`))).not.toContain('SEL024');
  });
});
