/**
 * d365fo_file(action="create") for cues: objectType "cue" (AxPartCue, a count or sum of the
 * records a menu item opens) and "cue-group" (AxPartCueGroup, the cues a role center shows).
 *
 * The server had no writer for either, so an agent hand-wrote the XML. The shapes below are those
 * of the files shipped in PackagesLocalDirectory (ApplicationSuite CustOpenInvoice,
 * BudgetAmendmentsPendingApprovalCue, BudgetManagerRoleCenterCueGroup): no default namespace,
 * <Name> first, then the properties in the order the metamodel declares them. Neither has Tags.
 *
 * The create harness (in-memory disk, config and package mocks) is the one
 * createWorkflowObjects.test.ts uses.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import { handleCreateD365File } from '../../src/tools/write/createD365File';
import { XmlTemplateGenerator } from '../../src/tools/xml/xmlTemplateGenerator';
import { findIgnoredCueGroupProperties, findIgnoredCueProperties } from '../../src/tools/xml/partCueXml';
import { renderCreatePropertySpec } from '../../src/tools/specs/d365foFileOpSpecs';
import { aotFolderFor } from '../../src/metadata/aotFolders';
import { ProjectFileManager } from '../../src/workspace/projectFile';
import { d365foFileTool } from '../../src/server/toolSchemas/d365foFile';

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
    resolve: vi.fn(async (modelName: string) => ({
      packageName: modelName, modelName, rootPath: 'K:\\PackagesLocalDirectory',
    })),
    resolveWithPackage: vi.fn((m: string, p: string) => ({
      packageName: p, modelName: m, rootPath: 'K:\\PackagesLocalDirectory',
    })),
  })),
}));

vi.mock('../../src/utils/modelClassifier', () => ({
  registerCustomModel: vi.fn(),
  isAsGivenNamingMode: vi.fn(() => false),
  resolveObjectPrefix: vi.fn(() => ''),
  applyObjectPrefix: vi.fn((name: string) => name),
  getObjectSuffix: vi.fn(() => ''),
  applyObjectSuffix: vi.fn((name: string) => name),
  getExtensionNamingStyle: vi.fn(() => 'prefix'),
  getExtensionClassNamingStyle: vi.fn(() => 'prefix'),
  isCustomModel: vi.fn(() => true),
  isStandardModel: vi.fn(() => false),
}));

// The fixtures create into model "Contoso" while the mocked workspace targets "MyModel".
beforeEach(() => {
  process.env.D365FO_CROSS_MODEL_WRITE_MODELS = 'Contoso';
  files.clear();
  vi.clearAllMocks();
});
afterEach(() => { delete process.env.D365FO_CROSS_MODEL_WRITE_MODELS; });

const req = (args: Record<string, unknown>): CallToolRequest => ({
  method: 'tools/call',
  params: { name: 'create_d365fo_file', arguments: args },
});

const createInContoso = (objectType: string, objectName: string, properties: Record<string, unknown>) =>
  handleCreateD365File(req({
    objectType, objectName, modelName: 'Contoso', packageName: 'Contoso',
    packagePath: 'K:\\PackagesLocalDirectory', addToProject: false, properties,
  }), undefined as any);

const gen = (objectType: string, name: string, properties?: Record<string, unknown>) =>
  XmlTemplateGenerator.generate(objectType, name, undefined, properties);

/** Direct children of the root, in file order. */
const rootChildren = (xml: string) => [...xml.matchAll(/^\t<(\w+)/gm)].map(m => m[1]);

describe('cue and cue-group are create objectTypes with folders', () => {
  it.each([
    ['cue', 'AxPartCue', 'Part Cues'],
    ['cue-group', 'AxPartCueGroup', 'Part Cue Groups'],
  ])('%s lives in %s and the VS folder "%s"', (objectType, folder, display) => {
    expect((d365foFileTool.inputSchema.properties.objectType as any).enum).toContain(objectType);
    expect(aotFolderFor(objectType)).toBe(folder);
    expect((new ProjectFileManager() as any).getFolderName(objectType)).toBe(display);
  });

  it('documents the properties each one reads', () => {
    expect(renderCreatePropertySpec('cue')).toContain('menuItemName (REQUIRED');
    expect(renderCreatePropertySpec('cue')).toContain('showAlertWhen?');
    expect(renderCreatePropertySpec('cue-group')).toContain('cues?');
  });
});

