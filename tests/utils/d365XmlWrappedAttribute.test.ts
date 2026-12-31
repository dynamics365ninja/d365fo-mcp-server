import { describe, expect, it } from 'vitest';
import { normalizeD365Xml } from '../../src/utils/d365XmlNormalizer';

describe('normalizeD365Xml — wrapped attributes', () => {
  it('puts i:type and i:nil one tab deeper than their element', () => {
    const at = (tabs: number) =>
      `\t\t<Controls xmlns="">\r\n\t\t\t<AxFormControl xmlns=""\r\n${'\t'.repeat(tabs)}i:type="AxFormGridControl">\r\n` +
      `\t\t\t\t<FormControlExtension\r\n${'\t'.repeat(tabs + 1)}i:nil="true" />`;
    expect(normalizeD365Xml(at(5))).toBe(at(4));
    expect(normalizeD365Xml(at(4))).toBe(at(4));
  });

  it('leaves spaces and other lines alone', () => {
    const xml = '  <AxFormControl xmlns=""\r\n    i:type="AxFormGridControl">\r\n\t<Source><![CDATA[\r\n\t\tif (a <b\r\n\t\t\t\t&& c)\r\n]]></Source>';
    expect(normalizeD365Xml(xml)).toBe(xml);
  });
});
