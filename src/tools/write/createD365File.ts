/**
 * D365FO File Creator Tool
 * Creates physical XML files in the AOT package structure
 */

import { edtExtensionCreateRefusal } from '../xml/edtExtensionGuard.js';
import { entityLabelNote } from './entityLabelNote.js';
import { sameTitleFieldsNote } from './titleFieldNote.js';
import * as fs from 'fs/promises';
import { aotFolderFor } from '../../metadata/aotFolders.js';
import { directXmlModifyIndex, directXmlSetIndexFields, directXmlSetIndexValidTimeState, coerceNoYesFlag } from './directXmlWriters.js';
import { applyCreateTags } from './tagsApply.js';
import { writeFileAtomic } from '../../utils/atomicFileWrite.js';
import { XmlTemplateGenerator, XppSplitError } from '../xml/xmlTemplateGenerator.js';
import { describesFormDesign, formSourceMethods, unappliedFormProperties, withFormDataSource } from '../xml/formXml.js';
import { findIgnoredEntityProperties, unaskedPublicNames } from '../xml/dataEntityXml.js';
import { findIgnoredTileProperties } from '../xml/tileXml.js';
import { findIgnoredWorkflowProperties, isWorkflowObjectType } from '../xml/workflowXml.js';
import { findIgnoredWorkflowProviderProperties, workflowProviderScopeNote } from '../xml/workflowProviderXml.js';
import { findIgnoredViewExtensionProperties } from '../xml/viewExtensionXml.js';
import { findIgnoredCompositeEntityProperties } from '../xml/compositeDataEntityXml.js';
import { findIgnoredSkillProperties, prepareSkill, skillContentDir, skillInstructionsPath, toSkillFileText, type PreparedSkill } from '../xml/skillXml.js';
import { findIgnoredKpiProperties } from '../xml/kpiXml.js';
import { findIgnoredFormPartProperties } from '../xml/formPartXml.js';
import { findIgnoredCueGroupProperties, findIgnoredCueProperties } from '../xml/partCueXml.js';
import { findIgnoredResourceProperties, RESOURCE_MODEL_STORE_KEY } from '../xml/resourceXml.js';
import { writeResourceContent } from './resourceContent.js';
import { findIgnoredAggregateProperties } from '../xml/aggregateXml.js';
import { provisionStagingTable } from './stagingTableProvisioning.js';
import { foldJsonTableSource } from '../xml/createListSpecs.js';
import { normalizeCreateSpecValues } from '../xml/createSpecValues.js';
import { applyNestedCreateValues } from '../xml/createNestedValues.js';
import * as path from 'path';
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { getConfigManager } from '../../utils/configManager.js';
import { describePackagesRootScan } from '../../utils/packagesRoot.js';
import { upsertWrittenFileIntoIndex } from './inlineIndexUpsert.js';
import { ProjectFileManager, ProjectFileFinder, registerFileInActiveProject } from '../../workspace/projectFile.js';
import { bridgeSetsProperty, upsertRootScalar } from '../xml/rootScalarWrite.js';
import { firstLeafText } from '../../utils/xmlScan.js';
import { unreadEntryKeys, unreadEntryKeysNote, unwrittenCreateKeys, unwrittenKeysNote } from './createKeyAccounting.js';
import { unreadableScalars } from './serializerOmittedDefaults.js';
import { modifyTypeFor } from '../specs/modifyObjectTypes.js';
import { verifyWrittenFile, renderWriteVerification, runInlineBpCheck, membershipOf, bridgeMessageNote, renderBatchEditHint, verifyWriteIntent, createIntentFor } from './inlineWriteVerification.js';
import { roundTripNote } from './roundTripDrops.js';
import { validateWrittenXpp } from './inlineXppValidation.js';
import { createPhaseTimer } from '../../utils/phaseTimer.js';
import { registerCustomModel, resolveObjectPrefix } from '../../utils/modelClassifier.js';
import { labelPrefixNote } from '../../utils/labelPrefix.js';
import { renameDisclosure, resolveCreateObjectName, applyRenameToContent } from './createObjectName.js';
import { resolvePackageNameAsModel, resolveWriteTarget } from './resolveWriteTarget.js';
import { crossModelWriteRefusal, standDownNotice } from '../../utils/crossModelWriteGuard.js';
import { readOnlyModelRefusal } from '../../utils/metadataRoots.js';
import { resolveAnchorModel, resolveModelDependency } from './writeAnchorGuard.js';
import { withBlankLineAfterMethods, xppMethodSourceForXml } from '../../utils/xppFormat.js';
import { bridgeValidateAfterWrite, canBridgeCreate, bridgeCreateObject, bridgeCreateSmartTable, isBridgeFailure, describeBridgeFailure, rejectedBridgeInput } from '../../bridge/index.js';
import type { BridgeFailure } from '../../bridge/index.js';
import * as debouncedRefresh from '../../bridge/debouncedRefresh.js';
import { subscriberAccessLevelValue } from '../../utils/subscriberAccessLevel.js';
import {
  checkObjectIdentity,
  renderIdentityRefusal,
} from './objectIdentityGate.js';
import { enforceGrounding } from '../../utils/provenanceStore.js';
import { gateOnFormPatternErrors, isFormPatternEnforceEnabled } from '../analysis/validateFormPattern.js';
import { gateOnControlElementOrder, autoFixControlElementOrder } from '../../validation/formControlElementOrder.js';
import { validateFormExtensionControlShape, buildFormExtensionShapeError } from '../../utils/formExtensionShapeValidator.js';
import { describeBlockingDataMethods, gateFormDataMethods } from './formDataMethodGate.js';
import { gateOnReferenceErrors } from './resolveReferences.js';
import { normalizeD365Xml } from '../../utils/d365XmlNormalizer.js';
import { resolveFieldBaseTypes, withFieldBaseTypes } from './edtFieldTypes.js';
import { withEdtTypeFromExtends, bridgeEdtBaseTypeName } from './edtBaseTypeFromExtends.js';
import { recordCreatedArtifact } from '../../workspace/createdArtifactLedger.js';
import { resolveOrCreateLabelRef, type AutoLabelTarget } from './createLabel.js';
import { isRawLabelText } from '../../utils/labelReference.js';
import { sayOncePerSession } from '../../utils/repeatedNotes.js';
import { ensureFormMetadataNamespace, FORM_METADATA_NAMESPACE } from '../../utils/formMetadataNamespace.js';
import {
  reconcileTableCreateProperties,
  renderTableCreateHonestyReport,
} from '../xml/createTablePropertyHonesty.js';
import { relationFieldsFromSpecs, relationOnDeleteFromSpecs, unaskedAutoGroups, unaskedTableProperties, type TableBpDefaultsOptions } from '../xml/tableBpDefaults.js';
import { fieldEdtNames, resolveEdtRelations } from '../xml/edtRelationResolver.js';
import { applyMenuItemBpDefaults, renderMenuItemBpNote } from '../xml/menuItemBpDefaults.js';
import { menuItemFormAllLocal, menuItemFormRefHint } from '../xml/formDataSourceDomain.js';
import { menuItemKindOf } from '../../utils/bpCreateDefaults.js';
import type { XppServerContext } from '../../types/context.js';
import { resolveProjectForModel, describeProjectMismatch } from '../../workspace/workspaceModels.js';

/** Microsoft standard models custom code is never created in, lower-cased. */
const KNOWN_MICROSOFT_MODELS = new Set([
  'applicationsuite', 'applicationcommon', 'applicationfoundation', 'applicationplatform',
  'applicationwebcomponents', 'applicationworkspaces', 'foundation',
  'directory', 'dimensions', 'currency', 'calendar', 'casemanagement',
  'contactperson', 'datasharing', 'dataupgrade', 'datamaintenance',
  'electronicreporting', 'electronicreportingcore',
  'banktype', 'banktypes', 'benefitsmanagement', 'creditmanagement',
]);


/**
 * Builds the "no projectPath could be resolved" warning shown when
 * addToProject=true but neither projectPath/solutionPath nor auto-detection
 * produced a usable path. When multiple .rnrproj files exist in the workspace,
 * auto-detection deliberately refuses to guess between them (see
 * workspaceDetector.ts detectD365Project) — list the candidates so the caller
 * knows to pass projectPath explicitly instead of silently landing on the
 * wrong project.
 */
/**
 * Once-per-session wrapper around the full warning.
 *
 * Measured: the block below rode on EVERY create in a project-less workspace
 * (~230 chars each time). It states a fact about the WORKSPACE, not about the
 * object just written, so repeating it verbatim on the twentieth create tells
 * the caller nothing it did not already have - and every one of those bytes is
 * re-read by every later request in the session. First occurrence stays whole;
 * later ones shrink to a pointer. See src/utils/repeatedNotes.ts.
 *
 * Scoped by the candidate situation rather than the model: the two branches
 * below say different things, and a workspace can move from one to the other
 * when a project is configured mid-session.
 */
function buildNoProjectPathWarning(): string {
  const candidates = getConfigManager().getWorkspaceProjectCandidates();
  // Keyed by the candidate PATHS, not their count: two different workspaces that
  // happen to have the same number of .rnrproj files would otherwise share one
  // key, and the second would never see its own candidate list.
  const scope = candidates.length > 1
    ? `ambiguous:${candidates.map(c => c.projectPath ?? c.modelName).sort().join('|')}`
    : 'none';
  return sayOncePerSession(
    'no-project-path',
    scope,
    buildNoProjectPathWarningFull(),
    `\n⚠️ Not added to a project (no projectPath resolved; pass projectPath, or set workspace.projectPath in d365fo-mcp.json).\n`,
  );
}

function buildNoProjectPathWarningFull(): string {
  // The WORKSPACE candidates, not getAllDetectedProjects(): under
  // D365FO_SOLUTIONS_PATH the latter lists every project across every solution,
  // which would put a wrong count behind "in this workspace" and can run to
  // dozens of lines in what should be a short, actionable warning.
  const candidates = getConfigManager().getWorkspaceProjectCandidates();
  if (candidates.length > 1) {
    return `\n⚠️ addToProject=true but no projectPath could be resolved: ${candidates.length} .rnrproj ` +
      `files were found in this workspace and none matched unambiguously.\n` +
      `The file was created on disk but was NOT added to any Visual Studio project.\n\n` +
      `Pass projectPath explicitly to target the right one:\n` +
      candidates.map(c => `   - ${c.modelName}: ${c.projectPath ?? '(no .rnrproj)'}`).join('\n') + '\n';
  }
  // Same refusal, other route: the SOLUTIONS-PATH scan resolved the model and
  // stopped short of choosing between the projects that build it. Those were
  // recorded and then never shown — the caller got the generic message below and
  // no way to know a choice was all that was missing.
  const ambiguous = getConfigManager().getAmbiguousProjectPaths();
  if (ambiguous.length > 1) {
    const model = getConfigManager().getModelName() ?? 'this model';
    return `\n⚠️ addToProject=true but no projectPath could be resolved: ${ambiguous.length} projects ` +
      `build model "${model}" and none was auto-selected.\n` +
      `The file was created on disk but was NOT added to any Visual Studio project.\n\n` +
      `Pass projectPath explicitly to target the right one:\n` +
      ambiguous.slice(0, 10).map(pp => `   - ${pp}`).join('\n') +
      (ambiguous.length > 10 ? `\n   … and ${ambiguous.length - 10} more` : '') + '\n';
  }
  // The .mcp.json shape was five lines of JSON in a warning the caller usually
  // resolves by just passing projectPath; naming the key is enough.
  return `\n⚠️ addToProject=true but no projectPath could be resolved.\n` +
    `The file was created on disk but was NOT added to any Visual Studio project.\n` +
    `Pass projectPath explicitly, or set workspace.projectPath in d365fo-mcp.json (D365FO_PROJECT_PATH).\n`;
}

/**
 * The `d365fo_file(action="modify", …, operations:[…])` call that carries the
 * SAME entries the refused create was carrying.
 *
 * A create that lands on an existing object used to answer with three generic
 * retry options ("pass overwrite=true", "use modify", "pick another name"), and
 * the one the caller actually wants — apply these exact fields/indexes/values to
 * the object that is already there — was none of them. Naming `modify` without
 * its operations buys a discovery round trip: the caller must go and look the
 * per-operation parameter names up (they are NOT the create spelling: an EDT is
 * `fieldType` here, an index's fields are objects, …) before it can retry. So
 * the translation is done here, where both spellings are already known, and the
 * answer is one copy-paste rather than one more call.
 *
 * Method sources are named but not re-emitted: the caller is holding the X++ it
 * just passed, and inlining it again would put the whole class into a response
 * that is then re-billed on every later request in the session.
 */
export function renderEquivalentModifyCall(
  objectType: string,
  objectName: string,
  args: { properties?: Record<string, any>; sourceCode?: string },
): string {
  const ops: Record<string, unknown>[] = [];
  const props = args.properties ?? {};

  const put = (o: Record<string, unknown>, k: string, v: unknown) => {
    if (v !== undefined && v !== null && v !== '') o[k] = v;
  };

  for (const f of Array.isArray(props.fields) ? props.fields : []) {
    const op: Record<string, unknown> = { operation: 'add-field', fieldName: f?.name ?? f?.fieldName };
    if (f?.enumType) {
      // An enum-typed field is an AxTableFieldEnum: fieldEnumType and NO fieldType.
      put(op, 'fieldEnumType', f.enumType);
    } else {
      // `fieldType` on modify is the EDT name; the base-type keyword create takes
      // as `type` is `fieldBaseType` there.
      const edt = f?.edt ?? f?.extendedDataType;
      put(op, 'fieldType', edt);
      if (!edt) put(op, 'fieldBaseType', f?.type ?? f?.fieldType);
    }
    put(op, 'fieldMandatory', f?.mandatory);
    put(op, 'fieldLabel', f?.label);
    put(op, 'fieldGroupPrompt', f?.groupPrompt);
    put(op, 'fieldHelpText', f?.helpText);
    put(op, 'fieldStringSize', f?.stringSize === undefined ? undefined : String(f.stringSize));
    ops.push(op);
  }

  for (const g of Array.isArray(props.fieldGroups) ? props.fieldGroups : []) {
    const op: Record<string, unknown> = { operation: 'add-field-group', fieldGroupName: g?.name ?? g?.fieldGroupName };
    put(op, 'fieldGroupFields', g?.fields ?? g?.fieldGroupFields);
    put(op, 'fieldGroupLabel', g?.label);
    ops.push(op);
  }

  for (const idx of Array.isArray(props.indexes) ? props.indexes : []) {
    const raw = idx?.fields ?? idx?.indexFields;
    const op: Record<string, unknown> = { operation: 'add-index', indexName: idx?.name ?? idx?.indexName };
    if (Array.isArray(raw)) {
      op.indexFields = raw.map((f: any) => (typeof f === 'string' ? { fieldName: f } : f));
    }
    put(op, 'indexAllowDuplicates', idx?.allowDuplicates);
    put(op, 'indexAlternateKey', idx?.alternateKey);
    put(op, 'indexEnabled', idx?.enabled);
    put(op, 'indexValidTimeStateKey', idx?.validTimeStateKey);
    put(op, 'indexValidTimeStateMode', idx?.validTimeStateMode);
    ops.push(op);
  }

  for (const r of Array.isArray(props.relations) ? props.relations : []) {
    const op: Record<string, unknown> = { operation: 'add-relation', relationName: r?.name ?? r?.relationName };
    put(op, 'relatedTable', r?.relatedTable);
    put(op, 'relationConstraints', r?.constraints ?? r?.relationConstraints);
    put(op, 'relationCardinality', r?.cardinality);
    put(op, 'relatedTableCardinality', r?.relatedTableCardinality);
    put(op, 'relationshipType', r?.relationshipType);
    put(op, 'relationOnDelete', r?.onDelete);
    ops.push(op);
  }

  for (const v of Array.isArray(props.enumValues) ? props.enumValues : []) {
    const op: Record<string, unknown> = { operation: 'add-enum-value', enumValueName: v?.name ?? v?.enumValueName };
    put(op, 'enumValueLabel', v?.label);
    put(op, 'enumValueCountryRegionCodes', v?.countryRegionCodes);
    put(op, 'enumValueInt', v?.value);
    ops.push(op);
  }

  // Source with an unclosed '{' cannot be split into methods. Nothing is written
  // on this path, so nothing else reports it: say so in the hint instead of
  // failing the reply or silently offering a call without the methods.
  let splitError: XppSplitError | undefined;
  if (args.sourceCode?.trim()) {
    let methods: Array<{ name: string }> = [];
    try {
      // parseSourceForBridge, not the bare split: it decodes &apos; etc. first,
      // as the create and modify paths do, so the hint splits the same text.
      methods = XmlTemplateGenerator.parseSourceForBridge(args.sourceCode).methods;
    } catch (e) {
      if (!(e instanceof XppSplitError)) throw e;
      splitError = e;
    }
    for (const m of methods) {
      ops.push({ operation: 'add-method', methodName: m.name, sourceCode: `<the X++ you passed for ${m.name}>` });
    }
  }

  // Scalar properties, but ONLY the ones that are genuinely an XML element on
  // the object. `modify-property`'s propertyPath is the element NAME (`Label`,
  // `TableGroup`, …) — not the camelCase create key, and not every create key
  // has an element at all: `dataSource` on a query builds a whole
  // <DataSources> collection, `pattern`/`formTemplate` on a form pick a
  // template. Rendering those as modify-property would hand back a call that
  // fails, which is worse than not offering one, so an allowlist it is; the
  // collections above are where the real re-spelling cost lives anyway.
  const PROPERTY_ELEMENTS: Record<string, string> = {
    label: 'Label', helpText: 'HelpText', configurationKey: 'ConfigurationKey',
    extends: 'Extends', tableGroup: 'TableGroup', tableType: 'TableType',
    titleField1: 'TitleField1', titleField2: 'TitleField2',
    cacheLookup: 'CacheLookup', clusteredIndex: 'ClusteredIndex', primaryIndex: 'PrimaryIndex',
    formRef: 'FormRef', countryRegionCodes: 'CountryRegionCodes',
    developerDocumentation: 'DeveloperDocumentation', createdBy: 'CreatedBy',
    modifiedDateTime: 'ModifiedDateTime', createdDateTime: 'CreatedDateTime',
  };
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || typeof v === 'object') continue;
    const element = PROPERTY_ELEMENTS[k] ?? (PROPERTY_ELEMENTS[k[0].toLowerCase() + k.slice(1)] ? k : undefined);
    if (!element) continue;
    ops.push({ operation: 'modify-property', propertyPath: element, propertyValue: v });
  }

  const splitNote = splitError
    ? `\n\nYour sourceCode could not be split into methods` +
      (ops.length > 0 ? ', so the call below has no add-method operations' : '') +
      `: ${splitError.detail}`
    : '';
  const modifyType = modifyTypeFor(objectType);
  if (ops.length === 0 || !modifyType) return splitNote;
  // On a security object modify turns the text into a label itself.
  const textLabels = objectType.startsWith('security-') ? [] : ops
    .filter(o => /^(Label|HelpText|DeveloperDocumentation)$/i.test(String(o.propertyPath)) && isRawLabelText(o.propertyValue))
    .map(o => o.propertyPath);
  return `${splitNote}\n\nApply what you passed to the object that is already there — ONE call:\n` +
    `d365fo_file(action="modify", objectType="${modifyType}", objectName="${objectName}", operations=${JSON.stringify(ops)})\n` +
    (textLabels.length > 0
      ? `${textLabels.join(', ')} is plain text and modify-property writes it as it is: get the id first with ` +
        `labels(action="create", createIfMissing=true) and pass that.\n`
      : '');
}

