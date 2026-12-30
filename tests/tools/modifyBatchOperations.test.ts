/**
 * Phase 1.1 — several modify operations in ONE tool call.
 *
 * The audit's largest round-trip finding: a table change is never one
 * operation. "add three fields" was 3 calls, each add-field response then told
 * the agent to make a field-group call (in as many words), and an index or
 * relation added more — 8 to 14 round trips for one ordinary task, every one of
 * them re-billing the whole cached context.
 *
 * Each entry goes through the ORDINARY single-op path, so the guards
 * (containment, backups, prefixing, .rnrproj registration, direct-XML
 * fallbacks) all still run. These tests pin the batch semantics: order,
 * stop-at-first-failure, shared-vs-entry key precedence, and that the failure
 * report says what was and was not applied.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';

const { mockModify } = vi.hoisted(() => ({ mockModify: vi.fn() }));

vi.mock('../../src/tools/write/modifyD365File', () => ({
  modifyD365FileTool: mockModify,
}));
vi.mock('../../src/tools/write/createD365File', () => ({ handleCreateD365File: vi.fn() }));
vi.mock('../../src/tools/xml/generateD365Xml', () => ({ handleGenerateD365Xml: vi.fn() }));
// add-data-source on a form extension reads the base form first (formDataSourceQueryGate.ts).
// Without this it looks for the form in every package folder of the machine running the test.
vi.mock('../../src/utils/baseObjectXml', async (orig) => ({
  ...(await orig<typeof import('../../src/utils/baseObjectXml')>()),
  findBaseFormXml: vi.fn(async (name: string) => `<AxForm><Name>${name}</Name></AxForm>`),
}));

import { d365foFileTool } from '../../src/tools/d365foFile';
import { getConfigManager } from '../../src/utils/configManager';

const ctx = {} as any;
const ok = (text: string) => ({ content: [{ type: 'text', text }] });
const fail = (text: string) => ({ content: [{ type: 'text', text }], isError: true });

const call = (args: Record<string, unknown>): CallToolRequest => ({
  method: 'tools/call',
  params: { name: 'd365fo_file', arguments: { action: 'modify', ...args } },
});

/** The arguments each forwarded single-op call actually received. */
const forwarded = () => mockModify.mock.calls.map(c => (c[0] as CallToolRequest).params.arguments as any);

const text = (r: any) => r.content[0].text as string;