describe('cue XML has the shipped shape', () => {
  it('writes every property in metamodel order', () => {
    const xml = gen('cue', 'ContosoRentalOverdue', {
      previewPartReference: 'ContosoRentalPreview', dataField: 'AmountMST', table: 'ContosoRentalTable',
      showSum: 'Yes', showAlertValue: 10, showAlertWhen: 'GreaterThanOrEqualTo', showAlert: true, cueMax: 75,
      menuItemName: 'ContosoRentalOverdueListPage', label: '@ContosoExt:Overdue',
    });
    expect(xml).toContain('<AxPartCue xmlns:i="http://www.w3.org/2001/XMLSchema-instance">');
    expect(rootChildren(xml)).toEqual([
      'Name', 'Label', 'MenuItemName', 'CueMax', 'ShowAlert', 'ShowAlertWhen', 'ShowAlertValue',
      'ShowSum', 'Table', 'DataField', 'PreviewPartReference',
    ]);
    expect(xml).toContain('<ShowAlert>Yes</ShowAlert>');
    expect(xml).toContain('<CueMax>75</CueMax>');
  });

  it('writes CueMax 50 when not stated, as every shipped cue carries', () => {
    const xml = gen('cue', 'ContosoRentalOpen', { menuItemName: 'ContosoRentalListPage', label: '@ContosoExt:Open' });
    expect(xml).toBe(
      '<?xml version="1.0" encoding="utf-8"?>\n' +
      '<AxPartCue xmlns:i="http://www.w3.org/2001/XMLSchema-instance">\n' +
      '\t<Name>ContosoRentalOpen</Name>\n' +
      '\t<Label>@ContosoExt:Open</Label>\n' +
      '\t<MenuItemName>ContosoRentalListPage</MenuItemName>\n' +
      '\t<CueMax>50</CueMax>\n' +
      '</AxPartCue>\n',
    );
  });

  it('refuses a cue without a menu item, a sum without its field, and values the platform drops', () => {
    expect(() => gen('cue', 'ContosoC', { label: 'x' })).toThrow(/menuItemName is required/);
    expect(() => gen('cue', 'ContosoC', { menuItemName: 'M', showSum: 'Yes', table: 'T' })).toThrow(/needs properties\.table and properties\.dataField/);
    expect(() => gen('cue', 'ContosoC', { menuItemName: 'M', showAlertWhen: 'Above' })).toThrow(/not a valid value/);
    expect(() => gen('cue', 'ContosoC', { menuItemName: 'M', cueMax: 'many' })).toThrow(/whole number/);
  });

  it('lists the keys it does not read', () => {
    expect(findIgnoredCueProperties({ menuItemName: 'M', label: 'L', tags: 'T', query: 'Q' })).toEqual(['query']);
  });
});

describe('cue-group XML has the shipped shape', () => {
  it('writes Label, then the references with designer-spread positions', () => {
    const xml = gen('cue-group', 'ContosoRentalCues', {
      label: '@ContosoExt:RentalCues',
      cues: ['ContosoRentalOpen', { cue: 'ContosoRentalOverdue', name: 'OverdueRef' }],
    });
    expect(rootChildren(xml)).toEqual(['Name', 'Label', 'Cues']);
    expect(xml).toContain(
      '\t<Cues>\n' +
      '\t\t<AxPartCueReference>\n\t\t\t<Name>ContosoRentalOpen</Name>\n\t\t\t<Cue>ContosoRentalOpen</Cue>\n' +
      '\t\t\t<ElementPosition>715827882</ElementPosition>\n\t\t</AxPartCueReference>\n' +
      '\t\t<AxPartCueReference>\n\t\t\t<Name>OverdueRef</Name>\n\t\t\t<Cue>ContosoRentalOverdue</Cue>\n' +
      '\t\t\t<ElementPosition>1431655764</ElementPosition>\n\t\t</AxPartCueReference>\n' +
      '\t</Cues>\n',
    );
  });

  it('writes an empty <Cues /> without cues, as a new group serializes', () => {
    expect(gen('cue-group', 'ContosoRentalCues', { label: 'L' })).toContain('\t<Label>L</Label>\n\t<Cues />\n</AxPartCueGroup>');
  });

  it('refuses two references with one name and a reference without a cue', () => {
    expect(() => gen('cue-group', 'ContosoG', { cues: ['A', 'a'] })).toThrow(/two references are named/);
    expect(() => gen('cue-group', 'ContosoG', { cues: [{ name: 'X' }] })).toThrow(/names no cue/);
    expect(() => gen('cue-group', 'ContosoG', { cues: 'A' })).toThrow(/must be a list/);
    expect(findIgnoredCueGroupProperties({ label: 'L', cues: [], caption: 'C' })).toEqual(['caption']);
  });
});

describe('cue create through d365fo_file', () => {
  it('writes AxPartCue/<name>.xml', async () => {
    const r = await createInContoso('cue', 'ContosoRentalOpen', { menuItemName: 'ContosoRentalListPage', label: '@ContosoExt:Open' });
    expect(r.isError).toBeFalsy();
    const written = [...files.entries()].find(([p]) => /[\\/]AxPartCue[\\/]ContosoRentalOpen\.xml$/.test(p));
    expect(written, [...files.keys()].join(', ')).toBeDefined();
    expect(r.content[0].text as string).not.toContain('NOT written');
    expect(r.content[0].text as string).not.toContain('has no <Label>');
  });

  it('writes AxPartCueGroup/<name>.xml and warns about a missing label and unread keys', async () => {
    const r = await createInContoso('cue-group', 'ContosoRentalCues', { cues: ['ContosoRentalOpen'], caption: 'C' });
    expect(r.isError).toBeFalsy();
    expect([...files.keys()].some(p => /[\\/]AxPartCueGroup[\\/]ContosoRentalCues\.xml$/.test(p))).toBe(true);
    const text = r.content[0].text as string;
    expect(text).toMatch(/NOT written[^\n]*caption/);
    expect(text).toContain('has no <Label>');
  });

  it('refuses a cue without a menu item and writes nothing', async () => {
    const r = await createInContoso('cue', 'ContosoRentalOpen', { label: '@ContosoExt:Open' });
    expect(r.isError).toBe(true);
    expect([...files.keys()].filter(p => p.endsWith('.xml'))).toEqual([]);
  });
});
