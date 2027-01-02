/**
 * The keys of a data entity with their fields: what identifies a record in OData and in
 * an import. The reply had no keys, because the bridge read them from a property that an
 * entity does not have.
 */
import { describe, it, expect } from 'vitest';
import { tryBridgeDataEntity } from '../../src/bridge/bridgeAdapter.js';
import type { BridgeClient } from '../../src/bridge/bridgeClient.js';
import type { BridgeDataEntityInfo } from '../../src/bridge/bridgeTypes.js';

async function replyFor(part: Partial<BridgeDataEntityInfo>): Promise<string> {
  const entity: BridgeDataEntityInfo = {
    name: 'ContosoRentEntity',
    isPublic: true,
    dataSources: [],
    fields: [],
    ...part,
  };
  const bridge = {
    isReady: true,
    metadataAvailable: true,
    readDataEntity: async () => entity,
  } as unknown as BridgeClient;
  return (await tryBridgeDataEntity(bridge, 'ContosoRentEntity'))!.content[0].text!;
}

describe('data entity keys', () => {
  it('shows the fields of each key and marks the primary one', async () => {
    const reply = await replyFor({
      primaryKey: 'entitykey',
      keys: [
        { name: 'RentNumberKey', fields: ['RentNumber'] },
        { name: 'EntityKey', fields: ['CustomerAccount', 'FromDate'] },
      ],
    });
    expect(reply).toContain(
      '\nKeys (2):\n  RentNumberKey: RentNumber\n  EntityKey (primary): CustomerAccount, FromDate\n',
    );
  });

  it('says that a key has no fields', async () => {
    const reply = await replyFor({ primaryKey: 'EntityKey', keys: [{ name: 'EntityKey', fields: [] }] });
    expect(reply).toContain('  EntityKey (primary): no fields\n');
  });

  it('says that the primary key names no key, also when there are none', async () => {
    const line = "\nPrimaryKey EntityKey names none of the entity's keys\n";
    expect(await replyFor({ primaryKey: 'EntityKey', keys: [] })).toContain(line);
    const reply = await replyFor({
      primaryKey: 'EntityKey',
      keys: [{ name: 'RentNumberKey', fields: ['RentNumber'] }],
    });
    expect(reply).toContain('  RentNumberKey: RentNumber\n');
    expect(reply).toContain(line);
  });

  it('has no key section when the bridge sends no keys', async () => {
    expect(await replyFor({ keys: [] })).not.toContain('Keys');
  });
});
