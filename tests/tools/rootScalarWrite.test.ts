/**
 * H-055: properties the metamodel has and neither writer served.
 * H-073: elements placed where the platform's reader drops a sibling of theirs.
 * H-074: a table property written onto the table's field.
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { directXmlModifyProperty, setRootScalar } from '../../src/tools/write/directXmlWriters';
import { applyNestedCreateValues } from '../../src/tools/xml/createNestedValues';
import { reconcileTableCreateProperties } from '../../src/tools/xml/createTablePropertyHonesty';
import { applyMenuItemBpDefaults } from '../../src/tools/xml/menuItemBpDefaults';
import { unwrittenCreateKeys } from '../../src/tools/write/createKeyAccounting';
import { normalizeCreateLists } from '../../src/tools/xml/createListSpecs';
import { extensionPropertyName } from '../../src/tools/xml/extensionPropertyName';
import { XmlTemplateGenerator } from '../../src/tools/xml/xmlTemplateGenerator';
import { bridgeHasSetter, bridgeSetsProperty, upsertRootScalar } from '../../src/tools/xml/rootScalarWrite';
import { rootElementOrder } from '../../src/utils/rootElementOrder';
import { scanXmlLeaves } from '../../src/utils/xmlScan';

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(join(os.tmpdir(), 'root-scalar-')); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const make = (type: string, properties: Record<string, unknown> = {}) =>
  XmlTemplateGenerator.generate(type, 'ContosoThing', undefined, properties);
const top = (xml: string) => Object.fromEntries(scanXmlLeaves(xml).filter(l => l.depth === 1).map(l => [l.name, l.text]));
/** The positions of the top-level elements in the metamodel's order, which must only rise. */
function expectOrdered(xml: string, root: string) {
  const ranks = scanXmlLeaves(xml).filter(l => l.depth === 1).map(l => rootElementOrder(root)!.indexOf(l.name));
  expect(ranks).not.toContain(-1);
  expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
}
async function modify(xml: string, property: string, value: string) {
  const file = join(dir, 'x.xml');
  fs.writeFileSync(file, xml);
  const reply = await directXmlModifyProperty(file, property, value, 'the bridge refused');
  return { reply, xml: fs.readFileSync(file, 'utf8') };
}

const CASES: Array<[string, string, Record<string, unknown>, string, string, string]> = [
  ['query', 'AxQuerySimple', {}, 'userUpdate', 'No', 'UserUpdate'],
  ['enum', 'AxEnum', { enumValues: [{ name: 'A' }] }, 'style', 'RadioButton', 'Style'],
  ['enum', 'AxEnum', { enumValues: [{ name: 'A' }] }, 'displayLength', '12', 'DisplayLength'],
  ['enum', 'AxEnum', { enumValues: [{ name: 'A' }] }, 'helpText', '@SYS1', 'Help'],
  ['view', 'AxView', {}, 'validTimeStateEnabled', 'Yes', 'ValidTimeStateEnabled'],
  ['view', 'AxView', {}, 'configurationKey', 'ContosoKey', 'ConfigurationKey'],
  ['map', 'AxMap', {}, 'tableGroup', 'Main', 'TableGroup'],
  ['edt', 'AxEdtString', { edtType: 'String' }, 'configurationKey', 'ContosoKey', 'ConfigurationKey'],
  ['edt', 'AxEdtReal', { edtType: 'Real' }, 'noOfDecimals', '4', 'NoOfDecimals'],
];

describe.each(CASES)('%s (%s) %j: %s=%s', (type, root, properties, key, value, element) => {
  it('modify-property writes it, in metamodel order', async () => {
    const { reply, xml } = await modify(make(type, properties), key, value);
    expect(reply?.success, reply?.message).toBe(true);
    expect(top(xml)[element]).toBe(value);
    expectOrdered(xml, root);
  });

  it('create writes it, and says nothing about it', () => {
    const all = { ...properties, [key]: value };
    const { xml, note } = applyNestedCreateValues(make(type, all), type, all);
    expect(top(xml)[element]).toBe(value);
    expect(note).toBe('');
    expectOrdered(xml, root);
  });
});

