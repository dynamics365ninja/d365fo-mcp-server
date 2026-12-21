/**
 * find_references — `limit` is a whole number, 1 or more, and the reply
 * counts the rows it lists.
 *
 * `limit` was any number. A negative one removed the cap: on the xref path the
 * code and metadata shares went negative and `rows.slice(0, -5)` listed 495 +
 * 495 rows for `limit: -10`, and SQLite reads `LIMIT -1` as "no limit". A
 * fractional one made SQLite fail with "datatype mismatch", which the FTS
 * fallback swallowed as "no references".
 *
 * The Total line said "(showing 500)" — the rows the bridge returned — above a
 * list of 20, so one reply carried three different row counts.
 */
import { describe, expect, it, vi } from 'vitest';
import { findReferencesTool } from '../../src/tools/analysis/findReferences';
import type { BridgeClient } from '../../src/bridge/bridgeClient';

const emptyIndex = { getReadDb: () => ({ prepare: () => ({ all: () => [], get: () => undefined }) }) };

/** 785 references to a table, 451 of them metadata; the bridge returned 334 + 166 rows. */
function sampledBridge(): BridgeClient {
  const code = Array.from({ length: 334 }, (_, i) => ({
    sourcePath: `/Classes/C${i}/Methods/m`,
    sourceModule: 'M',
    line: 1,
    column: 1,
    referenceType: 'field-access',
    callerClass: `C${i}`,
    callerMethod: 'm',
  }));
  const metadata = Array.from({ length: 166 }, (_, i) => ({
    sourcePath: `Form/F${i}/FormDataSourceRoot/ContosoTable?Table`,
    sourceModule: 'M',
    line: 0,
    column: 0,
    referenceType: 'type-reference',
    callerClass: `F${i}`,
  }));
  return {
    isReady: true,
    metadataAvailable: true,
    xrefAvailable: true,
    findReferences: vi.fn(async () => ({
      count: 500,
      total: 785,
      metadataTotal: 451,
      references: [...code, ...metadata],
    })),
  } as unknown as BridgeClient;
}

const run = async (args: Record<string, unknown>, bridge = sampledBridge()) => {
  const result = (await findReferencesTool(
    { method: 'tools/call', params: { name: 'find_references', arguments: args } } as any,
    { symbolIndex: emptyIndex, bridge } as any,
  )) as { isError?: boolean; content: Array<{ text: string }> };
  return { ...result, text: result.content[0].text, bridge };
};

const rowLines = (text: string) => text.split('\n').filter(l => l.startsWith('- **') && /\[M\]/.test(l)).length;

describe('find_references — limit is validated', () => {
  for (const limit of [-10, -1, 0, 2.5]) {
    it(`refuses limit ${limit} before any lookup`, async () => {
      const { isError, text, bridge } = await run({ targetName: 'ContosoTable', targetType: 'table', limit });
      expect(isError).toBe(true);
      expect(text).toContain('`limit`');
      expect(text).toContain('a whole number, 1 or more');
      expect(text).not.toContain('"code"'); // not a raw zod issue dump
      expect(bridge.findReferences).not.toHaveBeenCalled();
    });
  }

  it('takes 1 and has no maximum, as before', async () => {
    for (const limit of [1, 1000, 5000]) {
      const { isError } = await run({ targetName: 'ContosoTable', targetType: 'table', limit });
      expect(isError).toBeFalsy();
    }
  });

  it('lists the returned rows that fit in the reply when limit is larger', async () => {
    // All 500 rows would pass find_references' reply cap; the reply lists what
    // fits and says so rather than asking for a larger limit.
    const { text } = await run({ targetName: 'ContosoTable', targetType: 'table', limit: 5000 });
    expect(rowLines(text)).toBeGreaterThan(50);
    expect(text).toContain(`(showing ${rowLines(text)})`);
    expect(text).toContain(`${rowLines(text)} of the 500 rows returned fit in this reply`);
    expect(text).not.toContain('Raise `limit`');
  });
});

describe('find_references — the reply counts the rows it lists', () => {
  it('says "showing" with the number of rows listed, not the rows the bridge returned', async () => {
    const { text } = await run({ targetName: 'ContosoTable', targetType: 'table', limit: 20 });
    expect(rowLines(text)).toBe(20);
    expect(text).toContain('**Total:** 785 reference(s) found (showing 20)');
    expect(text).not.toContain('(showing 500)');
  });

  it('names the rows returned and the rows listed apart in the footer', async () => {
    const { text } = await run({ targetName: 'ContosoTable', targetType: 'table', limit: 20 });
    expect(text).toContain('20 of the 500 rows returned are listed');
    expect(text).toContain('Raise `limit` (up to 500 here)');
    expect(text).not.toMatch(/Showing 20 of the 500/);
  });

  it('leaves "showing" out when every reference is listed', async () => {
    const bridge = {
      isReady: true,
      metadataAvailable: true,
      xrefAvailable: true,
      findReferences: vi.fn(async () => ({
        count: 2,
        total: 2,
        metadataTotal: 0,
        references: [
          {
            sourcePath: '/Classes/A/Methods/m',
            sourceModule: 'M',
            line: 1,
            column: 1,
            referenceType: 'call',
            callerClass: 'A',
          },
          {
            sourcePath: '/Classes/B/Methods/m',
            sourceModule: 'M',
            line: 2,
            column: 1,
            referenceType: 'call',
            callerClass: 'B',
          },
        ],
      })),
    } as unknown as BridgeClient;
    const { text } = await run({ targetName: 'ContosoTable', targetType: 'table' }, bridge);
    expect(text).toContain('**Total:** 2 reference(s) found\n');
    expect(text).not.toContain('rows returned are listed');
  });
});
