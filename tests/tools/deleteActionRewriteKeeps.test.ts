/**
 * add-delete-action on an existing entry changes the type and nothing else.
 *
 * A change of DeleteAction rebuilt the entry from the call's arguments alone: its
 * Relation and Tags were dropped and its Table fell back to the entry name. A call
 * that changed nothing did not say skipped, and removing the last entry left
 * `<DeleteActions></DeleteActions>` instead of the serializer's `<DeleteActions />`.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { directXmlDeleteAction } from '../../src/tools/write/directXmlWriters';

const ENTRY =
  '\t\t<AxTableDeleteAction>\n' +
  '\t\t\t<Name>ContosoLineAction</Name>\n' +
  '\t\t\t<DeleteAction>Cascade</DeleteAction>\n' +
  '\t\t\t<Relation>ContosoHeader</Relation>\n' +
  '\t\t\t<Table>ContosoLine</Table>\n' +
  '\t\t\t<Tags>Contoso</Tags>\n' +
  '\t\t</AxTableDeleteAction>\n';

const tableXml = (actions: string) =>
  '<?xml version="1.0" encoding="utf-8"?>\n<AxTable xmlns:i="http://www.w3.org/2001/XMLSchema-instance">\n' +
  '\t<Name>ContosoHeader</Name>\n' +
  (actions ? `\t<DeleteActions>\n${actions}\t</DeleteActions>\n` : '\t<DeleteActions />\n') +
  '\t<Fields />\n</AxTable>\n';

let dir: string;
let file: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'delete-action-'));
  file = path.join(dir, 'ContosoHeader.xml');
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('directXmlDeleteAction on an existing entry', () => {
  it('keeps Table, Relation and Tags when only the type changes', async () => {
    fs.writeFileSync(file, tableXml(ENTRY));
    const r = await directXmlDeleteAction(file, 'add', 'ContosoLineAction', undefined, 'Restricted');
    expect(r?.success).toBe(true);
    expect(r?.skipped).toBeFalsy();
    const xml = fs.readFileSync(file, 'utf-8');
    expect(xml).toContain('<DeleteAction>Restricted</DeleteAction>');
    expect(xml).toContain('<Relation>ContosoHeader</Relation>');
    expect(xml).toContain('<Table>ContosoLine</Table>');
    expect(xml).toContain('<Tags>Contoso</Tags>');
    expect(r?.message).toContain('on ContosoLine');
  });

  it('uses a Table and Relation the call does send', async () => {
    fs.writeFileSync(file, tableXml(ENTRY));
    await directXmlDeleteAction(file, 'add', 'ContosoLineAction', 'ContosoOtherLine', 'Restricted', 'ContosoOther');
    const xml = fs.readFileSync(file, 'utf-8');
    expect(xml).toContain('<Table>ContosoOtherLine</Table>');
    expect(xml).toContain('<Relation>ContosoOther</Relation>');
  });

  it('reports skipped and writes nothing when the type is the same', async () => {
    fs.writeFileSync(file, tableXml(ENTRY));
    const before = fs.readFileSync(file, 'utf-8');
    const r = await directXmlDeleteAction(file, 'add', 'ContosoLineAction', undefined, 'Cascade');
    expect(r?.success).toBe(true);
    expect(r?.skipped).toBe(true);
    expect(fs.readFileSync(file, 'utf-8')).toBe(before);
  });

  it('reports skipped when removing an entry that is not there', async () => {
    fs.writeFileSync(file, tableXml(''));
    const r = await directXmlDeleteAction(file, 'remove', 'ContosoMissing', undefined, undefined);
    expect(r?.skipped).toBe(true);
  });

  it('writes <DeleteActions /> when the last entry is removed', async () => {
    fs.writeFileSync(file, tableXml(ENTRY));
    await directXmlDeleteAction(file, 'remove', 'ContosoLineAction', undefined, undefined);
    const xml = fs.readFileSync(file, 'utf-8');
    expect(xml).toContain('<DeleteActions />');
    expect(xml).not.toContain('<DeleteActions>');
  });
});
