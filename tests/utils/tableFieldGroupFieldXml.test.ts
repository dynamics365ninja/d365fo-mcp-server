/**
 * remove-field-from-field-group: the undo of add-field-to-field-group for a single field, on a group
 * the extension owns and on a <FieldGroupExtensions> entry of a base-table group.
 */

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { removeFieldFromFieldGroup } from '../../src/utils/tableFieldGroupFieldXml';
import { directXmlRemoveFieldFromFieldGroup } from '../../src/tools/write/directXmlWriters';

const entry = (field: string, indent: string) => [
  `${indent}<AxTableFieldGroupField>`,
  `${indent}\t<DataField>${field}</DataField>`,
  `${indent}</AxTableFieldGroupField>`,
];

const extension = (opts: { delivery: string[]; own?: string[]; extra?: string[] }) => [
  '<?xml version="1.0" encoding="utf-8"?>',
  '<AxTableExtension xmlns:i="http://www.w3.org/2001/XMLSchema-instance">',
  '\t<Name>PurchTable.ContosoExt</Name>',
  ...(opts.delivery.length || opts.extra?.length
    ? [
        '\t<FieldGroupExtensions>',
        ...(opts.delivery.length ? [
          '\t\t<AxTableFieldGroupExtension>',
          '\t\t\t<Name>Delivery</Name>',
          '\t\t\t<Fields>',
          ...opts.delivery.flatMap(f => entry(f, '\t\t\t\t')),
          '\t\t\t</Fields>',
          '\t\t</AxTableFieldGroupExtension>',
        ] : []),
        ...(opts.extra ? [
          '\t\t<AxTableFieldGroupExtension>',
          '\t\t\t<Name>General</Name>',
          '\t\t\t<Fields>',
          ...opts.extra.flatMap(f => entry(f, '\t\t\t\t')),
          '\t\t\t</Fields>',
          '\t\t</AxTableFieldGroupExtension>',
        ] : []),
        '\t</FieldGroupExtensions>',
      ]
    : ['\t<FieldGroupExtensions />']),
  ...(opts.own
    ? [
        '\t<FieldGroups>',
        '\t\t<AxTableFieldGroup>',
        '\t\t\t<Name>ContosoGroup</Name>',
        '\t\t\t<Fields>',
        ...opts.own.flatMap(f => entry(f, '\t\t\t\t')),
        '\t\t\t</Fields>',
        '\t\t</AxTableFieldGroup>',
        '\t</FieldGroups>',
      ]
    : ['\t<FieldGroups />']),
  '\t<Fields />',
  '</AxTableExtension>',
  '',
].join('\n');

