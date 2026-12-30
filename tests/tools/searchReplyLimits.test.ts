/** search follows the one rule for reply limits (#1569), on every route. */
import { describe, expect, it, vi } from 'vitest';
import { tryBridgeSearch } from '../../src/bridge/bridgeAdapter';
import { searchUnifiedTool } from '../../src/tools/analysis/searchUnified';
import { REPLY_BUDGET } from '../../src/utils/replyList';

const row = (i: number, extra = {}) => ({ name: `ContosoRent${i}`, type: 'class', model: 'ContosoExt', ...extra });

function context(rowsFor: (query: string) => any[]) {
  const searchSymbols = vi.fn((q: string, limit: number) => rowsFor(q).slice(0, limit));
  return {
    symbolIndex: {
      searchSymbols, searchCustomModelSymbols: () => [], getCustomModels: () => ['ContosoExt'],
      searchCustomExtensions: (q: string, _p: unknown, limit: number) => rowsFor(q).slice(0, limit),
      getAllSymbolNames: () => [], getSymbolsByTerm: () => new Map(),
      getReadDb: () => ({ prepare: () => ({ all: () => [], get: () => undefined }) }),
    },
  } as any;
}
const search = async (args: object, ctx: any): Promise<string> =>
  ((await searchUnifiedTool({ method: 'tools/call', params: { name: 'search', arguments: args } } as any, ctx)) as any).content[0].text;
const listed = (text: string) => text.match(/📦 \*\*/gu)?.length ?? 0;

const many = Array.from({ length: 300 }, (_, i) => row(i));
const long = many.map(r => ({ ...r, description: 'd'.repeat(600) }));

describe('search reply limits', () => {
  it('lists as many rows as limit asks for, not ten per type', async () => {
    const text = await search({ query: 'ContosoRent', limit: 50 }, context(() => many));
    expect(listed(text)).toBe(50);
    expect(text).toContain('Listed 50 of at least 50 matches (limit 50, stopped by limit).');
    expect(text).toContain('Raise `limit` (max 100)');
  });

  it('stops at the reply size, and does not advise a higher limit then', async () => {
    const text = await search({ query: 'ContosoRent', limit: 50 }, context(() => long));
    expect(text.length).toBeLessThanOrEqual(REPLY_BUDGET.text);
    expect(text).toContain(`Listed ${listed(text)} of at least 50 matches (limit 50, stopped by reply size).`);
    expect(text).toContain('A higher `limit` lists no more rows');
  });

  it('a complete list has no cut note', async () => {
    const text = await search({ query: 'ContosoRent' }, context(() => many.slice(0, 3)));
    expect(text).toContain('Found 3 matches:');
    expect(text).not.toContain('Listed');
  });

  it('answers every query of a batch, the long ones shortened to the ceiling', async () => {
    const queries = Array.from({ length: 10 }, (_, i) => ({ query: `q${i}`, limit: 50 }));
    const text = await search({ queries }, context(q => (q === 'q3' ? many.slice(0, 2) : long)));
    expect(text.length).toBeLessThanOrEqual(REPLY_BUDGET.batch);
    const sections = text.split(/^## Query /m).slice(1);
    expect(sections).toHaveLength(10);
    expect(sections[3]).toContain('Found 2 matches:');
    for (const [i, s] of sections.entries()) {
      if (i !== 3) expect(s).toContain(`Listed ${listed(s)} of at least 50 matches`);
    }
  });

  it('scope="extensions" states the same facts', async () => {
    const text = await search({ query: 'ContosoRent', scope: 'extensions', limit: 5 }, context(() => many));
    expect(text).toContain('Listed 5 of at least 5 matches in custom models (limit 5, stopped by limit).');
  });

  it('the bridge answer keeps to limit and budget, and says that its window was full', async () => {
    const bridge = {
      isReady: true, metadataAvailable: true,
      searchObjects: async (_q: string, _t: string, n: number) => ({ results: many.slice(0, n) }),
    } as any;
    const text = async (budget?: number) =>
      (await tryBridgeSearch(bridge, 'ContosoRent', 'class', 100, { budget }))!.content[0].text;
    expect(await text()).toContain('**Results:** Listed 100 of at least 100 (limit 100, stopped by limit).');
    const cut = await text(1_500);
    expect(cut.length).toBeLessThanOrEqual(1_500);
    expect(cut).toContain(`Listed ${cut.match(/^- \*\*/gm)!.length} of at least 100 (limit 100, stopped by reply size).`);
  });
});
