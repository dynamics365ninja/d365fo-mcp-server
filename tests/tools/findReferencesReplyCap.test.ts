/**
 * find_references — the reply fits its cap, and counts only the rows it sends.
 *
 * find_references had no entry in the per-tool caps, so the 5,000-character
 * default cut it. Live on CustTable, the default limit 50 rendered ~7,900
 * characters: the reply stopped after ~34 rows while the Total line said
 * "(showing 50)" and a heading promised "25 of …" X++ rows that never came. The
 * notice after the cut advised methodOffset / fieldsOffset / compact / objects[],
 * none of which find_references takes.
 */
import { describe, expect, it, vi } from 'vitest';
const caps = vi.hoisted(() => ({ findReferences: 0 }));
vi.mock('../../src/tools/responseCaps.js', async importOriginal => {
  const real = await importOriginal<typeof import('../../src/tools/responseCaps.js')>();
  return {
    ...real,
    // 0 = the real cap; a test sets another to see the reply follow it.
    getCapForTool: (tool: string) =>
      tool === 'find_references' && caps.findReferences ? caps.findReferences : real.getCapForTool(tool),
  };
});

/** A menu item held by many menus, and a long list of menu extensions not read. */
const menus = vi.hoisted(() => ({ placements: 0, notRead: 0 }));
vi.mock('../../src/tools/readers/menuPlacement.js', async importOriginal => ({
  ...(await importOriginal<typeof import('../../src/tools/readers/menuPlacement.js')>()),
  findMenuItemPlacements: async () => ({
    filesRead: 400,
    placements: Array.from({ length: menus.placements }, (_, i) => ({
      container: 'menu-extension' as const,
      name: `ContosoAccountsReceivableWorkspaceMenu${i}.ContosoExt`,
      baseMenu: `ContosoAccountsReceivableWorkspaceMenu${i}`,
      model: 'ContosoExt',
      elementName: 'CustTable',
      menuItemType: 'Display',
      via: 'item' as const,
      parentPath: ['ContosoCustomersSetupSubmenu', 'ContosoCustomerMastersSubmenu'],
      parentResolved: true,
    })),
    notRead: Array.from({ length: menus.notRead }, (_, i) => ({
      name: `ContosoProcurementAndSourcingMenu${i}.ContosoCore`,
      model: 'ContosoCore',
    })),
  }),
}));

import { findReferencesTool } from '../../src/tools/analysis/findReferences';
import { capToolResponse } from '../../src/tools/responseCaps';
import { tryBridgeReferences } from '../../src/bridge/bridgeAdapter';
import { structuredSize, withStructuredContent } from '../../src/utils/structuredOutput';
import type { BridgeClient } from '../../src/bridge/bridgeClient';

const emptyIndex = { getReadDb: () => ({ prepare: () => ({ all: () => [], get: () => undefined }) }) };

/** Rows as long as live ones: a long class and method name, a module, a line. */
function busyTableBridge(): BridgeClient {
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
  return {
    isReady: true,
    metadataAvailable: true,
    xrefAvailable: true,
    findReferences: vi.fn(async () => ({
      count: 1000,
      total: 56403,
      metadataTotal: 34724,
      references: [...code, ...metadata],
    })),
  } as unknown as BridgeClient;
}

const lookupRaw = (args: Record<string, unknown>) =>
  findReferencesTool(
    { method: 'tools/call', params: { name: 'find_references', arguments: args } } as any,
    { symbolIndex: emptyIndex, bridge: busyTableBridge() } as any,
  );
/** The reply as the agent receives it: through the dispatcher's cap. */
const run = async (args: Record<string, unknown>) => {
  const raw = await lookupRaw(args);
  return (capToolResponse('find_references', raw) as { content: Array<{ text: string }> }).content[0].text;
};

const codeRows = (t: string) => t.split('\n').filter(l => /^- \*\*ContosoLedger.*\[ApplicationSuite\]/.test(l)).length;
const metadataRows = (t: string) =>
  t.split('\n').filter(l => /^- \*\*Form ContosoCustomer.*\[ApplicationSuite\]/.test(l)).length;
const headingCount = (t: string, heading: string) => {
  const m = t.match(new RegExp(`### ${heading} \\((\\d+)`));
  return m ? Number(m[1]) : 0;
};

