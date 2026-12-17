/**
 * H-076: modify-property took the last part of a path and the only element of that name.
 * Live before the fix: Fields.A.Mandatory changed field B, and Design.Grid.Caption the caption
 * of the whole form, both under a reported success.
 */
import { describe, expect, it } from 'vitest';
import { setElementAtPath } from '../../src/utils/elementPath';
import { resolveControlPropertyTarget, upsertFormExtensionControlProperty } from '../../src/utils/formExtensionControlModifications';

const TABLE = `<?xml version="1.0" encoding="utf-8"?>
<!-- <Fields><X><Name>A</Name><Mandatory>No</Mandatory></X></Fields> -->
<AxTable xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
\t<Name>ContosoRent</Name>
\t<SourceCode>
\t\t<Methods>
\t\t\t<Method>
\t\t\t\t<Name>find</Name>
\t\t\t\t<Source><![CDATA[ <Name>B</Name> ]]></Source>
\t\t\t</Method>
\t\t</Methods>
\t</SourceCode>
\t<FieldGroups>
\t\t<AxTableFieldGroup>
\t\t\t<Name>B</Name>
\t\t\t<Label>@SYS1</Label>
\t\t</AxTableFieldGroup>
\t</FieldGroups>
\t<Fields>
\t\t<AxTableField xmlns=""
\t\t\ti:type="AxTableFieldString">
\t\t\t<Name>A</Name>
\t\t\t<HelpText />
\t\t</AxTableField>
\t\t<AxTableField xmlns=""
\t\t\ti:type="AxTableFieldString">
\t\t\t<Name>B</Name>
\t\t\t<Mandatory>No</Mandatory>
\t\t</AxTableField>
\t</Fields>
</AxTable>
`;
const FORM = '<AxForm>\n\t<Name>ContosoF</Name>\n\t<Design>\n\t\t<Caption xmlns="">One</Caption>\n\t\t<HideToolbar xmlns="">No</HideToolbar>\n\t\t<Controls xmlns="">\n\t\t\t<AxFormControl>\n\t\t\t\t<Name>Grid</Name>\n\t\t\t\t<Width>10</Width>\n\t\t\t</AxFormControl>\n\t\t</Controls>\n\t</Design>\n</AxForm>\n';
const ok = (xml: string, path: string, value: string) => {
  const r = setElementAtPath(xml, path, value);
  if (!r?.ok) throw new Error(`refused: ${JSON.stringify(r)}`);
  return r;
};