describe('removeFieldFromFieldGroup', () => {
  it('removes one field from a <FieldGroupExtensions> entry and keeps the others', () => {
    const xml = extension({ delivery: ['ContosoA', 'ContosoB'] });
    const r = removeFieldFromFieldGroup(xml, { groupName: 'Delivery', fieldName: 'ContosoA' });
    expect(r.kind).toBe('removed');
    if (r.kind !== 'removed') return;
    expect(r.xml).toBe(extension({ delivery: ['ContosoB'] }));
    expect(r.detail).toMatch(/1 field\(s\) remain/);
  });

  it('deletes the now-empty entry, and collapses an emptied <FieldGroupExtensions>', () => {
    const xml = extension({ delivery: ['ContosoA'] });
    const r = removeFieldFromFieldGroup(xml, { groupName: 'Delivery', fieldName: 'contosoa' });
    expect(r.kind).toBe('removed');
    if (r.kind !== 'removed') return;
    expect(r.xml).toBe(extension({ delivery: [] }));
    expect(r.xml).toContain('<FieldGroupExtensions />');
    expect(r.xml).not.toContain('AxTableFieldGroupExtension');
    expect(r.detail).toMatch(/last field, so the whole entry was removed/);
  });

  it('keeps the other entries of <FieldGroupExtensions> when one entry is emptied', () => {
    const xml = extension({ delivery: ['ContosoA'], extra: ['ContosoC'] });
    const r = removeFieldFromFieldGroup(xml, { groupName: 'Delivery', fieldName: 'ContosoA' });
    if (r.kind !== 'removed') throw new Error('expected a removal');
    expect(r.xml).toBe(extension({ delivery: [], extra: ['ContosoC'] }));
    expect(r.xml).toContain('<Name>General</Name>');
    expect(r.xml).not.toContain('<FieldGroupExtensions />');
  });

  it('removes a field from an extension-owned group; an emptied own group stays', () => {
    const xml = extension({ delivery: [], own: ['ContosoA', 'ContosoB'] });
    const one = removeFieldFromFieldGroup(xml, { groupName: 'ContosoGroup', fieldName: 'ContosoA' });
    if (one.kind !== 'removed') throw new Error('expected a removal');
    expect(one.xml).toBe(extension({ delivery: [], own: ['ContosoB'] }));

    const last = removeFieldFromFieldGroup(one.xml, { groupName: 'ContosoGroup', fieldName: 'ContosoB' });
    if (last.kind !== 'removed') throw new Error('expected a removal');
    expect(last.xml).toContain('<Name>ContosoGroup</Name>');
    expect(last.xml).toContain('<Fields />');
    expect(last.detail).toMatch(/still exists/);
  });

  it('reports a field that is not in the group, and a group the file does not list', () => {
    const xml = extension({ delivery: ['ContosoA'] });
    const absent = removeFieldFromFieldGroup(xml, { groupName: 'Delivery', fieldName: 'Nope' });
    expect(absent.kind).toBe('absent');
    expect(absent.kind === 'absent' && absent.detail).toContain('Fields listed there: ContosoA');

    const missing = removeFieldFromFieldGroup(xml, { groupName: 'General', fieldName: 'ContosoA' });
    expect(missing.kind).toBe('group-not-found');
    expect(missing.kind === 'group-not-found' && missing.present).toEqual(['Delivery (extends a base group)']);
  });

  it('works on a table too, and declines anything else', () => {
    const table = [
      '<AxTable><Name>ContosoTable</Name><FieldGroups>',
      '<AxTableFieldGroup><Name>Overview</Name><Fields>',
      '<AxTableFieldGroupField><DataField>A</DataField></AxTableFieldGroupField>',
      '<AxTableFieldGroupField><DataField>B</DataField></AxTableFieldGroupField>',
      '</Fields></AxTableFieldGroup></FieldGroups></AxTable>',
    ].join('\n');
    const r = removeFieldFromFieldGroup(table, { groupName: 'Overview', fieldName: 'A' });
    expect(r.kind).toBe('removed');
    expect(r.kind === 'removed' && r.xml).not.toContain('<DataField>A</DataField>');
    expect(removeFieldFromFieldGroup('<AxClass><Name>X</Name></AxClass>', { groupName: 'a', fieldName: 'b' }).kind).toBe('unsupported');
  });
});

describe('remove-field-from-field-group through the file', () => {
  let dir: string;
  let file: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rm-field-group-'));
    file = path.join(dir, 'PurchTable.ContosoExt.xml');
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('undoes an add-field-to-field-group on a base group and writes the file back', async () => {
    fs.writeFileSync(file, extension({ delivery: ['ContosoA'] }));
    const r = await directXmlRemoveFieldFromFieldGroup(file, 'Delivery', 'ContosoA');
    expect(r.success).toBe(true);
    expect(r.message).toMatch(/whole entry was removed/);
    expect(fs.readFileSync(file, 'utf-8').replace(/\r\n/g, '\n').trimEnd()).toBe(extension({ delivery: [] }).trimEnd());
  });

  it('skips with an explanation when there is nothing to remove, and refuses an unknown group', async () => {
    fs.writeFileSync(file, extension({ delivery: ['ContosoA'] }));
    const absent = await directXmlRemoveFieldFromFieldGroup(file, 'Delivery', 'Nope');
    expect(absent.success).toBe(true);
    expect(absent.skipped).toBe(true);
    const missing = await directXmlRemoveFieldFromFieldGroup(file, 'NoSuchGroup', 'ContosoA');
    expect(missing.success).toBe(false);
    expect(missing.message).toMatch(/belongs to the base table/);
  });
});