const CreateD365FileArgsSchema = z.object({
  bpCheck: z.union([z.boolean(), z.string()]).optional().describe('true = run the best-practice check on the object in this call.'),
  objectType: z
    .enum([
      'class', 'class-extension', 'table', 'enum', 'form', 'query', 'view', 'data-entity', 'report',
      'edt', 'edt-extension',
      'table-extension', 'form-extension', 'data-entity-extension', 'enum-extension', 'query-extension',
      'view-extension',
      'menu-item-display', 'menu-item-action', 'menu-item-output',
      'menu-item-display-extension', 'menu-item-action-extension', 'menu-item-output-extension',
      'menu', 'menu-extension',
      'security-privilege', 'security-duty', 'security-role',
      'security-duty-extension', 'security-role-extension',
      'business-event', 'tile', 'kpi', 'map', 'composite-data-entity',
      'service', 'service-group',
      'macro', 'configuration-key', 'security-policy', 'aggregate-measurement', 'license-code',
      'workflow-category', 'workflow-type', 'workflow-approval', 'form-part', 'cue', 'cue-group', 'resource', 'workflow-task', 'workflow-automated-task', 'aggregate-dimension', 'aggregate-data-entity', 'skill',
      'workflow-participant-provider', 'workflow-hierarchy-provider', 'workflow-queue-provider', 'workflow-due-date-provider',
    ])
    .describe('Type of D365FO object to create'),
  objectName: z
    .string()
    .describe('Name of the object (e.g., MyHelperClass, MyCustomTable)'),
  modelName: z
    .string()
    .optional()
    .describe('Model name (e.g., ContosoExtensions). Auto-detected from mcp.json if omitted.'),
  packageName: z
    .string()
    .optional()
    .describe('Package name (e.g., CustomExtensions, ApplicationSuite). Auto-resolved from model name if omitted.'),
  packagePath: z
    .string()
    .optional()
    .describe('Base package path (default: auto-detected from .mcp.json, or from the <drive>:\\AosService\\PackagesLocalDirectory found on this machine)'),
  sourceCode: z
    .string()
    .optional()
    .describe('X++ source code for the object (class declaration, methods, etc.)'),
  properties: z
    .record(z.string(), z.any())
    .optional()
    .describe('Additional properties for the object (extends, implements, etc.)'),
  autoCorrect: z
    .boolean()
    .optional()
    .default(true)
    .describe(
      'Apply a correction the server has already fully determined instead of reporting it — currently ' +
      'resolving a raw-text `label` to an existing or newly created @LabelFile:Id, reported as a ' +
      '"Note:" line. Same spelling and meaning as the modify path\'s autoCorrect. Set false for strict ' +
      'behaviour: the raw text is written as passed and comes back as a BPErrorLabelIsText advisory.'
    ),
  addToProject: z
    .boolean()
    .optional()
    .default(true)
    .describe('Whether to automatically add file to Visual Studio project (default: true — always pass true unless explicitly told not to)'),
  projectPath: z
    .string()
    .optional()
    .describe(
      'Path to .rnrproj file. Required for addToProject in any workspace holding more than one .rnrproj: ' +
      'auto-detection resolves a project only when there is exactly one, or one whose folder matches the ' +
      'workspace name, and otherwise refuses to guess. Call get_workspace_info to list the candidates.'
    ),
  solutionPath: z
    .string()
    .optional()
    .describe('Path to active VS solution directory. Used to find .rnrproj when projectPath is not given.'),
  xmlContent: z
    .string()
    .optional()
    .describe(
      'Custom XML content to write instead of generating a template. A new table or menu item still gets the ' +
      'BP defaults, named in the reply; over an existing file only new relations and new fields are completed. ' +
      'Use this in hybrid setups: call generate / generate on Azure ' +
      'to get AI-driven XML, then pass that XML here on the local Windows VM to write the file ' +
      'and add it to the Visual Studio project.'
    ),
  overwrite: z
    .boolean()
    .optional()
    .default(false)
    .describe(
      'Allow overwriting an existing file. Use together with xmlContent when you need to completely ' +
      'rewrite an object (e.g. table with corrupted field names). Default: false (returns error if file already exists).'
    ),
  groundingToken: z
    .string()
    .optional()
    .describe(
      'Provenance token returned by prepare(mode="change"). Proves the change was grounded in the indexed codebase. ' +
      'Required for *-extension objectTypes when GROUNDING_ENFORCE=true on the server.'
    ),
});


/**
 * Normalize the flexible field specs accepted by the tool / XML generators
 * (`{ name, edt?, type?, fieldType?, extendedDataType?, enumType?, mandatory?, label? }`)
 * into the key shape the C# bridge's WriteFieldParam actually deserializes.
 *
 * The bridge only reads JSON keys `type` and `edt` (`[JsonPropertyName]`), not
 * `fieldType`/`extendedDataType` — accept either input spelling and always emit
 * the bridge's keys. `type` may arrive as a base-type keyword ("Integer") or a
 * full i:type ("AxTableFieldInt"); the latter is stripped back to the keyword
 * the bridge's CreateTableField switch understands.
 */
export function normalizeFieldSpecsForBridge(
  fields: Record<string, unknown>[],
): Record<string, unknown>[] {
  return fields.map((f) => {
    let fieldType = f.type ?? f.fieldType;
    if (typeof fieldType === 'string') fieldType = fieldType.replace(/^AxTableField/, '');
    // enumType alone is the type: without it the bridge writes an AxTableFieldString with an <EnumType>.
    if ((fieldType == null || fieldType === '') && f.enumType) fieldType = 'Enum';
    const out: Record<string, unknown> = { name: f.name };
    if (fieldType != null && fieldType !== '') out.type = fieldType;
    if (f.edt != null) out.edt = f.edt;
    else if (f.extendedDataType != null) out.edt = f.extendedDataType;
    if (f.enumType != null) out.enumType = f.enumType;
    if (f.mandatory != null) out.mandatory = f.mandatory;
    if (f.label != null) out.label = f.label;
    if (f.stringSize != null) out.stringSize = f.stringSize;
    return out;
  });
}

/**
 * Normalize the flexible index specs accepted by the tool into the key shape the
 * C# bridge's WriteIndexParam actually deserializes: `{ name, fields: string[],
 * alternateKey?, allowDuplicates? }`.
 *
 * Accepts both the bridge's native `{name, fields}` shape and the documented
 * `modify(operation="add-index")` shape `{indexName, indexFields: [{fieldName}]}`.
 * Unrecognized keys are silently ignored by System.Text.Json, so any unmapped
 * shape produces an index with an empty Name/Fields that xppc rejects at build time.
 */
/**
 * `properties.indexes[].validTimeStateKey / validTimeStateMode` are dropped by the
 * bridge (normalizeIndexSpecsForBridge forwards only name/fields/alternateKey/
 * allowDuplicates), so a date-effective table's key index came back without them.
 * Stamp them into the written XML and report what was written, in the same
 * "written after the create" voice as the property-honesty report.
 */
async function stampIndexValidTimeState(filePath: string, props: any): Promise<string> {
  const indexes = Array.isArray(props?.indexes) ? props.indexes : [];
  const notes: string[] = [];
  for (const idx of indexes) {
    const name = idx?.name ?? idx?.indexName;
    if (!name || (idx?.validTimeStateKey === undefined && idx?.validTimeStateMode === undefined)) continue;
    const r = await directXmlSetIndexValidTimeState(
      filePath,
      String(name),
      coerceNoYesFlag(idx.validTimeStateKey),
      idx.validTimeStateMode,
    );
    if (r) {
      notes.push(r.success
        ? `🔧 Written after the create (the bridge's AddIndex dropped it): ${r.message.replace(/^✅ /, '')}`
        : `❌ ${r.message}`);
    }
  }
  return notes.length ? `\n${notes.join('\n')}` : '';
}

/**
 * `properties.indexes[].fields[].includedColumn` is dropped by the bridge as well (its index
 * fields are plain names), so stamp IncludedColumn onto each such index after the create.
 */
async function stampIndexIncludedColumns(filePath: string, props: any): Promise<string> {
  const indexes = Array.isArray(props?.indexes) ? props.indexes : [];
  const notes: string[] = [];
  for (const idx of indexes) {
    const name = idx?.name ?? idx?.indexName;
    const raw = idx?.fields ?? idx?.indexFields;
    if (!name || !Array.isArray(raw)) continue;
    const fields = raw
      .map((f: any) => (typeof f === 'string'
        ? { fieldName: f, includedColumn: false }
        : { fieldName: f?.fieldName ?? f?.name ?? f?.dataField, includedColumn: coerceNoYesFlag(f?.includedColumn) === true }))
      .filter((f: { fieldName: unknown }) => typeof f.fieldName === 'string' && f.fieldName !== '');
    if (!fields.some((f: { includedColumn: boolean }) => f.includedColumn)) continue;
    const r = await directXmlSetIndexFields(filePath, String(name), fields);
    if (r) {
      notes.push(r.success
        ? `🔧 Written after the create (the bridge's AddIndex dropped it): ${r.message.replace(/^✅ /, '')}`
        : `❌ ${r.message}`);
    }
  }
  return notes.length ? `\n${notes.join('\n')}` : '';
}

/**
 * A unique index asked NOT to be an alternate key: CreateSmartTable makes every index without
 * duplicates one, whatever it was told. 2,344 of the 14,515 unique indexes on shipped tables are
 * not alternate keys, so the request is valid and is written.
 */
async function stampIndexNotAlternateKey(filePath: string, props: any): Promise<string> {
  const notes: string[] = [];
  for (const idx of Array.isArray(props?.indexes) ? props.indexes : []) {
    if (!idx?.name || idx.alternateKey !== false) continue;
    const r = await directXmlModifyIndex(filePath, String(idx.name), undefined, false);
    if (!r) notes.push(`❌ Index '${idx.name}': alternateKey=false could not be checked in the written file.`);
    else if (!r.success) notes.push(`❌ ${r.message}`);
    else if (!r.skipped) notes.push(`🔧 Index '${idx.name}': written with AlternateKey=No as asked (the bridge makes a unique index an alternate key).`);
  }
  return notes.length ? `\n${notes.join('\n')}` : '';
}

/** Every index value the bridge's create changed or has no member for. */
async function stampCreatedIndexes(filePath: string, props: any): Promise<string> {
  return await stampIndexNotAlternateKey(filePath, props)
    + await stampIndexValidTimeState(filePath, props)
    + await stampIndexIncludedColumns(filePath, props);
}

export function normalizeIndexSpecsForBridge(
  indexes: Record<string, unknown>[],
): Record<string, unknown>[] {
  return indexes.map((idx) => {
    const name = idx.name ?? idx.indexName;
    const rawFields = (idx.fields ?? idx.indexFields) as unknown[] | undefined;
    const fields = Array.isArray(rawFields)
      ? rawFields
          .map((f) => (typeof f === 'string' ? f : (f as Record<string, unknown> | null)?.fieldName))
          .filter((f): f is string => typeof f === 'string' && f.length > 0)
      : undefined;
    const out: Record<string, unknown> = { name };
    if (fields && fields.length > 0) out.fields = fields;
    if (idx.alternateKey != null) out.alternateKey = idx.alternateKey;
    if (idx.allowDuplicates != null) out.allowDuplicates = idx.allowDuplicates;
    return out;
  });
}

/**
 * The XML template generator moved to ../xml/xmlTemplateGenerator.ts when the
 * generate/create fork was unified — see that file for the divergences it fixed.
 * Re-exported here because the create tool has always been its published home.
 */
export { XmlTemplateGenerator };


/**
 * Bring a bridge-written artifact to the line endings the MS serializer uses.
 *
 * The bridge writes the XML skeleton with CRLF but leaves the X++ inside
 * `<![CDATA[ ]]>` on bare LF, so a freshly created class is mixed-EOL (34 CRLF /
 * 98 LF when the L2-collections-map-list-container run measured it) while every
 * AxClass on disk is pure CRLF. It compiles either way, but the first
 * `modify` re-serialises the whole file to CRLF — so the artifact CHANGES
 * without anyone editing it, and a golden captured from a create churns on the
 * next touch. Every modify path already writes through normalizeD365Xml; this
 * closes the create half.
 *
 * Best-effort by design: a normalization failure must not fail a successful create.
 */
async function normalizeCreatedArtifactEol(filePath: string): Promise<void> {
  try {
    const raw = await fs.readFile(filePath, 'utf-8');
    const normalized = normalizeD365Xml(raw);
    if (normalized !== raw) await writeFileAtomic(filePath, normalized);
  } catch (err) {
    console.error(`[create_d365fo_file] EOL normalization skipped for ${filePath}: ${err}`);
  }
}

/**
 * Resolve the `values` / `enumValues` alias ONCE, before anything routes on it.
 *
 * `values` is a legacy spelling the bridge create path has always accepted
 * (`props.enumValues ?? props.values` → bridgeParams.values), but the TypeScript
 * XML generator reads `properties.enumValues` and nothing else. Two writers
 * disagreeing about the same payload is only harmless while both of them run;
 * they don't. An enum passed `values: [None=0, A=1]` routes AWAY from the bridge
 * (the resolved mode forbids explicit <Value> elements — see
 * enumModeForbidsExplicitValues below) and lands on the generator, which finds no
 * `enumValues`, writes `<EnumValues />`, and reports a clean ✅ for an enum with no
 * values at all.
 *
 * So normalise here, at the top of the handler, where every later reader — routing
 * predicate, bridge params, generator — sees the same list. Mutates in place: `args`
 * is this call's own parsed object.
 */
export function normalizeEnumValuesAlias(
  objectType: string,
  properties: Record<string, unknown> | undefined,
): void {
  if (objectType !== 'enum' && objectType !== 'enum-extension') return;
  if (!properties) return;
  if (properties.enumValues !== undefined) return;
  if (!Array.isArray(properties.values)) return;
  properties.enumValues = properties.values;
  delete properties.values;
}

/**
 * Collections on `properties` whose entries carry a `label` of their own, and
 * what one entry is called in the note the caller reads back.
 *
 * `fields` is the one that matters: the corpus shape was a table with three
 * labelled fields costing three search/info/create rounds of `labels` before the
 * create could even be attempted.
 */
const LABELLED_COLLECTIONS: Array<{ key: string; singular: string }> = [
  { key: 'fields', singular: 'field' },
  { key: 'fieldGroups', singular: 'field group' },
  { key: 'enumValues', singular: 'enum value' },
];

/**
 * True when create splits this `sourceCode` into methods and the split fails, so
 * both writers will refuse the create with XppSplitError. Mirrors which types
 * they split: classes, tables and table extensions (unless the source is JSON,
 * which the table writers skip) and data entities (also `properties.sourceCode`).
 */
function sourceCodeSplitFails(objectType: string, sourceCode: string | undefined, properties: unknown): boolean {
  const source = objectType === 'data-entity'
    ? sourceCode ?? (properties as { sourceCode?: unknown } | undefined)?.sourceCode
    : sourceCode;
  if (typeof source !== 'string' || !source.trim()) return false;
  const isTable = objectType === 'table' || objectType === 'table-extension';
  if (!isTable && !['class', 'class-extension', 'data-entity'].includes(objectType)) return false;
  if (isTable && source.trim().startsWith('{')) return false;
  try {
    XmlTemplateGenerator.parseSourceForBridge(source);
    return false;
  } catch (e) {
    return e instanceof XppSplitError;
  }
}

/**
 * The text a table or enum gets as its label when the caller gave none: its name
 * split at case changes ("ContosoRentHeader" -> "Contoso rent header"), without the
 * model's object prefix when the name starts with it as a word ("ConRentHeader" with
 * prefix "Con" -> "Rent header"; "ContosoRentHeader" with prefix "Con" keeps all of
 * it, "Con" is not a word of it). Undefined for other types, or when a label was given.
 */
