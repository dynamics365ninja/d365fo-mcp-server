/**
 * Included columns on a table index: the pure <Fields> rewrite behind add-index's includedColumn,
 * and the existing-index comparison that decides when add-index rewrites in place.
 *
 * Shapes follow the shipped files (10.0.2645): <IncludedColumn>Yes</IncludedColumn> right after
 * <DataField> in the same <AxTableIndexField>; a field may also carry <Optional>.
 */

import { describe, it, expect } from 'vitest';
import { findIndexBlock, isClusteredIndex, readIndexFields, rewriteIndexFields } from '../../src/utils/tableIndexFieldsXml';
import { existingIndexMatch, indexFieldSpecs } from '../../src/tools/write/ops/table/indexes';
import { buildAxTableIndexesXml } from '../../src/tools/xml/tableXml';

const field = (name: string, extra = '') =>
  `\t\t\t\t<AxTableIndexField>\n\t\t\t\t\t<DataField>${name}</DataField>\n${extra}\t\t\t\t</AxTableIndexField>\n`;

const TABLE =
  '<?xml version="1.0" encoding="utf-8"?>\n<AxTable xmlns:i="http://www.w3.org/2001/XMLSchema-instance">\n' +
  '\t<Name>ContosoRentTable</Name>\n' +
  '\t<ClusteredIndex>RentIdx</ClusteredIndex>\n' +
  '\t<PrimaryIndex>RentIdx</PrimaryIndex>\n' +
  '\t<ReplacementKey>CustIdx</ReplacementKey>\n' +
  '\t<Indexes>\n' +
  '\t\t<AxTableIndex>\n\t\t\t<Name>RentIdx</Name>\n\t\t\t<AlternateKey>Yes</AlternateKey>\n\t\t\t<Fields>\n' +
  field('RentId') +
  '\t\t\t</Fields>\n\t\t</AxTableIndex>\n' +
  '\t\t<AxTableIndex>\n\t\t\t<Name>CustIdx</Name>\n\t\t\t<AllowDuplicates>Yes</AllowDuplicates>\n\t\t\t<AllowPageLocks>No</AllowPageLocks>\n\t\t\t<Fields>\n' +
  field('CustAccount') +
  field('RentDate', '\t\t\t\t\t<Optional>Yes</Optional>\n') +
  field('Amount', '\t\t\t\t\t<IncludedColumn>Yes</IncludedColumn>\n') +
  '\t\t\t</Fields>\n\t\t</AxTableIndex>\n' +
  '\t\t<AxTableIndex>\n\t\t\t<Name>StatusIdx</Name>\n\t\t\t<AllowDuplicates>Yes</AllowDuplicates>\n\t\t\t<Fields>\n' +
  field('Status') +
  '\t\t\t</Fields>\n\t\t</AxTableIndex>\n' +
  '\t</Indexes>\n</AxTable>\n';

const spec = (fieldName: string, includedColumn = false) => ({ fieldName, includedColumn });

describe('readIndexFields / findIndexBlock', () => {
  it('reads the fields with their IncludedColumn flag, by case-insensitive index name', () => {
    const block = findIndexBlock(TABLE, 'custidx')!.block;
    expect(readIndexFields(block)).toEqual([spec('CustAccount'), spec('RentDate'), spec('Amount', true)]);
    expect(findIndexBlock(TABLE, 'Other')).toBeNull();
  });

  it('knows the clustered index, also through a table extension property modification', () => {
    expect(isClusteredIndex(TABLE, 'RentIdx')).toBe(true);
    expect(isClusteredIndex(TABLE, 'CustIdx')).toBe(false);
    const ext = '<AxTableExtension><PropertyModifications><AxPropertyModification><Name>ClusteredIndex</Name><Value>ContosoIdx</Value></AxPropertyModification></PropertyModifications></AxTableExtension>';
    expect(isClusteredIndex(ext, 'ContosoIdx')).toBe(true);
  });
});

