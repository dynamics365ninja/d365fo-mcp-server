/**
 * find_references — structuredContent carries everything the text says.
 *
 * Some MCP clients (Claude Code among them) give the model structuredContent INSTEAD of
 * the text when a result has both. With only ok/summary/total and up to 100 rows there,
 * an agent got no "(showing N)", no cut or sample notes and no advice on how to see
 * more; a label lookup, whose rows live only in the text, came back as a
 * count. structuredContent now gives every number and row in a field and the rest of the
 * final answer in `notes`.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { clearAllInFlight, clearDedupCache } from '../../src/utils/callDedup';
import { answerNotes, withNotes, withStructuredContent } from '../../src/utils/structuredOutput';

/** What the mocked find_references returns next. */
const next = vi.hoisted(() => ({ result: undefined as any }));

vi.mock('../../src/tools/analysis/findReferences', async importOriginal => ({
  ...(await importOriginal<typeof import('../../src/tools/analysis/findReferences')>()),
  findReferencesTool: vi.fn(async () => structuredClone(next.result)),
}));

type CallHandler = (request: any, extra: any) => Promise<any>;

async function buildHandler(): Promise<CallHandler> {
  const { registerToolHandler } = await import('../../src/tools/toolHandler');
  let handler: CallHandler | undefined;
  const server: any = {
    setRequestHandler(schema: unknown, h: CallHandler) {
      if (schema === CallToolRequestSchema) handler = h;
    },
    async sendLoggingMessage() {},
  };
  registerToolHandler(server, { symbolIndex: {} } as any);
  if (!handler) throw new Error('CallTool handler was not registered');
  return handler;
}

const call = (handler: CallHandler, targetName = 'CustTable') =>
  handler({ params: { name: 'find_references', arguments: { targetName, targetType: 'table' } } }, {});

const row = (i: number) => `- **ContosoLedgerJournalPostingController${i}.validate**:${100 + i} [ContosoExt] (call)`;

/** An xref-shaped answer: header, notes, summary, rows block, footer. */
function xrefAnswer(rows: number) {
  const text = [
    '# References to `CustTable`',
    '',
    `**Total:** 21679 reference(s) found (showing ${rows})`,
    '_Source: C# bridge (DYNAMICSXREFDB) — X++ code references_',
    '',
    '> ℹ️ The bridge returns up to 500 rows per lookup for code and for metadata: the totals are exact, the rows below are a sample.',
    '',
    '## 📊 Summary by Type',
    '',
    '- **call**: 500 reference(s)',
    '',
    '## 📍 References',
    '',
    `### From X++ code (${rows} of 21679)`,
    '',
    ...Array.from({ length: rows }, (_, i) => row(i)),
    '',
    `> ⚠️ ${rows} of the 500 rows returned fit in this reply. There is no paging.`,
    '',
  ].join('\n');
  return {
    content: [{ type: 'text', text }],
    structuredContent: {
      source: 'xref',
      listed: rows,
      returnedByType: { call: 500 },
      references: Array.from({ length: rows }, (_, i) => ({
        caller: `ContosoLedgerJournalPostingController${i}.validate`,
        path: `/Classes/C${i}`,
        line: 100 + i,
      })),
    },
  };
}

beforeEach(() => {
  clearAllInFlight();
  clearDedupCache();
});

/** Everything the notes say, for "is it in there" checks. */
const said = (sc: any): string => (sc.notes ?? []).join('\n');

