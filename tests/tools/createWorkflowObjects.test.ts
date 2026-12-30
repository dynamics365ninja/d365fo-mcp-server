/**
 * d365fo_file(action="create") for workflow metadata: workflow-category
 * (AxWorkflowCategory), workflow-type (AxWorkflowTemplate, "Workflow Type" in VS)
 * and workflow-approval (AxWorkflowApproval).
 *
 * The server had no writer for any of them, so an agent asked for an approval
 * workflow hand-wrote the XML. The shapes below are those of the files shipped in
 * PackagesLocalDirectory (ApplicationSuite PurchCategory, PurchTableTemplate,
 * PurchTableApproval): root in the Metadata.V2 namespace, Name first, the scalar
 * properties alphabetically, then the collections, nested elements with xmlns="".
 *
 * workflowRoundTrips.json holds the bridge's REAL roundTripXml answers for the
 * documents the generator writes: the platform serializer writes each one back
 * unchanged, so the metadata reader skipped nothing.
 *
 * The create harness (in-memory disk, config and package mocks) is the one
 * createTileAndReadSide.test.ts uses.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import { handleCreateD365File } from '../../src/tools/write/createD365File';
import { XmlTemplateGenerator } from '../../src/tools/xml/xmlTemplateGenerator';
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

const gen = (objectType: string, name: string, properties?: Record<string, unknown>) =>
  XmlTemplateGenerator.generate(objectType, name, undefined, properties);

/** Direct children of the root, in file order. */
const rootChildren = (xml: string) => [...xml.matchAll(/^\t<(\w+)/gm)].map(m => m[1]);

const CATEGORY = { label: '@ContosoExt:RentalWF', helpText: '@ContosoExt:RentalWFHelp', module: 'PurchaseOrder' };
const TEMPLATE = {
  associationType: 'Global', cancelMenuItem: 'ContosoRentalCancel', canceledEventHandler: 'ContosoRentalEventHandler',
  category: 'ContosoRentalCategory', completedEventHandler: 'ContosoRentalEventHandler',
  configDataChangeEventHandler: 'ContosoRentalConfigHandler', configurationKey: 'LogisticsBasic',
  document: 'ContosoRentalDocument', documentMenuItem: 'ContosoRental', helpText: '@ContosoExt:H', label: '@ContosoExt:L',
  startedEventHandler: 'ContosoRentalEventHandler', submitToWorkflowMenuItem: 'ContosoRentalSubmit',
  supportedElements: [
    'ContosoRentalApproval',
    { elementName: 'ContosoRentalTask', type: 'Task' },
    { elementName: 'ContosoRentalAuto', type: 'AutomatedTask', name: 'AutoStep' },
  ],
};
const APPROVAL = {
  canceledEventHandler: 'H', configurationKey: 'LogisticsBasic', delegateMenuItem: 'ContosoRentalDelegate',
  document: 'ContosoRentalDocument', documentMenuItem: 'ContosoRental', documentPreviewFieldGroup: 'Overview',
  helpText: '@ContosoExt:H', label: '@ContosoExt:L', resubmitMenuItem: 'ContosoRentalResubmit',
  startedEventHandler: 'H', workItemsCreatedEventHandler: 'H',
  approveMenuItem: 'ContosoRentalApprove', rejectMenuItem: 'ContosoRentalReject',
  requestChangeMenuItem: 'ContosoRentalRequestChange', outcomeEventHandler: 'ContosoRentalApprovalEventHandler',
};

const PROVIDER = {
  providerClass: 'ContosoApprover', label: '@ContosoExt:L', helpText: '@ContosoExt:H',
  workflowTypes: ['ContosoRentalTemplate', 'ContosoReturnTemplate'],
};

describe('workflow objects are a create objectType with a folder', () => {
  it.each([
    ['workflow-category', 'AxWorkflowCategory'],
    ['workflow-type', 'AxWorkflowTemplate'],
    ['workflow-approval', 'AxWorkflowApproval'],
  ])('%s lives in %s', (objectType, folder) => {
    expect(aotFolderFor(objectType)).toBe(folder);
  });

  it.each([
    ['workflow-category', 'Workflow Categories'],
    ['workflow-type', 'Workflow Types'],
    ['workflow-approval', 'Workflow Approvals'],
  ])('%s goes in the VS project folder "%s"', (objectType, display) => {
    expect((new ProjectFileManager() as any).getFolderName(objectType)).toBe(display);
  });

  it('documents the properties each one reads', () => {
    for (const t of ['workflow-category', 'workflow-type', 'workflow-approval']) {
      expect(renderCreatePropertySpec(t)).not.toContain('takes no extra');
    }
    expect(renderCreatePropertySpec('workflow-type')).toContain('supportedElements');
    expect(renderCreatePropertySpec('workflow-approval')).toContain('approveMenuItem');
  });
});

