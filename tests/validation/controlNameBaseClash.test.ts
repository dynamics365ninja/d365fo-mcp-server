/**
 * A form extension cannot introduce a control name the base form already uses: the build fails with a
 * duplicate-name error only after the write, so add-control (with its controlChildren) and
 * rename-control check the names against the base form first.
 */
import { describe, it, expect } from 'vitest';
import { checkNewControlNamesAgainstBase, checkAddControlTabPairing } from '../../src/tools/analysis/validateFormPattern';

const BASE = `<?xml version="1.0" encoding="utf-8"?>
<AxForm xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
  <Name>ContosoOrder</Name>
  <Design>
    <Controls>
      <AxFormControl xmlns="" i:type="AxFormTabControl">
        <Name>TabHeader</Name>
        <Type>Tab</Type>
        <Controls>
          <AxFormControl xmlns="" i:type="AxFormTabPageControl">
            <Name>TabHeaderDelivery</Name>
            <Type>TabPage</Type>
            <Controls />
          </AxFormControl>
        </Controls>
      </AxFormControl>
    </Controls>
  </Design>
</AxForm>`;

describe('checkNewControlNamesAgainstBase', () => {
  it('refuses a name the base form uses, ignoring case, even deep in the tree', async () => {
    const msg = await checkNewControlNamesAgainstBase(BASE, ['MyNew', 'tabheaderdelivery']);
    expect(msg).toContain('"tabheaderdelivery"');
    expect(msg).not.toContain('"MyNew"');
  });

  it('is quiet for new names and for an unreadable base form', async () => {
    expect(await checkNewControlNamesAgainstBase(BASE, ['ContosoExtraTab'])).toBeNull();
    expect(await checkNewControlNamesAgainstBase('<not xml', ['TabHeader'])).toBeNull();
  });
});

describe('Tab pairing treats an omitted controlType as a field control', () => {
  it('refuses a String (the default type) directly in a Tab', async () => {
    expect(await checkAddControlTabPairing(BASE, 'TabHeader', 'String')).toContain('holds only TabPage');
  });
});
