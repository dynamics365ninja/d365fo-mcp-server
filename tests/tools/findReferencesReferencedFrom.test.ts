/**
 * find_references — `referencedFrom` keeps the references from X++ code or from
 * declarative metadata only.
 *
 * On a heavily used table most of a where-used reply is declarative metadata
 * (form data sources, relations, EDT and entity mappings), and an agent asking
 * "which code uses this table" had to read past it: about 5 KB a call. The xref
 * database returns and counts code and metadata separately, so either side alone
 * is exact, and the whole of `limit` goes to the side asked for.
 */
import { describe, expect, it, vi } from 'vitest';
import { findReferencesTool } from '../../src/tools/analysis/findReferences';
import type { BridgeClient } from '../../src/bridge/bridgeClient';

const emptyIndex = { getReadDb: () => ({ prepare: () => ({ all: () => [], get: () => undefined }) }) };

const codeRow = (i: number) => ({
  sourcePath: `/Classes/C${i}/Methods/m`,
  sourceModule: 'M',
  line: 1,
  column: 1,
  referenceType: 'field-access',
  callerClass: `C${i}`,
  callerMethod: 'm',
});
const metadataRow = (i: number) => ({
  sourcePath: `Form/F${i}/FormDataSourceRoot/ContosoTable?Table`,
  sourceModule: 'M',
  line: 0,
  column: 0,
  referenceType: 'type-reference',
  callerClass: `F${i}`,
});

/** 785 references to a table, 451 of them metadata; the bridge returned 334 + 166 rows. */
function bridgeWith(code: number, metadata: number, total = code + metadata, metadataTotal = metadata): BridgeClient {
  const references = [
    ...Array.from({ length: code }, (_, i) => codeRow(i)),
    ...Array.from({ length: metadata }, (_, i) => metadataRow(i)),
  ];
  return {
    isReady: true,
    metadataAvailable: true,
    xrefAvailable: true,
    findReferences: vi.fn(async () => ({ count: references.length, total, metadataTotal, references })),
  } as unknown as BridgeClient;
}

const run = async (args: Record<string, unknown>, bridge?: BridgeClient) => {
  const result = (await findReferencesTool(
    { method: 'tools/call', params: { name: 'find_references', arguments: args } } as any,
    { symbolIndex: emptyIndex, ...(bridge ? { bridge } : {}) } as any,
  )) as { isError?: boolean; content: Array<{ text: string }> };
  return { ...result, text: result.content[0].text };
};

const codeLines = (text: string) => text.split('\n').filter(l => /^- \*\*C\d+\.m\*\*.*\[M\]/.test(l)).length;
const metadataLines = (text: string) => text.split('\n').filter(l => /^- \*\*Form F\d+.*\[M\]/.test(l)).length;

describe('find_references — referencedFrom', () => {
  const table = { targetName: 'ContosoTable', targetType: 'table', limit: 20 };

  it('lists code only, with the code total, and gives the whole limit to code', async () => {
    const { text, isError } = await run({ ...table, referencedFrom: 'code' }, bridgeWith(334, 166, 785, 451));
    expect(isError).toBeFalsy();
    expect(codeLines(text)).toBe(20);
    expect(metadataLines(text)).toBe(0);
    expect(text).toContain('**Total:** 334 reference(s) found (showing 20)');
    expect(text).not.toContain('### From declarative metadata');
    expect(text).toContain('### From X++ code (20 of 334)');
  });

  it('says how many references the filter left out', async () => {
    const { text } = await run({ ...table, referencedFrom: 'code' }, bridgeWith(334, 166, 785, 451));
    expect(text).toContain('451 from declarative metadata not listed (referencedFrom: code)');
  });

  it('lists metadata only, with the metadata total', async () => {
    const { text } = await run({ ...table, referencedFrom: 'metadata' }, bridgeWith(334, 166, 785, 451));
    expect(metadataLines(text)).toBe(20);
    expect(codeLines(text)).toBe(0);
    expect(text).toContain('**Total:** 451 reference(s) found (showing 20)');
    expect(text).toContain('334 from X++ code not listed (referencedFrom: metadata)');
  });

  it('leaves the reply as it was without the filter', async () => {
    for (const args of [table, { ...table, referencedFrom: 'all' }]) {
      const { text } = await run(args, bridgeWith(334, 166, 785, 451));
      expect(text).toContain('**Total:** 785 reference(s) found (showing 20)');
      expect(codeLines(text)).toBe(10);
      expect(metadataLines(text)).toBe(10);
      expect(text).not.toContain('not listed (referencedFrom');
    }
  });

  it('reports an exact zero from code when only metadata references exist', async () => {
    const { text, isError } = await run({ ...table, referencedFrom: 'code' }, bridgeWith(0, 3));
    expect(isError).toBeFalsy();
    expect(text).toContain('**Total:** 0 reference(s) found');
    expect(text).toContain('3 from declarative metadata not listed (referencedFrom: code)');
  });

  it('does not give a zero for metadata when the xref database is not available', async () => {
    const { text } = await run({ ...table, referencedFrom: 'metadata' });
    expect(text).toContain('cross-reference database');
    expect(text).toMatch(/not a count of zero/i);
    expect(text).not.toMatch(/Total References Found:\s*0/);
  });

  it('says the xref database was searched when it has no rows for metadata', async () => {
    // 'empty' means the lookup ran: "Nothing was looked up" would be false.
    const { text, isError } = await run({ ...table, referencedFrom: 'metadata' }, bridgeWith(0, 0));
    expect(isError).toBeFalsy();
    expect(text).not.toMatch(/Nothing was looked up/i);
    expect(text).toContain('**Total:** 0 reference(s) found');
    expect(text).toContain('has no references to this target');
  });

  it('filters label references and says how many it left out', async () => {
    const { text } = await run({ targetName: '@SYS1', referencedFrom: 'code', limit: 20 }, bridgeWith(2, 3));
    expect(text).toContain('**Total:** 2 reference(s) found');
    expect(text).toContain('3 from declarative metadata not listed (referencedFrom: code)');
    expect(text).not.toContain('includes both X++ code and declarative metadata');
  });

  it('refuses a value it does not know', async () => {
    const { isError, text } = await run({ ...table, referencedFrom: 'forms' }, bridgeWith(1, 1));
    expect(isError).toBe(true);
    expect(text).toContain('referencedFrom');
  });
});