describe('setElementAtPath', () => {
  it.each(['Fields.B.Mandatory', 'fields/b/mandatory', 'AxTable.Fields.B.Mandatory', 'ContosoRent.Fields.B.Mandatory'])('%s sets that field', path => {
    expect(ok(TABLE, path, 'true').xml).toBe(TABLE.replace('\t\t\t<Mandatory>No', '\t\t\t<Mandatory>Yes'));
  });

  it.each([
    ['Fields.A.Updatable', "'Updatable' is not a property of AxTableFieldString. Properties: AliasFor, AllowEdit,"],
    ['FieldGroups.B.Fields', '<Fields> of AxTableFieldGroup contains child elements'],
    ['ContosoRent.CacheLookup', 'Pass "CacheLookup" alone'],
    ['Fields.Mandatory', 'It states: AxTableField, AxTableField'],
    ['Fields.AxTableField.Mandatory', "no element 'Fields.AxTableField' in the file. <Mandatory> stands at: Fields.B.Mandatory"],
    ['Fields.C.Mandatory', "no element 'Fields.C'"],
    ['Indexes.B.Mandatory', "no element 'Indexes.B'"],
    ['Mandatory', 'the object itself has no such element. <Mandatory> stands at: Fields.B.Mandatory'],
    ['B.Mandatory', "'B' names 2 elements: FieldGroups.B"],
    ['Fields.B.Name', 'Use a rename operation'],
    ['Fields.B', 'stands at'],
    ['Methods.find.Source', 'replace-code'],
    ['ContosoRent.Fields', 'child elements'],
    ['Fields..Mandatory', 'a part of the path is empty'],
  ])('%s is refused: %s', (path, why) => {
    const r = setElementAtPath(TABLE, path, 'Yes');
    if (path === 'Fields.B') expect(r).toMatchObject({ ok: false });
    else expect(r).toMatchObject({ ok: false, error: expect.stringContaining(why) });
  });

  it.each([
    // H-079: only what the file stated could be set. The platform reads the elements in this order alone.
    ['Fields.A.allowEdit', '<HelpText />', '<AllowEdit>No</AllowEdit>\n\t\t\t<HelpText />'],
    ['Fields.B.Visible', '<Mandatory>No</Mandatory>', '<Mandatory>No</Mandatory>\n\t\t\t<Visible>No</Visible>'],
  ])('%s is added where the platform reads it', (path, before, after) => {
    expect(ok(TABLE, path, 'No').xml).toBe(TABLE.replace(`\t\t\t${before}`, `\t\t\t${after}`));
    const crlf = TABLE.replace(/\n/g, '\r\n');
    expect(ok(crlf, path, 'No').xml).toBe(ok(TABLE, path, 'No').xml.replace(/\n/g, '\r\n'));
  });

  it('refuses a value that is neither Yes nor No where one of them stands', () => {
    expect(setElementAtPath(TABLE, 'Fields.B.Mandatory', 'maybe')).toMatchObject({ ok: false, error: expect.stringContaining('Yes, No') });
  });

  it('says so when nothing changes, removes on an empty value, and escapes', () => {
    expect(ok(TABLE, 'Fields.B.Mandatory', 'No')).toMatchObject({ changed: false, xml: TABLE });
    expect(ok(TABLE, 'Fields.B.Mandatory', '').xml).toBe(TABLE.replace('\t\t\t<Mandatory>No</Mandatory>\n\t\t</AxTableField>', '\t\t</AxTableField>'));
    expect(ok(TABLE, 'Fields.A.HelpText', 'a & $&').xml).toContain('<HelpText>a &amp; $&amp;</HelpText>');
  });

  const QUERY = '<AxQuery>\n\t<Name>ContosoQ</Name>\n\t<DataSources>\n\t\t<AxQuerySimpleRootDataSource>\n\t\t\t<Name>CustTable</Name>\n\t\t\t<Ranges>\n\t\t\t\t<AxQuerySimpleDataSourceRange>\n\t\t\t\t\t<Name>Status</Name>\n\t\t\t\t\t<Enabled>Yes</Enabled>\n\t\t\t\t</AxQuerySimpleDataSourceRange>\n\t\t\t</Ranges>\n\t\t</AxQuerySimpleRootDataSource>\n\t</DataSources>\n</AxQuery>\n';

  it('does not jump over a level: a range is not a data source', () => {
    expect(setElementAtPath(QUERY, 'DataSources.Status.Enabled', 'No')).toMatchObject({ ok: false, error: expect.stringContaining('Ranges.Status.Enabled') });
    expect(ok(QUERY, 'DataSources.CustTable.Ranges.Status.Enabled', 'No').xml).toContain('<Enabled>No<');
  });

  it('takes the path from the root over the same one further in', () => {
    const relation = '<AxTable>\n\t<Name>T</Name>\n\t<Relations>\n\t\t<AxTableRelation>\n\t\t\t<Name>R</Name>\n\t\t\t<Cardinality>ZeroOne</Cardinality>\n\t\t\t<Constraints>\n\t\t\t\t<AxTableRelationConstraint>\n\t\t\t\t\t<Name>R</Name>\n\t\t\t\t</AxTableRelationConstraint>\n\t\t\t</Constraints>\n\t\t</AxTableRelation>\n\t</Relations>\n</AxTable>\n';
    expect(ok(relation, 'Relations.R.Cardinality', 'ZeroMore').xml).toContain('<Cardinality>ZeroMore<');
  });

  it('a label that reads "No" is text', () => {
    const value = '<AxEnum>\n\t<Name>E</Name>\n\t<EnumValues>\n\t\t<AxEnumValue>\n\t\t\t<Name>No</Name>\n\t\t\t<Label>No</Label>\n\t\t</AxEnumValue>\n\t</EnumValues>\n</AxEnum>\n';
    expect(ok(value, 'EnumValues.No.Label', '@SYS1').xml).toContain('<Label>@SYS1</Label>');
  });

  it('removing what is not there changes nothing', () => {
    expect(ok(TABLE, 'Fields.A.Label', '')).toMatchObject({ changed: false, xml: TABLE });
  });

  it('leaves a name that is nowhere in the file to the caller', () => {
    expect(setElementAtPath(TABLE, 'CacheLookup', 'Found')).toBeUndefined();
  });

  it('a plain name on a form is the form\'s or its design\'s, never a control\'s', () => {
    expect(ok(FORM, 'HideToolbar', 'Yes').xml).toContain('<HideToolbar xmlns="">Yes</HideToolbar>');
    expect(setElementAtPath(FORM, 'Width', '20')).toMatchObject({ ok: false, error: expect.stringContaining('Controls.Grid.Width') });
  });
});

describe('a control named through the design', () => {
  it.each(['Grid.Caption', 'Grid/Caption', 'Design.Grid.Caption', 'Design.Controls.Grid.Caption'])('%s is the caption of Grid', path => {
    expect(resolveControlPropertyTarget(path)).toEqual({ controlName: 'Grid', propertyName: 'Caption' });
  });

  it('a base-form control takes only a property some control type has, spelled its way (H-077)', () => {
    const xml = '<AxFormExtension>\n\t<Name>CustGroup.ContosoExt</Name>\n\t<Controls />\n</AxFormExtension>\n';
    expect(upsertFormExtensionControlProperty(xml, 'Grid', 'ContosoBogus', 'x')).toMatchObject({ ok: false, reason: expect.stringContaining('ContosoBogus') });
    expect(upsertFormExtensionControlProperty(xml, 'Grid', 'visible', 'No')).toMatchObject({ ok: true, xml: expect.stringContaining('<Name>Visible</Name>') });
  });

  it.each(['Design.Controls.Visible', 'Design/DataSources/AllowEdit', 'Controls.Visible', 'Design.TabA.Grid.Caption'])('%s names no control', path => {
    expect(resolveControlPropertyTarget(path)).toBeNull();
  });

  it('Design.Caption is the form\'s own', () => {
    expect(resolveControlPropertyTarget('Design.Caption')).toBeNull();
  });
});

it('an empty collection that is stated takes no text either', () => {
  const xml = TABLE.replace('<Label>@SYS1</Label>', '<Label>@SYS1</Label>\n\t\t\t<Fields />');
  for (const value of ['AccountNum', '']) {
    expect(setElementAtPath(xml, 'FieldGroups.B.Fields', value)).toMatchObject({ ok: false, error: expect.stringContaining('contains child elements') });
  }
});
