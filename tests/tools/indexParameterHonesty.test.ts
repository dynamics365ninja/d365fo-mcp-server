/**
 * Every parameter add-index / modify-index publishes is written or refused by name, through
 * modifyD365FileTool. indexEnabled and direction used to be accepted and dropped under a success
 * reply, and an invalid valid-time-state mode was reported as "nothing was written" after the
 * index had been added.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { modifyD365FileTool, type ModifyOutcome } from '../../src/tools/write/modifyD365File';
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
    access: vi.fn(async (p: string) => {
      if (String(p).includes('AxTableExtension')) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    }),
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

beforeEach(() => {
  files.value = { AxTable: TABLE };
  mockWriteFile.mockClear();
});

const tableWrites = () => mockWriteFile.mock.calls.filter(c => String((c as unknown[])[1]).includes('<AxTable'));
const block = (xml: string, name: string) => new RegExp(`<AxTableIndex>\\s*<Name>${name}</Name>[\\s\\S]*?</AxTableIndex>`).exec(xml)?.[0] ?? '';

describe('add-index honours or refuses every index parameter', () => {
  it('writes indexEnabled=false as <Enabled>No</Enabled>, in serializer order', async () => {
    const r = await modifyD365FileTool(req({
      operation: 'add-index', indexName: 'ContosoOffIdx', indexFields: ['Status'], indexAllowDuplicates: true, indexEnabled: false,
    }), ctx());
    expect(r.isError, text(r)).toBeFalsy();
    expect(block(lastWritten(), 'ContosoOffIdx')).toMatch(/<AllowDuplicates>Yes<\/AllowDuplicates>\s*<Enabled>No<\/Enabled>\s*<Fields>/);
    expect(text(r)).toContain('Enabled=No');
  });

  it.each([
    ['indexValidTimeStateMode', { indexValidTimeStateKey: true, indexValidTimeStateMode: 'Gaps' }],
    ['indexValidTimeStateKey', { indexValidTimeStateKey: 'maybe' }],
    ['indexAllowDuplicates', { indexAllowDuplicates: 'unique' }],
    ['indexAlternateKey', { indexAlternateKey: 'primary' }],
    ['indexEnabled', { indexEnabled: 'off' }],
    ['includedColumn', { indexFields: [{ fieldName: 'Status' }, { fieldName: 'Amount', includedColumn: 'covering' }] }],
    ['direction', { indexFields: [{ fieldName: 'Status', direction: 'Desc' }] }],
  ])('refuses an invalid %s before anything is written', async (param, extra) => {
    const r = await modifyD365FileTool(req({ operation: 'add-index', indexName: 'ContosoNewIdx', indexFields: ['Status'], ...extra }), ctx());
    expect(r.isError).toBe(true);
    expect(text(r)).toContain(param);
    expect(text(r)).toContain('Nothing was written');
    expect(tableWrites()).toHaveLength(0);
  });

  it('direction "Asc" is what an index does anyway, so it is accepted', async () => {
    const r = await modifyD365FileTool(req({
      operation: 'add-index', indexName: 'ContosoAscIdx', indexFields: [{ fieldName: 'Status', direction: 'Asc' }],
    }), ctx());
    expect(r.isError, text(r)).toBeFalsy();
  });

  it('an index that already exists: says which properties were not applied and what applies them', async () => {
    const r = await modifyD365FileTool(req({
      operation: 'add-index', indexName: 'StatusIdx', indexFields: ['Status'], indexValidTimeStateKey: true, indexEnabled: false,
    }), ctx());
    expect(tableWrites()).toHaveLength(0);
    expect(text(r)).toMatch(/Not applied: indexEnabled, indexValidTimeStateKey/);
    expect(text(r)).toContain('modify-index');
  });
});

describe('add-index on an existing index names what it leaves alone', () => {
  it.each([
    ['a plain skip', { indexFields: ['Status'], indexAlternateKey: true }, 'indexAlternateKey'],
    ['a retag', { indexFields: ['Status'], tags: 'ABC-1', indexEnabled: false }, 'indexEnabled'],
    ['an included-column rewrite', { indexFields: [{ fieldName: 'Status' }, { fieldName: 'Amount', includedColumn: true }], indexValidTimeStateKey: true }, 'indexValidTimeStateKey'],
  ])('%s', async (_case, extra, param) => {
    const r = await modifyD365FileTool(req({ operation: 'add-index', indexName: 'StatusIdx', ...extra }), ctx());
    expect(text(r)).toContain(`Not applied: ${param}.`);
  });

  it('a value the index already has is not reported', async () => {
    const r = await modifyD365FileTool(req({ operation: 'add-index', indexName: 'StatusIdx', indexFields: ['Status'], indexAllowDuplicates: true, indexEnabled: true }), ctx());
    expect(text(r)).not.toContain('Not applied');
  });
});

describe('modify-index reaches every property add-index can set', () => {
  it('sets Enabled and the valid-time-state properties in serializer order', async () => {
    const r = await modifyD365FileTool(req({
      operation: 'modify-index', indexName: 'CustIdx', indexEnabled: 'No', indexValidTimeStateKey: true, indexValidTimeStateMode: 'Gap',
    }), ctx());
    expect(r.isError, text(r)).toBeFalsy();
    expect([...block(lastWritten(), 'CustIdx').replace(/<Fields>[\s\S]*/, '').matchAll(/<([A-Za-z]+)>([^<\s]+)</g)].map(m => `${m[1]}=${m[2]}`))
      .toEqual(['Name=CustIdx', 'AlternateKey=Yes', 'ConfigurationKey=ContosoRent', 'Enabled=No', 'ValidTimeStateKey=Yes', 'ValidTimeStateMode=Gap']);
  });

  it('refuses an invalid flag by name instead of blaming the object type', async () => {
    const r = await modifyD365FileTool(req({ operation: 'modify-index', indexName: 'CustIdx', indexAlternateKey: 'primary' }), ctx());
    expect(r.isError).toBe(true);
    expect(text(r)).toContain('indexAlternateKey');
    expect(text(r)).not.toContain('is not a table');
    expect(tableWrites()).toHaveLength(0);
  });
});

describe('a refused value on an extension that does not exist yet', () => {
  const onMissingExtension = async (extra: Record<string, unknown>) => {
    const context = ctx();
    const base = { name: 'CustTable', type: 'table', model: 'ApplicationSuite', filePath: 'K:\\CustTable.xml' };
    (context.symbolIndex as any).getSymbolByName = vi.fn((name: string, type: string) => (name === 'CustTable' && type === 'table' ? base : undefined));
    const row = { get: vi.fn(() => base), all: vi.fn(() => [base]), run: vi.fn() };
    (context.symbolIndex as any).db = { prepare: vi.fn(() => row) };
    const outcome: ModifyOutcome = {};
    const r = await modifyD365FileTool({
      method: 'tools/call',
      params: { name: 'modify_d365fo_file', arguments: {
        objectType: 'table-extension', objectName: 'CustTable.ContosoExtension', modelName: 'ContosoExt',
        operation: 'add-index', indexName: 'ContosoIdx', indexFields: ['AccountNum'], ...extra,
      } },
    }, context, outcome);
    return { r, outcome };
  };

  it('is refused before the extension is asked for; a valid call does ask for it', async () => {
    expect((await onMissingExtension({})).outcome.createExtensionFirst).toBeDefined();
    const { r, outcome } = await onMissingExtension({ indexEnabled: 'off' });
    expect(text(r)).toContain('Nothing was written');
    expect(outcome.createExtensionFirst).toBeUndefined();
  });
});