export function defaultObjectLabelText(
  objectType: string,
  properties: unknown,
  objectName: string,
  prefix?: string,
): string | undefined {
  if (objectType !== 'table' && objectType !== 'enum') return undefined;
  if (properties !== undefined && (properties === null || typeof properties !== 'object')) return undefined;
  const given = (properties as Record<string, unknown> | undefined)?.label;
  if (typeof given === 'string' ? given.trim() !== '' : given !== undefined && given !== null) return undefined;
  let name = objectName;
  if (prefix && name.startsWith(prefix) && name.length > prefix.length && /[A-Z0-9_]/.test(name[prefix.length])) {
    name = name.slice(prefix.length);
  }
  const words = name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[\s_]+/).filter(Boolean);
  if (words.length === 0) return undefined;
  return [words[0], ...words.slice(1).map(w => (/^[A-Z]{2,}$/.test(w) ? w : w.toLowerCase()))].join(' ');
}

/**
 * The object-level label properties that go into the caller's XML: those it has no value for,
 * on a table or an enum. Any other key is not written beside xmlContent.
 */
function labelsMissingFromXml(objectType: string, properties: unknown, xml: string): Record<string, unknown> {
  const elements: Record<string, string> = objectType === 'table'
    ? { label: 'Label', developerDocumentation: 'DeveloperDocumentation' }
    : objectType === 'enum' ? { label: 'Label' } : {};
  return Object.fromEntries(Object.entries((properties ?? {}) as Record<string, unknown>)
    .filter(([key]) => Object.hasOwn(elements, key) && !firstLeafText(xml, elements[key])?.trim()));
}

/**
 * Replace every raw-text `label` under `properties` with a real label reference,
 * reusing an existing label when one already carries that exact text.
 *
 * Mutates in place — `properties` is this call's own parsed object, and every
 * later reader (bridge params, XML generator, property reconciler) must see the
 * reference rather than the text. Returns one note per label it touched; a value
 * that is already an `@Ref` is left alone and produces no note.
 */
export async function autoResolveRawLabels(
  objectType: string,
  properties: Record<string, unknown> | undefined,
  target: AutoLabelTarget,
  symbolIndex?: import('../../metadata/symbolIndex.js').XppSymbolIndex,
): Promise<string[]> {
  if (!properties) return [];
  const notes: string[] = [];

  const resolveInto = async (
    holder: Record<string, unknown>,
    what: string,
    enumType?: string,
    key = 'label',
  ): Promise<void> => {
    if (!isRawLabelText(holder[key])) return;
    const outcome = await resolveOrCreateLabelRef(
      { text: holder[key] as string, what, enumType },
      target,
      symbolIndex,
    );
    if (!outcome) return;
    if (outcome.ref) holder[key] = outcome.ref;
    notes.push(outcome.note);
  };

  await resolveInto(properties, 'Label');
  if (/^(edt|enum|business-event|menu-item-(display|action|output))(-extension)?$/.test(objectType)) await resolveInto(properties, 'Help text', undefined, 'helpText');
  // xppbp holds DeveloperDocumentation to a label id too (BPErrorLabelIsText).
  if (/^(table|data-entity|map)$/.test(objectType)) await resolveInto(properties, 'Developer documentation', undefined, 'developerDocumentation');

  for (const { key, singular } of LABELLED_COLLECTIONS) {
    const entries = properties[key];
    if (!Array.isArray(entries)) continue;
    for (const entry of entries) {
      if (entry === null || typeof entry !== 'object') continue;
      const e = entry as Record<string, unknown>;
      const name = typeof e.name === 'string' ? e.name : undefined;
      await resolveInto(
        e,
        `${singular}${name ? ` "${name}"` : ''}`,
        typeof e.enumType === 'string' ? e.enumType : undefined,
      );
      // A field's GroupPrompt is a label too (BPErrorLabelIsText alike).
      if (key === 'fields') await resolveInto(e, `help text of field${name ? ` "${name}"` : ''}`, undefined, 'helpText');
      if (key === 'fields') await resolveInto(e, `group prompt of field${name ? ` "${name}"` : ''}`, undefined, 'groupPrompt');
    }
  }

  return notes;
}

/**
 * Returns a BP warning string when a `label` property is raw text (not a @File:Id reference).
 * xppbp raises BPErrorLabelIsText for any object-level label that is not a label ID.
 * Use the `labels` tool to find or create a label ID before writing the object.
 */
function rawLabelBpWarning(properties: unknown, objectName: string): string {
  const label = (properties as Record<string, unknown> | undefined)?.label;
  if (typeof label === 'string' && label.length > 0 && !label.startsWith('@')) {
    return `\n\n⚠️ **BPErrorLabelIsText risk:** Label "${label}" is raw text, not a label ID.\n` +
      `xppbp will report BPErrorLabelIsText on ${objectName}.\n` +
      `Fix: call \`labels(action="search", text="${label}")\` to find an existing @LabelFile:Id,\n` +
      `or \`labels(action="create", ...)\` to create one, then re-create with the @reference.`;
  }
  return '';
}

/**
 * The caller's X++ as this server actually wrote it.
 *
 * Every create path renames a class/interface whose declared name differs from
 * the resolved object name, and that rename is usually what makes the name
 * legal. Linting the caller's own text instead reports the pre-rename name —
 * a naming violation against a name already fixed on disk.
 *
 * Delegates to the helper the writers use, so the two cannot drift. Source with
 * no class/interface header is returned untouched.
 */
export function sourceAsWritten(sourceCode: string | undefined, finalObjectName: string): string | undefined {
  if (!sourceCode) return sourceCode;
  try {
    return XmlTemplateGenerator.normalizeSelfReferenceName(finalObjectName, sourceCode, []).declaration;
  } catch {
    return sourceCode;
  }
}

/** Note for a data-entity create: the `properties` keys it did not read. The staging table has its own (provisionStagingTable). */
function dataEntityCreateNotes(objectType: string, properties: unknown): string {
  if (objectType !== 'data-entity') return '';
  const ignored = findIgnoredEntityProperties(properties as Record<string, any> | undefined);
  return ignored.length
    ? `\n⚠️ ${ignored.length} property key(s) were NOT written — the data-entity generator does not read: ` +
      `${ignored.join(', ')}. Anything else can be set afterwards with modify (modify-property / ` +
      `add-data-source / add-field).`
    : '';
}

/** Notes for a tile create: the `properties` keys it did not read, and a missing label. */
function tileCreateNotes(objectType: string, properties: unknown, tileName: string): string {
  if (objectType === 'kpi') {
    const bad = findIgnoredKpiProperties(properties as Record<string, any> | undefined);
    return bad.length
      ? `\n⚠️ ${bad.length} property key(s) were NOT written — the KPI generator does not read: ` +
        `${bad.join(', ')}. See get_knowledge(kind="op-spec", topic="kpi").`
      : '';
  }
  if (objectType !== 'tile') return '';
  const props = properties as Record<string, any> | undefined;
  const ignored = findIgnoredTileProperties(props);
  return (
    (ignored.length
      ? `\n⚠️ ${ignored.length} property key(s) were NOT written — the tile generator does not read: ` +
        `${ignored.join(', ')}. See get_knowledge(kind="op-spec", topic="tile").`
      : '') +
    (props?.label
      ? ''
      : `\n⚠️ ${tileName} has no <Label>. A tile is user-facing: delete it (d365fo_file action="delete") ` +
        `and create it again with properties.label = a label id.`)
  );
}

/** The `properties` keys the generator of a small UI object type does not read, by objectType. */
const IGNORED_PROPERTY_FINDERS: Record<string, (p?: Record<string, any>) => string[]> = {
  'form-part': findIgnoredFormPartProperties,
  resource: findIgnoredResourceProperties,
  'view-extension': findIgnoredViewExtensionProperties,
  'composite-data-entity': findIgnoredCompositeEntityProperties,
  'aggregate-dimension': (p) => findIgnoredAggregateProperties('aggregate-dimension', p),
  'aggregate-data-entity': (p) => findIgnoredAggregateProperties('aggregate-data-entity', p),
  'workflow-participant-provider': findIgnoredWorkflowProviderProperties,
  'workflow-hierarchy-provider': findIgnoredWorkflowProviderProperties,
  'workflow-queue-provider': findIgnoredWorkflowProviderProperties,
  'workflow-due-date-provider': findIgnoredWorkflowProviderProperties,
};

/** Note for a create: the `properties` keys the generator of a workflow or small UI object type did not read. */
function workflowCreateNotes(objectType: string, properties: unknown): string {
  const finder = isWorkflowObjectType(objectType)
    ? (p?: Record<string, any>) => findIgnoredWorkflowProperties(objectType, p)
    : IGNORED_PROPERTY_FINDERS[objectType];
  if (!finder) return '';
  const ignored = finder(properties as Record<string, any> | undefined);
  return ignored.length
    ? `\n⚠️ ${ignored.length} property key(s) were NOT written — the ${objectType} generator does not read: ` +
      `${ignored.join(', ')}. See get_knowledge(kind="op-spec", topic="${objectType}").`
    : '';
}

/** Notes for a cue or cue-group create: the `properties` keys it did not read, and a missing label. */
function cueCreateNotes(objectType: string, properties: unknown, name: string): string {
  if (objectType !== 'cue' && objectType !== 'cue-group') return '';
  const props = properties as Record<string, any> | undefined;
  const ignored = objectType === 'cue' ? findIgnoredCueProperties(props) : findIgnoredCueGroupProperties(props);
  return (
    (ignored.length
      ? `\n⚠️ ${ignored.length} property key(s) were NOT written — the ${objectType} generator does not read: ` +
        `${ignored.join(', ')}. See get_knowledge(kind="op-spec", topic="${objectType}").`
      : '') +
    (props?.label
      ? ''
      : `\n⚠️ ${name} has no <Label>. A ${objectType === 'cue' ? 'cue' : 'cue group'} is user-facing: delete it ` +
        `(d365fo_file action="delete") and create it again with properties.label = a label id.`)
  );
}

/**
 * Warn, on an extensible enum create, that xppc allows only equality on it.
 *
 * IsExtensible=Yes makes the numbering an implementation detail the compiler
 * refuses to expose: `<`, `>`, `<=`, `>=` is the hard error "Cannot use
 * extensible enumerated type '…' in non-equality comparison". Extensibility is
 * the right default, but ranking needs ordering, and only the build says so.
 *
 * Advisory: an extensible enum compared only with == is perfectly correct.
 */
function extensibleEnumOrderingWarning(objectType: string, properties: unknown, enumName: string): string {
  if (objectType !== 'enum') return '';
  if (!(properties as Record<string, unknown> | undefined)?.isExtensible) return '';
  return `\n\n⚠️ **IsExtensible=true → equality comparisons only.** xppc rejects ` +
    `\`<\`, \`>\`, \`<=\`, \`>=\` between values of ${enumName} ("Cannot use extensible enumerated ` +
    `type in non-equality comparison"); only \`==\`, \`!=\` and \`switch\` are legal.\n` +
    `If any X++ has to RANK these values (a tier, a severity, a "cannot be downgraded" check), ` +
    `re-create this enum with isExtensible=false NOW — after code references it, the change costs ` +
    `a failed build first.`;
}

/**
 * `subscriberAccessLevel` in the "Read=Allow,Create=Deny" / "None" text the
 * bridge's property setter reads, so an object value reaches it too. Any other
 * key passes through unchanged. An invalid value never gets here:
 * handleCreateD365File refuses it before the create.
 */
function bridgeSubscriberAccessLevel(key: string, value: unknown): unknown {
  if (key.toLowerCase() !== 'subscriberaccesslevel' || value === null || value === undefined) return value;
  const v = subscriberAccessLevelValue(value);
  return v.ok ? v.bridgeText : value;
}

/**
 * Post-write parameter honesty for a table create (cluster #35).
 *
 * The metadata writer — bridge or template — accepts `properties` it does not know
 * how to write and reports ✅ anyway: `configurationKey` reached neither the smart
 * nor the generic bridge create because C# SetAxTableProperty() has no case for it
 * (corpus run 2026-07-22T16__L2-config-key-gated-table). Re-read what actually
 * landed on disk, write back anything repairable in canonical element order, and
 * return a report for whatever still could not be honoured. Best-effort by design:
 * a read/write failure here must never turn a successful create into an error.
 */
async function reconcileCreatedTableProperties(
  filePath: string | undefined,
  properties: unknown,
  db?: unknown,
): Promise<string> {
  if (!filePath) return '';
  try {
    const onDisk = await fs.readFile(filePath, 'utf-8');
    // No properties still reconciles: every table gets the OperationalDomain and
    // SubscriberAccessLevel xppbp expects, which no bridge create writes.
    const props = properties && typeof properties === 'object' ? (properties as Record<string, unknown>) : undefined;
    // The bridge wrote this file, so its parent-pointing delete actions are its own (tableBpDefaults.ts).
    const reconciled = reconcileTableCreateProperties(onDisk, props, await tableBpOptions(onDisk, props, db, true));
    if (reconciled.xml !== onDisk) {
      await writeFileAtomic(filePath, normalizeD365Xml(reconciled.xml));
    }
    return renderTableCreateHonestyReport(reconciled);
  } catch (e) {
    console.error(`[create_d365fo_file] table property reconcile skipped: ${e}`);
    return '';
  }
}

/**
 * The values inside the create's lists that the bridge wrote nothing for (createNestedValues.ts).
 * For a table this runs before the reconcile, whose BP defaults only fill what is absent.
 * A failure is reported, never turned into a failed create.
 */
async function finishNestedValues(filePath: string, objectType: string, properties: unknown): Promise<string> {
  if (!properties) return '';
  try {
    const onDisk = (await fs.readFile(filePath, 'utf-8')).replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
    const nested = applyNestedCreateValues(onDisk, objectType, properties);
    if (nested.xml !== onDisk) await writeFileAtomic(filePath, normalizeD365Xml(nested.xml));
    return nested.note;
  } catch (e) {
    return `\n⚠️ The values inside properties' lists could not be checked against the file: ${e}`;
  }
}

/**
 * The structural BP-default options for a table create (tableBpDefaults.ts):
 * the EDT relations of its fields, resolved from the index, and the caller's
 * relations[].onDelete. `writerXml` says the document came from one of this
 * server's writers rather than from the caller's xmlContent.
 */
async function tableBpOptions(
  xml: string,
  props: Record<string, unknown> | undefined,
  db: unknown,
  writerXml: boolean,
): Promise<TableBpDefaultsOptions> {
  return {
    edtRelations: await resolveEdtRelations(fieldEdtNames(xml), db),
    relationOnDelete: relationOnDeleteFromSpecs(props?.relations),
    callerRelatedFields: relationFieldsFromSpecs(props?.relations),
    optionalFields: (Array.isArray(props?.fields) ? props.fields : [])
      .filter((f: any) => f?.mandatory === false && typeof f.name === 'string')
      .map((f: any) => f.name),
    dropWriterDeleteActions: writerXml,
  };
}

/** The symbol index's read handle, or undefined when there is none. */
function readDbOf(context: Pick<XppServerContext, 'symbolIndex'> | Partial<Pick<XppServerContext, 'symbolIndex'>> | undefined): unknown {
  try {
    return context?.symbolIndex?.getReadDb?.();
  } catch {
    return undefined;
  }
}

/**
 * OperationalDomain and SubscriberAccessLevel on a menu item the bridge wrote
 * (menuItemBpDefaults.ts). The bridge's SetAxMenuItemProperty() knows neither.
 * Best-effort, like the table reconcile: a failure never fails the create.
 */
async function reconcileCreatedMenuItem(filePath: string | undefined, properties: unknown, db: unknown): Promise<string> {
  if (!filePath) return '';
  try {
    const onDisk = await fs.readFile(filePath, 'utf-8');
    const props = properties && typeof properties === 'object' ? (properties as Record<string, unknown>) : undefined;
    const r = applyMenuItemBpDefaults(onDisk, props, { allDataSourcesLocal: await menuItemFormAllLocal(onDisk, db) });
    if (r.xml !== onDisk) await writeFileAtomic(filePath, normalizeD365Xml(r.xml));
    return renderMenuItemBpNote(r) + await menuItemFormRefHint(filePath);
  } catch (e) {
    console.error(`[create_d365fo_file] menu item BP defaults skipped: ${e}`);
    return '';
  }
}

/** Keys the bridge cannot set on this object type and this tool writes itself after the create. */
function writtenAfterBridgeCreate(objectType: string, key: string): boolean {
  const k = key.toLowerCase();
  if (k === 'tags') return true; // written by tagsApply.ts for every type
  if (objectType === 'table') return k === 'operationaldomain';
  // The rest is written by finishNestedValues.
  if (objectType === 'edt' || objectType === 'enum' || menuItemKindOf(objectType)) return !bridgeSetsProperty(objectType, k);
  return false;
}

/** The X++ a form create was given, as `sourceCode` or `properties.sourceCode`. */
function formSourceOf(sourceCode: unknown, properties: unknown): string | undefined {
  const source = sourceCode ?? (properties as { sourceCode?: unknown } | undefined)?.sourceCode;
  return typeof source === 'string' && source.trim() ? source : undefined;
}

/** Form properties the template does not read, so the caller is not left believing they took. */
function formPropertiesNote(objectType: string, properties: unknown, xml: string): string {
  if (objectType !== 'form' || !describesFormDesign(properties as Record<string, unknown>)) return '';
  const unapplied = unappliedFormProperties(properties as Record<string, unknown>, xml);
  return unapplied.length > 0 ? `\n⚠️ Not applied: ${unapplied.join(', ')}.` : '';
}

