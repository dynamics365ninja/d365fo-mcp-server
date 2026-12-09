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
    expect(text(r)).toContain('not found on disk');
    expect(text(r)).toContain('nothing is suppressed');
  });
});

describe('renderSuppressionList', () => {
  it('reports an empty list', () => {
    expect(renderSuppressionList('X', [])).toContain('holds no <Diagnostic> entries');
  });
});
