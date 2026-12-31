/** Whole signatures in member lists, the defaults of a new table and labels left in the sandbox. */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { tryBridgeCompletion } from '../../src/bridge/bridgeAdapter';
import { leftoverGeneratedSources, leftoverLabels } from '../../src/eval/assertions';
import { unaskedAutoGroups, unaskedTableProperties } from '../../src/tools/xml/tableBpDefaults';

describe('member names of a class', () => {
  it('takes a signature the bridge cut off or misread from the index', async () => {
    const own = [{ name: 'run', kind: 'method', signature: 'public void run()' }];
    const inherited = [
      { name: 'parmService', kind: 'method', signature: 'public Object parmService(' },
      { name: 'range', kind: 'method', signature: '#Macro' },
      { name: 'gone', kind: 'method', signature: '#Macro' },
    ];
    const bridge = {
      isReady: true, metadataAvailable: true,
      getCompletionMembers: vi.fn(async (name: string) =>
        ({ symbolName: name, symbolType: 'class', members: name === 'ContosoJob' ? own : inherited })),
    };
    const signatures = new Map([
      ['parmservice', 'Object parmService(Object _service = service)'], ['range', 'str range(anytype _from)'],
    ]);
    const reply = await tryBridgeCompletion(bridge as any, 'ContosoJob', undefined, ['ContosoJobBase'],
      owner => (owner === 'ContosoJobBase' ? signatures : new Map()));
    const text = (reply as any).content[0].text as string;
    expect(text).toContain('`public void run()`');
    expect(text).toContain('`Object parmService(Object _service = service)` _(inherited from ContosoJobBase)_');
    expect(text).toContain('`str range(anytype _from)`');
    expect(text).toContain('**gone** _(signature unavailable)_');
  });
});

describe('defaults of a new table', () => {
  it('lists each property the caller did not ask for, and none of a field', () => {
    const xml = [
      '<AxTable>', '\t<Name>ContosoRent</Name>', '\t<Label>@SYS1</Label>', '\t<CacheLookup>Found</CacheLookup>',
      '\t<SaveDataPerCompany>Yes</SaveDataPerCompany>', '\t<Fields>', '\t\t<AxTableField>',
      '\t\t\t<Mandatory>Yes</Mandatory>', '\t\t</AxTableField>', '\t</Fields>', '</AxTable>',
    ].join('\r\n');
    expect(unaskedTableProperties(xml, { label: 'Rent' })).toEqual(['CacheLookup=Found', 'SaveDataPerCompany=Yes']);
  });
});

describe('system field groups of a new table', () => {
  it('lists those that were filled without being asked for', () => {
    const group = (name: string, ...fields: string[]) => `<AxTableFieldGroup>\r\n<Name>${name}</Name>\r\n<Fields>` +
      fields.map(f => `<AxTableFieldGroupField><DataField>${f}</DataField></AxTableFieldGroupField>`).join('') + '</Fields></AxTableFieldGroup>';
    const xml = group('AutoReport', 'RentId', 'Name') + group('AutoLookup', 'RentId') + group('AutoBrowse') + group('Overview', 'Name');
    expect(unaskedAutoGroups(xml, { fieldGroups: [{ name: 'AutoLookup' }] })).toEqual(['AutoReport: RentId, Name']);
  });
});

describe('leftoverLabels', () => {
  let dir = '';
  afterEach(() => { if (dir) fs.rmSync(dir, { recursive: true, force: true }); dir = ''; });

  it('names each label once, without comments', () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'leftover-labels-'));
    expect(leftoverLabels(dir)).toEqual([]);
    for (const language of ['en-US', 'cs']) {
      const folder = path.join(dir, 'AxLabelFile', 'LabelResources', language);
      fs.mkdirSync(folder, { recursive: true });
      fs.writeFileSync(path.join(folder, `ContosoExt.${language}.label.txt`), '\uFEFFRentId=Rent\r\n ;a=b\r\nStatus=Status\r\n');
    }
    expect(leftoverLabels(dir)).toEqual(['RentId', 'Status']);
  });
});

describe('leftoverGeneratedSources', () => {
  it('names the generated X++ of entities that are gone', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'leftover-sources-'));
    try {
      const model = path.join(root, 'ContosoExt');
      const generated = path.join(root, 'bin', 'GeneratedXppSource');
      fs.mkdirSync(path.join(model, 'AxDataEntityView'), { recursive: true });
      expect(leftoverGeneratedSources(model)).toEqual([]);
      fs.mkdirSync(generated, { recursive: true });
      fs.writeFileSync(path.join(model, 'AxDataEntityView', 'ContosoRentEntity.xml'), '');
      for (const entity of ['ContosoRentEntity', 'ContosoOldEntity']) {
        fs.writeFileSync(path.join(generated, `DataEntityView_${entity}+__Persister__.xpp`), '');
      }
      expect(leftoverGeneratedSources(model)).toEqual(['DataEntityView_ContosoOldEntity+__Persister__.xpp']);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