/** The reply line for the `properties` keys the written file shows no effect of, read back from disk. */
async function unwrittenNote(
  filePath: string | undefined,
  args: { objectType: string; properties?: unknown; xmlContent?: string },
  objectName: string,
  asked: unknown,
  said: string,
  symbolIndex?: CreateContext['symbolIndex'],
): Promise<string> {
  const xml = filePath ? await fs.readFile(filePath, 'utf-8').catch(() => '') : '';
  if (typeof xml !== 'string' || !xml) return '';
  const source = args.xmlContent ? 'xmlContent' : 'create';
  const keys = unwrittenCreateKeys({ objectType: args.objectType, objectName, properties: args.properties, asked, xml, source });
  return unwrittenKeysNote(args.objectType, keys, said, source) + sameTitleFieldsNote(xml) + entityLabelNote(xml, objectName, symbolIndex) +
    (args.xmlContent ? '' : unreadEntryKeysNote(unreadEntryKeys(args.objectType, objectName, args.properties)));
}

/** The reply line for a form whose table nobody named. */
function tableFromNameNote(table: string | undefined): string {
  return table ? `\n🔍 dataSource not given — "${table}" was taken from the form name.` : '';
}

/**
 * Create D365FO file handler function
 */
/**
 * What the caller needs to chain further work onto a create: the name the object
 * ACTUALLY got, after prefix/casing normalization, and where it was written.
 *
 * An out-parameter because neither alternative is sound. Parsing it back out of
 * the response text is brittle, and a module-level "last created" would be wrong
 * under two concurrent creates. Both fields are set at the point create computes
 * them, so every later return path carries them regardless of which one fires —
 * and a caller that finds them missing must NOT guess (see d365foFile.ts).
 */
export interface CreateOutcome {
  finalObjectName?: string;
  filePath?: string;
  /** The same file as this OS opens it; `filePath` keeps backslashes for display. */
  diskPath?: string;
  /** The object was already on disk and overwrite was not set: nothing was written. */
  alreadyExisted?: boolean;
}

export async function handleCreateD365File(
  request: CallToolRequest,
  context?: CreateContext,
  outcome: CreateOutcome = {},
): Promise<CreateReply> {
  const args = CreateD365FileArgsSchema.parse(request.params.arguments);
  if (!args.xmlContent) {
    const folded = foldJsonTableSource(args);
    if ('refusal' in folded) return { content: [{ type: 'text', text: folded.refusal }], isError: true };
    Object.assign(args, folded);
  }
  const asked = args.properties;
  const result = await runCreate(args, context, outcome);
  const first = result.content[0];
  if (result.isError || outcome.alreadyExisted || !first) return result;
  // Last, over the finished file: both writers, the patches after them and their own notes are done.
  first.text += await unwrittenNote(outcome.diskPath, args, outcome.finalObjectName ?? args.objectName, asked, first.text, context?.symbolIndex);
  if (args.xmlContent && args.sourceCode?.trim()) first.text += '\n⚠️ Ignored sourceCode: xmlContent is the whole file. Put the code in its <SourceCode>, or add it with operation="add-method".';
  return result;
}

interface CreateContext {
  bridge?: import('../../bridge/bridgeClient.js').BridgeClient;
  symbolIndex?: import('../../metadata/symbolIndex.js').XppSymbolIndex;
}
type CreateReply = { content: Array<{ type: string; text: string }>; isError?: boolean };

