/**
 * rename-control on a form extension: the control name, its wrapper name and every
 * <Parent>/<PreviousSibling> that points at it, in one write; and the modify-property Name message
 * that now names this operation.
 */

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { renameFormExtensionControl } from '../../src/utils/formExtensionControlRename';
import { upsertFormControlProperty } from '../../src/utils/formControlPropertyXml';
import { directXmlRenameControl } from '../../src/tools/write/directXmlWriters';

const EXTENSION = [
  '<?xml version="1.0" encoding="utf-8"?>',
  '<AxFormExtension xmlns:i="http://www.w3.org/2001/XMLSchema-instance">',
  '\t<Name>PurchOrder.ContosoExt</Name>',
  '\t<ControlModifications />',
  '\t<Controls>',
  '\t\t<AxFormExtensionControl xmlns="">',
  '\t\t\t<Name>FormExtensionControlab12cd34e</Name>',
  '\t\t\t<FormControl xmlns="" i:type="AxFormTabPageControl">',
  '\t\t\t\t<Name>FormTabPageControl1</Name>',
  '\t\t\t\t<Pattern>FieldsFieldGroups</Pattern>',
  '\t\t\t\t<PatternVersion>1.1</PatternVersion>',
  '\t\t\t\t<Type>TabPage</Type>',
  '\t\t\t\t<FormControlExtension i:nil="true" />',
  '\t\t\t\t<Controls>',
  '\t\t\t\t\t<AxFormControl xmlns="" i:type="AxFormGroupControl">',
  '\t\t\t\t\t\t<Name>FormGroupControl1</Name>',
  '\t\t\t\t\t\t<Type>Group</Type>',
  '\t\t\t\t\t\t<FormControlExtension i:nil="true" />',
  '\t\t\t\t\t\t<Controls />',
  '\t\t\t\t\t</AxFormControl>',
  '\t\t\t\t</Controls>',
  '\t\t\t</FormControl>',
  '\t\t\t<Parent>TabHeader</Parent>',
  '\t\t\t<PositionType>AfterItem</PositionType>',
  '\t\t\t<PreviousSibling>TabHeaderDelivery</PreviousSibling>',
  '\t\t</AxFormExtensionControl>',
  '\t\t<AxFormExtensionControl xmlns="">',
  '\t\t\t<Name>ContosoSecondTabExtension</Name>',
  '\t\t\t<FormControl xmlns="" i:type="AxFormTabPageControl">',
  '\t\t\t\t<Name>ContosoSecondTab</Name>',
  '\t\t\t\t<Type>TabPage</Type>',
  '\t\t\t\t<FormControlExtension i:nil="true" />',
  '\t\t\t</FormControl>',
  '\t\t\t<Parent>TabHeader</Parent>',
  '\t\t\t<PositionType>AfterItem</PositionType>',
  '\t\t\t<PreviousSibling>FormTabPageControl1</PreviousSibling>',
  '\t\t</AxFormExtensionControl>',
  '\t\t<AxFormExtensionControl xmlns="">',
  '\t\t\t<Name>ContosoPinnedNote</Name>',
  '\t\t\t<FormControl xmlns="" i:type="AxFormStringControl">',
  '\t\t\t\t<Name>ContosoNote</Name>',
  '\t\t\t\t<Type>String</Type>',
  '\t\t\t\t<FormControlExtension i:nil="true" />',
  '\t\t\t</FormControl>',
  '\t\t\t<Parent>FormTabPageControl1</Parent>',
  '\t\t</AxFormExtensionControl>',
  '\t</Controls>',
  '\t<DataSourceModifications />',
  '\t<DataSources />',
  '\t<Parts />',
  '</AxFormExtension>',
  '',
].join('\n');

