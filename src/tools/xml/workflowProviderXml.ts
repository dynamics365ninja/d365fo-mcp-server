/**
 * Builder for the four workflow provider kinds d365fo_file(action="create") writes: the
 * objects that register an X++ class as a participant, hierarchy, queue or due date
 * provider and say which workflow types may use it.
 *
 * The four share one shape, taken from the 38 shipped and custom files read: root in the
 * Metadata.V2 namespace, every child with xmlns="", Name first, then the properties in the
 * order below. An element out of that order is dropped on deserialization without a word.
 *
 * AvailableForAllWorkflowTemplates follows from `workflowTypes` and is not a property of its
 * own: every file that names workflow types says No, every other one leaves out the default, Yes.
 */
import { escapeXml } from '../../utils/xmlEscape.js';
import { assertKnownEnumValue } from '../../utils/axEnumProperties.js';

const ROOT = {
  'workflow-participant-provider': 'AxWorkflowParticipantAssignmentProvider',
  'workflow-hierarchy-provider': 'AxWorkflowHierarchyAssignmentProvider',
  'workflow-queue-provider': 'AxWorkflowQueueAssignmentProvider',
  'workflow-due-date-provider': 'AxWorkflowDueDateCalculationProvider',
} as const;

export type WorkflowProviderObjectType = keyof typeof ROOT;

/** Company is the platform's default and is left out of a file, as the shipped ones do. */
const ASSOCIATION_TYPES = ['Company', 'Global', 'Other'] as const;

/** Keys read, and `tags`: tagsApply.ts reports itself that it does not write them for these types. */
const KNOWN_KEYS = new Set(['associationType', 'helpText', 'label', 'providerClass', 'workflowTypes', 'tags']);

export function isWorkflowProviderType(objectType: string): objectType is WorkflowProviderObjectType {
  return Object.hasOwn(ROOT, objectType);
}

const text = (value: unknown): string => (value === undefined || value === null ? '' : String(value).trim());

/** The workflow types named, each once: platform names are not case-sensitive, the first spelling stays. */
function workflowTypeNames(properties?: Record<string, any>): string[] {
  const raw = properties?.workflowTypes;
  const names = (Array.isArray(raw) ? raw : [raw]).map(text).filter(Boolean);
  const lower = names.map(n => n.toLowerCase());
  return names.filter((_, i) => lower.indexOf(lower[i]) === i);
}

export function buildWorkflowProviderXml(
  objectType: WorkflowProviderObjectType,
  name: string,
  properties?: Record<string, any>,
): string {
  const providerClass = text(properties?.providerClass);
  if (!providerClass) {
    throw new Error(
      `${objectType} '${name}' requires properties.providerClass — nothing was written. ` +
        `See get_knowledge(kind="op-spec", topic="${objectType}").`,
    );
  }
  const association = assertKnownEnumValue(
    `${objectType} '${name}': associationType`,
    properties?.associationType,
    ASSOCIATION_TYPES,
    'Company',
  );
  const types = workflowTypeNames(properties);
  const line = (element: string, value: string) =>
    value ? `\t<${element} xmlns="">${escapeXml(value)}</${element}>\n` : '';
  const references = types
    .map(
      t =>
        `\t\t<AxWorkflowTemplateReference>\n\t\t\t<Name>${escapeXml(t)}</Name>\n\t\t</AxWorkflowTemplateReference>\n`,
    )
    .join('');
  return `<?xml version="1.0" encoding="utf-8"?>
<${ROOT[objectType]} xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V2">
${line('Name', name)}${line('AssociationType', association === 'Company' ? '' : association)}${line(
  'AvailableForAllWorkflowTemplates',
  types.length ? 'No' : '',
)}${line('HelpText', text(properties?.helpText))}${line('Label', text(properties?.label))}${line(
  'ProviderClass',
  providerClass,
)}${
  references
    ? `\t<WorkflowTemplates xmlns="">\n${references}\t</WorkflowTemplates>`
    : '\t<WorkflowTemplates xmlns="" />'
}
</${ROOT[objectType]}>
`;
}

/** `properties` keys the generator does not read; the create reply lists them. */
export function findIgnoredWorkflowProviderProperties(properties?: Record<string, any>): string[] {
  return Object.keys(properties ?? {}).filter(k => !KNOWN_KEYS.has(k) && properties![k] !== undefined);
}

/** Said when no workflow type is named: a forgotten list offers the provider everywhere, or nowhere. */
export function workflowProviderScopeNote(objectType: string, properties?: Record<string, any>): string {
  if (!isWorkflowProviderType(objectType) || workflowTypeNames(properties).length) return '';
  const association = text(properties?.associationType).toLowerCase() || 'company';
  const scope = {
    company: 'this provider is offered for ALL workflow types with AssociationType Company',
    global: 'this provider is offered for ALL workflow types',
    other: 'AssociationType Other matches no standard workflow type, so this provider is offered for none of them',
  }[association];
  return (
    `\nℹ️ No workflowTypes given: ${scope}. To name the types, create it again with overwrite=true, ` +
    'the same properties and workflowTypes.'
  );
}
