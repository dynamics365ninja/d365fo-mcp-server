/**
 * add-index with includedColumn, driven through modifyD365FileTool: a new index gets its included
 * columns stamped after the add, and an existing index with the same key fields gets its included
 * columns rewritten IN PLACE — the table's PrimaryIndex / ReplacementKey keep pointing at it and it
 * keeps its position, which remove-index + add-index would not.
 *
 * The bridge here has no addIndex, so a new index goes through the direct-XML fallback, the same
 * path a table created this session takes.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { modifyD365FileTool } from '../../src/tools/write/modifyD365File';
import type { XppServerContext } from '../../src/types/context';
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';

vi.mock('../../src/bridge/bridgeAdapter', async (orig) => {
  const actual = await orig<typeof import('../../src/bridge/bridgeAdapter')>();
  return { ...actual, bridgeValidateAfterWrite: vi.fn(async () => null) };
});

const { mockWriteFile, files } = vi.hoisted(() => ({
  mockWriteFile: vi.fn(async (_p: unknown, data: unknown) => { if (String(data).includes('<AxTable')) files.value.AxTable = String(data); }),
  files: { value: {} as Record<string, string> },
}));

vi.mock('fs/promises', () => {
  const fsMock = {
    readFile: vi.fn(async (p: string) => {
      const folder = String(p).split(/[\\/]/).at(-2) ?? '';
      if (String(p).endsWith('.xml') && folder in files.value) return files.value[folder];
      if (String(p).endsWith('.rnrproj')) return `<Project><ItemGroup></ItemGroup></Project>`;
      throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    }),
    writeFile: mockWriteFile,
    mkdir: vi.fn(async () => {}),
    access: vi.fn(async () => {}),
    stat: vi.fn(async () => ({ isFile: () => true, isDirectory: () => false, size: 10 })),
    readdir: vi.fn(async () => []),
    copyFile: vi.fn(async () => {}),
    rename: vi.fn(async () => {}),
    rm: vi.fn(async () => {}),
  };
  return { ...fsMock, default: fsMock };
});

vi.mock('../../src/utils/configManager', () => ({
  getConfigManager: vi.fn(() => ({
    ensureLoaded: vi.fn(async () => {}),
    getPackagePath: vi.fn(() => 'K:\\PackagesLocalDirectory'),
    getModelName: vi.fn(() => 'ContosoExt'),
    getWriteAnchorModel: vi.fn(() => 'ContosoExt'),
    getToolProjectSwitch: vi.fn(() => null),
    getPackageNameFromWorkspacePath: vi.fn(() => 'ContosoExt'),
    getProjectPath: vi.fn(async () => null),
    getSolutionPath: vi.fn(async () => null),
    getDevEnvironmentType: vi.fn(async () => 'traditional'),
    getCustomPackagesPath: vi.fn(async () => null),
    getMicrosoftPackagesPath: vi.fn(async () => null),
  })),
  fallbackPackagePath: vi.fn(() => 'C:\\AosService\\PackagesLocalDirectory'),
  extractModelFromFilePath: vi.fn(() => null),
}));

vi.mock('../../src/utils/packageResolver', () => ({
  PackageResolver: vi.fn().mockImplementation(() => ({
    resolve: vi.fn(async (m: string) => ({ packageName: m, modelName: m, rootPath: 'K:\\PackagesLocalDirectory' })),
    resolveWithPackage: vi.fn((m: string, p: string) => ({ packageName: p, modelName: m, rootPath: 'K:\\PackagesLocalDirectory' })),
  })),
}));

vi.mock('../../src/utils/modelClassifier', () => ({
  registerCustomModel: vi.fn(),
  isAsGivenNamingMode: vi.fn(() => false),
  resolveObjectPrefix: vi.fn(() => ''),
  applyObjectPrefix: vi.fn((name: string) => name),
  getObjectSuffix: vi.fn(() => ''),
  applyObjectSuffix: vi.fn((name: string) => name),
  isCustomModel: vi.fn(() => true),
  isStandardModel: vi.fn(() => false),
  getExtensionNamingStyle: vi.fn(() => 'prefix'),
  getExtensionClassNamingStyle: vi.fn(() => 'prefix'),
}));

const FILE = 'K:\\PackagesLocalDirectory\\ContosoExt\\ContosoExt\\AxTable\\ContosoRentTable.xml';

const field = (name: string, included = false) =>
  `\t\t\t\t<AxTableIndexField>\n\t\t\t\t\t<DataField>${name}</DataField>\n` +
  (included ? '\t\t\t\t\t<IncludedColumn>Yes</IncludedColumn>\n' : '') +
  '\t\t\t\t</AxTableIndexField>\n';

const TABLE =
  '<?xml version="1.0" encoding="utf-8"?>\n<AxTable xmlns:i="http://www.w3.org/2001/XMLSchema-instance">\n' +
  '\t<Name>ContosoRentTable</Name>\n' +
  '\t<ClusteredIndex>RentIdx</ClusteredIndex>\n' +
  '\t<PrimaryIndex>RentIdx</PrimaryIndex>\n' +
  '\t<ReplacementKey>CustIdx</ReplacementKey>\n' +
  '\t<Fields>\n\t\t<AxTableField xmlns=""\n\t\t\ti:type="AxTableFieldString">\n\t\t\t<Name>RentId</Name>\n\t\t</AxTableField>\n\t</Fields>\n' +
  '\t<Indexes>\n' +
  '\t\t<AxTableIndex>\n\t\t\t<Name>RentIdx</Name>\n\t\t\t<AlternateKey>Yes</AlternateKey>\n\t\t\t<Fields>\n' + field('RentId') + '\t\t\t</Fields>\n\t\t</AxTableIndex>\n' +
  '\t\t<AxTableIndex>\n\t\t\t<Name>CustIdx</Name>\n\t\t\t<AlternateKey>Yes</AlternateKey>\n\t\t\t<ConfigurationKey>ContosoRent</ConfigurationKey>\n\t\t\t<Fields>\n' +
  field('CustAccount') + field('Amount', true) + '\t\t\t</Fields>\n\t\t</AxTableIndex>\n' +
  '\t\t<AxTableIndex>\n\t\t\t<Name>StatusIdx</Name>\n\t\t\t<AllowDuplicates>Yes</AllowDuplicates>\n\t\t\t<Fields>\n' + field('Status') + '\t\t\t</Fields>\n\t\t</AxTableIndex>\n' +
  '\t</Indexes>\n</AxTable>\n';

const req = (args: Record<string, unknown>): CallToolRequest => ({
  method: 'tools/call',
  params: { name: 'modify_d365fo_file', arguments: { objectType: 'table', objectName: 'ContosoRentTable', filePath: FILE, ...args } },
});

const ctx = (): XppServerContext => ({
  symbolIndex: {
    searchSymbols: vi.fn(() => []),
    getSymbolByName: vi.fn(() => undefined),
    getCustomModels: vi.fn(() => ['ContosoExt']),
    db: { prepare: vi.fn(() => ({ all: vi.fn(() => []), get: vi.fn(() => undefined), run: vi.fn() })) },
    getReadDb: vi.fn(function (this: any) { return this.db; }),
  } as any,
  parser: {} as any,
  cache: { get: vi.fn(async () => null), set: vi.fn(async () => {}), generateSearchKey: vi.fn((q: string) => `k:${q}`) } as any,
  workspaceScanner: {} as any,
  hybridSearch: {} as any,
  bridge: { isReady: true, metadataAvailable: true } as any,
});

const lastWritten = (): string =>
  [...mockWriteFile.mock.calls].map(c => String((c as unknown[])[1])).reverse().find(x => x.includes('<AxTable'))?.replace(/\r\n/g, '\n') ?? '';
const text = (r: { content: Array<{ text?: string }> }) => r.content[0].text ?? '';
const indexNames = (xml: string) => [...xml.matchAll(/<AxTableIndex>\s*<Name>([^<]*)<\/Name>/g)].map(m => m[1]);

beforeEach(() => {
  files.value = { AxTable: TABLE };
  mockWriteFile.mockClear();
});

describe('add-index includedColumn, through the tool', () => {
  it('adds an included column to an existing index in place', async () => {
    const r = await modifyD365FileTool(req({
      operation: 'add-index', indexName: 'CustIdx',
      indexFields: [{ fieldName: 'CustAccount' }, { fieldName: 'Amount', includedColumn: true }, { fieldName: 'Status', includedColumn: true }],
    }), ctx());
    expect(r.isError, text(r)).toBeFalsy();
    expect(text(r)).toContain('in place');
    const xml = lastWritten();
    expect(xml.trimEnd()).toBe(TABLE.replace(field('Amount', true), field('Amount', true) + field('Status', true)).trimEnd());
    // The table's references and the index's position are untouched.
    expect(xml).toContain('<ReplacementKey>CustIdx</ReplacementKey>');
    expect(indexNames(xml)).toEqual(['RentIdx', 'CustIdx', 'StatusIdx']);
  });

  it('removes an included column the caller no longer lists', async () => {
    const r = await modifyD365FileTool(req({
      operation: 'add-index', indexName: 'CustIdx', indexFields: [{ fieldName: 'CustAccount', includedColumn: false }],
    }), ctx());
    expect(r.isError, text(r)).toBeFalsy();
    expect(lastWritten()).not.toContain('<DataField>Amount</DataField>');
    expect(lastWritten()).toContain('<ConfigurationKey>ContosoRent</ConfigurationKey>');
  });

  it('creates a new index with its included columns after the key fields', async () => {
    const r = await modifyD365FileTool(req({
      operation: 'add-index', indexName: 'ContosoCoverIdx', indexAllowDuplicates: true,
      indexFields: [{ fieldName: 'Amount', includedColumn: 'Yes' }, { fieldName: 'Status' }],
    }), ctx());
    expect(r.isError, text(r)).toBeFalsy();
    const xml = lastWritten();
    expect(xml).toMatch(/<Name>ContosoCoverIdx<\/Name>[\s\S]*?<DataField>Status<\/DataField>\s*<\/AxTableIndexField>\s*<AxTableIndexField>\s*<DataField>Amount<\/DataField>\s*<IncludedColumn>Yes<\/IncludedColumn>/);
  });

  it('refuses included columns on the clustered index and writes nothing', async () => {
    const r = await modifyD365FileTool(req({
      operation: 'add-index', indexName: 'RentIdx', indexFields: [{ fieldName: 'RentId' }, { fieldName: 'Status', includedColumn: true }],
    }), ctx());
    expect(r.isError).toBe(true);
    expect(text(r)).toContain('ClusteredIndex');
    expect(mockWriteFile.mock.calls.filter(c => String((c as unknown[])[1]).includes('<AxTable'))).toHaveLength(0);
  });

  it('refuses an index of included columns only and writes nothing', async () => {
    const r = await modifyD365FileTool(req({
      operation: 'add-index', indexName: 'ContosoCoverIdx', indexFields: [{ fieldName: 'Amount', includedColumn: true }],
    }), ctx());
    expect(r.isError).toBe(true);
    expect(text(r)).toContain('at least one key field');
    expect(mockWriteFile.mock.calls.filter(c => String((c as unknown[])[1]).includes('<AxTable'))).toHaveLength(0);
  });

  it('still skips an existing index whose KEY fields differ', async () => {
    const r = await modifyD365FileTool(req({
      operation: 'add-index', indexName: 'CustIdx', indexFields: [{ fieldName: 'Status' }, { fieldName: 'Amount', includedColumn: true }],
    }), ctx());
    expect(text(r)).toMatch(/already exists/);
    expect(mockWriteFile.mock.calls.filter(c => String((c as unknown[])[1]).includes('<AxTable'))).toHaveLength(0);
  });

  it('without includedColumn, re-sending the whole field list with tags only retags', async () => {
    const r = await modifyD365FileTool(req({
      operation: 'add-index', indexName: 'CustIdx', indexFields: ['CustAccount', 'Amount'], tags: 'ABC-1',
    }), ctx());
    expect(r.isError, text(r)).toBeFalsy();
    const xml = lastWritten();
    expect(xml).toMatch(/<Name>CustIdx<\/Name>[\s\S]*?<Tags>ABC-1<\/Tags>/);
    expect(xml).toContain(field('Amount', true));
  });
});
