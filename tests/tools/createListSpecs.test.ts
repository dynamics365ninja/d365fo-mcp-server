/**
 * A list inside `properties` of a create is a list, and each entry names itself (H-054).
 *
 * Before: of 301 combinations of object type, list and wrong shape, 238 ended in an empty
 * object answered "Created", in `undefined` or `[object Object]` in the XML, or in a bare
 * TypeError.
 */
import { describe, it, expect } from 'vitest';
import { normalizeCreateSpecValues } from '../../src/tools/xml/createSpecValues';
import { foldJsonTableSource } from '../../src/tools/xml/createListSpecs';
import { unwrittenCreateKeys, unwrittenKeysNote } from '../../src/tools/write/createKeyAccounting';
import { XmlTemplateGenerator } from '../../src/tools/xml/xmlTemplateGenerator';

const norm = (type: string, properties: Record<string, unknown>) => normalizeCreateSpecValues(type, properties) as { properties: any; refusal?: string };

/** Object type → what else it needs, and its lists. */
const LISTS: Array<[string, Record<string, unknown>, string[]]> = [
  ['table', {}, ['fields', 'fieldGroups', 'indexes', 'relations', 'methods']],
  ['table-extension', {}, ['fields', 'fieldGroups', 'fieldGroupExtensions', 'indexes', 'relations', 'methods']],
  ['enum', {}, ['enumValues', 'values']], ['enum-extension', {}, ['enumValues', 'values']],
  ['map', { mappingTable: 'CustTable' }, ['fields', 'mappings']],
  ['query', { dataSource: 'CustTable' }, ['fields', 'ranges']], ['view', { query: 'ContosoQuery' }, ['fields']],
  ['data-entity', { primaryTable: 'CustGroup' }, ['fields', 'fieldGroups', 'methods', 'primaryKeyFields']],
  ['data-entity-extension', { dataSource: 'CustGroup' }, ['fields', 'fieldGroupExtensions', 'propertyModifications']],
  ['edt-extension', {}, ['propertyModifications']],
  ['menu-item-display-extension', {}, ['propertyModifications']],
  ['menu-item-action-extension', {}, ['propertyModifications']],
  ['menu-item-output-extension', {}, ['propertyModifications']],
  ['security-policy', {}, ['constrainedTables']],
  ['security-duty', {}, ['privileges']], ['security-role', {}, ['duties', 'privileges']],
  ['security-duty-extension', {}, ['privileges']], ['security-role-extension', {}, ['duties', 'privileges']],
  ['aggregate-measurement', {}, ['measureGroups']],
  ['service', {}, ['operations']], ['service-group', {}, ['services']],
  ['report', {}, ['fields', 'datasets', 'contractParams']],
  ['form', {}, ['gridFields', 'sections']],
];
const CASES = LISTS.flatMap(([type, base, keys]) => keys.map(key => [type, key, base] as const));

