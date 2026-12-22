/**
 * find_references — an argument it does not take is refused, not dropped.
 *
 * The arguments schema is a plain z.object(), which strips unknown keys, so
 * `offset: 50` (the tool has no paging) returned the first page again with no
 * sign that the argument had been ignored, and an agent paged through the same
 * rows. A misspelt `limt` was dropped the same way.
 */
import { describe, expect, it } from 'vitest';
import { findReferencesTool } from '../../src/tools/analysis/findReferences';
import { findReferencesTool as findReferencesToolSchema } from '../../src/server/toolSchemas/findReferences';

/** A read DB for the name-based fallback: no code rows, CustTable is a table. */
const db = {
  prepare: (sql: string) => ({
    get: () => undefined,
    all: (arg: string) =>
      sql.includes('SELECT DISTINCT type, model') && arg === 'CustTable' ? [{ type: 'table', model: 'M' }] : [],
  }),
};

const run = async (args: Record<string, unknown>) =>
  (await findReferencesTool(
    { method: 'tools/call', params: { name: 'find_references', arguments: args } } as any,
    { symbolIndex: { getReadDb: () => db, db } } as any,
  )) as { isError?: boolean; content: Array<{ text: string }> };

describe('find_references — unknown arguments', () => {
  it('refuses offset without looking anything up', async () => {
    const result = await run({ targetName: 'CustTable', targetType: 'table', limit: 5, offset: 5 });
    expect(result.isError).toBe(true);
    const text = result.content[0].text;
    expect(text).toContain('`offset`');
    expect(text).not.toContain('References');
  });

  it('refuses a misspelt argument and lists the published parameters', async () => {
    const result = await run({ targetName: 'CustTable', targetType: 'table', limt: 5 });
    expect(result.isError).toBe(true);
    const text = result.content[0].text;
    expect(text).toContain('`limt`');
    const published = Object.keys(findReferencesToolSchema.inputSchema.properties);
    expect(text).toContain(`Its parameters: ${published.join(', ')}.`);
  });

  it('names every unknown argument at once', async () => {
    const text = (await run({ targetName: 'CustTable', offset: 5, page: 2 })).content[0].text;
    expect(text).toContain('`offset`');
    expect(text).toContain('`page`');
  });

  it('refuses before the menu-item placement scan adds to the reply', async () => {
    const result = await run({ targetName: 'CustTable', targetType: 'menu-item', offset: 5 });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).not.toMatch(/placement/i);
  });

  it('still takes every argument it knows, including the undocumented ones', async () => {
    const result = await run({
      name: 'CustTable',
      targetType: 'table',
      ownerName: undefined,
      scope: 'all',
      limit: 5,
      includeContext: false,
    });
    expect(result.content[0].text).not.toMatch(/not a parameter|unknown argument/i);
  });
});
