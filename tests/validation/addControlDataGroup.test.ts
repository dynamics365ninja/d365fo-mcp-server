/**
 * add-control DataGroup pre-flight.
 *
 * A container carrying <DataGroup> is populated by the compiler from that table
 * field group, one control per member named <DataGroup>_<Field>. Adding the
 * field to the field group AND an explicit control for it fails the build with
 * "The duplicate name '…' was detected" — and the duplicate never appears in the
 * XML on disk, so it cannot be found by inspection.
 */

import { describe, it, expect } from 'vitest';
import {
  checkAddControlAgainstDataGroup,
  findDataGroupRenderers,
  resolveDataGroupForControl,
  listDataGroupRenderers,
} from '../../src/tools/analysis/validateFormPattern';

/** The ConCore_TaxTransReportChangeLog shape: Grid > Group[DataGroup=Administration]. */
const BASE_FORM_XML = `<?xml version="1.0" encoding="utf-8"?>
<AxForm xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
  <Name>DemoChangeLog</Name>
  <Design>
    <Controls>
      <AxFormControl xmlns="" i:type="AxFormGridControl">
        <Name>Grid</Name>
        <Type>Grid</Type>
        <Controls>
          <AxFormControl xmlns="" i:type="AxFormGroupControl">
            <Name>Identification</Name>
            <Type>Group</Type>
            <Controls />
            <DataGroup>Identification</DataGroup>
            <DataSource>DemoChangeLog</DataSource>
          </AxFormControl>
          <AxFormControl xmlns="" i:type="AxFormGroupControl">
            <Name>Administration</Name>
            <Type>Group</Type>
            <Controls />
            <DataGroup>Administration</DataGroup>
            <DataSource>DemoChangeLog</DataSource>
          </AxFormControl>
          <AxFormControl xmlns="" i:type="AxFormGroupControl">
            <Name>Freeform</Name>
            <Type>Group</Type>
            <Controls />
          </AxFormControl>
        </Controls>
        <DataSource>DemoChangeLog</DataSource>
      </AxFormControl>
    </Controls>
  </Design>
</AxForm>`;

describe('checkAddControlAgainstDataGroup', () => {
  it('flags a bound control under a DataGroup parent and names the generated control', async () => {
    const verdict = await checkAddControlAgainstDataGroup(
      BASE_FORM_XML,
      'Administration',
      'DEMO_QualityTier',
      'Administration_DEMO_QualityTier',
    );

    expect(verdict).not.toBeNull();
    expect(verdict!.dataGroup).toBe('Administration');
    expect(verdict!.dataSource).toBe('DemoChangeLog');
    expect(verdict!.generatedName).toBe('Administration_DEMO_QualityTier');
    // Matching the generated name is a guaranteed collision, not a maybe.
    expect(verdict!.exactNameCollision).toBe(true);
  });

  it('still flags when the caller picks a different control name', async () => {
    // A different name dodges the compiler error but renders the field twice,
    // so this is a finding either way — only the certainty changes.
    const verdict = await checkAddControlAgainstDataGroup(
      BASE_FORM_XML,
      'Administration',
      'DEMO_QualityTier',
      'MyQualityTierCombo',
    );

    expect(verdict).not.toBeNull();
    expect(verdict!.generatedName).toBe('Administration_DEMO_QualityTier');
    expect(verdict!.exactNameCollision).toBe(false);
  });

  it('matches the parent case-insensitively', async () => {
    const verdict = await checkAddControlAgainstDataGroup(
      BASE_FORM_XML,
      'administration',
      'DEMO_QualityTier',
      'Administration_DEMO_QualityTier',
    );
    expect(verdict?.dataGroup).toBe('Administration');
  });

  it('passes an unbound control — a button in such a group is legitimate', async () => {
    const verdict = await checkAddControlAgainstDataGroup(
      BASE_FORM_XML,
      'Administration',
      undefined,
      'MyButton',
    );
    expect(verdict).toBeNull();
  });

  it('passes a parent that declares no DataGroup', async () => {
    const verdict = await checkAddControlAgainstDataGroup(
      BASE_FORM_XML,
      'Freeform',
      'DEMO_QualityTier',
      'Freeform_DEMO_QualityTier',
    );
    expect(verdict).toBeNull();
  });

  it('passes when the parent is not in the base form', async () => {
    const verdict = await checkAddControlAgainstDataGroup(
      BASE_FORM_XML,
      'NoSuchGroup',
      'DEMO_QualityTier',
      'X',
    );
    expect(verdict).toBeNull();
  });

  it('returns null rather than throwing on unparseable XML', async () => {
    const verdict = await checkAddControlAgainstDataGroup(
      '<AxForm><Design>',
      'Administration',
      'DEMO_QualityTier',
      'X',
    );
    expect(verdict).toBeNull();
  });
});

