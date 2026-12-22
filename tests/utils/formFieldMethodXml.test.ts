/**
 * addFormDataSourceFieldMethod builds the holders a field method needs in SourceCode
 * (<DataSources xmlns="">, <DataSource>, <Fields>, <Field>, <Methods>) when they are missing,
 * in the order the metadata serializer writes them. Input is LF text (the caller normalizes the file).
 */
import { describe, it, expect } from 'vitest';
import { addFormDataSourceFieldMethod, fieldMethodParts, fieldMethodSourceSpans } from '../../src/utils/formFieldMethodXml';
import { parseNodes } from '../../src/utils/xmlNodeTree';

const form = (sourceDataSources: string) => [
  '<?xml version="1.0" encoding="utf-8"?>',
  '<AxForm xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V6">',
  '\t<Name>ContosoRentDialog</Name>',
  '\t<SourceCode>',
  '\t\t<Methods xmlns="">',
  '\t\t\t<Method>',
  '\t\t\t\t<Name>classDeclaration</Name>',
  '\t\t\t\t<Source><![CDATA[',
  'public class ContosoRentDialog extends FormRun',
  '{',
  '}',
  ']]></Source>',
  '\t\t\t</Method>',
  '\t\t</Methods>',
  ...(sourceDataSources ? [sourceDataSources] : []),
  '\t\t<DataControls xmlns="" />',
  '\t</SourceCode>',
  '\t<DataSources>',
  '\t\t<AxFormDataSource xmlns="">',
  '\t\t\t<Name>ContosoRentHeader</Name>',
  '\t\t\t<Table>ContosoRentHeader</Table>',
  '\t\t\t<Fields />',
  '\t\t</AxFormDataSource>',
  '\t</DataSources>',
  '\t<Design />',
  '</AxForm>',
].join('\n');

const SRC = 'public void modified()\n{\n    super();\n}';
const NAME = 'ContosoRentHeader.RentDate.modified';

function added(xml: string): string {
  const r = addFormDataSourceFieldMethod(xml, NAME, SRC);
  expect(r.kind).toBe('added');
  if (r.kind !== 'added') throw new Error(r.kind);
  expect(parseNodes(r.xml)).not.toBeNull();
  expect(fieldMethodSourceSpans(r.xml, NAME)).toHaveLength(1);
  return r.xml;
}

describe('fieldMethodParts', () => {
  it('splits DataSource.Field.method and nothing else', () => {
    expect(fieldMethodParts(NAME)).toEqual({ ds: 'ContosoRentHeader', field: 'RentDate', method: 'modified' });
    expect(fieldMethodParts('ContosoRentHeader.init')).toBeUndefined();
    expect(fieldMethodParts('a.b.c.d')).toBeUndefined();
  });
});

describe('addFormDataSourceFieldMethod', () => {
  it('creates <DataSources xmlns=""> after the form methods when SourceCode has none', () => {
    const xml = added(form(''));
    expect(xml).toMatch(/<\/Methods>\n\t\t<DataSources xmlns="">\n\t\t\t<DataSource>\n\t\t\t\t<Name>ContosoRentHeader<\/Name>/);
    expect(xml.indexOf('<DataSources xmlns="">')).toBeLessThan(xml.indexOf('<DataControls'));
  });

  it('expands a self-closing <DataSources xmlns="" />', () => {
    const xml = added(form('\t\t<DataSources xmlns="" />'));
    expect(xml).not.toContain('<DataSources xmlns="" />');
    expect(xml).toContain('<DataField>RentDate</DataField>');
  });

  it('adds <Fields> after the data source methods of an existing holder', () => {
    const holder = [
      '\t\t<DataSources xmlns="">',
      '\t\t\t<DataSource>',
      '\t\t\t\t<Name>ContosoRentHeader</Name>',
      '\t\t\t\t<Methods />',
      '\t\t\t</DataSource>',
      '\t\t</DataSources>',
    ].join('\n');
    const xml = added(form(holder));
    expect(xml.indexOf('<Methods />')).toBeLessThan(xml.indexOf('<Fields>'));
  });

  it('refuses a data source the form does not have, naming the ones it has', () => {
    const r = addFormDataSourceFieldMethod(form(''), 'ContosoRentLine.RentDate.modified', SRC);
    expect(r.kind).toBe('refused');
    if (r.kind === 'refused') expect(r.reason).toContain('ContosoRentHeader');
  });

  it('refuses source that would end the CDATA section', () => {
    expect(addFormDataSourceFieldMethod(form(''), NAME, 'x ]]> y').kind).toBe('refused');
  });

  it('says a method that is there already exists', () => {
    expect(addFormDataSourceFieldMethod(added(form('')), NAME, SRC).kind).toBe('exists');
  });
});