describe('workflow XML has the shipped shape', () => {
  it('category: Name, HelpText, Label, Module in the V2 namespace', () => {
    const xml = gen('workflow-category', 'ContosoRentalCategory', CATEGORY);
    expect(xml).toContain('<AxWorkflowCategory xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V2">');
    expect(rootChildren(xml)).toEqual(['Name', 'HelpText', 'Label', 'Module']);
  });

  it('type: root AxWorkflowTemplate, scalars alphabetically, then LineItemWorkflows and SupportedElements', () => {
    const xml = gen('workflow-type', 'ContosoRentalTemplate', TEMPLATE);
    expect(xml).toContain('<AxWorkflowTemplate xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V2">');
    const children = rootChildren(xml);
    expect(children[0]).toBe('Name');
    expect(children.slice(-2)).toEqual(['LineItemWorkflows', 'SupportedElements']);
    const scalars = children.slice(1, -2);
    expect(scalars).toEqual([...scalars].sort());
  });

  it('type: an approval reference has no <Type>, a task reference must (absent means Approval)', () => {
    const xml = gen('workflow-type', 'ContosoRentalTemplate', TEMPLATE);
    expect(xml).toContain('<Name>ApprovalContosoRentalApproval</Name>\n\t\t\t<ElementName>ContosoRentalApproval</ElementName>\n\t\t</AxWorkflowElementReference>');
    expect(xml).toContain('<Name>TaskContosoRentalTask</Name>\n\t\t\t<ElementName>ContosoRentalTask</ElementName>\n\t\t\t<Type>Task</Type>');
    expect(xml).toContain('<AxWorkflowElementReference xmlns="">');
  });

  it('approval: the four outcomes in order, Deny disabled, RequestChange disabled without a menu item', () => {
    const xml = gen('workflow-approval', 'ContosoRentalApproval', { document: 'ContosoRentalDocument' });
    expect(rootChildren(xml)).toEqual(['Name', 'Document', 'Approve', 'Deny', 'Reject', 'RequestChange']);
    expect(xml).toMatch(/<Deny>\s*<Name xmlns="">Deny<\/Name>\s*<Enabled xmlns="">No<\/Enabled>\s*<Type xmlns="">Deny<\/Type>/);
    expect(xml).toMatch(/<RequestChange>\s*<Name xmlns="">RequestChange<\/Name>\s*<Enabled xmlns="">No<\/Enabled>/);
    expect(xml).toMatch(/<Reject>\s*<Name xmlns="">Reject<\/Name>\s*<Type xmlns="">Return<\/Type>/);
  });

  it('approval: action menu items and the outcome event handler land on their outcomes', () => {
    const xml = gen('workflow-approval', 'ContosoRentalApproval', APPROVAL);
    expect(xml).toMatch(/<Approve>\s*<Name xmlns="">Approve<\/Name>\s*<ActionMenuItem xmlns="">ContosoRentalApprove<\/ActionMenuItem>\s*<EventHandler xmlns="">ContosoRentalApprovalEventHandler<\/EventHandler>/);
    expect(xml).toMatch(/<RequestChange>\s*<Name xmlns="">RequestChange<\/Name>\s*<ActionMenuItem xmlns="">ContosoRentalRequestChange<\/ActionMenuItem>\s*<EventHandler/);
  });

  it.each([
    ['workflow-type', { document: 'ContosoRentalDocument' }, /requires properties\.category/],
    ['workflow-type', { category: 'ContosoRentalCategory' }, /requires properties\.document/],
    ['workflow-approval', {}, /requires properties\.document/],
    ['workflow-type', { ...TEMPLATE, associationType: 'Tenant' }, /is not a valid value/],
    ['workflow-type', { ...TEMPLATE, supportedElements: [{ elementName: 'X', type: 'Approver' }] }, /is not a valid value/],
    ['workflow-type', { ...TEMPLATE, supportedElements: [{}] }, /needs elementName/],
  ])('refuses %s %j', (objectType, properties, message) => {
    expect(() => gen(objectType, 'ContosoRentalX', properties)).toThrow(message);
  });
});

