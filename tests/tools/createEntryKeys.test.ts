/**
 * A key inside a list entry of a create is written, refused or named in the reply (H-056).
 *
 * Before: a view field with its own dataSource was bound to the root one, a range with
 * enabled:false was written active, an entity field lost label and mandatory, and a policy's
 * nested tables were emptied, each under a plain "Created". The element orders are those of
 * the platform's serializer.
 */
import { describe, it, expect } from 'vitest';
import { normalizeCreateSpecValues } from '../../src/tools/xml/createSpecValues';
import { unreadEntryKeys, unreadEntryKeysNote } from '../../src/tools/write/createKeyAccounting';
import { XmlTemplateGenerator } from '../../src/tools/xml/xmlTemplateGenerator';

function create(type: string, properties: Record<string, unknown>) {
  const name = type.endsWith('-extension') ? 'CustGroupEntity.ContosoExt' : 'ContosoThing';
  const spec = normalizeCreateSpecValues(type, properties) as { properties: any; refusal?: string };
  if (spec.refusal) return { xml: '', unread: [], refusal: spec.refusal };
  return { xml: XmlTemplateGenerator.generate(type, name, undefined, spec.properties), unread: unreadEntryKeys(type, name, spec.properties) };
}
/** The child elements of the first <tag>, as Name=value. */
const children = (xml: string, tag: string): string[] =>
  [...(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`).exec(xml)?.[1] ?? '').matchAll(/<(\w+)>([^<]*)<\//g)].map(m => `${m[1]}=${m[2]}`);

describe('what the metamodel stores is written, in its order', () => {
  it('a view field: its own data source, label, aggregation', () => {
    const { xml, unread } = create('view', {
      query: 'ContosoQuery', dataSource: 'CustTable',
      fields: [{ name: 'Amount', dataField: 'AmountCur', dataSource: 'CustTrans', label: '@SYS1', helpText: '@SYS2', aggregation: 'sum' }, 'AccountNum'],
    });
    expect(children(xml, 'AxViewField')).toEqual(
      ['Name=Amount', 'HelpText=@SYS2', 'Label=@SYS1', 'Aggregation=Sum', 'DataField=AmountCur', 'DataSource=CustTrans']);
    expect(xml).toContain('<DataSource>CustTable</DataSource>');
    expect(unread).toEqual([]);
  });

  it('a query range: disabled, locked, labelled; and a field under its own name', () => {
    const { xml } = create('query', {
      dataSource: 'CustTrans', fields: [{ name: 'Amount', field: 'AmountCur' }],
      ranges: [{ field: 'AccountNum', value: '1', enabled: 'No', status: 'locked', label: '@SYS1' }, { field: 'Voucher', enabled: true, status: 'Open' }],
    });
    expect(children(xml, 'AxQuerySimpleDataSourceRange')).toEqual(
      ['Name=AccountNum', 'Enabled=No', 'Field=AccountNum', 'Label=@SYS1', 'Status=Locked', 'Value=1']);
    expect(children(xml, 'AxQuerySimpleDataSourceField')).toEqual(['Name=Amount', 'Field=AmountCur']);
    expect(xml.match(/<Enabled>|<Status>/g)).toHaveLength(2); // Yes and Open are the defaults
  });

  it.each([
    ['data-entity', { primaryTable: 'CustGroup' }], ['data-entity-extension', { dataSource: 'CustGroup' }],
  ])('%s: a mapped field keeps its properties, a flag as Yes/No', (type, base) => {
    const { xml, unread } = create(type, {
      ...base, fields: [{ name: 'CustGroup', label: '@SYS1', mandatory: true, allowEdit: 'false', allowEditOnCreate: 'Auto', accessModifier: 'private' }],
    });
    expect(children(xml, 'AxDataEntityViewField')).toEqual(
      ['Name=CustGroup', 'AccessModifier=Private', 'AllowEdit=No', 'Label=@SYS1', 'Mandatory=Yes', 'DataField=CustGroup', 'DataSource=CustGroup']);
    expect(unread).toEqual([]);
  });

  it('a policy: the tables constrained through a table', () => {
    const { xml, unread } = create('security-policy', {
      primaryTable: 'CustTable', query: 'ContosoQuery',
      constrainedTables: [{ name: 'SalesTable', tableRelation: 'CustTable', constrainedTables: ['SalesLine'] }],
    });
    expect(xml).toMatch(/<Name>SalesTable<\/Name>\s*<ConstrainedTables>\s*<AxSecurityPolicyConstrainedEntity[^>]*>[\s\S]*?<Name>SalesLine<\/Name>\s*<ConstrainedTables \/>/);
    expect(xml.match(/<AxSecurityPolicyConstrainedEntity\b/g)).toHaveLength(2);
    expect(xml.match(/<\/AxSecurityPolicyConstrainedEntity>/g)).toHaveLength(2);
    expect(unread).toEqual([]);
  });
});

describe('a security policy filters the tables it lists', () => {
  it('writes Constrained=Yes first, at every level, unless the caller says false', () => {
    const { xml } = create('security-policy', {
      constrainedTables: [{ name: 'SalesTable', constrained: 'No', constrainedTables: [{ name: 'SalesLine' }] }, 'CustTrans'],
    });
    const entries = [...xml.matchAll(/AxSecurityPolicyConstrainedTable">\s*(<Constrained>Yes<\/Constrained>)?\s*<Name>(\w+)/g)].map(m => [m[2], !!m[1]]);
    expect(entries).toEqual([['SalesTable', false], ['SalesLine', true], ['CustTrans', true]]);
  });
});

describe('what cannot be read is refused', () => {
  it.each([
    ['view', { query: 'Q', fields: [{ name: 'A', aggregation: 'Total' }] }, 'aggregation must be one of None, Min'],
    ['query', { dataSource: 'T', ranges: [{ field: 'A', enabled: 'maybe' }] }, 'enabled must be true/false'],
    ['query', { dataSource: 'T', ranges: [{ field: 'A', status: 'Gone' }] }, 'status must be one of Open, Locked, Hidden'],
    ['data-entity', { primaryTable: 'T', fields: [{ name: 'A', mandatory: 'maybe' }] }, "fields[0] 'A': mandatory must be true/false"],
    ['security-policy', { constrainedTables: [{ name: 'A', constrainedTables: 5 }] }, 'constrainedTables must be a list'],
  ])('%s %j', (type, properties, text) => {
    expect(create(type, properties).refusal).toContain(text);
  });

  it('an entity field of a data source the new entity does not have', () => {
    const fields = [{ name: 'A', dataSource: 'CustTable' }];
    expect(() => create('data-entity', { primaryTable: 'CustGroup', fields })).toThrow(/has only CustGroup[\s\S]*Nothing was written/);
    expect(create('data-entity', { primaryTable: 'custtable', fields }).xml).toContain('<DataSource>CustTable</DataSource>');
  });
});

describe('values read by their meaning', () => {
  it('unmapped given as text makes an unmapped field', () => {
    const { xml } = create('data-entity', { primaryTable: 'T', fields: [{ name: 'K' }, { name: 'Calc', unmapped: 'Yes', type: 'Integer' }] });
    expect(xml).toMatch(/AxDataEntityViewUnmappedFieldInt[\s\S]{0,40}<Name>Calc</);
  });

  it('a view label "None" is a label', () => {
    expect(create('view', { query: 'Q', fields: [{ name: 'A', label: 'None', aggregation: 'None' }] }).xml).toMatch(/<Label>None<\/Label>\s*<DataField>/);
  });

  it.each([
    ['service', { operations: [{ name: 'a', enableIdempotence: 'maybe' }] }, 'enableIdempotence must be true/false'],
    ['data-entity', { primaryTable: 'T', fields: ['A'], fieldGroups: [{ name: 'G', autoPopulate: 'maybe' }] }, 'autoPopulate must be true/false'],
    ['form', { pattern: 'SimpleList', gridFields: [{ name: 'A', label: '@SYS1' }] }, "gridFields[0] 'A' is a plain name here, label cannot be set on it"],
    ['security-role', { duties: [{ name: 'A', enabled: false }] }, 'enabled cannot be set on it'],
  ])('%s %j: refused', (type, properties, text) => {
    expect(create(type, properties).refusal).toContain(text);
  });
});

describe('what is left is named', () => {
  it.each([
    ['view', { query: 'Q' }, 'fields', { name: 'A' }], ['query', { dataSource: 'T' }, 'fields', { name: 'A' }], ['query', { dataSource: 'T' }, 'ranges', { field: 'A' }],
    ['data-entity', { primaryTable: 'T' }, 'fields', { name: 'A' }], ['data-entity-extension', { dataSource: 'T' }, 'fields', { name: 'A' }],
    ['map', {}, 'fields', { name: 'A' }], ['security-policy', {}, 'constrainedTables', { name: 'A' }],
    ['aggregate-measurement', {}, 'measureGroups', { name: 'A', table: 'T' }], ['service', {}, 'operations', { name: 'A' }],
    ['service-group', {}, 'services', { name: 'A' }], ['report', {}, 'fields', { name: 'A' }], ['edt-extension', {}, 'propertyModifications', { name: 'Label', value: 'x' }],
    ['form', { pattern: 'Dialog' }, 'sections', { name: 'A', caption: '@SYS1' }],
  ])('%s %j %s', (type, base, list, entry) => {
    expect(create(type, { ...base, [list]: [{ ...entry, contosoTypo: 1 }] }).unread).toEqual([`${list} '${(entry as { name?: string }).name === 'Label' ? 'Label' : 'A'}': contosoTypo`]);
    expect(create(type, { ...base, [list]: [entry] }).unread).toEqual([]);
  });

  it('one level down, and one line for entries that share it', () => {
    const measures = ['A', 'B', 'C', 'D', 'E', 'F', 'G'].map(name => ({ name, field: name, contosoTypo: 'x' }));
    const lines = create('aggregate-measurement', { measureGroups: [{ name: 'Grp', table: 'CustTrans', measures }] }).unread;
    expect(lines).toEqual(["measureGroups 'Grp': measures 'A', 'B', 'C', 'D', 'E' and 2 more: contosoTypo"]);
    expect(unreadEntryKeysNote(lines)).toContain('⚠️ NOT written, the create does not read it:\n   • measureGroups');
    expect(unreadEntryKeysNote([])).toBe('');
  });

  it('but not an alias that repeats what was read, nor a blank', () => {
    expect(create('map', { fields: [{ name: 'A', edt: 'Name', extendedDataType: 'Name', label: '' }] }).unread).toEqual([]);
    expect(create('map', { fields: [{ name: 'A', edt: 'Name', extendedDataType: 'Num' }] }).unread).toEqual(["fields 'A': edt"]);
  });

  it('even when its value happens to equal the name', () => {
    expect(create('query', { dataSource: 'T', fields: [{ name: 'Amount', label: 'Amount' }] }).unread).toEqual(["fields 'Amount': label"]);
    expect(create('map', { fields: [{ name: 'Amount', type: 'Real', label: 'Amount' }] }).unread).toEqual(["fields 'Amount': label"]);
  });

  it('a property a mapped entity field does not have', () => {
    const { xml, unread } = create('data-entity', { primaryTable: 'T', fields: [{ name: 'A', isComputedField: true }] });
    expect(xml).not.toContain('IsComputedField');
    expect(unread).toEqual(["fields 'A': isComputedField"]);
  });
});
