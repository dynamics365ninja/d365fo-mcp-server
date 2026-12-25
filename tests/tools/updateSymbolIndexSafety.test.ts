/**
 * What re-indexing one file must not do: fail because another process is writing, or touch
 * an object that lives in another file.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { spawn } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { XppSymbolIndex } from '../../src/metadata/symbolIndex';
import { indexOneFile } from '../../src/tools/sdlc/updateSymbolIndex';

const TABLE = `<?xml version="1.0" encoding="utf-8"?>
<AxTable xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
  <Name>ContosoRentOrderTable</Name>
  <Fields>
    <AxTableField i:type="AxTableFieldString"><Name>CustAccount</Name></AxTableField>
  </Fields>
  <Relations>
    <AxTableRelation><Name>CustTable</Name><RelatedTable>CustTable</RelatedTable></AxTableRelation>
  </Relations>
</AxTable>`;

let root: string;
let index: XppSymbolIndex;
let tableFile: string;

const fileUnder = (dir: string) =>
  path.join(root, dir, 'ContosoExt', 'ContosoExt', 'AxTable', 'ContosoRentOrderTable.xml');
const reindex = (file: string) => indexOneFile(file, { symbolIndex: index } as any);
const count = (table: string) => (index.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;

beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'reindex-safety-'));
  tableFile = fileUnder('packages');
  fs.mkdirSync(path.dirname(tableFile), { recursive: true });
  fs.writeFileSync(tableFile, TABLE);
  index = new XppSymbolIndex(path.join(root, 'index.db'), path.join(root, 'labels.db'));
  await reindex(tableFile);
});

afterEach(() => {
  vi.restoreAllMocks();
  index.close();
  fs.rmSync(root, { recursive: true, force: true });
});

/** Another process takes the write lock and gives it back after `ms`. */
async function lockIndexFor(ms: number): Promise<{ released: Promise<unknown> }> {
  const script = `
    const db = new (require('node:sqlite').DatabaseSync)(process.argv[1]);
    db.exec('BEGIN IMMEDIATE');
    process.stdout.write('locked');
    setTimeout(() => { db.exec('COMMIT'); db.close(); }, ${ms});`;
  const child = spawn(process.execPath, ['-e', script, path.join(root, 'index.db')]);
  const released = new Promise(resolve => child.on('exit', resolve));
  await new Promise(resolve => child.stdout.once('data', resolve));
  return { released };
}

describe('while another process writes to the index', () => {
  it('waits and then indexes the file', async () => {
    const { released } = await lockIndexFor(500);
    const result = await reindex(tableFile);
    await released;
    expect(result.text).toContain('Symbol index updated');
  });

  it('waits and then cleans up a deleted file', async () => {
    fs.rmSync(tableFile);
    const { released } = await lockIndexFor(500);
    const result = await reindex(tableFile);
    await released;
    expect(result.text).toContain('File deleted');
    expect(count('symbols')).toBe(0);
  });
});

describe('a path that does not exist', () => {
  it('leaves the object of the same name in another folder alone', async () => {
    const result = await reindex(fileUnder('wrong-root'));
    expect(result.text).toContain('no stale entries found');
    expect(count('symbols')).toBe(2);
    expect(count('table_relations')).toBe(1);
  });

  it('removes detail rows whose object is no longer in the index', async () => {
    index.db.exec('DELETE FROM symbols');
    const result = await reindex(fileUnder('wrong-root'));
    expect(result.text).toContain('1 detail row(s)');
    expect(count('table_relations')).toBe(0);
  });
});

it('removes a deleted object completely or not at all', async () => {
  fs.rmSync(tableFile);
  vi.spyOn(index, 'forgetIndexedFile').mockImplementation(() => {
    throw new Error('disk full');
  });
  const result = await reindex(tableFile);
  expect(result.isError).toBe(true);
  expect(count('symbols')).toBe(2);
  expect(count('table_relations')).toBe(1);
});

it('reports how many symbols it wrote, without the detail rows', async () => {
  const result = await reindex(tableFile);
  // The table and its field. The relation is a detail row.
  expect(result.text).toContain('Inserted: 2 symbols');
});
