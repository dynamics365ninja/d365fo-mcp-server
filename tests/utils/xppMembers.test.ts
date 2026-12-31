import { describe, expect, it } from 'vitest';
import { maskStringsAndComments } from '../../src/tools/analysis/validateXpp';
import { methodsWithOwner, readMembers, splitTopLevel } from '../../src/utils/xppMembers';

const read = (code: string) => readMembers(maskStringsAndComments(code));

const METHOD = `    [DataMember('Name'), SysObsolete("text, with ) in it")]
    protected internal static str parmName(str _name = strFmt('%1', 1), int _count = 0)
    {
        return _name;
    }
`;

describe('readMembers', () => {
  it.each([
    ['one pasted class', `public final class ContosoA extends RunBase\n{\n    private int total = 1;\n\n${METHOD}}\n`],
    ['the blocks of an AOT file', `public final class ContosoA extends RunBase\n{\n    private int total = 1;\n}\n\n${METHOD}`],
  ])('reads %s', (_name, code) => {
    const members = read(code);
    expect(members.classes).toHaveLength(1);
    const [cls] = members.classes;
    expect(cls.name).toBe('ContosoA');
    expect(cls.modifiers).toEqual(expect.arrayContaining(['public', 'final']));
    expect(cls.tail).toMatch(/extends\s+RunBase/);
    expect(cls.fields).toHaveLength(1);

    const [{ method, owner }] = methodsWithOwner(members);
    expect(owner?.name).toBe('ContosoA');
    expect(method.name).toBe('parmName');
    expect(method.returnType).toBe('str');
    expect(method.modifiers).toEqual(expect.arrayContaining(['protected', 'internal', 'static']));
    expect(method.attributes).toContain('DataMember');
    expect(method.params!.map(p => p.name)).toEqual(['_name', '_count']);
  });

  it('reads a method without its class', () => {
    const [{ method, owner }] = methodsWithOwner(read(METHOD));
    expect(method.name).toBe('parmName');
    expect(owner).toBeUndefined();
  });

  it('splits a list at the commas of the top level only', () => {
    expect(splitTopLevel('a, f(b, c), [d, e]').map(s => s.trim())).toEqual(['a', 'f(b, c)', '[d, e]']);
  });
});
