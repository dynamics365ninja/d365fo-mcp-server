/**
 * The checks of classTargets.ts on an index without stored source
 * (index.storeObjectSource=false): the AOT file answers instead. With no file either, what
 * the object holds is unknown, and nothing may be reported because of it. Each object can be
 * unreadable on its own: with all of them gone, an earlier check is silent already.
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'no-stored-source-'));

vi.mock('../../src/utils/packagesRoot.js', async importOriginal => {
  const actual = await importOriginal<typeof import('../../src/utils/packagesRoot.js')>();
  return {
    ...actual,
    resolveIndexedFilePath: (file: string) => actual.resolveIndexedFilePath(file, { roots: [root] }),
  };
});

const { XppSymbolIndex } = await import('../../src/metadata/symbolIndex.js');
const { checkClassTargets } = await import('../../src/tools/write/classTargets.js');

const MODEL = 'ContosoExt';
const openIndexes: Array<{ close(): void }> = [];

/** An index of the objects below. `unreadable`: whose AOT file is gone. */
function indexOf(unreadable: readonly string[] | 'all' = []) {
  const index = new XppSymbolIndex(':memory:', ':memory:', { storeObjectSource: false });
  openIndexes.push(index);
  // Package-relative, as a full build stores the files of a custom model.
  const add = (type: string, folder: string, name: string, xml: string, extra: Record<string, unknown> = {}) => {
    const gone = unreadable === 'all' || unreadable.includes(name);
    const model = gone ? 'ContosoGone' : MODEL;
    if (!gone) {
      const file = path.join(root, model, model, folder, `${name}.xml`);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, xml);
    }
    index.addSymbol({
      name,
      type,
      model,
      filePath: `${model}/${model}/${folder}/${name}.xml`,
      ...extra,
    } as never);
  };
  const cls = (header: string, fields = '', methods: Record<string, string> = {}) => {
    const name = /class\s+(\w+)/.exec(header)![1];
    add(
      'class',
      'AxClass',
      name,
      `<AxClass><Name>${name}</Name><SourceCode><Declaration><![CDATA[\n${header}\n{\n${fields}\n}\n]]></Declaration></SourceCode></AxClass>`,
      { extendsClass: /\bextends\s+(\w+)/.exec(header)?.[1] },
    );
    for (const [method, source] of Object.entries(methods))
      index.addSymbol({
        name: method,
        type: 'method',
        parentName: name,
        model: MODEL,
        filePath: '/x.xml',
        source,
      } as never);
  };
  cls('public class ContosoBase', 'protected int total;', {
    refresh: 'protected void refresh()\n{\n}',
  });
  cls('public class ContosoMiddle extends ContosoBase');
  cls('public class ContosoLeaf extends ContosoMiddle', '', { leafOnly: 'protected void leafOnly()\n{\n}' });
  cls('public class Global');
  cls('[ExtensionOf(classStr(ContosoBase))]\nfinal class ContosoBase_Extension', 'int added;');
  const db = index.getReadDb() as unknown as { prepare(sql: string): { run(...a: unknown[]): void } };
  db.prepare(
    "INSERT INTO extension_metadata (extension_name, base_object_name, extension_type, model) VALUES ('ContosoBase_Extension', 'ContosoBase', 'class-extension', ?)",
  ).run(MODEL);

  add(
    'macro',
    'AxMacroDictionary',
    'ContosoLimits',
    '<AxMacroDictionary><Name>ContosoLimits</Name><Source>#define.MaxLines(10)</Source></AxMacroDictionary>',
  );
  const edt = (name: string, xml: string, base: string | null) => {
    add('edt', 'AxEdt', name, xml);
    db.prepare('INSERT INTO edt_metadata (edt_name, extends, model) VALUES (?, ?, ?)').run(name, base, MODEL);
  };
  edt('ContosoCode', '<AxEdt type="AxEdtString"><Name>ContosoCode</Name></AxEdt>', null);
  edt(
    'ContosoCodes',
    '<AxEdt type="AxEdtString"><Name>ContosoCodes</Name><Extends>ContosoCode</Extends><ArrayElements><AxEdtArrayElement><Name>Two</Name></AxEdtArrayElement></ArrayElements></AxEdt>',
    'ContosoCode',
  );
  return (code: string) =>
    checkClassTargets(code, index.getReadDb() as never, { table: new Set(), object: new Set() } as never).map(
      v => `${v.severity} ${v.identifier}`,
    );
}

