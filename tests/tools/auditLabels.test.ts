/**
 * labels(action="list", audit=true) — real label files and model files in a scratch
 * directory, real in-memory index. Contoso names only.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import { XppSymbolIndex } from '../../src/metadata/symbolIndex';
import { labelsTool } from '../../src/tools/labels';
import { collectLabelRefs } from '../../src/tools/analysis/auditLabels';

const EN = 'RentId=Rental id\nRentName=Rental name\nRentTitle=Rental name\nUnused=Never used\nFormat=%1 - %2\nEmpty=\n';
const DE = 'RentId=Miet-ID\nRentName=Rental name\nFormat=%1 - %2\nUnused=Nie benutzt\nEmpty=\nRentTitle=Mietname\n';

let root = '';
let index: XppSymbolIndex;
let modelFiles: string[] = [];
const txt = (lang: string) =>
  path.join(root, 'ContosoExt', 'ContosoExt', 'AxLabelFile', 'LabelResources', lang, `ContosoExt.${lang}.label.txt`);

async function write(file: string, body: string) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, body, 'utf-8');
  return file;
}

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'audit-labels-'));
  await write(txt('en-US'), EN);
  await write(txt('de'), DE);
  modelFiles = [
    await write(path.join(root, 'ContosoExt', 'ContosoExt', 'AxTable', 'ContosoRentTable.xml'),
      '<AxTable><Label>@ContosoExt:RentName</Label><HelpText>@ContosoExt:RentTitle</HelpText>' +
      '<Fields><AxTableField><Label>@ContosoExt:RentId</Label></AxTableField></Fields></AxTable>'),
    await write(path.join(root, 'ContosoExt', 'ContosoExt', 'AxClass', 'ContosoRentHelper.xml'),
      '<AxClass><Source>info(strFmt("@ContosoExt:Format", 1, 2)); error("@ContosoExt:Gone"); info("@SYS123");</Source></AxClass>'),
  ];
  index = new XppSymbolIndex(':memory:', ':memory:');
  index.bulkAddLabels(['RentId', 'RentName', 'RentTitle', 'Unused', 'Format', 'Empty'].map(labelId => ({
    labelId, labelFileId: 'ContosoExt', model: 'ContosoExt', language: 'en-US', text: labelId, filePath: txt('en-US'),
  })));
});

afterEach(async () => { index.close(); await fs.rm(root, { recursive: true, force: true }); });

const call = (args: Record<string, unknown>, refs = true) => {
  const symbolIndex = Object.assign(Object.create(index), refs
    ? { getCustomModels: () => ['ContosoExt'], getModelFilePaths: () => modelFiles }
    : { getCustomModels: () => [] });
  return labelsTool(
    { method: 'tools/call', params: { name: 'labels', arguments: { action: 'list', model: 'ContosoExt', ...args } } } as CallToolRequest,
    { symbolIndex } as any,
  );
};
const out = (r: any) => r.content[0].text as string;

describe('labels audit', () => {
  it('reports translation, text and reference findings per label file', async () => {
    const text = out(await call({ params: { audit: true } }));
    expect(text).toContain('# Label audit: model ContosoExt');
    expect(text).toContain('## ContosoExt: 6 label(s), languages en-US, de');
    expect(text).toContain('- Missing en-US translation: 1 (Empty)');
    expect(text).toContain('- Missing de translation: 1 (Empty)');
    // "%1 - %2" has no letters and is not reported; "Rental name" is.
    expect(text).toContain('- de text equal to en-US: 1 (RentName)');
    expect(text).toContain('- Empty en-US text: 1 (Empty)');
    expect(text).toContain('"Rental name": RentName, RentTitle');
    expect(text).toContain('- Not referenced from any custom-model file: 2 (Unused, Empty)');
    expect(text).toContain('## References to labels these files do not define: 1');
    expect(text).toContain('@ContosoExt:Gone');
    expect(text).toContain('2 file(s) of the custom models (ContosoExt)');
  });

  it('accepts audit as a flat argument and caps the ids shown', async () => {
    const text = out(await call({ audit: true, maxResults: 1 }));
    expect(text).toContain('- Not referenced from any custom-model file: 2 (Unused, … 1 more)');
  });

  it('says when references could not be checked', async () => {
    const text = out(await call({ params: { audit: true } }, false));
    expect(text).not.toContain('Not referenced');
    expect(text).toContain('References not checked');
  });

  it('refuses a model without label files', async () => {
    const r: any = await call({ model: 'ContosoOther', params: { audit: true } });
    expect(r.isError).toBe(true);
    expect(out(r)).toContain('no label file of model "ContosoOther"');
  });

  it('still lists without audit', async () => {
    expect(out(await call({ labelFileId: 'ContosoExt' }))).toContain('6 of 6 label(s)');
  });
});

describe('collectLabelRefs', () => {
  it('reads new and legacy references', () => {
    const s = new Map<string, string>();
    collectLabelRefs('"@ContosoExt:A1" @SYS123 @Contoso2:B', s);
    expect([...s.keys()].sort()).toEqual(['contoso2:b', 'contosoext:a1', 'sys:@sys123']);
    expect(s.get('contosoext:a1')).toBe('A1');
    const event = new Map<string, string>();
    collectLabelRefs("[BusinessEvents(classStr(C), 'ContosoExt:Name', \"ContosoExt:Text\", ModuleAxapta::Customer)]", event);
    collectLabelRefs("info('ContosoExt:NoLabel');", event);
    expect([...event.keys()].sort()).toEqual(['contosoext:name', 'contosoext:text']);
  });
});

describe('labels audit of a legacy label file', () => {
  it('matches @XYZ123 references to the "@XYZ123=" lines of a legacy file', async () => {
    const leg = (lang: string) =>
      path.join(root, 'ContosoExt', 'ContosoExt', 'AxLabelFile', 'LabelResources', lang, `CTX.${lang}.label.txt`);
    await write(leg('en-US'), '@CTX1=Used legacy\n@CTX2=Unused legacy\n');
    modelFiles.push(await write(path.join(root, 'ContosoExt', 'ContosoExt', 'AxClass', 'ContosoLegacy.xml'),
      '<AxClass><Source>info("@CTX1"); info("@CTX9");</Source></AxClass>'));
    index.bulkAddLabels([{ labelId: '@CTX1', labelFileId: 'CTX', model: 'ContosoExt', language: 'en-US', text: 'x', filePath: leg('en-US') }]);
    const text = out(await call({ labelFileId: 'CTX', params: { audit: true } }));
    expect(text).toContain('- Not referenced from any custom-model file: 1 (@CTX2)');
    expect(text).toContain('## References to labels these files do not define: 1');
    expect(text).toMatch(/do not define: 1\r?\n@CTX9(\r?\n|$)/);
  });
});
