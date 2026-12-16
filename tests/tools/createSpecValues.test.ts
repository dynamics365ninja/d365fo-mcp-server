/**
 * The typed values inside `properties` of a create ("Yes"/"No" for a flag, "10" for a number).
 *
 * The C# bridge types these members bool/int and throws on text (live reply: "The JSON value
 * could not be converted to System.Boolean. Path: $[0].allowDuplicates"), and the XML template
 * that then takes over tested them for truthiness: allowDuplicates:"No" was written as
 * <AllowDuplicates>Yes</AllowDuplicates>, mandatory:"No" as <Mandatory>Yes</Mandatory>.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { handleCreateD365File } from '../../src/tools/write/createD365File';
import { handleGenerateD365Xml } from '../../src/tools/xml/generateD365Xml';
import { d365foFileTool } from '../../src/tools/d365foFile';
import { buildAxTableXml } from '../../src/tools/xml/tableXml';
import { XmlTemplateGenerator } from '../../src/tools/xml/xmlTemplateGenerator';
import { normalizeCreateSpecValues } from '../../src/tools/xml/createSpecValues';
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';

// ─── In-memory filesystem ────────────────────────────────────────────────────
// The reconcile step re-reads what the writer actually produced, so the mock has
// to behave like a disk, not like a stub that always answers the same string.

const { files } = vi.hoisted(() => ({ files: new Map<string, string>() }));

vi.mock('fs/promises', () => ({
  readFile: vi.fn(async (p: string) => {
    if (files.has(p)) return files.get(p)!;
    if (p.endsWith('.rnrproj')) return `<Project><ItemGroup /></Project>`;
    throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
  }),
  writeFile: vi.fn(async (p: string, content: string) => { files.set(p, content); }),
  copyFile: vi.fn(async () => {}),
  mkdir: vi.fn(async () => {}),
  access: vi.fn(async (p: string) => {
    if (/^[A-Za-z]:[\\/]?$/.test(p) || p === '/') return;
    throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
  }),
  stat: vi.fn(async () => ({ isFile: () => true, isDirectory: () => false, size: 1024 })),
  readdir: vi.fn(async () => []),
  // The direct-XML writes go through writeFileAtomic: a temp sibling written with
  // writeFile, then renamed over the target (rm cleans the temp up on failure).
  // The rename has to MOVE the entry, not merely succeed: a no-op leaves the
  // content parked under the temp path, so the target reads back as whatever it
  // held before the write and the assertions below silently test nothing.
  rename: vi.fn(async (from: string, to: string) => {
    const content = files.get(from);
    if (content === undefined) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    files.set(to, content);
    files.delete(from);
  }),
  rm: vi.fn(async (p: string) => { files.delete(p); }),
}));

vi.mock('../../src/bridge/bridgeAdapter', async (orig) => {
  const actual = await orig<typeof import('../../src/bridge/bridgeAdapter')>();
  return { ...actual, bridgeValidateAfterWrite: vi.fn(async () => null) };
});

vi.mock('../../src/utils/configManager', () => ({
  getConfigManager: vi.fn(() => ({
    ensureLoaded: vi.fn(async () => {}),
    getPackagePath: vi.fn(() => 'K:\\PackagesLocalDirectory'),
    getModelName: vi.fn(() => 'MyModel'),
    // Writes are measured against the anchor, not the active model (see getWriteAnchorModel).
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
  PackageResolver: vi.fn(function () {
    return {
    resolve: vi.fn(async (modelName: string) => ({
      packageName: modelName, modelName, rootPath: 'K:\\PackagesLocalDirectory',
    })),
    resolveWithPackage: vi.fn((m: string, p: string) => ({
      packageName: p, modelName: m, rootPath: 'K:\\PackagesLocalDirectory',
    })),
    };
  }),
}));

vi.mock('../../src/utils/modelClassifier', () => ({
  registerCustomModel: vi.fn(),
  isAsGivenNamingMode: vi.fn(() => false),
  resolveObjectPrefix: vi.fn(() => ''),
  applyObjectPrefix: vi.fn((name: string) => name),
  getObjectSuffix: vi.fn(() => ''),
  applyObjectSuffix: vi.fn((name: string) => name),
  getExtensionNamingStyle: vi.fn(() => 'prefix'),
  // Unset EXTENSION_CLASS_NAMING_STYLE inherits the style above; these tests never switch it.
  getExtensionClassNamingStyle: vi.fn(() => 'prefix'),
  isCustomModel: vi.fn(() => true),
  isStandardModel: vi.fn(() => false),
}));

beforeEach(() => { files.clear(); process.env.D365FO_CROSS_MODEL_WRITE_MODELS = 'Contoso'; });
afterEach(() => { delete process.env.D365FO_CROSS_MODEL_WRITE_MODELS; });

const request = (args: Record<string, unknown>): CallToolRequest => ({
  method: 'tools/call',
  params: { name: 'd365fo_file', arguments: args },
});

/** As System.Text.Json does with a bool member that arrives as text. */
function requireBooleans(params: any): void {
  for (const f of params.fields ?? []) {
    if (f.mandatory !== undefined && typeof f.mandatory !== 'boolean') throw new Error('could not be converted to System.Boolean. Path: $[0].mandatory');
    if (f.stringSize !== undefined && typeof f.stringSize !== 'number') throw new Error('could not be converted to System.Int32. Path: $[0].stringSize');
  }
  for (const ix of params.indexes ?? []) {
    for (const key of ['allowDuplicates', 'alternateKey']) {
      if (ix[key] !== undefined && typeof ix[key] !== 'boolean') throw new Error(`could not be converted to System.Boolean. Path: $[0].${key}`);
    }
  }
}

