/**
 * The join fields of a data entity. In the XML, Field belongs to JoinDataSource and
 * RelatedField to the joined data source itself, which readers take the wrong way round.
 */
import { describe, it, expect } from 'vitest';
import { tryBridgeDataEntity } from '../../src/bridge/bridgeAdapter.js';
import type { BridgeClient } from '../../src/bridge/bridgeClient.js';
import type { BridgeDataEntityDataSource } from '../../src/bridge/bridgeTypes.js';

async function dataSourceSection(dataSources: BridgeDataEntityDataSource[]): Promise<string> {
  const bridge = {
    isReady: true,
    metadataAvailable: true,
    readDataEntity: async () => ({ name: 'ContosoRentEntity', isPublic: true, dataSources, fields: [] }),
  } as unknown as BridgeClient;
  return (await tryBridgeDataEntity(bridge, 'ContosoRentEntity'))!.content[0].text!;
}

describe('data entity join fields', () => {
  it('shows each data source below its parent, with both sides of the join', async () => {
    const dataSources = [
      { name: 'Rent', table: 'ContosoRentTable' },
      {
        name: 'Line',
        table: 'ContosoRentLine',
        joinSource: 'Rent',
        linkType: 'InnerJoin',
        relations: [
          { joinDataSource: 'Rent', field: 'RentId', relatedField: 'RentIdRef' },
          { joinDataSource: 'Rent', field: 'Version', relatedField: 'RentVersion' },
        ],
      },
      {
        name: 'Item',
        table: 'InventTable',
        joinSource: 'Line',
        linkType: 'OuterJoin',
        relations: [{ relationName: 'InventTable' }],
      },
      { name: 'Group', table: 'ContosoGroup', joinSource: 'Rent', linkType: 'OuterJoin', useRelations: true },
    ];
    expect(await dataSourceSection(dataSources)).toContain(
      `
Data Sources (4):
  Rent (ContosoRentTable)
    Line (ContosoRentLine, inner join): Rent.RentId = Line.RentIdRef, Rent.Version = Line.RentVersion
      Item (InventTable, outer join): table relation InventTable
    Group (ContosoGroup, outer join): table relation
`,
    );
  });

  // The SQL view of TaxGSTRegistrationNumberEntity joins on the relation, not on the fields.
  it('says that the table relation decides when a condition has fields too', async () => {
    const reply = await dataSourceSection([
      { name: 'Rent', table: 'ContosoRentTable' },
      {
        name: 'Group',
        table: 'ContosoGroup',
        joinSource: 'Rent',
        linkType: 'OuterJoin',
        relations: [{ joinDataSource: 'Rent', field: 'RecId', relatedField: 'GroupId', relationName: 'ContosoGroup' }],
      },
    ]);
    expect(reply).toContain(
      'Group (ContosoGroup, outer join): Rent.RecId = Group.GroupId (table relation ContosoGroup decides)\n',
    );
  });

  it('names the data source that a condition starts from when it is not the parent', async () => {
    const reply = await dataSourceSection([
      { name: 'Rent', table: 'ContosoRentTable' },
      {
        name: 'Item',
        table: 'InventTable',
        joinSource: 'Rent',
        linkType: 'InnerJoin',
        relations: [{ field: 'ItemId', relatedField: 'ItemId' }],
      },
      {
        name: 'Name',
        table: 'ContosoName',
        joinSource: 'Rent',
        linkType: 'OuterJoin',
        relations: [{ joinDataSource: 'Item', field: 'NameId', relatedField: 'RecId' }],
      },
      {
        name: 'Company',
        table: 'CompanyInfo',
        joinSource: 'Rent',
        linkType: 'OuterJoin',
        relations: [{ joinDataSource: 'Item', relationName: 'CompanyInfo' }],
      },
      // The bridge could not read its relations.
      { name: 'Setup', table: 'ContosoSetup', joinSource: 'Rent', linkType: 'InnerJoin' },
      {
        name: 'Site',
        table: 'InventSite',
        joinSource: 'Rent',
        linkType: 'InnerJoin',
        relations: [{ joinDataSource: 'rent', relationName: 'InventSite' }],
      },
    ]);
    expect(reply).toContain('Item (InventTable, inner join): Rent.ItemId = Item.ItemId\n');
    expect(reply).toContain('Name (ContosoName, outer join): Item.NameId = Name.RecId\n');
    expect(reply).toContain('Company (CompanyInfo, outer join): table relation Item.CompanyInfo\n');
    expect(reply).toContain('Setup (ContosoSetup, inner join)\n');
    expect(reply).toContain('Site (InventSite, inner join): table relation InventSite\n');
  });
});