describe('answerNotes', () => {
  it('gives a note, a headed section and a paragraph as one entry each', () => {
    const text = '# Title\n\nfirst\nstill first\n\nsecond\n> a note\n> of two lines\n\n## Head\n- a\n\n- b\n---\nafter';
    expect(answerNotes(text)).toEqual([
      'Title',
      'first\nstill first',
      'second',
      'a note\nof two lines',
      'Head\n- a\n- b',
      'after',
    ]);
  });

  it('leaves out what the fields say', () => {
    const { content, structuredContent } = xrefAnswer(3);
    expect(answerNotes(content[0].text, { ...structuredContent, target: 'CustTable', total: 21679 })).toEqual([
      'ℹ️ The bridge returns up to 500 rows per lookup for code and for metadata: the totals are exact, the rows below are a sample.',
      '⚠️ 3 of the 500 rows returned fit in this reply. There is no paging.',
    ]);
  });

  it('keeps what follows the rows after a rule', () => {
    const data = { references: [{}], listed: 1 };
    expect(answerNotes('## 📍 All References\n\n### call in `A.xml`\n\n---\n\nmismatch\n## Next\nkept', data)).toEqual([
      'mismatch',
      'Next\nkept',
    ]);
  });

  it('does not read X++ in a code block as a heading or a note', () => {
    const block = ['```xpp', '## not a heading', '', '> not a note', '---', '```'];
    expect(answerNotes(['## Context', ...block].join('\n'))).toEqual([['Context', ...block].join('\n')]);
  });

  it('still finds the cut notice after a code block the cap cut open', () => {
    const cut = '## 📍 All References\n```xpp\nint i;\n\n> ✂️ Response truncated at 16000 chars (9 omitted).';
    expect(answerNotes(cut)).toContain('✂️ Response truncated at 16000 chars (9 omitted).');
    expect(answerNotes(cut, { references: [{}], listed: 1 })).toEqual([
      expect.stringContaining('`references` holds every row listed'),
    ]);
  });
});

describe('find_references through the dispatcher — structuredContent.notes', () => {
  it('carries the notes and counts, and leaves the rows to `references`', async () => {
    next.result = xrefAnswer(40);
    const result = await call(await buildHandler());
    const sc = result.structuredContent;
    expect(sc.references).toHaveLength(40);
    expect(sc).toMatchObject({ target: 'CustTable', total: 21679, listed: 40 });
    // What the fields say is not said again.
    expect(said(sc)).not.toMatch(/References to|\*\*Total|_Source|showing/);
    expect(said(sc)).toContain('the rows below are a sample');
    expect(said(sc)).toContain('40 of the 500 rows returned fit in this reply');
    expect(said(sc)).not.toContain(row(0));
    // The text a client reads when it does not read structuredContent is untouched.
    expect(result.content[0].text).toContain(row(39));
  });

  it('gives the maximum of a lower bound as a field', async () => {
    next.result = xrefAnswer(3);
    next.result.content[0].text = next.result.content[0].text.replace(
      '21679 reference(s) found (showing 3)',
      'at least 3 reference(s) found (3 in the 500 rows returned, at most 974)',
    );
    const sc = (await call(await buildHandler())).structuredContent;
    expect(sc).toMatchObject({ total: 3, totalIsLowerBound: true, totalAtMost: 974 });
    expect(said(sc)).not.toContain('at most');
  });

  it('keeps a source line that is not the bridge', async () => {
    next.result = xrefAnswer(3);
    next.result.content[0].text = next.result.content[0].text.replace('C# bridge (DYNAMICSXREFDB)', 'xref SQLite file');
    expect(said((await call(await buildHandler())).structuredContent)).toContain('_Source: xref SQLite file');
  });

  it('keeps the rows when `references` holds fewer than the text lists', async () => {
    next.result = xrefAnswer(40);
    next.result.structuredContent.references = next.result.structuredContent.references.slice(0, 10);
    const result = await call(await buildHandler());
    expect(said(result.structuredContent)).toContain(row(39));
  });

  it('keeps the rows when the answer has none as data (the label disk scan)', async () => {
    const text =
      '# References to label `@SYS7149`\n\n**Total:** 223 reference(s) found\n\n## Forms (2)\n- ContosoForm1\n- ContosoForm2\n';
    next.result = { content: [{ type: 'text', text }] };
    const sc = (await call(await buildHandler(), '@SYS7149')).structuredContent;
    expect(sc.total).toBe(223);
    expect(sc.notes).toEqual(['Forms (2)\n- ContosoForm1\n- ContosoForm2']);
  });

  it('gives a real label answer as data, with nothing said twice', async () => {
    const { tryBridgeReferences } = await import('../../src/bridge/bridgeAdapter');
    const references = [
      { sourcePath: '/Classes/ContosoPosting/Methods/run', sourceModule: 'ContosoExt', line: 7, column: 1 },
      { sourcePath: 'Form/ContosoForm/FormDesign/Main/Open?Text', sourceModule: 'ContosoExt', line: 0, column: 0 },
    ];
    const bridge = {
      isReady: true,
      metadataAvailable: true,
      xrefAvailable: true,
      findReferences: async () => ({ count: 2, total: 900, metadataTotal: 0, references }),
    } as any;
    next.result = (
      (await tryBridgeReferences(bridge, '/Labels/@SYS7149', 50, '@SYS7149', 'label', 'code')) as any
    ).result;
    const sc = (await call(await buildHandler(), '@SYS7149')).structuredContent;
    expect(sc).toMatchObject({ target: '@SYS7149', total: 1, totalIsLowerBound: true, listed: 1 });
    expect(sc.references).toHaveLength(1);
    expect(sc).toMatchObject({ totalAtMost: 899, returnedByType: { Class: 1 } });
    expect(sc.notes).toEqual([
      'Between 1 and 899 from declarative metadata not listed (referencedFrom: code).',
      expect.stringContaining("The lookup returned 2 of the label's 900 references"),
    ]);
  });

  it('carries the cut notice when the response cap cuts the text', async () => {
    next.result = { content: [{ type: 'text', text: `# References to \`CustTable\`\n\n${'x'.repeat(30_000)}\n` }] };
    const result = await call(await buildHandler());
    expect(result.content[0].text).toContain('Response truncated');
    expect(result.structuredContent.notes.some((n: string) => n.includes('Response truncated'))).toBe(true);
  });

  it('carries the note the dispatcher appends to a repeated call', async () => {
    next.result = xrefAnswer(5);
    const handler = await buildHandler();
    await call(handler);
    const again = await call(handler);
    expect(again.content[0].text).toContain('Duplicate call');
    expect(again.structuredContent.notes.at(-1)).toContain('Duplicate call');
    expect(said(again.structuredContent)).not.toContain(row(0));
  });
});

