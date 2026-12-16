/**
 * modify-index patches AllowDuplicates / AlternateKey on an existing index in place.
 * The D365FO serializer omits both elements when they are No (the default), so an index
 * without them is a normal unique index, not malformed XML.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { directXmlModifyIndex } from '../../src/tools/write/directXmlWriters';

const TABLE = [
  '<?xml version="1.0" encoding="utf-8"?>',
  '<AxTable xmlns:i="http://www.w3.org/2001/XMLSchema-instance">',
  '\t<Name>ContosoRentEquipmentTable</Name>',
  '\t<Indexes>',
  '\t\t<AxTableIndex>',
  '\t\t\t<Name>UniqueIdx</Name>',
  '\t\t\t<Fields>',
  '\t\t\t\t<AxTableIndexField>',
  '\t\t\t\t\t<DataField>EquipmentId</DataField>',
  '\t\t\t\t</AxTableIndexField>',
  '\t\t\t</Fields>',
  '\t\t</AxTableIndex>',
  '\t\t<AxTableIndex>',
  '\t\t\t<Name>DupIdx</Name>',
  '\t\t\t<AllowDuplicates>Yes</AllowDuplicates>',
  '\t\t\t<AlternateKey>Yes</AlternateKey>',
  '\t\t\t<Fields>',
  '\t\t\t\t<AxTableIndexField>',
  '\t\t\t\t\t<DataField>EquipmentId</DataField>',
  '\t\t\t\t</AxTableIndexField>',
  '\t\t\t</Fields>',
  '\t\t</AxTableIndex>',
  '\t</Indexes>',
  '</AxTable>',
  '',
].join('\n');

describe('directXmlModifyIndex', () => {
  let dir: string; let file: string;
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mi-'));
    file = path.join(dir, 'ContosoRentEquipmentTable.xml');
    await fs.writeFile(file, TABLE);
  });
  afterEach(async () => { await fs.rm(dir, { recursive: true, force: true }); });

  it('makes a unique index (no <AllowDuplicates>) non-unique, right after <Name>', async () => {
    const r = await directXmlModifyIndex(file, 'UniqueIdx', true, undefined);
    expect(r?.success).toBe(true);
    const xml = (await fs.readFile(file, 'utf-8')).replace(/\r\n/g, '\n');
    expect(xml).toContain('<Name>UniqueIdx</Name>\n\t\t\t<AllowDuplicates>Yes</AllowDuplicates>\n\t\t\t<Fields>');
  });

  it('asking for the value an index already has writes nothing', async () => {
    const r = await directXmlModifyIndex(file, 'UniqueIdx', false, false);
    expect(r?.success).toBe(true);
    expect(r?.skipped).toBe(true);
    expect(await fs.readFile(file, 'utf-8')).toBe(TABLE);
  });

  it('back to the default removes the elements instead of writing No', async () => {
    const r = await directXmlModifyIndex(file, 'DupIdx', false, false);
    expect(r?.success).toBe(true);
    const xml = (await fs.readFile(file, 'utf-8')).replace(/\r\n/g, '\n');
    const dup = xml.slice(xml.indexOf('<Name>DupIdx'));
    expect(dup).not.toContain('AllowDuplicates');
    expect(dup).not.toContain('AlternateKey');
    expect(xml).toContain('<Name>UniqueIdx</Name>');
  });

  it('adds AlternateKey after AllowDuplicates and leaves the other index alone', async () => {
    await directXmlModifyIndex(file, 'UniqueIdx', true, undefined);
    await directXmlModifyIndex(file, 'UniqueIdx', undefined, true);
    const xml = (await fs.readFile(file, 'utf-8')).replace(/\r\n/g, '\n');
    expect(xml).toContain('<AllowDuplicates>Yes</AllowDuplicates>\n\t\t\t<AlternateKey>Yes</AlternateKey>\n\t\t\t<Fields>');
    expect(xml.slice(xml.indexOf('<Name>DupIdx'))).toContain('<AllowDuplicates>Yes</AllowDuplicates>');
  });

  // The metadata reader drops an element that is out of order without an error, so a flag written
  // after <Fields> is reported as set and read back as No. Order: census of 24,581 shipped indexes.
  const head = (xml: string, name: string): string[] => {
    const at = xml.indexOf(`<Name>${name}</Name>`);
    const block = xml.slice(at, xml.indexOf('</AxTableIndex>', at));
    return [...block.replace(/<Fields>[\s\S]*<\/Fields>/, '<Fields>').matchAll(/<([A-Za-z]+)>/g)].map(m => m[1]);
  };
  const read = async () => (await fs.readFile(file, 'utf-8')).replace(/\r\n/g, '\n');

  it('writes AlternateKey BEFORE <Fields> on a unique index without <AllowDuplicates>', async () => {
    const r = await directXmlModifyIndex(file, 'UniqueIdx', undefined, true);
    expect(r?.success).toBe(true);
    expect(head(await read(), 'UniqueIdx')).toEqual(['Name', 'AlternateKey', 'Fields']);
  });

  it('keeps AllowPageLocks in front of a new AlternateKey and the later properties behind it', async () => {
    await fs.writeFile(file, TABLE.replace(
      '<Name>UniqueIdx</Name>',
      '<Name>UniqueIdx</Name>\n\t\t\t<AllowDuplicates>No</AllowDuplicates>\n\t\t\t<AllowPageLocks>No</AllowPageLocks>\n\t\t\t<ConfigurationKey>ContosoRent</ConfigurationKey>',
    ));
    await directXmlModifyIndex(file, 'UniqueIdx', undefined, true);
    expect(head(await read(), 'UniqueIdx'))
      .toEqual(['Name', 'AllowDuplicates', 'AllowPageLocks', 'AlternateKey', 'ConfigurationKey', 'Fields']);
  });

  it('moves an AlternateKey an earlier version left after <Fields> instead of calling it already set', async () => {
    await fs.writeFile(file, TABLE.replace('</Fields>\n\t\t</AxTableIndex>', '</Fields>\n\t\t\t<AlternateKey>Yes</AlternateKey>\n\t\t</AxTableIndex>'));
    const r = await directXmlModifyIndex(file, 'UniqueIdx', undefined, true);
    expect(r?.skipped).toBeFalsy();
    expect(head(await read(), 'UniqueIdx')).toEqual(['Name', 'AlternateKey', 'Fields']);
  });

  it('keeps the order in a file written on one line', async () => {
    await fs.writeFile(file, TABLE.replace(/\n\t*/g, ''));
    const r = await directXmlModifyIndex(file, 'UniqueIdx', undefined, true);
    expect(r?.success).toBe(true);
    expect(head(await read(), 'UniqueIdx')).toEqual(['Name', 'AlternateKey', 'Fields']);
    await directXmlModifyIndex(file, 'DupIdx', undefined, false);
    expect(head(await read(), 'DupIdx')).toEqual(['Name', 'AllowDuplicates', 'Fields']);
  });

  it('an unknown index is a failure, nothing written', async () => {
    const r = await directXmlModifyIndex(file, 'NoSuchIdx', true, undefined);
    expect(r?.success).toBe(false);
    expect(await fs.readFile(file, 'utf-8')).toBe(TABLE);
  });
});
