/**
 * Every key of a create's `properties` is in the file or named in the reply (H-051).
 *
 * Live before the fix: query allowCrossCompany, enum style, view validTimeStateEnabled, a
 * table extension's createdBy, a privilege's entryPoints and any misspelled key were dropped
 * under a plain "Created".
 */
import { describe, it, expect } from 'vitest';
import { unwrittenCreateKeys, unwrittenKeysNote, type KeySource } from '../../src/tools/write/createKeyAccounting';
import { XmlTemplateGenerator } from '../../src/tools/xml/xmlTemplateGenerator';

/** What the template writer writes, and what is said about it. */
function missed(objectType: string, properties: Record<string, unknown>, opts: { name?: string; sourceCode?: string; xml?: string; source?: KeySource } = {}) {
  const objectName = opts.name ?? (objectType.endsWith('-extension') ? 'CustGroup.ContosoExt' : 'ContosoThing');
  const xml = opts.xml ?? XmlTemplateGenerator.generate(objectType, objectName, opts.sourceCode, properties);
  return unwrittenCreateKeys({ objectType, objectName, properties, asked: properties, xml, source: opts.source });
}

const fields = [{ name: 'Name', edt: 'Name' }];

describe('a create accounts for every key', () => {
  it.each([
    ['query', { dataSource: 'CustTable', allowCrossCompany: true, userUpdate: 'No' }, ['allowCrossCompany', 'userUpdate']],
    ['enum', { label: '@SYS1', enumValues: [{ name: 'A' }], style: 'RadioButton' }, ['style']],
    ['view', { query: 'CustTable', fields: [{ name: 'AccountNum', dataField: 'AccountNum' }], validTimeStateEnabled: true }, ['validTimeStateEnabled']],
    ['table-extension', { fields, createdBy: true }, ['createdBy']],
    ['map', { label: '@SYS1', fields, tableGroup: 'Main' }, ['tableGroup']],
    ['security-role', { label: '@SYS1', description: '@SYS2', duties: ['CustTableView'] }, ['description']],
    // Its entryPoints stood here until H-055: the builder writes them now (rootScalarWrite.test.ts).
    ['security-privilege', { label: '@SYS1', description: '@SYS2' }, ['description']],
  ])('%s: names the valid properties its template alone drops', (type, properties, expected) => {
    expect(missed(type, properties)).toEqual(expected);
  });

  it.each(['table', 'table-extension', 'enum', 'edt', 'query', 'view', 'map', 'class', 'class-extension', 'menu', 'macro',
    'security-duty', 'security-role', 'service-group', 'configuration-key', 'menu-item-display', 'edt-extension'])(
    '%s: names a misspelled key and a nested Properties block', type => {
      const name = type === 'class-extension' ? 'CustTableContoso_Extension' : undefined;
      const properties = { contosoTypo: 'x', Properties: { label: '@SYS1' }, ...(type === 'service-group' ? { services: ['ContosoService'] } : {}) };
      expect(missed(type, properties, { name })).toEqual(['contosoTypo', 'Properties']);
    });

  it('says nothing for what was written, is the default, or decided the name', () => {
    expect(missed('table', { label: '@SYS1', tableGroup: 'Main', fields, visible: true })).toEqual([]);
    expect(missed('query', { dataSource: 'CustTable', allowCrossCompany: false, title: '@SYS1' })).toEqual([]);
    expect(missed('table-extension', { baseObject: 'CustGroup', fields })).toEqual([]);
    expect(missed('class-extension', { baseClass: 'CustTable', baseObjectType: 'table' }, { name: 'CustTableContoso_Extension' })).toEqual([]);
    expect(missed('security-privilege', { label: '@SYS1', targetObject: 'CustTable', objectType: 'MenuItemDisplay', accessLevel: 'read' })).toEqual([]);
    expect(missed('enum', { label: '', enumValues: [], helpText: undefined })).toEqual([]);
  });

  it('reads the change an extension stores as a name/value pair', () => {
    const xml = `<?xml version="1.0"?>\n<AxTableExtension xmlns:i="x">\n\t<Name>CustGroup.ContosoExt</Name>\n\t<PropertyModifications>\n` +
      `\t\t<AxPropertyModification>\n\t\t\t<Name>CreatedBy</Name>\n\t\t\t<Value>Yes</Value>\n\t\t</AxPropertyModification>\n\t</PropertyModifications>\n</AxTableExtension>`;
    expect(missed('table-extension', { createdBy: true, modifiedBy: true }, { xml })).toEqual(['modifiedBy']);
  });

  it('judges a property the builder read by the file the other writer left', () => {
    const xml = '<?xml version="1.0"?>\r\n<AxEdt xmlns:i="x" i:type="AxEdtString">\r\n\t<Name>ContosoThing</Name>\r\n</AxEdt>';
    expect(missed('edt', { label: '@SYS1' }, { xml })).toEqual(['label']);
  });

  it('takes a class modifier from the X++ header only', () => {
    const sourceCode = '/// final extends RunBase\npublic final class ContosoThing extends RunBase implements BatchRetryable\n{\n}';
    expect(missed('class', { extends: 'RunBase', isFinal: true, implements: ['BatchRetryable'] }, { sourceCode })).toEqual([]);
    expect(missed('class', { extends: 'RunBaseBatch', isAbstract: true }, { sourceCode })).toEqual(['extends', 'isAbstract']);
    expect(missed('class', { isFinal: true }, { sourceCode: '// final\nclass ContosoThing\n{\n}' })).toEqual(['isFinal']);
  });

  it('does not report what was stored under another name or as no element', () => {
    expect(missed('query', { dataSource: 'CustTable', label: '@SYS1' })).toEqual([]);
    expect(missed('menu-item-display', { label: '@SYS1', object: 'CustTable', subscriberAccessLevel: 'None' })).toEqual([]);
    expect(missed('table', { label: 'Purchases & Sales', fields })).toEqual([]);
    expect(missed('query', { dataSource: 'CustTable', name: 'Thing' })).toEqual([]);
  });

  it('reports X++ and a name put inside properties, where nobody reads them', () => {
    expect(missed('class', { sourceCode: 'class ContosoThing {}' })).toEqual(['sourceCode']);
    expect(missed('query', { dataSource: 'CustTable', name: 'ContosoOther' })).toEqual(['name']);
  });

  it('does not take the placeholder of a template for the value', () => {
    expect(missed('security-privilege', { Label: '@SYS1', targetObject: 'CustTable' })).toEqual(['Label']);
  });

  it('reads given XML at any indentation, and compares the value', () => {
    for (const gap of ['\n    ', '']) {
      const xml = `<AxQuery xmlns:i="x" i:type="AxQuerySimple">${gap}<Name>ContosoThing</Name>${gap}<Title>@SYS1</Title></AxQuery>`;
      expect(missed('query', { title: '@SYS1' }, { xml, source: 'xmlContent' })).toEqual([]);
      expect(missed('query', { title: '@SYS2' }, { xml, source: 'xmlContent' })).toEqual(['title']);
    }
  });

  it('a form with no design keys, and an entity with X++, still name a typo', () => {
    expect(missed('form', { dataSource: 'CustTable', contosoTypo: 'x' }, { xml: '<AxForm />' })).toEqual(['contosoTypo']);
    const entity = { primaryTable: 'CustGroup', fields: [{ name: 'CustGroup' }], contosoTypo: 'x' };
    expect(missed('data-entity', { ...entity, sourceCode: 'public class ContosoThing extends common\n{\n}' })).toEqual(['contosoTypo']);
  });

  it('does not report a key the server added itself', () => {
    expect(unwrittenCreateKeys({
      objectType: 'query', objectName: 'ContosoThing', properties: { dataSource: 'CustTable', contosoAdded: 'x' },
      asked: { dataSource: 'CustTable' }, xml: XmlTemplateGenerator.generate('query', 'ContosoThing', undefined, { dataSource: 'CustTable' }),
    })).toEqual([]);
  });
});

