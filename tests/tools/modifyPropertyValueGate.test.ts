/**
 * modify-property checks an enum, NoYes or int value against the metamodel before a
 * writer sees it, and a write that throws halfway does not leave half a file.
 * Real files in a temporary folder; only the bridge is mocked.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { modifyD365FileTool } from '../../src/tools/write/modifyD365File';
import { checkScalarValue } from '../../src/tools/xml/metamodelScalars';
import { restoreCutOffFile, readOriginal, settleCutOff } from '../../src/tools/write/writtenFileGuard';
import { upsertDataEntityProperty } from '../../src/tools/xml/dataEntityViewEdit';
import type { XppServerContext } from '../../src/types/context';

const { setProperty, env } = vi.hoisted(() => ({ setProperty: vi.fn(), env: { root: '' } }));
vi.mock('../../src/bridge/bridgeAdapter', async (orig) => ({
  ...(await orig<typeof import('../../src/bridge/bridgeAdapter')>()),
  bridgeSetProperty: setProperty,
  bridgeRefreshProvider: vi.fn(async () => ({ success: true, elapsedMs: 1 })),
  bridgeValidateAfterWrite: vi.fn(async () => null),
}));
vi.mock('../../src/utils/modelClassifier', async (orig) => ({
  ...(await orig<typeof import('../../src/utils/modelClassifier')>()),
  isCustomModel: vi.fn(() => true),
  isStandardModel: vi.fn(() => false),
}));

vi.mock('../../src/utils/configManager', async (orig) => ({
  ...(await orig<typeof import('../../src/utils/configManager')>()),
  getConfigManager: vi.fn(() => ({
    ensureLoaded: async () => {},
    getPackagePath: () => env.root,
    getModelName: () => 'ContosoExt',
    getWriteAnchorModel: () => 'ContosoExt',
    getToolProjectSwitch: () => null,
    getPackageNameFromWorkspacePath: () => 'ContosoExt',
    getProjectPath: async () => null,
    getSolutionPath: async () => null,
    getDevEnvironmentType: async () => 'traditional',
    getCustomPackagesPath: async () => null,
    getMicrosoftPackagesPath: async () => null,
  })),
  fallbackPackagePath: () => env.root,
}));

const TABLE =
  '<?xml version="1.0" encoding="utf-8"?>\r\n<AxTable xmlns:i="http://www.w3.org/2001/XMLSchema-instance">\r\n' +
  '\t<Name>ContosoRentTable</Name>\r\n\t<Label>@SYS1</Label>\r\n\t<TableGroup>Main</TableGroup>\r\n\t<Fields />\r\n</AxTable>\r\n';
const MENU_ITEM =
  '<?xml version="1.0" encoding="utf-8"?>\n<AxMenuItemDisplay xmlns:i="http://www.w3.org/2001/XMLSchema-instance">\n' +
  '\t<Name>ContosoRentItem</Name>\n\t<Object>CustTable</Object>\n</AxMenuItemDisplay>\n';

let root: string;
beforeEach(async () => {
  setProperty.mockReset();
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'value-gate-'));
  env.root = root;
});
afterEach(async () => { await fs.rm(root, { recursive: true, force: true }); });

const context = (): XppServerContext => {
  const stmt = { all: () => [], get: () => undefined, run: () => undefined };
  const db = { prepare: () => stmt };
  return {
    symbolIndex: { searchSymbols: () => [], getSymbolByName: () => undefined, getCustomModels: () => ['ContosoExt'], db, getReadDb: () => db },
    parser: {}, cache: { get: async () => null, set: async () => {}, invalidatePattern: async () => {} },
    workspaceScanner: {}, hybridSearch: {}, termRelationshipGraph: {},
    bridge: { isReady: true, metadataAvailable: true },
  } as unknown as XppServerContext;
};

async function modify(folder: string, objectType: string, name: string, xml: string, propertyPath: string, propertyValue: string) {
  const dir = path.join(root, 'ContosoExt', 'ContosoExt', folder);
  await fs.mkdir(dir, { recursive: true });
  const file = path.join(dir, `${name}.xml`);
  await fs.writeFile(file, xml);
  const result: any = await modifyD365FileTool({
    method: 'tools/call',
    params: { name: 'd365fo_file', arguments: { objectType, objectName: name, filePath: file, operation: 'modify-property', propertyPath, propertyValue } },
  } as any, context());
  return { text: result.content[0].text as string, isError: Boolean(result.isError), after: await fs.readFile(file, 'utf-8') };
}

describe('modify-property checks the value before anything is written', () => {
  it.each([
    ['tableGroup', '99', 'Main'],
    ['tableGroup', 'Bogus', 'Worksheet'],
    ['createdBy', 'maybe', 'Yes or No'],
    ['cacheLookup', 'Found,EntireTable', 'NotInTTS'],
    ['Properties.TableGroup', '99', 'Main'],
  ])('refuses %s=%s, naming the values, and never reaches the bridge', async (property, value, names) => {
    const r = await modify('AxTable', 'table', 'ContosoRentTable', TABLE, property, value);
    expect(r.isError).toBe(true);
    expect(r.text).toContain(`'${value}' is not a value of AxTable.`);
    expect(r.text).toContain(names);
    expect(r.text).toContain('Nothing was written');
    expect(setProperty).not.toHaveBeenCalled();
    expect(r.after).toBe(TABLE);
  });

  it.each([
    ['tableGroup', '4', 'Transaction'],
    ['tableType', 'RegularTable', 'Regular'],
    ['createdBy', '1', 'Yes'],
    ['cacheLookup', 'found', 'Found'],
  ])('hands the bridge %s=%s as %s', async (property, value, spelled) => {
    setProperty.mockResolvedValue({ success: true, message: 'ok' });
    await modify('AxTable', 'table', 'ContosoRentTable', TABLE, property, value);
    expect(setProperty.mock.calls[0].slice(3)).toEqual([property, spelled]);
  });

  it('writes a menu item flag as Yes, not as the true the platform cannot read', async () => {
    const r = await modify('AxMenuItemDisplay', 'menu-item-display', 'ContosoRentItem', MENU_ITEM, 'needsRecord', 'true');
    expect(r.isError, r.text).toBe(false);
    expect(r.after).toContain('<NeedsRecord>Yes</NeedsRecord>');
    expect(r.text).not.toContain('Verification');
  });
});

describe('a write that throws halfway', () => {
  it('leaves the original file, and says so', async () => {
    setProperty.mockImplementation(async () => {
      await fs.writeFile(path.join(root, 'ContosoExt', 'ContosoExt', 'AxTable', 'ContosoRentTable.xml'), TABLE.slice(0, 130));
      throw new Error('cannot be serialized');
    });
    const r = await modify('AxTable', 'table', 'ContosoRentTable', TABLE, 'label', '@SYS2');
    expect(r.isError).toBe(true);
    expect(r.text).toContain('The original content was put back');
    expect(r.after).toBe(TABLE);
  });

  it('gives the XML fallback the whole file when the bridge reports the failure', async () => {
    setProperty.mockImplementation(async () => {
      await fs.writeFile(path.join(root, 'ContosoExt', 'ContosoExt', 'AxTable', 'ContosoRentTable.xml'), TABLE.slice(0, 130));
      return { success: false, message: 'cannot be serialized' };
    });
    const r = await modify('AxTable', 'table', 'ContosoRentTable', TABLE, 'Label', '@SYS2');
    expect(r.isError, r.text).toBe(false);
    // Every writer here drops the line end after the root, as Visual Studio does.
    expect(r.after).toBe(TABLE.replace('@SYS1', '@SYS2').trimEnd());
  });

  it('restores on a cut that ends in an inner element, and leaves a complete or deleted file alone', async () => {
    const file = path.join(root, 'T.xml');
    await fs.writeFile(file, TABLE);
    const original = await readOriginal(file);
    await restoreCutOffFile(original);
    expect(original!.outcome).toBeUndefined();
    await fs.writeFile(file, '<AxTable>\n<Fields>\n<AxTableField>\n</AxTableField>');
    await restoreCutOffFile(original);
    expect(original!.outcome).toBe('restored');
    expect(await fs.readFile(file, 'utf-8')).toBe(TABLE);
    await fs.rm(file);
    const gone = { ...original!, outcome: undefined };
    await restoreCutOffFile(gone);
    expect(gone.outcome).toBeUndefined();
  });

  it('waits for a write that is still running instead of reverting it', async () => {
    const file = path.join(root, 'T.xml');
    await fs.writeFile(file, TABLE);
    const original = await readOriginal(file);
    const other = TABLE.replace('@SYS1', '@SYS9');
    await fs.writeFile(file, other.slice(0, 130));
    setTimeout(() => void fs.writeFile(file, other), 60);
    await restoreCutOffFile(original);
    expect(await fs.readFile(file, 'utf-8')).toBe(other);
  });

  it('says so when the original cannot be put back, or was put back before a refusal', async () => {
    const reply = { content: [{ type: 'text', text: 'bridge error' }], isError: true };
    const file = path.join(root, 'T.xml');
    await fs.writeFile(file, TABLE);
    const original = await readOriginal(file);
    await fs.writeFile(file, TABLE.slice(0, 130));
    await fs.chmod(file, 0o444);
    const failed = await settleCutOff(original, reply);
    await fs.chmod(file, 0o666);
    expect(failed.content[0].text).toMatch(/could not be put back[\s\S]*bridge error/);
    await restoreCutOffFile(original); // the modify-property arm, before the fallback
    expect((await settleCutOff(original, reply)).content[0].text).toContain('The original content was put back');
    expect(await settleCutOff(original, { content: [{ type: 'text', text: 'ok' }] })).toEqual({ content: [{ type: 'text', text: 'ok' }] });
  });
});

describe('the value check itself', () => {
  it('has nothing to say on an unknown type or property, a string, or an empty value', () => {
    expect(checkScalarValue('AxForm', 'TableGroup', 'x')).toBeUndefined();
    expect(checkScalarValue('AxEnumExtension', 'UseEnumValue', 'x')).toBeUndefined();
    expect(checkScalarValue('AxTable', 'Label', 'x')).toBeUndefined();
    expect(checkScalarValue('AxTable', 'PrimaryIndex', 'RentIdx')).toBeUndefined();
    expect(checkScalarValue('AxTable', 'TableGroup', ' ')).toBeUndefined();
  });

  it('checks a table extension against the table', () => {
    expect(checkScalarValue('AxTableExtension', 'CreatedBy', 'true')).toEqual({ value: 'Yes' });
    expect(checkScalarValue('AxTableExtension', 'CreatedBy', 'maybe')).toHaveProperty('refusal');
  });

  it('reads true/false as Yes/No where Auto is the third value, and bounds an int', () => {
    expect(checkScalarValue('AxDataEntityView', 'EnableSetBasedSqlOperations', 'false')).toEqual({ value: 'No' });
    expect(checkScalarValue('AxDataEntityView', 'EnableSetBasedSqlOperations', 'true')).toHaveProperty('refusal');
    expect(checkScalarValue('AxMenuItemDisplay', 'CopyCallerQuery', 'true')).toEqual({ value: 'Yes' });
    expect(checkScalarValue('AxEdtReal', 'ShowZero', 'true')).toEqual({ value: 'Yes' });
    expect(checkScalarValue('AxEdtString', 'StringSize', '99999999999')).toHaveProperty('refusal');
    expect(checkScalarValue('AxEdtString', 'StringSize', '-1')).toEqual({ value: '-1' });
  });

  it('EnableSetBasedSqlOperations is No or Auto: Yes was written, Auto refused', () => {
    const entity = '<AxDataEntityView>\n\t<Name>ContosoEntity</Name>\n\t<Fields />\n</AxDataEntityView>\n';
    expect(upsertDataEntityProperty(entity, 'EnableSetBasedSqlOperations', 'Yes').ok).toBe(false);
    expect(upsertDataEntityProperty(entity, 'EnableSetBasedSqlOperations', 'auto').xml).toContain('>Auto<');
  });
});
