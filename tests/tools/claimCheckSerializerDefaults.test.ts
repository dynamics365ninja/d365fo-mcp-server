/**
 * The post-write claim check and the values the serializer does not write.
 *
 * `modify-property EntityCategory=Master` on a data entity, and
 * `SupportsSetBasedSqlOperations=false`, were reported as failed writes after a
 * successful bridge round trip: the serializer omits a property that holds its
 * default (Master, No), and writes NoYes as Yes/No, never true/false. Neither is
 * a lost value. A non-default value that is missing still is.
 */

import { describe, it, expect } from 'vitest';
import { claimedMarkerFor, preserveDroppedProperties, renderClaimCheck } from '../../src/tools/write/preserveMetadataElements';
import { isOmittedDefault, noYesSpelling, rootElementOf } from '../../src/tools/write/serializerOmittedDefaults';

const entity = (props: string): string =>
  '<?xml version="1.0" encoding="utf-8"?>\r\n' +
  '<AxDataEntityView xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V6">\r\n' +
  '\t<Name>ContosoRentEquipmentEntity</Name>\r\n' +
  props +
  '\t<PublicCollectionName>ContosoRentEquipments</PublicCollectionName>\r\n' +
  '\t<Fields>\r\n' +
  '\t\t<AxDataEntityViewField xmlns="" i:type="AxDataEntityViewMappedField">\r\n' +
  '\t\t\t<Name>IsReadOnly</Name>\r\n' +
  '\t\t\t<IsReadOnly>Yes</IsReadOnly>\r\n' +
  '\t\t</AxDataEntityViewField>\r\n' +
  '\t</Fields>\r\n' +
  '</AxDataEntityView>\r\n';

const check = (path: string, value: string, xml: string): string =>
  renderClaimCheck(claimedMarkerFor('modify-property', { propertyPath: path, propertyValue: value }), xml);

describe('claim check: a default the serializer omits is not a failed write', () => {
  it('EntityCategory=Master with no <EntityCategory> element passes', () => {
    expect(check('entityCategory', 'Master', entity('\t<IsPublic>Yes</IsPublic>\r\n'))).toBe('');
    expect(check('EntityCategory', 'master', entity(''))).toBe('');
  });

  it('a NoYes property set to its default (No / false) with no element passes', () => {
    for (const p of ['SupportsSetBasedSqlOperations', 'supportsSetBasedSqlOperations', 'IsPublic', 'DataManagementEnabled']) {
      expect(check(p, 'No', entity(''))).toBe('');
      expect(check(p, 'false', entity(''))).toBe('');
    }
  });

  it('EnableSetBasedSqlOperations=Auto (its default, 99 rather than 0) passes when absent', () => {
    expect(check('EnableSetBasedSqlOperations', 'Auto', entity(''))).toBe('');
  });

  it('a nested element of the same name does not count as the top-level property', () => {
    // The mapped field's <IsReadOnly>Yes</IsReadOnly> is not the entity's IsReadOnly.
    expect(check('IsReadOnly', 'No', entity(''))).toBe('');
  });

  it('true/false is matched against the Yes/No the serializer writes', () => {
    const xml = entity('\t<SupportsSetBasedSqlOperations>Yes</SupportsSetBasedSqlOperations>\r\n');
    expect(check('supportsSetBasedSqlOperations', 'true', xml)).toBe('');
    expect(check('supportsSetBasedSqlOperations', 'Yes', xml)).toBe('');
  });

  it('a table default (CacheLookup=None) passes when absent', () => {
    const table = '<AxTable xmlns:i="http://www.w3.org/2001/XMLSchema-instance">\n\t<Name>ContosoRentTable</Name>\n\t<Label>@ContosoExt:X</Label>\n\t<Fields />\n</AxTable>\n';
    expect(check('CacheLookup', 'None', table)).toBe('');
    expect(check('CacheLookup', 'Found', table)).toMatch(/is NOT in the file/);
  });
});

