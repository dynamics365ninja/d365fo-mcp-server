/** get_object_info(workflow): reading a provider, and the providers a workflow type can use. */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workflow-providers-'));
/** Files the package folders hold, and whether relative index paths resolve on this host. */
let onDisk: Record<string, string[]> = {};

vi.mock('../../src/utils/objectFileLookup.js', () => ({
  findAotFilesInAllPackages: async (folder: string, match: (f: string) => boolean) =>
    (onDisk[folder] ?? []).filter(f => match(path.basename(f))),
}));
vi.mock('../../src/utils/configManager.js', async importOriginal => ({
  ...(await importOriginal<typeof import('../../src/utils/configManager.js')>()),
  getConfigManager: () => ({ ensureLoaded: async () => {}, getPackagePath: () => root }),
}));

const { XppSymbolIndex } = await import('../../src/metadata/symbolIndex.js');
const { workflowInfoTool } = await import('../../src/tools/readers/workflowProviders.js');

const PARTICIPANT = 'AxWorkflowParticipantAssignmentProvider';
const QUEUE = 'AxWorkflowQueueAssignmentProvider';
const DUE_DATE = 'AxWorkflowDueDateCalculationProvider';
const MODEL = 'ContosoExt';

const typeXml =
  '<AxWorkflowTemplate><Name>ContosoRentTemplate</Name><Category>ContosoRent</Category></AxWorkflowTemplate>';
const provider = (
  folder: string,
  name: string,
  available: string | null,
  types: string[] = [],
  cls = name,
  association = 'Global',
) =>
  `<${folder} xmlns="Microsoft.Dynamics.AX.Metadata.V2"><Name xmlns="">${name}</Name>` +
  (association ? `<AssociationType xmlns="">${association}</AssociationType>` : '') +
  (available === null
    ? ''
    : `<AvailableForAllWorkflowTemplates xmlns="">${available}</AvailableForAllWorkflowTemplates>`) +
  `<ProviderClass xmlns="">${cls}</ProviderClass><WorkflowTemplates xmlns="">` +
  types.map(t => `<AxWorkflowTemplateReference><Name>${t}</Name></AxWorkflowTemplateReference>`).join('') +
  `</WorkflowTemplates></${folder}>`;

function write(folder: string, name: string, xml: string): string {
  const file = path.join(root, MODEL, MODEL, folder, `${name}.xml`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, xml);
  return file;
}
const disk = (folder: string, name: string, xml: string) => (onDisk[folder] ??= []).push(write(folder, name, xml));

const noIndex = {
  getReadDb: () => {
    throw new Error('no index');
  },
};
async function read(name: string, symbolIndex: unknown = noIndex): Promise<string> {
  const request = { method: 'tools/call', params: { name: 'get_object_info', arguments: { name } } };
  const result = (await workflowInfoTool(request as any, { symbolIndex } as any)) as any;
  expect(result.isError).toBeFalsy();
  return result.content[0].text;
}
const line = (text: string, kind: string) => text.split('\n').find(l => l.startsWith(`- ${kind}:`));

beforeEach(() => {
  onDisk = {};
  fs.rmSync(path.join(root, MODEL), { recursive: true, force: true });
  disk('AxWorkflowTemplate', 'ContosoRentTemplate', typeXml);
});
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

