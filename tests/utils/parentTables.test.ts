import { gzipSync } from 'node:zlib';
import { beforeAll, describe, expect, it } from 'vitest';
import { XppSymbolIndex } from '../../src/metadata/symbolIndex';
import { parentTablesOf } from '../../src/utils/parentTables';
import type { DbLike } from '../../src/utils/symbolLookup';

let db: DbLike;

beforeAll(() => {
  const index = new XppSymbolIndex(':memory:', ':memory:');
  db = index.getReadDb();
  const table = (name: string, xml?: string) => {
    index.addSymbol({ name, type: 'table', filePath: '/x.xml', model: 'Test' } as never);
    if (xml === undefined) return;
    (db as unknown as { prepare(sql: string): { run(...a: unknown[]): void } })
      .prepare(
        "INSERT INTO object_source (object_type, name, model, xml_gz, indexed_at) VALUES ('table', ?, 'Test', ?, '')",
      )
      .run(name, gzipSync(`<AxTable><Name>${name}</Name>${xml}<Fields /></AxTable>`));
  };
  const extending = (parent: string) => `<Extends>${parent}</Extends><SupportInheritance>Yes</SupportInheritance>`;
  table('ContosoAsset', '<SupportInheritance>Yes</SupportInheritance>');
  table('ContosoVehicle', extending('ContosoAsset'));
  table('ContosoTruck', extending('contosoVehicle'));
  table('ContosoLoopA', extending('ContosoLoopB'));
  table('ContosoLoopB', extending('ContosoLoopA'));
  table('ContosoStray', extending('ContosoElsewhere'));
  table('ContosoNoCopy');
  table('ContosoChildOfNoCopy', extending('ContosoNoCopy'));
});

describe('parentTablesOf', () => {
  it.each([
    ['the whole chain, nearest first', 'contosotruck', { tables: ['ContosoVehicle', 'ContosoAsset'] }],
    ['none for a root table', 'ContosoAsset', { tables: [] }],
    ['each table once when the chain runs in a circle', 'ContosoLoopA', { tables: ['ContosoLoopB'] }],
    [
      'unknown for a name that is no table in the index',
      'ContosoView',
      { tables: [], stoppedAt: { table: 'ContosoView', reason: 'not-indexed' } },
    ],
    [
      'a parent that is not in the index',
      'ContosoStray',
      { tables: [], stoppedAt: { table: 'ContosoElsewhere', reason: 'not-indexed' } },
    ],
    [
      'a table without stored XML: unknown, not "no parent"',
      'ContosoNoCopy',
      { tables: [], stoppedAt: { table: 'ContosoNoCopy', reason: 'no-stored-xml' } },
    ],
    [
      'a parent without stored XML',
      'ContosoChildOfNoCopy',
      { tables: ['ContosoNoCopy'], stoppedAt: { table: 'ContosoNoCopy', reason: 'no-stored-xml' } },
    ],
  ])('gives %s', (_case, name, expected) => {
    expect(parentTablesOf(db, name)).toEqual(expected);
  });
});