describe('upsertRootScalar', () => {
  it('removes an element that is set back to its default, and refuses a value the property does not have', () => {
    const set = upsertRootScalar(make('enum'), 'Style', 'RadioButton');
    expect(upsertRootScalar((set as any).xml, 'Style', 'ComboBox')).toMatchObject({ ok: true, changed: true, xml: make('enum') });
    expect(upsertRootScalar(make('enum'), 'Style', 'Fancy')).toMatchObject({ ok: false, error: expect.stringContaining('RadioButton') });
  });

  it('keeps CRLF and escapes the value', () => {
    const r: any = upsertRootScalar(make('query').replace(/\r?\n/g, '\r\n'), 'Description', 'a < b & c');
    expect(r.xml).toContain('<Description>a &lt; b &amp; c</Description>\r\n');
    expect(r.xml.replace(/\r\n/g, '')).not.toContain('\n');
  });
});

describe('a property of a table', () => {
  const table = (own: string, field = '') =>
    `<AxTable xmlns:i="http://www.w3.org/2001/XMLSchema-instance">\n\t<Name>ContosoThing</Name>\n\t<SourceCode>\n\t\t<Methods />\n\t</SourceCode>\n${own}` +
    `\t<Fields>\n\t\t<AxTableField xmlns=""\n\t\t\ti:type="AxTableFieldString">\n\t\t\t<Name>A</Name>\n${field}\t\t</AxTableField>\n\t</Fields>\n</AxTable>\n`;

  it('is not written onto a field that has one of the same name (H-074)', async () => {
    const field = '\t\t\t<Visible>No</Visible>\n';
    const { reply, xml } = await modify(table('', field), 'Visible', 'No');
    expect(reply?.success).toBe(true);
    expect(top(xml).Visible).toBe('No');
    const back = await modify(table('', field), 'Visible', 'Yes');
    expect(back.xml).toContain(field);
  });

  it('goes where the reader takes it without losing another (H-073)', async () => {
    const own = '\t<CacheLookup>Found</CacheLookup>\n\t<ModifiedBy>Yes</ModifiedBy>\n\t<ModifiedDateTime>Yes</ModifiedDateTime>\n';
    for (const [property, value] of [['Modules', 'Retail'], ['Visible', 'No'], ['SingularLabel', '@SYS1']]) {
      const { xml } = await modify(table(own), property, value);
      expect(top(xml)[property]).toBe(value);
      expectOrdered(xml, 'AxTable');
    }
  });

  it.each(['Mandatory', 'Name'])('is not looked for among the fields when the table has no %s of that kind', async property => {
    const before = table('', '\t\t\t<Mandatory>No</Mandatory>\n');
    const { reply, xml } = await modify(before, property, 'Yes');
    expect(reply).toMatchObject({ success: false, message: expect.stringContaining(property === 'Name' ? 'rename-object' : 'CacheLookup') });
    expect(xml).toBe(before);
  });

  it('is escaped when a create adds it', () => {
    const r = reconcileTableCreateProperties(table(''), { singularLabel: 'P & L <x>', occEnabled: false });
    expect(r.xml).toContain('<SingularLabel>P &amp; L &lt;x&gt;</SingularLabel>');
    expect(top(r.xml).OccEnabled).toBe('No');
    expect(r.unhonoured).toEqual([]);
  });

  it('that does not exist is refused with the ones that do', async () => {
    const before = table('');
    const { reply, xml } = await modify(before, 'ContosoTypo', 'x');
    expect(reply).toMatchObject({ success: false, message: expect.stringContaining('CacheLookup') });
    expect(xml).toBe(before);
  });
});

