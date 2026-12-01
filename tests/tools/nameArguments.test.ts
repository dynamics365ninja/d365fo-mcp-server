/**
 * A tool argument that takes a name must be one path segment: the server builds file
 * paths from it.
 */

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerToolHandler } from '../../src/tools/toolHandler';
import type { XppServerContext } from '../../src/types/context';
import { findPathLikeName, isPathLikeName } from '../../src/utils/nameArguments';

const roots = vi.hoisted(() => ({ packages: '' }));
vi.mock('../../src/utils/configManager', async (orig) => ({
  ...(await orig<typeof import('../../src/utils/configManager')>()),
  getConfigManager: () => ({
    ensureLoaded: async () => undefined,
    getModelName: () => 'ContosoExt',
    getAutoDetectedModelName: async () => 'ContosoExt',
    getPackagePath: () => roots.packages,
    getCustomPackagesPath: async () => null,
    getDevEnvironmentType: async () => 'traditional',
    getMicrosoftPackagesPath: async () => null,
    hasRequestContext: () => false,
    setRuntimeContext: () => undefined,
  }),
}));

import { findD365FileOnDisk, findModelDescriptorPath } from '../../src/utils/objectFileLookup';

const BACKSLASH = String.fromCharCode(92);
const PATHS = ['../x', 'a/b', `a${BACKSLASH}b`, `..${BACKSLASH}x`, '..', ' . ', `C:${BACKSLASH}x`, '/etc'];
const NAMES = ['CustTable', 'CustTable.ContosoExtension', 'Contoso Core', 'ContosoExt', 'en-US', 'a..b', '@SYS1'];

describe('isPathLikeName', () => {
  it.each(PATHS)('%j is a path', value => {
    expect(isPathLikeName(value)).toBe(true);
  });
  it.each(NAMES)('%j is a name', value => {
    expect(isPathLikeName(value)).toBe(false);
  });
});

describe('findPathLikeName', () => {
  it.each([
    ['get_object_info', { objectType: 'table', name: '../x' }, 'name'],
    ['get_object_info', { objects: [{ objectType: 'table', objectName: 'a/b' }] }, 'objects[0].objectName'],
    ['get_object_info', { name: 'CustTable', options: { modelName: '..' } }, 'options.modelName'],
    ['generate_object', { mode: 'scaffold', name: '../x' }, 'name'],
    ['d365fo_file', { action: 'create', objectName: '../x' }, 'objectName'],
    ['d365fo_file', { action: 'project', params: { projectName: 'a/b' } }, 'params.projectName'],
    ['labels', { action: 'delete', labelFileId: '../x' }, 'labelFileId'],
    ['labels', { labels: [{ translations: [{ language: 'en-US' }, { language: '../x' }] }] }, 'labels[0].translations[1].language'],
    ['labels', { languages: ['en-US', 'a/b'] }, 'languages[1]'],
    ['update_symbol_index', { model: '../x' }, 'model'],
  ])('%s %j', (tool, args, at) => {
    expect(findPathLikeName(tool, args)).toBe(at);
  });

  it.each([
    ['d365fo_file', { action: 'modify', objectName: 'CustTable', filePath: 'K:/Pkg/x.xml', projectPath: 'K:/p.rnrproj', packagePath: 'K:/Pkg', sourceCode: '// a/b' }],
    ['find_references', { targetName: '/Classes/ContosoA/Methods/run' }],
    ['d365fo_file', { params: { name: 'a/b', displayName: 'In/Out' } }],
    ['labels', { translations: [{ language: 'en-US', text: 'In/Out', comment: 'a/b' }] }],
  ])('leaves paths and free text alone: %s %j', (tool, args) => {
    expect(findPathLikeName(tool, args)).toBeNull();
  });
});

describe('the dispatcher', () => {
  it.each([
    ['get_object_info', { objectType: 'table', name: '../x', options: { include: 'xml' } }],
    ['generate_object', { mode: 'scaffold', objectType: 'table', name: '../x' }],
    ['d365fo_file', { action: 'create', objectType: 'class', objectName: '../x' }],
    ['labels', { action: 'delete', labelFileId: '../x', labelId: 'A' }],
  ])('refuses %s before the tool runs', async (name, args) => {
    let handler: ((request: unknown, extra: unknown) => Promise<any>) | undefined;
    const server = {
      setRequestHandler: (schema: unknown, h: typeof handler) => {
        if (schema === CallToolRequestSchema) handler = h;
      },
      sendLoggingMessage: async () => {},
    };
    registerToolHandler(server as any, { symbolIndex: {} } as unknown as XppServerContext);

    const res = await handler!({ method: 'tools/call', params: { name, arguments: args } }, { _meta: {} });

    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain('takes a name, not a path');
  });
});

describe('disk lookup', () => {
  let root: string;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'name-lookup-'));
    roots.packages = path.join(root, 'a', 'PackagesLocalDirectory');
    for (const file of [
      path.join(roots.packages, 'ContosoExt', 'ContosoExt', 'AxTable', 'ContosoInside.xml'),
      path.join(root, 'outside', 'plain.xml'),
    ]) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, '<AxTable/>');
    }
  });
  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('finds an object by its name', async () => {
    expect(await findD365FileOnDisk('table', 'ContosoInside')).toContain('ContosoInside.xml');
  });

  it.each(['/', BACKSLASH])('does not follow a relative path given as a name (%j)', async separator => {
    const name = ['..', '..', '..', '..', '..', 'outside', 'plain'].join(separator);
    expect(await findD365FileOnDisk('table', name)).toBeNull();
  });

  it('does not follow a path given as a model', async () => {
    expect(await findD365FileOnDisk('table', 'ContosoInside', '../ContosoExt')).toBeNull();
    expect(await findModelDescriptorPath('../ContosoExt')).toBeNull();
  });
});
