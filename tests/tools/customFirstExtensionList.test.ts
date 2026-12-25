/**
 * extension_info lists custom models first, with every name in one compact line before
 * the details, and an untyped search ranks objects above fields and methods.
 *
 * extension_info is capped at 6,000 characters. Its lists came alphabetically (index)
 * or by element path (xref), so on a busy base object the custom extensions were often
 * the part the cap cut off.
 */

import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { compactNameList, customFirst } from '../../src/utils/customFirstList.js';
import { objectsBeforeMembers } from '../../src/tools/analysis/search.js';
import { tryBridgeCocExtensions } from '../../src/bridge/bridgeAdapter.js';

const env = { ...process.env };
beforeEach(() => { process.env.CUSTOM_MODELS = 'ContosoExt'; });
afterEach(() => { process.env = { ...env }; });

type Ext = { name: string; model: string };
const EXTS: Ext[] = [
  { name: 'SalesTable_ApplicationSuite_Extension', model: 'ApplicationSuite' },
  { name: 'SalesTable_Retail_Extension', model: 'Retail' },
  { name: 'ContosoSalesTable_Extension', model: 'ContosoExt' },
];

describe('custom models first', () => {
  it('orders custom models first and keeps the rest in place', () => {
    expect(customFirst(EXTS, e => e.name, e => e.model).map(e => e.name)).toEqual([
      'ContosoSalesTable_Extension', 'SalesTable_ApplicationSuite_Extension', 'SalesTable_Retail_Extension',
    ]);
  });

  it('the compact line names every class and says how many a small budget left out', () => {
    expect(compactNameList(EXTS, e => e.name, e => e.model)).toBe(
      'All 3 (custom models first): ContosoSalesTable_Extension [ContosoExt], ' +
      'SalesTable_ApplicationSuite_Extension [ApplicationSuite], SalesTable_Retail_Extension [Retail]\n\n',
    );
    expect(compactNameList(EXTS, e => e.name, e => e.model, 80)).toMatch(/ContosoSalesTable_Extension \[ContosoExt\], … 2 more/);
  });

  it('the cross-reference answer leads with the compact line, custom first in each group', async () => {
    const bridge: any = {
      isReady: true, xrefAvailable: true,
      findExtensionClasses: async () => ({
        baseClassName: 'SalesTable', count: 3, _source: 'test',
        extensions: [
          { className: 'SalesTable_ApplicationSuite_Extension', module: 'ApplicationSuite', extendedElement: '/Tables/SalesTable' },
          { className: 'SalesTable_Retail_Extension', module: 'Retail', extendedElement: '/Tables/SalesTable' },
          { className: 'ContosoSalesTable_Extension', module: 'ContosoExt', extendedElement: '/Tables/SalesTable' },
        ],
      }),
    };
    const text = (await tryBridgeCocExtensions(bridge, 'SalesTable'))!.content[0].text as string;
    expect(text).toContain('All 3 (custom models first): ContosoSalesTable_Extension [ContosoExt]');
    expect(text.indexOf('- **ContosoSalesTable_Extension**')).toBeLessThan(text.indexOf('- **SalesTable_ApplicationSuite_Extension**'));
  });
});

describe('untyped search: objects before members', () => {
  const rows = [
    { name: 'CustAccountField', type: 'field', parentName: 'SalesTable' },
    { name: 'CustAccountHelper', type: 'class' },
    { name: 'CustAccount', type: 'field', parentName: 'CustTable' },
    { name: 'CustAccount', type: 'edt' },
    { name: 'custAccountLookup', type: 'method', parentName: 'CustTable' },
  ];
  it('puts exact objects, exact members, then other objects before other members', () => {
    expect(objectsBeforeMembers('CustAccount', rows, true).map(r => `${r.type}:${r.name}`)).toEqual([
      'edt:CustAccount', 'field:CustAccount', 'class:CustAccountHelper', 'field:CustAccountField', 'method:custAccountLookup',
    ]);
  });
  it('counts an extension as an object, although its parent is the object it extends', () => {
    const ext = { name: 'CustAccountTable.ContosoExt', type: 'table-extension', parentName: 'CustAccountTable' };
    expect(objectsBeforeMembers('CustAccount', [rows[0], ext], true)[0]).toBe(ext);
  });
  it('leaves a typed search alone', () => {
    expect(objectsBeforeMembers('CustAccount', rows, false)).toBe(rows);
  });
});
