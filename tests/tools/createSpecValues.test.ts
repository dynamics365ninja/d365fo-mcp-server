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
 * CreateSmartTable makes every index without duplicates an alternate key, and WriteRelationParam
 * is name, relatedTable and constraints only. Members it does not have are skipped on read.
 */
const pick = (list: any[] | undefined, ...keys: string[]) =>
  list?.map(e => Object.fromEntries(keys.filter(k => e[k] !== undefined).map(k => [k, e[k]])));
const withRelations = (xml: string, relations: any[] = []) => (relations.length === 0 ? xml : xml.replace('\t<Relations />\n',
  `\t<Relations>\n${relations.map(r => `\t\t<AxTableRelation>\n\t\t\t<Name>${r.name}</Name>\n\t\t\t<RelatedTable>${r.relatedTable}</RelatedTable>\n` +
    `\t\t\t<Constraints>\n${r.constraints.map((c: any) => {
      if (!c.field || !c.relatedField) throw new Error('constraint with an empty field name');
      return `\t\t\t\t<AxTableRelationConstraint xmlns=""\n\t\t\t\t\ti:type="AxTableRelationConstraintField">\n\t\t\t\t\t<Name>${c.field}</Name>\n\t\t\t\t\t<Field>${c.field}</Field>\n\t\t\t\t\t<RelatedField>${c.relatedField}</RelatedField>\n\t\t\t\t</AxTableRelationConstraint>\n`;
    }).join('')}\t\t\t</Constraints>\n\t\t</AxTableRelation>\n`).join('')}\t</Relations>\n`));
