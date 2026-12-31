/**
 * labels export (list + export) and import (update + importFile), XLIFF and CSV.
 * Real .label.txt files in a scratch directory, real in-memory index, Contoso names.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import { XppSymbolIndex } from '../../src/metadata/symbolIndex';
import { labelsTool } from '../../src/tools/labels';
import { exportLabelsTool, importLabelsTool, parseCsv, parseXliff, toCsv } from '../../src/tools/analysis/labelExchange';
import { readLabelFileOnDisk } from '../../src/tools/analysis/labelFileDisk';

vi.mock('../../src/utils/configManager', () => ({
  getConfigManager: () => ({
    ensureLoaded: async () => {},
    getProjectPath: async () => null,
    getModelName: () => 'ContosoExt',
    getDevEnvironmentType: async () => 'traditional',
    getWriteAnchorModel: () => 'ContosoExt',
    getToolProjectSwitch: () => null,
  }),
}));

const EN = 'RentId=Rental id\n ;Shown on the rental form\nRentName=Rental "name", short\nRentNote=Note & <more>\n';
const DE = 'RentId=Miet-ID\nRentName=\n';

let root = '';
let index: XppSymbolIndex;
const txt = (lang: string) =>
  path.join(root, 'ContosoExt', 'ContosoExt', 'AxLabelFile', 'LabelResources', lang, `ContosoExt.${lang}.label.txt`);

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'label-exchange-'));
  for (const [lang, body] of Object.entries({ 'en-US': EN, de: DE })) {
    await fs.mkdir(path.dirname(txt(lang)), { recursive: true });
    await fs.writeFile(txt(lang), body, 'utf-8');
  }
  index = new XppSymbolIndex(':memory:', ':memory:');
  index.bulkAddLabels(['RentId', 'RentName', 'RentNote'].map(labelId => ({
    labelId, labelFileId: 'ContosoExt', model: 'ContosoExt', language: 'en-US', text: labelId, filePath: txt('en-US'),
  })));
});

afterEach(async () => { index.close(); await fs.rm(root, { recursive: true, force: true }); });

const call = (args: Record<string, unknown>) => labelsTool(
  { method: 'tools/call', params: { name: 'labels', arguments: { model: 'ContosoExt', labelFileId: 'ContosoExt', ...args } } } as CallToolRequest,
  { symbolIndex: index } as any,
);
const out = (r: any) => r.content[0].text as string;

describe('labels export', () => {
  it('writes no file on a read-only server, but still answers inline', async () => {
    const outputPath = path.join(root, 'out', 'ContosoExt.csv');
    const run = (args: Record<string, unknown>) => exportLabelsTool({
      method: 'tools/call',
      params: { name: 'labels', arguments: { model: 'ContosoExt', labelFileId: 'ContosoExt', export: 'csv', ...args } },
    } as CallToolRequest, { symbolIndex: index } as any, 'read-only');
    const refused: any = await run({ outputPath });
    expect(refused.isError).toBe(true);
    expect(out(refused)).toContain('read-only');
    await expect(fs.access(path.dirname(outputPath))).rejects.toThrow();
    expect(out(await run({}))).toContain('3 of 3 label(s)');
  });

  it('exports XLIFF 1.2 inline with escaped text, states and notes', async () => {
    const text = out(await call({ action: 'list', params: { export: 'xliff', targetLanguage: 'de' } }));
    expect(text).toContain('3 of 3 label(s) of ContosoExt [ContosoExt] (XLIFF 1.2, en-US → de)');
    expect(text).toContain('source-language="en-US" target-language="de"');
    expect(text).toContain('<trans-unit id="RentId" xml:space="preserve">');
    expect(text).toContain('<target state="translated">Miet-ID</target>');
    expect(text).toContain('<note>Shown on the rental form</note>');
    expect(text).toContain('<source>Note &amp; &lt;more&gt;</source>');
    expect(text).toContain('<target state="needs-translation"></target>');
  });

  it('exports only the labels missing a language, to a file', async () => {
    const outputPath = path.join(root, 'out', 'ContosoExt.de.xlf');
    const text = out(await call({ action: 'list', params: { export: 'xliff', missingLanguage: 'de', outputPath } }));
    expect(text).toContain('2 of 3 label(s)');
    const xlf = parseXliff(await fs.readFile(outputPath, 'utf-8'));
    expect(xlf.targetLanguage).toBe('de');
    expect(xlf.units.map(u => u.id)).toEqual(['RentName', 'RentNote']);
  });

  it('exports CSV with one column per language and quoted cells', async () => {
    const file = await readLabelFileOnDisk(index, 'ContosoExt', 'ContosoExt');
    if ('error' in file) throw new Error(file.error);
    const csv = toCsv(file, ['en-US', 'de'], [...file.rows.keys()]);
    expect(csv.startsWith('\uFEFFlabelId,comment,en-US,de\r\n')).toBe(true);
    expect(csv).toContain('RentName,,"Rental ""name"", short",\r\n');
    expect(parseCsv(csv)[2]).toEqual(['RentName', '', 'Rental "name", short', '']);
  });

  it('needs a target language for XLIFF', async () => {
    const r: any = await call({ action: 'list', params: { export: 'xliff' } });
    expect(r.isError).toBe(true);
    expect(out(r)).toContain('needs targetLanguage');
  });
});

describe('labels import', () => {
  const xliff = (units: string) =>
    `<?xml version="1.0"?><xliff version="1.2"><file original="ContosoExt" source-language="en-US" target-language="de"><body>${units}</body></file></xliff>`;

  it('dry run lists the changes and writes nothing', async () => {
    const importFile = path.join(root, 'in.xlf');
    await fs.writeFile(importFile, xliff(
      '<trans-unit id="RentId"><source>Rental id</source><target>Miet-ID</target></trans-unit>' +
      '<trans-unit id="RentName"><source>x</source><target>Mietname &amp; Kurz</target></trans-unit>' +
      '<trans-unit id="RentNote"><source>x</source><target></target></trans-unit>' +
      '<trans-unit id="ContosoGone"><source>x</source><target>Weg</target></trans-unit>'));
    const text = out(await call({ action: 'update', params: { importFile, dryRun: true } }));
    expect(text).toContain('1 text(s) to change, 1 already equal, 1 id(s) not in the label file skipped (ContosoGone)');
    expect(text).toContain('- RentName [de]: "" → "Mietname & Kurz"');
    expect(text).toContain('Dry run: nothing written');
    expect(await fs.readFile(txt('de'), 'utf-8')).toBe(DE);
  });

  it('writes each language through the label update, restricted to that language', async () => {
    const importFile = path.join(root, 'in.csv');
    await fs.writeFile(importFile, 'labelId;comment;en-US;de\nRentId;;Rental id;Miet-Kennung\nRentNote;;Note & <more>;Notiz\n');
    const calls: any[] = [];
    const write = async (req: CallToolRequest) => { calls.push(req.params.arguments); return { content: [{ type: 'text', text: '✅ ok' }] }; };
    const res: any = await importLabelsTool(
      { method: 'tools/call', params: { name: 'labels', arguments: { model: 'ContosoExt', labelFileId: 'ContosoExt', importFile } } } as CallToolRequest,
      { symbolIndex: index } as any, write as any);
    expect(res.isError).toBeFalsy();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ languages: ['de'], overwriteExisting: true, packageName: 'ContosoExt', packagePath: root });
    expect(calls[0].labels).toEqual([
      { labelId: 'RentId', translations: [{ language: 'de', text: 'Miet-Kennung' }] },
      { labelId: 'RentNote', translations: [{ language: 'de', text: 'Notiz' }] },
    ]);
  });

  it('writes the label file end to end', async () => {
    const importFile = path.join(root, 'in.xlf');
    await fs.writeFile(importFile, xliff('<trans-unit id="RentName"><source>x</source><target>Mietname</target></trans-unit>'));
    const r: any = await call({ action: 'update', params: { importFile } });
    expect(r.isError).toBeFalsy();
    const de = await fs.readFile(txt('de'), 'utf-8');
    expect(de).toContain('RentName=Mietname');
    expect(de).toContain('RentId=Miet-ID');
    expect(await fs.readFile(txt('en-US'), 'utf-8')).toContain('RentName=Rental "name", short');
  });

  it('never writes a line break into a .label.txt', async () => {
    const importFile = path.join(root, 'in.csv');
    await fs.writeFile(importFile, 'labelId,de\nRentName,"Miet\nname"\nRentNote,Notiz\n');
    const r: any = await call({ action: 'update', params: { importFile } });
    expect(out(r)).toContain('line break');
    expect(out(r)).toContain('RentName');
    const de = await fs.readFile(txt('de'), 'utf-8');
    expect(de).toContain('RentNote=Notiz');
    expect(de).not.toMatch(/^name\r?$/m);
    expect(de).toMatch(/^RentName=\r?$/m);
  });

  it('refuses an XLIFF of another label file', async () => {
    const importFile = path.join(root, 'in.xlf');
    await fs.writeFile(importFile, xliff('').replace('original="ContosoExt"', 'original="ContosoCore"'));
    const r: any = await call({ action: 'update', params: { importFile } });
    expect(r.isError).toBe(true);
    expect(out(r)).toContain('label file "ContosoCore"');
  });
});
