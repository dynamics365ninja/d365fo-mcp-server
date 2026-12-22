/**
 * addFormPartReference: the <Parts> entry of add-part, in the shape and element order the
 * platform serializer writes. Input is LF text (the writer normalizes the file first).
 */
import { describe, it, expect } from 'vitest';
import { addFormPartReference, type FormPartSpec } from '../../src/tools/xml/formPartReferenceXml';
import { parseNodes } from '../../src/utils/xmlNodeTree';

const part = (name: string, position?: number) => [
  '\t\t<AxFormPartReference xmlns="">',
  `\t\t\t<Name>${name}</Name>`,
  ...(position === undefined ? [] : [`\t\t\t<ElementPosition>${position}</ElementPosition>`]),
  `\t\t\t<MenuItemName>${name}</MenuItemName>`,
  '\t\t</AxFormPartReference>',
];

const form = (parts: string[] | null) => [
  '<?xml version="1.0" encoding="utf-8"?>',
  '<AxForm xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V6">',
  '\t<Name>ContosoRentTable</Name>',
  '\t<DataSources>',
  '\t\t<AxFormDataSource xmlns="">',
  '\t\t\t<Name>ContosoRentTable</Name>',
  '\t\t</AxFormDataSource>',
  '\t</DataSources>',
  '\t<Design />',
  ...(parts === null ? [] : parts.length ? ['\t<Parts>', ...parts, '\t</Parts>'] : ['\t<Parts />']),
  '</AxForm>',
].join('\n');

const extension = (withParts: boolean) => [
  '<?xml version="1.0" encoding="utf-8"?>',
  '<AxFormExtension xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V6">',
  '\t<Name>CustTable.ContosoExt</Name>',
  '\t<DataSources />',
  ...(withParts ? ['\t<Parts />'] : []),
  '\t<PropertyModifications />',
  '</AxFormExtension>',
].join('\n');

function added(xml: string, spec: FormPartSpec): string {
  const r = addFormPartReference(xml, spec);
  if (r.kind !== 'added') throw new Error(`${r.kind}: ${'reason' in r ? r.reason : ''}`);
  expect(parseNodes(r.xml)).not.toBeNull();
  return r.xml;
}
const reason = (xml: string, spec: FormPartSpec) => {
  const r = addFormPartReference(xml, spec);
  expect(r.kind).toBe('refused');
  return r.kind === 'refused' ? r.reason : '';
};

