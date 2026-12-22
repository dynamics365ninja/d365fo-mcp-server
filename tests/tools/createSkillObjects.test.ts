/**
 * d365fo_file(action="create", objectType="skill"): AxSkill, a built-in business skill
 * the Dynamics 365 ERP MCP server serves to agents.
 *
 * A skill is the element (AxSkill\<Name>.xml) and its SKILL.md (AxSkill\<Name>\SKILL.md),
 * plus optional resources beside it. The element shape is that of the 55 AxSkill files
 * shipped in PackagesLocalDirectory (platform 10.0.2919): root in the Metadata.V1
 * namespace, Name, Instructions, Resources, FeatureClass. skillRoundTrips.json holds the
 * bridge's REAL roundTripXml answers for the documents the generator writes.
 *
 * The SKILL.md checks mirror the platform's skill sync (McpBusinessSkillParser,
 * McpBusinessSkill.isValidName/isValidVersion and its field sizes).
 *
 * The create harness (in-memory disk, config and package mocks) is the one
 * createWorkflowObjects.test.ts uses.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import { handleCreateD365File } from '../../src/tools/write/createD365File';
import { renderCreatePropertySpec } from '../../src/tools/specs/d365foFileOpSpecs';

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



import { findDroppedElements } from '../../src/tools/write/roundTripDrops';
import { aotFolderFor } from '../../src/metadata/aotFolders';
import { ProjectFileManager } from '../../src/workspace/projectFile';
import {
  buildAxSkillXml, parseSkillFrontMatter, skillInstructionProblems, skillInstructionsPath, skillContentDir,
  normalizeSkillResourcePath, toSkillFileText, isSkillElementPath,
} from '../../src/tools/xml/skillXml';
import { lookupCreatedArtifact, _clearCreatedArtifactLedger } from '../../src/workspace/createdArtifactLedger';

const SKILL_MD = [
  '---',
  'name: contoso-rental-lookup',
  'description: >-',
  'description: Look up a rental agreement and its lines. Use for "show rental 42". Not for creating one.',
  'compatibility: Requires FnO MCP Server with data tools.',
  'fno-is-listed: false',
  'metadata:',
  '  author: Contoso',
  '  version: 1.2.0',
  '---',
  '# Rental lookup',
  '',
  'Find the agreement first.',
].filter(l => l !== 'description: >-').join('\n');

const rootChildren = (xml: string) => [...xml.matchAll(/^\t<(\w+)/gm)].map(m => m[1]);
const skillFile = (name = 'ContosoRentalSkill') =>
  [...files.entries()].find(([p]) => new RegExp(`[\\\\/]AxSkill[\\\\/]${name}[\\\\/]SKILL\\.md$`).test(p));
const elementFile = (name = 'ContosoRentalSkill') =>
  [...files.entries()].find(([p]) => new RegExp(`[\\\\/]AxSkill[\\\\/]${name}\\.xml$`).test(p));

describe('skill is a create objectType with a folder', () => {
  it('lives in AxSkill, in the VS project folder "Skills"', () => {
    expect(aotFolderFor('skill')).toBe('AxSkill');
    expect((new ProjectFileManager() as any).getFolderName('skill')).toBe('Skills');
  });

  it('documents what it reads', () => {
    const spec = renderCreatePropertySpec('skill');
    expect(spec).not.toContain('takes no extra');
    expect(spec).toContain('instructionsFile');
    expect(spec).toContain('featureClass');
  });
});

describe('SKILL.md front matter is read the way the platform reads it', () => {
  it('reads name, description, fno-is-listed and metadata.version', () => {
    const fm = parseSkillFrontMatter(SKILL_MD);
    expect(fm).toMatchObject({
      hasFrontMatter: true, name: 'contoso-rental-lookup', listed: 'false', version: '1.2.0', author: 'Contoso',
    });
    expect(fm.description).toMatch(/^Look up a rental agreement/);
  });

  it('reads a quoted value and a | block scalar', () => {
    const fm = parseSkillFrontMatter('---\nname: "a-b"\ndescription: |\n  line one\n  line two\nmetadata:\n  version: \'2.0.0\'\n---\nbody');
    expect(fm.name).toBe('a-b');
    expect(fm.description).toBe('line one\nline two');
    expect(fm.version).toBe('2.0.0');
  });

  it('accepts CRLF line ends', () => {
    expect(parseSkillFrontMatter(SKILL_MD.replace(/\n/g, '\r\n')).name).toBe('contoso-rental-lookup');
  });

  it.each([
    ['no front matter', '# Just a body', /no front matter/],
    ['unclosed front matter', '---\nname: a\ndescription: b\n', /no front matter/],
    ['no name', '---\ndescription: b\n---\n', /no `name`/],
    ['upper-case name', '---\nname: Contoso-Lookup\ndescription: b\n---\n', /is invalid/],
    ['trailing hyphen', '---\nname: contoso-\ndescription: b\n---\n', /is invalid/],
    ['name over 64', `---\nname: ${'a'.repeat(65)}\ndescription: b\n---\n`, /is invalid/],
    ['no description', '---\nname: a\n---\n', /no `description`/],
    ['description over 1000', `---\nname: a\ndescription: ${'x'.repeat(1001)}\n---\n`, /1001 characters/],
    ['bad version', '---\nname: a\ndescription: b\nmetadata:\n  version: 1.0\n---\n', /MAJOR\.MINOR\.PATCH/],
    ['bad listed', '---\nname: a\ndescription: b\nfno-is-listed: maybe\n---\n', /true or false/],
  ])('refuses %s', (_label, md, message) => {
    expect(skillInstructionProblems(md).join('\n')).toMatch(message);
  });

  it('passes a valid SKILL.md', () => {
    expect(skillInstructionProblems(SKILL_MD)).toEqual([]);
  });
});

describe('the AxSkill element has the shipped shape', () => {
  it('V1 namespace, Name, Instructions, Resources, FeatureClass in that order', () => {
    const xml = buildAxSkillXml('ContosoRentalSkill', {
      instructionsPath: 'ContosoCore\\ContosoExt\\AxSkill\\ContosoRentalSkill\\SKILL.md',
      featureClass: 'ContosoRentalSkillsFlight',
      resourcePaths: ['references/catalogue.md'],
    });
    expect(xml).toContain('<AxSkill xmlns="Microsoft.Dynamics.AX.Metadata.V1" xmlns:i="http://www.w3.org/2001/XMLSchema-instance">');
    expect(rootChildren(xml)).toEqual(['Name', 'Instructions', 'Resources', 'FeatureClass']);
    expect(xml).toContain('<AxSkillResource>\n\t\t\t<RelativePath>references/catalogue.md</RelativePath>');
  });

  it('writes no FeatureClass and no Resources when none are given, like the shipped files', () => {
    const xml = buildAxSkillXml('ContosoRentalSkill', { instructionsPath: 'P\\M\\AxSkill\\ContosoRentalSkill\\SKILL.md' });
    expect(rootChildren(xml)).toEqual(['Name', 'Instructions']);
  });

  it('Instructions is the SKILL.md path from the packages root', () => {
    expect(skillInstructionsPath('K:\\PackagesLocalDirectory', 'K:\\PackagesLocalDirectory\\ContosoCore\\ContosoExt\\AxSkill', 'ContosoRentalSkill'))
      .toBe('ContosoCore\\ContosoExt\\AxSkill\\ContosoRentalSkill\\SKILL.md');
  });

  it('knows the content folder of an element', () => {
    expect(skillContentDir('K:\\P\\M\\M\\AxSkill\\ContosoRentalSkill.xml')).toBe('K:\\P\\M\\M\\AxSkill\\ContosoRentalSkill');
    expect(isSkillElementPath('K:\\P\\M\\M\\AxSkill\\ContosoRentalSkill.xml')).toBe(true);
    expect(isSkillElementPath('K:\\P\\M\\M\\AxClass\\ContosoRentalSkill.xml')).toBe(false);
  });

  it.each([
    ['../escape.md', /leaves the skill folder/],
    ['C:\\x.md', /absolute/],
    ['/x.md', /absolute/],
    ['a//b.md', /empty segment/],
    ['SKILL.md', /is the instructions/],
  ])('refuses the resource path %s', (p, message) => {
    expect(normalizeSkillResourcePath(p).problem).toMatch(message);
  });

  it('normalises a resource path to forward slashes', () => {
    expect(normalizeSkillResourcePath('.\\references\\catalogue.md').path).toBe('references/catalogue.md');
  });

  it('writes SKILL.md with CRLF and no BOM', () => {
    expect(toSkillFileText('\uFEFFa\nb\r\nc')).toBe('a\r\nb\r\nc');
  });
});

describe('the platform reads back every element the generator writes (recorded bridge round trips)', () => {
  const FIXTURE = join(__dirname, '..', 'fixtures', 'roundTrip', 'skillRoundTrips.json');
  const n = (s: string) => s.replace(/\r\n/g, '\n').trimEnd();
  // The serializer always writes the collection, even empty, and puts xmlns:i first.
  const canon = (s: string) => n(s).replace(/\n\t<Resources \/>/, '')
    .replace(' xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V1"',
      ' xmlns="Microsoft.Dynamics.AX.Metadata.V1" xmlns:i="http://www.w3.org/2001/XMLSchema-instance"');
  const answers = new Map<string, { ok: boolean; xml: string }>(
    (JSON.parse(readFileSync(FIXTURE, 'utf8')).roundTrips as { input: string; output: { ok: boolean; xml: string } }[])
      .map(r => [n(r.input), r.output]),
  );
  const recorded = async (docs: string[]) => docs.map(d => answers.get(n(d)) as any);
  const P = 'ContosoCore\\ContosoExt\\AxSkill\\ContosoRentalSkill\\SKILL.md';

  it.each([
    [{ instructionsPath: P }],
    [{ instructionsPath: P, featureClass: 'ContosoRentalSkillsFlight' }],
    [{ instructionsPath: P, featureClass: 'ContosoRentalSkillsFlight', resourcePaths: ['references/catalogue.md', 'examples/request.json'] }],
  ])('%j round-trips, nothing dropped', async (properties) => {
    const xml = buildAxSkillXml('ContosoRentalSkill', properties);
    const answer = answers.get(n(xml));
    expect(answer, 'the generator output no longer matches the recorded document — re-record it with the bridge').toBeDefined();
    expect(answer!.ok).toBe(true);
    expect(canon(answer!.xml)).toBe(canon(xml));
    await expect(findDroppedElements(xml, recorded)).resolves.toEqual([]);
  });
});

describe('create writes the element and its SKILL.md', () => {
  beforeEach(() => _clearCreatedArtifactLedger());

  it('writes AxSkill\\<Name>.xml with Instructions pointing at the SKILL.md it writes', async () => {
    const r = await createInContoso('skill', 'ContosoRentalSkill', {
      instructions: SKILL_MD, featureClass: 'ContosoRentalSkillsFlight',
      resources: [{ relativePath: 'references/catalogue.md', content: '# Catalogue\n' }],
    });
    expect(r.isError, r.content[0].text as string).toBeFalsy();
    const el = elementFile();
    expect(el, [...files.keys()].join(', ')).toBeDefined();
    expect(el![1]).toContain('<Instructions>Contoso\\Contoso\\AxSkill\\ContosoRentalSkill\\SKILL.md</Instructions>');
    expect(el![1]).toContain('<FeatureClass>ContosoRentalSkillsFlight</FeatureClass>');
    expect(el![1]).toContain('<RelativePath>references/catalogue.md</RelativePath>');
    const md = skillFile();
    expect(md).toBeDefined();
    expect(md![1]).toBe(SKILL_MD.replace(/\n/g, '\r\n'));
    expect([...files.keys()].some(p => /AxSkill[\\/]ContosoRentalSkill[\\/]references[\\/]catalogue\.md$/.test(p))).toBe(true);
    expect(r.content[0].text as string).toContain('SKILL.md written (front-matter name "contoso-rental-lookup"');
    // instructions is the SKILL.md text, not the element's value: no read-back miss for it.
    expect(r.content[0].text as string).not.toContain('Read-back');
    // ...and no 'NOT in the file' for it either: it went to SKILL.md.
    expect(r.content[0].text as string).not.toMatch(/NOT in the file[^\n]*instructions/);
  });

  it('records the content folder so undo removes it with the element', async () => {
    await createInContoso('skill', 'ContosoRentalSkill', { instructions: SKILL_MD, featureClass: 'F' });
    const el = elementFile()!;
    expect(lookupCreatedArtifact(el[0])?.companionDir).toMatch(/AxSkill[\\/]ContosoRentalSkill$/);
  });

  it('warns when no featureClass switches the skill', async () => {
    const r = await createInContoso('skill', 'ContosoRentalSkill', { instructions: SKILL_MD });
    expect(r.isError).toBeFalsy();
    expect(r.content[0].text as string).toContain('No featureClass');
  });

  it('lists the keys it did not write', async () => {
    const r = await createInContoso('skill', 'ContosoRentalSkill', { instructions: SKILL_MD, featureClass: 'F', label: 'x' });
    expect(r.content[0].text as string).toMatch(/NOT written[^\n]*label/);
  });

  it.each([
    ['no instructions', { featureClass: 'F' }, /needs its SKILL\.md/],
    ['an invalid name', { instructions: SKILL_MD.replace('contoso-rental-lookup', 'Contoso Lookup') }, /is invalid/],
    ['both instructions and instructionsFile', { instructions: SKILL_MD, instructionsFile: 'C:\\x.md' }, /not both/],
    ['a relative instructionsFile', { instructionsFile: 'x.md' }, /absolute path/],
    ['a resource outside the folder', { instructions: SKILL_MD, resources: [{ relativePath: '../x.md', content: 'x' }] }, /leaves the skill folder/],
  ])('refuses %s and writes nothing', async (_label, properties, message) => {
    const r = await createInContoso('skill', 'ContosoRentalSkill', properties);
    expect(r.isError).toBe(true);
    expect(r.content[0].text as string).toMatch(message);
    expect([...files.keys()]).toEqual([]);
  });

  it('reads SKILL.md from instructionsFile', async () => {
    files.set('C:\\skills\\rental.md', SKILL_MD);
    const r = await createInContoso('skill', 'ContosoRentalSkill', { instructionsFile: 'C:\\skills\\rental.md', featureClass: 'F' });
    expect(r.isError, r.content[0].text as string).toBeFalsy();
    expect(skillFile()![1]).toBe(SKILL_MD.replace(/\n/g, '\r\n'));
    expect(r.content[0].text as string).not.toMatch(/NOT in the file[^\n]*instructionsFile/);
  });
});
