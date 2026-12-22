/**
 * d365fo_file(action="create", objectType="form-part"): the AxFormPart object that lets a
 * form be shown as a FactBox or preview part of another form (through a FormPart menu item).
 *
 * The server had no writer for it, so an agent hand-wrote the XML. The shape below is the one
 * of the 222 files shipped in PackagesLocalDirectory (ApplicationSuite AssetDepreciationPart):
 * no default namespace, <Name>, then <Caption> and <Form>. The metamodel declares exactly
 * Caption and Form after the common Name/IsObsolete/Visibility, and no Tags.
 *
 * The create harness (in-memory disk, config and package mocks) is the one
 * createWorkflowObjects.test.ts uses.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import { handleCreateD365File } from '../../src/tools/write/createD365File';
import { XmlTemplateGenerator } from '../../src/tools/xml/xmlTemplateGenerator';
import { findIgnoredFormPartProperties } from '../../src/tools/xml/formPartXml';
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


const gen = (properties?: Record<string, unknown>) =>
  XmlTemplateGenerator.generate('form-part', 'ContosoRentalPart', undefined, properties);

describe('form-part create', () => {
  it('is a create objectType with its AOT folder and VS project folder', () => {
    expect((d365foFileTool.inputSchema.properties.objectType as any).enum).toContain('form-part');
    expect(aotFolderFor('form-part')).toBe('AxFormPart');
    expect((new ProjectFileManager() as any).getFolderName('form-part')).toBe('Form Parts');
  });

  it('writes the shipped shape: Name, Caption, Form, no namespace and no Tags', () => {
    const xml = gen({ form: 'ContosoRentalPartForm', caption: '@ContosoExt:RentalPart' });
    expect(xml).toBe(
      '<?xml version="1.0" encoding="utf-8"?>\n' +
      '<AxFormPart xmlns:i="http://www.w3.org/2001/XMLSchema-instance">\n' +
      '\t<Name>ContosoRentalPart</Name>\n' +
      '\t<Caption>@ContosoExt:RentalPart</Caption>\n' +
      '\t<Form>ContosoRentalPartForm</Form>\n' +
      '</AxFormPart>\n',
    );
  });

  it('leaves the caption out when none is given', () => {
    const xml = gen({ form: 'ContosoRentalPartForm' });
    expect(xml).not.toContain('<Caption>');
    expect(xml).toContain('\t<Name>ContosoRentalPart</Name>\n\t<Form>ContosoRentalPartForm</Form>\n');
  });

  it('refuses a part without the form it shows', () => {
    expect(() => gen({})).toThrow(/properties\.form is required/);
    expect(() => gen({ form: '  ' })).toThrow(/properties\.form is required/);
  });

  it('escapes the values it writes', () => {
    expect(gen({ form: 'A&B' })).toContain('<Form>A&amp;B</Form>');
  });

  it('documents what it reads and lists what it does not', () => {
    const spec = renderCreatePropertySpec('form-part');
    expect(spec).not.toContain('takes no extra');
    expect(spec).toContain('form (REQUIRED');
    expect(spec).toContain('caption?');
    expect(findIgnoredFormPartProperties({ form: 'F', caption: 'C', tags: 'T', label: 'L' })).toEqual(['label']);
  });
});

describe('form-part create through d365fo_file', () => {
  it('writes AxFormPart/<name>.xml', async () => {
    const r = await createInContoso('form-part', 'ContosoRentalPart', { form: 'ContosoRentalPartForm', caption: '@ContosoExt:RentalPart' });
    expect(r.isError).toBeFalsy();
    const written = [...files.entries()].find(([p]) => /[\\/]AxFormPart[\\/]ContosoRentalPart\.xml$/.test(p));
    expect(written, [...files.keys()].join(', ')).toBeDefined();
    expect(written![1]).toContain('<Form>ContosoRentalPartForm</Form>');
  });

  it('lists the keys it did not write', async () => {
    const r = await createInContoso('form-part', 'ContosoRentalPart', { form: 'ContosoRentalPartForm', label: '@ContosoExt:L' });
    expect(r.isError).toBeFalsy();
    expect(r.content[0].text as string).toMatch(/NOT written[^\n]*label/);
  });

  it('refuses a part without a form and writes nothing', async () => {
    const r = await createInContoso('form-part', 'ContosoRentalPart', { caption: '@ContosoExt:RentalPart' });
    expect(r.isError).toBe(true);
    expect(r.content[0].text as string).toContain('properties.form is required');
    expect([...files.keys()].filter(p => p.endsWith('.xml'))).toEqual([]);
  });
});