describe('claim check: a value that really did not land is still reported', () => {
  it('a non-default EntityCategory that is missing fails', () => {
    expect(check('EntityCategory', 'Transaction', entity(''))).toMatch(/"EntityCategory=Transaction" is NOT in the file/);
  });

  it('a default value fails when the element is present with ANOTHER value', () => {
    const xml = entity('\t<EntityCategory>Document</EntityCategory>\r\n');
    expect(check('EntityCategory', 'Master', xml)).toMatch(/is NOT in the file/);
    const ssbso = entity('\t<SupportsSetBasedSqlOperations>Yes</SupportsSetBasedSqlOperations>\r\n');
    expect(check('SupportsSetBasedSqlOperations', 'false', ssbso)).toMatch(/is NOT in the file/);
  });

  it('a non-default NoYes value (Yes / true) that is missing fails', () => {
    expect(check('SupportsSetBasedSqlOperations', 'true', entity(''))).toMatch(/is NOT in the file/);
    expect(check('IsPublic', 'Yes', entity(''))).toMatch(/is NOT in the file/);
  });

  it('a default of one object type is not borrowed by another', () => {
    // SaveDataPerCompany=Yes is an AxTable default; a data entity has no such property.
    // (This used to say Visible, which the metamodel does give AxDataEntityView, default Yes.)
    expect(check('SaveDataPerCompany', 'Yes', entity(''))).toMatch(/is NOT in the file/);
    // A view has no EntityCategory.
    expect(check('EntityCategory', 'Master', '<AxView>\n\t<Name>ContosoView</Name>\n</AxView>\n'))
      .toMatch(/is NOT in the file/);
  });
});

/** A document of `root`, with the subtype attribute an EDT and a query carry. */
const doc = (root: string, props = '', subtype = ''): string =>
  `<?xml version="1.0" encoding="utf-8"?>\r\n<${root} xmlns:i="http://www.w3.org/2001/XMLSchema-instance"` +
  `${subtype ? ` xmlns=""\r\n\ti:type="${subtype}"` : ''}>\r\n\t<Name>ContosoRent</Name>\r\n${props}</${root}>\r\n`;

describe('claim check: the defaults of every type modify-property writes (H-040)', () => {
  const ABSENT: [root: string, subtype: string, property: string, value: string][] = [
    ['AxEnum', '', 'isExtensible', 'false'],
    ['AxEnum', '', 'useEnumValue', 'Yes'],
    ['AxEnum', '', 'useEnumValue', '1'],
    ['AxTable', '', 'createdBy', 'No'],
    ['AxTable', '', 'createdBy', '0'],
    ['AxTable', '', 'modifiedDateTime', 'false'],
    ['AxTable', '', 'createdTransactionId', 'No'],
    ['AxTable', '', 'allowRowVersionChangeTracking', 'No'],
    ['AxTable', '', 'tableGroup', '0'],
    ['AxTable', '', 'primaryIndex', 'SurrogateKey'],
    ['AxQuery', 'AxQuerySimple', 'allowCrossCompany', 'No'],
    ['AxMenuItemDisplay', '', 'objectType', 'Form'],
    ['AxMenuItemAction', '', 'openMode', 'Auto'],
    ['AxEdt', 'AxEdtString', 'stringSize', '10'],
    ['AxEdt', 'AxEdtString', 'stringSize', '010'],
  ];
  it.each(ABSENT)('%s%s %s=%s with no element passes', (root, subtype, property, value) => {
    expect(check(property, value, doc(root, '', subtype))).toBe('');
  });

  const PRESENT: [root: string, property: string, value: string, element: string][] = [
    ['AxTable', 'createdBy', '1', '<CreatedBy>Yes</CreatedBy>'],
    ['AxTable', 'tableGroup', '3', '<TableGroup>Main</TableGroup>'],
    ['AxEnum', 'isExtensible', '1', '<IsExtensible>true</IsExtensible>'],
    ['AxEnum', 'isExtensible', 'Yes', '<IsExtensible>true</IsExtensible>'],
  ];
  it.each(PRESENT)('%s %s=%s finds %s', (root, property, value, element) => {
    expect(check(property, value, doc(root, `\t${element}\r\n`))).toBe('');
  });

  it('still reports the non-default value that is missing, on each of them', () => {
    const LOST: typeof ABSENT = [
      ['AxEnum', '', 'isExtensible', 'true'],
      ['AxEnum', '', 'useEnumValue', 'No'],
      ['AxTable', '', 'createdBy', '1'],
      ['AxTable', '', 'tableGroup', 'Main'],
      ['AxTable', '', 'primaryIndex', 'RentIdx'],
      ['AxQuery', 'AxQuerySimple', 'allowCrossCompany', 'Yes'],
      ['AxMenuItemDisplay', '', 'objectType', 'Class'],
      ['AxEdt', 'AxEdtString', 'stringSize', '20'],
      ['AxEdt', 'AxEdtInt', 'stringSize', '10'],
      ['AxTable', '', 'createdBy', 'maybe'],
    ];
    for (const [root, subtype, property, value] of LOST) {
      expect(check(property, value, doc(root, '', subtype)), `${root} ${property}=${value}`).toMatch(/is NOT in the file/);
    }
  });

  it('a default fails while the old value is still in the file', () => {
    expect(check('createdBy', 'No', doc('AxTable', '\t<CreatedBy>Yes</CreatedBy>\r\n'))).toMatch(/is NOT in the file/);
    expect(check('objectType', 'Form', doc('AxMenuItemDisplay', '\t<ObjectType>Class</ObjectType>\r\n'))).toMatch(/is NOT in the file/);
  });

  it('text the metamodel cannot read is a failed write even though it is in the file', () => {
    const UNREADABLE: [root: string, property: string, value: string][] = [
      ['AxTable', 'TableType', 'RegularTable'],
      ['AxMenuItemDisplay', 'NeedsRecord', 'true'],
      ['AxMenuItemDisplay', 'CopyCallerQuery', 'maybe'],
      ['AxDataEntityView', 'EnableSetBasedSqlOperations', 'Yes'],
    ];
    for (const [root, property, value] of UNREADABLE) {
      expect(check(property, value, doc(root, `\t<${property}>${value}</${property}>\r\n`)), `${property}=${value}`)
        .toMatch(/is NOT in the file/);
    }
  });

  it('an int with leading zeros is the number', () => {
    expect(check('displayLength', '020', doc('AxEdt', '\t<DisplayLength>020</DisplayLength>\r\n', 'AxEdtString'))).toBe('');
  });

  it('a nested element of the same name does not vouch for the object', () => {
    const field = '\t<Fields>\r\n\t\t<AxTableField>\r\n\t\t\t<Visible>No</Visible>\r\n\t\t</AxTableField>\r\n\t</Fields>\r\n';
    expect(check('visible', 'No', doc('AxTable', field))).toMatch(/is NOT in the file/);
  });
});