describe('rewriteIndexFields', () => {
  it('adds an included column in place and leaves every other byte alone', () => {
    const r = rewriteIndexFields(TABLE, 'CustIdx', [spec('CustAccount'), spec('RentDate'), spec('Amount', true), spec('Status', true)]);
    expect(r.kind).toBe('rewritten');
    if (r.kind !== 'rewritten') return;
    expect(r.added).toEqual(['Status']);
    expect(r.removed).toEqual([]);
    expect(r.xml).toBe(TABLE.replace(
      field('Amount', '\t\t\t\t\t<IncludedColumn>Yes</IncludedColumn>\n'),
      field('Amount', '\t\t\t\t\t<IncludedColumn>Yes</IncludedColumn>\n') + field('Status', '\t\t\t\t\t<IncludedColumn>Yes</IncludedColumn>\n'),
    ));
  });

  it('removes an included column the caller left out, keeping <Optional> on the key field', () => {
    const r = rewriteIndexFields(TABLE, 'CustIdx', [spec('CustAccount'), spec('RentDate')]);
    if (r.kind !== 'rewritten') throw new Error(r.message);
    expect(r.removed).toEqual(['Amount']);
    expect(r.xml).not.toContain('<DataField>Amount</DataField>');
    expect(r.xml).toContain(field('RentDate', '\t\t\t\t\t<Optional>Yes</Optional>\n'));
    expect(r.xml).toContain('<AllowPageLocks>No</AllowPageLocks>');
  });

  it('writes key fields first, then included columns, whatever order the caller used', () => {
    const r = rewriteIndexFields(TABLE, 'StatusIdx', [spec('RentId', true), spec('Status')]);
    if (r.kind !== 'rewritten') throw new Error(r.message);
    const block = findIndexBlock(r.xml, 'StatusIdx')!.block;
    expect(readIndexFields(block)).toEqual([spec('Status'), spec('RentId', true)]);
  });

  it('reports no change when the index already has these fields and flags', () => {
    const r = rewriteIndexFields(TABLE, 'CustIdx', [spec('CustAccount'), spec('RentDate'), spec('Amount', true)]);
    expect(r.kind === 'rewritten' && r.changed).toBe(false);
  });

  it('refuses an index of included columns only, a duplicate field, the clustered index and a missing index', () => {
    expect(rewriteIndexFields(TABLE, 'CustIdx', [spec('Amount', true)])).toMatchObject({ kind: 'refused', message: expect.stringContaining('at least one key field') });
    expect(rewriteIndexFields(TABLE, 'CustIdx', [spec('CustAccount'), spec('custaccount', true)])).toMatchObject({ kind: 'refused', message: expect.stringContaining('listed twice') });
    expect(rewriteIndexFields(TABLE, 'RentIdx', [spec('RentId'), spec('Status', true)])).toMatchObject({ kind: 'refused', message: expect.stringContaining('ClusteredIndex') });
    expect(rewriteIndexFields(TABLE, 'Other', [spec('RentId')])).toMatchObject({ kind: 'refused', message: expect.stringContaining('not found') });
  });

  it('may still rewrite the clustered index when it gets no included column', () => {
    expect(rewriteIndexFields(TABLE, 'RentIdx', [spec('RentId')]).kind).toBe('rewritten');
  });
});

describe('existingIndexMatch with included columns', () => {
  const names = (l: Array<[string, boolean?]>) => l.map(([n]) => n);
  const flags = (l: Array<[string, boolean?]>) => l.map(([, f]) => f === true);
  const match = (l: Array<[string, boolean?]>) => existingIndexMatch(TABLE, 'CustIdx', names(l), undefined, undefined, flags(l));

  it('same keys, same included set (any order) is the same index', () => {
    expect(match([['CustAccount'], ['RentDate'], ['Amount', true]])).toBe('same');
  });

  it('same keys, other included set is included-differs', () => {
    expect(match([['CustAccount'], ['RentDate'], ['Amount', true], ['Status', true]])).toBe('included-differs');
    expect(match([['CustAccount'], ['RentDate']])).toBe('included-differs');
  });

  it('other keys, or a key moved to the included columns, is a different index', () => {
    expect(match([['RentDate'], ['CustAccount'], ['Amount', true]])).toBe('different');
    expect(match([['CustAccount'], ['RentDate', true], ['Amount', true]])).toBe('different');
  });

  it('without flags compares the whole field list, as before', () => {
    expect(existingIndexMatch(TABLE, 'CustIdx', ['CustAccount', 'RentDate', 'Amount'], undefined, undefined)).toBe('same');
    expect(existingIndexMatch(TABLE, 'CustIdx', ['CustAccount', 'RentDate'], undefined, undefined)).toBe('different');
  });
});

describe('indexFieldSpecs', () => {
  it('keeps the flag only where the caller sent it, in either spelling', () => {
    expect(indexFieldSpecs(['A', { fieldName: 'B', includedColumn: 'Yes' }, { fieldName: 'C', includedColumn: false }, { fieldName: '' }])).toEqual([
      { fieldName: 'A', includedColumn: undefined },
      { fieldName: 'B', includedColumn: true },
      { fieldName: 'C', includedColumn: false },
    ]);
  });
});

describe('table create template', () => {
  it('writes IncludedColumn and puts included columns after the key fields', () => {
    const xml = buildAxTableIndexesXml([{ name: 'CustIdx', allowDuplicates: true, fields: [{ fieldName: 'Amount', includedColumn: true }, 'CustAccount'] }]);
    expect(readIndexFields(findIndexBlock(xml, 'CustIdx')!.block)).toEqual([spec('CustAccount'), spec('Amount', true)]);
    expect(xml).toContain('<DataField>Amount</DataField>\n\t\t\t\t\t<IncludedColumn>Yes</IncludedColumn>');
  });
});
