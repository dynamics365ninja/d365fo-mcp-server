/**
 * `Class::Constant` is a reference to a constant or a static field, which the class
 * declaration holds and the index has no row for. It used to be reported as
 * "Static method not found", an error that also refuses the write under GROUNDING_ENFORCE.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { XppSymbolIndex } from '../../src/metadata/symbolIndex';
import { closestName, staticMemberNames } from '../../src/tools/write/classConstants';
import {
  gateOnReferenceErrors,
  resolveXppReferences,
  type ResolverDeps,
} from '../../src/tools/write/resolveReferences';

const MODEL = 'ContosoExt';

let tmpDir: string;
let index: XppSymbolIndex;
let deps: ResolverDeps;

const classXml = (name: string, declaration: string) =>
  `<?xml version="1.0" encoding="utf-8"?>
<AxClass xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
	<Name>${name}</Name>
	<SourceCode>
		<Declaration><![CDATA[
${declaration}
]]></Declaration>
		<Methods />
	</SourceCode>
</AxClass>`;

/** Index a class; `stored` is the copy in the index, `onDisk` the file. */
function addClass(name: string, opts: { stored?: string; onDisk?: string; extendsClass?: string } = {}) {
  const filePath = path.join(tmpDir, MODEL, MODEL, 'AxClass', `${name}.xml`);
  if (opts.onDisk) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, classXml(name, opts.onDisk));
  }
  index.addSymbol({ name, type: 'class', filePath, model: MODEL, extendsClass: opts.extendsClass });
  if (opts.stored) index.writeObjectSource('class', name, MODEL, classXml(name, opts.stored));
}

const findings = (expr: string) =>
  resolveXppReferences(`public void run()\n{\n    ${expr};\n}`, deps).violations.filter(
    v => v.kind === 'unknown-static-member',
  );

beforeAll(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xpp-class-constant-'));
  index = new XppSymbolIndex(':memory:', ':memory:', { storeObjectSource: true });

  addClass('ContosoBase', { stored: "public class ContosoBase\n{\n    public const str Inherited = 'x';\n}" });
  addClass('ContosoHelper', {
    extendsClass: 'ContosoBase',
    stored: `public class ContosoHelper extends ContosoBase
{
    public static const str OrderNumber = 'OrderNumber';
    private static Map cache;
    str instanceField;
}`,
  });
  index.addSymbol({
    name: 'find',
    type: 'method',
    parentName: 'ContosoHelper',
    filePath: 'x.xml',
    model: MODEL,
    signature: 'public static ContosoHelper find()',
  });
  addClass('ContosoHelper_Extension', {
    stored:
      '[ExtensionOf(classStr(ContosoHelper))]\nfinal class ContosoHelper_Extension\n{\n    public const int FromExtension = 1;\n}',
  });
  index.db
    .prepare(
      'INSERT INTO extension_metadata (extension_name, base_object_name, extension_type, model) VALUES (?, ?, ?, ?)',
    )
    .run('ContosoHelper_Extension', 'ContosoHelper', 'class-extension', MODEL);

  addClass('ContosoChanged', {
    stored: 'public class ContosoChanged\n{\n}',
    onDisk: 'public class ContosoChanged\n{\n    public const int Newer = 1;\n}',
  });
  addClass('ContosoFileOnly', { onDisk: 'public class ContosoFileOnly\n{\n    public const int OnDisk = 1;\n}' });
  addClass('ContosoCompiledOnly');
  addClass('ContosoRoot', { extendsClass: 'Object', stored: 'class ContosoRoot extends Object\n{\n}' });
  addClass('ContosoOrphan', {
    extendsClass: 'ContosoNotIndexed',
    stored: 'public class ContosoOrphan extends ContosoNotIndexed\n{\n    const int Own = 1;\n}',
  });

  index.addSymbol({ name: 'ContosoTable', type: 'table', filePath: 'x.xml', model: MODEL });
  index.writeObjectSource(
    'table',
    'ContosoTable',
    MODEL,
    classXml('ContosoTable', 'public class ContosoTable extends common\n{\n    public const int MaxRows = 5;\n}'),
  );

  deps = { db: index.getReadDb(), getLabelById: () => [], getLabelFileIds: () => [] };
});

afterEach(() => {
  delete process.env.GROUNDING_ENFORCE;
});

