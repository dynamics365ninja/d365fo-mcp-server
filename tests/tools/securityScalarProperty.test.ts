/**
 * modify-property Label / Description on a security privilege, duty or role: element order
 * (Name, Description, Label, Tags, then collections), idempotence, removal with an empty value.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { modifySecurityScalarProperty, modifyObjectTagsProperty, securityPropertyRefusal } from '../../src/tools/write/tagsApply';
import { setObjectScalarProperty } from '../../src/tools/xml/tagsEdit';

const PRIVILEGE = [
  '<?xml version="1.0" encoding="utf-8"?>',
  '<AxSecurityPrivilege xmlns:i="http://www.w3.org/2001/XMLSchema-instance">',
  '\t<Name>ContosoRentView</Name>',
  '\t<Label>@ContosoExt:RentView</Label>',
  '\t<DataEntityPermissions />',
  '\t<DirectAccessPermissions />',
  '\t<EntryPoints />',
  '\t<FormControlOverrides />',
  '</AxSecurityPrivilege>',
].join('\r\n');

let dir: string;
let file: string;
const read = () => fs.readFileSync(file, 'utf8');
const names = (xml: string) => [...xml.matchAll(/^\t<(\w+)/gm)].map(m => m[1]);

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-scalar-'));
  file = path.join(dir, 'ContosoRentView.xml');
  fs.writeFileSync(file, PRIVILEGE);
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('modify-property on a security privilege', () => {
  it('places Description, Label and Tags in serializer order', async () => {
    await modifyObjectTagsProperty(file, { propertyPath: 'Tags', propertyValue: 'TICKET-1' });
    await modifySecurityScalarProperty(file, 'security-privilege', { propertyPath: 'Description', propertyValue: '@ContosoExt:RentViewDesc' });
    expect(names(read())).toEqual([
      'Name', 'Description', 'Label', 'Tags', 'DataEntityPermissions', 'DirectAccessPermissions', 'EntryPoints', 'FormControlOverrides',
    ]);
    expect(read()).toContain('\r\n\t<Tags>TICKET-1</Tags>\r\n');
  });

  it('replaces Label in place and is idempotent', async () => {
    const r1 = await modifySecurityScalarProperty(file, 'security-privilege', { propertyPath: 'label', propertyValue: '@ContosoExt:Other' });
    expect(r1?.success).toBe(true);
    expect(read()).toContain('<Label>@ContosoExt:Other</Label>');
    const before = read();
    const r2 = await modifySecurityScalarProperty(file, 'security-privilege', { propertyPath: 'Label', propertyValue: '@ContosoExt:Other' });
    expect(r2?.message).toContain('already');
    expect(read()).toBe(before);
  });

  it('removes the element on an empty value, and is a no-op when absent', async () => {
    await modifySecurityScalarProperty(file, 'security-privilege', { propertyPath: 'Description', propertyValue: 'x & y' });
    expect(read()).toContain('<Description>x &amp; y</Description>');
    await modifySecurityScalarProperty(file, 'security-privilege', { propertyPath: 'Description', propertyValue: '' });
    expect(read()).not.toContain('Description');
    const before = read();
    await modifySecurityScalarProperty(file, 'security-privilege', { propertyPath: 'Description', propertyValue: '' });
    expect(read()).toBe(before);
  });

  it('works on a duty and a role, but leaves extensions and other properties alone', async () => {
    const duty = '<AxSecurityDuty>\n\t<Name>D</Name>\n\t<Privileges />\n</AxSecurityDuty>';
    const r = setObjectScalarProperty(duty, 'Label', '@ContosoExt:D');
    expect(r.xml).toBe('<AxSecurityDuty>\n\t<Name>D</Name>\n\t<Label>@ContosoExt:D</Label>\n\t<Privileges />\n</AxSecurityDuty>');
    expect(setObjectScalarProperty('<AxSecurityRole>\n\t<Name>R</Name>\n</AxSecurityRole>', 'Description', 'd').ok).toBe(true);
    expect(setObjectScalarProperty('<AxSecurityDutyExtension>\n\t<Name>D.X</Name>\n</AxSecurityDutyExtension>', 'Label', 'l').ok).toBe(false);
    expect(await modifySecurityScalarProperty(file, 'security-duty-extension', { propertyPath: 'Label', propertyValue: 'l' })).toBeNull();
    expect(await modifySecurityScalarProperty(file, 'security-privilege', { propertyPath: 'Foo', propertyValue: 'l' })).toBeNull();
    expect(securityPropertyRefusal('security-privilege', 'Foo')).toContain('"Label" or "Description"');
  });
});