/**
 * The same fact asked one step earlier, at add-field-to-field-group time —
 * before a form extension exists to be created and undone.
 */
describe('findDataGroupRenderers', () => {
  it('finds the container that renders a field group and names the generated control', async () => {
    const hits = await findDataGroupRenderers(BASE_FORM_XML, 'Administration');

    expect(hits).toHaveLength(1);
    expect(hits[0].controlName).toBe('Administration');
    expect(hits[0].dataSource).toBe('DemoChangeLog');
    expect(hits[0].generatedNameFor('DEMO_QualityTier')).toBe('Administration_DEMO_QualityTier');
  });

  it('matches the field group case-insensitively', async () => {
    const hits = await findDataGroupRenderers(BASE_FORM_XML, 'IDENTIFICATION');
    expect(hits.map(h => h.controlName)).toEqual(['Identification']);
  });

  it('returns [] for a field group no container renders', async () => {
    expect(await findDataGroupRenderers(BASE_FORM_XML, 'NoSuchGroup')).toEqual([]);
  });

  it('returns [] rather than throwing on unparseable XML', async () => {
    expect(await findDataGroupRenderers('<AxForm><Design>', 'Administration')).toEqual([]);
  });

  it('finds a renderer nested below the top level', async () => {
    // The group in the fixture sits under Grid, not directly under Design —
    // the walk has to descend, which is the whole point of the reverse lookup.
    const nested = BASE_FORM_XML.replace('<Name>Freeform</Name>', '<Name>Deep</Name>')
      .replace('<Controls />\n          </AxFormControl>\n        </Controls>',
        '<Controls><AxFormControl xmlns="" i:type="AxFormGroupControl"><Name>Inner</Name>' +
        '<Type>Group</Type><Controls /><DataGroup>Buried</DataGroup></AxFormControl></Controls>' +
        '\n          </AxFormControl>\n        </Controls>');
    const hits = await findDataGroupRenderers(nested, 'Buried');
    expect(hits.map(h => h.controlName)).toEqual(['Inner']);
    // No DataSource on the inner group — it resolves against the nearest ancestor's.
    expect(hits[0].dataSource).toBe('DemoChangeLog');
  });
});

/**
 * The guard reads the parent's own <DataGroup> element — never its NAME. Forms
 * name groups after table field groups all the time (Delivery, General) without
 * binding them, and the guard used to be reported as refusing exactly those.
 */
const tabForm = (groupBody: string, tabPageBody = ''): string => `<?xml version="1.0" encoding="utf-8"?>
<AxForm xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
  <Name>DemoOrder</Name>
  <Design>
    <Controls>
      <AxFormControl xmlns="" i:type="AxFormTabControl">
        <Name>TabHeader</Name>
        <Type>Tab</Type>
        <Controls>
          <AxFormControl xmlns="" i:type="AxFormTabPageControl">
            <Name>TabHeaderDelivery</Name>
            <Type>TabPage</Type>
            <Controls>
              <AxFormControl xmlns="" i:type="AxFormGroupControl">
                <Name>Delivery</Name>
                <Type>Group</Type>
                <Controls />
                ${groupBody}
              </AxFormControl>
            </Controls>
            ${tabPageBody}
          </AxFormControl>
        </Controls>
      </AxFormControl>
    </Controls>
    <DataSource>DemoOrder</DataSource>
  </Design>
</AxForm>`;

