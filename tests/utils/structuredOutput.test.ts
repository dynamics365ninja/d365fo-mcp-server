/**
 * structuredContent and outputSchema for build_d365fo_project, run_bp_check and
 * find_references (src/tools/structuredOutput.ts).
 */
import { describe, it, expect, vi } from 'vitest';
import { OUTPUT_SCHEMAS, referencesHeaderFacts, withStructuredContent } from '../../src/utils/structuredOutput.js';
import { createXppMcpServer } from '../../src/server/mcpServer';

const text = (t: string, isError?: boolean) => ({ content: [{ type: 'text', text: t }], ...(isError ? { isError } : {}) });

describe('withStructuredContent', () => {
  it('adds ok and summary to every result of a tool with an output schema', () => {
    const r = withStructuredContent('build_d365fo_project', text('⏳ Build running (xppc)\n\nModel: ContosoExt'));
    expect(r.structuredContent).toEqual({ ok: true, summary: '⏳ Build running (xppc)' });
  });

  it('keeps what the tool set, and says ok=false on an error', () => {
    const r = withStructuredContent('run_bp_check', {
      ...text('❌ BP Check did NOT run', true),
      structuredContent: { model: 'ContosoExt', checked: 0 },
    });
    expect(r.structuredContent).toMatchObject({ ok: false, summary: '❌ BP Check did NOT run', model: 'ContosoExt', checked: 0 });
    expect(r.isError).toBe(true);
  });

  it('leaves other tools alone', () => {
    const r = withStructuredContent('search', text('x'));
    expect(r.structuredContent).toBeUndefined();
  });
});

describe('find_references header facts', () => {
  it('reads a count from the index scan and the xref answers', () => {
    expect(referencesHeaderFacts('# References to `ContosoRentTable`\n\n**Total References Found:** 7\n'))
      .toEqual({ target: 'ContosoRentTable', total: 7, searched: true });
    expect(referencesHeaderFacts('# References to `ContosoRentTable.post`\n\n**Total:** 500+ reference(s) found\n'))
      .toEqual({ target: 'ContosoRentTable.post', total: 500, totalIsLowerBound: true, searched: true });
  });

  it('says searched=false where the answer is not a count of zero', () => {
    const facts = referencesHeaderFacts('# References to `ContosoRentEdt`\n\n**Target Type:** edt\n' +
      '**Result:** inconclusive — this is NOT a count of zero\n');
    expect(facts.searched).toBe(false);
    expect(facts.total).toBeUndefined();
  });

  it('is applied to find_references results', () => {
    const r = withStructuredContent('find_references', {
      ...text('# References to label `@ContosoExt:Rent`\n\n**Total References Found:** 0\n'),
      structuredContent: { source: 'xref', references: [] },
    });
    expect(r.structuredContent).toMatchObject({ ok: true, target: '@ContosoExt:Rent', total: 0, searched: true, source: 'xref' });
  });
});

describe('published output schemas', () => {
  it('lists an object outputSchema on exactly the three tools', async () => {
    vi.stubEnv('MCP_SERVER_MODE', 'full');
    const server: any = createXppMcpServer({ symbolIndex: {}, parser: {} } as any);
    const res = await server._requestHandlers.get('tools/list')({ method: 'tools/list' }, {});
    const withSchema = res.tools.filter((t: any) => t.outputSchema).map((t: any) => t.name).sort();
    expect(withSchema).toEqual(Object.keys(OUTPUT_SCHEMAS).filter(n => res.tools.some((t: any) => t.name === n)).sort());
    for (const t of res.tools.filter((x: any) => x.outputSchema)) expect(t.outputSchema.type).toBe('object');
  });
});
