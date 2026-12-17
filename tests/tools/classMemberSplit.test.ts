/**
 * Creating a class from one source text must keep every field and comment of its body.
 *
 * The splitter judged fields line by line: a line counted only when it ended in ';' and held
 * no '('. In the coc-events eval `private const str NoSubject = '(no subject)';` was dropped,
 * the create said success, and the build failed with 'NoSubject' is not declared. Put back
 * together from 35,079 shipped classes, 8,673 came out of the old split changed.
 */
import { describe, expect, it } from 'vitest';
import { XmlTemplateGenerator } from '../../src/tools/xml/xmlTemplateGenerator';

const METHOD = `    /// <summary>\n    /// Runs.\n    /// </summary>\n    [Hookable(false)]\n    public void run()\n    {\n        info('x');\n    }`;
const inner = (members: string, after = '') =>
  XmlTemplateGenerator.splitXppClassSource(`public class ContosoA\n{\n${members}\n\n${METHOD}\n${after}}\n`);

describe('fields of a class whose methods are inside its braces', () => {
  it.each([
    ['a parenthesis in a literal', "    private const str NoSubject = '(no subject)';"],
    ['a call as initializer', '    utcdatetime started = DateTimeUtil::utcNow();'],
    ['an object as initializer', '    Map prices = new Map(Types::String, Types::Real);'],
    ['a comment behind it', '    int x; // why'],
    ['a block comment behind it', '    int x; /* why; */'],
    ['a declaration on two lines', '    container names = ["a",\n        "b"];'],
    ['a comment above it', '    // The last record read.\n    RecId lastRecId;'],
    ['an attribute above it', '    [SomeAttribute]\n    int x;'],
    ['two on one line', '    int a; int b;'],
    ['a macro with braces', '    #localmacro.Loop\n        while (%1) { %2; }\n    #endmacro\n    int x;'],
    ['a macro with a parenthesis', '    #define.Max(100)\n    int x;'],
  ])('%s is kept as written', (_, members) => {
    const { declaration, methods } = inner(members);
    expect(declaration).toBe(`public class ContosoA\n{\n${members}\n\n}`);
    expect(methods).toEqual([{ name: 'run', source: METHOD.trim() }]);
  });

  it('a field between two methods, and one after the last, move to the declaration', () => {
    const { declaration, methods } = inner('    int a;', `\n    str b = strFmt('%1', 1);\n\n    void stop()\n    {\n    }\n\n    int c; // last\n`);
    expect(declaration).toBe("public class ContosoA\n{\n    int a;\n    str b = strFmt('%1', 1);\n    int c; // last\n\n}");
    expect(methods.map(m => [m.name, m.source.startsWith('void stop')])).toEqual([['run', false], ['stop', true]]);
  });

  it('a comment directly above the method stays with the method', () => {
    const { declaration, methods } = inner('    int a;\n\n    // Called by the batch.');
    expect(declaration).not.toContain('Called');
    expect(methods[0].source).toMatch(/^\/\/ Called by the batch\./);
  });
});

describe('fields outside the class braces', () => {
  it('move in once, and the method does not keep a copy', () => {
    const { declaration, methods } = XmlTemplateGenerator.splitXppClassSource(
      `public class ContosoA\n{\n}\n\nconst str None = '(none)';\n\n${METHOD}`);
    expect(declaration).toBe("public class ContosoA\n{\n    const str None = '(none)';\n\n}");
    expect(methods[0].source).toBe(METHOD.trim());
  });
});
