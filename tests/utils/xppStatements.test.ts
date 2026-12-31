import { describe, expect, it } from 'vitest';
import { maskXpp } from '../../src/utils/xppLexer';
import { everyStatement, readStatements } from '../../src/utils/xppStatements';

const read = (body: string) => readStatements(maskXpp(body));
const kinds = (body: string) => read(body)?.map(s => s.kind);
const declared = (body: string) => [...everyStatement(read(body) ?? [])]
  .flatMap(s => (s.kind === 'declaration' ? s.names.map(n => `${s.type} ${n.name}${n.value ? ` = ${n.value}` : ''}`) : []));

describe('readStatements', () => {
  it('reads every kind of statement', () => {
    expect(kinds(`
      int i = 1;
      if (i) { i++; } else i--;
      while select custTable { i++; }
      for (int j = 0; j < 3; j++) i++;
      do { i++; } while (i < 9);
      switch (i) { case 1, 2: break; default: return; }
      try { i++; } catch (Exception::Error) { retry; } catch { } finally { i = 0; }
      changecompany ('USMF') { i++; }
      ttsbegin;
      return i;`)).toEqual([
      'declaration', 'if', 'loop', 'loop', 'loop', 'switch', 'try', 'wrapped', 'other', 'jump',
    ]);
  });

  it('reads declarations with their values, also inside other statements', () => {
    expect(declared(`
      str 60 name = 'a', other;
      System.Type [] types;
      List<str> names = new List();
      using (var reader = this.open()) { real part = 1.5; }
      for (int j = 0; j < 3; j++) { }`).map(d => d.replace(/ {2,}/g, ' '))).toEqual([
      "str 60 name = ' '", 'str 60 other', 'System.Type [] types', 'List<str> names = new List()',
      'var reader = this.open()', 'real part = 1.5', 'int j = 0',
    ]);
  });

  it('reads a local function', () => {
    const [f] = read('void inner(int _a) { int b; } inner(1);')!;
    expect(f).toMatchObject({ kind: 'function', name: 'inner', params: 'int _a' });
  });

  it('keeps offsets into the body', () => {
    const body = "info('x');\n  int late = 2;";
    const s = read(body)![1];
    expect(s.kind === 'declaration' && body.slice(s.names[0].offset, s.names[0].offset + 4)).toBe('late');
  });

  it.each([
    ['a macro where a statement starts', '#RetryBlock\n i++;'],
    ['an else without its if', 'else { }'],
    ['a block that does not close', 'if (a) { i++;'],
  ])('answers null for %s', (_what, body) => {
    expect(read(body)).toBeNull();
  });
});
