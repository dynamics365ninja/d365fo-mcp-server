/**
 * A delete action that names a relation which also carries OnDelete.
 *
 * Found by the document-slice eval task (2026-12-01): the header got a Cascade delete action
 * naming the line table's relation, and the full build failed with
 *
 *   Metadata Error: AxTable/<Header>/DeleteActions/<Line>/Relation: The delete action is
 *   specified in both the DeleAction node, and the OnDelete property of the relation.
 *
 * The run record blamed the tool for a Cascade the caller had asked for itself and left open
 * whether the server's own default (Restricted on every relation) fails too. It does.
 *
 * xppc 7.0.7996.33 (the file version of xppc.exe) on a scratch model of table pairs (the header carries the delete action, the
 * line table declares the relation), probed 2026-12-01:
 *
 *   relation OnDelete        delete action naming the relation     xppbp (delete rules)
 *   Restricted (the default)  Cascade   -> Metadata Error          -
 *   Restricted                Restricted-> Metadata Error          -
 *   CascadeRestricted         Cascade   -> Metadata Error          -
 *   Cascade                   Cascade   -> Metadata Error          -
 *   None (explicit)           Cascade   -> builds                  clean
 *   (element absent)          Cascade   -> builds                  clean
 *   (element absent)          Cascade, no <Relation> -> builds     BPUpgradeMetadataDeleteAction
 *   Cascade                   none at all -> builds                clean
 *   relation declared on the header itself, OnDelete=Cascade       -> builds (the 3 shipped AxKPI cases)
 *
 * Shipped metadata agrees: of 251 delete actions naming a relation, the 71 whose relation is
 * declared on the delete action's own Table all have no OnDelete; none has one.
 *
 * So the pair is buildable AND best-practice clean exactly when the relation's OnDelete is
 * None or absent, and `add-delete-action` now says so before it writes.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { modifyD365FileTool } from '../../src/tools/write/modifyD365File';
import {
  applyTableBpDefaults,
  onDeleteConflictsWithDeleteAction,
  readRelationOnDelete,
} from '../../src/tools/xml/tableBpDefaults';
import type { XppServerContext } from '../../src/types/context';
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';

vi.mock('../../src/bridge/bridgeAdapter', async (orig) => {
  const actual = await orig<typeof import('../../src/bridge/bridgeAdapter')>();
  return { ...actual, bridgeValidateAfterWrite: vi.fn(async () => null) };
});

// The line table the relation is read from. null = the index cannot give it.
const { related } = vi.hoisted(() => ({ related: { xml: null as string | null } }));
vi.mock('../../src/utils/indexedXmlLookup', async (orig) => {
  const actual = await orig<typeof import('../../src/utils/indexedXmlLookup')>();
  return {
    ...actual,
    readIndexedXml: vi.fn(async () => (related.xml === null ? null : { ref: {} as any, xml: related.xml, source: 'file' as const })),
  };
});

/** A line table whose relation to the header carries `onDelete` (undefined: no element). */
const lineTable = (onDelete: string | undefined, relationName = 'ConDemoHeader') =>
  `<?xml version="1.0" encoding="utf-8"?>
<AxTable xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
\t<Name>ConDemoLine</Name>
\t<Fields />
\t<Relations>
\t\t<AxTableRelation>
\t\t\t<Name>${relationName}</Name>
\t\t\t<Cardinality>ZeroMore</Cardinality>
${onDelete === undefined ? '' : `\t\t\t<OnDelete>${onDelete}</OnDelete>\n`}\t\t\t<RelatedTable>ConDemoHeader</RelatedTable>
\t\t\t<RelatedTableCardinality>ExactlyOne</RelatedTableCardinality>
\t\t\t<RelationshipType>Association</RelationshipType>
\t\t\t<Constraints />
\t\t</AxTableRelation>
\t</Relations>
</AxTable>`;

const HEADER_XML = `<?xml version="1.0" encoding="utf-8"?>
<AxTable xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
\t<Name>ConDemoHeader</Name>
\t<DeleteActions />
\t<Fields />
\t<Relations />
</AxTable>`;

