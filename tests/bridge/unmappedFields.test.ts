/**
 * Fields of a data entity or view without a source field: a method computes the value in
 * the database, or the field is not in the database at all (virtual). The reply listed them
 * like a field whose source is unknown, because the code read a property that neither has.
 */
import { describe, it, expect } from 'vitest';
import { tryBridgeDataEntity } from '../../src/bridge/bridgeAdapter.js';
import type { BridgeClient } from '../../src/bridge/bridgeClient.js';
import type { BridgeDataEntityInfo } from '../../src/bridge/bridgeTypes.js';
import { XppMetadataParser } from '../../src/metadata/xmlParser.js';

const ENTITY: BridgeDataEntityInfo = {
  name: 'ContosoRentEntity',
  isPublic: true,
  dataSources: [],
  fields: ['RentNumber', 'IsOverdue', 'Comment', 'NoMethod'].map(name => ({
    name,
    fieldType: 'String',
    mandatory: false,
  })),
  fieldMappings: [{ fieldName: 'RentNumber', dataSource: 'ContosoRentTable', dataField: 'RentId' }],
  unmappedFields: [
    { fieldName: 'IsOverdue', computedFieldMethod: 'computeIsOverdue', isVirtual: false },
    { fieldName: 'Comment', isVirtual: true },
    { fieldName: 'NoMethod', isVirtual: false },
  ],
};

async function replyFor(entity: BridgeDataEntityInfo, offset = 0, filter?: string): Promise<string> {
  const bridge = {
    isReady: true,
    metadataAvailable: true,
    readDataEntity: async () => entity,
  } as unknown as BridgeClient;
  return (await tryBridgeDataEntity(bridge, entity.name, offset, filter))!.content[0].text!;
}

describe('data entity fields without a source, with the bridge', () => {
  it('says on the line of the field where the value comes from', async () => {
    const reply = await replyFor(ENTITY);
    expect(reply).toContain('  RentNumber → ContosoRentTable.RentId\n');
    expect(reply).toContain('  IsOverdue → computed by computeIsOverdue()\n');
    expect(reply).toContain('  Comment → virtual (not in the database)\n');
    expect(reply).toContain('  NoMethod → computed, names no method\n');
  });

  it('says it in a filtered list too', async () => {
    const reply = await replyFor(ENTITY, 0, 'Overdue');
    expect(reply).toContain('  IsOverdue → computed by computeIsOverdue()\n');
    expect(reply).not.toContain('Comment');
  });

  it('names the call that finds the methods of a virtual field, once and only when one is listed', async () => {
    const hint = 'Virtual fields can be set or read in several places: find_references("ContosoRentEntity.Comment")\n';
    const second = { fieldName: 'RentNumber', isVirtual: true };
    const twoVirtual = { ...ENTITY, fieldMappings: [], unmappedFields: [...ENTITY.unmappedFields!, second] };
    expect(await replyFor(ENTITY)).toContain(hint);
    expect(await replyFor(ENTITY, 0, 'Comment')).toContain(hint);
    expect((await replyFor(twoVirtual)).match(/find_references/g)).toHaveLength(1);
    expect(await replyFor(ENTITY, 0, 'Overdue')).not.toContain('find_references');
  });

  it('puts that call before the note about more fields, on the page that shows the virtual field', async () => {
    const plain = Array.from({ length: 60 }, (_, i) => ({ name: `Field${i}`, fieldType: 'String', mandatory: false }));
    const long = { ...ENTITY, fields: [...ENTITY.fields, ...plain] };
    const first = await replyFor(long);
    expect(first.indexOf('find_references("')).toBeGreaterThan(0);
    expect(first.indexOf('find_references("')).toBeLessThan(first.indexOf('more fields'));
    expect(await replyFor(long, 50)).not.toContain('find_references');
  });

  it('lists the bare name when an older bridge does not send it', async () => {
    const reply = await replyFor({ ...ENTITY, unmappedFields: undefined });
    expect(reply).toContain('  IsOverdue\n');
  });
});

describe('fields without a source, from the XML', () => {
  const parse = async (root: string, fields: string) => {
    const xml =
      `<?xml version="1.0" encoding="utf-8"?><${root} xmlns:i="http://www.w3.org/2001/XMLSchema-instance">` +
      `<Name>ContosoRent</Name><Fields>${fields}</Fields></${root}>`;
    const parsed = await new XppMetadataParser().parseViewXml(xml, `${root}/ContosoRent.xml`, 'ContosoExt');
    return parsed.data!.fields;
  };
  const entityField = (type: string, name: string, rest: string) =>
    `<AxDataEntityViewField xmlns="" i:type="AxDataEntityView${type}"><Name>${name}</Name>${rest}</AxDataEntityViewField>`;
  const viewField = (name: string, rest: string) =>
    `<AxViewField xmlns="" i:type="AxViewFieldComputedString"><Name>${name}</Name>${rest}</AxViewField>`;

  it('reads the method of a computed entity field and tells a virtual one apart', async () => {
    const fields = await parse(
      'AxDataEntityView',
      entityField(
        'MappedField',
        'RentNumber',
        '<DataField>RentId</DataField><DataSource>ContosoRentTable</DataSource>',
      ) +
        entityField('UnmappedFieldEnum', 'IsOverdue', '<ComputedFieldMethod>computeIsOverdue</ComputedFieldMethod>') +
        entityField('UnmappedFieldString', 'Comment', '<IsComputedField>No</IsComputedField>') +
        entityField('UnmappedFieldString', 'NoMethod', '') +
        // Two shipped fields have both: IsComputedField decides.
        entityField(
          'UnmappedFieldString',
          'Both',
          '<ComputedFieldMethod>computeBoth</ComputedFieldMethod><IsComputedField>No</IsComputedField>',
        ),
    );
    expect(fields.map(f => [f.name, f.isComputed, f.isVirtual, f.dataMethod])).toEqual([
      ['RentNumber', false, false, undefined],
      ['IsOverdue', true, false, 'computeIsOverdue'],
      ['Comment', false, true, undefined],
      ['NoMethod', true, false, undefined],
      ['Both', false, true, 'computeBoth'],
    ]);
  });

  it('reads the method of a computed view field, in both elements that name it', async () => {
    const fields = await parse(
      'AxView',
      viewField('Location', '<ViewMethod>getLocation</ViewMethod>') +
        viewField('IsCustomer', '<Method>isCustomer</Method>') +
        viewField('Level', '<Method>ContosoRentColumns::level</Method>'),
    );
    expect(fields.map(f => [f.name, f.isComputed, f.dataMethod])).toEqual([
      ['Location', true, 'getLocation'],
      ['IsCustomer', true, 'SysComputedColumn::isCustomer'],
      ['Level', true, 'ContosoRentColumns::level'],
    ]);
  });
});
