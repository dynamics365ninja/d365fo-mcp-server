/**
 * What the index stores for the fields of a table: the EDT or enum, else the base type from the
 * i:type attribute. Every field without an EDT or enum used to be stored as String.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { XppMetadataParser } from '../../src/metadata/xmlParser';
import { XppSymbolIndex } from '../../src/metadata/symbolIndex';
import { handleGenerateSmartTable } from '../../src/tools/smart/generateSmartTable';

const BASE_TYPES = ['String', 'Int', 'Int64', 'Real', 'Date', 'Time', 'UtcDateTime', 'Container', 'Guid'];

const field = (type: string, name: string, rest = '') =>
  `<AxTableField xmlns="" i:type="AxTableField${type}"><Name>${name}</Name>${rest}</AxTableField>`;

let root: string;
let index: XppSymbolIndex;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'table-field-types-'));
  index = new XppSymbolIndex(':memory:', ':memory:');
});

afterEach(() => {
  vi.restoreAllMocks();
  index.close();
  fs.rmSync(root, { recursive: true, force: true });
});

const parse = async (fields: string) => {
  const file = path.join(root, 'ContosoRentTable.xml');
  fs.writeFileSync(
    file,
    `<?xml version="1.0" encoding="utf-8"?><AxTable xmlns:i="http://www.w3.org/2001/XMLSchema-instance"><Name>ContosoRentTable</Name><Fields>${fields}</Fields></AxTable>`,
  );
  const parsed = await new XppMetadataParser().parseTableFile(file, 'ContosoExt');
  expect(parsed.success).toBe(true);
  return parsed.data!;
};

/** Build the index from the parsed table; returns field name → signature. */
const build = async (table: object) => {
  const dir = path.join(root, 'out', 'ContosoExt', 'tables');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'ContosoRentTable.json'), JSON.stringify(table));
  await index.indexMetadataDirectory(path.join(root, 'out'), 'ContosoExt');
  const rows = index.db.prepare("SELECT name, signature FROM symbols WHERE type = 'field'").all() as {
    name: string;
    signature: string;
  }[];
  return Object.fromEntries(rows.map(r => [r.name, r.signature]));
};

describe('table fields in the index', () => {
  it('have their base type when they have neither EDT nor enum', async () => {
    const table = await parse(BASE_TYPES.map(t => field(t, `My${t}`)).join(''));
    expect(await build(table)).toEqual(Object.fromEntries(BASE_TYPES.map(t => [`My${t}`, t])));
  });

  it('have the first EDT when the file states two', async () => {
    const table = await parse(
      field(
        'Real',
        'Amount',
        '<ExtendedDataType>ContosoRentAmount</ExtendedDataType><AssetClassification>Customer Content</AssetClassification><ExtendedDataType>TaxAmount</ExtendedDataType>',
      ) + field('Enum', 'Status', '<EnumType>ContosoRentStatus</EnumType><EnumType>NoYes</EnumType>'),
    );
    expect(await build(table)).toEqual({ Amount: 'ContosoRentAmount', Status: 'ContosoRentStatus' });
  });

  it('that cannot be stored: the build names the table after the last model', async () => {
    const lines: string[] = [];
    for (const method of ['log', 'warn', 'error'] as const) {
      vi.spyOn(console, method).mockImplementation((...args) => void lines.push(args.join(' ')));
    }
    await build({ name: 'ContosoRentTable', fields: [{ name: 'Amount', extendedDataType: ['A', 'B'] }] });
    const summary = lines.findIndex(l => l.includes('1 object(s) could not be indexed'));
    expect(summary).toBeGreaterThan(lines.findIndex(l => l.includes('Indexed 1 model(s)')));
    expect(lines[summary]).toContain('\n    table ContosoRentTable.json: ');
  });
});

const copyPreview = async () => {
  const result = await handleGenerateSmartTable(
    { name: 'ContosoRentCopy', modelName: 'ContosoExt', copyFrom: 'ContosoRentTable', preview: true },
    index,
  );
  return result.content[0].text as string;
};

describe('copyFrom of a table with such fields', () => {
  it('keeps the base types and does not write them as EDTs', async () => {
    await build(
      await parse(
        field('Int64', 'ChannelRef') +
          field('Int', 'Position') +
          field('String', 'Note', '<StringSize>60</StringSize>') +
          field('String', 'Payload', '<StringSize>-1</StringSize>'),
      ),
    );
    const text = await copyPreview();
    for (const [type, name] of [
      ['Int64', 'ChannelRef'],
      ['Int', 'Position'],
      ['String', 'Note'],
    ]) {
      expect(text).toMatch(
        new RegExp(`i:type="AxTableField${type}">\\s*<Name>${name}</Name>\\s*<(?!ExtendedDataType)`),
      );
    }
    expect(text).toContain('set StringSize to 60, as in ContosoRentTable');
    expect(text).toContain('set StringSize to -1 (unlimited), as in ContosoRentTable');
    expect(text).not.toContain('not found in indexed metadata');
  });

  it('takes the type from the table file when an older index says String', async () => {
    const table = await parse(field('Int64', 'ChannelRef'));
    table.fields[0].type = 'String';
    await build(table);
    const text = await copyPreview();
    expect(text).toMatch(/i:type="AxTableFieldInt64">\s*<Name>ChannelRef<\/Name>/);
    expect(text).not.toContain('Field "ChannelRef"');
  });

  it('says that the type is not certain when the table file cannot be read', async () => {
    await build({ name: 'ContosoRentTable', fields: [{ name: 'ChannelRef', type: 'String' }] });
    expect(await copyPreview()).toContain('Field "ChannelRef": the index says String without an EDT, but the file');
  });
});
