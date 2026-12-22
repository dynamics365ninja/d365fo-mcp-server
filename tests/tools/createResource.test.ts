/**
 * d365fo_file(action="create", objectType="resource"): an AxResource and its content file.
 *
 * A resource is two files: the descriptor in <Model>/AxResource/<Name>.xml and the content in
 * <Model>/AxResource/ResourceContent/<TypeOfResource>/<FileName>. Every shipped resource in
 * PackagesLocalDirectory has its content at that path. The server had no writer for either, so
 * an agent hand-wrote the descriptor and had no tool to put the file where the build looks.
 *
 * The create harness (in-memory disk, config and package mocks) is the one
 * createWorkflowObjects.test.ts uses; copyFile and access see the in-memory files here.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import { handleCreateD365File } from '../../src/tools/write/createD365File';
import { XmlTemplateGenerator } from '../../src/tools/xml/xmlTemplateGenerator';
import { findIgnoredResourceProperties, resolveResource } from '../../src/tools/xml/resourceXml';
import { renderCreatePropertySpec } from '../../src/tools/specs/d365foFileOpSpecs';
import { aotFolderFor } from '../../src/metadata/aotFolders';
import { ProjectFileManager } from '../../src/workspace/projectFile';
import { d365foFileTool } from '../../src/server/toolSchemas/d365foFile';
import { lookupCreatedArtifact, _clearCreatedArtifactLedger } from '../../src/workspace/createdArtifactLedger';

const { files } = vi.hoisted(() => ({ files: new Map<string, string>() }));

vi.mock('fs/promises', () => ({
  readFile: vi.fn(async (p: string) => {
    if (files.has(p)) return files.get(p)!;
    if (p.endsWith('.rnrproj')) return `<Project><ItemGroup /></Project>`;
    throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
  }),
  writeFile: vi.fn(async (p: string, content: string) => { files.set(p, content); }),
  copyFile: vi.fn(async (from: string, to: string) => {
    if (!files.has(from)) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    files.set(to, files.get(from)!);
  }),
  mkdir: vi.fn(async () => {}),
  access: vi.fn(async (p: string) => {
    if (/^[A-Za-z]:[\\/]?$/.test(p) || p === '/' || files.has(p)) return;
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

const gen = (name: string, properties?: Record<string, unknown>) =>
  XmlTemplateGenerator.generate('resource', name, undefined, properties);

/** Direct children of the root, in file order. */
const rootChildren = (xml: string) => [...xml.matchAll(/^\t<(\w+)/gm)].map(m => m[1]);

describe('resource is a create objectType with a folder', () => {
  it('has its AOT folder, VS project folder and op-spec', () => {
    expect((d365foFileTool.inputSchema.properties.objectType as any).enum).toContain('resource');
    expect(aotFolderFor('resource')).toBe('AxResource');
    expect((new ProjectFileManager() as any).getFolderName('resource')).toBe('Resources');
    expect(renderCreatePropertySpec('resource')).toContain('EXACTLY ONE of file');
  });
});

describe('resource descriptor has the shipped shape', () => {
  it('writes FileName, HelpText, Label, RelativeUriInModelStore, TypeOfResource in that order', () => {
    const xml = gen('ContosoRentalScript', {
      content: 'var x;', fileName: 'ContosoRentalScript.js', label: '@ContosoExt:L', helpText: '@ContosoExt:H',
      __modelStore: 'ContosoCore\\ContosoExt',
    });
    expect(xml).toContain('<AxResource xmlns:i="http://www.w3.org/2001/XMLSchema-instance">');
    expect(rootChildren(xml)).toEqual(['Name', 'FileName', 'HelpText', 'Label', 'RelativeUriInModelStore', 'TypeOfResource']);
    expect(xml).toContain(
      '<RelativeUriInModelStore>ContosoCore\\ContosoExt\\AxResource\\ResourceContent\\Scripts\\ContosoRentalScript.js</RelativeUriInModelStore>',
    );
    expect(xml).toContain('<TypeOfResource>Scripts</TypeOfResource>');
  });

  it('leaves TypeOfResource out for Images, the default', () => {
    const xml = gen('ContosoLogo', { file: 'C:\\img\\contoso-logo.png' });
    expect(xml).toContain('<FileName>contoso-logo.png</FileName>');
    expect(xml).not.toContain('<TypeOfResource>');
  });

  it('takes the type from the extension, else Data, and a stated type wins', () => {
    const type = (fileName: string, typeOfResource?: string) =>
      resolveResource('ContosoR', { content: '', fileName, typeOfResource }).type;
    expect(type('a.css')).toBe('Styles');
    expect(type('a.htm')).toBe('Html');
    expect(type('a.xml')).toBe('XmlDoc');
    expect(type('a.txt')).toBe('Text');
    expect(type('a.pbix')).toBe('PowerBIReport');
    expect(type('a.json')).toBe('Data');
    expect(type('a.json', 'text')).toBe('Text');
  });

  it('refuses what cannot be written', () => {
    expect(() => gen('ContosoR', {})).toThrow(/exactly one of properties\.file/);
    expect(() => gen('ContosoR', { file: 'C:\\a.png', content: 'x' })).toThrow(/exactly one/);
    expect(() => gen('ContosoR', { file: 'a.png' })).toThrow(/absolute path/);
    expect(() => gen('ContosoR', { content: 'x' })).toThrow(/fileName is required/);
    expect(() => gen('ContosoR', { content: 'x', fileName: '..\\a.js' })).toThrow(/not a plain file name/);
    expect(() => gen('ContosoR', { content: 'x', fileName: 'a.js', typeOfResource: 'Scriptz' })).toThrow(/not a valid value/);
  });

  it('lists the keys it does not read', () => {
    expect(findIgnoredResourceProperties({ file: 'f', label: 'l', tags: 't', caption: 'c' })).toEqual(['caption']);
  });
});