describe('addFormPartReference on a form', () => {
  it('writes the reference in serializer order and leaves the default values out', () => {
    const xml = added(form([]), {
      partName: 'ContosoRentFactBox', dataSource: 'ContosoRentTable', dataSourceRelation: 'SelfLink',
      isLinked: true, runMode: 'remote', partLocation: 'PreviewPane',
    });
    expect(xml).toContain([
      '\t<Parts>',
      '\t\t<AxFormPartReference xmlns="">',
      '\t\t\t<Name>ContosoRentFactBox</Name>',
      '\t\t\t<DataSource>ContosoRentTable</DataSource>',
      '\t\t\t<DataSourceRelation>SelfLink</DataSourceRelation>',
      '\t\t\t<IsLinked>Yes</IsLinked>',
      '\t\t\t<MenuItemName>ContosoRentFactBox</MenuItemName>',
      '\t\t\t<PartLocation>PreviewPane</PartLocation>',
      '\t\t\t<RunMode>Remote</RunMode>',
      '\t\t</AxFormPartReference>',
      '\t</Parts>',
    ].join('\n'));
    const plain = added(form([]), { partName: 'ContosoRentFactBox', isLinked: 'Auto', runMode: 'Local', partLocation: 'Auto' });
    expect(plain).not.toMatch(/IsLinked|RunMode|PartLocation/);
  });

  it('creates <Parts> as the last element when the form has none', () => {
    const xml = added(form(null), { partName: 'ContosoRentFactBox' });
    expect(xml).toMatch(/<Design \/>\n\t<Parts>\n[\s\S]*\n\t<\/Parts>\n<\/AxForm>$/);
  });

  it('places after previousSibling, with an ElementPosition between its neighbours', () => {
    const xml = added(form([...part('ContosoA', 1000), ...part('ContosoB', 3000)]), { partName: 'ContosoC', previousSibling: 'contosoa' });
    const order = ['ContosoA', 'ContosoC', 'ContosoB'].map(n => xml.indexOf(`<Name>${n}</Name>`));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(xml).toContain('<ElementPosition>2000</ElementPosition>');
  });

  it('places first with positionType Begin, and last by default', () => {
    const first = added(form([...part('ContosoA', 1000)]), { partName: 'ContosoC', positionType: 'Begin' });
    expect(first.indexOf('ContosoC')).toBeLessThan(first.indexOf('ContosoA'));
    expect(first).toContain('<ElementPosition>500</ElementPosition>');
    const last = added(form([...part('ContosoA', 1000)]), { partName: 'ContosoC' });
    expect(last.indexOf('ContosoA')).toBeLessThan(last.indexOf('ContosoC'));
  });

  it('writes no ElementPosition when the parts there do not all carry one', () => {
    const xml = added(form([...part('ContosoA', 1000), ...part('ContosoB')]), { partName: 'ContosoC' });
    expect(xml.match(/<ElementPosition>/g)).toHaveLength(1);
  });

  it('refuses what it cannot place or bind, naming what is there', () => {
    expect(reason(form([...part('ContosoA', 1)]), { partName: 'ContosoC', previousSibling: 'ContosoX' })).toContain('ContosoA');
    expect(reason(form([]), { partName: 'ContosoC', dataSource: 'CustTable' })).toContain('ContosoRentTable');
    expect(reason(form([]), { partName: 'ContosoC', dataSourceRelation: 'SelfLink' })).toContain('needs dataSource');
    expect(reason(form([]), { partName: 'ContosoC', runMode: 'Server' })).toContain('Remote, Local');
    expect(reason(form([]), { partName: 'ContosoC', positionType: 'AfterItem' })).toContain('previousSibling');
    expect(reason(form([]), { partName: 'Contoso C' })).toContain('not a valid AOT name');
  });

  it('is idempotent on the same part, and refuses the same name with another menu item', () => {
    expect(addFormPartReference(form(part('ContosoA', 1)), { partName: 'ContosoA' }).kind).toBe('already-present');
    expect(reason(form(part('ContosoA', 1)), { partName: 'ContosoA', menuItemName: 'ContosoOther' })).toContain("opening 'ContosoA'");
  });
});

describe('addFormPartReference on a form extension', () => {
  it('wraps the reference in AxFormExtensionPartReference, after a base-form part', () => {
    const xml = added(extension(true), { partName: 'ContosoRentFactBox', dataSource: 'CustTable', previousSibling: 'CustStatisticsStatistics' });
    expect(xml).toContain([
      '\t<Parts>',
      '\t\t<AxFormExtensionPartReference xmlns="">',
      '\t\t\t<Name>ContosoRentFactBox</Name>',
      '\t\t\t<FormPartReference>',
      '\t\t\t\t<Name>ContosoRentFactBox</Name>',
      '\t\t\t\t<DataSource>CustTable</DataSource>',
      '\t\t\t\t<MenuItemName>ContosoRentFactBox</MenuItemName>',
      '\t\t\t</FormPartReference>',
      '\t\t\t<PositionType>AfterItem</PositionType>',
      '\t\t\t<PreviousSibling>CustStatisticsStatistics</PreviousSibling>',
      '\t\t</AxFormExtensionPartReference>',
      '\t</Parts>',
      '\t<PropertyModifications />',
    ].join('\n'));
  });

  it('defaults to End, leaves End (the default) out, and creates <Parts> before <PropertyModifications>', () => {
    // The platform's AxFormExtensionPartReference starts with PositionType End and an omitted
    // element reads back as End; shipped extensions write <PositionType>Begin</PositionType>.
    expect(added(extension(true), { partName: 'ContosoA' })).not.toContain('<PositionType>');
    expect(added(extension(true), { partName: 'ContosoA', positionType: 'End' })).not.toContain('<PositionType>');
    expect(added(extension(true), { partName: 'ContosoA', positionType: 'Begin' })).toContain('<PositionType>Begin</PositionType>');
    expect(added(extension(false), { partName: 'ContosoA' })).toMatch(/<DataSources \/>\n\t<Parts>\n[\s\S]*\n\t<\/Parts>\n\t<PropertyModifications \/>/);
  });
});

it('is not applicable to another root', () => {
  expect(addFormPartReference('<AxTable xmlns="Microsoft.Dynamics.AX.Metadata.V6"><Name>X</Name></AxTable>', { partName: 'A' }).kind).toBe('unsupported');
});
