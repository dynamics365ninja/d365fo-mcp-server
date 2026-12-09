/**
 * Retagging an existing relation / index / field group in place, driven through modifyD365FileTool
 * (the unit tests call the writers directly and never see the dispatcher's skipped-result gate:
 * applyOperationTags is not run for a result that says `skipped`).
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

const TABLE =
  '<?xml version="1.0" encoding="utf-8"?>\n<AxTable xmlns:i="http://www.w3.org/2001/XMLSchema-instance">\n' +
  '\t<Name>ContosoRentTable</Name>\n' +
  '\t<FieldGroups>\n\t\t<AxTableFieldGroup>\n\t\t\t<Name>Overview</Name>\n\t\t\t<Fields>\n\t\t\t\t<AxTableFieldGroupField>\n\t\t\t\t\t<DataField>RentId</DataField>\n\t\t\t\t</AxTableFieldGroupField>\n\t\t\t</Fields>\n\t\t</AxTableFieldGroup>\n\t</FieldGroups>\n' +
  '\t<Fields>\n\t\t<AxTableField xmlns=""\n\t\t\ti:type="AxTableFieldString">\n\t\t\t<Name>RentId</Name>\n\t\t</AxTableField>\n\t</Fields>\n' +
  '\t<Indexes>\n\t\t<AxTableIndex>\n\t\t\t<Name>RentIdx</Name>\n\t\t\t<Fields>\n\t\t\t\t<AxTableIndexField>\n\t\t\t\t\t<DataField>RentId</DataField>\n\t\t\t\t</AxTableIndexField>\n\t\t\t</Fields>\n\t\t</AxTableIndex>\n\t</Indexes>\n' +
  '\t<Relations>\n\t\t<AxTableRelation>\n\t\t\t<Name>ContosoCust</Name>\n\t\t\t<Cardinality>ZeroMore</Cardinality>\n\t\t\t<RelatedTable>CustTable</RelatedTable>\n\t\t\t<RelatedTableCardinality>ExactlyOne</RelatedTableCardinality>\n\t\t\t<RelationshipType>Association</RelationshipType>\n' +
  '\t\t\t<Constraints>\n\t\t\t\t<AxTableRelationConstraint xmlns=""\n\t\t\t\t\ti:type="AxTableRelationConstraintField">\n\t\t\t\t\t<Name>CustAccount</Name>\n\t\t\t\t\t<Field>CustAccount</Field>\n\t\t\t\t\t<RelatedField>AccountNum</RelatedField>\n\t\t\t\t</AxTableRelationConstraint>\n\t\t\t</Constraints>\n\t\t</AxTableRelation>\n\t</Relations>\n</AxTable>\n';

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

describe('retag in place, through the tool', () => {
  it('add-relation with only tags retags the relation and its constraint', async () => {
    const r = await modifyD365FileTool(req({ operation: 'add-relation', relationName: 'ContosoCust', tags: 'ABC-1' }), ctx());
    expect(r.isError).toBeFalsy();
    const xml = lastWritten();
    expect(xml.match(/<Tags>ABC-1<\/Tags>/g)).toHaveLength(2);
    expect(xml).toContain('<RelatedTable>CustTable</RelatedTable>');
    expect(xml.match(/<AxTableRelation>/g)).toHaveLength(1);
  });

  it('add-relation with validate on an existing relation sets only Validate', async () => {
    const r = await modifyD365FileTool(req({ operation: 'add-relation', relationName: 'ContosoCust', validate: false }), ctx());
    expect(r.isError).toBeFalsy();
    const xml = lastWritten();
    expect(xml).toMatch(/<RelationshipType>Association<\/RelationshipType>\n\t\t\t<Validate>No<\/Validate>\n\t\t\t<Constraints>/);
  });

  it('add-field-group with only tags retags the existing group', async () => {
    const r = await modifyD365FileTool(req({ operation: 'add-field-group', fieldGroupName: 'Overview', tags: 'ABC-1' }), ctx());
    expect(r.isError).toBeFalsy();
    expect(lastWritten()).toMatch(/<Name>Overview<\/Name>[\s\S]*?<Tags>ABC-1<\/Tags>/);
  });

  it('add-index with the same definition and tags retags the existing index', async () => {
    const r = await modifyD365FileTool(req({ operation: 'add-index', indexName: 'RentIdx', indexFields: ['RentId'], tags: 'ABC-1' }), ctx());
    expect(r.isError).toBeFalsy();
    expect(lastWritten()).toMatch(/<Name>RentIdx<\/Name>[\s\S]*?<Tags>ABC-1<\/Tags>/);
    void text;
  });
});
