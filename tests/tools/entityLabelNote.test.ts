/**
 * H-006 and its follow-up: the note compared label ids, xppbp compares en-US texts.
 * The entity-security eval took "Customers" under another id than CustCustomerEntity's,
 * got no note, and paid a second build for DataEntityDuplicateLabelCheck.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { XppSymbolIndex } from '../../src/metadata/symbolIndex';
import { entityLabelNote } from '../../src/tools/write/entityLabelNote';
import { guardWrittenFile } from '../../src/tools/write/writtenFileGuard';

let dir: string;
let index: XppSymbolIndex;

const entity = (name: string, label: string, extra = '') =>
  `<?xml version="1.0" encoding="utf-8"?>\n<AxDataEntityView>\n\t<Name>${name}</Name>\n\t<Label>${label}</Label>${extra}\n</AxDataEntityView>\n`;

const label = (labelId: string, labelFileId: string, language: string, text: string) => ({
  labelId, labelFileId, model: 'Foundation', language, text, comment: '', filePath: `K:\\x\\${labelFileId}.${language}.label.txt`,
});

function addEntity(name: string, labelRef: string, extra = '\n\t<DataManagementEnabled>Yes</DataManagementEnabled>', onDisk = true) {
  const filePath = path.join(dir, `${name}.xml`);
  if (onDisk) fs.writeFileSync(filePath, entity(name, labelRef, extra));
  index.addSymbol({ name, type: 'view', signature: 'data-entity', description: labelRef, filePath, model: 'Foundation' } as any);
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-label-'));
  index = new XppSymbolIndex(':memory:', ':memory:');
  index.bulkAddLabels([
    label('@SYS1', 'SYS', 'en-US', 'Customers'),
    label('@SYS2', 'SYS', 'en-US', 'Customers'),
    label('@SYS3', 'SYS', 'en-US', 'customers'),
    label('@SYS4', 'SYS', 'en-US', 'Vendors'),
    label('@SYS4', 'SYS', 'de', 'Customers'),
    label('Cust', 'ContosoExt', 'en-US', 'Customers'),
  ] as any);
});

afterEach(() => {
  index.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const note = (ref: string, name = 'ContosoE') => entityLabelNote(entity(name, ref), name, index);

describe('a data entity with the label text of another', () => {
  it.each(['@SYS1', '@SYS2', '@ContosoExt:Cust'])('%s: the text counts, not the id', ref => {
    addEntity('CustA', '@SYS1');
    expect(note(ref)).toContain(`Label ${ref} ("Customers") has the text of data entity CustA; xppbp reports DataEntityDuplicateLabelCheck`);
  });

  it('finds an entity labelled through a label file', () => {
    addEntity('CustA', '@ContosoExt:Cust');
    expect(note('@SYS1')).toContain('CustA');
  });

  it.each([
    ['another text', '@SYS4'],
    ['another case, which xppbp keeps apart', '@SYS3'],
  ])('says nothing for %s', (_, ref) => {
    addEntity('CustA', '@SYS1');
    expect(note(ref)).toBe('');
  });

  it('leaves out entities outside data management, as xppbp does, and itself', () => {
    addEntity('CustBi', '@SYS1', '');
    addEntity('CustOff', '@SYS1', '\n\t<DataManagementEnabled>No</DataManagementEnabled>');
    addEntity('ContosoE', '@SYS1');
    expect(note('@SYS1')).toBe('');
  });

  it('keeps one whose file cannot be read, and an id the label index does not have', () => {
    addEntity('CustA', '@SYS9', '', false);
    expect(note('@SYS9')).toContain('Label @SYS9 has the text of data entity CustA');
  });

  it('names three and counts the rest', () => {
    for (const n of ['A', 'B', 'C', 'D', 'E']) addEntity(n, '@SYS1');
    expect(note('@SYS2')).toContain('A, B, C and 2 more');
  });

  it('is only for data entities with an index', () => {
    addEntity('CustA', '@SYS1');
    expect(entityLabelNote('<AxTable><Label>@SYS1</Label></AxTable>', 'T', index)).toBe('');
    expect(entityLabelNote(entity('ContosoE', '@SYS1'), 'ContosoE', undefined)).toBe('');
  });

  it('is said by modify-property Label too, and by no other property', async () => {
    addEntity('CustA', '@SYS1');
    const file = path.join(dir, 'ContosoE.xml');
    fs.writeFileSync(file, entity('ContosoE', '@SYS2'));
    const modify = (propertyPath: string, propertyValue: string) => guardWrittenFile(
      file, entity('ContosoE', '@SYS4'), 'modify-property', { objectType: 'data-entity', propertyPath, propertyValue }, index);
    expect(await modify('Label', '@SYS2')).toContain('has the text of data entity CustA');
    expect(await modify('IsPublic', 'Yes')).not.toContain('has the text');
  });
});