/** The index scan: no xref, `n` classes extending ContosoBase. */
async function scanned(n: number, args: Record<string, unknown>) {
  const { findReferencesTool } = await vi.importActual<typeof import('../../src/tools/analysis/findReferences')>(
    '../../src/tools/analysis/findReferences',
  );
  const rows = Array.from({ length: n }, (_, i) => ({
    name: `ContosoPostingController${i}`,
    model: 'ContosoExt',
    extends_class: 'ContosoBase',
    file_path: `ContosoExt/ContosoExt/AxClass/ContosoPostingControllerForTheLongNamedLedgerJournal${i}.xml`,
  }));
  const db = {
    prepare: (sql: string) => ({
      all: (...a: any[]) => (/extends_class IN/.test(sql) ? rows.slice(0, a[a.length - 1]) : []),
      get: () => undefined,
    }),
  };
  next.result = await findReferencesTool(
    {
      method: 'tools/call',
      params: { name: 'find_references', arguments: { targetName: 'ContosoBase', targetType: 'class', ...args } },
    } as any,
    { symbolIndex: { getReadDb: () => db }, bridge: { isReady: true, xrefAvailable: false } } as any,
  );
  return call(await buildHandler(), 'ContosoBase');
}

describe('find_references on the index scan', () => {
  it('lists the same rows in the text and the data, as many as fit', async () => {
    const result = await scanned(150, { limit: 150 });
    const text: string = result.content[0].text;
    const sc = result.structuredContent;
    expect(sc).toMatchObject({ source: 'index-scan', total: 150, limit: 150, limitedBy: 'size' });
    expect(sc.listed).toBeLessThan(150);
    expect(sc.references).toHaveLength(sc.listed);
    expect(text.match(/^### .* in `/gm)).toHaveLength(sc.listed);
    expect(text).toContain(`Listed ${sc.listed} of 150 (limit 150, stopped by reply size).`);
    expect(text).not.toContain('Response truncated');
    expect(JSON.stringify(sc).length).toBeLessThanOrEqual(16_000);
    expect(said(sc)).not.toContain('### ');
  });

  it('names limit as what stopped a short list', async () => {
    const sc = (await scanned(40, { limit: 5 })).structuredContent;
    expect(sc).toMatchObject({ total: 6, totalIsLowerBound: true, listed: 5, limit: 5, limitedBy: 'limit' });
    expect(said(sc)).toContain('Raise `limit`');
  });

  it('does not call a list cut when limit is exactly its length', async () => {
    const sc = (await scanned(5, { limit: 5 })).structuredContent;
    expect(sc).toMatchObject({ total: 5, listed: 5 });
    expect(sc).not.toHaveProperty('limitedBy');
    expect(sc).not.toHaveProperty('totalIsLowerBound');
  });
});

describe('find_references on the xref route — only the rows and what the fields say are left out', () => {
  it('keeps every other line of the text', async () => {
    vi.resetModules();
    const { findReferencesTool } = await vi.importActual<typeof import('../../src/tools/analysis/findReferences')>(
      '../../src/tools/analysis/findReferences',
    );
    const code = Array.from({ length: 500 }, (_, i) => ({
      sourcePath: `/Classes/ContosoLedgerJournalPostingController${i}/Methods/validateAndPostVoucher${i}`,
      sourceModule: 'ApplicationSuite',
      line: 1000 + i,
      column: 9,
      referenceType: 'field-access',
      callerClass: `ContosoLedgerJournalPostingController${i}`,
      callerMethod: `validateAndPostVoucher${i}`,
    }));
    const metadata = Array.from({ length: 500 }, (_, i) => ({
      sourcePath: `Form/ContosoCustomerCollectionsWorkspace${i}/FormDataSourceRoot/CustTable?Table`,
      sourceModule: 'ApplicationSuite',
      line: 0,
      column: 0,
      referenceType: 'type-reference',
      callerClass: `ContosoCustomerCollectionsWorkspace${i}`,
    }));
    const bridge = {
      isReady: true,
      metadataAvailable: true,
      xrefAvailable: true,
      findReferences: vi.fn(async () => ({
        count: 1000,
        total: 56403,
        metadataTotal: 34724,
        references: [...code, ...metadata],
      })),
    };
    const emptyIndex = { getReadDb: () => ({ prepare: () => ({ all: () => [], get: () => undefined }) }) };
    const raw = await findReferencesTool(
      {
        method: 'tools/call',
        params: { name: 'find_references', arguments: { targetName: 'CustTable', targetType: 'table', limit: 1000 } },
      } as any,
      { symbolIndex: emptyIndex, bridge } as any,
    );
    const result = withNotes('find_references', withStructuredContent('find_references', raw));
    const text: string = result.content[0].text;
    const sc = result.structuredContent;
    const isRow = (l: string) => l.startsWith('- **') && /\[ApplicationSuite\]/.test(l);

    expect(sc.references).toHaveLength(text.split('\n').filter(isRow).length);
    // The rows are sized on this form, the larger one: it stays under the reply cap,
    // and one more row or two would not.
    const size = JSON.stringify(sc).length;
    expect(size).toBeLessThanOrEqual(16_000);
    expect(size).toBeGreaterThan(15_000);
    expect(text.length).toBeLessThan(size);
    const kept = said(sc);
    const plain = (l: string) => l.replace(/^(##? |> )/, '');
    const missing = text
      .split('\n')
      .filter(l => l.trim() && !isRow(l) && !l.startsWith('### ') && !kept.includes(plain(l)));
    // Each of these is in a field: target, total and listed, source, returnedByType, bySide,
    // references. Every caller here appears once, so the top callers say nothing.
    expect(missing.filter(l => !l.endsWith('(1 call(s))'))).toEqual([
      '# References to `CustTable`',
      expect.stringMatching(/^\*\*Total:\*\* 56403 reference\(s\) found \(showing \d+\)$/),
      '_Source: C# bridge (DYNAMICSXREFDB) — X++ code and declarative metadata references_',
      '## 📊 Summary by Type (in the rows returned)',
      '- **field-access**: 500 reference(s)',
      '- **type-reference**: 500 reference(s)',
      '- From X++ code: 21679 · from declarative metadata: 34724',
      '## 🔝 Top Callers (in the rows returned)',
      '## 📍 References',
    ]);
    expect(kept).toContain('fit in this reply');
    expect(sc.returnedByType).toEqual({ 'field-access': 500, 'type-reference': 500 });
    expect(sc.topCallers).toBeUndefined();

    // The counts of the `### ` headings, and the side of each row, as data.
    const side = (from: string) => sc.references.filter((r: any) => r.from === from).length;
    expect(sc.listed).toBe(sc.references.length);
    expect(sc.bySide).toEqual([
      { from: 'metadata', total: 34724, listed: side('metadata') },
      { from: 'code', total: 21679, listed: side('code') },
    ]);
  });
});
