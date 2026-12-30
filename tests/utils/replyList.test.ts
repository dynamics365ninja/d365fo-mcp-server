/** The one rule for reply limits (#1569): what stopped a list, the budget, and a batch's shares. */
import { describe, expect, it } from 'vitest';
import { factsText, fitBatch, fitCount, listFacts, shareBudget } from '../../src/utils/replyList';
import { searchAdvice, withinLimit } from '../../src/utils/searchLimits';

describe('listFacts', () => {
  const advice = { limit: 'L', size: 'S', source: 'R' };
  it.each([
    ['complete', { total: 3, listed: 3 }, undefined],
    ['complete, exactly at the limit', { total: 20, listed: 20, limit: 20 }, undefined],
    ['stopped by the limit', { total: 50, listed: 20, limit: 20 }, 'limit'],
    ['at the limit, and the lookup stopped there', { total: 20, listed: 20, limit: 20, totalIsLowerBound: true }, 'limit'],
    ['stopped by size below the limit', { total: 50, listed: 12, limit: 20 }, 'size'],
    ['stopped by size without a limit', { total: 50, listed: 12 }, 'size'],
    ['everything found is listed, but there can be more', { total: 7, listed: 7, limit: 20, totalIsLowerBound: true }, 'source'],
  ])('%s', (_name, list, limitedBy) => {
    const f = listFacts({ ...list, advice });
    expect(f.limitedBy).toBe(limitedBy);
    expect(f.notes).toEqual(limitedBy ? [advice[limitedBy as keyof typeof advice]] : undefined);
  });

  it('says the same in the text', () => {
    const f = listFacts({ total: 56403, listed: 53, limit: 1000, advice: { size: 'Narrow it.' } });
    expect(factsText(f)).toBe('Listed 53 of 56,403 (limit 1000, stopped by reply size).\nNarrow it.');
    expect(factsText(listFacts({ total: 20, listed: 20, limit: 20, totalIsLowerBound: true }), 'matches'))
      .toBe('Listed 20 of at least 20 matches (limit 20, stopped by limit).');
  });
});

describe('fitCount', () => {
  const rows = (n: number) => n * 10;
  it('gives the most entries within the budget', () => {
    for (let max = 0; max < 30; max++) {
      for (const budget of [10, 55, 100, 299]) {
        expect(fitCount(max, budget, rows)).toBe(Math.min(max, Math.max(1, Math.floor(budget / 10))));
      }
    }
  });
});

describe('batches', () => {
  it('shortens the longest answers first', () => {
    expect(shareBudget([10, 20, 30], 100)).toEqual([10, 20, 30]);
    expect(shareBudget([10, 500, 300], 210)).toEqual([10, 100, 100]);
  });

  it('runs only the long parts again, and drops none', async () => {
    const runs: number[][] = [[], [], []];
    const parts = [5, 80, 90].map((full, i) => async (budget: number) => {
      runs[i].push(budget);
      return 'x'.repeat(Math.min(full, budget));
    });
    const out = await fitBatch(parts, r => r.length, 100, 105);
    expect(out.map(r => r.length)).toEqual([5, 50, 50]);
    expect(runs.map(r => r.length)).toEqual([1, 2, 2]);
  });
});

describe('withinLimit', () => {
  const row = (name: string) => ({ name, custom: name.startsWith('c') });
  const cut = (names: string[], limit: number) => withinLimit(names.map(row), limit, r => r.custom).map(r => r.name);
  it('leaves room for standard rows behind many custom ones, and fills up when there are few', () => {
    expect(cut(['x', 'c1', 'c2', 'c3', 'c4', 'm1', 'm2', 'm3'], 4)).toEqual(['x', 'c1', 'c2', 'm1']);
    expect(cut(['c1', 'c2', 'c3', 'c4', 'm1'], 4)).toEqual(['c1', 'c2', 'c3', 'm1']);
    expect(cut(['c1', 'm1'], 4)).toEqual(['c1', 'm1']);
  });
});

describe('searchAdvice', () => {
  it('does not ask for what the caller already did', () => {
    expect(searchAdvice(100, true).limit).not.toMatch(/Raise|`type`/);
    expect(searchAdvice(20, false).limit).toMatch(/Raise `limit`.*`type`/);
  });
});