describe('the lists of a create', () => {
  it.each(CASES)('%s %s: refuses what is no list', (type, key, base) => {
    for (const value of [{ name: 'A' }, 5, true]) {
      expect(norm(type, { ...base, [key]: value }).refusal, JSON.stringify(value)).toContain(`${key} must be a list like [`);
    }
  });

  it.each(CASES)('%s %s: refuses an entry that names nothing', (type, key, base) => {
    for (const entry of [null, {}, 5, { contoso: 'A' }]) {
      const { properties, refusal } = norm(type, { ...base, [key]: [entry] });
      if (refusal) continue;
      // A query or view leaves the entry to its builder.
      expect(() => XmlTemplateGenerator.generate(type, 'ContosoThing', undefined, properties), JSON.stringify(entry)).toThrow(/names no field/);
    }
  });

  it('names the property, the entry and what is missing', () => {
    expect(norm('enum', { enumValues: 'A,B' }).refusal)
      .toBe('❌ enumValues must be a list like [{name: "..."}], got "A,B". Nothing was written.');
    expect(norm('table', { relations: [{ name: 'CustTable', constraints: [{ field: 'A', relatedField: 'B' }] }] }).refusal).toContain("relations[0] 'CustTable' needs relatedTable");
    expect(norm('table', { fieldGroups: [{ name: 'Overview', fields: { a: 1 } }] }).refusal).toContain("fieldGroups[0] 'Overview': fields must be a list");
    expect(norm('table', { methods: [{ name: 'find' }] }).refusal).toContain("methods[0] 'find' needs source");
    expect(norm('edt-extension', { propertyModifications: [{ name: 'Label' }] }).refusal).toContain("'Label' needs value");
    expect(norm('aggregate-measurement', { measureGroups: [{ name: 'G', table: 'CustTrans', measures: [{ name: 'M' }] }] }).refusal)
      .toContain("measures[0] 'M' needs field");
    expect(norm('table', { fields: 'x'.repeat(5000) }).refusal!.length).toBeLessThan(250);
  });

  it('converts what can only mean one thing', () => {
    expect(norm('enum', { enumValues: ['A', { name: 'B', value: 5 }] }).properties.enumValues).toEqual([{ name: 'A' }, { name: 'B', value: 5 }]);
    expect(norm('table', { fields: '[{"name":"A","edt":"Name"}]' }).properties.fields).toEqual([{ name: 'A', edt: 'Name' }]);
    expect(norm('security-role', { duties: 'A, B', privileges: [{ name: 'C' }, 'D', ''] }).properties).toEqual({ duties: ['A', 'B'], privileges: ['C', 'D'] });
    expect(norm('table', { fieldGroups: [{ name: 'G', fields: [{ fieldName: 'A' }, 'B'] }] }).properties.fieldGroups[0].fields).toEqual(['A', 'B']);
    expect(norm('table', { indexes: [{ name: 'I', fields: 'A,B' }] }).properties.indexes[0].fields).toEqual(['A', 'B']);
    expect(norm('security-policy', { constrainedTables: ['CustTrans'] }).properties.constrainedTables).toEqual([{ name: 'CustTrans' }]);
    expect(norm('data-entity', { methods: [{ name: 'postLoad', sourceCode: 'x' }] }).properties.methods).toEqual([{ name: 'postLoad', source: 'x' }]);
  });

  it.each([
    ['security-duty', { privileges: '{"name":"A"}' }, 'privileges must be a list'],
    ['security-duty', { privileges: ['A,B'] }, 'privileges[0] = "A,B" is not one name'],
    ['enum', { enumValues: ['A=1'] }, 'is not one name'],
    ['enum', { enumValues: [{ name: 'A B' }] }, 'is not one name'],
    ['table-extension', { fieldGroupExtensions: [{ name: 'Overview', fields: ['A B'] }] }, 'is not one name'],
    ['table-extension', { relations: [{ name: 'R', relatedTable: 'CustTable' }] }, "relations[0] 'R' needs constraints"],
    ['table', { relations: [{ name: 'R', relatedTable: 'CustTable', constraints: [] }] }, 'constraints is empty'],
    ['table', { indexes: [{ name: 'Idx' }] }, "indexes[0] 'Idx' needs fields"],
    ['data-entity-extension', { fieldGroupExtensions: [{ name: 'G', fields: [] }] }, 'fields is empty'],
    ['form', { sections: [{ name: 'S' }] }, "sections[0] 'S' needs caption"],
    ['edt-extension', { propertyModifications: [{ name: 'Label', value: '' }] }, 'value is empty'],
    ['report', { datasets: [] }, 'datasets is empty'],
    ['view', { fields: ['A'], dataSource: 'CustTable' }, 'fields has no effect without query'],
  ])('%s %j: refused', (type, properties, text) => {
    expect(norm(type, properties as any).refusal).toContain(text);
  });

  it('keeps a blank value that clears a property of the base entity, and a workflow element given alone', () => {
    expect(norm('data-entity-extension', { propertyModifications: [{ name: 'Label', value: '' }] }).refusal).toBeUndefined();
    expect(norm('workflow-type', { supportedElements: { elementName: 'A' } }).properties.supportedElements).toEqual([{ elementName: 'A' }]);
    expect(norm('workflow-type', { supportedElements: 'A,B' }).properties.supportedElements).toEqual(['A', 'B']);
    expect(norm('workflow-type', { supportedElements: '["A"]' }).properties.supportedElements).toEqual(['A']);
  });

  it('leaves a right call and an empty list alone, and does not change the input', () => {
    const properties = {
      fields: [{ name: 'A', edt: 'Name' }], indexes: [{ name: 'AIdx', fields: ['A'] }], fieldGroups: [],
      relations: [{ name: 'CustTable', relatedTable: 'CustTable', constraints: [{ field: 'A', relatedField: 'AccountNum' }] }],
    };
    const before = structuredClone(properties);
    const out = norm('table', properties);
    expect(out.refusal).toBeUndefined();
    expect(out.properties.fields).toEqual(before.fields);
    expect(out.properties.fieldGroups).toEqual([]);
    expect(properties).toEqual(before);
  });

  it.each([
    ['map', { fields: [{ name: 'A' }], mappings: [{ mapField: 'A', mapFieldTo: 'B' }] }, 'mappings has no effect without mappingTable'],
    ['query', { ranges: [{ field: 'AccountNum' }] }, 'ranges has no effect without dataSource'],
    ['view', { fields: ['AccountNum'] }, 'fields has no effect without query'],
    ['data-entity-extension', { fields: [{ name: 'A' }] }, "field 'A' needs dataSource"],
  ])('%s: refuses a list that depends on a property not given', (type, properties, text) => {
    expect(norm(type, properties).refusal).toContain(text);
  });
});

