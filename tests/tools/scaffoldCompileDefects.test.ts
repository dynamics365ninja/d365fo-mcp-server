/**
 * Scaffold output that the platform PatternAnalyzer accepted and xppc then refused, and a
 * query writer that turned a field name given as a string into `<Name>undefined</Name>`.
 */
import { describe, expect, it } from 'vitest';
import { injectMethodStubs, methodStubsForPattern } from '../../src/knowledge/formPatterns/methodStubs';
import { buildAxQueryXml, buildAxViewXml } from '../../src/tools/xml/queryViewXml';
import { controlForTableField, type FieldControlMap } from '../../src/utils/fieldControlTypes';
import { FormPatternTemplates } from '../../src/utils/formPatternTemplates';

const TYPES: FieldControlMap = new Map([
  ['dueon', controlForTableField('AxTableFieldDate')],
  ['total', controlForTableField('AxTableFieldReal')],
]);

const build = (pattern: 'Dialog' | 'ListPage' | 'Lookup' | 'DetailsTransaction', extra: object = {}) =>
  FormPatternTemplates.build(pattern, {
    formName: 'ContosoForm',
    dsName: 'ContosoHeader',
    dsTable: 'ContosoHeader',
    gridFields: ['HeaderId', 'DueOn', 'Total'],
    fieldTypes: TYPES,
    ...extra,
  });

/** The control element carrying this <Name>. */
const control = (xml: string, name: string): string =>
  xml.split('<AxFormControl ').find(part => part.includes(`<Name>${name}</Name>`)) ?? '';

describe('scaffold controls follow the field type', () => {
  it.each([
    ['Dialog', ''],
    ['ListPage', 'Grid_'],
    ['Lookup', 'Grid_'],
  ] as const)('%s', (pattern, prefix) => {
    const xml = build(pattern);
    expect(control(xml, `${prefix}HeaderId`)).toContain('i:type="AxFormStringControl"');
    expect(control(xml, `${prefix}DueOn`)).toContain('i:type="AxFormDateControl"');
    expect(control(xml, `${prefix}Total`)).toContain('i:type="AxFormRealControl"');
    expect(control(xml, `${prefix}Total`)).toContain('<Type>Real</Type>');
  });

  it('a Dialog with no data source keeps unbound string controls', () => {
    const xml = build('Dialog', { dsName: undefined, dsTable: undefined });
    expect(control(xml, 'DueOn')).toContain('i:type="AxFormStringControl"');
    expect(control(xml, 'DueOn')).not.toContain('<DataField>');
  });

  it('DetailsTransaction binds the String title control to a string field only', () => {
    expect(control(build('DetailsTransaction', { titleField: 'HeaderId' }), 'HeaderTitle'))
      .toContain('<DataField>HeaderId</DataField>');
    const dated = control(build('DetailsTransaction', { titleField: 'DueOn' }), 'HeaderTitle');
    expect(dated).toContain('i:type="AxFormStringControl"');
    expect(dated).not.toContain('<DataField>');
  });
});

describe('Lookup method stubs', () => {
  it('puts executeQuery on the data source, not on the form', () => {
    const stubs = methodStubsForPattern('Lookup', 'ContosoHeader');
    expect(stubs.formMethods.map(s => s.name)).toEqual(['init']);
    expect(stubs.dataSourceMethods.map(s => s.name)).toEqual(['executeQuery']);

    const { xml } = injectMethodStubs(build('Lookup'), stubs, 'ContosoHeader');
    const formMethods = xml.slice(xml.indexOf('<Methods xmlns="">'), xml.indexOf('<DataSources'));
    expect(formMethods).not.toContain('<Name>executeQuery</Name>');
    expect(xml).toMatch(/<DataSource>\s*<Name>ContosoHeader<\/Name>\s*<Methods>\s*<Method>\s*<Name>executeQuery<\/Name>/);
    expect(xml).toContain('this.queryBuildDataSource()');
  });
});

describe('query and view fields given as strings', () => {
  it('writes a query field and range from a plain name', () => {
    const xml = buildAxQueryXml('ContosoQuery', {
      dataSource: 'CustTable',
      fields: ['AccountNum'],
      ranges: ['CustGroup'],
    });
    expect(xml).toContain('<Name>AccountNum</Name>');
    expect(xml).toContain('<Field>AccountNum</Field>');
    expect(xml).toContain('<Field>CustGroup</Field>');
    expect(xml).not.toContain('undefined');
  });

  it('writes a view field from a plain name or a dataField alone', () => {
    const xml = buildAxViewXml('ContosoView', {
      query: 'ContosoQuery',
      fields: ['AccountNum', { dataField: 'CustGroup' }],
    });
    expect(xml).toContain('<DataField>AccountNum</DataField>');
    expect(xml).toContain('<Name>CustGroup</Name>');
    expect(xml).not.toContain('undefined');
  });

  it.each([[{}], [{ value: 'All' }], [42], ['AccountNum=1'], [null]])('refuses %j', entry => {
    expect(() => buildAxQueryXml('ContosoQuery', { dataSource: 'CustTable', fields: [entry] }))
      .toThrow('properties.fields[0]');
    expect(() => buildAxQueryXml('ContosoQuery', { dataSource: 'CustTable', ranges: [entry] }))
      .toThrow('properties.ranges[0]');
  });
});
