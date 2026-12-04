/**
 * add-control controlType="TabPage" on a form extension, with the group and the bound field created
 * in the same call (controlChildren) or the same batch, plus the deterministic wrapper name.
 *
 * The expected shape is what the Visual Studio designer saves: an AxFormExtensionControl envelope
 * around an AxFormTabPageControl (Pattern FieldsFieldGroups, PatternVersion 1.1) holding an
 * AxFormGroupControl holding the field control.
 */

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { directXmlAddControl, formExtensionControlWrapperName } from '../../src/tools/write/directXmlWriters';
import { insertFormExtensionControl } from '../../src/utils/formExtensionControlXml';

const EMPTY_EXTENSION = [
  '<?xml version="1.0" encoding="utf-8"?>',
  '<AxFormExtension xmlns:i="http://www.w3.org/2001/XMLSchema-instance">',
  '\t<Name>PurchOrder.ContosoExt</Name>',
  '\t<ControlModifications />',
  '\t<Controls />',
  '\t<DataSourceModifications />',
  '\t<DataSources />',
  '\t<Parts />',
  '</AxFormExtension>',
  '',
].join('\n');

let dir: string;
let file: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tab-page-'));
  file = path.join(dir, 'PurchOrder.ContosoExt.xml');
  fs.writeFileSync(file, EMPTY_EXTENSION);
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const read = () => fs.readFileSync(file, 'utf-8').replace(/\r\n/g, '\n');
const order = (xml: string, tag: string): string[] => [...xml.matchAll(new RegExp(`<${tag}>([^<]*)</${tag}>`, 'g'))].map(m => m[1]);

