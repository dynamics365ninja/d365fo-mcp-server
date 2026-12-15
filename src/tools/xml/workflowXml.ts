/**
 * Builders for the workflow metadata d365fo_file(action="create") writes:
 * AxWorkflowCategory, AxWorkflowTemplate (Visual Studio calls it "Workflow type")
 * and AxWorkflowApproval.
 *
 * Shapes are taken from the files shipped in PackagesLocalDirectory (40 categories,
 * 127 templates, 119 approvals): the root is in the Metadata.V2 namespace, Name comes
 * first, then the scalar properties alphabetically, then the collections. Nested
 * elements reset the namespace with xmlns="", as every shipped file does. An element
 * out of that order is dropped on deserialization without a word, so the element
 * lists below are a contract, not a style.
 *
 * Only what the caller states is written. Cross-references (category, document
 * class, menu items, event handlers) are written VERBATIM: pass the final names.
 */
import { escapeXml } from '../../utils/xmlEscape.js';
import { assertKnownEnumValue } from '../../utils/axEnumProperties.js';

export type WorkflowObjectType = 'workflow-category' | 'workflow-type' | 'workflow-approval';

interface WorkflowElement {
  /** XML element name. */
  element: string;
  /** `properties` key that sets it. */
  key: string;
  /** Members of the platform enum; absent for a string property. */
  values?: readonly string[];
}

/** Scalar properties after <Name>, in serialization order. */
const SCALARS: Record<WorkflowObjectType, readonly WorkflowElement[]> = {
  'workflow-category': [
    { element: 'HelpText', key: 'helpText' },
    { element: 'Label', key: 'label' },
    { element: 'Module', key: 'module' },
  ],
  'workflow-type': [
    { element: 'AssociationType', key: 'associationType', values: ['Company', 'Global'] },
    { element: 'CancelMenuItem', key: 'cancelMenuItem' },
    { element: 'CanceledEventHandler', key: 'canceledEventHandler' },
    { element: 'Category', key: 'category' },
    { element: 'CompletedEventHandler', key: 'completedEventHandler' },
    { element: 'ConfigDataChangeEventHandler', key: 'configDataChangeEventHandler' },
    { element: 'ConfigurationKey', key: 'configurationKey' },
    { element: 'Document', key: 'document' },
    { element: 'DocumentMenuItem', key: 'documentMenuItem' },
    { element: 'HelpText', key: 'helpText' },
    { element: 'Label', key: 'label' },
    { element: 'StartedEventHandler', key: 'startedEventHandler' },
    { element: 'SubmitToWorkflowMenuItem', key: 'submitToWorkflowMenuItem' },
  ],
  'workflow-approval': [
    { element: 'CanceledEventHandler', key: 'canceledEventHandler' },
    { element: 'ConfigurationKey', key: 'configurationKey' },
    { element: 'DelegateMenuItem', key: 'delegateMenuItem' },
    { element: 'Document', key: 'document' },
    { element: 'DocumentMenuItem', key: 'documentMenuItem' },
    { element: 'DocumentPreviewFieldGroup', key: 'documentPreviewFieldGroup' },
    { element: 'HelpText', key: 'helpText' },
    { element: 'Label', key: 'label' },
    { element: 'ResubmitMenuItem', key: 'resubmitMenuItem' },
    { element: 'StartedEventHandler', key: 'startedEventHandler' },
    { element: 'WorkItemsCreatedEventHandler', key: 'workItemsCreatedEventHandler' },
  ],
};

/** Keys read besides the scalars. `tags` is written after the create (write/tagsApply.ts). */
const EXTRA_KEYS: Record<WorkflowObjectType, readonly string[]> = {
  'workflow-category': [],
  'workflow-type': ['supportedElements'],
  'workflow-approval': ['approveMenuItem', 'rejectMenuItem', 'requestChangeMenuItem', 'outcomeEventHandler'],
};

/** Without these the platform rejects the object: the create is refused instead. */
const REQUIRED: Record<WorkflowObjectType, readonly string[]> = {
  'workflow-category': [],
  'workflow-type': ['category', 'document'],
  'workflow-approval': ['document'],
};

const ROOT: Record<WorkflowObjectType, string> = {
  'workflow-category': 'AxWorkflowCategory',
  'workflow-type': 'AxWorkflowTemplate',
  'workflow-approval': 'AxWorkflowApproval',
};

export function isWorkflowObjectType(objectType: string): objectType is WorkflowObjectType {
  return Object.hasOwn(ROOT, objectType);
}

/** `properties` keys the generator does not read; the create reply lists them. */
export function findIgnoredWorkflowProperties(objectType: WorkflowObjectType, properties?: Record<string, any>): string[] {
  const known = new Set([...SCALARS[objectType].map(e => e.key), ...EXTRA_KEYS[objectType], 'tags']);
  return Object.keys(properties ?? {}).filter(k => !known.has(k) && properties![k] !== undefined);
}

function present(value: unknown): boolean {
  return value !== undefined && value !== null && String(value).trim() !== '';
}

function scalarLines(objectType: WorkflowObjectType, name: string, properties?: Record<string, any>): string {
  const missing = REQUIRED[objectType].filter(k => !present(properties?.[k]));
  if (missing.length) {
    throw new Error(
      `${objectType} '${name}' requires properties.${missing.join(' and properties.')} — nothing was written. ` +
      'See get_knowledge(kind="op-spec", topic="' + objectType + '").',
    );
  }
  return SCALARS[objectType]
    .map(({ element, key, values }) => {
      let value = present(properties?.[key]) ? String(properties![key]).trim() : '';
      if (values) value = assertKnownEnumValue(`${objectType} '${name}': ${key}`, value, values, '');
      return value ? `\t<${element}>${escapeXml(value)}</${element}>\n` : '';
    })
    .join('');
}