describe('the platform reads back every element the generator writes (recorded bridge round trips)', () => {
  const FIXTURE = join(__dirname, '..', 'fixtures', 'roundTrip', 'workflowRoundTrips.json');
  const n = (s: string) => s.replace(/\r\n/g, '\n').trimEnd();
  const answers = new Map<string, { ok: boolean; xml: string }>(
    (JSON.parse(readFileSync(FIXTURE, 'utf8')).roundTrips as { input: string; output: { ok: boolean; xml: string } }[])
      .map(r => [n(r.input), r.output]),
  );
  const recorded = async (docs: string[]) => docs.map(d => answers.get(n(d)) as any);

  it.each([
    ['workflow-category', 'ContosoRentalCategory', CATEGORY],
    ['workflow-type', 'ContosoRentalTemplate', TEMPLATE],
    ['workflow-approval', 'ContosoRentalApproval', APPROVAL],
    ['workflow-approval', 'ContosoRentalApproval2', { document: 'ContosoRentalDocument' }],
    ['workflow-participant-provider', 'ContosoApproverProvider', { ...PROVIDER, associationType: 'Global' }],
    ['workflow-hierarchy-provider', 'ContosoApproverProvider', { providerClass: 'ContosoApprover' }],
    ['workflow-queue-provider', 'ContosoApproverProvider', { ...PROVIDER, associationType: 'Other' }],
    ['workflow-due-date-provider', 'ContosoApproverProvider', { providerClass: 'ContosoApprover' }],
  ])('%s %s round-trips unchanged, nothing dropped', async (objectType, name, properties) => {
    const xml = gen(objectType, name, properties);
    const answer = answers.get(n(xml));
    expect(answer, 'the generator output no longer matches the recorded document — re-record it with the bridge').toBeDefined();
    expect(answer!.ok).toBe(true);
    expect(n(answer!.xml)).toBe(n(xml));
    await expect(findDroppedElements(xml, recorded)).resolves.toEqual([]);
  });
});

describe('create writes the workflow object into its folder', () => {
  it('writes an AxWorkflowTemplate for workflow-type', async () => {
    const r = await createInContoso('workflow-type', 'ContosoRentalTemplate', {
      category: 'ContosoRentalCategory', document: 'ContosoRentalDocument', label: '@ContosoExt:L',
    });
    expect(r.isError).toBeFalsy();
    const written = [...files.entries()].find(([p]) => /[\\/]AxWorkflowTemplate[\\/]ContosoRentalTemplate\.xml$/.test(p));
    expect(written, [...files.keys()].join(', ')).toBeDefined();
    expect(written![1]).toContain('<Category>ContosoRentalCategory</Category>');
  });

  it('lists the keys it did not write', async () => {
    const r = await createInContoso('workflow-category', 'ContosoRentalCategory', { label: '@ContosoExt:L', colour: 'Red' });
    expect(r.isError).toBeFalsy();
    expect(r.content[0].text as string).toMatch(/NOT written[^\n]*colour/);
  });

  it('refuses a workflow type without a document and writes nothing', async () => {
    const r = await createInContoso('workflow-type', 'ContosoRentalTemplate', { category: 'ContosoRentalCategory' });
    expect(r.isError).toBe(true);
    expect(r.content[0].text as string).toContain('requires properties.document');
    expect([...files.keys()].filter(p => p.endsWith('.xml'))).toEqual([]);
  });
});

