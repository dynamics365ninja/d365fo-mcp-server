/**
 * modify-field on a data-entity-extension inserts a missing property in the order the metamodel
 * serializes AxDataEntityViewMappedField / AxDataEntityViewUnmappedField:
 * AccessModifier, AllowEdit, AllowEditOnCreate, ConfigurationKey, CountryRegionCodes,
 * CountryRegionContextField, FeatureClass, GroupPrompt, HelpText, IsObsolete, Label, Mandatory,
 * RelationContext, Tags, then the binding. An element placed before an earlier sibling is dropped
 * by the platform's reader without a word, so the anchor must be the last element that PRECEDES it.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { directXmlSetEntityExtensionFieldProps } from '../../src/tools/write/directXmlWriters';

let dir: string;
let file: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ext-field-order-'));
  file = path.join(dir, 'ContosoRentEntity.ContosoExt_Extension.xml');
});
afterEach(async () => { await fs.rm(dir, { recursive: true, force: true }); });

const extension = (children: string[]) =>
  '<?xml version="1.0" encoding="utf-8"?>\n<AxDataEntityViewExtension xmlns:i="http://www.w3.org/2001/XMLSchema-instance">\n' +
  '\t<Name>ContosoRentEntity.ContosoExt</Name>\n\t<FieldGroupExtensions />\n\t<Fields>\n' +
  '\t\t<AxDataEntityViewField xmlns=""\n\t\t\ti:type="AxDataEntityViewMappedField">\n\t\t\t<Name>ContosoRentDate</Name>\n' +
  children.map(c => `\t\t\t${c}\n`).join('') +
  '\t\t\t<DataField>RentDate</DataField>\n\t\t\t<DataSource>ContosoRentTable</DataSource>\n\t\t</AxDataEntityViewField>\n' +
  '\t</Fields>\n</AxDataEntityViewExtension>\n';

const order = (xml: string) => [...xml.matchAll(/^\t\t\t<(\w+)>/gm)].map(m => m[1]);

describe('modify-field on a data-entity-extension keeps serializer order', () => {
  it('HelpText goes after a FeatureClass, not before it', async () => {
    await fs.writeFile(file, extension(['<AllowEditOnCreate>Yes</AllowEditOnCreate>', '<FeatureClass>ContosoFeature</FeatureClass>', '<Label>@ContosoExt:Date</Label>']));
    const r = await directXmlSetEntityExtensionFieldProps(file, 'ContosoRentDate', { HelpText: '@ContosoExt:DateHelp' });
    expect(r?.success).toBe(true);
    expect(order(await fs.readFile(file, 'utf-8'))).toEqual(
      ['Name', 'AllowEditOnCreate', 'FeatureClass', 'HelpText', 'Label', 'DataField', 'DataSource']);
  });

  it('Mandatory goes before a Tags that the field already carries', async () => {
    await fs.writeFile(file, extension(['<Label>@ContosoExt:Date</Label>', '<Tags>ABC-1</Tags>']));
    const r = await directXmlSetEntityExtensionFieldProps(file, 'ContosoRentDate', { Mandatory: 'Yes' });
    expect(r?.success).toBe(true);
    expect(order(await fs.readFile(file, 'utf-8'))).toEqual(['Name', 'Label', 'Mandatory', 'Tags', 'DataField', 'DataSource']);
  });

  it('Mandatory goes before a Tags even when the field has no other property', async () => {
    await fs.writeFile(file, extension(['<Tags>ABC-1</Tags>']));
    await directXmlSetEntityExtensionFieldProps(file, 'ContosoRentDate', { Mandatory: 'Yes' });
    expect(order(await fs.readFile(file, 'utf-8'))).toEqual(['Name', 'Mandatory', 'Tags', 'DataField', 'DataSource']);
  });

  it('Label goes before a Tags and after a HelpText', async () => {
    await fs.writeFile(file, extension(['<HelpText>@ContosoExt:DateHelp</HelpText>', '<Tags>ABC-1</Tags>']));
    await directXmlSetEntityExtensionFieldProps(file, 'ContosoRentDate', { Label: '@ContosoExt:Date' });
    expect(order(await fs.readFile(file, 'utf-8'))).toEqual(['Name', 'HelpText', 'Label', 'Tags', 'DataField', 'DataSource']);
  });

  it('AllowEdit goes first, before everything but the name', async () => {
    await fs.writeFile(file, extension(['<AllowEditOnCreate>Yes</AllowEditOnCreate>', '<Label>@ContosoExt:Date</Label>']));
    await directXmlSetEntityExtensionFieldProps(file, 'ContosoRentDate', { AllowEdit: 'No' });
    expect(order(await fs.readFile(file, 'utf-8'))).toEqual(['Name', 'AllowEdit', 'AllowEditOnCreate', 'Label', 'DataField', 'DataSource']);
  });

  it('Label="" removes the <Label> element and leaves the rest intact', async () => {
    const xml = extension(['<AllowEditOnCreate>Yes</AllowEditOnCreate>', '<HelpText>@ContosoExt:Help</HelpText>', '<Label>@ContosoExt:Date</Label>']);
    await fs.writeFile(file, xml);
    const r = await directXmlSetEntityExtensionFieldProps(file, 'ContosoRentDate', { Label: '' });
    expect(r?.success).toBe(true);
    const result = await fs.readFile(file, 'utf-8');
    expect(result).not.toContain('<Label>');
    expect(result).toContain('<HelpText>@ContosoExt:Help</HelpText>');
    expect(order(result)).toEqual(['Name', 'AllowEditOnCreate', 'HelpText', 'DataField', 'DataSource']);
  });

  it('Label="" is a no-op when the element is already absent', async () => {
    const xml = extension(['<AllowEditOnCreate>Yes</AllowEditOnCreate>']);
    await fs.writeFile(file, xml);
    const r = await directXmlSetEntityExtensionFieldProps(file, 'ContosoRentDate', { Label: '' });
    expect(r?.success).toBe(true);
    expect(await fs.readFile(file, 'utf-8')).toBe(xml);
  });
});
