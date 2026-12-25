/**
 * applyNewMemberDefaults: in a table that already existed only the new fields and relations are
 * completed, whatever the layout of the old file.
 */
import { describe, expect, it } from 'vitest';
import { applyNewMemberDefaults } from '../../src/tools/xml/tableBpDefaults';

const field = (name: string) =>
  `\t\t<AxTableField xmlns=""\n\t\t\ti:type="AxTableFieldString">\n\t\t\t<Name>${name}</Name>\n\t\t</AxTableField>\n`;
const relation = (name: string) =>
  `\t\t<AxTableRelation>\n\t\t\t<Name>${name}</Name>\n\t\t\t<RelatedTable>${name}</RelatedTable>\n\t\t\t<Constraints />\n\t\t</AxTableRelation>\n`;
const table = (fields: string[], relations: string[], root = 'AxTable') =>
  `<?xml version="1.0" encoding="utf-8"?>\n<${root} xmlns:i="http://www.w3.org/2001/XMLSchema-instance">\n` +
  `\t<Name>ContosoRentTable</Name>\n\t<FieldGroups>\n\t\t<AxTableFieldGroup>\n\t\t\t<Name>AutoReport</Name>\n\t\t\t<Fields />\n` +
  `\t\t</AxTableFieldGroup>\n\t</FieldGroups>\n\t<Fields>\n${fields.map(field).join('')}\t</Fields>\n` +
  `\t<Relations>\n${relations.map(relation).join('')}\t</Relations>\n</${root}>\n`;

const grouped = (xml: string) => [...xml.matchAll(/<DataField>(\w+)</g)].map(m => m[1]);

describe('new members of an existing table', () => {
  it('a new field in no group joins AutoReport, and a new relation gets its properties', () => {
    const r = applyNewMemberDefaults(table(['Old'], ['CustTable']), table(['Old', 'Note'], ['CustTable', 'VendTable']));
    const [, cust, vend] = r.xml.split('<AxTableRelation>');
    expect(grouped(r.xml)).toEqual(['Note']);
    expect(cust).not.toContain('OnDelete');
    expect(vend).toContain('<OnDelete>Restricted</OnDelete>');
    expect(vend).toContain('<RelationshipType>Association</RelationshipType>');
  });

  it('a new field that is in another group stays there', () => {
    const after = table(['Old', 'Note'], []).replace(
      '\t</FieldGroups>',
      '\t\t<AxTableFieldGroup>\n\t\t\t<Name>Overview</Name>\n\t\t\t<Fields>\n\t\t\t\t<AxTableFieldGroupField>\n' +
        '\t\t\t\t\t<DataField>Note</DataField>\n\t\t\t\t</AxTableFieldGroupField>\n\t\t\t</Fields>\n\t\t</AxTableFieldGroup>\n\t</FieldGroups>',
    );
    expect(applyNewMemberDefaults(table(['Old'], []), after)).toEqual({ xml: after, notes: [] });
  });

  it.each([
    ['on one line', (xml: string) => xml.replace(/\n\t*/g, ' ')],
    ['unevenly indented', (xml: string) => xml.replace(/^\t(?=<)/gm, '   ').replace(/^\t\t(?=<)/gm, '    ')],
    ['with Windows line endings', (xml: string) => xml.replace(/\n/g, '\r\n')],
  ])('knows the old fields and relations of a file %s', (_n, layout) => {
    const before = layout(table(['Old1', 'Old2'], ['CustTable']));
    const { xml } = applyNewMemberDefaults(before, table(['Old1', 'Old2', 'Note'], ['CustTable']));
    expect(grouped(xml)).toEqual(['Note']);
    expect(xml).not.toContain('OnDelete');
  });

  it('keeps Windows line endings', () => {
    const crlf = (xml: string) => xml.replace(/\n/g, '\r\n');
    const { xml } = applyNewMemberDefaults(crlf(table(['A'], [])), crlf(table(['A', 'Note'], ['VendTable'])));
    expect(xml).toContain('<DataField>Note</DataField>\r\n');
    expect(xml).not.toMatch(/[^\r]\n/);
  });

  it('changes nothing in a table extension', () => {
    const after = table(['Old', 'Note'], ['VendTable'], 'AxTableExtension');
    expect(applyNewMemberDefaults(table(['Old'], [], 'AxTableExtension'), after).xml).toBe(after);
  });
});