/**
 * What the C# create writes: WriteIndexParam has no includedColumn or valid-time-state member,
 * and CreateSmartTable makes every index without duplicates an alternate key.
 */
function bridge() {
  const pathOf = (folder: string, name: string) => `K:\\PackagesLocalDirectory\\Contoso\\Contoso\\${folder}\\${name}.xml`;
  const createSmartTable = vi.fn(async (p: any) => {
    requireBooleans(p);
    const filePath = pathOf('AxTable', p.objectName);
    files.set(filePath, buildAxTableXml(p.objectName, {
      fields: p.fields,
      indexes: (p.indexes ?? []).map((ix: any) => (ix.alternateKey || !ix.allowDuplicates
        ? { ...ix, alternateKey: true, allowDuplicates: false } : ix)),
    }));
    return { success: true, filePath };
  });
  const createObject = vi.fn(async (p: any) => {
    requireBooleans(p);
    if (p.objectType !== 'table-extension') throw new Error('not used here');
    const filePath = pathOf('AxTableExtension', p.objectName);
    files.set(filePath, XmlTemplateGenerator.generateAxTableExtensionXml(p.objectName, { fields: p.fields, indexes: p.indexes }));
    return { success: true, filePath };
  });
  return {
    isReady: true, metadataAvailable: true, createSmartTable, createObject,
    validateObject: vi.fn(async () => null),
    refreshProvider: vi.fn(async () => ({ success: true })),
  };
}

const context = (withBridge?: unknown): any => ({
  bridge: withBridge,
  symbolIndex: {
    searchSymbols: vi.fn(() => []),
    getSymbolByName: vi.fn(() => undefined),
    getCustomModels: vi.fn(() => ['Contoso']),
    // Knows that EDTs are indexed, and none by name: the state in which a missing type is created.
    db: { prepare: vi.fn((sql: string) => ({
      all: vi.fn(() => []), get: vi.fn(() => (/type = 'edt' LIMIT 1/.test(sql) ? { 1: 1 } : undefined)), run: vi.fn(),
    })) },
    getReadDb: vi.fn(function (this: any) { return this.db; }),
  },
});