describe('a privilege created with a list of entry points', () => {
  const privilege = (properties: Record<string, unknown>) => XmlTemplateGenerator.generate('security-privilege', 'ContosoRentView', undefined, properties);

  it('gets each of them, with its own or the privilege\'s access level', () => {
    const xml = privilege({
      label: '@SYS1', targetObject: 'ContosoRentMain', accessLevel: 'maintain',
      entryPoints: [{ objectName: 'ContosoRentList' }, { name: 'Post', objectName: 'ContosoRentPost', objectType: 'MenuItemAction', accessLevel: 'view' }],
    });
    expect([...xml.matchAll(/<ObjectName>(\w+)<\/ObjectName>\s*<ObjectType>(\w+)/g)].map(m => `${m[1]}:${m[2]}`))
      .toEqual(['ContosoRentMain:MenuItemDisplay', 'ContosoRentList:MenuItemDisplay', 'ContosoRentPost:MenuItemAction']);
    expect(xml.match(/<Delete>Allow/g)).toHaveLength(2);
    expect(xml).toContain('<Name>Post</Name>');
  });

  it('is not told that nothing is granted, and passes its objectType on', () => {
    const properties = { label: '@SYS1', objectType: 'MenuItemAction', accessLevel: 'maintain', entryPoints: ['ContosoRentPost'] };
    const xml = privilege(properties);
    expect(xml).toContain('<ObjectType>MenuItemAction</ObjectType>');
    expect(unwrittenCreateKeys({ objectType: 'security-privilege', objectName: 'ContosoRentView', properties, asked: properties, xml })).toEqual([]);
  });

  it.each([
    [{ entryPoints: 'ContosoRentMain' }, /must be a list/],
    [{ entryPoints: [{ name: 'A' }] }, /needs an objectName/],
    [{ entryPoints: [{ objectName: 'A', objectType: 'Form' }] }, /objectType "Form"/],
    [{ entryPoints: [{ objectName: 'A', accessLevel: 'full' }] }, /accessLevel "full"/],
    [{ targetObject: 'A', entryPoints: [{ objectName: 'A' }] }, /two entry points/],
  ])('refuses %j', (properties, why) => {
    expect(() => privilege(properties)).toThrow(why);
  });
});

describe('setRootScalar', () => {
  it('leaves a data source or control property, and what the bridge sets, to their writers', async () => {
    const file = join(dir, 'v.xml');
    fs.writeFileSync(file, make('view'));
    expect(await setRootScalar(file, 'view', 'TableGroup', 'Main', true)).toEqual({ name: 'TableGroup', value: 'Main' });
    expect(await setRootScalar(file, 'view', 'Label', '@SYS1')).toEqual({ name: 'Label', value: '@SYS1' });
    expect(fs.readFileSync(file, 'utf8')).toBe(make('view'));
    expect(await setRootScalar(file, 'view', 'tablegroup', 'main')).toMatchObject({ name: 'TableGroup', value: 'Main', written: { success: true } });
  });
});

describe('an object whose writers disagreed with the metamodel order (H-073)', () => {
  it('an EDT keeps its parent: Extends stands ahead of Label', () => {
    const xml = make('edt', { extends: 'Name', label: '@SYS1', helpText: '@SYS2' });
    expect(top(xml)).toMatchObject({ Extends: 'Name', Label: '@SYS1' });
    expectOrdered(xml, 'AxEdtString');
  });

  it('an action item has StateMachine behind SubscriberAccessLevel', () => {
    const properties = { label: '@SYS1', object: 'ContosoRent', objectType: 'Class', stateMachine: 'Claim', stateMachineDataSource: 'ContosoRent' };
    const { xml } = applyNestedCreateValues(make('menu-item-action', properties), 'menu-item-action', properties);
    const done = applyMenuItemBpDefaults(xml, properties).xml;
    expect(done.indexOf('<SubscriberAccessLevel>')).toBeGreaterThan(0);
    expect(done.indexOf('<StateMachine>')).toBeGreaterThan(done.indexOf('<SubscriberAccessLevel>'));
  });
});