async function runCreate(
  args: z.infer<typeof CreateD365FileArgsSchema>,
  context: CreateContext | undefined,
  outcome: CreateOutcome,
): Promise<CreateReply> {
  const timer = createPhaseTimer();
  normalizeEnumValuesAlias(args.objectType, args.properties);
  // Caller xmlContent is written as it is; `properties` does not shape it.
  if (!args.xmlContent) {
    const specs = normalizeCreateSpecValues(args.objectType, args.properties);
    if (specs.refusal) return { content: [{ type: 'text', text: specs.refusal }], isError: true };
    args.properties = specs.properties;
    const edt = args.objectType === 'edt-extension' ? await edtExtensionCreateRefusal(args.objectName, args.properties, context?.symbolIndex, context?.bridge) : undefined;
    if (edt) return { content: [{ type: 'text', text: edt }], isError: true };
  }

  // Grounding enforcement: extension objects modify the behaviour of existing
  // code, so when GROUNDING_ENFORCE=true the model must prove (via prepare_change)
  // that it inspected the real object before writing the extension.
  if (args.objectType.endsWith('-extension')) {
    const groundingError = enforceGrounding(
      args.groundingToken,
      `d365fo_file(action="create", objectType="${args.objectType}", objectName="${args.objectName}")`,
      args.objectName,
    );
    if (groundingError) return groundingError;
  }

  // Semantic reference gate: when GROUNDING_ENFORCE=true, every identifier in the
  // X++ source must be proven against the symbol index before it reaches disk.
  const referenceError = gateOnReferenceErrors(
    args.sourceCode,
    context?.symbolIndex,
    `d365fo_file(action="create", objectType="${args.objectType}", objectName="${args.objectName}")`,
    args.objectName,
  );
  if (referenceError) return referenceError;

  try {
    // Step 1: Try to find and parse .rnrproj to get actual ModelName
    let actualModelName = args.modelName;
    let wasAutoExtracted = false;
    let projectPathToUse = args.projectPath;
    let solutionPathToUse = args.solutionPath;
    
    console.error(
      `[create_d365fo_file] Initial modelName: ${actualModelName}`
    );

    // If neither projectPath nor solutionPath provided, try to get from config or auto-detect
    if (!projectPathToUse && !solutionPathToUse) {
      const configManager = getConfigManager();

      // Try to auto-detect from workspace (async)
      // Timed: auto-detection walks the workspace, and an untimed phase is how a
      // 341 s create in run d79f62a3 came back reporting `(unmeasured)`.
      [projectPathToUse, solutionPathToUse] = await timer.time('workspace path detection', async () => [
        await configManager.getProjectPath() || undefined,
        await configManager.getSolutionPath() || undefined,
      ]);

      // If model name was not passed as argument, try to resolve from mcp.json config
      if (!actualModelName) {
        actualModelName = configManager.getModelName() ?? undefined;
        if (actualModelName) {
          const ctx = configManager.getContext();
          const source = ctx?.modelName ? 'modelName (mcp.json)' : 'workspacePath (mcp.json)';
          console.error(`[create_d365fo_file] Using modelName from ${source}: ${actualModelName}`);
        }
      }

      if (projectPathToUse) {
        console.error(
          `[create_d365fo_file] Using projectPath (auto-detected or from .mcp.json): ${projectPathToUse}`
        );
      } else if (solutionPathToUse) {
        console.error(
          `[create_d365fo_file] Using solutionPath (auto-detected or from .mcp.json): ${solutionPathToUse}`
        );
      }
    }

    // A modelName the caller passed is the model they want, and the project only
    // decides it when they passed none. The project's model used to replace it
    // outright: create(modelName="ModelB") in a workspace whose project builds
    // ModelA wrote into ModelA, and the guard then compared ModelA with itself
    // and said nothing (#1332). Now the named model stands, the cross-model
    // guard below decides whether this workspace may write into it, and the
    // object is registered in that model's project, never in ModelA's.
    const explicitModel = args.modelName?.trim() || undefined;
    const namesAnotherModel = async (projectModel: string): Promise<boolean> => {
      if (!explicitModel || projectModel.toLowerCase() === explicitModel.toLowerCase()) return false;
      // A package name for the project's model is the same model, not another one.
      if (args.packageName) return true;
      const alias = await resolvePackageNameAsModel(explicitModel);
      return alias.modelName.toLowerCase() !== projectModel.toLowerCase();
    };
    let ignoredProject: { projectPath: string; modelName: string } | undefined;

    // If projectPath is available, extract model name from it
    if (projectPathToUse) {
      const projectManager = new ProjectFileManager({ withinSolutionRoots: true });
      const extractedModelName = await timer.time('model name from .rnrproj', () =>
        projectManager.extractModelName(projectPathToUse!));
      if (extractedModelName && await namesAnotherModel(extractedModelName)) {
        if (args.projectPath) {
          return {
            content: [{
              type: 'text',
              text: `❌ modelName "${explicitModel}" and projectPath disagree: ${args.projectPath} builds model ` +
                `"${extractedModelName}". An object is created in one model and registered in a project of that ` +
                `model. Pass the project of "${explicitModel}", or omit one of the two. Nothing was created.`,
            }],
            isError: true,
          };
        }
        // The workspace's project builds another model: keep the named one, and
        // find its own project once the model is final (see below).
        ignoredProject = { projectPath: projectPathToUse, modelName: extractedModelName };
        projectPathToUse = undefined;
        console.error(
          `[create_d365fo_file] modelName "${explicitModel}" differs from the active project's model ` +
          `"${extractedModelName}" — creating in "${explicitModel}"`,
        );
      } else if (extractedModelName) {
        actualModelName = extractedModelName;
        wasAutoExtracted = true;
        console.error(
          `[create_d365fo_file] Extracted ModelName from projectPath: ${actualModelName}`
        );
        
        // ✨ Register extracted model as custom (since it came from user's project)
        registerCustomModel(actualModelName);
      }
    }
    // If solutionPath is available, try to find .rnrproj and extract model name
    else if (solutionPathToUse) {
      const foundProjectPath = await ProjectFileFinder.findProjectInSolution(
        solutionPathToUse,
        actualModelName ?? ''
      );
      
      if (foundProjectPath) {
        const projectManager = new ProjectFileManager({ withinSolutionRoots: true });
        const extractedModelName = await projectManager.extractModelName(
          foundProjectPath
        );
        if (extractedModelName) {
          actualModelName = extractedModelName;
          wasAutoExtracted = true;
          console.error(
            `[create_d365fo_file] Extracted ModelName from solutionPath .rnrproj: ${actualModelName}`
          );
          
          // ✨ Register extracted model as custom (since it came from user's project)
          registerCustomModel(actualModelName);
        }
      }
    }

    // ⚠️ CRITICAL: modelName is required — must come from args, mcp.json, or .rnrproj extraction
    if (!actualModelName) {
      const errorMsg =
        '❌ ERROR: modelName could not be resolved.\n\n' +
        'Provide it in one of these ways:\n' +
        '  1. Pass modelName explicitly in the tool call arguments\n' +
        '  2. Add modelName to .mcp.json context: { "context": { "modelName": "YourModel" } }\n' +
        '  3. Add workspacePath ending with the package/model name: { "context": { "workspacePath": "C:\\\\AosService\\\\PackagesLocalDirectory\\\\YourModel" } }\n' +
        '  4. Add projectPath or solutionPath to .mcp.json so the model is auto-extracted from .rnrproj';
      console.error(`[create_d365fo_file] ${errorMsg}`);
      return { content: [{ type: 'text', text: errorMsg }], isError: true };
    }

    // A package name passed as modelName means the package's one model. Resolved
    // here, before the Microsoft-model check, the cross-model guard and the naming
    // compare or use it: resolving it only with the write target (last) let the
    // guard refuse "ContosoCore" against the workspace's "Contoso Core".
    let packageAliasNote = '';
    let aliasedPackage: string | undefined;
    if (!args.packageName) {
      const alias = await timer.time('package-name check', () => resolvePackageNameAsModel(actualModelName!));
      if (alias.note) {
        console.error(`[create_d365fo_file] modelName "${actualModelName}" is a package; using its model "${alias.modelName}"`);
        aliasedPackage = actualModelName;
        actualModelName = alias.modelName;
        packageAliasNote = `\n${alias.note}`;
      }
    }

    // A modelName that overrode the workspace's project (see explicitModel above)
    // must still not name a Microsoft model. The project used to correct such a
    // value silently; now that it is honoured, it is refused here instead.
    if (ignoredProject && KNOWN_MICROSOFT_MODELS.has(actualModelName.toLowerCase())) {
      return {
        content: [{
          type: 'text',
          text: `❌ "${actualModelName}" is a Microsoft standard model — custom code is never created there. ` +
            `This workspace's project builds "${ignoredProject.modelName}": omit modelName to create the object ` +
            `there, or pass another model of this workspace. Nothing was created.`,
        }],
        isError: true,
      };
    }

    // ⚠️ CRITICAL WARNING: If no project/solution path available anywhere
    if (!projectPathToUse && !solutionPathToUse && !ignoredProject) {
      console.error(
        `[create_d365fo_file] ⚠️ WARNING: No projectPath or solutionPath available (not in args, not in .mcp.json)!`
      );
      console.error(
        `[create_d365fo_file] ⚠️ Using modelName AS-IS: "${actualModelName}"`
      );
      console.error(
        `[create_d365fo_file] ⚠️ If "${actualModelName}" is a Microsoft model (e.g., ApplicationSuite), this will create the file in the WRONG location!`
      );
      console.error(
        `[create_d365fo_file] ⚠️ Add projectPath or solutionPath to .mcp.json config to auto-extract correct ModelName from .rnrproj!`
      );
      
      // Extra validation: Check for suspicious/placeholder model names
      const suspiciousNames = ['auto', 'test', 'example', 'temp', 'undefined', 'null'];
      const modelLower = actualModelName.toLowerCase();
      const isPlaceholder = suspiciousNames.includes(modelLower);
      const isMicrosoftModel = KNOWN_MICROSOFT_MODELS.has(modelLower);

      if (isPlaceholder || isMicrosoftModel) {
        const reason = isPlaceholder
          ? `"${actualModelName}" is a placeholder value, not a real D365FO model`
          : `"${actualModelName}" is a Microsoft standard model — custom code must NEVER be created there`;
        const errorMsg =
          `❌ ERROR: ${reason}\n\n` +
          `Root cause: No projectPath or solutionPath was found (not in tool args, not in .mcp.json config).\n` +
          `Without projectPath, the tool uses the modelName parameter AS-IS, which is wrong.\n\n` +
          `To fix — add projectPath to .mcp.json (in the MCP server directory)::\n` +
          `  {\n` +
          `    "servers": {\n` +
          `      "context": {\n` +
          `        "projectPath": "C:\\\\VSProjects\\\\YourSolution\\\\YourProject\\\\YourProject.rnrproj",\n` +
          `        "solutionPath": "C:\\\\VSProjects\\\\YourSolution",\n` +
          `        "packagePath": "C:\\\\AosService\\\\PackagesLocalDirectory"\n` +
          `      }\n` +
          `    }\n` +
          `  }\n\n` +
          `Or pass projectPath explicitly in the tool call arguments.`;

        console.error(`[create_d365fo_file] ${errorMsg}`);

        return {
          content: [
            {
              type: 'text',
              text: errorMsg
            }
          ],
          isError: true,
        };
      }
    }

    console.error(
      `[create_d365fo_file] Final ModelName to use: ${actualModelName}${wasAutoExtracted ? ' (auto-extracted ✓)' : ' (as-is, NOT auto-extracted ⚠️)'}`
    );

    // An invalid subscriberAccessLevel is refused before anything is written. Sent
    // on, it made the bridge's AccessGrant parse throw inside Create(), and the
    // whole table fell back to the XML template for one bad property value.
    if (args.objectType === 'table' && args.properties && typeof args.properties === 'object') {
      const salKey = Object.keys(args.properties).find(k => k.toLowerCase() === 'subscriberaccesslevel');
      const salValue = salKey ? (args.properties as Record<string, unknown>)[salKey] : undefined;
      if (salValue !== undefined && salValue !== null) {
        const parsed = subscriberAccessLevelValue(salValue);
        if (!parsed.ok) {
          return {
            content: [{ type: 'text', text: `❌ ${parsed.error} Nothing was created.` }],
            isError: true,
          };
        }
      }
    }

    // Guard: refuse to create objects in generic placeholder model names.
    // These are never real D365FO models — if the AI reaches this point with a placeholder,
    // the workspace was not detected correctly and the file would land in the wrong location.
    const PLACEHOLDER_MODELS = new Set([
      'mymodel', 'mypackage', 'model', 'package', 'modelname', 'packagename',
      'yourmodel', 'yourpackage', 'custommodel', 'custompackage',
      'testmodel', 'testpackage', 'samplemodel', 'samplepackage',
    ]);
    if (actualModelName && PLACEHOLDER_MODELS.has(actualModelName.toLowerCase())) {
      return {
        content: [
          {
            type: 'text',
            text:
              `❌ Model name "${actualModelName}" looks like a placeholder — file creation aborted.\n\n` +
              `The workspace / project path was not detected correctly, so the model name\n` +
              `could not be resolved from the .rnrproj file.\n\n` +
              `To fix this, provide one of:\n` +
              `  • projectPath — full path to the .rnrproj file (e.g. K:\\...\\MyProject.rnrproj)\n` +
              `  • solutionPath — directory containing the .rnrproj\n` +
              `  • A correct modelName that matches an actual D365FO model on disk\n\n` +
              `Never use "MyModel", "MyPackage" or similar placeholders as modelName.`,
          },
        ],
        isError: true,
      };
    }

    // A model of a read-only root: refused first, because no setting makes it writable.
    const readOnlyRefusal = await readOnlyModelRefusal(actualModelName, args.packagePath);
    if (readOnlyRefusal) {
      return {
        content: [{ type: 'text', text: `⛔ Not created: ${readOnlyRefusal}\nNothing was written.` }],
        isError: true,
      };
    }

    // Cross-model guard: creating INTO a custom model other than the one this
    // workspace targets is the same mistake as modifying one — the object lands
    // outside this project's version control and inside code other models inherit.
    // `actualModelName` is what the write will actually use (caller's modelName, or
    // the workspace's), so the check sits after every fallback has been applied.
    // Resolved, not read synchronously: where the model comes only from the
    // background .rnrproj scan, the sync getter can still be null here — and a
    // null anchor makes the guard stand down.
    const anchorModel = await resolveAnchorModel(getConfigManager());
    const crossModelCheck = {
      objectName: args.objectName,
      objectType: args.objectType,
      owningModel: actualModelName,
      // A workspace anchored by package (workspacePath) still owns the package's model.
      owningPackage: aliasedPackage,
      activeModel: anchorModel,
      toolSwitchedModel: getConfigManager().getToolProjectSwitch()?.forcedModel ?? null,
      action: 'create' as const,
      dependency: await resolveModelDependency(actualModelName, anchorModel),
    };
    const crossModelCreateRefusal = crossModelWriteRefusal(crossModelCheck);
    if (crossModelCreateRefusal) {
      return {
        content: [{ type: 'text', text: crossModelCreateRefusal }],
        isError: true,
      };
    }
    // Allowed, but possibly not into this model — see standDownNotice.
    const crossModelNotice = standDownNotice(crossModelCheck);

    // The workspace's project builds another model than the one named: register
    // into that model's own project — one in the solution, or one the solutions
    // scan found — and never into the active one, whose build would fail on it.
    let otherModelProjectNote = '';
    if (ignoredProject) {
      const routed = await resolveProjectForModel(actualModelName, ignoredProject.projectPath, getConfigManager());
      projectPathToUse = routed.projectPath;
      // The solution folder search below would look for this model's project by
      // file name in the ACTIVE solution; resolveProjectForModel already did
      // better, so its answer stands.
      solutionPathToUse = undefined;
      if (!routed.projectPath) otherModelProjectNote = `\n⚠️ ${describeProjectMismatch(actualModelName, routed)}.\n`;
    }

    const naming = resolveCreateObjectName(
      args,
      actualModelName,
      context?.symbolIndex,
      (note: string) => console.error(`[create_d365fo_file] ${note}`),
    );
    if (naming.kind === 'refused') {
      return {
        content: [{ type: 'text', text: `❌ Not created: ${naming.message}` }],
        isError: true,
      };
    }
    const finalObjectName = naming.finalObjectName;
    if (finalObjectName !== args.objectName) {
      console.error(`[create_d365fo_file] Applied naming: ${args.objectName} → ${finalObjectName}`);
    }
    // A form's table is settled here: ahead of the label writes below, and for both writers
    // (the bridge would otherwise write a form with no data source). The name as given is
    // searched too, since the model prefix would hide a table the form is named after.
    let tableFromName: string | undefined;
    if (args.objectType === 'form' && !args.xmlContent) {
      try {
        const source = withFormDataSource(
          [finalObjectName, args.objectName],
          args.properties as Record<string, unknown> | undefined,
        );
        args.properties = source.properties;
        tableFromName = source.tableFromName;
        const code = formSourceOf(args.sourceCode, args.properties);
        if (code) formSourceMethods(finalObjectName, code);
      } catch (refusal) {
        return {
          content: [{ type: 'text', text: `❌ ${(refusal as Error).message} Nothing was written.` }],
          isError: true,
        };
      }
    }
    // Published here, before any of the return paths below, so a caller chaining
    // work onto this create targets the name that was WRITTEN rather than the one
    // that was asked for.
    if (outcome) outcome.finalObjectName = finalObjectName;
    // Disclose a rename in the RESPONSE, not only on stderr. The XML template
    // path says "prefixed from …"; the bridge path — every extension, class and
    // table — said nothing, so the object came back under a name the caller never
    // chose and could only infer from the file path.
    const renameNote = renameDisclosure(finalObjectName, args.objectName);

    // Determine object folder based on type
    // Same map the project registration and the disk lookup use (metadata/aotFolders.ts).

    const objectFolder = aotFolderFor(args.objectType);
    if (!objectFolder) {
      throw new Error(`Unsupported object type: ${args.objectType}`);
    }

    const target = await resolveWriteTarget({
      modelName: actualModelName,
      objectFolder,
      objectName: finalObjectName,
      packageName: args.packageName,
      packagePath: args.packagePath,
      time: (name, fn) => timer.time(name, fn),
      logPrefix: '[create_d365fo_file]',
    });
    const { basePath, modelPath, normalizedFullPath } = target;
    // normalizedFullPath is what the user and the .rnrproj see: backslashes, as
    // on the VM. The disk is reached through the native path. On Windows the two
    // are the same string (path.join already uses backslashes there). On any
    // other OS a backslash is an ordinary file-name character, so writing to
    // normalizedFullPath made one file in the current directory, named after the
    // whole path, instead of the file under the metadata root.
    const diskPath = target.fullPath;
    // A package name passed as modelName resolves to the package's one model:
    // every step from here (bridge, project, index) works on that model.
    actualModelName = target.modelName;
    const targetNote = packageAliasNote + target.notes.map(n => `\n${n}`).join('');
    if (outcome) Object.assign(outcome, { filePath: normalizedFullPath, diskPath });

    // Known before the label step: an existing object gets no label nobody asked for.
    let fileExisted = false;
    try {
      await fs.access(diskPath);
      fileExisted = true;
    } catch {
      // File does not exist — normal creation path
    }

    // ── Raw label text → a label reference, before anything is written ───────
    // Measured over 1,515 real MCP calls: `labels` was called 268 times against
    // 171 writes, and `labels → labels` was the most frequent consecutive pair in
    // the corpus (177). The whole of that traffic is search-then-info-then-create,
    // once per label, in front of a write that already carries the text. Doing it
    // here costs one index lookup and, at most, the create that was going to
    // happen anyway — and removes N round trips from every labelled object.
    //
    // An `@Ref` the caller passed is never touched, and autoCorrect=false keeps
    // the old behaviour (raw text written as passed + the BP advisory), the same
    // opt-out the modify path publishes.
    //
    // Source the writers will refuse (XppSplitError) skips it: this would create
    // the labels, and the create then fails with "Nothing was written".
    // A table or enum created with no label used to be written with its own NAME as
    // the label: BPErrorLabelIsText on the object and on every enum-typed field and
    // control that inherits it. Omitting it only trades that for BPErrorLabelNotDefined,
    // so the label is derived from the name and resolved like any other raw text.
    // Judged on the text the caller passed, before it becomes a label id.
    const labelPrefixAdvice = labelPrefixNote(
      args.objectType, finalObjectName, (args.properties as Record<string, unknown> | undefined)?.label);
    const resolveLabels = args.autoCorrect !== false && actualModelName && !(fileExisted && !args.overwrite) &&
      !sourceCodeSplitFails(args.objectType, args.sourceCode, args.properties);
    const defaultedLabel = resolveLabels && !fileExisted && !(args.xmlContent && firstLeafText(args.xmlContent, 'Label')?.trim())
      ? defaultObjectLabelText(
          args.objectType, args.properties, finalObjectName, resolveObjectPrefix(actualModelName as string))
      : undefined;
    if (defaultedLabel) {
      args.properties = { ...(args.properties as Record<string, unknown> | undefined), label: defaultedLabel };
    }
    // Beside xmlContent only these are written: a label made for anything else would be used nowhere.
    const labelProperties = args.xmlContent
      ? labelsMissingFromXml(args.objectType, args.properties, args.xmlContent)
      : args.properties as Record<string, unknown> | undefined;
    const autoLabelNotes = resolveLabels
      ? await timer.time('label auto-resolve', () => autoResolveRawLabels(
          args.objectType,
          labelProperties,
          {
            model: actualModelName as string,
            packagePath: args.packagePath,
            projectPath: projectPathToUse,
            solutionPath: solutionPathToUse,
            addToProject: args.addToProject,
          },
          context?.symbolIndex,
        ))
      : [];
    // No label file to hold it: write no label at all rather than the derived text
    // (a literal where a label id belongs). xppbp then says LabelNotDefined, honestly.
    let defaultedLabelNote = '';
    if (defaultedLabel) {
      const props = labelProperties as Record<string, unknown>;
      if (props.label === defaultedLabel) {
        delete props.label;
        delete (args.properties as Record<string, unknown>).label;
        defaultedLabelNote = `

⚠️ ${finalObjectName} has no label: none was given and no label file could hold one, ` +
          `so no <Label> was written (xppbp: BPErrorLabelNotDefined). Pass properties.label = a label id.`;
      } else {
        defaultedLabelNote = `

📝 Note: no label was given for ${finalObjectName}; the label above was derived from its ` +
          `name ("${defaultedLabel}"). Replace it with a real one: modify-property Label = @File:Id.`;
      }
    }
    if (args.xmlContent) args.properties = args.properties && { ...(args.properties as Record<string, unknown>), ...labelProperties };
    const labelAutoNote = defaultedLabelNote + labelPrefixAdvice + (autoLabelNotes.length > 0
      ? `\n\n${autoLabelNotes.map(n => `📝 Note: ${n}`).join('\n')}\n` +
        `(Pass autoCorrect=false to have raw label text written as-is and reported as a BP risk instead.)`
      : '');

    // Ensure directory exists (create if needed)
    const directory = path.dirname(diskPath);

    // Verify drive/root exists before attempting recursive mkdir.
    // path.parse().root works on Windows but returns '' for Windows-style paths on POSIX,
    // so we extract the drive letter with a regex as a fallback.
    // (Node.js gives a cryptic '\\?' error when the drive letter doesn't exist)
    const windowsDriveMatch = /^([A-Za-z]:[/\\])/.exec(normalizedFullPath);
    const driveOrRoot = windowsDriveMatch ? windowsDriveMatch[1] : path.parse(directory).root; // e.g. "K:\" or "C:\"
    if (driveOrRoot) {
      try {
        await fs.access(driveOrRoot);
      } catch {
        const nonWindowsHint = process.platform !== 'win32'
          ? `\n\n⚠️  This server is running on ${process.platform}. Windows drive letters (${driveOrRoot}) are not accessible.\n` +
            `Run the MCP server locally on the D365FO Windows VM instead.`
          : '';
        throw new Error(
          `❌ Drive or root path does not exist: ${driveOrRoot}\n\n` +
          `Attempting to create: ${directory}\n\n` +
          `The packagePath in your .mcp.json points to a drive that is not accessible.\n` +
          `Update "packagePath" in .mcp.json to match your actual D365FO installation:\n\n` +
          `${describePackagesRootScan()}\n\n` +
          `Current packagePath: ${basePath}\n` +
          `Current drive checked: ${driveOrRoot}${nonWindowsHint}`
        );
      }
    }

    try {
      await fs.mkdir(directory, { recursive: true });
    } catch (mkdirError) {
      console.error(
        `[create_d365fo_file] Failed to create directory:`,
        mkdirError
      );
      const hint =
        (mkdirError instanceof Error && mkdirError.message.includes('\\?'))
          ? `\n\nHint: The path "${directory}" could not be created. ` +
            `Verify the drive letter exists and the path is correct. ` +
            `Update "packagePath" in .mcp.json to fix this.`
          : '';
      throw new Error(
        `Failed to create directory ${directory}: ${mkdirError instanceof Error ? mkdirError.message : 'Unknown error'}${hint}`
      );
    }

    if (fileExisted) {
      if (!args.overwrite) {
        if (outcome) outcome.alreadyExisted = true;
        // Surface what's already on disk so the caller doesn't have to read the
        // file in chunks just to discover its contents. Previously this branch
        // returned only "already exists", forcing repeated read_file calls.
        let existingContent = '';
        try {
          existingContent = await fs.readFile(diskPath, 'utf-8');
        } catch { /* unreadable — fall through with no summary */ }

        let existingSummary = '';
        let inlineContent = '';
        if (existingContent) {
          const methodNames = [...existingContent.matchAll(/<Method>\s*<Name>([^<]+)<\/Name>/g)].map(m => m[1]);
          const fieldNames = [...existingContent.matchAll(/<AxTableField[A-Za-z]*>\s*<Name>([^<]+)<\/Name>/g)].map(m => m[1]);
          const summaryParts: string[] = [];
          if (methodNames.length) {
            summaryParts.push(`${methodNames.length} method(s): ${methodNames.slice(0, 30).join(', ')}${methodNames.length > 30 ? ', …' : ''}`);
          }
          if (fieldNames.length) {
            summaryParts.push(`${fieldNames.length} field(s): ${fieldNames.slice(0, 30).join(', ')}${fieldNames.length > 30 ? ', …' : ''}`);
          }
          const sizeKb = (Buffer.byteLength(existingContent, 'utf-8') / 1024).toFixed(1);
          existingSummary = `\n\n📄 Existing file (${sizeKb} KB):` +
            (summaryParts.length ? `\n  ${summaryParts.join('\n  ')}` : ' (no methods/fields detected)');

          // Inline the full content when small enough to be useful in one shot;
          // otherwise point at the targeted readers rather than dumping a huge file.
          const INLINE_LIMIT = 8000;
          inlineContent = existingContent.length <= INLINE_LIMIT
            ? `\n\n----- BEGIN ${path.basename(normalizedFullPath)} -----\n${existingContent}\n----- END -----`
            : `\n\n(File is ${sizeKb} KB — too large to inline. Use get_object_info to read specific members.)`;
        }

        // When the requested objectName was normalized to a different on-disk name,
        // say so explicitly — the file that "already exists" can otherwise look
        // unrelated to what the caller asked for (e.g. "Foo_Extension" → "FooAc_Extension").
        const nameNote = finalObjectName !== args.objectName
          ? `\n\nℹ️ Note: objectName "${args.objectName}" was normalized to "${finalObjectName}" ` +
            `(active naming style/prefix), so this is the file that matches your request.`
          : '';

        // A file on disk that the ACTIVE project does not reference is a real
        // gap, and this early return was the only place that could close it:
        // `create` used to bail here, before the addToProject block far below, and
        // `modify` registers nothing unless the caller passes a flag that is not
        // in the wire schema. So an object that existed but was unregistered
        // could never BECOME registered — which is how a table extension got
        // edited through a whole session while staying invisible to the build.
        const projectNote = await registerFileInActiveProject(
          args.objectType, finalObjectName, actualModelName, projectPathToUse,
        );

        return {
          content: [
            {
              type: 'text',
              // Lead with the call the caller actually wants — the SAME entries,
              // aimed at the object that already exists — instead of three
              // generic retry options that all cost another round trip first.
              text: `⚠️ File already exists: ${normalizedFullPath}${nameNote}${existingSummary}${projectNote}` +
                renderEquivalentModifyCall(args.objectType, finalObjectName, args) +
                `\nOtherwise: overwrite=true together with xmlContent replaces the file, ` +
                `or choose a different objectName.${inlineContent}`,
            },
          ],
          isError: true,
        };
      }
    }

    // ── Phase 4: Bridge-first creation via IMetadataProvider.Create() ──
    // For 15 supported types (class, class-extension, table, enum, edt, query, view, form,
    // menu, 3 menu-items, table/form/enum-extension): try C# bridge first.
    // Falls back to TypeScript XML generation if bridge unavailable or unsupported type
    // (report, data-entity, tile, kpi, business-event, security-privilege/duty/role, etc.).
    //
    // EXCEPTION — extensible enums: the C# bridge does not set UseEnumValue=No,
    // which xppc rejects with "UseEnumValue property must be set to 'No' when the
    // IsExtensible property is 'True'". Use the TypeScript XML generator instead.
    // (The <Value> elements were never the problem — an xppc probe on 2026-09-01
    // compiled IsExtensible=true + UseEnumValue=No + explicit non-positional
    // values clean, and 645 shipped extensible enums have exactly that shape.
    // See resolveEnumValueMode.)
    //
    // EXCEPTION — security-privilege/duty/role: excluded from BRIDGE_CREATE_TYPES
    // entirely (see bridgeAdapter.ts) because the bridge silently drops their
    // structured collections (EntryPoints, DataEntityPermissions, Privileges, Duties).
    //
    // EXCEPTION — any enum carrying values at all.
    //
    // The bridge writes <UseEnumValue> only when the caller passes the scalar, so
    // an unnumbered list reaches the file with no <UseEnumValue> and no <Value> at
    // all, which xppc reads as UseEnumValue=Yes with every member at 0
    // ("Duplicate value '0' detected") — and only a FULL build reports it; the
    // incremental build and validate_code pass clean.
    //
    // Numbering is not what the bridge gets wrong — <UseEnumValue> is, and every
    // values payload depends on it. generateAxEnumXml emits it unconditionally and
    // writes an explicit <Value> for every non-zero member, which is the shape
    // shipped enums use. The bridge keeps the one shape it cannot get wrong: an
    // enum with no values.
    const enumMustSkipBridge = (): boolean => {
      if (args.objectType !== 'enum') return false;
      const props = args.properties as Record<string, unknown> | undefined;
      if (props?.isExtensible) return true;
      // `enumValues` only: the `values` alias was folded into it by
      // normalizeEnumValuesAlias, so routing and the writers read one list.
      const vals = props?.enumValues as Array<{ name?: string; value?: number }> | undefined;
      return Array.isArray(vals) && vals.length > 0;
    };
    const skipBridgeForEnum = enumMustSkipBridge();

    // Set only when a bridge create THREW (not when it was unavailable or declined).
    // The XML fallback below is a different writer with a narrower feature set, so a
    // create that lands there because of a bridge outage must not answer with the
    // same ✅ as one the bridge performed.
    let bridgeFailure: BridgeFailure | null = null;

    // Both writers below default an EDT to a string one; its parent decides instead.
    if (args.objectType === 'edt') {
      args.properties = await withEdtTypeFromExtends(args.properties, context?.bridge, context?.symbolIndex?.getReadDb?.());
    }

    // The bridge writes a form with no design and no source, dropping what it was asked for.
    const skipBridgeForForm = args.objectType === 'form' &&
      (describesFormDesign(args.properties) || !!formSourceOf(args.sourceCode, args.properties));

    if (!args.xmlContent && !skipBridgeForEnum && !skipBridgeForForm && context?.bridge && actualModelName &&
      canBridgeCreate(args.objectType)) {
      try {
        // Settle any rebuild an earlier write in this session scheduled but did not
        // wait for. Everything below reads the provider — the base object of an
        // extension, the EDTs a table's fields extend — so a scaffold that creates
        // an EDT and then a table using it must not see the pre-EDT model. Free
        // when no write is outstanding.
        await timer.time('provider refresh (pending writes)', () => debouncedRefresh.flush());

        // The bridge's `properties` is a flat string map (C# Dictionary<string,string>).
        // Keep only SCALAR values and stringify them. Structured collections
        // (fields/fieldGroups/indexes/relations/values/enumValues/methods) are
        // arrays/objects passed via their own bridge params below — if they leak into
        // `properties` the C# GetDictParam calls GetString() on a JSON array/boolean and
        // the whole create throws ("requires an element of type 'String', but the target
        // element has type 'Array'/'True'").
        const scalarProperties: Record<string, string> | undefined = args.properties
          ? Object.fromEntries(
              Object.entries(args.properties as Record<string, unknown>)
                // Written after the create instead, so the bridge does not report them as unapplied.
                .filter(([k]) => !writtenAfterBridgeCreate(args.objectType, k))
                .map(([k, v]): [string, unknown] => [k, bridgeSubscriberAccessLevel(k, v)])
                .filter(([, v]) => v != null && (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'))
                .map(([k, v]) => [k, String(v)]),
            )
          : undefined;

        // Prepare parameters for the bridge
        const bridgeParams: Parameters<typeof bridgeCreateObject>[1] = {
          objectType: args.objectType,
          objectName: finalObjectName,
          modelName: actualModelName,
          properties: scalarProperties && Object.keys(scalarProperties).length > 0 ? scalarProperties : undefined,
        };

        // For classes: parse sourceCode into declaration + methods
        if ((args.objectType === 'class' || args.objectType === 'class-extension') && args.sourceCode) {
          const parsed = XmlTemplateGenerator.parseSourceForBridge(args.sourceCode, finalObjectName);
          bridgeParams.declaration = parsed.declaration;
          bridgeParams.methods = parsed.methods;
        }

        // For tables AND table-extensions: pass fields, fieldGroups, indexes, relations
        // from properties. (Previously only 'table' was handled, so a table-extension's
        // properties.fields were silently dropped and the file got an empty <Fields />.)
        // Field specs are normalized to the bridge's WriteFieldParam key shape so that
        // `{ edt, type }` keys are not lost — otherwise every field becomes a bare String.
        if ((args.objectType === 'table' || args.objectType === 'table-extension') && args.properties) {
          const props = args.properties as Record<string, unknown>;
          if (props.fields) bridgeParams.fields = normalizeFieldSpecsForBridge(props.fields as Record<string, unknown>[]);
          if (props.fieldGroups) bridgeParams.fieldGroups = props.fieldGroups as Record<string, unknown>[];
          if (props.indexes) bridgeParams.indexes = normalizeIndexSpecsForBridge(props.indexes as Record<string, unknown>[]);
          if (props.relations) bridgeParams.relations = props.relations as Record<string, unknown>[];
          if (props.methods) {
            bridgeParams.methods = (props.methods as { name: string; source?: string }[]).map(m => ({
              ...m,
              source: m.source !== undefined ? xppMethodSourceForXml(m.source) : m.source,
            }));
          }
        }

        // X++ handed to a table create via `sourceCode` reached NOBODY: only
        // `properties.methods` was forwarded, so a full method body was answered with
        // ✅ and an empty <Methods /> on disk (findings #19). Parse it the same way the
        // class path does; an explicit properties.methods still wins.
        if (
          (args.objectType === 'table' || args.objectType === 'table-extension') &&
          args.sourceCode &&
          !args.sourceCode.trim().startsWith('{') &&
          !bridgeParams.methods
        ) {
          const parsedTableSource = XmlTemplateGenerator.parseSourceForBridge(
            args.sourceCode,
            finalObjectName,
          );
          if (parsedTableSource.methods.length > 0) {
            bridgeParams.methods = parsedTableSource.methods;
          }
        }

        // Without this, C# CreateTableField() writes a field that only names its EDT as a String.
        if ((args.objectType === 'table' || args.objectType === 'table-extension') && bridgeParams.fields) {
          await resolveFieldBaseTypes(bridgeParams.fields, context);
        }

        // For enums AND enum-extensions: pass values from properties.
        // Accept both `enumValues` (documented in tool description) and `values` (legacy).
        // Regression: only 'enum' was handled here, so an enum-extension's properties.enumValues
        // never reached bridgeParams.values — C# CreateEnumExtension() happily accepts a `values`
        // list, but was always called with null, silently writing an empty <EnumValues />
        // (write reported success; the dropped value surfaced two calls later as an unrelated
        // "unresolved enum value" build error). Same class of bug as the table/table-extension
        // fields gap fixed above.
        if ((args.objectType === 'enum' || args.objectType === 'enum-extension') && args.properties) {
          const props = args.properties as Record<string, unknown>;
          const enumVals = (props.enumValues ?? props.values) as Record<string, unknown>[] | undefined;
          if (enumVals) bridgeParams.values = enumVals;
        }

        // For views: pass fields from properties
        if (args.objectType === 'view' && args.properties) {
          const props = args.properties as Record<string, unknown>;
          if (props.fields) bridgeParams.fields = props.fields as Record<string, unknown>[];
        }

        // For EDTs: translate the tool's documented `edtType` property to the bridge's
        // expected `BaseType` key. C# CreateEdt() does `properties.TryGetValue("BaseType", ...)`
        // — a literal, case-SENSITIVE dictionary lookup — so sending `edtType` (as documented
        // in the tool schema and as suggest_edt/prepare recommend) never matched, silently
        // defaulting every bridge-created EDT to AxEdtString regardless of the requested type
        // (Real, Int, Date, Enum, ...). Confirmed via a live create of an EDT with
        // edtType:"Real", extends:"AmountCur" — the written XML came back i:type="AxEdtString".
        if (args.objectType === 'edt' && bridgeParams.properties && 'edtType' in bridgeParams.properties) {
          const { edtType, ...rest } = bridgeParams.properties;
          bridgeParams.properties = { ...rest, BaseType: bridgeEdtBaseTypeName(edtType) as string };
        }

        // For plain 'table' creates, prefer the bridge's BP-smart path
        // (CreateSmartTable) over the generic createObject/CreateTable RPC.
        // CreateTable writes exactly what the caller passed and nothing more —
        // no CacheLookup, PrimaryIndex/ClusteredIndex/ReplacementKey, TitleField1/2,
        // or the 5 standard FieldGroups (AutoReport/AutoLookup/AutoIdentification/
        // AutoSummary/AutoBrowse) that every real D365FO table gets. generate_object
        // (mode="scaffold"/"generate", objectType="table") already routes through
        // CreateSmartTable and gets these correctly; the plain create verb — the
        // one a generic "create a table" instruction naturally maps to — silently
        // produced a BP-defaults-free skeleton instead (eval corpus: L1-table-basic,
        // L3-form-detailstransaction, L4-ssrs-report-basic — golden_diff missing
        // CacheLookup/ClusteredIndex/PrimaryIndex/ReplacementKey/TitleField1/TitleField2
        // and all 5 standard FieldGroups). Try the smart path first; any failure or
        // unavailability falls through to the existing generic bridgeCreateObject/XML
        // paths below, unchanged.
        if (args.objectType === 'table') {
          const rawTableProps = (args.properties as Record<string, unknown> | undefined) ?? {};
          const smartTableGroup = typeof rawTableProps.tableGroup === 'string' ? rawTableProps.tableGroup : undefined;
          const smartTableType = typeof rawTableProps.tableType === 'string' ? rawTableProps.tableType : undefined;
          const smartLabel = typeof rawTableProps.label === 'string' ? rawTableProps.label : undefined;
          const smartExtraProperties = scalarProperties
            ? Object.fromEntries(
                Object.entries(scalarProperties).filter(
                  ([k]) => !['tableGroup', 'tableType', 'label'].includes(k),
                ),
              )
            : undefined;

          try {
            const smartAttempt = await bridgeCreateSmartTable(context.bridge, {
              objectName: finalObjectName,
              modelName: actualModelName,
              tableGroup: smartTableGroup,
              tableType: smartTableType,
              label: smartLabel,
              fields: bridgeParams.fields,
              extraFieldGroups: bridgeParams.fieldGroups,
              indexes: bridgeParams.indexes,
              relations: bridgeParams.relations,
              methods: bridgeParams.methods,
              extraProperties: smartExtraProperties && Object.keys(smartExtraProperties).length > 0
                ? smartExtraProperties
                : undefined,
            });

            // A thrown CreateSmartTable is not "the bridge declined" — remember it so
            // the XML fallback below can say the BP defaults and the bridge-only
            // collections were never applied, instead of returning the same ✅.
            if (isBridgeFailure(smartAttempt)) bridgeFailure = smartAttempt;
            const smartResult = isBridgeFailure(smartAttempt) ? null : smartAttempt;

            if (smartResult?.success && smartResult.filePath) {
              console.error(`[create_d365fo_file] ✅ Created via C# bridge (BP-smart): ${smartResult.filePath}`);
              await normalizeCreatedArtifactEol(smartResult.filePath);
              const createTagsNote = await applyCreateTags(smartResult.filePath, args.properties);

              let projectMsg = '';
              // Only a project this create added the entry to: undo removes what is recorded here,
              // and an entry that was already there is not the create's to take away.
              let addedToProject: string | undefined;
              if (args.addToProject !== false) {
                if (projectPathToUse) {
                  try {
                    const projectManager = new ProjectFileManager({ withinSolutionRoots: true });
                    if (await projectManager.addToProject(
                      projectPathToUse,
                      args.objectType,
                      finalObjectName,
                      smartResult.filePath,
                    )) addedToProject = projectPathToUse;
                    projectMsg = `\n✅ Added to project: ${path.basename(projectPathToUse)}`;
                  } catch (projErr) {
                    projectMsg = `\n⚠️ Could not add to project: ${projErr}`;
                  }
                } else if (solutionPathToUse) {
                  try {
                    const detectedPath = await ProjectFileFinder.findProjectInSolution(
                      solutionPathToUse,
                      actualModelName,
                    );
                    if (detectedPath) {
                      const projectManager = new ProjectFileManager({ withinSolutionRoots: true });
                      if (await projectManager.addToProject(
                        detectedPath,
                        args.objectType,
                        finalObjectName,
                        smartResult.filePath,
                      )) addedToProject = detectedPath;
                      projectMsg = `\n✅ Added to project: ${path.basename(detectedPath)}`;
                    } else {
                      projectMsg = `\n⚠️ ${await ProjectFileFinder.describeNoProject(solutionPathToUse, actualModelName)}`;
                    }
                  } catch (projErr) {
                    projectMsg = `\n⚠️ Could not add to project: ${projErr}`;
                  }
                } else {
                  projectMsg = otherModelProjectNote || buildNoProjectPathWarning();
                }
              }

              const rawLabelWarning = rawLabelBpWarning(args.properties, finalObjectName);
              // #35: CreateSmartTable ignores every property its C# switch does not
              // know (configurationKey, formRef, …) — repair or report, never drop.
              // Indexes first: the reconcile derives the key fields from the alternate keys.
              const honestyReport = await stampCreatedIndexes(smartResult.filePath, args.properties)
                + await finishNestedValues(smartResult.filePath, args.objectType, args.properties)
                + await reconcileCreatedTableProperties(smartResult.filePath, args.properties, readDbOf(context));

              // Schedule (do not await) the provider rebuild that makes the new object
              // resolvable to subsequent bridge calls. Awaiting it serialized a full
              // DiskProvider rebuild into every create's response — once per object on a
              // multi-object scaffold — for a provider generation the create itself never
              // reads. The flush() gate at the top of this block and in modify_d365fo_file
              // is what preserves same-session resolvability.
              // ORDER MATTERS, and it was wrong. This used to be scheduled BEFORE
              // the property reconcile below, which patches the file on disk
              // behind the provider's back. The provider then rebuilt from the
              // PRE-patch bytes, the next modify's flush() saw a refresh newer
              // than its own request and did nothing, and the first bridge-backed
              // Update() on the object serialised the cached copy back over the
              // patch — silently, with "Verified: on disk" on both writes. That is
              // reproduction 1 of the 2026-08-31 L4-headerlines-document-slice run
              // (CacheLookup=None on ConDemoRentLine). Refresh AFTER the last byte
              // this call writes, never before it.
              void debouncedRefresh.refresh(context.bridge);
              const written = await fs.readFile(smartResult.filePath, 'utf-8').catch(() => '');
              const fromFile = unaskedTableProperties(written, args.properties).filter(d => !honestyReport.includes(`• ${d}`));
              const defaults = fromFile.length > 0 ? fromFile
                : Object.entries(smartResult.bpDefaults ?? {}).filter(([, value]) => value).map(([name, value]) => `${name}=${value}`);
              const autoGroups = unaskedAutoGroups(written, args.properties);
              const bpSummary = (defaults.length > 0 ? `\n📋 BP defaults: ${defaults.join(', ')}` : '') +
                (autoGroups.length > 0 ? `\n📋 Field groups filled: ${autoGroups.join('; ')}` : '');

              // Record the freshly-created file so undo_last_modification can roll
              // it back even in a non-git sandbox (PackagesLocalDirectory).
              if (!fileExisted) {
                recordCreatedArtifact({
                  filePath: smartResult.filePath,
                  objectType: args.objectType,
                  objectName: finalObjectName,
                  projectPath: addedToProject,
                });
              }

              // Index the new object in-process. The parser is right here, so making
              // the agent spend a round trip on update_symbol_index — which this very
              // response used to instruct it to do — plus another on the lookup that
              // failed for want of it, was pure waste.
              const indexNote = await upsertWrittenFileIntoIndex(smartResult.filePath, context);
              // Verify the write here rather than leaving the caller to spend a
              // verify_d365fo_project round trip asking what this call already knows.
              const verifyNote = renderWriteVerification(
                await verifyWrittenFile(
                  smartResult.filePath,
                  projectPathToUse,
                  membershipOf(args.objectType, finalObjectName, actualModelName),
                ),
              );
              const bpNote = await runInlineBpCheck(args.bpCheck, args.objectType, finalObjectName, context);

              return {
                content: [
                  {
                    type: 'text',
                    // No `🔧 API:` line and no "via IMetadataProvider.Create()": the
                    // same text on every table create, nothing the agent acts on.
                    text: `✅ Created ${args.objectType} '${finalObjectName}'${crossModelNotice}${renameNote}${targetNote}\n` +
                      `📁 ${smartResult.filePath}${projectMsg}` +
                      `${bpSummary}${honestyReport}${createTagsNote}${rawLabelWarning}${labelAutoNote}${verifyNote}${indexNote}${bpNote}` +
                      validateWrittenXpp(sourceAsWritten(args.sourceCode, finalObjectName), undefined, undefined, context?.symbolIndex),
                  },
                ],
              };
            }
            console.error(
              `[create_d365fo_file] createSmartTable returned ${JSON.stringify(smartResult)} — falling back to generic bridge create`,
            );
          } catch (smartErr) {
            console.error(`[create_d365fo_file] createSmartTable failed, falling back to generic bridge create: ${smartErr}`);
          }
        }

        const createAttempt = await timer.time(
          'C# bridge Create()',
          () => bridgeCreateObject(context.bridge, bridgeParams),
        );
        if (isBridgeFailure(createAttempt)) bridgeFailure = createAttempt;
        const bridgeResult = isBridgeFailure(createAttempt) ? null : createAttempt;
        if (bridgeResult?.success && bridgeResult.filePath) {
          console.error(`[create_d365fo_file] ✅ Created via C# bridge: ${bridgeResult.filePath}`);
          await normalizeCreatedArtifactEol(bridgeResult.filePath);
          const createTagsNote = await applyCreateTags(bridgeResult.filePath, args.properties);

          // Add to .rnrproj if requested
          let projectMsg = '';
          // Only a project this create added the entry to: undo removes what is recorded here,
          // and an entry that was already there is not the create's to take away.
          let addedToProject: string | undefined;
          if (args.addToProject !== false) {
            if (projectPathToUse) {
              try {
                const projectManager = new ProjectFileManager({ withinSolutionRoots: true });
                if (await projectManager.addToProject(
                  projectPathToUse,
                  args.objectType,
                  finalObjectName,
                  bridgeResult.filePath,
                )) addedToProject = projectPathToUse;
                projectMsg = `\n✅ Added to project: ${path.basename(projectPathToUse)}`;
              } catch (projErr) {
                projectMsg = `\n⚠️ Could not add to project: ${projErr}`;
              }
            } else if (solutionPathToUse) {
              // Try to find project in solution directory (same logic as XML fallback path)
              try {
                const detectedPath = await ProjectFileFinder.findProjectInSolution(
                  solutionPathToUse,
                  actualModelName,
                );
                if (detectedPath) {
                  const projectManager = new ProjectFileManager({ withinSolutionRoots: true });
                  if (await projectManager.addToProject(
                    detectedPath,
                    args.objectType,
                    finalObjectName,
                    bridgeResult.filePath,
                  )) addedToProject = detectedPath;
                  projectMsg = `\n✅ Added to project: ${path.basename(detectedPath)}`;
                } else {
                  projectMsg = `\n⚠️ ${await ProjectFileFinder.describeNoProject(solutionPathToUse, actualModelName)}`;
                }
              } catch (projErr) {
                projectMsg = `\n⚠️ Could not add to project: ${projErr}`;
              }
            } else {
              projectMsg = otherModelProjectNote || buildNoProjectPathWarning();
            }
          }

          // Scheduled, not awaited — see the smart-table path above.
          const rawLabelWarning = rawLabelBpWarning(args.properties, finalObjectName);
          // #35: C# CreateTable() runs the same SetAxTableProperty() switch as the
          // smart path and ignores its return value just as thoroughly.
          const honestyReport = args.objectType === 'table'
            ? await stampCreatedIndexes(bridgeResult.filePath, args.properties)
              + await finishNestedValues(bridgeResult.filePath, args.objectType, args.properties)
              + await reconcileCreatedTableProperties(bridgeResult.filePath, args.properties, readDbOf(context))
            : args.objectType === 'table-extension'
              ? await stampCreatedIndexes(bridgeResult.filePath, args.properties)
                + await finishNestedValues(bridgeResult.filePath, args.objectType, args.properties)
            : /^(enum|enum-extension|edt)$/.test(args.objectType)
              ? await finishNestedValues(bridgeResult.filePath, args.objectType, args.properties)
            : menuItemKindOf(args.objectType)
              ? await finishNestedValues(bridgeResult.filePath, args.objectType, args.properties)
                + await reconcileCreatedMenuItem(bridgeResult.filePath, args.properties, readDbOf(context))
              : '';

          // Refresh only after the reconcile — see the smart-table path for what
          // scheduling it first cost.
          void debouncedRefresh.refresh(context.bridge);

          // Record the freshly-created file for non-git undo (see smart-table path).
          if (!fileExisted) {
            recordCreatedArtifact({
              filePath: bridgeResult.filePath,
              objectType: args.objectType,
              objectName: finalObjectName,
              projectPath: addedToProject,
            });
          }

          // Index the new object in-process — see the smart-table path above.
          const indexNote = await timer.time('symbol index upsert',
            () => upsertWrittenFileIntoIndex(bridgeResult.filePath, context));
          // Verify the write — see the smart-table path above.
          const verifyNote = renderWriteVerification(
            await timer.time('write verification', () => verifyWrittenFile(
              bridgeResult.filePath,
              projectPathToUse,
              membershipOf(args.objectType, finalObjectName, actualModelName),
            )),
          );
          const bpNote = await timer.time('inline BP check',
            () => runInlineBpCheck(args.bpCheck, args.objectType, finalObjectName, context));
          const xppRuleNote = validateWrittenXpp(sourceAsWritten(args.sourceCode, finalObjectName), undefined, undefined, context?.symbolIndex);
          // The scalar properties the caller passed, against the file. A table has
          // its own reconcile above, so createIntentFor returns nothing for one.
          const readBackNote = await timer.time('read-back comparison',
            () => verifyWriteIntent(bridgeResult.filePath, createIntentFor(args.objectType, args.properties)));

          return {
            content: [
              {
                type: 'text',
                // bridgeMessageNote keeps only what the bridge message adds (a
                // `⚠️ NOT applied` suffix); its `✅ Created via … — file:` line
                // restated this headline and the path below it.
                text: `✅ Created ${args.objectType} '${finalObjectName}'${crossModelNotice}${renameNote}${targetNote}\n` +
                  `📁 ${bridgeResult.filePath}${projectMsg}` +
                  `${tableFromNameNote(tableFromName)}${bridgeMessageNote(bridgeResult.message, bridgeResult.filePath)}${honestyReport}${createTagsNote}${rawLabelWarning}${labelAutoNote}${verifyNote}${indexNote}${bpNote}${xppRuleNote}${readBackNote}${timer.render()}`,
              },
            ],
          };
        }
        // If bridge returned null or success=false, fall through to XML generation
        console.error(`[create_d365fo_file] Bridge returned ${JSON.stringify(bridgeResult)} — falling back to XML generation`);
      } catch (bridgeErr) {
        // Source that cannot be split is the caller's error, not the bridge's: the
        // XML fallback cannot split it either, and for a table extension it ignores
        // sourceCode and would write the object without its methods.
        if (bridgeErr instanceof XppSplitError) throw bridgeErr;
        console.error(`[create_d365fo_file] Bridge create failed, falling back to XML: ${bridgeErr}`);
      }
    }

    // The bridge validated a value and rejected it: the template would write the
    // same value unchecked, so stop here instead of falling back.
    const rejectedInput = bridgeFailure ? rejectedBridgeInput(bridgeFailure) : null;
    if (rejectedInput) {
      return {
        content: [{
          type: 'text',
          text: `❌ Nothing was written — the bridge rejected an input value for ${args.objectType} ` +
            `"${finalObjectName}": ${rejectedInput}\nCorrect the value and create it again.`,
        }],
        isError: true,
      };
    }

    // A view's <DataSource> must name the referenced QUERY'S ROOT DATASOURCE, not
    // the query. Neither `query` nor `view` is a bridge create type, so this
    // template is the only writer for them — read the query off disk (same model
    // folder) and hand its XML to the builder, which extracts the root name
    // (the 2026-07-21 eval sweep, finding #38).
    let effectiveProperties = args.properties;
    if (
      args.objectType === 'view' &&
      args.properties?.query &&
      !args.properties?.dataSource &&
      !args.properties?.queryRootDataSource &&
      !args.properties?.queryXml
    ) {
      const queryFile = path.join(
        path.dirname(modelPath),
        'AxQuery',
        `${String(args.properties.query)}.xml`,
      );
      try {
        const queryXml = await fs.readFile(queryFile, 'utf-8');
        effectiveProperties = { ...args.properties, queryXml };
        console.error(`[create_d365fo_file] Resolved view datasource from ${queryFile}`);
      } catch {
        console.error(
          `[create_d365fo_file] ⚠️ Could not read query '${args.properties.query}' at ${queryFile} — ` +
          `the view's <DataSource> falls back to the query name, which is usually wrong. ` +
          `Pass properties.dataSource explicitly.`,
        );
      }
    }

    if (!args.xmlContent && effectiveProperties) {
      effectiveProperties = await withFieldBaseTypes(args.objectType, effectiveProperties, context);
    }
    // A resource descriptor names its content file by a path that starts at the package folder.
    if (args.objectType === 'resource' && !args.xmlContent) {
      effectiveProperties = { ...effectiveProperties, [RESOURCE_MODEL_STORE_KEY]: `${target.packageName}\\${target.modelName}` };
    }

    // A skill is the element AND its SKILL.md (plus resources) in AxSkill\<Name>\. Both are
    // checked before anything is written, so a refused SKILL.md never leaves an element behind
    // that the platform's skill sync then skips (skillXml.ts).
    let skillFiles: PreparedSkill | undefined;
    if (args.objectType === 'skill') {
      skillFiles = await prepareSkill(args.properties as Record<string, any> | undefined, p => fs.readFile(p, 'utf-8'));
      if (skillFiles.error) {
        return { content: [{ type: 'text', text: `❌ Skill ${finalObjectName} not written.\n${skillFiles.error}` }], isError: true };
      }
      effectiveProperties = {
        ...effectiveProperties,
        instructionsPath: skillInstructionsPath(basePath, modelPath, finalObjectName),
        resourcePaths: skillFiles.resources!.map(r => r.path),
      };
    }

    // Generate (or use provided) XML content
    let xmlContent = args.xmlContent
      ? args.xmlContent
      : XmlTemplateGenerator.generate(
          args.objectType,
          finalObjectName,
          args.sourceCode,
          // A class-extension skeleton derives its [ExtensionOf] target from the name
          // when no baseClass is given — against THIS model's prefix and token.
          args.objectType === 'class-extension' && !effectiveProperties?.modelName
            ? { ...effectiveProperties, modelName: actualModelName }
            : effectiveProperties
        );

    // Guard against HTML-entity-escaped xmlContent (e.g. "&lt;?xml..." instead of "<?xml...").
    // This writes silently — no XML parse happens on this path — so a caller mistake here
    // looks like a success and only breaks on the next build. Found authoring the
    // L2-numberseq-basic eval case: passing already-escaped XML through xmlContent produced
    // a file containing literal "&lt;"/"&gt;" instead of real tags.
    if (args.xmlContent && /&lt;\?xml|&lt;Ax\w/.test(args.xmlContent) && !args.xmlContent.trimStart().startsWith('<')) {
      throw new Error(
        'xmlContent appears to be HTML-entity-escaped (contains "&lt;" but does not start with a literal "<"). ' +
        'Pass raw XML (with literal < and >), not HTML-encoded text — this parameter is written to disk verbatim, unparsed.'
      );
    }

    // CRITICAL FIX: Replace unprefixed class/table names with prefixed finalObjectName
    // When xmlContent or sourceCode contains `class MyClass` but finalObjectName is `MyPrefixMyClass`,
    // the file would be named MyPrefixMyClass.xml but contain `class MyClass` — inconsistency!
    if (finalObjectName !== args.objectName && (args.xmlContent || args.sourceCode)) {
      xmlContent = applyRenameToContent(xmlContent, args.objectName, finalObjectName);
    }

    // Sanitize AxReport XML structure — ensures required D365FO VS Designer elements
    // are always present, regardless of whether xmlContent came from the template or a caller.
    if (args.objectType === 'report') {
      xmlContent = XmlTemplateGenerator.sanitizeReportXml(xmlContent);
      // Convert remaining <Text><![CDATA[…]]></Text> to entity-encoded form.
      // sanitizeReportXml operates on CDATA internally; this final step converts
      // the output so that D365FO VS Designer renders the design correctly.
      xmlContent = XmlTemplateGenerator.encodeReportTextElement(xmlContent);
    }

    // Sanitize menu item XML — D365FO metadata deserializer requires
    // xmlns="Microsoft.Dynamics.AX.Metadata.V1" on the root element.
    if (args.objectType === 'menu-item-display' ||
        args.objectType === 'menu-item-action' ||
        args.objectType === 'menu-item-output') {
      xmlContent = XmlTemplateGenerator.sanitizeMenuItemXml(xmlContent);
    }

    // Sanitize table XML — ensures correct field element format required by D365FO deserializer.
    if (args.objectType === 'table') {
      xmlContent = XmlTemplateGenerator.sanitizeTableXml(xmlContent);
    }

    // Sanitize query XML — ensures xmlns="" and i:type="AxQuerySimple" on root element.
    if (args.objectType === 'query') {
      xmlContent = XmlTemplateGenerator.sanitizeQueryXml(xmlContent);
    }

    // Sanitize enum XML — fixes <Values> → <EnumValues> and adds xmlns:i if missing.
    // Applies to both template-generated and caller-provided xmlContent.
    if (args.objectType === 'enum') {
      xmlContent = XmlTemplateGenerator.sanitizeEnumXml(xmlContent);
    }

    // Forms and form extensions are the only AOT roots in the metadata namespace,
    // and their grandchildren must leave it again. Caller XML without it builds
    // clean and then fails xppbp ("Error reading FormExtension") — so fix it here
    // and say so. See formMetadataNamespace.ts for the census.
    let namespaceNote = '';
    if ((args.objectType === 'form' || args.objectType === 'form-extension') && args.xmlContent) {
      const ns = ensureFormMetadataNamespace(xmlContent);
      if (ns.changed) {
        xmlContent = ns.xml;
        namespaceNote =
          `\n🔧 Added xmlns="${FORM_METADATA_NAMESPACE}" to the root and xmlns="" to its grandchildren — ` +
          `the layout every shipped ${args.objectType === 'form' ? 'AxForm' : 'AxFormExtension'} has. ` +
          `Without it the file builds but xppbp cannot read it.`;
      }
    }

    xmlContent = withBlankLineAfterMethods(xmlContent);

    // #35: the template writer knows a FIXED property list too — anything else the
    // caller passed lands nowhere. Reconcile before the write so a repairable
    // property is emitted in canonical order and the rest is reported, not dropped.
    // The same reconcile now also names the structural collections the template has
    // no writer for (indexes/relations/custom field groups), which is the half that
    // used to come back as an identical ✅.
    const nested = args.xmlContent
      ? { xml: xmlContent, note: '' }
      : applyNestedCreateValues(xmlContent, args.objectType, args.properties);
    xmlContent = nested.xml;
    let tableHonestyReport = '';
    // xmlContent over an existing object: the defaults of a NEW object stay out of it.
    // '' = there but unreadable, so what is new in it is not known and nothing is completed.
    const previousXml = args.xmlContent && fileExisted
      ? await fs.readFile(diskPath, 'utf-8').catch(() => '')
      : undefined;
    if (args.objectType === 'table') {
      const props = args.properties as Record<string, unknown> | undefined;
      const reconciled = reconcileTableCreateProperties(
        xmlContent,
        props,
        // Caller xmlContent keeps its own delete actions: only the template's are ours.
        await tableBpOptions(xmlContent, props, readDbOf(context), !args.xmlContent),
        previousXml,
      );
      xmlContent = reconciled.xml;
      tableHonestyReport = renderTableCreateHonestyReport(reconciled);
    } else if (menuItemKindOf(args.objectType)) {
      // Same report slot: the BP defaults a menu item got (menuItemBpDefaults.ts).
      const r = applyMenuItemBpDefaults(xmlContent, args.properties as Record<string, unknown> | undefined, {
        allDataSourcesLocal: await menuItemFormAllLocal(xmlContent, readDbOf(context)),
        withDefaults: previousXml === undefined,
      });
      xmlContent = r.xml;
      tableHonestyReport = renderMenuItemBpNote(r);
    } else if (args.objectType === 'enum' && args.xmlContent && typeof labelProperties?.label === 'string') {
      const labelled = upsertRootScalar(xmlContent, 'Label', labelProperties.label);
      if (labelled?.ok) xmlContent = labelled.xml;
    }

    // Whatever the source of the text (the template, or the caller's own xmlContent).
    const unreadable = unreadableScalars(xmlContent);
    if (unreadable.length) {
      const text = `❌ The platform could not read this ${args.objectType}: ${unreadable.join(' ')} Nothing was written.`;
      return { content: [{ type: 'text', text }], isError: true };
    }

    // Why this writer ran at all. Only set when a bridge create threw — an
    // unavailable bridge or an unsupported objectType is the normal route here and
    // says nothing about the file's completeness.
    const bridgeFallbackNote = bridgeFailure
      ? `\n⚠️ Written by the local XML template, NOT by IMetadataProvider — ` +
        `${describeBridgeFailure(bridgeFailure)}.\n` +
        `   The template covers fewer constructs than the bridge does, so read the object ` +
        `back with get_object_info before building on it.\n`
      : '';

    // Form pattern gate: what the compiler rejects (FP001-FP005, FP007, FP011)
    // block the write when FORM_PATTERN_ENFORCE is enabled (default).
    // Recommendations are appended to the success message instead.
    let formPatternWarnings = '';
    if (args.objectType === 'form') {
      const gate = await gateOnFormPatternErrors(
        xmlContent,
        `d365fo_file(action="create", form ${finalObjectName})`,
      );
      if (gate.blocked) {
        return gate.blocked;
      }
      if (gate.warningsText) {
        formPatternWarnings = `\n${gate.warningsText}\n`;
      }
    }

    // Element-order gate (#989). The pattern validator above cannot see this: it
    // parses with `explicitArray: false`, and no XML object model in this repo
    // keeps sibling order — which is the one property being checked.
    //
    // An out-of-order element is DROPPED by the metadata deserializer without a
    // word, so the write succeeds and produces a file the compiler reads
    // differently from the one the caller sent. #979 is what that costs: two
    // controls in the file and invisible to the platform, found only because a
    // reader's count disagreed with the document. The scaffold cannot write that
    // shape any more, but nothing stopped a caller from handing it straight to
    // create. Form EXTENSIONS are gated too — they spell the control element
    // `<FormControl i:type>`, and it is just as droppable.
    if (args.objectType === 'form' || args.objectType === 'form-extension') {
      // Auto-fix element order first (#979 follow-up): reorder any out-of-sequence
      // child elements into the canonical order mined from shipped metadata before
      // the validator even runs. Skipped when autoCorrect=false so callers that
      // want strict validation of the XML they supplied can opt out.
      const autoFix = args.autoCorrect !== false
        ? autoFixControlElementOrder(xmlContent)
        : { changed: false as const, xml: xmlContent, details: [] };
      if (autoFix.changed) {
        xmlContent = autoFix.xml;
        const fixedList = autoFix.details
          .map(d => `  • ${d.controlType} "${d.controlName}"`)
          .join('\n');
        formPatternWarnings +=
          `\n🔧 Auto-fixed element order in ${autoFix.details.length} control(s) to match the canonical ` +
          `order required by the metadata deserializer (elements written out-of-order are silently dropped):\n` +
          `${fixedList}\n`;
      }

      const orderGate = gateOnControlElementOrder(
        xmlContent,
        `d365fo_file(action="create", ${args.objectType} ${finalObjectName})`,
        isFormPatternEnforceEnabled(),
      );
      if (orderGate.blocked) {
        return orderGate.blocked;
      }
      if (orderGate.warningsText) {
        formPatternWarnings += `\n${orderGate.warningsText}\n`;
      }

    }

    // Form-extension control-shape gate: reject the malformed control shapes an AI
    // tends to hand-write (<AxFormControlExtension>, <ParentControlName>,
    // <FormControlExtension> wrapping the control, AxFormIntControl) — they pass XML
    // well-formedness but the D365FO deserializer rejects them. Blocks when
    // FORM_PATTERN_ENFORCE is on (default), else appends a warning.
    if (args.objectType === 'form-extension' && args.xmlContent) {
      const shapeProblems = validateFormExtensionControlShape(xmlContent);
      if (shapeProblems.length > 0) {
        const shapeError = buildFormExtensionShapeError(finalObjectName, shapeProblems);
        if (isFormPatternEnforceEnabled()) {
          return { content: [{ type: 'text', text: shapeError }], isError: true };
        }
        formPatternWarnings += `\n⚠️ ${shapeError}\n`;
      }
    }

    // A control DataMethod naming a display/edit method that only a table extension class
    // declares is written <ExtensionClass>.<method>; one declared nowhere, or by several such
    // classes, is refused. A bare name passes an incremental build and fails the pipeline's full
    // one (formDataMethodGate.ts).
    if (args.objectType === 'form' || args.objectType === 'form-extension') {
      const existing = args.overwrite ? await fs.readFile(diskPath, 'utf-8').catch(() => null) : null;
      const dm = await gateFormDataMethods(xmlContent, args.objectType, finalObjectName, context?.symbolIndex, existing);
      if (dm.blocking.length > 0) {
        return {
          content: [{ type: 'text', text: describeBlockingDataMethods(dm.blocking, `d365fo_file(action="create", ${args.objectType} ${finalObjectName})`) }],
          isError: true,
        };
      }
      xmlContent = dm.xml;
      formPatternWarnings += dm.note;
    }

    // Debug: Log XML content length
    const xmlSource = args.xmlContent ? 'provided by caller' : 'generated from template';
    console.error(
      `[create_d365fo_file] XML content (${xmlSource}): ${xmlContent.length} bytes`
    );
    console.error(
      `[create_d365fo_file] XML preview: ${xmlContent.substring(0, 200)}...`
    );

    // Last gate before the bytes land: file name, <Name> and the X++ declaration
    // must name the same object. See objectIdentityGate.ts — this is refused
    // rather than written because xppc refuses it anyway, one build later, and
    // "Verified: on disk" cannot see it.
    const identityProblems = checkObjectIdentity(xmlContent, finalObjectName);
    if (identityProblems.length > 0) {
      return {
        content: [{
          type: 'text',
          text: renderIdentityRefusal(
            args.objectType,
            finalObjectName,
            path.basename(normalizedFullPath),
            identityProblems,
          ),
        }],
        isError: true,
      };
    }

    // A resource is its descriptor AND its content file. The content goes first: when it cannot
    // be written, no descriptor is left pointing at a file that is not there.
    let resourceNote = '';
    let resourceContentCreated: string | undefined;
    if (args.objectType === 'resource' && !args.xmlContent) {
      const content = await writeResourceContent(diskPath, finalObjectName, effectiveProperties, !!args.overwrite);
      // Label auto-resolve ran before this refusal: say which labels it already created.
      if (!content.ok) return { content: [{ type: 'text', text: content.message + labelAutoNote }], isError: true };
      resourceNote = `\n${content.message}`;
      // Undo removes the content file with the descriptor, but only one this create put there.
      if (content.created) resourceContentCreated = content.contentPath;
    }

    // Write file matching D365FO convention: no BOM, CRLF, no trailing newline
    try {
      await timer.time('xml write', () => writeFileAtomic(diskPath, normalizeD365Xml(xmlContent)));
    } catch (writeError) {
      console.error(`[create_d365fo_file] Failed to write file:`, writeError);
      
      // Check if it's a disk/path issue
      const errorMessage = writeError instanceof Error ? writeError.message : String(writeError);
      if (errorMessage.includes('EINVAL') || errorMessage.includes('ENOENT')) {
        throw new Error(
          `Failed to write file to ${normalizedFullPath}.\n\n` +
          `Possible causes:\n` +
          `1. Drive K:\\ does not exist (running on Linux/Mac? Use packagePath parameter to override)\n` +
          `2. Directory ${directory} is not accessible\n` +
          `3. Insufficient permissions\n\n` +
          `Original error: ${errorMessage}`
        );
      }
      throw writeError;
    }

    // Verify file was written
    const stats = await fs.stat(diskPath);
    const fileSizeKb = (stats.size / 1024).toFixed(1);
    console.error(
      `[create_d365fo_file] ✅ Written: ${normalizedFullPath}  (${fileSizeKb} KB)`
    );

    const createTagsNote = await applyCreateTags(diskPath, args.properties);

    // The skill's SKILL.md and resources, next to the element just written.
    let skillNote = '';
    let skillDirCreated = false;
    if (skillFiles?.instructions !== undefined) {
      const contentDir = skillContentDir(diskPath);
      skillDirCreated = !(await fs.stat(contentDir).then(s => s.isDirectory(), () => false));
      await fs.mkdir(contentDir, { recursive: true });
      await writeFileAtomic(path.join(contentDir, 'SKILL.md'), skillFiles.instructions);
      for (const r of skillFiles.resources ?? []) {
        const target = path.join(contentDir, ...r.path.split('/'));
        await fs.mkdir(path.dirname(target), { recursive: true });
        await writeFileAtomic(target, toSkillFileText(r.content));
      }
      const fm = skillFiles.frontMatter!;
      skillNote = `\n📄 SKILL.md written (front-matter name "${fm.name}"` +
        (fm.listed ? `, fno-is-listed ${fm.listed}` : '') + (fm.version ? `, version ${fm.version}` : '') + ')' +
        (skillFiles.resources?.length ? ` with ${skillFiles.resources.length} resource(s).` : '.') +
        (args.properties?.featureClass ? '' : '\n⚠️ No featureClass: the skill is served in every environment the ' +
          'package reaches, with no switch to turn it off.');
    }
    const ignoredSkillKeys = args.objectType === 'skill' && !args.xmlContent
      ? findIgnoredSkillProperties(args.properties as Record<string, any> | undefined) : [];
    if (ignoredSkillKeys.length) {
      skillNote += `\n⚠️ ${ignoredSkillKeys.length} property key(s) were NOT written — the skill generator does not ` +
        `read: ${ignoredSkillKeys.join(', ')}. See get_knowledge(kind="op-spec", topic="skill").`;
    }

    // This path paid for the rebuild TWICE: once here on the response path, and
    // again inside the fire-and-forget bridgeValidateAfterWrite() below, which
    // already goes through the same coalescer before reading the object back.
    // Scheduling here collapses both into the one rebuild validation waits for.
    if (context?.bridge) void debouncedRefresh.refresh(context.bridge);

    const bridgeValidation = '';
    // The read-back validation never reached the caller — every outcome went to
    // stderr — while its validateObject RPC sat in the sequential bridge pipe and
    // delayed the next MCP call. The refresh scheduled just above is the half that
    // callers depend on and runs unconditionally. Kept for debugging only.
    // See: https://github.com/dynamics365ninja/d365fo-mcp-server/issues/407
    if (process.env.DEBUG_LOGGING === 'true') {
      bridgeValidateAfterWrite(
        context?.bridge,
        args.objectType,
        finalObjectName,
      ).then(validationMsg => {
        if (validationMsg) {
          console.error(`[create_d365fo_file] Bridge validation: ${validationMsg}`);
        }
      }).catch(e => {
        console.error(`[create_d365fo_file] Bridge validation skipped: ${e}`);
      });
    }

    // Add to Visual Studio project if requested
    let projectMessage = '';
    // The project this create added the entry to (see the bridge paths), for undo.
    let addedToProject: string | undefined;
    if (args.addToProject) {
      // Try to find project file if not explicitly specified
      // Use projectPathToUse which includes values from .mcp.json config
      let projectPath = projectPathToUse;
      
      if (!projectPath && solutionPathToUse) {
        // Try to find project in solution directory
        // Use solutionPathToUse which includes values from .mcp.json config
        console.error(
          `[create_d365fo_file] Searching for .rnrproj in solution: ${solutionPathToUse}, model: ${actualModelName}`
        );
        const detectedPath = await ProjectFileFinder.findProjectInSolution(
          solutionPathToUse,
          actualModelName
        );

        if (!detectedPath) {
          console.error(
            `[create_d365fo_file] No .rnrproj found in solution directory`
          );
          projectMessage =
            `\n⚠️ ${await ProjectFileFinder.describeNoProject(solutionPathToUse, actualModelName)}\n`;
        } else {
          console.error(
            `[create_d365fo_file] Found project file: ${detectedPath}`
          );
          projectPath = detectedPath;
        }
      } else if (!projectPath && otherModelProjectNote) {
        projectMessage = otherModelProjectNote;
      } else if (!projectPath) {
        projectMessage = buildNoProjectPathWarning();
      }

      if (projectPath) {
        try {
          // Validate project file exists
          await fs.access(projectPath);

          // D365FO projects expect ABSOLUTE paths to XML files, not relative
          // The full path must point to the exact XML location in PackagesLocalDirectory
          // Ensure Windows path format with backslashes
          const absoluteXmlPath = normalizedFullPath;

          // Add to project
          const projectManager = new ProjectFileManager({ withinSolutionRoots: true });
          const wasAdded = await timer.time('.rnrproj registration', () => projectManager.addToProject(
            projectPath,
            args.objectType,
            finalObjectName,
            absoluteXmlPath
          ));

          if (wasAdded) {
            addedToProject = projectPath;
            console.error(`[create_d365fo_file] Successfully added to project`);
            // No "right-click → Reload Project" line: ~110 chars of a human's VS
            // UI chore, repeated on EVERY create and re-billed on every later
            // request in the session, that the agent reading this cannot act on.
            projectMessage = `\n✅ Added to project: ${projectPath}\n`;
          } else {
            console.error(`[create_d365fo_file] File already exists in project`);
            projectMessage = `\n✅ Already referenced by project: ${projectPath}\n`;
          }
        } catch (projectError) {
          const errMsg = projectError instanceof Error ? projectError.message : 'Unknown error';
          const isLocked = errMsg.includes('EBUSY') || errMsg.includes('EPERM') || errMsg.includes('EACCES');
          console.error(
            `[create_d365fo_file] Failed to add to project:`,
            projectError
          );
          projectMessage = `\n⚠️ File created but failed to add to project:\n${errMsg}\n` +
            (isLocked
              ? `This usually means Visual Studio has the .rnrproj file locked.\n` +
                `Close Visual Studio (or unload the project), re-run the tool, then reopen.\n`
              : '');
        }
      } else if (!projectMessage) {
        // No projectPath found from any source — surface this in the response so AI and user see it
        projectMessage = buildNoProjectPathWarning() +
          `\nUntil resolved, add the file manually in Visual Studio: right-click project → Add Existing Item → ${normalizedFullPath}\n`;
      }
    }

    // Only the step the AGENT can take, and only ONE of them. Kept although it is
    // the same text on every create: unlike the confirmations trimmed above, each
    // line was added against a measured round-trip pattern, and the tool
    // descriptions it seems to restate were already there when that was measured.
    //
    // `bpCheck:true` makes the build run the best-practice checker too, so this
    // is one follow-up call rather than the build → run_bp_check →
    // verify_d365fo_project chain the logs actually show (39 run_bp_check and 35
    // verify_d365fo_project calls in 1,400, largely right after writes that had
    // already verified themselves inline).
    //
    // The batch-edit hint answers the dominant waste pattern (40 of 49 modifies
    // were single-op although operations[] existed: a discovery gap, not a
    // capability gap — see renderBatchEditHint). The old tail also carried a
    // `⛔ TASK COMPLETE — do NOT call … again` banner; the last clause says the
    // same in 47 chars.
    const nextSteps = (args.addToProject
      ? `Next: build_d365fo_project(bpCheck:true) — builds AND best-practice-checks in one call.\n`
      : `Next: build_d365fo_project(bpCheck:true) — builds AND best-practice-checks in one call. ` +
        `The file is in no .rnrproj, as asked; Visual Studio shows it only once a project lists it.\n`) +
      // finalObjectName, not args.objectName — see renderBatchEditHint.
      renderBatchEditHint(args.objectType, finalObjectName, { afterCreate: true }) +
      `It exists now — do not create it again.\n`;

    // Record the freshly-created file for non-git undo (see the bridge paths above).
    if (!fileExisted) {
      recordCreatedArtifact({
        filePath: normalizedFullPath,
        objectType: args.objectType,
        objectName: finalObjectName,
        projectPath: addedToProject,
        ...(resourceContentCreated ? { companionFile: resourceContentCreated } : {}),
        // Undo takes the skill's SKILL.md folder along, but only one this create made.
        ...(skillDirCreated ? { companionDir: skillContentDir(normalizedFullPath) } : {}),
      });
    }

    // Index the new object in-process — see the bridge paths above. Timed like
    // the bridge path's, which has named its phases since the same audit.
    const indexNote = await timer.time('symbol index upsert', () =>
      upsertWrittenFileIntoIndex(diskPath, context));
    // Verify the write — see the bridge paths above.
    const verifyNote = renderWriteVerification(
      await timer.time('write verification', () => verifyWrittenFile(
        diskPath,
        args.addToProject ? projectPathToUse : undefined,
        membershipOf(args.objectType, finalObjectName, actualModelName),
      )),
    );
    const bpNote = await timer.time('inline BP check', () =>
      runInlineBpCheck(args.bpCheck, args.objectType, finalObjectName, context));
    // Offline X++ rules on the source as written. A create hands over the whole
    // class, so the class-scoped rules (COC004, COC005) apply here — the cheap
    // moment to catch what xppbp does not and only a build would.
    const xppRuleNote = validateWrittenXpp(sourceAsWritten(args.sourceCode, finalObjectName), undefined, undefined, context?.symbolIndex);
    // The scalar properties the caller passed, against the file (see the bridge
    // path). Keys the data-entity note below already names are left to that note.
    const readBackNote = await timer.time('read-back comparison', () =>
      verifyWriteIntent(diskPath, createIntentFor(
        args.objectType,
        args.properties,
        args.objectType === 'data-entity'
          ? findIgnoredEntityProperties(args.properties as Record<string, any> | undefined)
          // A skill's instructions is the SKILL.md text, written to its own file: the
          // element holds its path. Unread keys are named by the skill note already.
          : args.objectType === 'skill' && !args.xmlContent
            ? ['instructions', 'instructionsFile', ...ignoredSkillKeys]
            : [],
      )));
    // Raw XML is written as given: elements the metadata reader skips (out of order)
    // are only visible by reading the file back through the metamodel (roundTripDrops.ts).
    const roundTripWarning = args.xmlContent
      ? await timer.time('round-trip check', () => roundTripNote(context?.bridge, diskPath))
      : '';
    // An entity with data management enabled names a staging table: create it now,
    // through this same handler, so the next build finds it (stagingTableProvisioning.ts).
    const publicNames = args.objectType === 'data-entity' && !args.xmlContent ? unaskedPublicNames(xmlContent, args.properties) : [];
    const publicNamesNote = publicNames.length > 0
      ? `\n📋 OData names set by default: ${publicNames.join(', ')}. Callers depend on them: change them now (properties, modify-property) or not at all.\n`
      : '';
    const stagingNote = publicNamesNote + (args.objectType === 'data-entity'
      ? await timer.time('staging table', () => provisionStagingTable(
          { entityName: finalObjectName, entityPath: diskPath, modelName: actualModelName!, args },
          context,
          handleCreateD365File,
        ))
      : '');

    // Return success message with file path
    return {
      content: [
        {
          type: 'text',
          // One headline plus the path. `📄 Object:`, `📦 Model:` and `🔧 Type:`
          // were three more lines re-stating what the path already spells out
          // (…\<model>\<model>\<objectFolder>\<finalObjectName>.xml); only the
          // rename disclosure is information the path does not carry, so that is
          // the part kept — see createRenameDisclosure.test.ts for why it must be.
          text: `✅ Created ${args.objectType} ${finalObjectName}` +
            `${finalObjectName !== args.objectName ? ` (prefixed from "${args.objectName}")` : ''}` +
            `${crossModelNotice}${targetNote}\n📁 ${normalizedFullPath}\n` +
            bridgeValidation +
            namespaceNote +
            formPatternWarnings +
            tableFromNameNote(tableFromName) +
            (args.xmlContent ? '' : formPropertiesNote(args.objectType, args.properties, xmlContent)) +
            (args.objectType === 'form' && args.xmlContent && formSourceOf(args.sourceCode, args.properties)
              ? '\n⚠️ sourceCode was not applied: xmlContent is written as given.'
              : '') +
            bridgeFallbackNote +
            nested.note + tableHonestyReport +
            createTagsNote +
            rawLabelBpWarning(args.xmlContent ? labelProperties : args.properties, finalObjectName) +
            labelAutoNote +
            extensibleEnumOrderingWarning(args.objectType, args.properties, finalObjectName) +
            dataEntityCreateNotes(args.objectType, args.properties) +
            (args.xmlContent ? '' : tileCreateNotes(args.objectType, args.properties, finalObjectName)) +
            (args.xmlContent ? '' : workflowCreateNotes(args.objectType, args.properties)) +
            (args.xmlContent ? '' : workflowProviderScopeNote(args.objectType, args.properties as Record<string, any> | undefined)) +
            (args.xmlContent ? '' : cueCreateNotes(args.objectType, args.properties, finalObjectName)) +
            resourceNote +
            skillNote +
            stagingNote +
            (menuItemKindOf(args.objectType) ? await menuItemFormRefHint(diskPath) : '') +
            projectMessage +
            verifyNote +
            indexNote +
            bpNote +
            xppRuleNote +
            readBackNote +
            roundTripWarning +
            timer.render() +
            `\n\n${nextSteps}`,
        },
      ],
    };
  } catch (error) {
    return {
      content: [
        {
          type: 'text',
          text: `❌ Error creating D365FO file:\n\n${error instanceof Error ? error.message : 'Unknown error'}`,
        },
      ],
      isError: true,
    };
  }
}

// This handler has no schema of its own — it is reached through a unified
// tool. Tool registration (name, description, inputSchema) lives in
// src/server/toolSchemas/, one file per published tool, aggregated by
// toolSchemas/index.ts. It is NOT in mcpServer.ts; that file only spreads
// the aggregated array into the ListTools response.