describe('a table described as JSON in sourceCode', () => {
  it('becomes properties, which win', () => {
    const args = { objectType: 'table', sourceCode: '{"label":"@SYS1","fields":[{"name":"A"}]}', properties: { label: '@SYS2' } };
    expect(foldJsonTableSource(args)).toEqual({ objectType: 'table', sourceCode: undefined, properties: { label: '@SYS2', fields: [{ name: 'A' }] } });
  });

  it('is not emptied by a blank property, and properties sent as text stay for the schema', () => {
    const sourceCode = '{"fields":[{"name":"A"}]}';
    for (const fields of [[], null]) {
      expect((foldJsonTableSource({ objectType: 'table', sourceCode, properties: { fields } }) as any).properties.fields).toEqual([{ name: 'A' }]);
    }
    const text = { objectType: 'table', sourceCode, properties: '{"label":"@SYS1"}' };
    expect(foldJsonTableSource(text)).toBe(text);
  });

  it('is refused for a type that reads no JSON', () => {
    expect(foldJsonTableSource({ objectType: 'enum', sourceCode: '{"enumValues":[]}' })).toHaveProperty('refusal');
    expect(foldJsonTableSource({ objectType: 'table', sourceCode: '[{"name":"A"}]' })).toHaveProperty('refusal');
    const attribute = { objectType: 'class-extension', sourceCode: '[ExtensionOf(classStr(CustTableType))]\nfinal class ContosoThing_Extension\n{\n}' };
    expect(foldJsonTableSource(attribute)).toBe(attribute);
    const macro = { objectType: 'macro', sourceCode: '[1]' };
    expect(foldJsonTableSource(macro)).toBe(macro);
  });

  it('is refused when it is no JSON, and X++ is left alone', () => {
    expect(foldJsonTableSource({ objectType: 'table', sourceCode: '{ fields: oops' })).toHaveProperty('refusal');
    const xpp = { objectType: 'table', sourceCode: 'public void insert()\n{\n}' };
    expect(foldJsonTableSource(xpp)).toBe(xpp);
  });
});

describe('a privilege with a grant and nothing to grant on', () => {
  const missed = (properties: Record<string, unknown>) => unwrittenCreateKeys({
    objectType: 'security-privilege', objectName: 'ContosoThing', properties, asked: properties,
    xml: XmlTemplateGenerator.generate('security-privilege', 'ContosoThing', undefined, properties),
  });

  it('says the grant was not written', () => {
    const keys = missed({ label: '@SYS1', accessLevel: 'maintain', objectType: 'MenuItemDisplay' });
    expect(keys).toEqual(['accessLevel', 'objectType']);
    expect(unwrittenKeysNote('security-privilege', keys, '')).toContain('Nothing is granted: accessLevel and objectType has no effect without targetObject or dataEntity');
    expect(missed({ label: '@SYS1', accessLevel: 'maintain', targetObject: 'CustTable' })).toEqual([]);
    expect(missed({ label: '@SYS1', accessLevel: 'read', dataEntity: 'CustCustomerGroupEntity' })).toEqual([]);
  });
});