const contentPath = (type: string, fileName: string) =>
  [...files.keys()].find(p => p.replace(/\\/g, '/').endsWith(`/AxResource/ResourceContent/${type}/${fileName}`));

describe('resource create through d365fo_file writes the descriptor and its content', () => {
  it('writes the content from properties.content beside the descriptor', async () => {
    const r = await createInContoso('resource', 'ContosoRentalScript', { content: 'var rental = 1;', fileName: 'ContosoRentalScript.js' });
    expect(r.isError, r.content[0].text as string).toBeFalsy();
    const descriptor = [...files.entries()].find(([p]) => /[\\/]AxResource[\\/]ContosoRentalScript\.xml$/.test(p));
    expect(descriptor).toBeDefined();
    expect(descriptor![1]).toContain('<RelativeUriInModelStore>Contoso\\Contoso\\AxResource\\ResourceContent\\Scripts\\ContosoRentalScript.js');
    const content = contentPath('Scripts', 'ContosoRentalScript.js');
    expect(content).toBeDefined();
    expect(files.get(content!)).toBe('var rental = 1;');
    expect(r.content[0].text as string).toContain('Content file (Scripts)');
  });

  it('copies properties.file in', async () => {
    files.set('C:\\drop\\contoso-logo.png', 'PNGDATA');
    const r = await createInContoso('resource', 'ContosoLogo', { file: 'C:\\drop\\contoso-logo.png', label: '@ContosoExt:Logo' });
    expect(r.isError, r.content[0].text as string).toBeFalsy();
    expect(files.get(contentPath('Images', 'contoso-logo.png')!)).toBe('PNGDATA');
  });

  it('refuses a source file that is not there and writes nothing', async () => {
    const r = await createInContoso('resource', 'ContosoLogo', { file: 'C:\\drop\\missing.png' });
    expect(r.isError).toBe(true);
    expect(r.content[0].text as string).toContain('does not exist');
    expect([...files.keys()].filter(p => /AxResource/.test(p))).toEqual([]);
  });

  it('refuses to replace an existing content file without overwrite', async () => {
    await createInContoso('resource', 'ContosoRentalScript', { content: 'a', fileName: 'ContosoRentalScript.js' });
    const r = await createInContoso('resource', 'ContosoRentalScript2', { content: 'b', fileName: 'ContosoRentalScript.js' });
    expect(r.isError).toBe(true);
    expect(r.content[0].text as string).toContain('exists already');
    expect(files.get(contentPath('Scripts', 'ContosoRentalScript.js')!)).toBe('a');
    expect([...files.keys()].some(p => /ContosoRentalScript2\.xml$/.test(p))).toBe(false);
  });

  // Undo of a create deletes the descriptor; the content file has to go with it, or it is left
  // in ResourceContent and the next create of the same fileName is refused as existing.
  it('records the content file it wrote, so undo can remove it with the descriptor', async () => {
    _clearCreatedArtifactLedger();
    const r = await createInContoso('resource', 'ContosoRentalScript', { content: 'a', fileName: 'ContosoRentalScript.js' });
    expect(r.isError, r.content[0].text as string).toBeFalsy();
    const descriptor = [...files.keys()].find(p => /[\\/]AxResource[\\/]ContosoRentalScript\.xml$/.test(p))!;
    expect(lookupCreatedArtifact(descriptor)?.companionFile).toBe(contentPath('Scripts', 'ContosoRentalScript.js'));
  });

  it('does not record a content file that was there before (overwrite)', async () => {
    const args = {
      objectType: 'resource', objectName: 'ContosoRentalScript', modelName: 'Contoso', packageName: 'Contoso',
      packagePath: 'K:\\PackagesLocalDirectory', addToProject: false, overwrite: true,
    };
    // A first create puts the content file where this platform's path join puts it (a fixed
    // Windows path is never the key the create writes on Linux CI); the second one overwrites it.
    await handleCreateD365File(req({ ...args, properties: { content: 'seed', fileName: 'ContosoRentalScript.js' } }), undefined as any);
    const target = contentPath('Scripts', 'ContosoRentalScript.js')!;
    files.set(target, 'old');
    // Only the content file was there before: the descriptor itself is new.
    for (const p of [...files.keys()]) if (/[\\/]AxResource[\\/]ContosoRentalScript\.xml$/.test(p)) files.delete(p);
    _clearCreatedArtifactLedger();
    const r = await handleCreateD365File(req({
      ...args, properties: { content: 'new', fileName: 'ContosoRentalScript.js' },
    }), undefined as any);
    expect(r.isError, r.content[0].text as string).toBeFalsy();
    expect(files.get(target)).toBe('new');
    const descriptor = [...files.keys()].find(p => /[\\/]AxResource[\\/]ContosoRentalScript\.xml$/.test(p))!;
    expect(lookupCreatedArtifact(descriptor)).toBeDefined();
    expect(lookupCreatedArtifact(descriptor)?.companionFile).toBeUndefined();
  });
});