describe('renameFormExtensionControl', () => {
  it('renames the control, its generated wrapper and the references to it', () => {
    const r = renameFormExtensionControl(EXTENSION, { controlName: 'FormTabPageControl1', newName: 'ContosoDeliveryExtraTab' });
    expect(r.kind).toBe('renamed');
    if (r.kind !== 'renamed') return;

    expect(r.xml).toContain('<Name>ContosoDeliveryExtraTab</Name>');
    // The designer's random wrapper is replaced by the derived one.
    expect(r.xml).toContain('<Name>ContosoDeliveryExtraTabExtension</Name>');
    expect(r.xml).not.toContain('FormExtensionControlab12cd34e');
    // The second tab was placed after the renamed one, and the note sits in it as a child.
    expect(r.xml).toContain('<PreviousSibling>ContosoDeliveryExtraTab</PreviousSibling>');
    expect(r.xml).toContain('<Parent>ContosoDeliveryExtraTab</Parent>');
    // Nothing still points at the old name, and an unrelated sibling reference is untouched.
    expect(r.xml).not.toContain('FormTabPageControl1');
    expect(r.xml).toContain('<PreviousSibling>TabHeaderDelivery</PreviousSibling>');
    expect(r.detail).toMatch(/wrapper FormExtensionControlab12cd34e → ContosoDeliveryExtraTabExtension/);
    expect(r.detail).toMatch(/<PreviousSibling> of 'ContosoSecondTab'/);
    expect(r.detail).toMatch(/<Parent> of 'ContosoNote'/);
  });

  it('changes nothing else: the diff is the renamed names only', () => {
    const r = renameFormExtensionControl(EXTENSION, { controlName: 'FormTabPageControl1', newName: 'ContosoDeliveryExtraTab' });
    if (r.kind !== 'renamed') throw new Error('expected a rename');
    const before = EXTENSION.split('\n');
    const after = r.xml.split('\n');
    expect(after).toHaveLength(before.length);
    const changed = before.filter((l, i) => l !== after[i]);
    // The wrapper name, the control name, the <PreviousSibling> of the second tab and the <Parent> of the note.
    expect(changed.map(l => l.trim())).toEqual([
      '<Name>FormExtensionControlab12cd34e</Name>',
      '<Name>FormTabPageControl1</Name>',
      '<PreviousSibling>FormTabPageControl1</PreviousSibling>',
      '<Parent>FormTabPageControl1</Parent>',
    ]);
  });

  it('renames a nested control, which has no wrapper', () => {
    const r = renameFormExtensionControl(EXTENSION, { controlName: 'FormGroupControl1', newName: 'ContosoDeliveryExtraGroup' });
    expect(r.kind).toBe('renamed');
    if (r.kind !== 'renamed') return;
    expect(r.xml).toContain('<Name>ContosoDeliveryExtraGroup</Name>');
    expect(r.xml).toContain('<Name>FormExtensionControlab12cd34e</Name>');
  });

  it('keeps a wrapper name somebody chose by hand, and says so', () => {
    const r = renameFormExtensionControl(EXTENSION, { controlName: 'ContosoNote', newName: 'ContosoMemo' });
    if (r.kind !== 'renamed') throw new Error('expected a rename');
    expect(r.xml).toContain('<Name>ContosoPinnedNote</Name>');
    expect(r.notes.join(' ')).toMatch(/wrapper name "ContosoPinnedNote" looks chosen by hand/);
  });

  it('refuses a name that is taken, invalid, or belongs to a base control', () => {
    expect(renameFormExtensionControl(EXTENSION, { controlName: 'FormTabPageControl1', newName: 'ContosoSecondTab' }).kind).toBe('refused');
    expect(renameFormExtensionControl(EXTENSION, { controlName: 'FormTabPageControl1', newName: 'Bad Name' }).kind).toBe('refused');
    const base = renameFormExtensionControl(EXTENSION, { controlName: 'TabHeader', newName: 'ContosoTabs' });
    expect(base.kind).toBe('not-found');
    expect(base.kind === 'not-found' && base.present).toContain('FormTabPageControl1');
  });

  it('is idempotent: a second run finds only the new name and changes nothing', () => {
    const first = renameFormExtensionControl(EXTENSION, { controlName: 'FormTabPageControl1', newName: 'ContosoDeliveryExtraTab' });
    if (first.kind !== 'renamed') throw new Error('expected a rename');
    expect(renameFormExtensionControl(first.xml, { controlName: 'FormTabPageControl1', newName: 'ContosoDeliveryExtraTab' }).kind).toBe('unchanged');
  });

  it('counts other occurrences it did not touch (X++ source) and flags AutoDeclaration', () => {
    const withCode = EXTENSION.replace(
      '\t<DataSourceModifications />',
      '\t<DataSourceModifications />\n\t<!-- ref -->',
    ).replace('\t\t\t\t<Type>TabPage</Type>\n\t\t\t\t<FormControlExtension i:nil="true" />\n\t\t\t\t<Controls>',
      '\t\t\t\t<AutoDeclaration>Yes</AutoDeclaration>\n\t\t\t\t<Type>TabPage</Type>\n\t\t\t\t<FormControlExtension i:nil="true" />\n\t\t\t\t<Controls>')
      .replace('</AxFormExtension>', '\t<!-- FormTabPageControl1.visible(false) -->\n</AxFormExtension>');
    const r = renameFormExtensionControl(withCode, { controlName: 'FormTabPageControl1', newName: 'ContosoDeliveryExtraTab' });
    if (r.kind !== 'renamed') throw new Error('expected a rename');
    expect(r.notes.join('\n')).toMatch(/1 other occurrence\(s\) of "FormTabPageControl1"/);
    expect(r.notes.join('\n')).toMatch(/AutoDeclaration=Yes/);
  });

  it('declines a file that is not an AxFormExtension', () => {
    expect(renameFormExtensionControl('<AxForm><Name>X</Name></AxForm>', { controlName: 'A', newName: 'B' }).kind).toBe('unsupported');
  });
});