describe('a property of an extension\'s base object (H-077)', () => {
  // Live before: "ContosoBogus", "Fields.Name.Mandatory" and "Grid/Visible" were stored as
  // property names, reported as a success, and xppc built them without a word.
  it.each([
    ['table-extension', 'createdby', 'CreatedBy'],
    ['table-extension', 'relations/CustTable/relationshiptype', 'Relations.CustTable.RelationshipType'],
    ['form-extension', 'Design.Caption', 'Caption'],
    ['form-extension', 'useCaptionFromMenuItem', 'UseCaptionFromMenuItem'],
    ['enum-extension', 'helpText', 'Help'],
    ['edt-extension', 'noOfDecimals', 'NoOfDecimals'],
  ])('%s: %s is %s', (type, path, name) => {
    expect(extensionPropertyName(type, path)).toMatchObject({ name });
  });

  it.each([
    ['table-extension', 'ContosoBogus', 'CreatedBy'],
    ['table-extension', 'Fields.Name.Mandatory', 'add-field-modification'],
    ['table-extension', 'Relations.CustTable.Bogus', 'RelationshipType'],
    ['form-extension', 'A.Grid.Visible', 'controlName'],
    ['form-extension', 'Design.Controls.Visible', 'controlName'],
    ['enum-extension', 'EnumValues.A.Label', 'modify-enum-value'],
    ['edt-extension', 'TableGroup', 'StringSize'],
  ])('%s: %s is refused, naming %s', (type, path, hint) => {
    expect(extensionPropertyName(type, path)).toMatchObject({ refusal: expect.stringContaining(hint) });
  });

  it('is checked in the propertyModifications of a create, too', () => {
    const problems: string[] = [];
    const given = { propertyModifications: [{ name: 'helptext', value: '@SYS1' }] };
    expect(normalizeCreateLists('menu-item-display-extension', given, problems)).toEqual({ propertyModifications: [{ name: 'HelpText', value: '@SYS1' }] });
    expect(problems).toEqual([]);
    for (const type of ['edt-extension', 'menu-item-action-extension', 'data-entity-extension']) {
      normalizeCreateLists(type, { propertyModifications: [{ name: 'ContosoBogus', value: 'x' }] }, problems);
    }
    expect(problems).toHaveLength(3);
    expect(problems[0]).toContain("'ContosoBogus' is not a property of");
  });

  it('leaves a control of a form, and an object that is no extension, to their writers', () => {
    for (const path of ['Grid.Visible', 'Grid/Visible', 'Design.Controls.Grid.Visible']) expect(extensionPropertyName('form-extension', path)).toBeUndefined();
    expect(extensionPropertyName('table', 'ContosoBogus')).toBeUndefined();
  });

  it('has its value checked, also in a relation and on a form\'s own design', async () => {
    const file = join(dir, 'f.xml');
    fs.writeFileSync(file, '<AxFormExtension>\n\t<Name>CustGroup.ContosoExt</Name>\n</AxFormExtension>\n');
    expect(await setRootScalar(file, 'form-extension', 'visible', 'true')).toEqual({ name: 'Visible', value: 'Yes' });
    expect(await setRootScalar(file, 'form-extension', 'Visible', 'banana')).toMatchObject({ refusal: expect.stringContaining('Yes or No') });
    fs.writeFileSync(file, '<AxTableExtension>\n\t<Name>CustGroup.ContosoExt</Name>\n</AxTableExtension>\n');
    expect(await setRootScalar(file, 'table-extension', 'Relations.R.Cardinality', 'banana')).toMatchObject({ refusal: expect.stringContaining('ZeroMore') });
    const form = '<AxForm>\n\t<Name>ContosoF</Name>\n\t<Design>\n\t\t<Controls xmlns="" />\n\t</Design>\n</AxForm>\n';
    expect((await modify(form, 'caption', '@SYS1')).xml).toContain('<Caption xmlns="">@SYS1</Caption>');
    expect((await modify(form, 'WindowType', 'banana')).reply).toMatchObject({ success: false, message: expect.stringContaining('Standard') });
  });

  it('is settled before the bridge, with the name and value spelled as the metamodel does', async () => {
    const file = join(dir, 'e.xml');
    fs.writeFileSync(file, '<AxTableExtension>\n\t<Name>CustGroup.ContosoExt</Name>\n\t<PropertyModifications />\n</AxTableExtension>\n');
    expect(await setRootScalar(file, 'table-extension', 'createdby', 'true')).toEqual({ name: 'CreatedBy', value: 'Yes' });
    expect(await setRootScalar(file, 'table-extension', 'ContosoBogus', 'true')).toMatchObject({ refusal: expect.stringContaining('Nothing was written') });
  });
});