describe('find_references — reply cap', () => {
  // The complete answer has no footer and may leave out Top Callers, so it can be shorter
  // than the answer with one row fewer.
  it.each([50, 58, 60, 62])('lists all of %i rows when exactly that answer fits', async n => {
    const references = Array.from({ length: n }, (_, i) => ({
      sourcePath: `/Classes/ContosoLedgerJournalPostingController${i % 7}/Methods/validateAndPostVoucherLines`,
      sourceModule: 'ApplicationSuite', line: 1000 + i, column: 9, referenceType: 'field-access',
      callerClass: `ContosoLedgerJournalPostingController${i % 7}`, callerMethod: 'validateAndPostVoucherLines',
    }));
    const bridge = {
      isReady: true, metadataAvailable: true, xrefAvailable: true,
      findReferences: async () => ({ count: n, total: n, metadataTotal: 0, references }),
    } as unknown as BridgeClient;
    const lookup = async (limit: number, budget: number) =>
      ((await tryBridgeReferences(bridge, '/Tables/ContosoTable', limit, 'ContosoTable', 'default', 'all', budget)) as any).result;
    const whole = await lookup(100, 1_000_000);
    // The larger form counts: with few callers the data is shorter than the text.
    const size = Math.max(whole.content[0].text.length, structuredSize('find_references', whole));
    expect((await lookup(100, size)).structuredContent.listed).toBe(n);
    // A lower limit then says how many rows there are, not how many the search found to fit.
    expect((await lookup(20, size)).content[0].text).toContain(`Raise \`limit\` (up to ${n} here)`);
  });

  it('lists the default 50 rows of a busy table in full', async () => {
    const text = await run({ targetName: 'CustTable', targetType: 'table' });
    expect(text).not.toContain('Response truncated');
    expect(codeRows(text) + metadataRows(text)).toBe(50);
    expect(text).toContain('(showing 50)');
    // `limit` can add only a few rows: the advice names that number, not all the rows returned.
    const most = Number(/`limit` can list up to (\d+), no more fit in a reply/.exec(text)?.[1]);
    const large = await run({ targetName: 'CustTable', targetType: 'table', limit: 1000 });
    expect(Math.abs(codeRows(large) + metadataRows(large) - most)).toBeLessThanOrEqual(1);
  });

  it('is never cut by the cap, however large the limit', async () => {
    const text = await run({ targetName: 'CustTable', targetType: 'table', limit: 1000 });
    expect(text).not.toContain('Response truncated');
    expect(text.length).toBeLessThanOrEqual(16_000);
  });

  it('counts only the rows it sends: Total line, headings and rows agree', async () => {
    const text = await run({ targetName: 'CustTable', targetType: 'table', limit: 1000 });
    const code = codeRows(text);
    const metadata = metadataRows(text);
    expect(code + metadata).toBeLessThan(1000);
    expect(text).toContain(`(showing ${code + metadata})`);
    expect(headingCount(text, 'From X\\+\\+ code')).toBe(code);
    expect(headingCount(text, 'From declarative metadata')).toBe(metadata);
  });

  it('keeps both sides when it has to send fewer rows', async () => {
    const text = await run({ targetName: 'CustTable', targetType: 'table', limit: 1000 });
    expect(codeRows(text)).toBeGreaterThan(0);
    expect(metadataRows(text)).toBeGreaterThan(0);
    expect(Math.abs(codeRows(text) - metadataRows(text))).toBeLessThanOrEqual(1);
  });

  it('names the limit and what stopped the list as data', async () => {
    const facts = async (limit: number) => {
      const r = withStructuredContent('find_references', await lookupRaw({ targetName: 'CustTable', targetType: 'table', limit }));
      expect(structuredSize('find_references', r)).toBeLessThanOrEqual(16_000);
      return r.structuredContent;
    };
    const large = await facts(1000);
    expect(large).toMatchObject({ limit: 1000, limitedBy: 'size' });
    expect(large.listed).toBeLessThan(large.total);
    expect(await facts(5)).toMatchObject({ limit: 5, listed: 5, limitedBy: 'limit' });
  });

  it('says that the reply size, not limit, stopped the list, and what to do', async () => {
    const text = await run({ targetName: 'CustTable', targetType: 'table', limit: 1000 });
    expect(text).toMatch(/fit in this reply/);
    expect(text).toContain('referencedFrom');
    expect(text).not.toMatch(/Raise `limit`/);
    // A lower limit lists fewer of the same rows: it never reaches the ones left out.
    expect(text).not.toMatch(/For the rest, lower `limit`/);
    expect(text).toContain('no paging');
  });
});

describe('find_references — the reply budget comes from the cap', () => {
  it('leaves room for the menu placements, so the cap cuts neither them nor the rows', async () => {
    menus.placements = 25;
    menus.notRead = 30;
    try {
      const text = await run({ targetName: 'CustTable', targetType: 'menu-item', limit: 1000 });
      expect(text).not.toContain('Response truncated');
      expect(text).toContain('## Placed in menus (25)');
      expect(text).toContain('ContosoAccountsReceivableWorkspaceMenu24.ContosoExt');
      expect(text).toContain('**Not read (30):**');
      expect(text).toContain('fit in this reply');
      const rows = codeRows(text) + metadataRows(text);
      expect(text).toContain(`(showing ${rows})`);
    } finally {
      menus.placements = 0;
      menus.notRead = 0;
    }
  });

  it('follows a lower cap', async () => {
    caps.findReferences = 6000;
    try {
      const text = await run({ targetName: 'CustTable', targetType: 'table' });
      expect(text).not.toContain('Response truncated');
      expect(text.length).toBeLessThanOrEqual(6000);
      expect(codeRows(text) + metadataRows(text)).toBeLessThan(50);
      expect(text).toContain('fit in this reply');
    } finally {
      caps.findReferences = 0;
    }
  });
});

describe('find_references — advice after a cut', () => {
  it('names parameters find_references has, not those of other tools', () => {
    const cut = capToolResponse('find_references', { content: [{ type: 'text', text: 'x\n'.repeat(10_000) }] })
      .content[0].text as string;
    expect(cut).toContain('Response truncated');
    expect(cut).toContain('limit');
    expect(cut).toContain('referencedFrom');
    expect(cut).not.toMatch(/methodOffset|fieldsOffset|compact|objects\[\]/);
  });
});
