/** H-078: an EDT extension took a property of any EDT type, and create asked none of modify's questions. */
import { describe, expect, it, vi } from 'vitest';

const base = vi.hoisted(() => ({ xml: null as string | null }));
vi.mock('../../src/utils/baseObjectXml', () => ({ findBaseObjectXml: async () => base.xml }));

import { normalizeCreateSpecValues } from '../../src/tools/xml/createSpecValues';
import { edtExtensionCreateRefusal, edtExtensionRefusal } from '../../src/tools/xml/edtExtensionGuard';

const index = { getReadDb: () => undefined };
const edt = (type: string) => `<?xml version="1.0"?>\n<AxEdt xmlns:i="x"\n\ti:type="${type}">\n\t<Name>CustAccount</Name>\n</AxEdt>`;
const ask = (name: string, value: unknown = '1') => edtExtensionRefusal('CustAccount.ContosoExt', [{ name, value }], index, undefined);

describe('a property change in an EDT extension', () => {
  it('must be one the type of the base has', async () => {
    base.xml = edt('AxEdtString');
    expect(await ask('NoOfDecimals')).toContain("'NoOfDecimals' is not a property of AxEdtString. Properties: Alignment,");
    expect(await ask('ChangeCase', 'UpperCase')).toBeUndefined();
    expect(await ask('Label', '@SYS1')).toBeUndefined();
    base.xml = edt('AxEdtReal');
    expect(await ask('NoOfDecimals')).toBeUndefined();
    expect(await ask('ChangeCase')).toContain('AxEdtReal');
  });

  it('is not judged by a type that was not found', async () => {
    base.xml = null;
    expect(await ask('NoOfDecimals')).toBeUndefined();
    base.xml = '<AxEdt><Name>CustAccount</Name></AxEdt>';
    expect(await ask('NoOfDecimals')).toBeUndefined();
  });

  it('passes the same checks on create', async () => {
    base.xml = edt('AxEdtString');
    const create = (properties: Record<string, unknown>) => edtExtensionCreateRefusal('CustAccount.ContosoExt', properties, index, undefined);
    expect(await create({ label: '@SYS1', propertyModifications: [{ name: 'NoOfDecimals', value: 2 }] })).toContain('AxEdtString');
    expect(await create({ extends: 'Name' })).toContain("Cannot modify 'Extends'");
    expect(await create({ label: '@SYS1' })).toBeUndefined();
    expect(await edtExtensionCreateRefusal('CustAccount.ContosoExt', undefined, undefined, undefined)).toBeUndefined();
  });

  it('may change the size of a root EDT, and of a child only where the platform allows it', async () => {
    const string = (body: string) => `<AxEdt xmlns:i="x" i:type="AxEdtString"><Name>CustAccount</Name>${body}</AxEdt>`;
    base.xml = string('<StringSize>50</StringSize>');
    expect(await ask('StringSize', 100)).toBeUndefined();
    expect(await ask('StringSize', 20)).toContain('Refusing to shrink');
    expect(await ask('DisplayLength', 20)).toBeUndefined();
    base.xml = string('<Extends>CustAccount</Extends>');
    expect(await ask('StringSize', 100)).toContain('is **inherited**');
    expect(await ask('DisplayLength', 20)).toBeUndefined();
    base.xml = string('<Extends>Num</Extends><StringSizeIsExtensible>Yes</StringSizeIsExtensible>');
    expect(await ask('StringSize', 100)).toBeUndefined();
  });

  it('must have a value the property takes', async () => {
    base.xml = edt('AxEdtString');
    expect(await ask('Alignment', 'Bogus')).toContain("'Bogus' is not a value of");
    expect(await ask('Alignment', 'Right')).toBeUndefined();
    expect(normalizeCreateSpecValues('menu-item-display-extension', { propertyModifications: [{ name: 'OpenMode', value: 'Bogus' }] }).refusal)
      .toContain("'Bogus' is not a value of AxMenuItemDisplay.OpenMode");
  });
});
