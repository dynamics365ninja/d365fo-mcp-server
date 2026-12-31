/** Names read from a field declaration: they decide "declared twice" and "no such field". */
import { describe, expect, it } from 'vitest';
import { fieldNames } from '../../src/tools/analysis/memberShapeRules';

describe('fieldNames', () => {
  it.each([
    ['int a[5], b = 3', ['a', 'b']],
    ['str 60 name', ['name']],
    ['private List<int>[] c', ['c']],
    ['System.Collections.Generic.Dictionary<str, List<int>> a, b', ['a', 'b']],
    ['boolean late = (a > b)', ['late']],
    ['using System', []],
  ])('%s', (text, names) => {
    expect(fieldNames(text)).toEqual(names);
  });

  it('stays fast on repeated type arguments', () => {
    const start = performance.now();
    fieldNames('A<' + '> A<'.repeat(20_000));
    expect(performance.now() - start).toBeLessThan(1_000);
  });
});