describe('workflow tasks and automated tasks', () => {
  it.each([
    ['workflow-task', 'AxWorkflowTask', 'Workflow Tasks'],
    ['workflow-automated-task', 'AxWorkflowAutomatedTask', 'Workflow Automated Tasks'],
  ])('%s lives in %s, "%s" in the project, and documents its properties', (objectType, folder, display) => {
    expect(aotFolderFor(objectType)).toBe(folder);
    expect((new ProjectFileManager() as any).getFolderName(objectType)).toBe(display);
    expect(renderCreatePropertySpec(objectType)).toContain('REQUIRED');
  });

  const TASK = {
    canceledEventHandler: 'ContosoRentalTaskEventHandler', configurationKey: 'LogisticsBasic',
    delegateMenuItem: 'ContosoRentalDelegate', document: 'ContosoRentalDocument', documentMenuItem: 'ContosoRental',
    documentPreviewFieldGroup: 'AutoReport', helpText: '@ContosoExt:H', label: '@ContosoExt:L',
    resubmitMenuItem: 'ContosoRentalResubmit', startedEventHandler: 'ContosoRentalTaskEventHandler',
    workItemsCreatedEventHandler: 'ContosoRentalTaskEventHandler', outcomeEventHandler: 'ContosoRentalTaskEventHandler',
    outcomes: [
      { name: 'Complete', actionMenuItem: 'ContosoRentalTaskComplete' },
      { name: 'Reject', actionMenuItem: 'ContosoRentalTaskReject', type: 'return' },
      { name: 'RequestChange', actionMenuItem: 'ContosoRentalTaskRequestChange', type: 'RequestChange', eventHandler: 'ContosoOtherHandler' },
    ],
  };

  it('task: scalars alphabetically, then the outcomes in the shipped shape (AdvancedLedgerEntryHeaderTask)', () => {
    const xml = gen('workflow-task', 'ContosoRentalTask', TASK);
    expect(xml.startsWith('<?xml version="1.0" encoding="utf-8"?>\n<AxWorkflowTask xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V2">\n')).toBe(true);
    expect(rootChildren(xml)).toEqual([
      'Name', 'CanceledEventHandler', 'ConfigurationKey', 'DelegateMenuItem', 'Document', 'DocumentMenuItem',
      'DocumentPreviewFieldGroup', 'HelpText', 'Label', 'ResubmitMenuItem', 'StartedEventHandler',
      'WorkItemsCreatedEventHandler', 'WorkflowOutcomes',
    ]);
    expect(xml).toContain(
      '\t<WorkflowOutcomes>\n' +
      '\t\t<AxWorkflowOutcome xmlns="">\n\t\t\t<Name>Complete</Name>\n' +
      '\t\t\t<ActionMenuItem>ContosoRentalTaskComplete</ActionMenuItem>\n' +
      '\t\t\t<EventHandler>ContosoRentalTaskEventHandler</EventHandler>\n\t\t</AxWorkflowOutcome>\n' +
      '\t\t<AxWorkflowOutcome xmlns="">\n\t\t\t<Name>Reject</Name>\n' +
      '\t\t\t<ActionMenuItem>ContosoRentalTaskReject</ActionMenuItem>\n' +
      '\t\t\t<EventHandler>ContosoRentalTaskEventHandler</EventHandler>\n\t\t\t<Type>Return</Type>\n\t\t</AxWorkflowOutcome>\n' +
      '\t\t<AxWorkflowOutcome xmlns="">\n\t\t\t<Name>RequestChange</Name>\n' +
      '\t\t\t<ActionMenuItem>ContosoRentalTaskRequestChange</ActionMenuItem>\n' +
      '\t\t\t<EventHandler>ContosoOtherHandler</EventHandler>\n\t\t\t<Type>RequestChange</Type>\n\t\t</AxWorkflowOutcome>\n' +
      '\t</WorkflowOutcomes>\n</AxWorkflowTask>\n',
    );
  });

  it('task: refuses a missing document, no Complete outcome, an outcome without a menu item, a duplicate and a bad type', () => {
    const t = (props: Record<string, unknown>) => () => gen('workflow-task', 'ContosoRentalTask', props);
    const complete = { name: 'Complete', actionMenuItem: 'M' };
    expect(t({ outcomes: [complete] })).toThrow(/requires properties\.document/);
    expect(t({ document: 'D' })).toThrow(/at least one Complete outcome/);
    expect(t({ document: 'D', outcomes: [{ name: 'Reject', actionMenuItem: 'M', type: 'Return' }] })).toThrow(/at least one Complete outcome/);
    expect(t({ document: 'D', outcomes: [{ name: 'Complete' }] })).toThrow(/needs actionMenuItem/);
    expect(t({ document: 'D', outcomes: [complete, complete] })).toThrow(/two outcomes are called/);
    expect(t({ document: 'D', outcomes: [complete, { name: 'X', actionMenuItem: 'M', type: 'Deny' }] })).toThrow(/not a valid value/);
  });

  it('automated task: Name, then the scalars alphabetically (SysUserRequestInactivateUserAutomatedTask)', () => {
    const xml = gen('workflow-automated-task', 'ContosoRentalAutoTask', {
      configurationKey: 'LogisticsBasic', document: 'ContosoRentalDocument', executionEventHandler: 'ContosoRentalAutoTask',
      helpText: '@ContosoExt:H', label: '@ContosoExt:L', canceledEventHandler: 'ContosoRentalAutoTask',
    });
    expect(xml).toBe(
      '<?xml version="1.0" encoding="utf-8"?>\n' +
      '<AxWorkflowAutomatedTask xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V2">\n' +
      '\t<Name>ContosoRentalAutoTask</Name>\n' +
      '\t<CanceledEventHandler>ContosoRentalAutoTask</CanceledEventHandler>\n' +
      '\t<ConfigurationKey>LogisticsBasic</ConfigurationKey>\n' +
      '\t<Document>ContosoRentalDocument</Document>\n' +
      '\t<ExecutionEventHandler>ContosoRentalAutoTask</ExecutionEventHandler>\n' +
      '\t<HelpText>@ContosoExt:H</HelpText>\n' +
      '\t<Label>@ContosoExt:L</Label>\n' +
      '</AxWorkflowAutomatedTask>\n',
    );
  });

  it('automated task: refuses one without its execution event handler', () => {
    expect(() => gen('workflow-automated-task', 'ContosoRentalAutoTask', { document: 'D' })).toThrow(/requires properties\.executionEventHandler/);
  });

  it('create writes both into their folders and lists unread keys', async () => {
    const task = await createInContoso('workflow-task', 'ContosoRentalTask', {
      document: 'ContosoRentalDocument', outcomes: [{ name: 'Complete', actionMenuItem: 'ContosoRentalTaskComplete' }], colour: 'Red',
    });
    expect(task.isError, task.content[0].text as string).toBeFalsy();
    expect(task.content[0].text as string).toMatch(/NOT written[^\n]*colour/);
    const auto = await createInContoso('workflow-automated-task', 'ContosoRentalAutoTask', {
      document: 'ContosoRentalDocument', executionEventHandler: 'ContosoRentalAutoTask',
    });
    expect(auto.isError, auto.content[0].text as string).toBeFalsy();
    const paths = [...files.keys()];
    expect(paths.some(p => /[\\/]AxWorkflowTask[\\/]ContosoRentalTask\.xml$/.test(p)), paths.join(', ')).toBe(true);
    expect(paths.some(p => /[\\/]AxWorkflowAutomatedTask[\\/]ContosoRentalAutoTask\.xml$/.test(p)), paths.join(', ')).toBe(true);
  });
});