describe('restore guard: the defaults are those of the document\'s own type', () => {
  it('does not put back an enum\'s <UseEnumValue>Yes</UseEnumValue>', () => {
    const before = doc('AxEnum', '\t<Label>@SYS1</Label>\r\n\t<UseEnumValue>Yes</UseEnumValue>\r\n');
    const after = doc('AxEnum', '\t<Label>@SYS1</Label>\r\n');
    expect(preserveDroppedProperties(before, after, 'add-enum-value').restored).toEqual([]);
  });

  it('still puts back a dropped value that is no default', () => {
    const before = doc('AxEnum', '\t<Label>@SYS1</Label>\r\n\t<UseEnumValue>No</UseEnumValue>\r\n').replace(/\r/g, '');
    const after = doc('AxEnum', '\t<Label>@SYS1</Label>\r\n').replace(/\r/g, '');
    expect(preserveDroppedProperties(before, after, 'add-enum-value').restored).toEqual(['UseEnumValue=No']);
  });
});

describe('serializerOmittedDefaults helpers', () => {
  it('spells NoYes the way the file does', () => {
    expect(noYesSpelling('true')).toBe('Yes');
    expect(noYesSpelling(' FALSE ')).toBe('No');
    expect(noYesSpelling('Yes')).toBe('Yes');
    expect(noYesSpelling('Master')).toBeNull();
  });

  it('reads the root element', () => {
    expect(rootElementOf(entity(''))).toBe('AxDataEntityView');
    expect(rootElementOf('<AxTable>\n</AxTable>')).toBe('AxTable');
    expect(rootElementOf('<Root/>')).toBeNull();
    expect(rootElementOf('\uFEFF<?xml version="1.0"?>\n<!-- <AxEnum> -->\n<AxTable>\n</AxTable>')).toBe('AxTable');
  });

  it('knows the table defaults it shares with the restore guard', () => {
    expect(isOmittedDefault('AxTable', 'SaveDataPerCompany', 'true')).toBe(true);
    expect(isOmittedDefault('AxTable', 'SaveDataPerCompany', 'No')).toBe(false);
    expect(isOmittedDefault(null, 'EntityCategory', 'Master')).toBe(false);
  });
});

describe('rootElementOf', () => {
  it('reads the root behind any prolog', () => {
    const prolog = '\uFEFF<?xml version="1.0"?>\n<!-- <AxEnum> -->\n';
    expect(rootElementOf(`${prolog}<AxTable xmlns="">`)).toBe('AxTable');
    expect(rootElementOf(`${prolog}<AxEdt i:type="AxEdtString">`)).toBe('AxEdtString');
    expect(rootElementOf('<!-- <AxTable> ')).toBeNull();
    expect(rootElementOf('')).toBeNull();
  });

  // One expression for the prolog took minutes on 7 kB of these and blocked the server.
  it.each(['<!--' + '--><!--'.repeat(5000), '<?' + '?><?'.repeat(5000)])('answers at once on an unclosed run', xml => {
    expect(rootElementOf(xml)).toBeNull();
  });
});