describe('add-control TabPage on a form extension', () => {
  it('writes the envelope + AxFormTabPageControl shape the designer saves', async () => {
    const r = await directXmlAddControl(
      file, 'ContosoExtraTab', 'TabHeader', 'TabPage', undefined, undefined, '@ContosoExt:ExtraTab',
      undefined, undefined, {},
    );
    expect(r?.success).toBe(true);
    expect(read()).toBe([
      '<?xml version="1.0" encoding="utf-8"?>',
      '<AxFormExtension xmlns:i="http://www.w3.org/2001/XMLSchema-instance">',
      '\t<Name>PurchOrder.ContosoExt</Name>',
      '\t<ControlModifications />',
      '\t<Controls>',
      '\t\t<AxFormExtensionControl xmlns="">',
      '\t\t\t<Name>ContosoExtraTabExtension</Name>',
      '\t\t\t<FormControl xmlns="" i:type="AxFormTabPageControl">',
      '\t\t\t\t<Name>ContosoExtraTab</Name>',
      '\t\t\t\t<Pattern>FieldsFieldGroups</Pattern>',
      '\t\t\t\t<PatternVersion>1.1</PatternVersion>',
      '\t\t\t\t<Type>TabPage</Type>',
      '\t\t\t\t<FormControlExtension i:nil="true" />',
      '\t\t\t\t<Caption>@ContosoExt:ExtraTab</Caption>',
      '\t\t\t</FormControl>',
      '\t\t\t<Parent>TabHeader</Parent>',
      '\t\t</AxFormExtensionControl>',
      '\t</Controls>',
      '\t<DataSourceModifications />',
      '\t<DataSources />',
      '\t<Parts />',
      '</AxFormExtension>',
    ].join('\n'));
  });

  it('creates the tab page, its group and the bound field in one call, with the names given', async () => {
    const r = await directXmlAddControl(
      file, 'ContosoExtraTab', 'TabHeader', 'TabPage', undefined, undefined, '@ContosoExt:ExtraTab',
      undefined, undefined,
      {
        controlChildren: [{
          controlName: 'ContosoExtraGroup', controlType: 'Group', controlLabel: '@ContosoExt:ExtraGroup',
          controlChildren: [{
            controlName: 'ContosoExtraField', controlType: 'String',
            controlDataSource: 'PurchTable', controlDataField: 'ContosoExtra',
          }],
        }],
      },
    );
    expect(r?.success).toBe(true);
    const xml = read();
    // Names are the ones passed, and nothing carries a designer default or random name.
    expect(order(xml, 'Name')).toEqual([
      'PurchOrder.ContosoExt', 'ContosoExtraTabExtension', 'ContosoExtraTab', 'ContosoExtraGroup', 'ContosoExtraField',
    ]);
    expect(xml).not.toMatch(/FormExtensionControl[a-z0-9]{9}/);
    expect(xml).toContain([
      '\t\t\t\t<Controls>',
      '\t\t\t\t\t<AxFormControl xmlns="" i:type="AxFormGroupControl">',
      '\t\t\t\t\t\t<Name>ContosoExtraGroup</Name>',
      '\t\t\t\t\t\t<Type>Group</Type>',
      '\t\t\t\t\t\t<FormControlExtension i:nil="true" />',
      '\t\t\t\t\t\t<Controls>',
      '\t\t\t\t\t\t\t<AxFormControl xmlns="" i:type="AxFormStringControl">',
      '\t\t\t\t\t\t\t\t<Name>ContosoExtraField</Name>',
      '\t\t\t\t\t\t\t\t<Type>String</Type>',
      '\t\t\t\t\t\t\t\t<FormControlExtension i:nil="true" />',
      '\t\t\t\t\t\t\t\t<DataField>ContosoExtra</DataField>',
      '\t\t\t\t\t\t\t\t<DataSource>PurchTable</DataSource>',
      '\t\t\t\t\t\t\t</AxFormControl>',
      '\t\t\t\t\t\t</Controls>',
      '\t\t\t\t\t\t<Caption>@ContosoExt:ExtraGroup</Caption>',
      '\t\t\t\t\t</AxFormControl>',
      '\t\t\t\t</Controls>',
    ].join('\n'));
    // One envelope only: the group and the field are nested, they have no wrapper or <Parent> of their own.
    expect(xml.match(/<AxFormExtensionControl/g)).toHaveLength(1);
    expect(xml.match(/<Parent>/g)).toHaveLength(1);
  });

  it('builds the same structure step by step in a batch, parent first', async () => {
    await directXmlAddControl(file, 'ContosoExtraTab', 'TabHeader', 'TabPage', undefined, undefined, undefined, undefined, undefined, {});
    const g = await directXmlAddControl(file, 'ContosoExtraGroup', 'ContosoExtraTab', 'Group', undefined, undefined, undefined, undefined, undefined, {});
    const f = await directXmlAddControl(
      file, 'ContosoExtraField', 'ContosoExtraGroup', 'String', 'PurchTable', 'ContosoExtra', undefined, undefined, undefined, {},
    );
    expect(g?.success).toBe(true);
    expect(f?.success).toBe(true);
    const xml = read();
    expect(order(xml, 'Name')).toEqual([
      'PurchOrder.ContosoExt', 'ContosoExtraTabExtension', 'ContosoExtraTab', 'ContosoExtraGroup', 'ContosoExtraField',
    ]);
    expect(xml.match(/<AxFormExtensionControl/g)).toHaveLength(1);
  });

  it('honours an explicit pattern and "none"', async () => {
    await directXmlAddControl(file, 'ContosoTabA', 'TabHeader', 'TabPage', undefined, undefined, undefined, undefined, undefined,
      { controlPattern: 'CustomPattern', controlPatternVersion: '2.0' });
    await directXmlAddControl(file, 'ContosoTabB', 'TabHeader', 'TabPage', undefined, undefined, undefined, undefined, undefined,
      { controlPattern: 'none' });
    const xml = read();
    expect(xml).toContain('<Pattern>CustomPattern</Pattern>');
    expect(xml).toContain('<PatternVersion>2.0</PatternVersion>');
    // The second page carries no pattern at all.
    const second = xml.slice(xml.indexOf('<Name>ContosoTabB</Name>'));
    expect(second.slice(0, second.indexOf('</FormControl>'))).not.toContain('<Pattern>');
  });

  it('refuses a TabPage whose extension-owned parent is not a Tab, and a Group directly in a Tab', async () => {
    await directXmlAddControl(file, 'ContosoGrp', 'TabHeader', 'Group', undefined, undefined, undefined, undefined, undefined, {});
    const page = await directXmlAddControl(file, 'ContosoPage', 'ContosoGrp', 'TabPage', undefined, undefined, undefined, undefined, undefined, {});
    expect(page?.success).toBe(false);
    expect(page?.message).toMatch(/TabPage goes into a Tab/);

    // An extension-owned Tab: only pages go directly in it.
    await directXmlAddControl(file, 'ContosoTab', 'Design', 'Group', undefined, undefined, undefined, undefined, undefined, {});
    const withTab = EMPTY_EXTENSION.replace('<Controls />', [
      '<Controls>',
      '\t\t<AxFormExtensionControl xmlns="">',
      '\t\t\t<Name>ContosoOwnTabExtension</Name>',
      '\t\t\t<FormControl xmlns="" i:type="AxFormTabControl">',
      '\t\t\t\t<Name>ContosoOwnTab</Name>',
      '\t\t\t\t<Type>Tab</Type>',
      '\t\t\t\t<FormControlExtension i:nil="true" />',
      '\t\t\t</FormControl>',
      '\t\t\t<Parent>Design</Parent>',
      '\t\t</AxFormExtensionControl>',
      '\t</Controls>',
    ].join('\n'));
    const out = insertFormExtensionControl(withTab, {
      controlName: 'ContosoLoose', parentControl: 'ContosoOwnTab',
      iType: 'AxFormGroupControl', typeValue: 'Group', wrapperName: 'ContosoLooseExtension',
    });
    expect(out.kind).toBe('refused');
    expect(out.kind === 'refused' && out.message).toMatch(/holds only TabPage/);
  });

  it('refuses children under a control that cannot hold any, and nested duplicate names', async () => {
    const leaf = await directXmlAddControl(file, 'ContosoLeaf', 'ContosoGrp', 'String', undefined, undefined, undefined, undefined, undefined,
      { controlChildren: [{ controlName: 'X' }] });
    expect(leaf?.success).toBe(false);
    expect(leaf?.message).toMatch(/cannot hold child controls/);

    const dup = await directXmlAddControl(file, 'ContosoTab', 'TabHeader', 'TabPage', undefined, undefined, undefined, undefined, undefined,
      { controlChildren: [{ controlName: 'ContosoTab' }] });
    expect(dup?.success).toBe(false);
    expect(dup?.message).toMatch(/used more than once/);

    const nameless = await directXmlAddControl(file, 'ContosoTab', 'TabHeader', 'TabPage', undefined, undefined, undefined, undefined, undefined,
      { controlChildren: [{ controlType: 'Group' }] });
    expect(nameless?.success).toBe(false);
    expect(nameless?.message).toMatch(/needs a controlName/);

    const badType = await directXmlAddControl(file, 'ContosoTab', 'TabHeader', 'TabPage', undefined, undefined, undefined, undefined, undefined,
      { controlChildren: [{ controlName: 'G', controlType: 'Wibble' }] });
    expect(badType?.success).toBe(false);
    expect(badType?.message).toMatch(/Supported:.*TabPage/);
    // Nothing was written by any refused call.
    expect(read()).toBe(EMPTY_EXTENSION);
  });

  it('warns about the designer default names but still writes', async () => {
    const r = await directXmlAddControl(file, 'FormTabPageControl1', 'TabHeader', 'TabPage', undefined, undefined, undefined, undefined, undefined, {});
    expect(r?.success).toBe(true);
    expect(r?.message).toMatch(/designer's default numbering/);
  });
});

describe('deterministic AxFormExtensionControl wrapper name', () => {
  it('is derived from the control name', () => {
    expect(formExtensionControlWrapperName('ContosoExtraField')).toBe('ContosoExtraFieldExtension');
  });

  it('is the same on every run and numbered only when the file already has that wrapper', async () => {
    await directXmlAddControl(file, 'ContosoA', 'TabHeader', 'String', undefined, undefined, undefined, undefined, undefined, {});
    expect(order(read(), 'Name')).toContain('ContosoAExtension');
    expect(read()).not.toMatch(/FormExtensionControl[a-z0-9]{9}/);

    // A second envelope that would take the same wrapper name gets a number, not a clash.
    const out = insertFormExtensionControl(read(), {
      controlName: 'ContosoB', parentControl: 'TabHeader',
      iType: 'AxFormStringControl', typeValue: 'String', wrapperName: 'ContosoAExtension',
    });
    expect(out.kind).toBe('inserted');
    expect(out.kind === 'inserted' && order(out.xml, 'Name')).toContain('ContosoAExtension2');
  });

  it('a retry of the same add is idempotent instead of writing a second envelope', async () => {
    await directXmlAddControl(file, 'ContosoA', 'TabHeader', 'String', undefined, undefined, undefined, undefined, undefined, {});
    const again = await directXmlAddControl(file, 'ContosoA', 'TabHeader', 'String', undefined, undefined, undefined, undefined, undefined, {});
    expect(again?.skipped).toBe(true);
    expect(read().match(/<AxFormExtensionControl/g)).toHaveLength(1);
  });
});