describe('a workflow type', () => {
  it('lists the providers that name it apart from those for all types', async () => {
    disk(
      PARTICIPANT,
      'ContosoRentOwner',
      provider(PARTICIPANT, 'ContosoRentOwner', 'No', ['contosorenttemplate'], 'ContosoRentOwnerProvider'),
    );
    disk(PARTICIPANT, 'ContosoOther', provider(PARTICIPANT, 'ContosoOther', 'No', ['ContosoOtherTemplate']));
    disk(PARTICIPANT, 'ContosoAnyone', provider(PARTICIPANT, 'ContosoAnyone', null));
    disk(PARTICIPANT, 'ContosoEveryone', provider(PARTICIPANT, 'ContosoEveryone', 'Yes', ['ContosoOtherTemplate']));
    disk(QUEUE, 'ContosoQueue', provider(QUEUE, 'ContosoQueue', 'No', ['ContosoOtherTemplate']));
    const text = await read('ContosoRentTemplate');
    expect(line(text, 'Participant')).toBe(
      '- Participant: names this type: `ContosoRentOwner` (class `ContosoRentOwnerProvider`); for all types: `ContosoAnyone`, `ContosoEveryone`',
    );
    expect(line(text, 'Queue')).toBe('- Queue: none');
    expect(text.endsWith('From the 5 provider(s) in the package folders.')).toBe(true);
  });

  it('offers a provider for all types only when the association types fit', async () => {
    disk(DUE_DATE, 'ContosoCompanyDue', provider(DUE_DATE, 'ContosoCompanyDue', null, [], 'ContosoCompanyDue', ''));
    disk(DUE_DATE, 'ContosoGlobalDue', provider(DUE_DATE, 'ContosoGlobalDue', null));
    // Named: offered whatever its association type is.
    disk(QUEUE, 'ContosoQueue', provider(QUEUE, 'ContosoQueue', 'No', ['ContosoGlobalTemplate'], 'ContosoQueue', ''));
    const globalType =
      '<AxWorkflowTemplate><Name>ContosoGlobalTemplate</Name><AssociationType>Global</AssociationType></AxWorkflowTemplate>';
    disk('AxWorkflowTemplate', 'ContosoGlobalTemplate', globalType);
    const global = await read('ContosoGlobalTemplate');
    expect(line(global, 'Due date')).toBe(
      '- Due date: for all types: `ContosoGlobalDue`; not offered: `ContosoCompanyDue` (only for types with AssociationType Company, this one is Global)',
    );
    expect(line(global, 'Queue')).toBe('- Queue: names this type: `ContosoQueue`');
    // No AssociationType in the file means Company.
    expect(line(await read('ContosoRentTemplate'), 'Due date')).toBe(
      '- Due date: for all types: `ContosoCompanyDue`, `ContosoGlobalDue`',
    );
  });

  it('lists a provider found under two package roots once', async () => {
    disk(QUEUE, 'ContosoQueue', provider(QUEUE, 'ContosoQueue', null));
    onDisk[QUEUE].push(onDisk[QUEUE][0]);
    expect(line(await read('ContosoRentTemplate'), 'Queue')).toBe('- Queue: for all types: `ContosoQueue`');
  });

  it('does not say "none" for a kind it found no provider of', async () => {
    expect(line(await read('ContosoRentTemplate'), 'Due date')).toContain('not known');
  });

  it('names a provider whose file cannot be read', async () => {
    onDisk[QUEUE] = [path.join(root, MODEL, MODEL, QUEUE, 'ContosoGone.xml')];
    expect(line(await read('ContosoRentTemplate'), 'Queue')).toBe(
      '- Queue: not checked, the XML could not be read: `ContosoGone`',
    );
  });
});

describe('a provider only the index has', () => {
  it('is read from its package-relative path, or from the stored copy', async () => {
    const index = new XppSymbolIndex(':memory:', ':memory:');
    const add = (name: string, filePath: string) =>
      index.addSymbol({ name, type: 'workflow-participant-provider', model: MODEL, filePath } as any);
    write(PARTICIPANT, 'ContosoRelative', provider(PARTICIPANT, 'ContosoRelative', 'No', ['ContosoRentTemplate']));
    add('ContosoRelative', `${MODEL}/${MODEL}/${PARTICIPANT}/ContosoRelative.xml`);
    add('ContosoStored', `/home/vsts/work/1/s/PackagesLocalDirectory/Pkg/Pkg/${PARTICIPANT}/ContosoStored.xml`);
    index.db
      .prepare('INSERT INTO object_source (object_type, name, model, xml_gz, indexed_at) VALUES (?, ?, ?, ?, ?)')
      .run(
        'workflow-participant-provider',
        'ContosoStored',
        MODEL,
        gzipSync(provider(PARTICIPANT, 'ContosoStored', null)),
        '2026-12-28T10:00:00.000Z',
      );
    // The file was deleted after the index was built: no provider, and nothing left unchecked.
    add('ContosoDeleted', `${MODEL}/${MODEL}/${PARTICIPANT}/ContosoDeleted.xml`);
    const text = await read('ContosoRentTemplate', index);
    index.close();
    expect(text.endsWith('From the 2 provider(s) in the package folders and the index.')).toBe(true);
    expect(line(text, 'Participant')).toBe(
      '- Participant: names this type: `ContosoRelative`; for all types: `ContosoStored`',
    );
  });
});

describe('a provider', () => {
  it('says that it is for all types when its file leaves the property out', async () => {
    disk(QUEUE, 'ContosoQueue', provider(QUEUE, 'ContosoQueue', null));
    const text = await read('ContosoQueue');
    expect(text).toContain('# Workflow queue provider: `ContosoQueue`');
    expect(text).toContain(
      'Available for all workflow types. Not set in the file, so the default: AvailableForAllWorkflowTemplates Yes.',
    );
    disk(QUEUE, 'ContosoExplicit', provider(QUEUE, 'ContosoExplicit', 'Yes'));
    expect((await read('ContosoExplicit')).endsWith('Available for all workflow types.')).toBe(true);
  });

  it('says when it is for all types of one association type only', async () => {
    disk(QUEUE, 'ContosoQueue', provider(QUEUE, 'ContosoQueue', null, [], 'ContosoQueue', ''));
    expect(await read('ContosoQueue')).toContain('Available for all workflow types with AssociationType Company.');
  });

  it('lists the types it is for', async () => {
    disk(PARTICIPANT, 'ContosoRentOwner', provider(PARTICIPANT, 'ContosoRentOwner', 'No', ['ContosoRentTemplate']));
    const text = await read('ContosoRentOwner');
    expect(text).toContain('## WorkflowTemplates (1)\n- `ContosoRentTemplate`');
    expect(text).toContain('Available only for the workflow types under WorkflowTemplates.');
  });
});