describe('bridgeSetsProperty', () => {
  const source = fs.readFileSync(join(__dirname, '../../bridge/D365MetadataBridge/Services/MetadataWriteService.cs'), 'utf8');
  // Cases that set nothing (imagelocation) or name a property the metamodel does not have.
  const NOT_SERVED = ['imagelocation', 'maintainuserauthorization'];

  it.each([
    ['table', 'SetAxTableProperty'], ['enum', 'SetAxEnumProperty'], ['edt', 'SetAxEdtProperty'], ['query', 'SetAxQueryProperty'],
    ['view', 'SetAxViewProperty'], ['data-entity', 'SetAxDataEntityViewProperty'], ['menu-item-display', 'SetAxMenuItemProperty'],
  ])('knows every case the bridge has for a %s', (objectType, method) => {
    const body = source.slice(source.indexOf(`bool ${method}(`)).split(/\r?\n {8}}\r?\n/)[0];
    const cases = [...body.matchAll(/case "(\w+)"/g)].map(m => m[1]).filter(c => !NOT_SERVED.includes(c));
    expect(cases.length).toBeGreaterThan(1);
    expect(cases.filter(c => !bridgeSetsProperty(objectType, c))).toEqual([]);
    expect(bridgeSetsProperty(objectType, 'contosoTypo')).toBe(false);
  });
});

/** The writer saves CRLF, like Visual Studio; the expectations below are easier to read without. */
async function edited(xml: string, property: string, value: string) {
  const r = await modify(xml, property, value);
  return { ...r, xml: r.xml.replace(/\r\n/g, '\n') };
}

describe('a property the file does not state yet (H-079)', () => {
  const RELATION = '<AxTable>\n\t<Name>T</Name>\n\t<Relations>\n\t\t<AxTableRelation xmlns=""\n\t\t\ti:type="AxTableRelationForeignKey">\n\t\t\t<Name>R</Name>\n\t\t\t<RelatedTable>CustTable</RelatedTable>\n\t\t\t<Constraints />\n\t\t</AxTableRelation>\n\t</Relations>\n</AxTable>\n';

  it('goes into the member in metamodel order, its value checked', async () => {
    const { reply, xml } = await edited(RELATION, 'Relations.R.validate', 'false');
    expect(reply).toMatchObject({ success: true, message: expect.stringContaining("'Relations.R.Validate' set") });
    expect(xml).toContain('<RelatedTable>CustTable</RelatedTable>\n\t\t\t<Validate>No</Validate>\n\t\t\t<Constraints />');
    expect((await edited(RELATION, 'Relations.R.OnDelete', 'banana')).reply).toMatchObject({ success: false, message: expect.stringContaining('CascadeRestricted') });
    expect((await edited(RELATION, 'Relations.R.Index', 'AccountIdx')).xml).toContain('<Constraints />\n\t\t\t<Index>AccountIdx</Index>');
  });

  it('is not written when it is the default, which the platform leaves out', async () => {
    const { reply, xml } = await edited(RELATION, 'Relations.R.Validate', 'Yes');
    expect(reply).toMatchObject({ success: true, message: expect.stringContaining('ℹ️') });
    expect(xml).toBe(RELATION);
  });

  it('a form design takes any property of it, in order', async () => {
    const form = '<AxForm>\n\t<Name>F</Name>\n\t<Design>\n\t\t<Caption xmlns="">@SYS1</Caption>\n\t\t<ColumnsMode xmlns="">Fill</ColumnsMode>\n\t\t<Controls xmlns="" />\n\t</Design>\n</AxForm>\n';
    expect((await edited(form, 'hideToolbar', 'true')).xml).toContain('Fill</ColumnsMode>\n\t\t<HideToolbar xmlns="">Yes</HideToolbar>\n\t\t<Controls');
    // Ordinal order, which is the platform's: ColumnSpace, Columns, ColumnsMode.
    expect((await edited(form, 'ColumnSpace', '2')).xml).toContain('<ColumnSpace xmlns="">2</ColumnSpace>\n\t\t<ColumnsMode');
  });
});

