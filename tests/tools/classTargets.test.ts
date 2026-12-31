/**
 * What a class and its calls bind to: base class, interfaces, overrides, access, arguments.
 * The broken shapes are the probes of oracle:recall (tests/fixtures/compilerMessages.json);
 * the valid ones below are modelled on code that ships with 10.0.50 and that an earlier
 * version of the check reported.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { gzipSync } from 'node:zlib';
import { beforeAll, describe, expect, it } from 'vitest';
import probes from '../../scripts/oracles/probes/compiler-messages-2026-12';
import { type RecordedMessage, helperIndex, referenceKinds, sourceOf, targetKinds } from '../../scripts/oracles/validatorRecall';
import { XppSymbolIndex } from '../../src/metadata/symbolIndex';
import { checkClassTargets } from '../../src/tools/write/classTargets';
import type { DbLike } from '../../src/utils/symbolLookup';

const recorded: RecordedMessage[] = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'compilerMessages.json'), 'utf8'),
);

describe('defects the compiler reports', () => {
  const caught = recorded.filter(r => r.references.length > 0);
  const db = helperIndex(probes.filter(p => p.id.startsWith('Help')));

  it('reports at least as many of them as recorded', () => {
    expect(caught.length).toBeGreaterThanOrEqual(67);
  });

  it.each(caught.map(r => [r.id, r.references] as const))('%s', (id, references) => {
    const source = sourceOf(probes.find(p => p.id === id)!);
    expect(targetKinds(referenceKinds(source, db))).toEqual(expect.arrayContaining([...references]));
  });
});

let db: DbLike;

beforeAll(() => {
  const index = new XppSymbolIndex(':memory:', ':memory:');
  db = index.getReadDb();
  const add = (name: string, type: string, extra: Record<string, unknown> = {}) =>
    index.addSymbol({ name, type, filePath: '/x.xml', model: 'Test', ...extra } as never);
  const store = (type: string, name: string, xml: string) => (db as unknown as { prepare(sql: string): { run(...a: unknown[]): void } })
    .prepare("INSERT INTO object_source (object_type, name, model, xml_gz, indexed_at) VALUES (?, ?, 'Test', ?, '')").run(type, name, gzipSync(xml));
  const cls = (header: string, fields: string, methods: Record<string, string>) => {
    const name = /(?:class|interface)\s+(\w+)/.exec(header)![1];
    add(name, 'class', { extendsClass: /\bextends\s+(\w+)/.exec(header)?.[1] });
    store('class', name, `<Declaration><![CDATA[\n${header}\n{\n${fields}\n}\n]]></Declaration>`);
    for (const [method, source] of Object.entries(methods)) add(method, 'method', { parentName: name, source });
  };
  cls('public abstract class ContosoShape', '#define.ShapeSize(4)\nprotected int sides;', {
    run: 'public void run()\n{\n}',
    area: 'public abstract real area()\n{\n}',
    load: 'protected void load(int _id)\n{\n}',
    describe: "public str describe(str _prefix = '')\n{\n    return _prefix;\n}",
    kind: 'public str kind()\n{\n    return funcName();\n}',
    describeAll: 'public static str describeAll()\n{\n    return funcName();\n}',
  });
  cls('public class ContosoCircle extends ContosoShape', '', {
    area: 'public real area()\n{\n    return 1;\n}',
    load: 'protected void load(int _id)\n{\n}',
  });
  cls('public interface ContosoIPrintable', '', { parmText: 'public str parmText()\n{\n}' });
  cls('[ExtensionOf(classStr(ContosoShape))]\nfinal class ContosoShape_Extension', '', {});
  cls('public class Global', '', {});
  add('ContosoStatus', 'enum');
  store('enum', 'ContosoStatus', '<AxEnum><Name>ContosoStatus</Name><IsExtensible>true</IsExtensible></AxEnum>');
  add('ContosoLimits', 'macro');
  store('macro', 'ContosoLimits', '<Source>#define.MaxLines(10)\n#localmacro.CheckLines\n#endmacro</Source>');
});

const report = (code: string) => checkClassTargets(code, db, { table: new Set(), object: new Set(['tostring']) })
  .map(v => `${v.severity} ${v.identifier}`);
const inMethod = (body: string, header = 'class ContosoUser') => `${header}\n{\n    public void test()\n    {\n${body}\n    }\n}`;

describe('valid code stays silent', () => {
  it.each<[string, string]>([
    ['an override that adds an optional parameter', `class ContosoSquare extends ContosoCircle
{
    public void run(boolean _fast = false)
    {
    }
}`],
    ['an internal override of a public method', `class ContosoSquare extends ContosoCircle
{
    internal void run()
    {
        super();
    }
}`],
    ['a static method that hides an instance method', `class ContosoSquare extends ContosoCircle
{
    public static str kind()
    {
        return classStr(ContosoSquare);
    }
}`],
    ['an interface method with an added optional parameter', `class ContosoLabel implements ContosoIPrintable
{
    str text;
    public str parmText(str _text = text)
    {
        text = _text;
        return text;
    }
}`],
    ['an abstract class that leaves methods to its subclasses', 'abstract class ContosoSolid extends ContosoShape\n{\n}'],
    ['a protected method of the own subclass', inMethod('ContosoCircle circle = new ContosoCircle();\ncircle.load(1);', 'class ContosoShape')],
    ['a method given to eventhandler()', inMethod('ContosoCircle circle = new ContosoCircle();\nviewModel.onChange += eventhandler(circle.run);').replace('viewModel', 'this')],
    ['a chain that starts with new', inMethod('str text = new ContosoCircle().describe();')],
    ['a chained call on the next line', inMethod('ContosoCircle c;\nc.parmQuery().\n    value(1);')],
    ['a predefined function, a local function and prmIsDefault', `class ContosoUser
{
    public void test(int _a = 1)
    {
        void inner(int _b)
        {
            info(int2Str(_b));
        }
        if (prmIsDefault(_a))
        {
            inner(strLen('a'));
        }
    }
}`],
    ['macros of the base class and of a library', `class ContosoSquare extends ContosoCircle
{
    #ContosoLimits
    public void test()
    {
        int size = #ShapeSize + #MaxLines;
        #CheckLines
    }
}`],
    ['a variable that has two types in two functions', inMethod('void inner(int circle)\n{\n}\nContosoCircle circle;\ncircle.missingHere(1);')],
    ['an extensible enum compared by value', inMethod('ContosoStatus status;\nif (status == ContosoStatus::Open)\n{\n    status = ContosoStatus::Closed;\n}')],
  ])('%s', (_what, code) => {
    expect(report(code)).toEqual([]);
  });
});

describe('findings', () => {
  it.each<[string, string, string[]]>([
    ['too few arguments', inMethod('ContosoCircle c = new ContosoCircle();\nContosoShape::describeAll();\nc.describe(1, 2);'), ['error c.describe()']],
    ['a protected method from outside', inMethod('ContosoCircle c = new ContosoCircle();\nc.load(1);'), ['error c.load()']],
    ['new of an abstract class and of an extension class', inMethod('var a = new ContosoShape();\nvar b = new ContosoShape_Extension();'),
      ['error new ContosoShape()', 'error new ContosoShape_Extension()']],
    ['an unknown function', inMethod('contosoMissing(1);'), ['error contosoMissing()']],
    ['a variable nobody declares', inMethod('total = 1;'), ['error total']],
    ['an unknown macro', inMethod('int a = #ContosoUnknown;'), ['warning #ContosoUnknown']],
    ['abstract methods left out', 'class ContosoSquare extends ContosoShape\n{\n}', ['warning ContosoSquare']],
    ['interface methods left out', 'class ContosoLabel implements ContosoIPrintable\n{\n}', ['warning ContosoLabel']],
    ['order of an extensible enum', inMethod('ContosoStatus status;\nboolean late = (status > ContosoStatus::Open);'), ['error ContosoStatus >']],
  ])('%s', (_what, code, expected) => {
    expect(report(code)).toEqual(expected);
  });

  it('says nothing about a class that is not in the index', () => {
    expect(report('class ContosoSquare extends ContosoElsewhere implements ContosoIElsewhere\n{\n    public void run(int _a)\n    {\n        super(_a);\n        field = 1;\n    }\n}')).toEqual([]);
  });
});