const createArgs = (objectType: string, objectName: string, properties: unknown, extra = {}) => ({
  objectType, objectName, properties, modelName: 'Contoso', packageName: 'Contoso',
  packagePath: 'K:\\PackagesLocalDirectory', addToProject: false, ...extra,
});

const create = async (objectType: string, objectName: string, properties: unknown, br?: unknown) => {
  const r = await handleCreateD365File(request(createArgs(objectType, objectName, properties)), context(br));
  return { text: r.content[0].text, isError: r.isError, xml: [...files].find(([p]) => p.endsWith('.xml'))?.[1] ?? '' };
};

const indexBlock = (xml: string, name: string) =>
  new RegExp(`<AxTableIndex>\\s*<Name>${name}</Name>[\\s\\S]*?</AxTableIndex>`).exec(xml)?.[0] ?? '';

const NO_FLAGS = {
  fields: [{ name: 'RentId', type: 'String', mandatory: 'No', stringSize: '10' }, { name: 'RentLine', type: 'Integer', mandatory: 'Yes' }],
  indexes: [
    { name: 'LineIdx', fields: ['RentLine'], allowDuplicates: 'Yes', alternateKey: 'No' },
    { name: 'RentIdx', fields: ['RentId'], allowDuplicates: 'No', alternateKey: 'Yes' },
  ],
};

describe.each([['with the bridge', true], ['without the bridge', false]])('create table, text flags, %s', (_n, on) => {
  it('writes the value that was asked for', async () => {
    const br = on ? bridge() : undefined;
    const r = await create('table', 'ContosoRentLine', NO_FLAGS, br);

    expect(r.isError).toBeFalsy();
    expect(indexBlock(r.xml, 'LineIdx')).toContain('<AllowDuplicates>Yes</AllowDuplicates>');
    expect(indexBlock(r.xml, 'LineIdx')).not.toContain('<AlternateKey>Yes');
    expect(indexBlock(r.xml, 'RentIdx')).not.toContain('<AllowDuplicates>Yes');
    expect(indexBlock(r.xml, 'RentIdx')).toContain('<AlternateKey>Yes</AlternateKey>');
    expect(/<Name>RentId<\/Name>[\s\S]*?<\/AxTableField>/.exec(r.xml)![0]).not.toContain('<Mandatory>Yes');
    expect(r.text).toContain('left optional as asked (mandatory: false): RentId');
    if (br) {
      expect(br.createSmartTable.mock.calls[0][0].fields[0]).toMatchObject({ mandatory: false, stringSize: 10 });
      expect(r.text).not.toContain('local XML template');
    }
  });

  it('keeps a field optional when mandatory is "No"', async () => {
    const r = await create('table', 'ContosoRentLine', { fields: [{ name: 'Note', type: 'String', mandatory: 'No' }] }, on ? bridge() : undefined);
    expect(r.xml).toContain('<Name>Note</Name>');
    expect(r.xml).not.toContain('<Mandatory>Yes');
  });

  it('takes indexName/indexFields and every field spelling', async () => {
    const r = await create('table', 'ContosoRentLine', {
      fields: [{ name: 'A', type: 'String' }, { name: 'B', type: 'String' }, { name: 'C', type: 'String' }],
      indexes: [{ indexName: 'AIdx', indexFields: ['A', { name: 'B' }, { dataField: 'C' }], allowDuplicates: true }],
    }, on ? bridge() : undefined);
    const block = indexBlock(r.xml, 'AIdx');
    for (const f of ['A', 'B', 'C']) expect(block).toContain(`<DataField>${f}</DataField>`);
  });
});

describe('create table-extension, text flags', () => {
  it.each([true, false])('writes the value that was asked for (bridge: %s)', async on => {
    const r = await create('table-extension', 'CustTable.ContosoExtension', NO_FLAGS, on ? bridge() : undefined);
    expect(indexBlock(r.xml, 'RentIdx')).not.toContain('<AllowDuplicates>Yes');
    expect(indexBlock(r.xml, 'LineIdx')).not.toContain('<AlternateKey>Yes');
    expect(/<Name>RentId<\/Name>[\s\S]*?<\/AxTableField>/.exec(r.xml)![0]).not.toContain('<Mandatory>');
  });
});