afterAll(() => {
  index.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('Class::Constant', () => {
  it.each([
    ['a constant', 'ContosoHelper::OrderNumber'],
    ['another casing', 'contosohelper::ordernumber'],
    ['a static field', 'ContosoHelper::cache'],
    ['a constant of the parent class', 'ContosoHelper::Inherited'],
    ['a constant of an extension class', 'ContosoHelper::FromExtension'],
    ['a constant of a table', 'ContosoTable::MaxRows'],
    ['a constant newer than the index', 'ContosoChanged::Newer'],
    ['a constant of a class without a stored copy', 'ContosoFileOnly::OnDisk'],
  ])('accepts %s', (_what, expr) => {
    expect(findings(`str s = ${expr}`)).toEqual([]);
  });

  it('reports a misspelled constant and names the closest one', () => {
    const found = findings('str s = ContosoHelper::OrderNumbr');
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ severity: 'error', identifier: 'ContosoHelper::OrderNumbr', line: 3 });
    expect(found[0].detail).toContain('Did you mean `OrderNumber`?');
  });

  it('reports an instance field, which :: does not reach', () => {
    expect(findings('str s = ContosoHelper::instanceField')[0]?.severity).toBe('error');
  });

  it('still reports a call of a method that does not exist, also one named like a constant', () => {
    expect(findings('ContosoHelper::findXyz()')[0]?.severity).toBe('error');
    expect(findings('ContosoHelper::OrderNumber ()')[0]?.severity).toBe('error');
    expect(findings('ContosoHelper::find()')).toEqual([]);
  });

  it('points to the table when the owner is a table', () => {
    expect(findings('int i = ContosoTable::MaxRow')[0]?.detail).toContain('objectType="table"');
  });

  it('warns when a parent class is not in the index', () => {
    expect(findings('int i = ContosoOrphan::Own')).toEqual([]);
    const found = findings('int i = ContosoOrphan::FromParent');
    expect(found[0]?.severity).toBe('warning');
    expect(found[0]?.detail).toContain('ContosoNotIndexed');
  });

  it('does not take the root class Object for a missing parent', () => {
    expect(findings('int i = ContosoRoot::Typo')[0]?.severity).toBe('error');
  });

  it('works with an index that has no extension_metadata table', () => {
    const old = {
      prepare: (sql: string) => {
        if (sql.includes('extension_metadata')) throw new Error('no such table: extension_metadata');
        return deps.db.prepare(sql);
      },
    };
    const check = (code: string) => resolveXppReferences(code, { ...deps, db: old }).violations;
    expect(check('str s = ContosoHelper::OrderNumber;')).toEqual([]);
    expect(check('str s = ContosoHelper::OrderNumbr;')).toHaveLength(1);
  });

  it('warns when the declaration cannot be read, and does not refuse the write', () => {
    const found = findings('int i = ContosoCompiledOnly::Anything');
    expect(found).toHaveLength(1);
    expect(found[0].severity).toBe('warning');
    expect(found[0].detail).toContain('Could not check');

    process.env.GROUNDING_ENFORCE = 'true';
    const gate = (code: string) => gateOnReferenceErrors(code, { ...deps, getReadDb: () => deps.db }, 'test');
    expect(gate('int i = ContosoCompiledOnly::Anything;')).toBeNull();
    expect(gate('str s = ContosoHelper::OrderNumber;')).toBeNull();
    expect(gate('str s = ContosoHelper::OrderNumbr;')).not.toBeNull();
  });
});

describe('staticMemberNames', () => {
  it('reads every way a constant is written', () => {
    expect(
      staticMemberNames(`
/// public const int InComment = 1;
[SomeAttribute('a, b'), Other]
public final class ContosoConstants
{
    #define.Macro('x')
    #localmacro.Fields
        FieldOne, FieldTwo
    #endmacro
    public static const str Plain = 'a; public const int InString = 1';
    [Obsolete('old; one', false)]
    internal const int First = 1, Second = 2;
    public const str Folder = @'\\Contoso\\';
    static readonly container Lines = [1, 2, 3];
    private static str buffer[10], other;
    const str FromEnum = ContosoOther::Value;
    int instanceField;
}`),
    ).toEqual(['Plain', 'First', 'Second', 'Folder', 'Lines', 'buffer', 'other', 'FromEnum']);
  });
});

describe('closestName', () => {
  it('suggests only a name that is close', () => {
    expect(closestName('OrderNumbr', ['Order', 'OrderNumber'])).toBe('OrderNumber');
    expect(closestName('Invented', ['OrderNumber'])).toBeUndefined();
    expect(closestName('No', ['Go'])).toBeUndefined();
  });
});
