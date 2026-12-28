/**
 * d365fo_file(action="create") for the four workflow provider kinds: the shape of the shipped
 * files, what follows from naming workflow types, and what the reply says. The write itself and
 * the recorded bridge round trips are in createWorkflowObjects.test.ts, with its harness.
 */
import { describe, expect, it } from 'vitest';
import { aotFolderFor } from '../../src/metadata/aotFolders';
import { SIMPLE_OBJECT_KINDS } from '../../src/metadata/simpleObjectKinds';
import { WORKFLOW_PROVIDER_KINDS } from '../../src/tools/readers/aotObjectInfo';
import { renderCreatePropertySpec } from '../../src/tools/specs/d365foFileOpSpecs';
import {
  findIgnoredWorkflowProviderProperties,
  isWorkflowProviderType,
  workflowProviderScopeNote,
} from '../../src/tools/xml/workflowProviderXml';
import { XmlTemplateGenerator } from '../../src/tools/xml/xmlTemplateGenerator';
import { ProjectFileManager } from '../../src/workspace/projectFile';

const gen = (objectType: string, properties?: Record<string, unknown>) =>
  XmlTemplateGenerator.generate(objectType, 'ContosoApproverProvider', undefined, properties);
const PARTICIPANT = 'workflow-participant-provider';

describe('workflow providers are create object types', () => {
  it.each(WORKFLOW_PROVIDER_KINDS.map(k => [k.symbolTypes[0], k.folder]))(
    '%s is written to %s, the folder it is indexed from',
    (type, folder) => {
      expect(isWorkflowProviderType(type)).toBe(true);
      expect(aotFolderFor(type)).toBe(folder);
      expect(SIMPLE_OBJECT_KINDS.find(k => k.type === type)?.folder).toBe(folder);
      expect(gen(type, { providerClass: 'ContosoApprover' })).toContain(`\n<${folder} xmlns:i=`);
      expect((new ProjectFileManager() as any).getFolderName(type)).toMatch(/^Workflow .* Providers$/);
      expect(renderCreatePropertySpec(type)).toContain('providerClass');
    },
  );

  it('the spec names the interface of each kind', () => {
    expect(renderCreatePropertySpec(PARTICIPANT)).toContain('Tags: not written');
    expect(renderCreatePropertySpec(PARTICIPANT)).not.toContain('D365FO_DEFAULT_TAG');
    expect(renderCreatePropertySpec('workflow-queue-provider')).toContain('WorkflowQueueProvider');
    expect(renderCreatePropertySpec('workflow-due-date-provider')).toContain('WorkflowDueDateProvider');
  });
});

describe('provider XML', () => {
  it('names its workflow types and is then not available for all (BudgetManagerParticipantProvider)', () => {
    expect(
      gen(PARTICIPANT, {
        providerClass: 'ContosoApprover',
        label: '@ContosoExt:L',
        helpText: '@ContosoExt:H',
        associationType: 'global',
        workflowTypes: ['ContosoRentalTemplate', 'ContosoReturnTemplate', 'contosorentaltemplate'],
      }),
    ).toBe(
      '<?xml version="1.0" encoding="utf-8"?>\n' +
        '<AxWorkflowParticipantAssignmentProvider xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V2">\n' +
        '\t<Name xmlns="">ContosoApproverProvider</Name>\n' +
        '\t<AssociationType xmlns="">Global</AssociationType>\n' +
        '\t<AvailableForAllWorkflowTemplates xmlns="">No</AvailableForAllWorkflowTemplates>\n' +
        '\t<HelpText xmlns="">@ContosoExt:H</HelpText>\n' +
        '\t<Label xmlns="">@ContosoExt:L</Label>\n' +
        '\t<ProviderClass xmlns="">ContosoApprover</ProviderClass>\n' +
        '\t<WorkflowTemplates xmlns="">\n' +
        '\t\t<AxWorkflowTemplateReference>\n\t\t\t<Name>ContosoRentalTemplate</Name>\n\t\t</AxWorkflowTemplateReference>\n' +
        '\t\t<AxWorkflowTemplateReference>\n\t\t\t<Name>ContosoReturnTemplate</Name>\n\t\t</AxWorkflowTemplateReference>\n' +
        '\t</WorkflowTemplates>\n' +
        '</AxWorkflowParticipantAssignmentProvider>\n',
    );
  });

  it('leaves out the defaults Company and Yes', () => {
    const xml = gen(PARTICIPANT, { providerClass: 'ContosoApprover', associationType: 'Company' });
    expect(xml).not.toMatch(/AssociationType|AvailableForAll/);
    expect(xml).toContain('\t<WorkflowTemplates xmlns="" />\n');
  });

  it('refuses a missing class and an unknown association type', () => {
    expect(() => gen(PARTICIPANT, { label: '@ContosoExt:L' })).toThrow(
      /requires properties\.providerClass — nothing was written/,
    );
    expect(() => gen(PARTICIPANT, { providerClass: 'C', associationType: 'Tenant' })).toThrow(
      /Company \| Global \| Other/,
    );
  });
});

describe('what the reply says', () => {
  it('a provider without workflow types is offered for all of them', () => {
    expect(workflowProviderScopeNote(PARTICIPANT, {})).toContain('ALL workflow types with AssociationType Company');
    expect(workflowProviderScopeNote(PARTICIPANT, { associationType: 'Global' })).toContain('ALL workflow types. ');
    expect(workflowProviderScopeNote(PARTICIPANT, { associationType: 'other' })).toContain(
      'matches no standard workflow type',
    );
    expect(workflowProviderScopeNote(PARTICIPANT, { workflowTypes: ['ContosoRentalTemplate'] })).toBe('');
    expect(workflowProviderScopeNote('workflow-type', {})).toBe('');
  });

  it('names the keys it does not read', () => {
    expect(
      findIgnoredWorkflowProviderProperties({
        providerClass: 'C',
        tags: 'T',
        availableForAllWorkflowTypes: 'Yes',
        colour: undefined,
      }),
    ).toEqual(['availableForAllWorkflowTypes']);
  });
});