describe('create enum, text flags and numbers', () => {
  it('writes isExtensible:"No" as a closed enum', async () => {
    const r = await create('enum', 'ContosoRentStatus', { isExtensible: 'No', enumValues: [{ name: 'Open' }, { name: 'Closed' }] });
    expect(r.isError).toBeFalsy();
    expect(r.xml).not.toContain('<IsExtensible>true');
  });

  it('counts on from a number given as text', async () => {
    const r = await create('enum', 'ContosoRentStatus', { enumValues: [{ name: 'Open', value: '5' }, { name: 'Closed' }] });
    expect([...r.xml.matchAll(/<Value>(\d+)<\/Value>/g)].map(m => m[1])).toEqual(['5', '6']);
  });
});

describe('the same flags on other objects', () => {
  it('writes a security policy with enabled:"No" disabled', async () => {
    const r = await create('security-policy', 'ContosoRentPolicy', { primaryTable: 'CustTable', enabled: 'No', constrainedTable: 'No' });
    expect(r.xml).toContain('<Enabled>No</Enabled>');
    expect(r.xml).toContain('<ConstrainedTable>No</ConstrainedTable>');
  });

  it('reads disableAutoCreate:"No" on a report field as false', () => {
    const { properties } = normalizeCreateSpecValues('report', {
      fields: [{ name: 'A', disableAutoCreate: 'No' }], datasets: [{ name: 'D', fields: [{ name: 'B', disableAutoCreate: 'Yes' }] }],
    }) as any;
    expect(properties.fields[0].disableAutoCreate).toBe(false);
    expect(properties.datasets[0].fields[0].disableAutoCreate).toBe(true);
  });

  it('creates the EDT of a field with the size given as text', async () => {
        await d365foFileTool(request({ action: 'create', ...createArgs('table', 'ContosoRentLine', {
      fields: [{ name: 'A', edt: 'ContosoNewEdt', type: 'String', stringSize: '37' }],
    }) }), context());
    expect([...files].find(([p]) => p.includes('AxEdt'))?.[1]).toContain('<StringSize>37</StringSize>');
  });
});

describe('values that cannot be read', () => {
  it.each([
    ['table', { indexes: [{ name: 'AIdx', fields: ['A'], allowDuplicates: 'Maybe' }] }, /'AIdx': allowDuplicates must be true\/false/],
    ['table', { indexes: [{ name: 'AIdx', fields: ['A'], validTimeStateKey: 'x' }] }, /validTimeStateKey must be/],
    ['table', { indexes: [{ name: 'AIdx', fields: ['A'], validTimeStateMode: 'gap' }] }, /validTimeStateMode must be "Gap" or "NoGap"/],
    ['table', { indexes: [{ name: 'AIdx', fields: [{ fieldName: 'A', direction: 'Descending' }] }] }, /every index key is ascending/],
    ['table', { indexes: [{ name: 'AIdx', fields: [{ fieldName: 'A', includedColumn: 'x' }] }] }, /'A' includedColumn must be/],
    ['table', { indexes: [{ name: 'AIdx', fields: [{ column: 'A' }] }] }, /fields\[0\] names no field/],
    ['table', { indexes: [{ fields: ['A'] }] }, /indexes\[0\] has no name/],
    ['table-extension', { fields: [{ name: 'A', mandatory: 'Maybe' }] }, /fields\[0\] 'A': mandatory must be/],
    ['table', { fields: [{ name: 'A', stringSize: 'long' }] }, /stringSize must be a whole number/],
    ['table', { fields: [{ name: 'A', enumType: 'ContosoNew', enumValues: [{ name: 'X', value: 'one' }] }] }, /'A': enumValues\[0\] 'X': value must be/],
    ['security-policy', { enabled: 'Maybe' }, /enabled must be/],
    ['enum', { isExtensible: 'Maybe' }, /isExtensible must be/],
    ['enum', { enumValues: [{ name: 'Open', value: 'one' }] }, /value must be a whole number/],
  ])('%s: refuses %j and writes nothing', async (type, properties, message) => {
    const br = bridge();
    const r = await create(type, 'ContosoRentLine', properties, br);
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(message);
    expect(r.text).toContain('Nothing was written');
    expect(files.size).toBe(0);
    expect(br.createSmartTable).not.toHaveBeenCalled();
    expect(br.createObject).not.toHaveBeenCalled();
  });

  it('refuses before the field types of the table are created', async () => {
    const r: any = await d365foFileTool(request({ action: 'create', ...createArgs('table', 'ContosoRentLine', {
      fields: [{ name: 'A', edt: 'ContosoNewEdt', type: 'String', mandatory: 'Maybe' }],
    }) }), context(bridge()));
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toMatch(/mandatory must be/);
    expect(files.size).toBe(0);
  });

  it('generate refuses and converts the same values', async () => {
    const gen = async (allowDuplicates: string) => handleGenerateD365Xml(request({
      objectType: 'table', objectName: 'ContosoRentLine', modelName: 'Contoso',
      properties: { indexes: [{ name: 'AIdx', fields: ['A'], allowDuplicates }] },
    }));
    expect((await gen('Maybe')).isError).toBe(true);
    expect((await gen('No')).content[0].text).toContain('<AllowDuplicates>No</AllowDuplicates>');
  });
});