describe('guard keys on <DataGroup>, not on the control name (group named like a field group)', () => {
  const UNBOUND = tabForm('');
  const BOUND = tabForm('<DataGroup>Delivery</DataGroup><DataSource>DemoOrder</DataSource>');

  it('does NOT flag a group whose name equals a field group but that has no <DataGroup>', async () => {
    expect(await checkAddControlAgainstDataGroup(
      UNBOUND, 'Delivery', 'DEMO_Field', 'DEMO_Field',
    )).toBeNull();
    expect(await resolveDataGroupForControl(UNBOUND, 'Delivery')).toBeNull();
    // ...and the reverse lookup agrees: nothing renders field group "Delivery".
    expect(await findDataGroupRenderers(UNBOUND, 'Delivery')).toEqual([]);
  });

  it('flags the same-named group once it really carries <DataGroup>', async () => {
    const verdict = await checkAddControlAgainstDataGroup(BOUND, 'Delivery', 'DEMO_Field', 'DEMO_Field');
    expect(verdict).not.toBeNull();
    expect(verdict!.dataGroup).toBe('Delivery');
    expect(verdict!.generatedName).toBe('Delivery_DEMO_Field');
    expect(verdict!.viaAncestor).toBeUndefined();
    // The reverse lookup is the same fact, from the same reader.
    const hits = await findDataGroupRenderers(BOUND, 'Delivery');
    expect(hits.map(h => h.controlName)).toEqual(['Delivery']);
  });

  it('does not use the name of a differently named group as its field group', async () => {
    // Group "Delivery" bound to field group "Shipping": the field group name is what counts.
    const odd = tabForm('<DataGroup>Shipping</DataGroup>');
    const verdict = await checkAddControlAgainstDataGroup(odd, 'Delivery', 'DEMO_Field', undefined);
    expect(verdict!.dataGroup).toBe('Shipping');
    expect(await findDataGroupRenderers(odd, 'Delivery')).toEqual([]);
  });

  it('does not flag the tab page that merely CONTAINS the unbound group', async () => {
    expect(await checkAddControlAgainstDataGroup(UNBOUND, 'TabHeaderDelivery', 'DEMO_Field', 'X')).toBeNull();
  });

  it('flags a parent that sits inside an ancestor which generates its children', async () => {
    const nested = tabForm('', '<DataGroup>Delivery</DataGroup>');
    const verdict = await checkAddControlAgainstDataGroup(nested, 'Delivery', 'DEMO_Field', 'X');
    expect(verdict).not.toBeNull();
    expect(verdict!.viaAncestor).toBe('TabHeaderDelivery');
    expect(verdict!.dataGroup).toBe('Delivery');
    // The tab page is the one carrying it: no ancestor, own element.
    expect((await resolveDataGroupForControl(nested, 'TabHeaderDelivery'))!.viaAncestor).toBeUndefined();
  });

  it('passes a control bound to a different datasource than the field group resolves against', async () => {
    expect(await checkAddControlAgainstDataGroup(
      BOUND, 'Delivery', 'DEMO_Field', 'X', 'SomeOtherTable',
    )).toBeNull();
    expect(await checkAddControlAgainstDataGroup(
      BOUND, 'Delivery', 'DEMO_Field', 'X', 'demoorder',
    )).not.toBeNull();
  });

  it("gives a <DataGroup> its ancestor's datasource when it declares none", async () => {
    const inherits = tabForm('<DataGroup>Delivery</DataGroup>');
    const [hit] = await listDataGroupRenderers(inherits);
    expect(hit.dataSource).toBe('DemoOrder');
  });
});
