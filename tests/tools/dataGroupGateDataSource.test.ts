/**
 * add-control under a container with <DataGroup>: the gate passes the control's data source on, so a
 * control bound to another data source is not refused, and its text says where the <DataGroup> sits.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { gateAddControlUnderDataGroup } from '../../src/tools/write/dataGroupGate';

const FORM = (group: string, tab: string) => `<?xml version="1.0" encoding="utf-8"?>
<AxForm xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
  <Name>ContosoOrder</Name>
  <DataSources><AxFormDataSource><Name>ContosoOrder</Name><Table>ContosoOrderTable</Table></AxFormDataSource></DataSources>
  <Design>
    <Controls>
      <AxFormControl xmlns="" i:type="AxFormTabControl">
        <Name>TabHeader</Name>
        <Type>Tab</Type>
        <Controls>
          <AxFormControl xmlns="" i:type="AxFormTabPageControl">
            <Name>TabHeaderDelivery</Name>
            <Type>TabPage</Type>
            ${tab}
            <Controls>
              <AxFormControl xmlns="" i:type="AxFormGroupControl">
                <Name>Delivery</Name>
                <Type>Group</Type>
                <DataSource>ContosoOrder</DataSource>
                ${group}
                <Controls />
              </AxFormControl>
            </Controls>
          </AxFormControl>
        </Controls>
      </AxFormControl>
    </Controls>
  </Design>
</AxForm>`;

const args = (extra: Record<string, unknown> = {}) => ({
  parentControl: 'Delivery', controlDataField: 'ContosoField', controlName: 'X', ...extra,
});

describe('gateAddControlUnderDataGroup', () => {
  beforeEach(() => { process.env.FORM_PATTERN_ENFORCE = 'true'; });
  afterEach(() => { delete process.env.FORM_PATTERN_ENFORCE; });

  it('does not refuse a control bound to a different data source than the field group resolves against', async () => {
    const gate = await gateAddControlUnderDataGroup(
      FORM('<DataGroup>Delivery</DataGroup>', ''), args({ controlDataSource: 'ContosoOther' }), {});
    expect(gate.refusal).toBeUndefined();
    expect(gate.note).toBe('');
  });

  it('still blocks the data source the group resolves against, naming where the <DataGroup> is', async () => {
    const own = await gateAddControlUnderDataGroup(
      FORM('<DataGroup>Delivery</DataGroup>', ''), args({ controlDataSource: 'ContosoOrder' }), {});
    expect(own.refusal).toContain('its own `<DataGroup>` element');

    const viaTab = await gateAddControlUnderDataGroup(
      FORM('', '<DataGroup>Delivery</DataGroup>'), args({ controlDataSource: 'ContosoOrder' }), {});
    expect(viaTab.refusal).toContain('ancestor "TabHeaderDelivery"');
  });
});