describe('unwrittenKeysNote', () => {
  it('leaves out what another warning already names, not what the reply merely mentions', () => {
    const said = '✅ Created edt ContosoThing\nstyle guide\n⚠️ NOT applied — this object type has nowhere to store them: configurationKey';
    const note = unwrittenKeysNote('edt', ['configurationKey', 'style'], said);
    expect(note).toContain('NOT in the file: style.');
    expect(note).not.toContain('configurationKey');
    expect(unwrittenKeysNote('edt', ['configurationKey'], said)).toBe('');
  });

  it('sends a class to its header', () => {
    const note = unwrittenKeysNote('class', ['isFinal', 'sourceCode'], '');
    expect(note).toContain('NOT in the class header: isFinal.');
    expect(note).toContain('NOT in the file: sourceCode.');
    expect(note).toContain('beside `properties`');
  });

  it('is not silenced by prose that happens to contain the key', () => {
    const said = '⚠️ DROPPED — 2 properties were accepted but NOT written:\n   • typoA=x — not known\n' +
      "   • fields 'A': visible\n⚠️ BPErrorLabelIsText: the label is a literal\nIt exists now — do not create it again.";
    expect(unwrittenKeysNote('table', ['typoA', 'Properties', 'visible', 'label', 'again'], said))
      .toContain('NOT in the file: Properties, visible, label, again.');
  });

  it('recognises each list another note uses', () => {
    const said = '⚠️ 2 property key(s) were NOT written — the tile generator does not read: a, b. See more\n⚠️ Not applied: c, d.\n' +
      'Ignored unsupported form properties: e, f. Supported: label/caption, dataSource.\n  ⚠️ g=x: the file has no top-level <G> element';
    expect(unwrittenKeysNote('form', ['a', 'b', 'c', 'd', 'e', 'f', 'g'], said)).toBe('');
  });
});