afterAll(() => {
  openIndexes.forEach(i => i.close());
  fs.rmSync(root, { recursive: true, force: true });
});

const inMethod = (body: string, header = 'class ContosoUser') =>
  `${header}\n{\n    public void test()\n    {\n${body}\n    }\n}`;

const VALID: Array<[string, string]> = [
  ['a macro of a library', inMethod('#ContosoLimits\nint i = #MaxLines;')],
  [
    'a protected method declared two levels up',
    inMethod('ContosoLeaf other;\nother.refresh();', 'class ContosoUser extends ContosoLeaf'),
  ],
  ['a field of an extension of the base class', inMethod('added = 1;', 'class ContosoUser extends ContosoBase')],
  ['an element of an array type', inMethod('ContosoCodes codes;\ncodes[1] = "A";')],
];

const BROKEN: Array<[string, string, string]> = [
  ['a macro nobody defines', inMethod('#ContosoLimits\nint i = #MinLines;'), 'warning #MinLines'],
  [
    'a protected call from an unrelated class',
    inMethod('ContosoLeaf other;\nother.refresh();'),
    'error other.refresh()',
  ],
  ['a field nobody declares', inMethod('missing = 1;', 'class ContosoUser extends ContosoBase'), 'missing'],
  ['an index into a string', inMethod('ContosoCode code;\nstr c = code[1];'), 'error code['],
];

describe('the AOT files can be read', () => {
  const report = indexOf();
  it.each(VALID)('accepts %s', (_what, code) => expect(report(code)).toEqual([]));
  it.each(BROKEN)('reports %s', (_what, code, found) => expect(report(code).join('\n')).toContain(found));
});

describe('no AOT file can be read', () => {
  const report = indexOf('all');
  it.each(VALID)('accepts %s', (_what, code) => expect(report(code)).toEqual([]));
  it('reports a macro nobody defines when no library is named', () => {
    expect(report(inMethod('int i = #MinLines;'))).toEqual(['warning #MinLines']);
  });
});

describe('one AOT file cannot be read', () => {
  const inBase =
    'class ContosoBase\n{\n    public void test()\n    {\n        ContosoLeaf leaf;\n        leaf.leafOnly();\n    }\n}';
  it.each([
    ['ContosoMiddle', 'a protected method of a class that may extend this one', inBase],
    [
      'ContosoMiddle',
      'a protected method of what may be a base class',
      inMethod('ContosoBase other;\nother.refresh();', 'class ContosoUser extends ContosoLeaf'),
    ],
    [
      'ContosoBase_Extension',
      'a field the extension may declare',
      inMethod('added = 1;', 'class ContosoUser extends ContosoBase'),
    ],
    ['ContosoCodes', 'an element of what may be an array type', inMethod('ContosoCodes codes;\ncodes[1] = "A";')],
    ['ContosoLimits', 'a macro the library may have', inMethod('#ContosoLimits\nint i = #MaxLines;')],
  ])('%s: accepts %s', (name, _what, code) => expect(indexOf([name])(code)).toEqual([]));
});

it('an extension class that is read but has no class in its declaration hides no error', () => {
  const report = indexOf();
  const file = path.join(root, MODEL, MODEL, 'AxClass', 'ContosoBase_Extension.xml');
  const original = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(
    file,
    '<AxClass><Name>ContosoBase_Extension</Name><SourceCode><Declaration><![CDATA[\n// empty\n]]></Declaration></SourceCode></AxClass>',
  );
  try {
    expect(report(inMethod('missing = 1;', 'class ContosoUser extends ContosoBase')).join('\n')).toContain('missing');
  } finally {
    fs.writeFileSync(file, original);
  }
});
