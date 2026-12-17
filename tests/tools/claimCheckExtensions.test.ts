/** The claim check after modify-property on an extension, whose changes are name/value pairs. */
import { describe, expect, it } from 'vitest';
import { claimedMarkerFor, renderClaimCheck } from '../../src/tools/write/preserveMetadataElements';

const xml = (root: string, name: string, value: string, extra = '') =>
  `<${root}>\n\t<Name>CustGroup.ContosoExtension</Name>${extra}\n\t<PropertyModifications>\n\t\t<AxPropertyModification>\n` +
  `\t\t\t<Name>${name}</Name>\n\t\t\t<Value>${value}</Value>\n\t\t</AxPropertyModification>\n\t</PropertyModifications>\n</${root}>`;
const check = (objectType: string, path: string, value: string, file: string) =>
  renderClaimCheck(claimedMarkerFor('modify-property', { objectType, propertyPath: path, propertyValue: value }), file);

describe('claim check on an extension', () => {
  it.each([
    ['table-extension', 'AxTableExtension'], ['enum-extension', 'AxEnumExtension'],
    ['edt-extension', 'AxEdtExtension'], ['form-extension', 'AxFormExtension'],
  ])('%s: accepts the written pair, reports a missing or different one', (type, root) => {
    expect(check(type, 'Label', '@SYS21829', xml(root, 'Label', '@SYS21829'))).toBe('');
    expect(check(type, 'Label', '@SYS21829', xml(root, 'Label', '@SYS1'))).toContain('is NOT in the file');
    expect(check(type, 'Label', '@SYS21829', xml(root, 'HelpText', '@SYS21829'))).toContain('is NOT in the file');
  });

  it('accepts Yes for true', () => {
    expect(check('form-extension', 'Visible', 'false', xml('AxFormExtension', 'Visible', 'No'))).toBe('');
  });

  it('a label on a field of the table extension does not stand in for its own', () => {
    expect(check('table-extension', 'Label', '@SYS21829', xml('AxTableExtension', 'HelpText', 'x', '<Label>@SYS21829</Label>')))
      .toContain('is NOT in the file');
  });

  it('a form extension keeps accepting the element on a control of its own', () => {
    expect(check('form-extension', 'Caption', '@SYS21829', '<AxFormExtension><Caption>@SYS21829</Caption></AxFormExtension>')).toBe('');
  });

  it('compares a value with XML characters and CRLF as the file stores it', () => {
    const file = xml('AxTableExtension', 'DeveloperDocumentation', 'A &amp; B &lt;C&gt;\nnext').replace(/\n/g, '\r\n');
    expect(check('table-extension', 'DeveloperDocumentation', 'A & B <C>\r\nnext', file)).toBe('');
    expect(check('table', 'DeveloperDocumentation', 'A & B', '<AxTable><DeveloperDocumentation>A &amp; B</DeveloperDocumentation></AxTable>')).toBe('');
    expect(check('table', 'DeveloperDocumentation', 'A & B', '<AxTable><DeveloperDocumentation>A &amp; C</DeveloperDocumentation></AxTable>')).toContain('is NOT');
  });

  it('SubscriberAccessLevel on an extension is a pair, not child elements', () => {
    expect(check('table-extension', 'SubscriberAccessLevel', 'Read=Allow', xml('AxTableExtension', 'SubscriberAccessLevel', 'Read=Allow'))).toBe('');
  });

  it('a pair on a base field does not stand in for the table (H-027)', () => {
    const onField = '<FieldModifications><AxTableFieldModification><Name>Name</Name><PropertyModifications><AxPropertyModification>' +
      '<Name>Label</Name><Value>@SYS21829</Value></AxPropertyModification></PropertyModifications></AxTableFieldModification></FieldModifications>';
    expect(check('table-extension', 'Label', '@SYS21829', xml('AxTableExtension', 'HelpText', 'x', onField))).toContain('is NOT in the file');
  });

  it('a data source property is the writer\'s to report: a default it removed is not a lost write', () => {
    expect(claimedMarkerFor('modify-property', { objectType: 'form-extension', dataSourceName: 'CustTable', propertyPath: 'AllowEdit', propertyValue: 'Yes' })).toBeNull();
  });
});
