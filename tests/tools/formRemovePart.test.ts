/**
 * remove-part: the counterpart of add-part. Takes a part reference out of the <Parts> of a
 * form or a form extension. Input is LF text (the writer normalizes the file first).
 */
import { describe, it, expect } from 'vitest';
import { removeFormPartReference } from '../../src/tools/xml/formPartReferenceXml';
import { getRequiredParams } from '../../src/tools/specs/d365foFileOpSpecs';
import { d365foFileTool } from '../../src/server/toolSchemas/d365foFile';

const part = (name: string) => [
  '\t\t<AxFormPartReference xmlns="">',
  `\t\t\t<Name>${name}</Name>`,
  `\t\t\t<MenuItemName>${name}</MenuItemName>`,
  '\t\t</AxFormPartReference>',
];

const form = (parts: string[]) => [
  '<?xml version="1.0" encoding="utf-8"?>',
  '<AxForm xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V6">',
  '\t<Name>ContosoRentTable</Name>',
  '\t<Design />',
  ...(parts.length ? ['\t<Parts>', ...parts, '\t</Parts>'] : ['\t<Parts />']),
  '</AxForm>',
].join('\n');

const extension = [
  '<?xml version="1.0" encoding="utf-8"?>',
  '<AxFormExtension xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V6">',
  '\t<Name>CustTable.ContosoExt</Name>',
  '\t<DataSources />',
  '\t<Parts>',
  '\t\t<AxFormExtensionPartReference xmlns="">',
  '\t\t\t<Name>ContosoRentFactBox</Name>',
  '\t\t\t<FormPartReference>',
  '\t\t\t\t<Name>ContosoRentFactBox</Name>',
  '\t\t\t\t<MenuItemName>ContosoRentFactBox</MenuItemName>',
  '\t\t\t</FormPartReference>',
  '\t\t</AxFormExtensionPartReference>',
  '\t</Parts>',
  '\t<PropertyModifications />',
  '</AxFormExtension>',
].join('\n');

describe('removeFormPartReference', () => {
  it('removes one part and keeps the others byte for byte', () => {
    const r = removeFormPartReference(form([...part('ContosoA'), ...part('ContosoB'), ...part('ContosoC')]), 'contosob');
    expect(r.kind).toBe('removed');
    if (r.kind !== 'removed') return;
    expect(r.xml).toBe(form([...part('ContosoA'), ...part('ContosoC')]));
    expect(r.left).toBe(2);
    expect(r.menuItemName).toBe('ContosoB');
  });

  it('writes <Parts /> when the last part goes', () => {
    const r = removeFormPartReference(form(part('ContosoA')), 'ContosoA');
    expect(r.kind === 'removed' && r.xml).toBe(form([]));
  });

  it('removes a part the extension adds', () => {
    const r = removeFormPartReference(extension, 'ContosoRentFactBox');
    expect(r.kind).toBe('removed');
    if (r.kind !== 'removed') return;
    expect(r.xml).toContain('\t<Parts />\n\t<PropertyModifications />');
    expect(r.xml).not.toContain('ContosoRentFactBox');
  });

  it('refuses a part that is not there, naming the ones that are', () => {
    const r = removeFormPartReference(form(part('ContosoA')), 'ContosoZ');
    expect(r.kind).toBe('refused');
    expect(r.kind === 'refused' && r.reason).toContain("(it has: ContosoA)");
  });

  it('says a base-form part cannot be removed through an extension', () => {
    const r = removeFormPartReference(extension, 'CustTableFactBox');
    expect(r.kind === 'refused' && r.reason).toContain('cannot be removed through an extension');
  });

  it('is not applicable to another root', () => {
    expect(removeFormPartReference('<AxClass><Name>X</Name></AxClass>', 'X').kind).toBe('unsupported');
  });
});

describe('remove-part on the d365fo_file surface', () => {
  it('is published and needs partName', () => {
    expect(JSON.stringify(d365foFileTool.inputSchema)).toContain('"remove-part"');
    expect(getRequiredParams('remove-part')).toEqual(['partName']);
  });
});
