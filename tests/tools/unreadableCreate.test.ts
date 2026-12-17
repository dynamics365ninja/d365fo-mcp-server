/** H-052: files the platform cannot read. Each shape was given to its serializer, which threw. */
import { describe, expect, it } from 'vitest';
import { unreadableScalars } from '../../src/tools/write/serializerOmittedDefaults';
import { normalizeCreateSpecValues } from '../../src/tools/xml/createSpecValues';
import { XmlTemplateGenerator } from '../../src/tools/xml/xmlTemplateGenerator';

describe('the base type of an EDT', () => {
  const edtType = (value: unknown) => normalizeCreateSpecValues('edt', { edtType: value }) as { properties: { edtType?: string }; refusal?: string };

  it.each([['Real', 'AxEdtReal'], ['axedtreal', 'AxEdtReal'], ['integer', 'AxEdtInt'], ['Time', 'AxEdtTime'], ['DateTime', 'AxEdtUtcDateTime']])('%s is %s', (given, type) => {
    expect(edtType(given).properties.edtType).toBe(type);
    expect(XmlTemplateGenerator.generateAxEdtXml('ContosoE', { edtType: given })).toContain(`i:type="${type}"`);
  });

  it('is refused when there is none like it', () => {
    expect(edtType('Reel').refusal).toContain("edtType 'Reel' is not a base type of an EDT. Valid: String, Int,");
    expect(() => XmlTemplateGenerator.generateAxEdtXml('ContosoE', { edtType: 'constructor' })).toThrow('not a base type');
  });

  it('is String when not given', () => {
    expect(edtType(undefined).refusal).toBeUndefined();
    expect(XmlTemplateGenerator.generateAxEdtXml('ContosoE')).toContain('i:type="AxEdtString"');
  });
});

describe('an element without a value', () => {
  const table = (body: string) => `<AxTable>\n\t<Name>T</Name>\n\t${body}\n\t<Fields />\n</AxTable>`;

  it.each(['<TableGroup></TableGroup>', '<TableGroup />', '<CreatedBy> </CreatedBy>'])('%s', body => {
    expect(unreadableScalars(table(body))).toEqual([expect.stringContaining('is empty, which is no value the platform reads')]);
  });

  it.each(['<Label></Label>', '<TitleField1 />', '<Relations />', '<TableGroup>Main</TableGroup>'])('%s can be read', body => {
    expect(unreadableScalars(table(body))).toEqual([]);
  });
});
