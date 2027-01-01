/**
 * The field mappings of a data entity name its data sources, not their tables.
 *
 * The data source list printed only the table, so a table that is joined twice
 * appeared as `DimensionSetEntity, DimensionSetEntity`, and the name in a mapping
 * was nowhere in the list.
 */
import { describe, it, expect } from 'vitest';
import { tryBridgeDataEntity } from '../../src/bridge/bridgeAdapter.js';
import type { BridgeClient } from '../../src/bridge/bridgeClient.js';

async function dataSourceLine(dataSources: Array<{ name: string; table: string }>): Promise<string | undefined> {
  const bridge = {
    isReady: true,
    metadataAvailable: true,
    readDataEntity: async () => ({ name: 'ContosoTransferLineEntity', isPublic: true, dataSources, fields: [] }),
  } as unknown as BridgeClient;
  const reply = await tryBridgeDataEntity(bridge, 'ContosoTransferLineEntity');
  return reply!.content[0].text!.split('\n').find(line => line.startsWith('Data Sources'));
}

describe('data entity data source names', () => {
  it('shows the name of each data source, with its table when that differs', async () => {
    expect(
      await dataSourceLine([
        { name: 'InventTransferLine', table: 'InventTransferLine' },
        { name: 'DimensionDefaultShipFromDAVS', table: 'DimensionSetEntity' },
        { name: 'DimensionDefaultShipToDAVS', table: 'DimensionSetEntity' },
      ]),
    ).toBe(
      'Data Sources (3): InventTransferLine, DimensionDefaultShipFromDAVS (DimensionSetEntity), ' +
        'DimensionDefaultShipToDAVS (DimensionSetEntity)',
    );
  });

  it('does not repeat a table that differs only in case, or that is not known', async () => {
    expect(
      await dataSourceLine([
        { name: 'inventDim', table: 'InventDim' },
        { name: 'ContosoSource', table: '' },
      ]),
    ).toBe('Data Sources (2): inventDim, ContosoSource');
  });
});