describe('normalizeCreateSpecValues', () => {
  it('leaves its input and other object types alone', () => {
    const input = { indexes: [{ name: 'AIdx', fields: ['A'], allowDuplicates: 'No', alternateKey: '' }] };
    const copy = structuredClone(input);
    const out = normalizeCreateSpecValues('table', input).properties as any;
    expect(out.indexes[0]).toEqual({ name: 'AIdx', fields: ['A'], allowDuplicates: false });
    expect(input).toEqual(copy);
    const cls = { isFinal: 'No' };
    expect(normalizeCreateSpecValues('class', cls).properties).toBe(cls);
  });
});

describe('index values the C# create changes or has no member for', () => {
  const covering = [{ name: 'LineIdx', fields: ['RentId', { fieldName: 'Note', includedColumn: true }], alternateKey: true, validTimeStateKey: true, validTimeStateMode: 'Gap' }];
  const fields = [{ name: 'RentId', type: 'String' }, { name: 'Note', type: 'String' }];

  it.each([
    ['table', 'ContosoRentLine', true], ['table', 'ContosoRentLine', false],
    ['table-extension', 'CustTable.ContosoExtension', true], ['table-extension', 'CustTable.ContosoExtension', false],
  ])('%s %s (bridge: %s): included column and valid-time-state land on disk', async (type, name, on) => {
    const r = await create(type, name, { fields, indexes: covering }, on ? bridge() : undefined);
    expect(r.isError).toBeFalsy();
    const block = indexBlock(r.xml, 'LineIdx');
    expect(block).toContain('<IncludedColumn>Yes</IncludedColumn>');
    expect(block).toContain('<ValidTimeStateKey>Yes</ValidTimeStateKey>');
    expect(block).toContain('<ValidTimeStateMode>Gap</ValidTimeStateMode>');
  });

  it.each([true, false])('a unique index asked not to be an alternate key is not one (bridge: %s)', async on => {
    const r = await create('table', 'ContosoRentLine', {
      fields, indexes: [{ name: 'RentIdx', fields: ['RentId'], allowDuplicates: false, alternateKey: false }],
    }, on ? bridge() : undefined);
    expect(indexBlock(r.xml, 'RentIdx')).toContain('<DataField>RentId</DataField>');
    expect(indexBlock(r.xml, 'RentIdx')).not.toContain('<AlternateKey>Yes');
    if (!on) expect(r.xml).not.toContain('<Mandatory>');
  });
});
