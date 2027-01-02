/**
 * Most ranges of a data entity limit the records that it returns. The reply did not
 * mention them, so an entity for one type of record looked like one for all of them.
 * A range that only affects an outer join limits nothing, and the reply has to say so.
 */
import { describe, it, expect } from 'vitest';
import { tryBridgeDataEntity } from '../../src/bridge/bridgeAdapter.js';
import type { BridgeClient } from '../../src/bridge/bridgeClient.js';
import type { BridgeDataEntityDataSource } from '../../src/bridge/bridgeTypes.js';

async function replyFor(dataSources: BridgeDataEntityDataSource[]): Promise<string> {
  const bridge = {
    isReady: true,
    metadataAvailable: true,
    readDataEntity: async () => ({ name: 'ContosoRentEntity', isPublic: true, dataSources, fields: [] }),
  } as unknown as BridgeClient;
  return (await tryBridgeDataEntity(bridge, 'ContosoRentEntity'))!.content[0].text!;
}

describe('data entity ranges', () => {
  it('lists the ranges of all data sources, with the name of the data source', async () => {
    const reply = await replyFor([
      { name: 'RentHeader', table: 'ContosoRentTable', ranges: [{ field: 'RentType', value: 'Internal, External' }] },
      { name: 'InventDim', table: 'InventDim' },
      {
        name: 'RentLine',
        table: 'ContosoRentLine',
        ranges: [
          { field: 'Status', value: '0', status: 'Hidden' },
          { field: 'ItemId', value: '!""' },
        ],
      },
    ]);
    expect(reply).toContain(
      '\nData Sources (3): RentHeader (ContosoRentTable), InventDim, RentLine (ContosoRentLine)\n' +
        'Ranges (3):\n  RentHeader.RentType: Internal, External\n  RentLine.Status: 0\n  RentLine.ItemId: !""\n',
    );
  });

  // The bridge sends an empty text for it.
  it('shows a range without a value as one that limits nothing', async () => {
    const reply = await replyFor([{ name: 'RentLine', table: 'RentLine', ranges: [{ field: 'Status', value: '' }] }]);
    expect(reply).toContain('Ranges (1):\n  RentLine.Status: (any)\n');
  });

  it('says when a range on an outer join does not limit the records', async () => {
    const note = ' (outer join: does not limit the records)';
    const ranges = [{ field: 'IsPrimary', value: '1', status: 'Open' }];
    const reply = await replyFor([
      { name: 'Rent', table: 'ContosoRentTable', ranges: [{ field: 'Posted', value: 'No', status: 'Open' }] },
      { name: 'Email', table: 'ContosoEmail', joinSource: 'Rent', linkType: 'OuterJoin', ranges },
      // Only an outer join below it: still no limit.
      { name: 'EmailType', table: 'ContosoEmailType', joinSource: 'Email', linkType: 'OuterJoin' },
      // Inner join below an outer one: its condition stands in the WHERE clause.
      { name: 'Setup', table: 'ContosoSetup', joinSource: 'Rent', linkType: 'OuterJoin' },
      { name: 'SetupLine', table: 'ContosoSetupLine', joinSource: 'Setup', linkType: 'InnerJoin', ranges },
      // Outer join with an inner join two levels below it.
      { name: 'Item', table: 'ContosoItem', joinSource: 'Rent', linkType: 'OuterJoin', ranges },
      { name: 'Group', table: 'ContosoGroup', joinSource: 'Item', linkType: 'OuterJoin' },
      { name: 'GroupLine', table: 'ContosoGroupLine', joinSource: 'Group', linkType: 'InnerJoin' },
    ]);
    // The data source line agrees: Setup and Item need a match, Email does not.
    expect(reply).toContain('Email (ContosoEmail, outer join)');
    expect(reply).toContain('Setup (ContosoSetup, outer join, match required)');
    expect(reply).toContain('Item (ContosoItem, outer join, match required)');
    expect(reply).toContain(
      `  Rent.Posted: No\n  Email.IsPrimary: 1${note}\n  SetupLine.IsPrimary: 1\n  Item.IsPrimary: 1\n`,
    );
  });

  it('shows how each data source is joined, next to its table', async () => {
    const reply = await replyFor([
      { name: 'Rent', table: 'ContosoRentTable' },
      { name: 'InventDim', table: 'InventDim', joinSource: 'Rent', linkType: 'InnerJoin' },
      { name: 'Email', table: 'ContosoEmail', joinSource: 'Rent', linkType: 'OuterJoin' },
    ]);
    expect(reply).toContain(
      '\nData Sources (3): Rent (ContosoRentTable), InventDim (inner join), Email (ContosoEmail, outer join)\n',
    );
  });

  it('has no range section when there are none', async () => {
    expect(await replyFor([{ name: 'RentLine', table: 'RentLine' }])).not.toContain('Ranges');
  });
});