type SupportedElementKind = 'Approval' | 'Task' | 'AutomatedTask';
const SUPPORTED_ELEMENT_KINDS: readonly SupportedElementKind[] = ['Approval', 'Task', 'AutomatedTask'];

/**
 * One <AxWorkflowElementReference>. Shipped templates name the reference after the
 * kind followed by the element ("ApprovalPurchTableApproval"), and write <Type> only
 * for a kind that is not Approval: an absent Type means Approval, so a task written
 * without it is read as an approval that does not exist.
 */
function supportedElementXml(entry: unknown, templateName: string): string {
  const e = typeof entry === 'string' ? { elementName: entry } : (entry ?? {}) as Record<string, unknown>;
  const elementName = String(e.elementName ?? e.element ?? '').trim();
  if (!elementName) {
    throw new Error(
      `workflow-type '${templateName}': every supportedElements entry needs elementName ` +
      '(a string, or {elementName, type?, name?}) — nothing was written.',
    );
  }
  const kind = assertKnownEnumValue(
    `workflow-type '${templateName}': supportedElements[${elementName}].type`, e.type, SUPPORTED_ELEMENT_KINDS, 'Approval',
  ) as SupportedElementKind;
  const refName = present(e.name) ? String(e.name).trim() : `${kind}${elementName}`;
  return `\t\t<AxWorkflowElementReference xmlns="">
\t\t\t<Name>${escapeXml(refName)}</Name>
\t\t\t<ElementName>${escapeXml(elementName)}</ElementName>
${kind === 'Approval' ? '' : `\t\t\t<Type>${kind}</Type>\n`}\t\t</AxWorkflowElementReference>\n`;
}

export function buildAxWorkflowCategoryXml(name: string, properties?: Record<string, any>): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<AxWorkflowCategory xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V2">
\t<Name>${name}</Name>
${scalarLines('workflow-category', name, properties)}</AxWorkflowCategory>
`;
}

export function buildAxWorkflowTemplateXml(name: string, properties?: Record<string, any>): string {
  const scalars = scalarLines('workflow-type', name, properties);
  const raw = properties?.supportedElements;
  const entries: unknown[] = raw === undefined || raw === null ? [] : Array.isArray(raw) ? raw : [raw];
  const supported = entries.map(e => supportedElementXml(e, name)).join('');
  return `<?xml version="1.0" encoding="utf-8"?>
<AxWorkflowTemplate xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V2">
\t<Name>${name}</Name>
${scalars}\t<LineItemWorkflows />
${supported ? `\t<SupportedElements>\n${supported}\t</SupportedElements>` : '\t<SupportedElements />'}
</AxWorkflowTemplate>
`;
}

/**
 * The four outcomes are fixed members of AxWorkflowApproval, written on every shipped
 * approval in the order Approve, Deny, Reject, RequestChange. Deny is disabled (70 of
 * the 82 approvals in ApplicationSuite). RequestChange is enabled only when it has an
 * action menu item: an enabled outcome needs one, and so do Approve and Reject, which
 * stay enabled (pass approveMenuItem and rejectMenuItem).
 */
function outcomeXml(
  element: string,
  opts: { type?: string; enabled: boolean; menuItem?: string; eventHandler?: string },
): string {
  const lines = [`\t\t<Name xmlns="">${element}</Name>`];
  if (opts.menuItem) lines.push(`\t\t<ActionMenuItem xmlns="">${escapeXml(opts.menuItem)}</ActionMenuItem>`);
  if (!opts.enabled) lines.push('\t\t<Enabled xmlns="">No</Enabled>');
  else if (opts.eventHandler) lines.push(`\t\t<EventHandler xmlns="">${escapeXml(opts.eventHandler)}</EventHandler>`);
  if (opts.type) lines.push(`\t\t<Type xmlns="">${opts.type}</Type>`);
  return `\t<${element}>\n${lines.join('\n')}\n\t</${element}>\n`;
}

export function buildAxWorkflowApprovalXml(name: string, properties?: Record<string, any>): string {
  const scalars = scalarLines('workflow-approval', name, properties);
  const str = (k: string): string | undefined => (present(properties?.[k]) ? String(properties![k]).trim() : undefined);
  const handler = str('outcomeEventHandler');
  const requestChange = str('requestChangeMenuItem');
  return `<?xml version="1.0" encoding="utf-8"?>
<AxWorkflowApproval xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V2">
\t<Name>${name}</Name>
${scalars}${outcomeXml('Approve', { enabled: true, menuItem: str('approveMenuItem'), eventHandler: handler })}${
    outcomeXml('Deny', { type: 'Deny', enabled: false })}${
    outcomeXml('Reject', { type: 'Return', enabled: true, menuItem: str('rejectMenuItem'), eventHandler: handler })}${
    outcomeXml('RequestChange', { type: 'RequestChange', enabled: !!requestChange, menuItem: requestChange, eventHandler: handler })
  }</AxWorkflowApproval>
`;
}

export function buildWorkflowXml(objectType: WorkflowObjectType, name: string, properties?: Record<string, any>): string {
  switch (objectType) {
    case 'workflow-category': return buildAxWorkflowCategoryXml(name, properties);
    case 'workflow-type': return buildAxWorkflowTemplateXml(name, properties);
    case 'workflow-approval': return buildAxWorkflowApprovalXml(name, properties);
  }
}
