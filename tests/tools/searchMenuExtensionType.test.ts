/**
 * search with a menu-extension type filter and the `types` array.
 *
 * type="menu-extension" is answered from the index only (the bridge's search has no such
 * type), and must never fall to the untyped bridge confirmation when the index has no
 * match: that returned classes and tables and dropped the filter. `types` used to be
 * stripped without a word, and in batch and scope="extensions" modes it still was.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockTryBridgeSearch = vi.fn(async () => null as any);
vi.mock('../../src/bridge/bridgeAdapter', () => ({
  tryBridgeSearch: (...args: any[]) => mockTryBridgeSearch.apply(null, args as any),
}));

import { searchUnifiedTool } from '../../src/tools/analysis/searchUnified';
import { batchSearchTool } from '../../src/tools/analysis/batchSearch';

const db = { prepare: vi.fn(() => ({ all: vi.fn(() => []), get: vi.fn(() => undefined) })) };
const searchSymbols = vi.fn((_q: string, _l: number, types?: string[]) =>
  types?.includes('menu-extension')
    ? [{ id: 1, name: 'ContosoMain.ContosoExt', type: 'menu-extension', model: 'ContosoExt', filePath: undefined }]
    : []);
const context = {
  bridge: { isReady: true, metadataAvailable: true },
  symbolIndex: {
    searchSymbols,
    searchCustomModelSymbols: vi.fn(() => []),
    getAllSymbolNames: vi.fn(() => []),
    getSymbolsByTerm: vi.fn(() => new Map()),
    getReadDb: vi.fn(() => db),
  },
} as any;

const req = (args: Record<string, unknown>) =>
  ({ method: 'tools/call', params: { name: 'search', arguments: args } }) as any;
const text = async (args: Record<string, unknown>) => ((await searchUnifiedTool(req(args), context)) as any).content[0].text as string;

beforeEach(() => {
  mockTryBridgeSearch.mockReset();
  mockTryBridgeSearch.mockResolvedValue({ content: [{ type: 'text', text: '- **SomeClass** (class)' }] });
  searchSymbols.mockClear();
});

describe('search type="menu-extension"', () => {
  it('is answered from the index and never asks the bridge', async () => {
    const out = await text({ query: 'ContosoExt', type: 'menu-extension' });
    expect(out).toContain('ContosoMain.ContosoExt');
    expect(mockTryBridgeSearch).not.toHaveBeenCalled();
  });

  it('does not fall to an unfiltered bridge search when the index has no match', async () => {
    const out = await text({ query: 'NoSuchThing', type: 'menu-extension' });
    expect(mockTryBridgeSearch).not.toHaveBeenCalled();
    expect(out).not.toContain('SomeClass');
  });
});

describe('search types[]', () => {
  it('one entry filters like type', async () => {
    const out = await text({ query: 'ContosoExt', types: ['menu-extension'] });
    expect(out).toContain('ContosoMain.ContosoExt');
  });

  it('several entries run one search per type, listed per type', async () => {
    const out = await text({ query: 'ContosoExt', types: ['menu-extension', 'class'] });
    expect(out).toContain('## type: menu-extension');
    expect(out).toContain('## type: class');
  });

  it('adds an explicit type to types instead of overriding it', async () => {
    const out = await text({ query: 'ContosoExt', type: 'class', types: ['menu-extension'] });
    expect(out).toContain('## type: class');
    expect(out).toContain('## type: menu-extension');
  });

  it('is refused (not dropped) for scope="extensions" with several types', async () => {
    const res: any = await searchUnifiedTool(req({ query: 'X', scope: 'extensions', types: ['class', 'table'] }), context);
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain('scope="extensions" takes one type');
  });

  it('refuses an unknown type in every mode instead of dropping the filter', async () => {
    for (const args of [
      { query: 'X', types: ['menuitem'] },
      { queries: [{ query: 'X' }], types: ['class', 'menuitem'] },
      { query: 'X', scope: 'extensions', types: ['menuitem'] },
    ]) {
      const res: any = await searchUnifiedTool(req(args), context);
      expect(res.isError).toBe(true);
      expect(res.content[0].text).toContain('unknown type(s) in `types`: menuitem');
    }
    expect(searchSymbols).not.toHaveBeenCalled();
  });

  it('is rejected, not stripped, when it is not a list of strings', async () => {
    const res: any = await searchUnifiedTool(req({ query: 'X', types: [1, 2] }), context);
    expect(res.isError).toBe(true);
  });
});

describe('batch search', () => {
  it('accepts menu-extension as a per-query type', async () => {
    const res: any = await batchSearchTool(
      { method: 'tools/call', params: { name: 'batch_search', arguments: { queries: [{ query: 'ContosoExt', type: 'menu-extension' }] } } } as any,
      context,
    );
    expect(res.isError).not.toBe(true);
    expect(res.content[0].text).toContain('ContosoMain.ContosoExt');
  });
});