describe('an extension the bridge has no writer for (H-022)', () => {
  const ENTITY = `<AxDataEntityViewExtension>\n\t<Name>E.ContosoExt</Name>\n\t<Fields>\n\t\t<AxDataEntityViewField>\n\t\t\t<Name>A</Name>\n\t\t\t<Label>@SYS1</Label>\n\t\t</AxDataEntityViewField>\n\t</Fields>\n\t<Mappings />\n\t<PropertyModifications />\n\t<Relations />\n</AxDataEntityViewExtension>`;
  const record = (name: string, value: string) => `\t\t<AxPropertyModification>\n\t\t\t<Name>${name}</Name>\n\t\t\t<Value>${value}</Value>\n\t\t</AxPropertyModification>\n`;

  it('records the change and leaves the label of its field alone', async () => {
    const first = await edited(ENTITY, 'Label', 'A & B');
    expect(first.reply?.success).toBe(true);
    expect(first.xml).toBe(ENTITY.replace('\t<PropertyModifications />\n', `\t<PropertyModifications>\n${record('Label', 'A &amp; B')}\t</PropertyModifications>\n`));
    const second = await edited(first.xml, 'IsPublic', 'No');
    expect(second.xml).toContain(`${record('Label', 'A &amp; B')}${record('IsPublic', 'No')}\t</PropertyModifications>`);
    const third = await edited(second.xml, 'Label', '@SYS2');
    expect(third.xml).toBe(second.xml.replace('A &amp; B', '@SYS2'));
    expect((await edited(third.xml, 'Label', '@SYS2')).reply?.message).toContain('ℹ️');
    expect((await edited((await edited(third.xml, 'Label', '')).xml, 'IsPublic', '')).xml).toBe(ENTITY);
  });

  it('puts the list where the platform reads it when there is none', async () => {
    const { xml } = await edited(ENTITY.replace('\t<PropertyModifications />\n', ''), 'Label', '@SYS2');
    expect(xml).toContain('\t</PropertyModifications>\n\t<Relations />');
    // Its root has a default namespace: a record that does not reset it is dropped by the reader without a word.
    const menu = await edited('<AxMenuItemDisplayExtension xmlns="Microsoft.Dynamics.AX.Metadata.V1">\n\t<Name>M.ContosoExt</Name>\n</AxMenuItemDisplayExtension>\n', 'Label', '@SYS2');
    expect(menu.xml).toContain('<AxPropertyModification xmlns="">\n\t\t\t<Name>Label</Name>\n\t\t\t<Value>@SYS2</Value>');
  });
});

describe('which writes the bridge is asked for (H-080)', () => {
  it.each([
    ['table', 'Label', true], ['table', 'Fields.A.Label', false], ['table-extension', 'Relations.R.Cardinality', true],
    ['form', 'Caption', false], ['data-entity-extension', 'Label', false], ['menu-item-display-extension', 'Label', false],
    ['edt-extension', 'Label', true], ['class', 'x', false],
  ])('%s %s: %s', (type, path, asked) => {
    expect(bridgeHasSetter(type, path)).toBe(asked);
  });

  it('a class says what can be set', async () => {
    expect((await modify('<AxClass>\n\t<Name>C</Name>\n</AxClass>\n', 'Label', 'x')).reply).toMatchObject({ success: false, message: expect.stringContaining('Extends, Implements, Abstract and Final') });
  });

  it('a path is not judged by a property of the object with the same name', async () => {
    const file = join(dir, 't.xml');
    fs.writeFileSync(file, '<AxTable>\n\t<Name>T</Name>\n</AxTable>\n');
    expect(await setRootScalar(file, 'table', 'Fields.A.Visible', 'banana')).toEqual({ name: 'Fields.A.Visible', value: 'banana' });
  });
});

describe('an index asked to be unique', () => {
  const note = (index: Record<string, unknown>) =>
    applyNestedCreateValues('<AxTable>\n\t<Name>ContosoRent</Name>\n</AxTable>', 'table', { indexes: [{ name: 'RentIdx', fields: ['RentId'], ...index }] }).note;

  it('is not reported as left out: an index is unique unless it allows duplicates', () => {
    expect(note({ unique: true })).toBe('');
  });

  it('is reported when the file says something else', () => {
    expect(note({ unique: false })).toContain("indexes 'RentIdx': unique");
    expect(note({ unique: true, allowDuplicates: true })).toContain("indexes 'RentIdx': unique");
  });
});