function bridge() {
  const pathOf = (folder: string, name: string) => `K:\\PackagesLocalDirectory\\Contoso\\Contoso\\${folder}\\${name}.xml`;
  const createSmartTable = vi.fn(async (p: any) => {
    requireBooleans(p);
    const filePath = pathOf('AxTable', p.objectName);
    files.set(filePath, withRelations(buildAxTableXml(p.objectName, {
      fields: pick(p.fields, 'name', 'type', 'edt', 'enumType', 'mandatory', 'label'),
      fieldGroups: p.extraFieldGroups,
      indexes: (p.indexes ?? []).map((ix: any) => (ix.alternateKey || !ix.allowDuplicates
        ? { ...ix, alternateKey: true, allowDuplicates: false } : ix)),
    }), p.relations));
    return { success: true, filePath };
  });
  const createObject = vi.fn(async (p: any) => {
    requireBooleans(p);
    if (p.objectType === 'enum' || p.objectType === 'enum-extension') {
      const enumPath = pathOf('AxEnum', p.objectName);
      files.set(enumPath, XmlTemplateGenerator.generate(p.objectType, p.objectName, undefined, { enumValues: pick(p.values, 'name', 'value', 'label', 'countryRegionCodes') }));
      return { success: true, filePath: enumPath };
    }
    if (p.objectType !== 'table-extension') throw new Error('not used here');
    const filePath = pathOf('AxTableExtension', p.objectName);
    files.set(filePath, withRelations(XmlTemplateGenerator.generateAxTableExtensionXml(p.objectName, {
      fields: pick(p.fields, 'name', 'type', 'edt', 'enumType', 'mandatory', 'label'), indexes: p.indexes, fieldGroups: p.fieldGroups,
    }), p.relations));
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
      fields: [{ name: 'A', disableAutoCreate: 'No' }], datasets: [{ name: 'D', dpClassName: 'ContosoDP', tmpTableName: 'ContosoTmp', fields: [{ name: 'B', disableAutoCreate: 'Yes' }] }],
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
    ['table', { tableGroup: '99' }, /'99' is not a value of AxTable\.TableGroup\. Valid values: Miscellaneous, /],
    ['table', { tableGroup: 99, cacheLookup: 'Bogus' }, /AxTable\.TableGroup.*; 'Bogus' is not a value of AxTable\.CacheLookup/],
    ['table', { createdBy: 'maybe' }, /AxTable\.CreatedBy\. Valid values: Yes or No/],
    ['table', { SaveDataPerCompany: 'maybe' }, /AxTable\.SaveDataPerCompany/],
    ['table-extension', { createdBy: 'maybe' }, /AxTable\.CreatedBy/],
    ['edt', { baseType: 'String', stringSize: 'abc' }, /AxEdt\.StringSize\. Valid values: a whole number/],
    ['edt', { baseType: 'Real', showZero: 'Bogus' }, /ShowZero\. Valid values: No, Yes, Auto/],
    ['menu-item-display', { object: 'CustTable', openMode: '99' }, /AxMenuItemDisplay\.OpenMode/],
    ['data-entity', { primaryTable: 'CustGroup', isPublic: 'maybe' }, /AxDataEntityView\.IsPublic/],
    ['query', { allowCrossCompany: 'maybe' }, /AxQuerySimple\.AllowCrossCompany/],
    ['map', { fields: [{ name: 'A', type: 'String', stringSize: 'abc' }] }, /fields\[0\] 'A': stringSize must be a whole number/],
    ['menu-item-action', { targetType: 'Bogus' }, /AxMenuItemAction\.ObjectType/],
    ['view', { tableGroup: 'Bogus' }, /AxView\.TableGroup/],
    ['map', { visible: 'maybe' }, /AxMap\.Visible/],
    ['security-privilege', { enabled: 'maybe' }, /AxSecurityPrivilege\.Enabled/],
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

  it('hands the writer a member given by number, in another case or by its usual name', () => {
    const of = (type: string, properties: Record<string, unknown>) => normalizeCreateSpecValues(type, properties).properties;
    expect(of('table', { tableGroup: 3, cacheLookup: 'found', tableType: 'RegularTable', createdBy: '1', saveDataPerCompany: false }))
      .toEqual({ tableGroup: 'Main', cacheLookup: 'Found', tableType: 'Regular', createdBy: 'Yes', saveDataPerCompany: 'No' });
    expect(of('menu-item-output', { objectType: 'Report' })).toEqual({ objectType: 'SSRSReport' });
    expect(of('table', { tableGroup: '', label: '99' })).toEqual({ label: '99' });
    expect(of('table', { TableGroup: 'group', SupportInheritance: true })).toEqual({ tableGroup: 'Group', supportInheritance: 'Yes' });
    expect(of('menu-item-action', { targetType: 'class' })).toEqual({ objectType: 'Class' });
    expect(of('edt', { baseType: 'String', stringSize: '' })).toEqual({ edtType: 'AxEdtString' });
    expect(of('edt', { noOfDecimalsIsExtensible: 'Yes' })).toEqual({ noOfDecimalsIsExtensible: true });
  });

  it.each([['with the bridge', true], ['without the bridge', false]])('writes a boolean of the object as Yes/No, %s', async (_n, on) => {
    const r = await create('table', 'ContosoRentLine', { fields: [{ name: 'A', type: 'String' }], saveDataPerCompany: false, supportInheritance: true }, on ? bridge() : undefined);
    expect(r.isError, r.text).toBeFalsy();
    expect(r.xml).toContain('<SaveDataPerCompany>No</SaveDataPerCompany>');
    expect(r.xml).toContain('<SupportInheritance>Yes</SupportInheritance>');
  });

  it('refuses xmlContent the platform could not read, and writes the same file once it can', async () => {
    const xml = (props: string) => `<?xml version="1.0" encoding="utf-8"?>\n<AxView xmlns:i="http://www.w3.org/2001/XMLSchema-instance">\n\t<Name>ContosoRentView</Name>\n${props}\t<Fields />\n</AxView>\n`;
    const write = (content: string) =>
      handleCreateD365File(request(createArgs('view', 'ContosoRentView', undefined, { xmlContent: content })), context());
    for (const bad of ['<TableGroup>99</TableGroup>', '<IsPublic>true</IsPublic>', '<TableGroup>main</TableGroup>']) {
      const r = await write(xml(`\t${bad}\n`));
      expect(r.isError, bad).toBe(true);
      expect(r.content[0].text).toMatch(/could not read this view.*Nothing was written/);
      expect(files.size).toBe(0);
    }
    expect((await write(xml('\t<IsPublic>Yes</IsPublic>\n\t<TableGroup>Main</TableGroup>\n'))).isError).toBeFalsy();
    expect(files.size).toBe(1);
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

describe('values inside the lists of a create', () => {
  const targets = [
    ['table', 'ContosoRentLine', true], ['table', 'ContosoRentLine', false],
    ['table-extension', 'CustTable.ContosoExtension', true], ['table-extension', 'CustTable.ContosoExtension', false],
  ] as const;
  const fieldBlock = (xml: string, name: string) => new RegExp(`<Name>${name}</Name>[\\s\\S]*?</AxTableField>`).exec(xml)?.[0] ?? '';

  it.each(targets)('%s %s (bridge: %s): field and index values land on disk', async (type, name, on) => {
    const r = await create(type, name, {
      fields: [{ name: 'Note', type: 'String', stringSize: 37, helpText: '@ContosoExt:NoteHelp', label: '@ContosoExt:Note', allowEdit: 'No', allowEditOnCreate: 'Yes' }],
      indexes: [{ name: 'NoteIdx', fields: ['Note'], allowDuplicates: true, enabled: 'No' }],
    }, on ? bridge() : undefined);
    const tags = [...fieldBlock(r.xml, 'Note').matchAll(/<(\w+)>/g)].map(m => m[1]);
    expect(tags).toEqual(['Name', 'AllowEdit', 'AllowEditOnCreate', 'HelpText', 'Label', 'StringSize']);
    expect(r.xml).toContain('<StringSize>37</StringSize>');
    expect(indexBlock(r.xml, 'NoteIdx')).toMatch(/<Enabled>No<\/Enabled>\s*<Fields>/);
    expect(r.text).not.toContain('NOT written');
  });

  it.each(targets.filter(([type, , on]) => on || type !== 'table'))('%s %s (bridge: %s): relation values land on disk', async (type, name, on) => {
    const r = await create(type, name, {
      fields: [{ name: 'CustAccount', type: 'String' }],
      relations: [{
        name: 'CustTable', relatedTable: 'CustTable', constraints: [{ fieldName: 'CustAccount', relatedFieldName: 'AccountNum' }],
        cardinality: 'OneMore', relatedTableCardinality: 'exactlyone', relationshipType: 'Composition', onDelete: 'Cascade',
      }],
    }, on ? bridge() : undefined);
    const tags = [...r.xml.slice(r.xml.indexOf('<AxTableRelation>')).split('<Constraints>')[0].matchAll(/<(\w+)>([^<]*)<\//g)].map(m => `${m[1]}=${m[2]}`);
    expect(tags).toEqual(['Name=CustTable', 'Cardinality=OneMore', 'OnDelete=Cascade', 'RelatedTable=CustTable', 'RelatedTableCardinality=ExactlyOne', 'RelationshipType=Composition']);
    expect(r.xml).toContain('<RelatedField>AccountNum</RelatedField>');
    expect(r.text).not.toContain('NOT written');
  });

  it.each(targets)('%s %s (bridge: %s): names the keys nothing reads', async (type, name, on) => {
    const r = await create(type, name, {
      fields: [{ name: 'Qty', type: 'Integer', fieldType: 'AxTableFieldInt', stringSize: 10, visible: false }],
      indexes: [{ name: 'QtyIdx', fields: [{ fieldName: 'Qty', optional: true }], allowDuplicates: true, configurationKey: 'X' }],
    }, on ? bridge() : undefined);
    expect(r.text).toContain("fields 'Qty': visible");
    expect(r.text).toContain("indexes 'QtyIdx': configurationKey");
    expect(r.text).toContain("indexes 'QtyIdx', in fields: optional");
    expect(r.xml).not.toContain('<StringSize>');
    expect(r.xml).toContain('i:type="AxTableFieldInt"');
    expect(r.text).toContain('only a string field has a StringSize');
  });

  it.each(['type', 'fieldType'])('table-extension without the bridge: %s "Integer" is an Integer field', async key => {
    const r = await create('table-extension', 'CustTable.ContosoExtension', { fields: [{ name: 'Qty', [key]: 'Integer' }] });
    expect(r.xml).toContain('i:type="AxTableFieldInt"');
  });

  it('names a field group extension the bridge has no member for', async () => {
    const r = await create('table-extension', 'CustTable.ContosoExtension', { fieldGroupExtensions: [{ name: 'Overview', fields: ['Note'] }] }, bridge());
    expect(r.text).toContain('field group extensions Overview: add with operation="add-field-to-field-group"');
  });

  it.each([
    ['enum', 'ContosoRentStatus', true], ['enum', 'ContosoRentStatus', false],
    ['enum-extension', 'NoYes.ContosoExtension', true], ['enum-extension', 'NoYes.ContosoExtension', false],
  ])('%s %s (bridge: %s): keeps countryRegionCodes, names helpText', async (type, name, on) => {
    const r = await create(type, name, { enumValues: [{ name: 'Open', label: '@ContosoExt:Open', value: 0, countryRegionCodes: 'CZ', helpText: '@ContosoExt:H' }] }, on ? bridge() : undefined);
    expect(r.xml).toMatch(/<CountryRegionCodes>CZ<\/CountryRegionCodes>\s*<Label>/);
    expect(r.xml).not.toContain('<HelpText>');
    expect(r.text).toContain("enumValues 'Open': helpText");
  });

  it('takes sourceCode for the source of a method', async () => {
    const br = bridge();
    await create('table', 'ContosoRentLine', { methods: [{ name: 'find', sourceCode: 'public static void find()\n{\n}' }] }, br);
    expect(br.createSmartTable.mock.calls[0][0].methods[0].source).toContain('find()');
  });

  it.each([
    [{ relations: [{ name: 'R', relatedTable: 'CustTable', cardinality: 'Many', constraints: [] }] }, /'R': cardinality must be one of/],
    [{ relations: [{ name: 'R', relatedTable: 'CustTable', onDelete: 'Delete', constraints: [] }] }, /onDelete must be one of/],
    [{ relations: [{ name: 'R', relatedTable: 'CustTable', constraints: [{ field: 'A' }] }] }, /constraints\[0\] needs field and relatedField/],
    [{ fields: [{ name: 'A', allowEdit: 'Maybe' }] }, /allowEdit must be/],
  ])('refuses %j', async (properties, message) => {
    const r = await create('table', 'ContosoRentLine', properties, bridge());
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(message);
    expect(files.size).toBe(0);
  });

  it('generate names them too', async () => {
    const r: any = await handleGenerateD365Xml(request({
      objectType: 'table', objectName: 'ContosoRentLine', modelName: 'Contoso',
      properties: { fields: [{ name: 'Note', type: 'String', stringSize: 37, visible: false }] },
    }));
    expect(r.content[0].text).toContain('<StringSize>37</StringSize>');
    expect(r.content[0].text).toContain("fields 'Note': visible");
  });
});

describe('a field that only names its EDT', () => {
  it.each(['table', 'table-extension'])('%s without the bridge gets the base type of the EDT', async type => {
    const r = await create(type, type === 'table' ? 'ContosoRentLine' : 'CustTable.ContosoExtension', {
      fields: [{ name: 'Amount', edt: 'AmountMST' }, { name: 'Due', extendedDataType: 'TransDate' }, { name: 'Note', edt: 'Description' }],
    });
    expect([...r.xml.matchAll(/i:type="(\w+)">\s*<Name>(\w+)/g)].map(m => `${m[2]}:${m[1]}`))
      .toEqual(['Amount:AxTableFieldReal', 'Due:AxTableFieldDate', 'Note:AxTableFieldString']);
    expect(r.xml).toContain('<ExtendedDataType>TransDate</ExtendedDataType>');
  });
});

describe('what the reviews of the list values found', () => {
  const typesOf = (xml: string) => [...xml.matchAll(/i:type="(\w+)">\s*<Name>(\w+)/g)].map(m => `${m[2]}:${m[1]}`);

  it.each([true, false])('a field type given as an EDT name or with an enum keeps both (bridge: %s)', async on => {
    const r = await create('table', 'ContosoRentLine', {
      fields: [{ name: 'Level', edt: 'ApprovalLevel', enumType: 'ApprovalLevelType' }, { name: 'Amount', type: 'AmountMST' }, { name: 'Cust', edt: null, extendedDataType: 'CustAccount' }],
    }, on ? bridge() : undefined);
    expect(typesOf(r.xml)).toEqual(['Level:AxTableFieldEnum', 'Amount:AxTableFieldReal', 'Cust:AxTableFieldString']);
    for (const edt of ['AmountMST', 'CustAccount']) expect(r.xml).toContain(`<ExtendedDataType>${edt}</ExtendedDataType>`);
  });

  it('the table template writes properties.methods and the fields of a standard group', async () => {
    const r = await create('table', 'ContosoRentLine', {
      fields: [{ name: 'A', type: 'String' }], methods: [{ name: 'foo', source: 'void foo()\n{\n}' }],
      fieldGroups: [{ name: 'AutoLookup', fields: ['A'] }],
    });
    expect(r.xml).toMatch(/<Name>foo<\/Name>\s*<Source><!\[CDATA\[\s*void foo\(\)/);
    expect(r.xml).toMatch(/<Name>AutoLookup<\/Name>\s*<Fields>\s*<AxTableFieldGroupField>\s*<DataField>A</);
  });

  it('says that a table extension holds no methods', async () => {
    const r = await create('table-extension', 'CustTable.ContosoExtension', { methods: [{ name: 'foo', source: 'void foo() {}' }] }, bridge());
    expect(r.text).toContain('methods foo: a table extension holds none');
  });

  it('generate names the relations the table template has no place for', async () => {
    const r: any = await handleGenerateD365Xml(request({
      objectType: 'table', objectName: 'ContosoRentLine', modelName: 'Contoso',
      properties: { relations: [{ name: 'CustTable', relatedTable: 'CustTable', constraints: [{ field: 'A', relatedField: 'B' }] }] },
    }));
    expect(r.content[0].text).toContain('relations CustTable: add with operation="add-relation"');
  });
});

// allowCrossCompany was in these lists until H-055: the create writes it now.
describe('a key no writer stores is named in the reply', () => {
  const properties = { dataSource: 'CustTable', allowCrossCompany: true, contosoTypo: 'x' };
  const args = { objectType: 'query', objectName: 'ContosoQuery', modelName: 'Contoso', addToProject: false };

  it('by create', async () => {
    const result = await handleCreateD365File(request({ ...args, properties }));
    expect(result.content[0].text).toMatch(/Created query[\s\S]*NOT in the file: contosoTypo\./);
  });

  it('by create with xmlContent, which properties do not change', async () => {
    const xmlContent = XmlTemplateGenerator.generate('query', 'ContosoQuery', undefined, { dataSource: 'CustTable' });
    const result = await handleCreateD365File(request({ ...args, xmlContent, properties: { title: '@SYS1' } }));
    expect(result.content[0].text).toContain('Ignored properties: title. xmlContent is written as given');
  });

  it('by generate', async () => {
    const result = await handleGenerateD365Xml(request({ ...args, properties }) as any);
    expect(result.content[0].text).toContain('NOT in the file: contosoTypo.');
  });
});

describe('an alias is folded into the key the writers read', () => {
  it('an EDT takes its type from baseType', () => {
    const out = normalizeCreateSpecValues('edt', { label: '@SYS1', baseType: 'Real' }).properties;
    expect(out).toEqual({ label: '@SYS1', edtType: 'AxEdtReal' });
    expect(XmlTemplateGenerator.generate('edt', 'ContosoRate', undefined, out)).toContain('i:type="AxEdtReal"');
  });

  it('a baseType that contradicts edtType stays, and is reported', () => {
    const properties = { edtType: 'Real', baseType: 'Date' };
    expect(normalizeCreateSpecValues('edt', properties).properties).toEqual({ ...properties, edtType: 'AxEdtReal' });
  });

  it.each(['enum', 'enum-extension'])('%s: values is enumValues, and no note says it was dropped', async objectType => {
    const objectName = objectType === 'enum' ? 'ContosoKind' : 'ABC.ContosoExt';
    const args = { objectType, objectName, modelName: 'Contoso', addToProject: false };
    for (const run of [handleCreateD365File, handleGenerateD365Xml as any]) {
      const text = (await run(request({ ...args, properties: { values: [{ name: 'ContosoA' }] } }))).content[0].text;
      expect(text).not.toContain('NOT in the file');
    }
    expect([...files.values()].some(x => x.includes('<Name>ContosoA</Name>'))).toBe(true);
  });
});

describe('a list no writer can use', () => {
  it('is refused by create and by generate, with nothing written', async () => {
    const args = createArgs('enum', 'ContosoKind', { enumValues: 'A,B' });
    for (const run of [handleCreateD365File, handleGenerateD365Xml as any]) {
      const result = await run(request(args), context(bridge()));
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('enumValues must be a list');
    }
    expect([...files.keys()].some(p => p.includes('AxEnum'))).toBe(false);
  });

  it.each([['with the bridge', true], ['without the bridge', false]])('a table takes its fields from a JSON sourceCode, %s', async (_n, on) => {
    const sourceCode = JSON.stringify({ label: '@SYS1', fields: [{ name: 'RentId', type: 'String' }], contosoTypo: 'x' });
    const r = await handleCreateD365File(request(createArgs('table', 'ContosoRentLine', undefined, { sourceCode })), context(on ? bridge() : undefined));
    expect(r.isError, r.content[0].text).toBeFalsy();
    expect([...files].find(([p]) => p.endsWith('.xml'))?.[1]).toContain('<Name>RentId</Name>');
    expect(r.content[0].text).toContain('contosoTypo');
  });
});

describe('a key inside a list entry', () => {
  it('that nothing reads is named by create and by generate', async () => {
    const args = createArgs('query', 'ContosoQuery', { dataSource: 'CustTable', ranges: [{ field: 'AccountNum', contosoTypo: 'x' }] });
    for (const run of [handleCreateD365File, handleGenerateD365Xml as any]) {
      const result = await run(request(args), context());
      expect(result.content[0].text).toContain("• ranges 'AccountNum': contosoTypo");
    }
  });
});