describe('d365fo_file(action="modify") with operations[]', () => {
  beforeEach(() => {
    mockModify.mockReset();
    mockModify.mockImplementation(async () => ok('applied'));
    // A batch that wrote a file looks up the project, by default in the machine's own folders.
    vi.spyOn(getConfigManager(), 'getProjectPath').mockResolvedValue(null);
  });

  it('runs every operation in one call, in order', async () => {
    const result = await d365foFileTool(call({
      objectType: 'table',
      objectName: 'ContosoXyzTable',
      operations: [
        { operation: 'add-field', fieldName: 'AccountNum' },
        { operation: 'add-field', fieldName: 'Amount' },
        { operation: 'add-field-to-field-group', fieldName: 'AccountNum', fieldGroupName: 'AutoReport' },
      ],
    }), ctx);

    expect(mockModify).toHaveBeenCalledTimes(3);
    expect(forwarded().map(a => a.operation)).toEqual(['add-field', 'add-field', 'add-field-to-field-group']);
    expect(result.isError).toBeFalsy();
    expect(text(result)).toContain('3/3 operation(s) applied');
  });

  it('carries shared keys into every entry, and lets an entry override them', async () => {
    await d365foFileTool(call({
      objectType: 'table',
      objectName: 'ContosoXyzTable',
      modelName: 'ContosoExt',
      operations: [
        { operation: 'add-field', fieldName: 'A' },
        { operation: 'add-field', fieldName: 'B', objectName: 'ContosoOtherTable' },
      ],
    }), ctx);

    const [first, second] = forwarded();
    expect(first).toMatchObject({ objectType: 'table', objectName: 'ContosoXyzTable', modelName: 'ContosoExt', fieldName: 'A' });
    expect(second).toMatchObject({ objectName: 'ContosoOtherTable', modelName: 'ContosoExt', fieldName: 'B' });
  });

  it('stops at the first failure instead of cascading into it', async () => {
    mockModify
      .mockImplementationOnce(async () => ok('field added'))
      .mockImplementationOnce(async () => fail('❌ EDT "Iteger" does not exist'))
      .mockImplementationOnce(async () => ok('should never run'));

    const result = await d365foFileTool(call({
      objectType: 'table',
      objectName: 'ContosoXyzTable',
      operations: [
        { operation: 'add-field', fieldName: 'A' },
        { operation: 'add-field', fieldName: 'B' },
        { operation: 'add-index', indexName: 'Idx' },
      ],
    }), ctx);

    expect(mockModify).toHaveBeenCalledTimes(2);
    expect(result.isError).toBe(true);
    const t = text(result);
    expect(t).toContain('1/3 operation(s) applied');
    expect(t).toContain('failed at #2');
    expect(t).toContain('1 not attempted');
    // The partial state has to be stated — the first field IS on disk.
    expect(t).toMatch(/ARE applied/);
    expect(t).toContain('Iteger');
  });

  it('rejects an empty operations[]', async () => {
    const result = await d365foFileTool(call({ objectType: 'table', objectName: 'T', operations: [] }), ctx);
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('operations[] is empty');
    expect(mockModify).not.toHaveBeenCalled();
  });

  it('caps the batch size rather than accepting an unbounded list', async () => {
    const operations = Array.from({ length: 21 }, (_, i) => ({ operation: 'add-field', fieldName: `F${i}` }));
    const result = await d365foFileTool(call({ objectType: 'table', objectName: 'T', operations }), ctx);
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('max 20');
    expect(mockModify).not.toHaveBeenCalled();
  });

  it('rejects an entry with no operation key before writing anything', async () => {
    const result = await d365foFileTool(call({
      objectType: 'table', objectName: 'T',
      operations: [{ fieldName: 'A' }],
    }), ctx);
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('no `operation` key');
    expect(mockModify).not.toHaveBeenCalled();
  });

  it('leaves the single-operation form untouched', async () => {
    await d365foFileTool(call({
      objectType: 'table', objectName: 'T', operation: 'add-field', fieldName: 'A',
    }), ctx);

    expect(mockModify).toHaveBeenCalledTimes(1);
    expect(forwarded()[0]).toMatchObject({ operation: 'add-field', fieldName: 'A' });
    // No batch wrapper around a single op.
    expect(forwarded()[0].operations).toBeUndefined();
  });

  it('accepts operations[] nested in params, like every other modify parameter', async () => {
    await d365foFileTool(call({
      objectType: 'table', objectName: 'T',
      params: { operations: [{ operation: 'add-field', fieldName: 'A' }] },
    }), ctx);

    expect(mockModify).toHaveBeenCalledTimes(1);
    expect(forwarded()[0]).toMatchObject({ operation: 'add-field', fieldName: 'A' });
  });

  // An entry runs as its own modify call and so cannot see the batch. Right for
  // the writes, wrong for the advisory notes: add-field told the caller to "send
  // the group entry in the SAME call next time" in a call that already carried
  // one. Advice that fires when it has already been followed is how a response
  // teaches an agent to stop reading its warnings.
  it('tells every entry which operations it is travelling with', async () => {
    await d365foFileTool(call({
      objectType: 'table-extension',
      objectName: 'CustTable.CtsoExtension',
      operations: [
        { operation: 'add-field', fieldName: 'Tier' },
        { operation: 'add-field-to-field-group', fieldName: 'Tier', fieldGroupName: 'Admin' },
      ],
    }), ctx);

    const peers = ['add-field', 'add-field-to-field-group'];
    expect(forwarded()[0].peerOperations).toEqual(peers);
    expect(forwarded()[1].peerOperations).toEqual(peers);
  });

  it('reports a single-entry batch as travelling alone', async () => {
    await d365foFileTool(call({
      objectType: 'table', objectName: 'T',
      operations: [{ operation: 'add-field', fieldName: 'A' }],
    }), ctx);

    expect(forwarded()[0].peerOperations).toEqual(['add-field']);
  });

  // op-spec tells callers to pass parameters NESTED inside `params`. The
  // single-operation form unwraps that; the batch form forwarded it verbatim, so
  // an entry that followed the spec ran with no parameters at all.
  it('unwraps a per-entry `params` the way the single-operation form does', async () => {
    await d365foFileTool(call({
      objectType: 'table-extension',
      objectName: 'ConCore_TaxTransReportChangeLog.ConSKExtension',
      operations: [
        { operation: 'modify-field', params: { fieldName: 'ConSK_QualityTier', fieldLabel: '@ConSK:QualityTierField' } },
        { operation: 'add-field-to-field-group', params: { fieldName: 'ConSK_QualityTier', fieldGroupName: 'Identification', extendBaseFieldGroup: true } },
      ],
    }), ctx);

    const [first, second] = forwarded();
    expect(first.fieldName).toBe('ConSK_QualityTier');
    expect(first.fieldLabel).toBe('@ConSK:QualityTierField');
    expect(first.params).toBeUndefined();
    expect(second.fieldGroupName).toBe('Identification');
    expect(second.extendBaseFieldGroup).toBe(true);
  });

  it('keeps flat entry keys working, and lets params win on a collision', async () => {
    await d365foFileTool(call({
      objectType: 'table', objectName: 'T',
      operations: [{ operation: 'add-field', fieldName: 'Flat', params: { fieldName: 'Nested' } }],
    }), ctx);

    expect(forwarded()[0].fieldName).toBe('Nested');
  });

  /**
   * A bridge skip is an ok result that wrote nothing. Counting it as applied is
   * what produced "✅ 3/3 operation(s) applied" over a file whose mtime had not
   * moved — the header that made a silent no-op look like delivered work.
   */
  describe('operations the bridge skipped', () => {
    /** Marks the nth (0-based) forwarded operation as skipped by the bridge. */
    const skipAt = (...indexes: number[]) => {
      let n = -1;
      mockModify.mockImplementation(async (_req: any, _ctx: any, outcome: any) => {
        n += 1;
        if (indexes.includes(n)) {
          outcome.skipped = true;
          outcome.filePath = 'C:\\M\\AxFormExtension\\F.Ext.xml';
          return ok('⏭️ NOT written — DataSource \'KSFoo\' was skipped by the bridge: already exists');
        }
        outcome.filePath = 'C:\\M\\AxFormExtension\\F.Ext.xml';
        return ok('✅ applied');
      });
    };

    it('does not count a skipped operation as applied', async () => {
      skipAt(0, 1, 2);
      const result = await d365foFileTool(call({
        objectType: 'form-extension', objectName: 'PurchLineBackOrder.Ext',
        operations: [
          { operation: 'add-data-source', dataSourceName: 'A', dataSourceTable: 'PurchTable' },
          { operation: 'add-data-source', dataSourceName: 'B', dataSourceTable: 'DirPartyTable' },
          { operation: 'add-data-source', dataSourceName: 'C', dataSourceTable: 'VendTable' },
        ],
      }), ctx);

      const out = text(result);
      // The exact string the original bug reported.
      expect(out).not.toContain('3/3 operation(s) applied');
      expect(out).toContain('0/3 operation(s) applied');
      expect(out).toContain('3 skipped');
      // Nothing was written, so the reply must not open with a green check.
      expect(out.startsWith('✅')).toBe(false);
    });

    it('separates what applied from what skipped in a mixed batch', async () => {
      skipAt(1);
      const result = await d365foFileTool(call({
        objectType: 'form-extension', objectName: 'F.Ext',
        operations: [
          { operation: 'add-data-source', dataSourceName: 'A', dataSourceTable: 'T1' },
          { operation: 'add-data-source', dataSourceName: 'B', dataSourceTable: 'T2' },
          { operation: 'add-data-source', dataSourceName: 'C', dataSourceTable: 'T3' },
        ],
      }), ctx);

      const out = text(result);
      expect(out).toContain('2/3 operation(s) applied');
      expect(out).toContain('1 skipped');
      // Per-operation headings distinguish the three outcomes at a glance.
      expect(out).toContain('⏭️ #2 add-data-source');
      expect(out).toContain('✅ #1 add-data-source');
    });

    it('still reports a clean batch exactly as before', async () => {
      const result = await d365foFileTool(call({
        objectType: 'table', objectName: 'T',
        operations: [
          { operation: 'add-field', fieldName: 'A' },
          { operation: 'add-field', fieldName: 'B' },
        ],
      }), ctx);

      const out = text(result);
      expect(out).toContain('✅ d365fo_file(action="modify") — 2/2 operation(s) applied');
      expect(out).not.toContain('skipped');
    });
  });
});