const { mockWriteFile, currentXml } = vi.hoisted(() => ({
  mockWriteFile: vi.fn(async () => {}),
  currentXml: { value: '' },
}));

vi.mock('fs/promises', () => ({
  readFile: vi.fn(async (p: string) => {
    if (typeof p === 'string' && p.endsWith('.xml')) return currentXml.value;
    if (typeof p === 'string' && p.endsWith('.rnrproj')) return `<Project><ItemGroup></ItemGroup></Project>`;
    throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
  }),
  writeFile: mockWriteFile,
  mkdir: vi.fn(async () => {}),
  access: vi.fn(async () => {}),
  stat: vi.fn(async () => ({ isFile: () => true, isDirectory: () => false })),
  readdir: vi.fn(async () => []),
  copyFile: vi.fn(async () => {}),
  rename: vi.fn(async () => {}),
  rm: vi.fn(async () => {}),
}));

vi.mock('../../src/utils/configManager', () => ({
  getConfigManager: vi.fn(() => ({
    ensureLoaded: vi.fn(async () => {}),
    getPackagePath: vi.fn(() => 'K:\\PackagesLocalDirectory'),
    getModelName: vi.fn(() => 'MyModel'),
    getWriteAnchorModel: vi.fn(() => 'MyModel'),
    getToolProjectSwitch: vi.fn(() => null),
    getPackageNameFromWorkspacePath: vi.fn(() => 'MyPackage'),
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
  resolveObjectPrefix: vi.fn(() => ''),
  applyObjectPrefix: vi.fn((name: string) => name),
  getObjectSuffix: vi.fn(() => ''),
  applyObjectSuffix: vi.fn((name: string) => name),
  isCustomModel: vi.fn(() => true),
  isStandardModel: vi.fn(() => false),
}));

const FILE_PATH = 'K:\\PackagesLocalDirectory\\MyPackage\\MyModel\\AxTable\\ConDemoHeader.xml';

const req = (args: Record<string, unknown>): CallToolRequest => ({
  method: 'tools/call',
  params: { name: 'modify_d365fo_file', arguments: { objectType: 'table', objectName: 'ConDemoHeader', filePath: FILE_PATH, ...args } },
});

const buildContext = (): XppServerContext => {
  const stmt = { all: vi.fn(() => []), get: vi.fn(() => undefined), run: vi.fn() };
  return {
    symbolIndex: {
      searchSymbols: vi.fn(() => []),
      getSymbolByName: vi.fn(() => undefined),
      getCustomModels: vi.fn(() => ['MyModel']),
      db: { prepare: vi.fn(() => stmt) },
      getReadDb: vi.fn(function (this: any) { return this.db; }),
    } as any,
    parser: {} as any,
    cache: { get: vi.fn(async () => null), set: vi.fn(async () => {}), generateSearchKey: vi.fn((q: string) => `k:${q}`) } as any,
    workspaceScanner: {} as any,
    hybridSearch: {} as any,
    bridge: { isReady: true, metadataAvailable: true } as any,
  };
};

const written = (): string | undefined => {
  const call = mockWriteFile.mock.calls.find((c: any[]) => typeof c[1] === 'string' && c[1].includes('<DeleteAction'));
  return call?.[1] as string | undefined;
};

const addDeleteAction = (extra: Record<string, unknown> = {}) =>
  req({
    operation: 'add-delete-action',
    deleteActionName: 'ConDemoLine',
    deleteActionTable: 'ConDemoLine',
    deleteActionType: 'Cascade',
    deleteActionRelation: 'ConDemoHeader',
    ...extra,
  });

describe('add-delete-action reads the relation it names', () => {
  let ctx: XppServerContext;
  beforeEach(() => {
    ctx = buildContext();
    currentXml.value = HEADER_XML;
    related.xml = null;
    mockWriteFile.mockClear();
  });

  it.each(['Restricted', 'Cascade', 'CascadeRestricted'])(
    'refuses a relation with OnDelete=%s and writes nothing',
    async (onDelete) => {
      related.xml = lineTable(onDelete);
      const result = await modifyD365FileTool(addDeleteAction(), ctx);
      expect(result.isError).toBe(true);
      const out = result.content[0].text as string;
      expect(out).toContain(`Relation 'ConDemoHeader' on ConDemoLine has OnDelete=${onDelete}`);
      expect(out).toContain('The delete action is specified in both the DeleAction node, and the OnDelete property of the relation');
      expect(out).toContain('nothing was written');
      expect(written()).toBeUndefined();
    },
  );

  it('gives the exact call that clears the relation, aimed at the table that declares it', async () => {
    related.xml = lineTable('Restricted');
    const out = (await modifyD365FileTool(addDeleteAction(), ctx)).content[0].text as string;
    expect(out).toContain(
      'd365fo_file(action="modify", objectType="table", objectName="ConDemoLine", operation="add-relation", ' +
      'params={relationName:"ConDemoHeader", relationOnDelete:"None"})',
    );
  });

  it.each([['None'], [undefined]])('writes the delete action, relation named, when the relation OnDelete is %s', async (onDelete) => {
    related.xml = lineTable(onDelete);
    const result = await modifyD365FileTool(addDeleteAction(), ctx);
    expect(result.isError).toBeFalsy();
    expect(written()).toMatch(
      /<Name>ConDemoLine<\/Name>\s*<DeleteAction>Cascade<\/DeleteAction>\s*<Relation>ConDemoHeader<\/Relation>\s*<Table>ConDemoLine<\/Table>/,
    );
    expect(result.content[0].text as string).not.toContain('Could not read table');
  });

  it('does not judge a relation the related table does not declare (the AxKPI shape: it sits on the owner)', async () => {
    related.xml = lineTable('Cascade', 'SomeOtherRelation');
    const result = await modifyD365FileTool(addDeleteAction(), ctx);
    expect(result.isError).toBeFalsy();
    expect(written()).toContain('<Relation>ConDemoHeader</Relation>');
  });

  it('still writes when the related table cannot be read, and says the relation was not checked', async () => {
    related.xml = null;
    const result = await modifyD365FileTool(addDeleteAction(), ctx);
    expect(result.isError).toBeFalsy();
    expect(written()).toBeTruthy();
    const out = result.content[0].text as string;
    expect(out).toContain('Could not read table "ConDemoLine" to check relation "ConDemoHeader"');
  });

  it('does not look at any relation when the call names none (the older, BPUpgrade-flagged shape)', async () => {
    related.xml = lineTable('Restricted');
    const result = await modifyD365FileTool(addDeleteAction({ deleteActionRelation: undefined }), ctx);
    expect(result.isError).toBeFalsy();
    expect(written()).not.toContain('<Relation>');
  });
});

describe('the way out the refusal names works, end to end', () => {
  const LINE_PATH = FILE_PATH.replace('ConDemoHeader', 'ConDemoLine');

  it.each(['Restricted', 'Cascade'])(
    'add-relation relationOnDelete:"None" clears an OnDelete=%s with no relatedTable, and the delete action is then accepted',
    async (onDelete) => {
      const ctx = buildContext();
      mockWriteFile.mockClear();

      // 1. the refusal
      currentXml.value = HEADER_XML;
      related.xml = lineTable(onDelete);
      expect((await modifyD365FileTool(addDeleteAction(), ctx)).isError).toBe(true);

      // 2. the call it names, on the table that declares the relation
      currentXml.value = lineTable(onDelete);
      const cleared = await modifyD365FileTool(
        req({
          objectName: 'ConDemoLine',
          filePath: LINE_PATH,
          operation: 'add-relation',
          relationName: 'ConDemoHeader',
          relationOnDelete: 'None',
        }),
        ctx,
      );
      expect(cleared.isError, cleared.content[0].text as string).toBeFalsy();
      const lineXml = mockWriteFile.mock.calls
        .map((c: any[]) => c[1])
        .find((x: unknown) => typeof x === 'string' && x.includes('<OnDelete>None</OnDelete>')) as string | undefined;
      expect(lineXml).toBeTruthy();
      expect(lineXml).not.toContain(`<OnDelete>${onDelete}</OnDelete>`);

      // 3. the delete action again, now against the cleared relation
      mockWriteFile.mockClear();
      currentXml.value = HEADER_XML;
      related.xml = lineXml!;
      const added = await modifyD365FileTool(addDeleteAction(), ctx);
      expect(added.isError).toBeFalsy();
      expect(written()).toContain('<Relation>ConDemoHeader</Relation>');
    },
  );
});

describe('what the create writer says about delete actions it dropped', () => {
  const bare = (name: string, table: string, onDelete?: string) =>
    `\t\t<AxTableRelation>\n\t\t\t<Name>${name}</Name>\n${onDelete ? `\t\t\t<OnDelete>${onDelete}</OnDelete>\n` : ''}\t\t\t<RelatedTable>${table}</RelatedTable>\n` +
    `\t\t\t<Constraints>\n\t\t\t\t<AxTableRelationConstraint xmlns=""\n\t\t\t\t\ti:type="AxTableRelationConstraintField">\n` +
    `\t\t\t\t\t<Name>RentId</Name>\n\t\t\t\t\t<Field>RentId</Field>\n\t\t\t\t\t<RelatedField>RentId</RelatedField>\n\t\t\t\t</AxTableRelationConstraint>\n\t\t\t</Constraints>\n\t\t</AxTableRelation>\n`;
  const table = (relation: string) =>
    `<?xml version="1.0" encoding="utf-8"?>\n<AxTable xmlns:i="http://www.w3.org/2001/XMLSchema-instance">\n\t<Name>ConDemoLine</Name>\n` +
    `\t<DeleteActions>\n\t\t<AxTableDeleteAction>\n\t\t\t<Name>ConDemoHeader</Name>\n\t\t\t<DeleteAction>Restricted</DeleteAction>\n\t\t\t<Table>ConDemoHeader</Table>\n\t\t</AxTableDeleteAction>\n\t</DeleteActions>\n` +
    `\t<Fields />\n\t<Relations>\n${relation}\t</Relations>\n</AxTable>\n`;

  it('reports the OnDelete the relation really carries — it said Restricted over a Cascade', () => {
    const r = applyTableBpDefaults(table(bare('ConDemoHeader', 'ConDemoHeader', 'Cascade')), { dropWriterDeleteActions: true });
    const note = r.notes.find(n => n.startsWith('removed 1 delete action'))!;
    expect(note).toContain('(ConDemoHeader=Cascade)');
    expect(note).not.toContain('Restricted');
    expect(note).not.toContain('protects the parent');
  });

  it('reports the default the writer gave a bare relation', () => {
    const r = applyTableBpDefaults(table(bare('ConDemoHeader', 'ConDemoHeader')), { dropWriterDeleteActions: true });
    expect(r.notes.find(n => n.startsWith('removed 1 delete action'))).toContain('(ConDemoHeader=Restricted)');
  });
});

describe('reading a relation\'s OnDelete', () => {
  it('returns the value, null when there is none, undefined when there is no such relation', () => {
    expect(readRelationOnDelete(lineTable('Cascade'), 'ConDemoHeader')).toBe('Cascade');
    expect(readRelationOnDelete(lineTable(undefined), 'ConDemoHeader')).toBeNull();
    expect(readRelationOnDelete(lineTable('Cascade'), 'conDemoheader')).toBe('Cascade');
    expect(readRelationOnDelete(lineTable('Cascade'), 'Nope')).toBeUndefined();
    expect(readRelationOnDelete('<AxClass><Name>X</Name></AxClass>', 'ConDemoHeader')).toBeUndefined();
  });

  it('conflicts for every OnDelete xppc rejected, and for none it accepted', () => {
    for (const v of ['Restricted', 'Cascade', 'CascadeRestricted']) expect(onDeleteConflictsWithDeleteAction(v)).toBe(true);
    for (const v of ['None', 'none', null, undefined, '']) expect(onDeleteConflictsWithDeleteAction(v as any)).toBe(false);
  });
});
