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
    expect(caught.length).toBeGreaterThanOrEqual(113);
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