describe('workflow providers', () => {
  const create = (properties: Record<string, unknown>, more: Record<string, unknown> = {}) =>
    handleCreateD365File(req({
      objectType: 'workflow-participant-provider', objectName: 'ContosoApproverProvider', modelName: 'Contoso', packageName: 'Contoso',
      packagePath: 'K:\\PackagesLocalDirectory', addToProject: false, properties, ...more,
    }), undefined as any);
  const written = () => [...files.entries()]
    .find(([p]) => /[\\/]AxWorkflowParticipantAssignmentProvider[\\/]ContosoApproverProvider\.xml$/.test(p))?.[1];

  it('create writes the file, takes the workflow types as one text and lists unread keys', async () => {
    const r = await create({ providerClass: 'ContosoApprover', label: '@ContosoExt:L', workflowTypes: 'ContosoRentalTemplate, ContosoReturnTemplate', colour: 'Red' });
    const text = r.content[0].text as string;
    expect(r.isError, text).toBeFalsy();
    expect(written()).toContain('<Name>ContosoReturnTemplate</Name>');
    expect(text).toMatch(/NOT written[^\n]*colour/);
    expect(text).not.toContain('No workflowTypes given');
  });

  it('says that a provider without workflow types is offered for all, and overwrite limits it', async () => {
    const all = await create({ providerClass: 'ContosoApprover', label: '@ContosoExt:L' });
    expect(all.content[0].text as string).toContain('No workflowTypes given');
    expect(written()).toContain('<WorkflowTemplates xmlns="" />');
    const limited = await create({ providerClass: 'ContosoApprover', label: '@ContosoExt:L', workflowTypes: ['ContosoRentalTemplate'] }, { overwrite: true });
    expect(limited.isError, limited.content[0].text as string).toBeFalsy();
    expect(written()).toContain('<AvailableForAllWorkflowTemplates xmlns="">No</AvailableForAllWorkflowTemplates>');
  });

  it('refuses a provider without its class and writes nothing', async () => {
    const r = await create({ label: '@ContosoExt:L' });
    expect(r.isError).toBe(true);
    expect(r.content[0].text as string).toContain('requires properties.providerClass');
    expect(written()).toBeUndefined();
  });
});