describe('rename-control through the file', () => {
  let dir: string;
  let file: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rename-control-'));
    file = path.join(dir, 'PurchOrder.ContosoExt.xml');
    fs.writeFileSync(file, EXTENSION);
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('writes the rename and reports it', async () => {
    const r = await directXmlRenameControl(file, 'FormTabPageControl1', 'ContosoDeliveryExtraTab');
    expect(r.success).toBe(true);
    expect(r.message).toContain('renamed control');
    expect(fs.readFileSync(file, 'utf-8')).toContain('<Name>ContosoDeliveryExtraTabExtension</Name>');
  });

  it('refuses the base control with the controls the extension does define, and writes nothing', async () => {
    const r = await directXmlRenameControl(file, 'TabHeader', 'ContosoTabs');
    expect(r.success).toBe(false);
    expect(r.message).toMatch(/Controls this extension defines:.*FormTabPageControl1/);
    expect(fs.readFileSync(file, 'utf-8').replace(/\r\n/g, '\n')).toBe(EXTENSION.trimEnd() + '\n');
  });
});

describe('modify-property on a control Name points at rename-control', () => {
  it('names the real operation on an extension, and the replace route on a form', () => {
    const onExtension = upsertFormControlProperty(EXTENSION, 'ContosoNote', 'Name', 'Other');
    expect(onExtension && !onExtension.ok && onExtension.reason).toMatch(/operation="rename-control"/);
    expect(onExtension && !onExtension.ok && onExtension.reason).toMatch(/rename "ContosoNote".*as controlName/);

    const form = [
      '<AxForm><Name>X</Name><Design><Controls>',
      '<AxFormControl xmlns="" i:type="AxFormStringControl"><Name>Foo</Name><Type>String</Type>',
      '<FormControlExtension i:nil="true" /></AxFormControl>',
      '</Controls></Design></AxForm>',
    ].join('\n');
    const onForm = upsertFormControlProperty(form, 'Foo', 'Name', 'Bar');
    expect(onForm && !onForm.ok && onForm.reason).toMatch(/remove-control, then add-control/);
    expect(onForm && !onForm.ok && onForm.reason).not.toMatch(/\(rename,/);
  });
});
