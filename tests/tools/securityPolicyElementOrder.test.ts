/**
 * Writers emit elements in the platform serializer's order.
 *
 * The metadata reader drops an element that comes after one it has already passed,
 * without an error. The order below is the one every shipped AxSecurityPolicy,
 * AxConfigurationKey and AxTableIndex uses.
 */

import { describe, it, expect } from 'vitest';
import { XmlTemplateGenerator } from '../../src/tools/xml/xmlTemplateGenerator';
import { SmartXmlBuilder } from '../../src/utils/smartXmlBuilder';

/** The top-level child element names of a root, in document order. */
function childOrder(xml: string): string[] {
  return [...xml.matchAll(/^\t<([A-Za-z]+)[ />]/gm)].map(m => m[1]);
}

/** Is `names` a subsequence of `order` (every name present, in this order)? */
function inOrder(names: string[], order: readonly string[]): boolean {
  let at = -1;
  for (const n of names) {
    const i = order.indexOf(n);
    if (i <= at) return false;
    at = i;
  }
  return true;
}

const POLICY_ORDER = [
  'Name', 'ConstrainedTable', 'ContextString', 'ContextType', 'Enabled', 'Label', 'Operation',
  'PrimaryTable', 'Query', 'RoleName', 'ConstrainedTables',
] as const;

describe('AxSecurityPolicy element order', () => {
  it('writes every element of a role policy in serializer order', () => {
    const xml = XmlTemplateGenerator.generateAxSecurityPolicyXml('ContosoRolePolicy', {
      label: '@SYS1', primaryTable: 'CustTable', query: 'ContosoPolicyQuery',
      contextType: 'RoleName', roleName: 'ContosoRole',
    });
    const order = childOrder(xml);
    expect(order).toEqual([
      'Name', 'ConstrainedTable', 'ContextType', 'Enabled', 'Label', 'PrimaryTable', 'Query', 'RoleName',
      'ConstrainedTables',
    ]);
    expect(inOrder(order, POLICY_ORDER)).toBe(true);
  });

  it('keeps the order with the optional elements left out', () => {
    const xml = XmlTemplateGenerator.generateAxSecurityPolicyXml('ContosoPolicy', {
      primaryTable: 'CustTable', query: 'ContosoPolicyQuery',
    });
    expect(inOrder(childOrder(xml), POLICY_ORDER)).toBe(true);
  });
});

describe('AxConfigurationKey element order', () => {
  it('writes LicenseCode before ParentKey', () => {
    const xml = XmlTemplateGenerator.generateAxConfigurationKeyXml('ContosoKey', {
      label: '@SYS1', parentKey: 'LedgerBasic', licenseCode: 'ContosoLicense', tags: 'Contoso',
    });
    expect(childOrder(xml)).toEqual(['Name', 'Label', 'LicenseCode', 'ParentKey', 'Tags']);
  });
});

describe('AxTableIndex element order (SmartXmlBuilder)', () => {
  it('writes AllowDuplicates before AlternateKey on a unique index', () => {
    const xml = new SmartXmlBuilder().buildTableXml({
      name: 'ContosoTable',
      fields: [{ name: 'ContosoId', edt: 'Name' }],
      indexes: [{ name: 'ContosoIdx', fields: ['ContosoId'], unique: true }],
    } as any);
    const block = /<AxTableIndex>[\s\S]*?<\/AxTableIndex>/.exec(xml)![0];
    expect(block.indexOf('<AllowDuplicates>')).toBeGreaterThan(0);
    expect(block.indexOf('<AllowDuplicates>')).toBeLessThan(block.indexOf('<AlternateKey>'));
  });
});
