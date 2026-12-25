/**
 * Data entity fields page like table fields.
 *
 * The bridge renderer printed the first 8 entity fields and "(+N more)", and the
 * first 20 field mappings, with no way to reach the rest: a standard customer
 * entity has several hundred fields. `fieldsOffset` / `fieldFilter` now work on
 * data entities as they do on tables, and each listed field carries its mapping.
 */
import { describe, it, expect } from 'vitest';
import { tryBridgeDataEntity } from '../../src/bridge/bridgeAdapter.js';
import type { BridgeClient } from '../../src/bridge/bridgeClient.js';

const FIELD_COUNT = 120;
const fields = Array.from({ length: FIELD_COUNT }, (_, i) => ({ name: `ContosoField${String(i).padStart(3, '0')}` }));
const entity = {
  name: 'ContosoCustomerEntity',
  model: 'ContosoExt',
  isPublic: true,
  dataSources: [{ name: 'CustTable', table: 'CustTable' }],
  fields,
  fieldMappings: fields.map(f => ({ fieldName: f.name, dataSource: 'CustTable', dataField: f.name.replace('ContosoField', 'Field') })),
};

const bridge = {
  isReady: true,
  metadataAvailable: true,
  readDataEntity: async () => entity,
} as unknown as BridgeClient;

async function text(opts?: { fieldsOffset?: number; fieldFilter?: string }): Promise<string> {
  const r = await tryBridgeDataEntity(bridge, 'ContosoCustomerEntity', opts?.fieldsOffset, opts?.fieldFilter);
  return r!.content[0].text as string;
}

describe('data entity field paging', () => {
  it('lists a full first page with mappings and names the next offset', async () => {
    const t = await text();
    expect(t).toContain('Fields (120 total, showing 1–50)');
    expect(t).toContain('ContosoField049 → CustTable.Field049');
    expect(t).not.toContain('ContosoField050');
    expect(t).toContain('fieldsOffset: 50');
  });

  it('reaches later fields with fieldsOffset', async () => {
    const t = await text({ fieldsOffset: 100 });
    expect(t).toContain('ContosoField100 → CustTable.Field100');
    expect(t).toContain('ContosoField119');
    expect(t).not.toContain('ContosoField099');
  });

  it('narrows with fieldFilter', async () => {
    const t = await text({ fieldFilter: 'field11' });
    expect(t).toContain('Fields (10 of 120 matching "field11")');
    expect(t).toContain('ContosoField115 → CustTable.Field115');
    expect(t).not.toContain('ContosoField005');
  });
});
