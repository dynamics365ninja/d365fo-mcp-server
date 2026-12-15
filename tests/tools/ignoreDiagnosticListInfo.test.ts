/**
 * get_object_info(objectType="ignore-diagnostic-list"): reads a model's BP suppression
 * list from disk — entries, filters, and a clear answer when the file is missing.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';

const state = { root: '' };

vi.mock('../../src/utils/configManager', () => {
  const manager = {
    ensureLoaded: async () => {},
    getModelName: () => 'ContosoExt',
    getAutoDetectedModelName: async () => 'ContosoExt',
    getCustomPackagesPath: async () => state.root,
    getPackagePath: () => state.root,
    getMicrosoftPackagesPath: async () => null,
  };
  return {
    getConfigManager: vi.fn(() => manager),
    fallbackPackagePath: () => state.root,
    extractModelFromFilePath: () => null,
  };
});

import { getIgnoreDiagnosticListInfoTool, renderSuppressionList } from '../../src/tools/readers/ignoreDiagnosticListInfo';
import { OBJECT_INFO_TYPES, READER_DISPATCH } from '../../src/tools/readers/objectInfoRegistry';
import { listDiagnosticSuppressions } from '../../src/utils/ignoreDiagnosticListXml';

const diagnostic = (p: string, moniker: string, justification: string, severity = 'Warning') =>
  `\t\t<Diagnostic>\n\t\t\t<DiagnosticType>BestPractices</DiagnosticType>\n` +
  `\t\t\t<Severity>${severity}</Severity>\n\t\t\t<Path>${p}</Path>\n` +
  `\t\t\t<Moniker>${moniker}</Moniker>\n\t\t\t<Justification>${justification}</Justification>\n\t\t</Diagnostic>\n`;

const LIST_XML =
  `<?xml version="1.0" encoding="utf-8"?>\n<IgnoreDiagnostics>\n\t<Name>ContosoExt_BPSuppressions</Name>\n\t<Items>\n` +
  diagnostic('dynamics://SecurityPrivilege/ContosoRentMaintain', 'BPErrorPrivilegeNotCoveredByDuty', 'Linked in UI') +
  diagnostic('dynamics://Table/ContosoRentTable', 'BPErrorTableNoPrimaryIndex', 'Staging table', 'Error') +
  `\t</Items>\n</IgnoreDiagnostics>\n`;

const req = (args: Record<string, unknown>) =>
  ({ method: 'tools/call', params: { name: 'get_ignore_diagnostic_list_info', arguments: args } }) as any;
const text = (r: any) => r.content[0].text as string;

let tmp: string;
beforeEach(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'idl-'));
  state.root = tmp;
  const dir = path.join(tmp, 'ContosoExt', 'ContosoExt', 'AxIgnoreDiagnosticList');
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, 'ContosoExt_BPSuppressions.xml'), LIST_XML, 'utf-8');
});
afterEach(async () => { await fs.rm(tmp, { recursive: true, force: true }); });

describe('ignore-diagnostic-list registration', () => {
  it('is a get_object_info type with a reader', () => {
    expect(OBJECT_INFO_TYPES).toContain('ignore-diagnostic-list');
    expect(READER_DISPATCH['ignore-diagnostic-list'].buildArgs('X', { moniker: 'BP' })).toEqual({ name: 'X', moniker: 'BP' });
  });
});

describe('listDiagnosticSuppressions', () => {
  it('parses path, moniker, severity and justification in file order', () => {
    const list = listDiagnosticSuppressions(LIST_XML);
    expect(list).toHaveLength(2);
    expect(list[1]).toMatchObject({
      path: 'dynamics://Table/ContosoRentTable', moniker: 'BPErrorTableNoPrimaryIndex',
      severity: 'Error', justification: 'Staging table',
    });
  });
  it('returns nothing for an empty list', () => {
    expect(listDiagnosticSuppressions('<IgnoreDiagnostics><Items /></IgnoreDiagnostics>')).toEqual([]);
  });
});

describe('getIgnoreDiagnosticListInfoTool', () => {
  it('lists every entry when addressed by file name', async () => {
    const r = await getIgnoreDiagnosticListInfoTool(req({ name: 'ContosoExt_BPSuppressions' }));
    expect(r.isError).toBeUndefined();
    expect(text(r)).toContain('**Entries:** 2');
    expect(text(r)).toContain('BPErrorPrivilegeNotCoveredByDuty');
    expect(text(r)).toContain('Justification: Staging table');
  });

  it('accepts the bare model name', async () => {
    const r = await getIgnoreDiagnosticListInfoTool(req({ name: 'ContosoExt' }));
    expect(r.isError).toBeUndefined();
    expect(text(r)).toContain('ContosoExt_BPSuppressions');
  });

  it('filters by path substring, case-insensitively', async () => {
    const r = await getIgnoreDiagnosticListInfoTool(req({ name: 'ContosoExt', path: 'rentTABLE' }));
    expect(text(r)).toContain('1 of 2');
    expect(text(r)).toContain('BPErrorTableNoPrimaryIndex');
    expect(text(r)).not.toContain('PrivilegeNotCoveredByDuty');
  });

  it('filters by moniker and combines both filters', async () => {
    const r = await getIgnoreDiagnosticListInfoTool(req({ name: 'ContosoExt', moniker: 'privilege', path: 'Table' }));
    expect(text(r)).toContain('No entry matches the filter.');
  });

  it('says plainly when the list does not exist', async () => {
    const r = await getIgnoreDiagnosticListInfoTool(req({ name: 'ContosoNone' }));
    expect(r.isError).toBe(true);
    expect(text(r)).toContain('No suppression list found');
    expect(text(r)).toContain('not "nothing is suppressed"');
  });
});

describe('a model other than the configured one', () => {
  beforeEach(async () => {
    const dir = path.join(tmp, 'ContosoCore', 'ContosoCore', 'AxIgnoreDiagnosticList');
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, 'ContosoCore_BPSuppressions.xml'),
      '\ufeff' + LIST_XML.replace('ContosoExt_', 'ContosoCore_').replace('Staging table', 'Linked &amp; <![CDATA[a<b]]>'), 'utf-8');
  });

  it('is found by its bare model name', async () => {
    const r = await getIgnoreDiagnosticListInfoTool(req({ name: 'ContosoCore' }));
    expect(r.isError).toBeUndefined();
    expect(text(r)).toContain('ContosoCore_BPSuppressions');
  });

  it('is found by its file name, and by options.modelName', async () => {
    expect(text(await getIgnoreDiagnosticListInfoTool(req({ name: 'ContosoCore_BPSuppressions' })))).toContain('**Entries:** 2');
    // A package root only options.packagePath knows, and a list name that is not the model name.
    const other = await fs.mkdtemp(path.join(os.tmpdir(), 'idl-other-'));
    try {
      const dir = path.join(other, 'ContosoLib', 'ContosoLib', 'AxIgnoreDiagnosticList');
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(path.join(dir, 'Special_List.xml'), LIST_XML, 'utf-8');
      const miss = await getIgnoreDiagnosticListInfoTool(req({ name: 'Special_List', modelName: 'ContosoLib' }));
      expect(miss.isError).toBe(true);
      const hit = await getIgnoreDiagnosticListInfoTool(req({ name: 'Special_List', modelName: 'ContosoLib', packagePath: other }));
      expect(hit.isError).toBeUndefined();
      expect(text(hit)).toContain('**Entries:** 2');
    } finally {
      await fs.rm(other, { recursive: true, force: true });
    }
  });

  it('accepts a file name copied with its .xml extension', async () => {
    const r = await getIgnoreDiagnosticListInfoTool(req({ name: 'ContosoCore_BPSuppressions.xml' }));
    expect(r.isError).toBeUndefined();
    expect(text(r)).toContain('**Entries:** 2');
  });

  it('decodes entities and CDATA in the text it shows (BOM tolerated)', async () => {
    const r = await getIgnoreDiagnosticListInfoTool(req({ name: 'ContosoCore' }));
    expect(text(r)).toContain('Linked & a<b');
  });

  it('keeps CDATA literal and decodes numeric references', async () => {
    const dir = path.join(tmp, 'ContosoExt', 'ContosoExt', 'AxIgnoreDiagnosticList');
    await fs.writeFile(path.join(dir, 'Refs_BPSuppressions.xml'),
      LIST_XML.replace('Linked in UI', '<![CDATA[a &amp; b]]> caf&#233; &#x41;'), 'utf-8');
    expect(text(await getIgnoreDiagnosticListInfoTool(req({ name: 'Refs_BPSuppressions' })))).toContain('a &amp; b café A');
  });
});

describe('dispatch through get_object_info', () => {
  it('works in the single and objects[] forms', async () => {
    const { getObjectInfoTool } = await import('../../src/tools/readers/getObjectInfo');
    const single: any = await getObjectInfoTool(
      { method: 'tools/call', params: { name: 'get_object_info', arguments: { objectType: 'ignore-diagnostic-list', name: 'ContosoExt', options: { moniker: 'Primary' } } } } as any,
      {} as any);
    expect(text(single)).toContain('1 of 2');
    const plural: any = await getObjectInfoTool(
      { method: 'tools/call', params: { name: 'get_object_info', arguments: { objects: [{ objectType: 'ignore-diagnostic-list', objectName: 'ContosoExt' }] } } } as any,
      {} as any);
    expect(text(plural)).toContain('BPErrorPrivilegeNotCoveredByDuty');
  });

  it('answers a missing list as its own not-found, with no index lookup or search guidance', async () => {
    const lookups = vi.fn(() => { throw new Error('index must not be consulted'); });
    const context: any = { symbolIndex: { getReadDb: lookups } };
    const { getObjectInfoTool } = await import('../../src/tools/readers/getObjectInfo');
    const r: any = await getObjectInfoTool(
      { method: 'tools/call', params: { name: 'get_object_info', arguments: { objectType: 'ignore-diagnostic-list', name: 'ContosoMissing' } } } as any,
      context);
    expect(r.isError).toBe(true);
    expect(text(r)).toContain('No suppression list found');
    expect(text(r)).not.toMatch(/update_symbol_index|does not exist as a/);
    expect(lookups).not.toHaveBeenCalled();
  });
});

describe('renderSuppressionList', () => {
  it('reports an empty list', () => {
    expect(renderSuppressionList('X', [])).toContain('holds no <Diagnostic> entries');
  });
});
