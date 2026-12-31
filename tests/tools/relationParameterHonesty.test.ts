/**
 * add-relation checks its enum values before anything is written, through modifyD365FileTool.
 * For a table the bridge cannot resolve yet, the on-disk writer put whatever it was given into the
 * file. An in-place edit (relationOnDelete on a relation that exists) left the others out unsaid.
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
  '\t</Indexes>\n\t<Relations />\n</AxTable>\n';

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
  workspaceScanner: {} as any,
  hybridSearch: {} as any,
  // A table the bridge does not know yet: the call goes on to the on-disk writer.
  bridge: {
    isReady: true, metadataAvailable: true,
    addRelation: vi.fn(async () => { throw new Error("Table or table-extension 'ContosoRentTable' not found"); }),
  } as any,
});

const lastWritten = (): string =>
  [...mockWriteFile.mock.calls].map(c => String((c as unknown[])[1])).reverse().find(x => x.includes('<AxTable'))?.replace(/\r\n/g, '\n') ?? '';
const text = (r: { content: Array<{ text?: string }> }) => r.content[0].text ?? '';

beforeEach(() => {
  files.value = { AxTable: TABLE };
  mockWriteFile.mockClear();
});

const tableWrites = () => mockWriteFile.mock.calls.filter(c => String((c as unknown[])[1]).includes('<AxTable'));
const add = (extra: Record<string, unknown>) => modifyD365FileTool(req({
  operation: 'add-relation', relationName: 'CustTable', relatedTable: 'CustTable',
  relationConstraints: [{ fieldName: 'RentId', relatedFieldName: 'AccountNum' }], ...extra,
}), ctx());

describe('add-relation refuses values the metamodel does not have', () => {
  it.each([
    ['relationCardinality', { relationCardinality: 'Many' }],
    ['relatedTableCardinality', { relatedTableCardinality: 'ZeroMore' }],
    ['relationshipType', { relationshipType: 'ForeignKey' }],
  ])('%s', async (param, extra) => {
    const r = await add(extra);
    expect(r.isError).toBe(true);
    expect(text(r)).toContain(param);
    expect(text(r)).toContain('Nothing was written');
    expect(tableWrites()).toHaveLength(0);
  });

  it('writes a value in the metamodel spelling whatever its case', async () => {
    const r = await add({ relationCardinality: 'zeroone', relationshipType: 'composition' });
    expect(r.isError, text(r)).toBeFalsy();
    expect(lastWritten()).toContain('<Cardinality>ZeroOne</Cardinality>');
    expect(lastWritten()).toContain('<RelationshipType>Composition</RelationshipType>');
  });

  it('an in-place edit of an existing relation names the parameters it does not change', async () => {
    await add({});
    const r = await add({ relationOnDelete: 'Cascade', relationshipType: 'Composition' });
    expect(r.isError, text(r)).toBeFalsy();
    expect(lastWritten()).toContain('<RelationshipType>Association</RelationshipType>');
    expect(text(r)).toMatch(/Not applied: relationshipType/);
  });

  it('says that a new relation has no OnDelete, unless the call set one', async () => {
    expect(text(await add({}))).toContain('the relation has no OnDelete');
    files.value = { AxTable: TABLE };
    expect(text(await add({ relationOnDelete: 'Restricted' }))).not.toContain('has no OnDelete');
  });

  it('an in-place edit that changes nothing is skipped, not applied (H-011)', async () => {
    await add({ relationOnDelete: 'Cascade' });
    const written = tableWrites().length;
    const r = await add({ relationOnDelete: 'Cascade' });
    expect(text(r)).toContain('SKIPPED, nothing was written');
    expect(tableWrites()).toHaveLength(written);
  });
});
