/**
 * Modify D365FO File Tool
 * Edit existing D365FO XML files (AxClass, AxTable, AxForm, etc.)
 * Supports atomic operations: add method, add field, modify property
 */

import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import type { XppServerContext } from '../../types/context.js';
import * as fs from 'fs/promises';

import path from 'path';
import { parseStringPromise } from '../../utils/xml.js';
import { sayOncePerSession, resetRepeatedNoteMemory } from '../../utils/repeatedNotes.js';
import {
  planRecoverableModification, keptBackupNote, discardBackup, settleFailedModification, fileUnchangedSince, type BackupSlot,
} from './modifyBackup.js';
import { getConfigManager, extractModelFromFilePath } from '../../utils/configManager.js';
import { isStandardModel, resolveRegularObjectPrefixToken, resolveObjectPrefix, deriveExtensionInfix } from '../../utils/modelClassifier.js';
import { normalizeModelToken } from '../../utils/modelToken.js';
import { normalizeObjectName } from '../../utils/objectNaming.js';
import { findBaseObjectXml, findBaseFormXml } from '../../utils/baseObjectXml.js';
import { fitAddedGridColumnFor } from '../../utils/gridColumnDisplayHeight.js';
import { describeTableAlreadyBound } from './formDataSourceNote.js';
import { assertWritePathAllowed } from '../../utils/pathContainment.js';
import { writeFileAtomic } from '../../utils/atomicFileWrite.js';
import { recheckWrittenForm } from './formDataMethodGate.js';
import {
  bridgeValidateAfterWrite, canBridgeModify,
  bridgeAddField, bridgeSetProperty, bridgeReplaceCode,
  bridgeModifyField, bridgeRenameField, bridgeRemoveField, bridgeReplaceAllFields,
  bridgeAddIndex, bridgeRemoveIndex, bridgeAddRelation, bridgeRemoveRelation,
  bridgeAddFullTextIndex, bridgeRemoveFullTextIndex,
  bridgeAddTableMapping, bridgeRemoveTableMapping,
  bridgeAddFieldGroup, bridgeRemoveFieldGroup, bridgeAddFieldToFieldGroup,
  bridgeAddEnumValue, bridgeModifyEnumValue, bridgeRemoveEnumValue,
  bridgeAddDataSource,
  bridgeAddFieldModification, bridgeAddMenuItemToMenu,
  bridgeRefreshProvider,
} from '../../bridge/index.js';
import * as debouncedRefresh from '../../bridge/debouncedRefresh.js';
import {
  claimedMarkerFor,
  preserveDroppedProperties,
  renderClaimCheck,
  renderPreservationNote,
} from './preserveMetadataElements.js';
import { ProjectFileFinder, registerFileInActiveProject } from '../../workspace/projectFile.js';
import { heuristicEdtBaseType, resolveEdtBaseType, isEnumName, resolveEdtEnumType, bridgeEdtBaseType } from '../smart/generateSmartTable.js';
import { getFieldControlMap } from '../../utils/fieldControlTypes.js';
import { normalizeD365Xml } from '../../utils/d365XmlNormalizer.js';
import {
  entityAddDataSource, entityRemoveField, entityAddFieldBindingError, entityAddField, isUnmappedEntityField, entityAddUnmappedField, entityAddRelation, entityRemoveRelation, modifyFieldOp, ENTITY_AND_FIELD_ZOD_PARAMS,
} from './dataEntityOps.js';
import { formStructureOp, FORM_STRUCTURE_ZOD_PARAMS } from './formStructureOps.js';
import { bridgeAddFormControl, pickAddControlType } from './referenceGroupControl.js';
import {
  describeFieldGroupRendering, describeUnrenderedFieldGroup, warnBaseFieldGroupUnrendered, baseObjectDefinesFieldGroup,
} from './fieldGroupRenderProbe.js';
import { resolveChildControlTypes } from './addControlChildren.js';
import {
  upsertFormExtensionControlProperty, resolveControlPropertyTarget,
} from '../../utils/formExtensionControlModifications.js';
import { enforceGrounding } from '../../utils/provenanceStore.js';
import { gateOnReferenceErrors } from './resolveReferences.js';
import {
  checkAddControlAgainstParentPattern,
  checkAddControlTabPairing,
  checkNewControlNamesAgainstBase,
  isFormPatternEnforceEnabled,
} from '../analysis/validateFormPattern.js';
import { gateAddControlUnderDataGroup } from './dataGroupGate.js';
import { validateEdtExtensionChange } from '../../utils/edtExtensionValidator.js';
import { upsertWrittenFileIntoIndex } from './inlineIndexUpsert.js';
import { applySecurityReferenceOperation, securityReferenceTypeRefusal } from './securityReferences.js';
import { verifyWrittenFile, renderWriteVerification, runInlineBpCheck, membershipOf, bridgeMessageNote, renderBatchEditHint, verifyFormElementOrder, readBackAfterModify } from './inlineWriteVerification.js';
import { lintXppSelect } from '../../utils/xppSelectLint.js';
import { scanXpp } from '../../utils/xppLexer.js';
import { validateWrittenXpp } from './inlineXppValidation.js';
import { createPhaseTimer } from '../../utils/phaseTimer.js';
import {
  getRequiredParams, renderOpSpec, OP_PARAM_ALIASES,
  findIgnoredParams, renderIgnoredParamsWarning, findMissingMutationParams,
  paramCorrectionCandidates, canonicalParamForAlias, D365FO_FILE_OP_SPECS,
} from '../specs/d365foFileOpSpecs.js';
import { isPublishedDefault } from '../specs/opSpecs.js';
import { applyOperationTags, modifyObjectTagsProperty, modifySecurityScalarProperty, securityLabelTextParams, securityPropertyRefusal, tagsOnlyResult } from './tagsApply.js';
import { lookupSymbolNocase } from '../../utils/symbolLookup.js';
import { isValidModuleReferenceName } from '../../metadata/modelDescriptor.js';
import { decodeXmlEntitiesFromXppSource } from '../../utils/xmlEscape.js';
import {
  findD365FileOnDisk, expectedD365FilePath, findModelDescriptorPath, moduleExistenceNote,
} from '../../utils/objectFileLookup.js';
import {
  crossModelWriteRefusal, standDownNotice, baseObjectOf, type ExistingExtension,
} from '../../utils/crossModelWriteGuard.js';
import { resolveAnchorModel, resolveModelDependency } from './writeAnchorGuard.js';
import { resolveOrCreateLabelRef, type AutoLabelTarget } from './createLabel.js';
import { isRawLabelText } from '../../utils/labelReference.js';
import { ignoreEdtRelationOnConstrainedFields } from './relationEdtIgnore.js';
import { readFileEol, withEol } from '../../utils/eolUtils.js';
import { methodScopedLines } from '../../utils/methodSourceSpans.js';
import { nextEnumValue } from '../../utils/axEnumProperties.js';
import { checkDeleteActionRelation } from './deleteActionRelation.js';
// The direct-XML writers moved to their own module; this file dispatches to them.
import {
  directXmlReplaceCode,
  directXmlModifyProperty, directXmlSetBpAccessProperty, directXmlSetEdtTableReference,directXmlSetRelationOnDelete,
  directXmlAddMenuItemToMenu,
  directXmlAddMenuItemToMenuExtension,
  directXmlAddSubmenu,
  viaXmlFallback,
  directXmlAddControl,
  coerceNoYesFlag,
  directXmlAddIndex,
  directXmlSetIndexValidTimeState, withRemovedFieldCleanup,
  directXmlClearEmptyProperty,
  directXmlClearRemovedIndexRoles,
  directXmlAddQueryRange,
  directXmlRemoveQueryRange,
  directXmlAddDataEntityExtensionField,
  DELETE_ACTION_TYPES,
  directXmlDeleteAction,
  directXmlRemoveControl,
  directXmlRenameControl,
  directXmlRemoveFieldFromFieldGroup,
  addBaseFormControl,
  addControlMovesExisting,
  directXmlAddEntryPoint,
  directXmlRemoveEntryPoint,
  directXmlRemoveDiagnosticSuppression,
  directXmlAddDiagnosticSuppression,
  directXmlAddModuleReference, directXmlInternalsVisibleTo,
  directXmlRemoveModuleReference,
  directXmlEnsureRelationProperties, directXmlModifyControlProperty, directXmlAddViewField, directXmlSetFormDataSourceInsertIfEmpty, directXmlModifyFormDataSourceProperty,
} from './directXmlWriters.js';
import { addMethodWithXmlFallback, removeMethodWithXmlFallback } from './methodXmlFallback.js';
import { addReportParameter, refreshReportDataset } from './reportDesignXml.js';
import { addReportColumn, fixReportLabelIds } from './reportRdlXml.js';


/**
 * Reject an X++ source payload that smuggles XML/CDATA structure.
 *
 * Method source written through the bridge is handed verbatim to the D365FO SDK
 * serializer, which wraps it in `<![CDATA[ … ]]>` and emits the surrounding
 * `<Method>…</Method>` markup itself. If the caller's source already contains
 * the CDATA terminator `]]>` or closing metadata tags, the serializer writes
 * them inside the CDATA block unchanged — producing structurally invalid XML:
 * a premature/doubled `]]>` and a stray `<Method>` that drops the enclosing
 * `</Method>` (exactly the corruption D365FO refuses to deserialize). The
 * direct-XML replace fallback has the same exposure: a literal string replace
 * that injects `]]>` into an existing CDATA block corrupts it too.
 *
 * This always means the AI passed a slice of the .xml file where clean X++ was
 * expected. Reject it here — before it reaches disk — with an actionable
 * message, rather than silently escaping and hiding the mistake.
 *
 * X++ legitimately uses `<`/`>` (generics, comparisons, doc comments), so we
 * only flag the CDATA terminator and the specific opening/closing metadata
 * tokens, never bare angle brackets.
 */
export function assertCleanXppSource(source: string | undefined, paramName: string): void {
  if (!source) return;

  if (source.includes(']]>')) {
    throw new Error(
      `⛔ ${paramName} contains the CDATA terminator "]]>" — that is XML, not clean X++ source.\n\n` +
      `Method source is wrapped in <![CDATA[ … ]]> by the metadata serializer, so a "]]>" inside it ` +
      `breaks the CDATA block and yields invalid XML (doubled "]]>" plus a dropped </Method>), which ` +
      `D365FO refuses to load.\n\n` +
      `Pass ONLY the X++ code — no <Source>, <![CDATA[, ]]> or </Method> markup. The tool adds the wrapping itself.`
    );
  }

  const structuralTag = source.match(/<\/(?:Source|Methods?)>|<Method>|<!\[CDATA\[/);
  if (structuralTag) {
    throw new Error(
      `⛔ ${paramName} contains the XML metadata token "${structuralTag[0]}" — that is XML, not clean X++ source.\n\n` +
      `You pasted a slice of the .xml file. Pass ONLY the X++ code — the tool emits the ` +
      `<Method>, <Source> and <![CDATA[ … ]]> wrapping itself.`
    );
  }
}

/** X++ source with comments and string-literal content blanked, so their braces
 *  and parens don't skew structural scans. Built on the shared lexer (maskXpp's
 *  scan): this used to be its own scanner that knew only double-quoted strings,
 *  so the '{' in strScan(message, '{4:', ...) opened a block and add-method
 *  merged every method after it into one. Unlike maskXpp, the `//` of a line
 *  comment is blanked too, so `public void a() // note` still ends in ')'.
 *  Same length as the source, so offsets address the original. */
function maskXppForStructure(s: string): string {
  const { masked, spans } = scanXpp(s);
  const out = masked.split('');
  for (const span of spans) {
    if (span.kind === 'line-comment') out[span.start] = out[span.start + 1] = ' ';
  }
  return out.join('');
}

/** Count top-level X++ method bodies: a `{` opened at brace-depth 0 immediately
 *  after a `)` (a method signature). Nested blocks (if/for/switch) are inside the
 *  body (depth > 0) and a class wrapper opens after an identifier, so neither is
 *  miscounted. */
export function countTopLevelMethodBodies(source: string): number {
  const cleaned = maskXppForStructure(source);
  let depth = 0;
  let count = 0;
  let prevSignificant = '';
  for (const ch of cleaned) {
    if (ch === '{') {
      if (depth === 0 && prevSignificant === ')') count++;
      depth++;
    } else if (ch === '}') {
      if (depth > 0) depth--;
    }
    if (!/\s/.test(ch)) prevSignificant = ch;
  }
  return count;
}

/** Split a source string containing one or more top-level X++ methods into the
 *  individual method sources (each including any leading doc comments / attributes
 *  and its full body). Mirrors countTopLevelMethodBodies' brace/comment/string
 *  handling. Used to let add-method accept several methods in one call and add them
 *  one <Method> at a time. */
export function splitTopLevelMethodBodies(source: string): string[] {
  const s = source;
  // Braces are read from the masked copy, the slices are cut from the original.
  const masked = maskXppForStructure(s);
  const methods: string[] = [];
  let depth = 0;
  let methodStart = -1;
  for (let i = 0; i < s.length; i++) {
    // Start a method slice at the first significant char (incl. leading /// doc
    // comments and [Attribute] blocks) after the previous method closed. Checked
    // on the original, where a comment is not blank.
    if (methodStart === -1 && !/\s/.test(s[i])) methodStart = i;

    const ch = masked[i];
    if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      if (depth > 0) depth--;
      if (depth === 0 && methodStart !== -1) {
        methods.push(s.slice(methodStart, i + 1).trim());
        methodStart = -1;
      }
    }
  }
  // Trailing brace-less content (e.g. an interface/abstract method declaration).
  if (methodStart !== -1) {
    const tail = s.slice(methodStart).trim();
    if (tail) methods.push(tail);
  }
  return methods.filter(Boolean);
}

/**
 * Reject an add-method payload that contains more than one method. Each add-method
 * call emits a single <Method>; passing two methods drops the second outside the
 * class scope and yields invalid X++ ("Unexpected token 'public' specified outside
 * the scope of any class or model element"). Splitting into separate calls is the fix.
 */
export function assertSingleMethodSource(source: string | undefined): void {
  if (!source) return;
  const count = countTopLevelMethodBodies(source);
  if (count > 1) {
    throw new Error(
      `⛔ add-method expects exactly ONE method, but ${count} method bodies were detected in the source.\n\n` +
      `Each add-method call adds a single <Method> element. Passing multiple methods puts all but ` +
      `the first OUTSIDE the class scope, producing invalid X++ ("Unexpected token 'public' specified ` +
      `outside the scope of any class or model element").\n\n` +
      `Add each method with its own add-method call — one method per call.`
    );
  }
}

/**
 * Derive the method name from a full X++ method source: the identifier immediately
 * before the first '(' of the signature, after stripping comments, strings and
 * attribute blocks (e.g. [ExtensionOf(...)]). Lets add-method callers omit methodName
 * when they already pass the complete source (e.g. "public static X find(...)").
 * Returns null when no signature can be found.
 */
export function extractMethodNameFromSource(source: string | undefined): string | null {
  if (!source) return null;
  const cleaned = maskXppForStructure(source).replace(/\[[^\]]*\]/g, ' ');
  const m = cleaned.match(/\b([A-Za-z_]\w*)\s*\(/);
  return m ? m[1] : null;
}

/**
 * Why the bridge path did not apply, in the caller's own words.
 *
 * The direct-XML fallbacks used to announce "bridge was unavailable" unconditionally,
 * which is the true reason in only one of the four ways the bridge path can decline:
 * it can also be a type outside BRIDGE_MODIFY_TYPES, an SDK that cannot reach the
 * member (form control overrides), or a thrown error. Reporting the wrong cause sent
 * agents off to restart a bridge that was healthy — and hid genuine outages behind a
 * green result, since the write still succeeded (see the #4 sweep finding: two calls
 * "fell back" while a third seconds later went through Update just fine).
 */
export function describeBridgeFallbackReason(
  bridge: { isReady?: boolean; metadataAvailable?: boolean } | undefined,
  objectType: string,
  operation: string,
  bridgeResult: { success: boolean; message: string } | null,
): string {
  if (!bridge?.isReady || !bridge.metadataAvailable) {
    return 'the bridge was unavailable';
  }
  if (!canBridgeModify(objectType, operation)) {
    return `the bridge does not support ${operation} for objectType="${objectType}"`;
  }
  if (bridgeResult && !bridgeResult.success) {
    return `the bridge was reachable but declined: ${bridgeResult.message}`;
  }
  return 'the bridge was reachable but did not handle this call';
}

/** File content, CRLF- and BOM-normalised, for matching caller-supplied X++ against. */
async function readForMatching(filePath: string): Promise<string | null> {
  try {
    return (await fs.readFile(filePath, 'utf-8')).replace(/^﻿/, '').replace(/\r\n/g, '\n');
  } catch {
    return null;
  }
}

/** 1-based line numbers at which `needle` occurs in `content`. */
function occurrenceLines(content: string, needle: string): number[] {
  const lines: number[] = [];
  let from = 0;
  for (;;) {
    const at = content.indexOf(needle, from);
    if (at === -1) return lines;
    lines.push(content.slice(0, at).split('\n').length);
    from = at + Math.max(needle.length, 1);
  }
}

/**
 * Refuse a replace-code that cannot mean what the caller intends.
 *
 * The bridge edits with .NET `String.Replace` (MetadataWriteService.ReplaceIn
 * Methods) — replace-ALL, no count, no echo. Two failure modes are decidable
 * from the file first: oldCode matching more than once, and an edit whose
 * newCode is already present and contains oldCode (oldCode="checkFailed",
 * newCode="this.checkFailed" over `this.checkFailed` yields
 * `this.this.checkFailed`).
 *
 * Returns null to proceed, `noop` when the file is already in the requested
 * state, `refuse` when the call is ambiguous.
 */
export interface ReplaceCodeVerdict {
  kind: 'noop' | 'refuse';
  message: string;
}

export function preflightReplaceCode(
  content: string,
  oldCode: string,
  newCode: string,
  methodName?: string,
): ReplaceCodeVerdict | null {
  const normOld = oldCode.replace(/\r\n/g, '\n');
  const normNew = newCode.replace(/\r\n/g, '\n');
  if (normOld.length === 0) return null;

  // Both the match count and the already-applied check look where the bridge acts: newCode
  // in ANOTHER method is not this edit being done, and must not turn it into a no-op.
  const inScope = (needle: string) => methodScopedLines(content, needle, methodName) ?? occurrenceLines(content, needle);
  const hits = inScope(normOld);
  const newHits = normNew.length > 0 ? inScope(normNew) : [];

  if (hits.length === 0) {
    // Not an error here — the bridge may still reach source this file-level view
    // cannot (form control overrides). But if the intended result is already
    // present, say THAT instead of letting "oldCode not found" imply the opposite.
    if (newHits.length > 0) {
      return {
        kind: 'noop',
        message:
          `Nothing to do — the file already contains newCode ` +
          `(line ${newHits[0]}), and oldCode is not present. ` +
          `This edit has already been applied; do not retry it.`,
      };
    }
    return null;
  }

  if (normNew.includes(normOld) && newHits.length > 0) {
    return {
      kind: 'noop',
      message:
        `Nothing to do — this edit is already applied, and repeating it would nest the text.\n` +
        `   oldCode  : ${JSON.stringify(normOld)}\n` +
        `   newCode  : ${JSON.stringify(normNew)}\n` +
        `newCode is already in the file at line ${newHits[0]}, and oldCode is a ` +
        `substring of it — so the ${hits.length} "match(es)" found ARE the newCode occurrence(s). ` +
        `Applying it would produce ${JSON.stringify(normNew.replace(normOld, normNew))}.\n` +
        `If you meant a different edit, pass a full-line oldCode with enough surrounding text to be unambiguous.`,
    };
  }

  if (hits.length > 1) {
    return {
      kind: 'refuse',
      message:
        `⛔ replace-code refused — oldCode matches ${hits.length} times (lines ${hits.join(', ')}).\n` +
        `The bridge replaces EVERY occurrence, so this would edit all ${hits.length} of them. ` +
        `Extend oldCode with surrounding lines until it identifies exactly one site` +
        (methodName ? ` inside ${methodName}.` : `, or scope the call with methodName="<method>".`),
    };
  }

  return null;
}

/**
 * The lines a write changed, with context, so seeing the result costs no
 * read_file round trip.
 */
export function renderChangedLines(before: string, after: string, context = 3): string {
  if (before === after) return '';
  const b = before.split('\n');
  const a = after.split('\n');

  let head = 0;
  while (head < b.length && head < a.length && b[head] === a[head]) head++;
  let tail = 0;
  while (
    tail < b.length - head &&
    tail < a.length - head &&
    b[b.length - 1 - tail] === a[a.length - 1 - tail]
  ) tail++;

  const from = Math.max(0, head - context);
  const to = Math.min(a.length, a.length - tail + context);
  const shown = a.slice(from, to)
    .map((line, i) => {
      const no = from + i + 1;
      const changed = no > head && no <= a.length - tail;
      return `${changed ? '›' : ' '} ${String(no).padStart(4)} | ${line}`;
    })
    .join('\n');

  return `\n\n**Result on disk** (› = changed):\n\`\`\`\n${shown}\n\`\`\``;
}

/**
 * Heuristic: does a bridge failure message indicate the C# provider could not
 * resolve the target object (vs. a genuine operation error like "index already
 * exists")? An unresolved object is the one failure worth a refresh+retry,
 * because an object created this session may not be in the provider's
 * startup-fixed metadata roots yet.
 */
export function isUnresolvedObjectError(message: string | undefined): boolean {
  if (!message) return false;
  // Content/operation failures that merely contain "not found" are NOT object
  // resolution and must not trigger the refresh+retry or the "could not resolve"
  // guidance: replace-code's "oldCode not found in <obj>.<method>", a missing
  // method/field/index, etc. The object was resolved — only the snippet/member wasn't.
  //
  // `control` / `data source` are in this list because the bridge's add-control
  // failure reads "Parent control 'X' not found in form 'Y'" — the form WAS read
  // successfully. Misclassifying it as unresolved produced the factually wrong
  // "the C# metadata bridge could not find '<form>' in its metadata model"
  // (corpus: 2026-07-21T18__L2-form-modify-controls__c262b19).
  if (/\b(oldcode|new ?code|code|snippet|method|field|index|relation|element|control|data ?source|value)\b[^.]*\bnot found/i.test(message)) {
    return false;
  }
  // Genuine object-resolution failures: a quoted object name "'X' not found",
  // or the explicit resolve/model phrases the bridge emits.
  return /'[^']+'\s+not found|could not resolve|does not exist|not in (the )?(metadata )?model|cannot determine model/i.test(message);
}

/**
 * Build the actionable "object could not be resolved" error for a modify
 * operation. When `bridgeReported` is supplied it is included verbatim so the
 * caller sees exactly what the C# bridge said rather than a generic guess.
 */
function unresolvedObjectError(
  operation: string,
  objectType: string,
  objectName: string,
  actualFilePath?: string,
  bridgeReported?: string,
): string {
  return (
    `Bridge operation '${operation}' could not resolve ${objectType} '${objectName}'.\n` +
    (bridgeReported ? `Bridge reported: ${bridgeReported}\n` : '') +
    `Most likely cause: the C# metadata bridge could not find '${objectName}' in its metadata model.\n` +
    `This is typical right after creating an object in the same session — the bridge's metadata ` +
    `roots are fixed at startup, so a file written this session may not be in its model.\n` +
    `Auto-refresh was already attempted once and still failed.\n\n` +
    // Deliberately NOT suggesting `d365fo_file(action="create", overwrite=true,
    // xmlContent=...)` here: rewriting a whole object from hand-authored XML is the
    // exact escape hatch that loses metadata the provider would have written, and it
    // is never the right remedy for a *modify* failure. Fix the resolution instead.
    `Try in order:\n` +
    `  1. update_symbol_index({ filePath: "<path to ${objectName}.xml>" })\n` +
    `  2. Check D365FO_CUSTOM_PACKAGES_PATH points to the correct metadata folder.\n` +
    `  3. Confirm ${objectName}.xml actually exists on disk.\n` +
    (actualFilePath ? `Resolved file path: ${actualFilePath}\n` : '') +
    `If none of these apply, the object may simply not exist or its name may be misspelled.`
  );
}

export const ModifyD365FileArgsSchema = z.object({
  objectType: z.enum([
    'class', 'table', 'form', 'enum', 'query', 'view', 'edt', 'data-entity', 'report',
    'table-extension', 'class-extension', 'form-extension', 'enum-extension', 'edt-extension',
    'data-entity-extension',
    'menu-item-display', 'menu-item-action', 'menu-item-output',
    'menu-item-display-extension', 'menu-item-action-extension', 'menu-item-output-extension',
    'menu', 'menu-extension',
    'security-privilege', 'security-duty', 'security-role', 'security-duty-extension', 'security-role-extension',
    'ignore-diagnostic-list',
    'model-descriptor',
  ]).describe('Type of D365FO object'),
  objectName: z.string().optional().describe(
    'Name of the object to modify. Optional when filePath is provided — it is then ' +
    'derived from the file basename (the bridge resolves objects by name, which the ' +
    'file path already determines).'
  ),
  operation: z.enum([
    'add-method', 'remove-method', 'replace-code',
    'add-field', 'modify-field', 'rename-field', 'replace-all-fields', 'remove-field',
    'add-index', 'remove-index',
    'add-full-text-index', 'remove-full-text-index',
    'add-table-mapping', 'remove-table-mapping',
    'add-relation', 'remove-relation',
    'add-delete-action', 'remove-delete-action',
    'add-field-group', 'remove-field-group', 'add-field-to-field-group', 'remove-field-from-field-group',
    'add-field-modification',
    'add-data-source',
    'modify-property',
    'add-control', 'remove-control', 'rename-control',
    'add-entry-point', 'remove-entry-point', 'add-duty', 'remove-duty', 'add-privilege', 'remove-privilege',
    'remove-diagnostic-suppression', 'add-diagnostic-suppression',
    'add-module-reference', 'remove-module-reference',
    'add-enum-value', 'modify-enum-value', 'remove-enum-value',
    'add-display-method', 'add-table-method', 'add-menu-item-to-menu', 'add-submenu', 'move-control', 'wrap-controls',
    'add-query-range', 'remove-query-range',
    'report-design',
  ]).describe(
    'Operation to perform. ' +
    'replace-code REQUIRES parameters: oldCode (exact code to find) + newCode (replacement). ' +
    'add-method REQUIRES: methodName + sourceCode. ' +
    'add-table-method: pass tableMethodType (find/exist/findByRecId/validateWrite/validateDelete/initValue) ' +
    '(+ tableKeyField for find/exist) to auto-generate the method, OR methodName + sourceCode for a custom one. ' +
    'add-display-method: pass methodName + displayMethodReturnEdt to auto-generate a stub, OR methodName + sourceCode. ' +
    'For form control override methods with replace-code, use methodName="ControlName.methodName" (e.g. "PostButton.clicked").'
  ),

  // For add-enum-value / modify-enum-value / remove-enum-value
  enumValueName: z.string().optional().describe(
    'Enum value name for add-enum-value / modify-enum-value / remove-enum-value. ' +
    'E.g. "Approved", "Pending", "Rejected". For modify-enum-value this is the EXISTING ' +
    'name used to locate the value — see enumValueNewName to rename it.'
  ),
  enumValueNewName: z.string().optional().describe(
    'modify-enum-value ONLY: renames the enum value (its Name/identifier) from ' +
    'enumValueName to this. Numeric value and label are unaffected unless ' +
    'enumValueInt/enumValueLabel are also given.'
  ),
  enumValueLabel: z.string().optional().describe(
    'Label reference for the enum value (e.g. "@MyModel:Approved"). ' +
    'Used with add-enum-value and modify-enum-value.'
  ),
  enumValueHelpText: z.string().optional().describe(
    'Help text reference for the enum value (e.g. "@MyModel:ApprovedHelp"). Optional.'
  ),
  enumValueInt: z.number().optional().describe(
    'Explicit integer value for the enum value. ' +
    'If omitted for add-enum-value, the next available value is assigned automatically. ' +
    'Use with modify-enum-value to change the integer value (rare — may break existing data).'
  ),
  enumValueCountryRegionCodes: z.string().optional().describe(
    'ISO country/region codes for the enum value, comma-separated (e.g. "CZ", "CZ,SK"). ' +
    'Used with add-enum-value to restrict the value to specific locales.'
  ),

  // For add-display-method
  displayMethodReturnEdt: z.string().optional().describe(
    'EDT or type name the display method returns, e.g. "Name", "AmountMST", "SalesStatus". ' +
    'Used with add-display-method to set the return type automatically.'
  ),

  // For add-table-method
  tableMethodType: z.enum(['find', 'exist', 'findByRecId', 'validateWrite', 'validateDelete', 'initValue']).optional().describe(
    'Standard table method pattern to generate. Used with add-table-method. ' +
    'find: returns a single record by key field. exist: returns true/false. ' +
    'findByRecId: returns record by RecId. validateWrite/validateDelete/initValue: standard overrides.'
  ),
  tableKeyField: z.string().optional().describe(
    'Name of the primary key field for find/exist patterns (e.g. "ItemId", "SalesId"). ' +
    'Used with add-table-method when tableMethodType is find or exist.'
  ),

  // For add-menu-item-to-menu
  menuItemToAdd: z.string().optional().describe(
    'Name of the menu item to add (e.g. "MyCustomForm"). Used with add-menu-item-to-menu.'
  ),
  menuItemToAddType: z.enum(['display', 'action', 'output']).optional().describe(
    'Type of menu item to add: display (form), action (class), output (report). ' +
    'Used with add-menu-item-to-menu. Defaults to display.'
  ),
  parentMenuElement: z.string().optional().describe(
    'Submenu the item or submenu goes under (plain name, e.g. "Inquiries"). Used with add-menu-item-to-menu ' +
    'and add-submenu; omit it for the top level.'
  ),
  submenuName: z.string().optional().describe('Name of the submenu to add. Used with add-submenu.'),
  submenuLabel: z.string().optional().describe('Label id of the new submenu (e.g. "@MyModel:Rentals"). Used with add-submenu.'),

  // For add-control (form-extension only)
  controlName: z.string().optional().describe(
    'Name of the new form control to add inside the form extension. ' +
    'e.g. "MyCustPriorityTier". Used as <Name> inside <FormControl>.'
  ),
  parentControl: z.string().optional().describe(
    'Name of the existing parent control/tab/group to insert into. ' +
    'e.g. "TabGeneral", "HeaderGroup", "TabPageSales". ' +
    'On objectType="form", pass "Design" to add the control at the TOP LEVEL of the form ' +
    'design (required for the first control on a form whose design is still empty). ' +
    'On objectType="form-extension" it becomes the <Parent> element of the ' +
    'AxFormExtensionControl wrapper.'
  ),
  controlDataSource: z.string().optional().describe(
    'Data source name for the new control binding (e.g. "CustTable"). ' +
    'Required when controlDataField is provided.'
  ),
  controlDataField: z.string().optional().describe(
    'Data field name for the new control binding (e.g. "MyCustPriorityTier"). ' +
    'The field must already exist in the table (extension) before adding the UI control.'
  ),
  controlType: z.string().optional().describe(
    'Form control type (default: String). Determines i:type and <Type> in the XML. ' +
    'Supported values: String, Integer, Real, CheckBox, ComboBox, Date, DateTime, Int64, Group, TabPage, Button, CommandButton, MenuFunctionButton, ReferenceGroup. ' +
    'Use CheckBox for NoYes/boolean fields. Use ComboBox for enum fields. ' +
    'If omitted the tool auto-picks based on the EDT base type if controlDataField is provided, and ReferenceGroup for a surrogate foreign key.'
  ),
  controlLabel: z.string().optional().describe(
    'Caption of the new control (add-control); Label, Text or Caption by type.'
  ),
  controlPattern: z.string().optional().describe(
    'Form pattern of a new Group or TabPage (add-control, form-extension), e.g. "FieldsFieldGroups". ' +
    'A TabPage defaults to FieldsFieldGroups 1.1, as the form designer writes it; "none" writes no pattern.'
  ),
  controlPatternVersion: z.string().optional().describe(
    'PatternVersion for controlPattern (add-control). Defaults to "1.1" for FieldsFieldGroups.'
  ),
  controlChildren: z.array(z.record(z.string(), z.any())).optional().describe(
    'add-control on a form-extension: controls to create INSIDE the new one, in the same write. Each entry takes ' +
    'controlName (required), controlType, controlDataSource, controlDataField, controlLabel, controlPattern, ' +
    'controlPatternVersion and its own controlChildren — e.g. a TabPage holding a Group holding the bound field.'
  ),
  newControlName: z.string().optional().describe(
    'rename-control: the new name of the control. controlName is the current one.'
  ),
  positionType: z.string().optional().describe(
    'Optional positioning: AfterItem (needs previousSibling) | Begin | End. Omit to append at the ' +
    'end of the parent. Other values are refused — these are the ones D365FO metadata carries.'
  ),
  previousSibling: z.string().optional().describe(
    'Name of the sibling control to position after. Implies positionType=AfterItem when that is omitted. ' +
    'On a control the file already defines, add-control MOVES it there.'
  ),
  baseFormName: z.string().optional().describe(
    'Base form name used for auto-resolving parentControl when the extension name does not contain it. ' +
    'E.g. if objectName="SalesOrder.MyExt" the base form is auto-detected as "SalesOrder". ' +
    'Pass this only when auto-detection fails (e.g. the extension has a non-standard name).'
  ),
  
  // For add-method
  methodName: z.string().optional().describe('Name of method to add/remove'),
  methodCode: z.string().optional().describe(
    'X++ code for the method — either the FULL source (access modifiers + return type + name + params + body) ' +
    'or just the method body. When the full source is provided (first real code line contains an access ' +
    'modifier and the method name followed by "("), it is used as-is. When only a body is provided, ' +
    'the signature is assembled from methodModifiers, methodReturnType, methodName, and methodParameters. ' +
    'Alias: sourceCode (preferred when passing a complete CoC skeleton or full method source).'
  ),
  sourceCode: z.string().optional().describe(
    'Alias for methodCode — pass the FULL X++ method source including access modifiers, return type, ' +
    'method name, parameters, attributes (e.g. [ExtensionOf(...)]), and body. ' +
    'This is the preferred parameter when passing a complete CoC skeleton. ' +
    'Either methodCode or sourceCode may be used; sourceCode takes precedence if both are supplied.'
  ),
  // For replace-code (REQUIRED for operation="replace-code" — do NOT use sourceCode for this)
  oldCode: z.string().optional().describe(
    'REQUIRED for replace-code. Exact existing X++ code snippet to find and replace. ' +
    'Must match the source text exactly (leading/trailing whitespace is trimmed for matching). ' +
    'If methodName is also provided the search is scoped to that method\'s Source block only. ' +
    'For form control override methods, use methodName="ControlName.methodName" (e.g. "PostButton.clicked").'
  ),
  newCode: z.string().optional().describe(
    'REQUIRED for replace-code. Replacement X++ code snippet. ' +
    'Replaces the first occurrence of oldCode in the target source block. ' +
    'Pass empty string "" to delete the matched oldCode snippet.'
  ),
  methodModifiers: z.string().optional().describe('Method modifiers (e.g., "public static")'),
  methodReturnType: z.string().optional().describe('Return type of method'),
  methodParameters: z.string().optional().describe('Method parameters (e.g., "str _param1, int _param2")'),  
  
  // For add-field / modify-field (tables)
  fieldName: z.string().optional().describe('Name of field to add/remove/modify/rename'),
  fieldNewName: z.string().optional().describe('New name for the field (required for rename-field operation)'),
  fieldType: z.string().optional().describe('EDT name for the field (for add-field: required — pass the EDT name, e.g. "InventQty", "WHSZoneId"). For modify-field: new EDT to set.'),
  fieldBaseType: z.string().optional().describe(
    'Base type that determines the XML element for add-field: String | Integer | Real | Date | DateTime | Int64 | GUID | Enum | Container. ' +
    'REQUIRED when fieldType is an EDT — pass the EDT base type so the correct AxTableFieldReal/AxTableFieldDate/… is used. ' +
    'Examples: fieldType="InventQty" fieldBaseType="Real"; fieldType="TransDate" fieldBaseType="Date"; fieldType="ItemId" fieldBaseType="String". ' +
    'Without this, all EDT fields default to AxTableFieldString which is WRONG for numeric/date types.'
  ),
  fieldMandatory: z.boolean().optional().describe('Is field mandatory'),
  fieldLabel: z.string().optional().describe('Field label'),
  fieldHelpText: z.string().optional().describe('Field help text (modify-field).'),
  fieldEnumType: z.string().optional().describe('Enum name for an enum-typed field. On add-field this replaces fieldType entirely — it writes AxTableFieldEnum + EnumType and needs no EDT. Also settable later with modify-field.'),
  fieldEnumValues: z.array(z.unknown()).optional().describe('add-field: values of the enum created when fieldEnumType does not exist (names or {name,label}).'),
  fieldStringSize: z.string().optional().describe('String size to set on the field (modify-field, for string-typed fields).'),
  ...ENTITY_AND_FIELD_ZOD_PARAMS, ...FORM_STRUCTURE_ZOD_PARAMS,
  fields: z.array(z.object({
    name: z.string(),
    edt: z.string().optional(),
    type: z.string().optional().describe('Base type for the XML element: String|Real|Integer|Date|DateTime|Int64|GUID|Enum. REQUIRED when edt is an EDT name — without it defaults to AxTableFieldString!'),
    mandatory: z.boolean().optional(),
    label: z.string().optional(),
  })).optional().describe(
    'Full list of fields for replace-all-fields operation. Each item: { name, edt?, type?, mandatory?, label? }. ' +
    'IMPORTANT: always pass type= the base type (String/Real/Integer/Date/DateTime/Int64/GUID) alongside edt= so the correct XML element is used. ' +
    'Example: { name: "TransQty", edt: "InventQty", type: "Real" }. ' +
    'All existing fields are replaced atomically.'
  ),

  // For add-index / remove-index (table, table-extension)
  indexName: z.string().optional().describe('Index name for add-index / remove-index.'),
  indexFields: z.array(z.object({
    fieldName: z.string(),
    direction: z.enum(['Asc', 'Desc']).optional(),
  })).optional().describe('Fields that make up the index. Required for add-index.'),
  // Accept the XML spelling too: the AxTable element value is No/Yes, so callers
  // naturally pass "Yes"/"No" and used to get a bare "expected boolean" (#27).
  indexAllowDuplicates: z.union([z.boolean(), z.string()]).optional().describe(
    'Whether index allows duplicates (default: false = unique). Accepts true/false or the XML spelling "Yes"/"No".'
  ),
  indexAlternateKey: z.union([z.boolean(), z.string()]).optional().describe(
    'Whether index is an alternate key. Accepts true/false or the XML spelling "Yes"/"No".'
  ),
  indexValidTimeStateKey: z.union([z.boolean(), z.string()]).optional().describe(
    'Mark the index as the valid-time-state key of a date-effective table (ValidTimeStateFieldType = Date/UtcDateTime). Accepts true/false or "Yes"/"No". Written into the XML — the bridge does not know it.'
  ),
  indexValidTimeStateMode: z.string().optional().describe(
    'Valid-time-state mode of that key: "Gap" or "NoGap". Written into the XML alongside indexValidTimeStateKey.'
  ),
  indexEnabled: z.union([z.boolean(), z.string()]).optional().describe(
    'Whether index is enabled (default: true). Accepts true/false or the XML spelling "Yes"/"No".'
  ),

  // For add-table-mapping / remove-table-mapping (table, table-extension).
  // <Mappings> records which AxMap the table takes part in — a different collection and a
  // different element type from <Relations>, so add-relation cannot express it.
  mapName: z.string().optional().describe('Name of the AxMap this table takes part in (add-table-mapping / remove-table-mapping).'),
  mappingTable: z.string().optional().describe('Mapped table name for add-table-mapping. Defaults to mapName.'),
  mappingConnections: z.array(z.object({
    mapField: z.string().describe('Field name on the MAP.'),
    mapFieldTo: z.string().describe('Field name on THIS table.'),
  })).optional().describe('Field pairings for add-table-mapping. Both sides are required per connection.'),

  // For add-relation / remove-relation (table, table-extension, data-entity)
  relationName: z.string().optional().describe('Relation name for add-relation / remove-relation.'),
  relatedTable: z.string().optional().describe('Name of the related (foreign key) table; on a data-entity the related ENTITY.'),
  relationConstraints: z.array(z.object({
    fieldName: z.string().describe('Local field name.'),
    relatedFieldName: z.string().describe('Field name in the related table.'),
  })).optional().describe('Field constraints for the relation (field = relatedField pairs).'),
  relationCardinality: z.string().optional().describe('Cardinality on local side: ZeroMore | ZeroOne | ExactlyOne (default: ZeroMore).'),
  relatedTableCardinality: z.string().optional().describe('Cardinality on related side: ZeroOne | ExactlyOne (default: ExactlyOne).'),
  relationshipType: z.string().optional().describe('Relationship type: Association | Composition | Aggregation | Link | Specialization (default: Association).'),
  relationOnDelete: z.string().optional().describe('OnDelete for add-relation: None | Restricted | Cascade | CascadeRestricted. On a relation that already exists (table or table-extension) it sets only OnDelete.'),

  // For add-delete-action / remove-delete-action (table)
  deleteActionTable: z.string().optional().describe(
    'Related table the delete action applies to (e.g. "SalesLine"). Defaults to deleteActionName.'
  ),
  deleteActionName: z.string().optional().describe(
    'Delete action name — conventionally the related table name. Required for both add- and remove-delete-action.'
  ),
  deleteActionType: z.enum(DELETE_ACTION_TYPES).optional().describe(
    'None | Restricted (default) | Cascade | CascadeRestricted.'
  ),
  deleteActionRelation: z.string().optional().describe(
    'Relation on this table the delete action follows. Without it xppbp reports ' +
    'BPUpgradeMetadataDeleteAction ("has no explicit relation set").'
  ),

  // For add-field-group / remove-field-group / add-field-to-field-group (table, table-extension)
  fieldGroupName: z.string().optional().describe('Field group name. For add-field-to-field-group in a table-extension: name of the group (new or existing base-table group).'),
  fieldGroupFields: z.array(z.string()).optional().describe('Initial field names for add-field-group. Can be empty — add fields later with add-field-to-field-group.'),
  fieldGroupLabel: z.string().optional().describe('Label for add-field-group (optional).'),
  extendBaseFieldGroup: z.boolean().optional().describe(
    'Only for table-extension add-field-to-field-group: when true, adds the field to <FieldGroupExtensions> ' +
    '(extending an existing base-table field group). When false/omitted, adds to <FieldGroups> (a new group defined in the extension).'
  ),

  // For remove-control (form, form-extension). controlName is shared with
  // add-control; removeSeparator is removal-only.
  removeSeparator: z.boolean().optional().describe(
    'remove-control: also delete the adjacent AxFormButtonSeparatorControl sibling (the one after the ' +
    'control, else the one before it). Removing a toolbar button usually orphans its separator.'
  ),

  // For add-entry-point / remove-entry-point (security-privilege). Deliberately NOT named
  // objectName/objectType: those two identify the PRIVILEGE being modified, and
  // reusing them for the entry point's target would make the call unreadable and
  // the args unroutable.
  entryPointName: z.string().optional().describe(
    'add-entry-point / remove-entry-point: <Name> of the AxSecurityEntryPointReference (conventionally ' +
    'equal to the menu item name; on add it DEFAULTS to entryPointObjectName).'
  ),
  entryPointObjectName: z.string().optional().describe(
    'add-entry-point (REQUIRED) / remove-entry-point: <ObjectName> of the entry point — the menu item or ' +
    'service operation it grants. On remove, use instead of entryPointName when the entry point was ' +
    'named differently from its target.'
  ),
  entryPointObjectType: z.string().optional().describe(
    'add-entry-point (REQUIRED) / remove-entry-point: <ObjectType> (EntryPointType) — MenuItemDisplay | ' +
    'MenuItemAction | MenuItemOutput | ServiceOperation | None. On remove, only needed to disambiguate ' +
    'the same ObjectName referenced through two entry-point types.'
  ),
  // Declared here because Zod STRIPS what it does not declare. This parameter was
  // in the op-spec, read by the dispatcher and honoured by the writer — and absent
  // from this schema, so `args.accessLevel` was always undefined and every entry
  // point add-entry-point ever wrote fell back to `?? 'view'`: Read only, under a
  // ✅, for a caller who asked for maintain. Caught live by eval case
  // L2-object-delete-and-entry-point-cleanup, 2026-08-23.
  accessLevel: z.string().optional().describe(
    'add-entry-point: permissions the <Grant> carries. "view"/"read" grant Read; "maintain" grants ' +
    'Correct+Create+Delete+Read+Update (plus Invoke on a ServiceOperation). Defaults to "view".'
  ),

  // For add-/remove-duty and add-/remove-privilege (security role, duty, their extensions).
  dutyName: z.string().optional().describe('add-duty / remove-duty: REQUIRED — the duty to reference, by AOT name.'),
  privilegeName: z.string().optional().describe('add-privilege / remove-privilege: REQUIRED — the privilege to reference, by AOT name.'),

  // For remove-diagnostic-suppression (ignore-diagnostic-list).
  diagnosticPath: z.string().optional().describe(
    'remove-diagnostic-suppression: exact <Path> of the <Diagnostic> to remove (e.g. "dynamics://Form/MyForm").'
  ),
  diagnosticMoniker: z.string().optional().describe(
    'remove-diagnostic-suppression: <Moniker> of the suppression to remove. Only needed when the same ' +
    'diagnosticPath carries more than one <Diagnostic>. add-diagnostic-suppression: REQUIRED — the BP ' +
    'moniker being suppressed (e.g. "BPErrorPrivilegeNotCoveredByDuty"), validated against the known catalog.'
  ),
  diagnosticElementType: z.string().optional().describe(
    'add-diagnostic-suppression: top-level AOT element type of the object the finding was raised against ' +
    '(e.g. "AxForm", "AxSecurityPrivilege") — used with diagnosticElementName to DERIVE diagnosticPath when ' +
    'it is not given. Ignored for sub-elements (a control, a field, a method, an enum value): those need ' +
    'diagnosticPath verbatim from the finding, since there is no way to derive a path that drills in.'
  ),
  diagnosticElementName: z.string().optional().describe(
    'add-diagnostic-suppression: name of the object the finding was raised against, paired with ' +
    'diagnosticElementType to derive diagnosticPath.'
  ),
  diagnosticJustification: z.string().optional().describe(
    'add-diagnostic-suppression: why this warning is being ignored. Omitting it writes an obvious TODO ' +
    'and a warning — a suppression with no reason is what a reviewer rejects.'
  ),
  diagnosticMessage: z.string().optional().describe(
    'add-diagnostic-suppression: the real message text from the BP-check finding, if known. Never invented ' +
    'when omitted — <Message> is simply left off, which is normal (57% of real entries have none).'
  ),
  diagnosticSeverity: z.enum(['Error', 'Warning']).optional().describe(
    'add-diagnostic-suppression: <Severity> of the diagnostic being suppressed. Default: Warning.'
  ),
  diagnosticItemSpecific: z.boolean().optional().describe(
    'add-diagnostic-suppression: emit the <ItemSpecific> block (rare — ~9% of real entries). Requires ' +
    'diagnosticElementName.'
  ),

  // For add-module-reference / remove-module-reference (model-descriptor).
  moduleReference: z.string().optional().describe(
    'add-module-reference / remove-module-reference: REQUIRED — the module (package) name to add to or ' +
    'remove from the descriptor\'s <ModuleReferences>, spelled exactly as its package folder is ' +
    '(e.g. "ApplicationSuite", "Ledger", or an ISV package name). Pass this OR internalsVisibleTo.'
  ),
  internalsVisibleTo: z.string().optional(), // add-/remove-module-reference: a model for <InternalsVisibleTo>
  // For add-field-modification (table-extension only)
  // uses fieldName, fieldLabel, fieldMandatory (already defined above)

  // For add-data-source (form-extension) and add/remove-query-range (data-entity)
  dataSourceName: z.string().optional().describe(
    'Data source name. ' +
    'add-data-source: reference name for the new form-extension data source (e.g. "MyTable_1"). ' +
    'add/remove-query-range: <Name> of the data source inside ViewMetadata — the root one ' +
    '(usually the primary table) or a joined one; each keeps its own <Ranges>.'
  ),
  dataSourceTable: z.string().optional().describe('Base table name for add-data-source (e.g. "MyTable").'),
  rangeField: z.string().optional().describe(
    'add-query-range: field name to filter on (e.g. "IsActive"). Becomes <Field> in the range object.'
  ),
  rangeName: z.string().optional().describe(
    'add/remove-query-range: name of the range object (<Name>). add-query-range defaults it to ' +
    'rangeField; matched only against ranges of the SAME data source.'
  ),
  rangeValue: z.string().optional().describe(
    'add-query-range: filter value, REQUIRED (e.g. "1" for NoYes, "Sales" for an enum, "1..99" for an ' +
    'interval). Pass the two characters "" for the empty-string filter — a range with no value at all ' +
    'filters nothing and is not a shape D365FO ships.'
  ),
  // ── report-design ─────────────────────────────────────────────────────────
  // Declared here so a strict MCP client can send them: these are top-level keys,
  // and an undeclared one is dropped before it reaches the handler.
  reportAction: z.enum(['refresh-dataset', 'add-parameter', 'fix-labels', 'add-column']).optional().describe(
    'report-design: "refresh-dataset" copies temp table fields into the dataset (needs tableName); ' +
    '"add-parameter" declares and binds one (needs parameterName); "fix-labels" rewrites bare @label ids ' +
    'in RDL textboxes to =Labels!; "add-column" appends a dataset field (fieldName) to the tablix. The ' +
    'RDL ones validate before writing and refuse designs they do not recognise.'
  ),
  tableName: z.string().optional().describe(
    'report-design(refresh-dataset): the temp table whose fields the dataset should carry. Read off ' +
    'disk, so it must exist; only MISSING fields are added, never rewritten or removed.'
  ),
  datasetName: z.string().optional().describe(
    'report-design: which dataset to act on. Optional when the report has exactly one — required when ' +
    'it has several, because guessing puts the field on the wrong dataset.'
  ),
  parameterName: z.string().optional().describe(
    'report-design(add-parameter): the parameter to declare and bind.'
  ),
  parameterDataType: z.string().optional().describe(
    'report-design(add-parameter): .NET type name, default System.String. The vocabulary shipped ' +
    'reports use is System.String / System.Boolean / System.DateTime / System.Int32 / System.Int64.'
  ),
  parameterHidden: z.boolean().optional().describe(
    'report-design(add-parameter): true writes <UserVisibility>Hidden</UserVisibility>. Leave it off ' +
    'for a VISIBLE parameter — there is no "Visible" value in any of the 8,977 shipped parameters, a ' +
    'visible one omits the element, and an unknown value is dropped silently.'
  ),
  promptString: z.string().optional().describe(
    'report-design(add-parameter): the dialog caption. Pass a LABEL id ("@MyModel:FromDate") — it is ' +
    'user-visible text in metadata, which no BP rule checks.'
  ),
  joinSource: z.string().optional().describe(
    'Optional name of an existing data source on the form to join the new data source to (add-data-source).'
  ),
  linkType: z.string().optional().describe(
    'Optional join/link type when joinSource is set (add-data-source): InnerJoin | OuterJoin | ExistJoin | NotExistJoin | Delayed | Active | Passive.'
  ),
  insertIfEmpty: z.boolean().optional().describe(
    'add-data-source on a form/form-extension: false writes <InsertIfEmpty>No</InsertIfEmpty> (no empty record is created when the data source has none). Omitted = platform default (Yes).'
  ),

  // For add-field on data-entity-extension: the mapped field's source binding.
  // fieldName (already defined above) is the entity-facing field name.
  dataField: z.string().optional().describe(
    'Source table field name for add-field on a data-entity-extension (e.g. "MyField"). Required alongside dataSource.'
  ),
  dataSource: z.string().optional().describe(
    'Source data-source/table name on the entity for add-field on a data-entity-extension (e.g. "MyTable"). Required alongside dataField.'
  ),

  // For modify-property
  propertyPath: z.string().optional().describe(
    'Property name to set. ' +
    'For tables (AxTable): TableGroup, TitleField1, TitleField2, TableType (TempDB/RegularTable/InMemory), ' +
    'CacheLookup, ClusteredIndex, PrimaryIndex, SaveDataPerCompany, Label, HelpText, Extends, SystemTable, ' +
    'OperationalDomain, SubscriberAccessLevel (also on menu items; values in the modify-property op-spec). ' +
    'For table-extensions (AxTableExtension): properties are stored inside <PropertyModifications> as ' +
    '<AxPropertyModification> entries. Supported: Label, HelpText, TableGroup, CacheLookup, TitleField1, TitleField2, ' +
    'ClusteredIndex, PrimaryIndex, SaveDataPerCompany, TableType, SystemTable, ' +
    'ModifiedDateTime (Yes/No), CreatedDateTime (Yes/No), ModifiedBy (Yes/No), CreatedBy (Yes/No), ' +
    'CountryRegionCodes (comma-separated, e.g. "CZ,SK"). ' +
    'For EDTs: Extends, StringSize, Label, HelpText, ReferenceTable, ReferenceField. ' +
    'For classes: Extends, Abstract, Final, Label. ' +
    'For nested properties use dot notation, e.g. "Fields.AxTableField.Name" (rare). ' +
    'Examples: propertyPath="TableGroup" propertyValue="Group"; propertyPath="TitleField1" propertyValue="ItemId"; ' +
    'propertyPath="TableType" propertyValue="TempDB"; propertyPath="Extends" propertyValue="WHSZoneId"; ' +
    'propertyPath="ModifiedDateTime" propertyValue="Yes" (table-extension); ' +
    'propertyPath="CountryRegionCodes" propertyValue="CZ,SK" (table-extension)'
  ),
  propertyValue: z.string().optional().describe('New property value'),

  // Tags (free-text label): tools/write/tagsApply.ts, d365fo_file op-spec "tags"
  tags: z.union([z.string(), z.array(z.string())]).optional().describe('<Tags> for the element an add-* adds or modify-field / modify-enum-value edits; "" = none. Else D365FO_DEFAULT_TAG applies to an add-*.'),
  tagsMode: z.enum(['replace', 'add', 'remove']).optional().describe('With an explicit tags / propertyPath="Tags".'),

  // Options
  autoCorrect: z.boolean().optional().default(true).describe(
    'Apply a correction the server has already fully determined (exactly one valid reading, derivable ' +
    'from state the server holds) instead of failing the call — reported as a "Note:" line in the result. ' +
    'Set false for strict behaviour: every such case becomes an error again (eval harness / deterministic callers).'
  ),
  createBackup: z.boolean().optional().default(false).describe('Create a .bak backup of the file before modifying it (default: false). Changes can also be reverted with d365fo_file(action="undo") (git checkout) without a backup. When the file is NOT inside a git repository, a backup is created automatically even with false, since that undo would not work there.'),
  modelName: z.string().optional().describe('Model name (auto-detected if not provided). Pass this if the file was just created and is not yet indexed.'),
  packageName: z.string().optional().describe('Package name. Auto-resolved if omitted.'),
  packagePath: z.string().optional().describe(
    'Root packages path to search when the object lives outside the default PackagesLocalDirectory ' +
    '(e.g. a repo metadata checkout like "K:\\\\repos\\\\…\\\\metadata"). Used to locate the file for ' +
    'backup and the direct-XML fallback. NOTE: bridge-backed operations (add-method, add-field, etc.) ' +
    'resolve objects via the C# bridge, which is configured with fixed roots at startup — if the model ' +
    'is not under the bridge\'s roots, set context.customPackagesPath / D365FO_CUSTOM_PACKAGES_PATH so ' +
    'the bridge picks it up, or pass an explicit filePath.'
  ),
  workspacePath: z.string().optional().describe('Path to workspace for finding file'),
  filePath: z.string().optional().describe(
    'Absolute path to the XML file. Use this when the object was just created and the path is already known ' +
    '(e.g. from d365fo_file(action="create") output). Bypasses symbol DB lookup entirely.'
  ),
  // Defaulted TRUE to match the wire schema, which advertises
  // `addToProject: { default: true }` for the whole d365fo_file tool and tells
  // the caller to "keep the default". This defaulted false, so an agent that
  // followed that instruction — by omitting the parameter — silently got the
  // opposite. Editing an existing object that was on disk but absent from the
  // .rnrproj therefore never registered it, no matter how many times it was
  // edited. Registration is idempotent (ProjectFileManager skips an entry that
  // is already there) and targets the ACTIVE project: an element may be
  // referenced by several projects of a model, and the one being edited in has
  // to contain it.
  addToProject: z.boolean().optional().default(true).describe(
    'Add the modified file to the active .rnrproj when it is not already listed there. ' +
    'Keep the default — a project that does not contain the object cannot build or hand over the change. ' +
    'Set false to skip. Requires projectPath or solutionPath (explicit or via .mcp.json).'
  ),
  projectPath: z.string().optional().describe(
    'Path to .rnrproj file. Required for addToProject to work. Auto-detected from .mcp.json if omitted.'
  ),
  solutionPath: z.string().optional().describe(
    'Path to VS solution directory. Used to find .rnrproj when projectPath is not given.'
  ),
  groundingToken: z.string().optional().describe(
    'Provenance token returned by prepare(mode="change"). Proves the change was grounded in the indexed codebase. ' +
    'Required for *-extension objectTypes when GROUNDING_ENFORCE=true on the server.'
  ),

  // INTERNAL — set by runModifyBatch, absent from the published wire schema.
  //
  // Each entry of operations[] runs as its own modify call, so an operation
  // cannot see the ones travelling with it. That is fine for the writes, which
  // are independent, and wrong for the advisory notes, which are about the task:
  // add-field told the caller "send the group entry in the SAME call next time"
  // in a call that already contained the group entry. Advice that fires when it
  // has already been followed is how a response teaches an agent to stop reading
  // its warnings.
  peerOperations: z.array(z.string()).optional().describe(
    'Internal: the operation names travelling in the same operations[] batch.'
  ),

  // INTERNAL — set by runModifyBatch, absent from the published wire schema.
  //
  // The decisions only the BATCH can make. peerOperations says WHAT else travels
  // in the call; this says what this entry should therefore print. A batch adding
  // three fields repeated the identical 350-char BPErrorTableFieldNotInFieldGroup
  // paragraph three times, because an entry can only ever see itself.
  batchAdvice: z.object({
    suppressFieldGroupNote: z.boolean().optional(),
    fieldGroupNoteFields: z.array(z.string()).optional(),
  }).optional().describe('Internal: batch-level rendering decisions.'),
});

// ── Argument normalisation (pre-validation) ───────────────────────────
//
// Everything here runs on the RAW arguments, before the schema above sees them,
// and exists for one measured reason: a call the server can read in exactly one
// way must not cost a round trip. Every retry re-bills the whole cached context
// and drags the ~3,000-char parameter spec into it permanently.
//
// Each transformation is derived from the schema itself or from the op-spec's
// own alias/suggestion tables — never hard-coded per operation — so a new
// parameter is covered the day it is declared, and the key written is by
// construction the key the writer below reads.

/** Peel ZodOptional/ZodDefault/… wrappers off to the schema carrying the type. */
function unwrapZodType(schema: any): any {
  let inner = schema;
  while (inner?.def?.innerType) inner = inner.def.innerType;
  return inner;
}

/** Memoised: schema introspection is pure and the schema is a module constant. */
const arrayElementKeyCache = new Map<string, string | null>();

/**
 * The ONE required key of an array parameter's object element, or null.
 *
 * `indexFields` is declared as `[{ fieldName, direction? }]`, so `["ProbeId"]`
 * has exactly one sensible reading and the server already knows it — yet it
 * answered `indexFields.0: Invalid input: expected object, received string`
 * (reproduced live against the VM, as was the same failure on `fields`).
 *
 * TWO required keys means there is NO single reading: `relationConstraints`
 * ({fieldName, relatedFieldName}) and `mappingConnections` ({mapField,
 * mapFieldTo}) are deliberately left to error. Half a constraint is worse than a
 * refused call — the C# side writes the missing half as null, and it compiles.
 *
 * Read off the args schema rather than a per-operation table so the key produced
 * is the key the writer downstream reads. That is not hypothetical: a bridge
 * contract once read {type, edt} while the tool wrote {fieldType,
 * extendedDataType}, and the fields vanished under a ✅.
 */
function arrayElementSoleRequiredKey(param: string): string | null {
  const cached = arrayElementKeyCache.get(param);
  if (cached !== undefined) return cached;

  let answer: string | null = null;
  const field = (ModifyD365FileArgsSchema.shape as Record<string, any>)[param];
  const arr = unwrapZodType(field);
  if (arr?.def?.type === 'array') {
    const element = unwrapZodType(arr.def.element);
    if (element?.def?.type === 'object' && element.shape) {
      const required = Object.entries(element.shape as Record<string, any>)
        .filter(([, member]) => member?.safeParse?.(undefined).success !== true)
        .map(([name]) => name);
      if (required.length === 1) answer = required[0];
    }
  }
  arrayElementKeyCache.set(param, answer);
  return answer;
}

/**
 * Array parameters where a bare NAME IS THE WHOLE ENTRY, so reading `["A"]` as
 * `[{ key: "A" }]` loses nothing.
 *
 * Positive and explicit, because the generic "sole required key" test is not a
 * safety test. `fields` passes it — `{ name, edt?, type?, mandatory?, label? }`
 * — and must NOT be coerced: its only operation is `replace-all-fields`, which
 * the op spec calls an atomic rewrite of every field, and a name-only entry is
 * documented as incomplete by the schema itself ("REQUIRED when edt is an EDT
 * name - without it defaults to AxTableFieldString!"). So
 * `replace-all-fields {fields:["CustAccount","Amount"]}` would turn a refusal
 * into a table that has lost every field, EDT, label and mandatory flag, and
 * report it with a green tick. A field list sent as names has no single valid
 * reading, so it keeps erroring with the contract.
 */
const NAME_IS_THE_WHOLE_ENTRY = new Set(['indexFields']);

/** `["A","B"]` -> `[{ key: "A" }, { key: "B" }]`; the same array back when nothing applies. */
function coerceArrayElements(param: string, value: unknown): unknown {
  if (!NAME_IS_THE_WHOLE_ENTRY.has(param)) return value;
  if (!Array.isArray(value) || !value.some(v => typeof v === 'string')) return value;
  const key = arrayElementSoleRequiredKey(param);
  if (!key) return value;
  return value.map(v => (typeof v === 'string' ? { [key]: v } : v));
}

/** Would this value survive validation as `param`? Guards every rename below. */
function fitsParamSchema(param: string, value: unknown): boolean {
  const field = (ModifyD365FileArgsSchema.shape as Record<string, any>)[param];
  return field ? field.safeParse(value).success === true : false;
}

/**
 * The one parameter an unrecognised key can be corrected to, or undefined.
 *
 * Unambiguous means either a single candidate, or a single REQUIRED candidate
 * among several — `name` on add-field matches both `fieldName` and
 * `fieldGroupName`, and only one of those is the parameter the operation cannot
 * run without. On add-field-to-field-group BOTH are required, so `name` stays
 * ambiguous there and the call keeps returning the full spec, which is correct.
 */
function soleCorrectionCandidate(operation: string, key: string): string | undefined {
  const candidates = paramCorrectionCandidates(operation, key);
  if (candidates.length === 1) return candidates[0];
  const required = D365FO_FILE_OP_SPECS[operation]?.required ?? [];
  const requiredCandidates = candidates.filter(c => required.includes(c));
  return requiredCandidates.length === 1 ? requiredCandidates[0] : undefined;
}

export interface ModifyArgNormalization {
  /** Arguments to validate, with aliases resolved and corrections applied. */
  args: Record<string, unknown>;
  /** Corrections to report as "Note:" lines in the successful result. */
  notes: string[];
}

/**
 * Resolve aliases and apply the corrections the server has already computed.
 *
 * Order matters and is not arbitrary: a key is renamed to the parameter it means
 * BEFORE its value is reshaped, because the target parameter is what decides the
 * shape — `add-field-group {fields:["A","B"]}` becomes `fieldGroupFields`
 * (array of string, nothing to reshape), while `add-index {indexFields:["A"]}`
 * keeps its name and gains the objects.
 *
 * autoCorrect=false keeps every correction off, so the eval harness and
 * deterministic callers see exactly the errors they see today. Alias resolution
 * is NOT a correction — it is the published contract (OP_PARAM_ALIASES, rendered
 * in every op spec) — so it applies either way and is not reported.
 */
export function normalizeModifyArgs(raw: Record<string, unknown>): ModifyArgNormalization {
  const operation = typeof raw.operation === 'string' ? raw.operation : '';
  const args: Record<string, unknown> = { ...raw };
  const notes: string[] = [];
  if (!D365FO_FILE_OP_SPECS[operation]) return { args, notes };

  const schemaKeys = ModifyD365FileArgsSchema.shape as Record<string, unknown>;

  // 1. Documented alias -> canonical spelling. A key the schema declares itself is
  //    never treated as an alias (methodCode is both an alias of sourceCode and a
  //    real parameter with its own precedence rule).
  for (const key of Object.keys(args)) {
    if (args[key] === undefined || key in schemaKeys) continue;
    const canonical = canonicalParamForAlias(operation, key);
    if (!canonical || args[canonical] !== undefined) continue;
    args[canonical] = args[key];
    delete args[key];
  }

  const autoCorrect = args.autoCorrect !== false;
  if (!autoCorrect) return { args, notes };

  // 2. The "did you mean" the server already computes, applied instead of
  //    printed. Live: add-field {name:"Note2", edt:"Notes"} answered
  //    "name: IGNORED … did you mean 'fieldName'?" and wrote nothing at all.
  const providedKeys = () => Object.keys(args).filter(k => args[k] !== undefined);
  for (const ignored of findIgnoredParams(operation, providedKeys())) {
    if (ignored.reason === 'not-honoured') continue;
    const target = soleCorrectionCandidate(operation, ignored.name);
    // Only when the target is free: a caller who sent BOTH spellings meant
    // something by it, and silently overwriting one with the other is a guess.
    if (!target || args[target] !== undefined) continue;
    const value = coerceArrayElements(target, args[ignored.name]);
    // A key wrong in NAME and in SHAPE is not one reading — let it error with the
    // full spec, which is the answer that call actually needs.
    if (!fitsParamSchema(target, value)) continue;
    args[target] = value;
    delete args[ignored.name];
    notes.push(
      `'${ignored.name}' is not a parameter of '${operation}' — applied as '${target}', ` +
      `its only candidate here.`,
    );
  }

  // 3. Array-of-object parameters sent as a plain list of names.
  for (const key of Object.keys(args)) {
    const coerced = coerceArrayElements(key, args[key]);
    if (coerced === args[key]) continue;
    args[key] = coerced;
    notes.push(
      `${key} was sent as a list of names — read as ` +
      `[{ ${arrayElementSoleRequiredKey(key)}: … }], the shape ${key} declares.`,
    );
  }

  return { args, notes };
}

/**
 * What the caller needs to know about a write that has already been reported.
 *
 * runModifyBatch uses it to do the per-FILE work once for the whole batch
 * instead of once per operation — see the trailer suppression at the end of this
 * function. Mirrors CreateOutcome, which exists for the same reason.
 */
export interface ModifyOutcome {
  /** Absolute path of the file the operation wrote. */
  filePath?: string;
  /** Identity AFTER name resolution, for the shared verification. */
  objectType?: string;
  objectName?: string;
  modelName?: string;
  /**
   * The extension this modify names does not exist yet, its BASE object does,
   * and creating it is the one action that turns the call into a success.
   *
   * Reported rather than performed: createD365File must not be imported here
   * (layer direction is pinned by tests/utils/layering.test.ts, because the two
   * largest files in the codebase importing each other is what made four
   * read-only tools load the write path), and the dispatcher in d365foFile.ts
   * already composes create -> operations[]. Going through the ordinary create
   * path is the point — path containment, prefixing, .rnrproj registration, the
   * model guards and the direct-XML fallbacks all still apply.
   */
  createExtensionFirst?: { objectType: string; objectName: string };
  /**
   * Set by the dispatcher once it has created that extension. An atomic batch restores
   * a file to its bytes before the batch's first write to it, which for a file this
   * call created is the empty extension, not "nothing": the rollback has to say so.
   */
  createdExtension?: { objectType: string; objectName: string; filePath: string };
  /**
   * The bridge declined this operation and wrote nothing (an element of that
   * name is already there). The call did not fail, so it is not counted as a
   * failure — but it must not be counted as applied either, which is what
   * "3/3 operation(s) applied" did for three writes that never landed.
   */
  skipped?: boolean;
  /** Set by an atomic operations[] batch: capture the target's bytes before the write. */
  captureOriginal?: boolean;
  /** The target's raw bytes before this operation (null: unreadable), when captureOriginal. */
  originalBytes?: Buffer | null;
}

export async function modifyD365FileTool(
  request: CallToolRequest,
  context: XppServerContext,
  outcome?: ModifyOutcome,
) {
  const backup: BackupSlot = {};
  const result = await runModify(request, context, outcome, backup);
  // Every path that returns before the success response — a refusal, a bridge
  // error, a throw — lands here with the backup still pending.
  if (backup.pending && !backup.settled) {
    const note = await settleFailedModification(backup.pending);
    const first = result.content[0];
    if (note && first?.type === 'text') first.text += note;
  }
  return result;
}

async function runModify(
  request: CallToolRequest,
  context: XppServerContext,
  outcome: ModifyOutcome | undefined,
  backup: BackupSlot,
) {
  const timer = createPhaseTimer();
  try {
    // Aliases resolved and single-reading corrections applied BEFORE validation:
    // every one of these used to be a hard error whose only content was the
    // 3,000-char spec of the operation the caller had already named.
    const normalized = normalizeModifyArgs((request.params.arguments ?? {}) as Record<string, unknown>);
    const args = ModifyD365FileArgsSchema.parse(normalized.args);

    // ── Silent-parameter-drop guard (corpus cluster #35, #6) ─────────────────
    // The published schema advertises a free-form `params` object and the Zod
    // schema STRIPS unknown keys, so a misspelled or misplaced parameter used to
    // disappear without a trace while the op still answered "✅ … modified".
    // Account for every key: either the operation consumes it, or the caller is
    // told it was dropped. Measured on the NORMALISED keys, so a key that has
    // just been corrected is not also reported as ignored.
    const rawArgs = normalized.args;
    const providedKeys = Object.keys(rawArgs).filter(k => rawArgs[k] !== undefined && !isPublishedDefault(k, rawArgs[k]));
    const ignoredParams = findIgnoredParams(String(args.operation), providedKeys);
    const ignoredParamsWarning = renderIgnoredParamsWarning(String(args.operation), ignoredParams);

    // A call that carries none of the params that would mutate anything must not
    // report success: `modify-field {fieldName, mandatory:true}` (wrong key —
    // it is fieldMandatory) wrote nothing and still answered
    // "✅ Field 'Description' modified via IMetaTableProvider.Update".
    const missingMutation = findMissingMutationParams(String(args.operation), providedKeys);
    if (missingMutation.length > 0) {
      return {
        content: [{
          type: 'text',
          text:
            `❌ '${args.operation}' was called with no parameter that changes anything — nothing would be written.\n` +
            `Pass at least one of: ${missingMutation.join(', ')}.\n` +
            (ignoredParamsWarning ? `\n${ignoredParamsWarning}\n` : '') +
            `\n${renderOpSpec(String(args.operation))}`,
        }],
        isError: true,
      };
    }

    // Decode XML entities in X++ payloads. An AI that copied entity-encoded code (an
    // SSRS <Text> block, or escaped doc comments like "/// &lt;summary&gt;") sends
    // &lt;/&gt;/&amp;/&quot;/&apos;. Real X++ round-trips unchanged: a doc comment's
    // P&amp;L and markup in string literals stay as written (see utils/xmlEscape.ts).
    if (args.sourceCode) args.sourceCode = decodeXmlEntitiesFromXppSource(args.sourceCode);
    if ((args as any).methodCode) (args as any).methodCode = decodeXmlEntitiesFromXppSource((args as any).methodCode);
    if (args.newCode) args.newCode = decodeXmlEntitiesFromXppSource(args.newCode);
    if (args.oldCode) args.oldCode = decodeXmlEntitiesFromXppSource(args.oldCode);

    // objectName is optional when filePath is given — derive it from the file
    // basename using path.win32.basename (handles Windows backslash paths on
    // all platforms — path.posix.basename treats '\\' as a regular character).
    if (!args.objectName) {
      if (args.filePath) {
        (args as any).objectName = path.win32.basename(args.filePath, '.xml');
      } else if (args.objectType === 'model-descriptor') {
        // A descriptor has no name of its own — the file is <Model>.xml, so the
        // model IS the object name. Requiring it to be repeated as objectName
        // would be the only place in this tool where the caller spells one value
        // twice, and getting them to disagree is a refusal, not a write.
        (args as any).objectName =
          (args.modelName && args.modelName !== 'any' ? args.modelName : null)
          || getConfigManager().getModelName()
          || undefined;
      }
      if (!(args as any).objectName) {
        return {
          content: [{
            type: 'text',
            text: "❌ Provide 'objectName' — or 'filePath', from which the object name is derived.",
          }],
          isError: true,
        };
      }
    }

    const securityRefusal = securityReferenceTypeRefusal(String(args.operation), args.objectType);
    if (securityRefusal) return { content: [{ type: 'text', text: securityRefusal }], isError: true };

    // Grounding enforcement: modifying an extension changes the behaviour of an
    // existing base object — when GROUNDING_ENFORCE=true the model must prove
    // (via prepare_change) that it inspected the real object first.
    //
    // objectType="model-descriptor" is DELIBERATELY not gated, the same way
    // ignore-diagnostic-list is not. Grounding asks the agent to prove it read a
    // base object before changing that object's behaviour, and `prepare` has no
    // mode that produces a token for a descriptor — there is no base object, no
    // signature and no CoC eligibility to inspect. Gating it would make every
    // descriptor edit unreachable under GROUNDING_ENFORCE=true, which is exactly
    // the hand-edited-XML hole this operation closes. What DOES gate it is the
    // containment + cross-model guard below: only the active model's own
    // descriptor is writable.
    if (args.objectType.endsWith('-extension')) {
      const groundingError = enforceGrounding(
        args.groundingToken,
        `d365fo_file(action="modify", objectType="${args.objectType}", objectName="${args.objectName}", operation="${args.operation}")`,
        args.objectName,
      );
      if (groundingError) return groundingError;
    }

    // Semantic reference gate: when GROUNDING_ENFORCE=true, every identifier in
    // X++ source about to be written must be proven against the symbol index.
    const xppToWrite = args.sourceCode ?? args.methodCode ?? args.newCode;
    const referenceError = gateOnReferenceErrors(
      xppToWrite,
      context.symbolIndex,
      `d365fo_file(action="modify", objectType="${args.objectType}", objectName="${args.objectName}", operation="${args.operation}")`,
    );
    if (referenceError) return referenceError;

    // CDATA-corruption guard: any X++ payload that will be CDATA-wrapped by the
    // serializer (add-method's source) or spliced into an existing CDATA block
    // (replace-code's newCode) must be clean X++ — never a slice of .xml markup.
    // A "]]>" or stray <Method>/<Source> in the payload otherwise survives into
    // the file and produces the invalid doubled-"]]>" / dropped-</Method> shape.
    assertCleanXppSource(args.sourceCode, 'sourceCode');
    assertCleanXppSource((args as any).methodCode, 'methodCode');
    assertCleanXppSource(args.newCode, 'newCode');

    // add-method emits exactly one <Method>; reject a payload carrying multiple
    // methods (the extras would land outside the class → invalid X++). Only for the
    // method-adding operations — replace-code's newCode is a snippet, not a method.
    if (['add-method', 'add-display-method', 'add-table-method'].includes(args.operation)) {
      const methodSrc = args.sourceCode ?? (args as any).methodCode;
      // add-method may carry several methods — they are split and added one <Method>
      // at a time below. add-display-method / add-table-method generate a single
      // method, so multiple bodies there are still a mistake.
      if (args.operation !== 'add-method') {
        assertSingleMethodSource(methodSrc);
      }
      // Derive methodName from the source signature when omitted — the full method
      // source already contains the name (e.g. "public static X find(...)" → "find").
      // Skip derivation when the payload holds multiple methods (handled per-method).
      if (!args.methodName && countTopLevelMethodBodies(methodSrc ?? '') <= 1) {
        const derived = extractMethodNameFromSource(methodSrc);
        if (derived) {
          args.methodName = derived;
          console.error(`[modify_d365fo_file] methodName omitted — derived '${derived}' from the source signature`);
        }
      }
    }

    const { symbolIndex } = context;
    const {
      objectType,
      operation,
      createBackup,
      modelName,
      workspacePath,
      filePath: explicitFilePath,
    } = args;
    // objectName guaranteed non-null by the derivation block above.
    // Declared as `let` so it can be corrected from the resolved file basename below.
    let objectName = args.objectName!;

    // ── Auto-resolve parentControl for add-control on form-extension ─────────
    // When `parentControl` is a fuzzy / lowercase string (e.g. "general"), look
    // up the base form XML, walk the control tree, and resolve to the exact name.
    // This makes add-control seamless — no prior get_object_info(form) call required.
    let addControlNote = '';
    let generationNote = '';

    // Corrections applied instead of a refusal (see AUTO-CORRECT below). Rendered
    // into the success payload so the agent still learns the right call, and so the
    // behaviour stays auditable.
    const autoCorrect = args.autoCorrect !== false;
    const autoCorrectNotes: string[] = [];
    // Corrections made before validation (aliases, wrong key names, list-of-names
    // arrays) report through the same channel as the ones made below.
    for (const note of normalized.notes) noteAutoCorrection(autoCorrectNotes, note);

    if (operation === 'add-control' && objectType === 'form-extension' && args.parentControl) {
      const resolution = await resolveParentControl(
        objectName,
        args.parentControl,
        symbolIndex,
        (args as any).baseFormName,
      );

      if (resolution && 'multiple' in resolution) {
        const candidateList = resolution.multiple
          .slice(0, 20)
          .map(c =>
            `  • \`${c.name}\`` +
            (c.parentName ? ` (parent: \`${c.parentName}\`)` : '') +
            ` — path: ${c.pathStr}`
          )
          .join('\n');
        return {
          content: [{
            type: 'text',
            text:
              `⚠️ **Ambiguous parentControl** — "${args.parentControl}" matches multiple controls in the base form.\n\n` +
              `**Candidates** (${resolution.multiple.length}):\n${candidateList}\n\n` +
              `Re-call \`add-control\` with the exact \`parentControl\` name from the list above.`,
          }],
          isError: true,
        };
      }

      if (resolution && 'resolved' in resolution) {
        if (resolution.resolved !== args.parentControl) {
          addControlNote = `\n\n> 🔍 **parentControl** auto-resolved: \`"${args.parentControl}"\` → \`"${resolution.resolved}"\` (${resolution.pathStr})`;
        } else {
          addControlNote = `\n\n> ✅ **parentControl** \`"${resolution.resolved}"\` confirmed in base form (${resolution.pathStr})`;
        }
        (args as any).parentControl = resolution.resolved;
      }
      // null → form not found or no match; proceed with original value (compiler will catch it)
    }

    // A move (see addControlMovesExisting) uses neither argument the pre-flights below judge.
    const isControlMove = operation === 'add-control'
      && await addControlMovesExisting(args as any, objectType, objectName, explicitFilePath, symbolIndex);

    // ── DataGroup pre-flight for add-control ──────────────────────────────────
    // Refuses a field the parent's <DataGroup> already lists; see dataGroupGate.ts.
    if (
      !isControlMove &&
      operation === 'add-control' &&
      (objectType === 'form' || objectType === 'form-extension') &&
      args.parentControl &&
      (args as any).controlDataField
    ) {
      const baseFormName =
        objectType === 'form'
          ? objectName
          : ((args as any).baseFormName || objectName.split('.')[0]);
      const baseXml = await findBaseFormXml(baseFormName, symbolIndex);
      if (baseXml) {
        const gate = await gateAddControlUnderDataGroup(baseXml, args as any, symbolIndex);
        if (gate.refusal) return { content: [{ type: 'text', text: gate.refusal }], isError: true };
        addControlNote += gate.note;
      }
    }

    // ── Tab / TabPage pairing pre-flight for add-control ──────────────────────
    // Structural, so it refuses regardless of FORM_PATTERN_ENFORCE: a Group directly in a Tab, or a
    // TabPage in a Group, is not a form the designer can open.
    if (
      !isControlMove &&
      operation === 'add-control' &&
      (objectType === 'form' || objectType === 'form-extension') &&
      args.parentControl
    ) {
      // An omitted controlType is never a TabPage: the writer picks a field control (String by default).
      const pairingType: string = (args as any).controlType ?? 'String';
      const baseFormName =
        objectType === 'form'
          ? objectName
          : ((args as any).baseFormName || objectName.split('.')[0]);
      const baseXml = await findBaseFormXml(baseFormName, symbolIndex);
      const pairing = baseXml
        ? await checkAddControlTabPairing(baseXml, args.parentControl, pairingType)
        : null;
      if (pairing) {
        return {
          content: [{ type: 'text', text: `⛔ add-control blocked — ${pairing} Nothing was written.` }],
          isError: true,
        };
      }
    }

    // ── Base-form name clash for a form extension: add-control (and its controlChildren), rename-control ──
    if (objectType === 'form-extension' && (operation === 'add-control' || operation === 'rename-control')) {
      const names: string[] = [];
      const collect = (c: any): void => {
        if (c?.controlName) names.push(String(c.controlName));
        for (const k of c?.controlChildren ?? []) collect(k);
      };
      if (operation === 'rename-control') {
        if ((args as any).newControlName) names.push(String((args as any).newControlName));
      } else {
        collect(args);
      }
      const baseXml = names.length ? await findBaseFormXml((args as any).baseFormName || objectName.split('.')[0], symbolIndex) : null;
      const clash = baseXml ? await checkNewControlNamesAgainstBase(baseXml, names) : null;
      if (clash) {
        return { content: [{ type: 'text', text: `⛔ ${operation} blocked — ${clash} Nothing was written.` }], isError: true };
      }
    }

    // ── Form-pattern pre-flight for add-control ───────────────────────────────
    // When the parent container declares a sub-pattern (e.g. FieldsFieldGroups),
    // verify the new control's type is allowed there. Blocking when
    // FORM_PATTERN_ENFORCE is enabled (default); advisory note otherwise.
    if (
      !isControlMove &&
      operation === 'add-control' &&
      (objectType === 'form' || objectType === 'form-extension') &&
      args.parentControl &&
      (args as any).controlType
    ) {
      const baseFormName =
        objectType === 'form'
          ? objectName
          : ((args as any).baseFormName || objectName.split('.')[0]);
      const baseXml = await findBaseFormXml(baseFormName, symbolIndex);
      if (baseXml) {
        const verdict = await checkAddControlAgainstParentPattern(
          baseXml,
          args.parentControl,
          (args as any).controlType,
        );
        if (verdict && !verdict.allowed) {
          const allowedList = verdict.allowedTypes === 'any' ? 'any' : verdict.allowedTypes.join(', ');
          if (isFormPatternEnforceEnabled()) {
            return {
              content: [{
                type: 'text',
                text:
                  `⛔ add-control blocked — parent control "${args.parentControl}" follows sub-pattern ` +
                  `**${verdict.parentPattern}**, which does not allow a "${(args as any).controlType}" child.\n\n` +
                  `Allowed control types here: ${allowedList}.\n\n` +
                  `Options:\n` +
                  `  1. Use an allowed control type (e.g. controlType="String" for a bound field).\n` +
                  `  2. Target a different parent container (use get_object_info(objectType="form", name=...) to inspect the hierarchy).\n` +
                  `  3. Set FORM_PATTERN_ENFORCE=false to bypass pattern enforcement.`,
              }],
              isError: true,
            };
          }
          addControlNote +=
            `\n\n> ⚠️ Pattern warning: parent "${args.parentControl}" follows ${verdict.parentPattern}, ` +
            `which does not allow "${(args as any).controlType}" children (allowed: ${allowedList}). ` +
            `FORM_PATTERN_ENFORCE is disabled — proceeding anyway.`;
        }
      }
    }

    // add-diagnostic-suppression is the one operation allowed to target a file
    // that does not exist yet: a model that has never suppressed anything before
    // has no {Model}_BPSuppressions.xml on disk at all, and this operation is
    // what writes the first one. Every other operation edits an object `create`
    // already wrote, so a missing file there is a real resolution failure.
    const targetMayNotExistYet =
      objectType === 'ignore-diagnostic-list' && operation === 'add-diagnostic-suppression';

    // 1. Find the file
    //
    // A descriptor is not in the symbol index (it is not an AOT object) and does
    // not live at the AOT layout findD365File searches, so it gets its own
    // resolver. An explicit filePath still wins, as everywhere else.
    let filePath: string | null;
    if (objectType === 'model-descriptor') {
      if (explicitFilePath) {
        filePath = explicitFilePath;
      } else {
        const found = await findModelDescriptorPath(modelName || objectName, args.packagePath);
        filePath = found?.filePath ?? null;
        if (!filePath) {
          throw new Error(
            `No descriptor found for model "${modelName || objectName}".\n\n` +
            `A descriptor lives at <root>\\<Package>\\Descriptor\\<Model>.xml and is NOT created ` +
            `by a modify — usually a wrong model name or a packages root this server is not configured ` +
            `for. (A NEW model: action="create", objectType="model-descriptor".)\n` +
            `  1. Check the model name (get_workspace_info reports the configured one).\n` +
            `  2. Pass packagePath="<root that contains the package>" if the metadata lives outside ` +
            `the configured PackagesLocalDirectory.\n` +
            `  3. Pass filePath="<...>\\Descriptor\\<Model>.xml" to bypass lookup.`,
          );
        }
      }
    } else {
      filePath = await findD365File(symbolIndex, objectType, objectName, modelName, workspacePath, explicitFilePath, args.packagePath);
    }

    // Lookup gates every candidate on existence, so for that one operation a miss
    // is the ordinary first-suppression case rather than a failure. Fall back to
    // where the file WOULD be — the same layout the lookup searched — instead of
    // answering with "not found, re-run action=create", which cannot create this
    // type at all (it is absent from create's own objectType enum).
    if (!filePath && targetMayNotExistYet) {
      filePath = await expectedD365FilePath(objectType, objectName, modelName, args.packagePath);
      if (filePath) {
        console.error(
          `[modify_d365fo_file] '${objectName}' does not exist yet — add-diagnostic-suppression will create it at ${filePath}`,
        );
      }
    }

    // ── A not-yet-created extension is a create, not a dead end ──────────────
    // The old answer offered four retry options and not one of them was "create
    // it", although the extension name had already been normalised and its path
    // computed. The logs show the consequence: the same modify re-sent against
    // the same *_Extension object, failing identically every time.
    //
    // The extension is created through the ORDINARY create path, so path
    // containment, prefixing, .rnrproj registration, the model guards and the
    // direct-XML fallbacks all still apply — nothing here writes a file itself.
    if (!filePath && objectType.endsWith('-extension')) {
      const verdict = await timer.time('missing-extension check', () =>
        missingExtensionVerdict(args as Record<string, unknown>, objectType, objectName, operation, symbolIndex));
      if (verdict.refusal) {
        return { content: [{ type: 'text', text: verdict.refusal }], isError: true };
      }
      if (verdict.createFirst && autoCorrect && outcome) {
        // The dispatcher creates it and re-runs this call. The error below is
        // still what a DIRECT caller of this function gets, and it now names the
        // one call that works instead of four lookup options that cannot.
        outcome.createExtensionFirst = verdict.createFirst;
      }
      if (verdict.createFirst) {
        throw new Error(
          `${objectType} "${objectName}" does not exist yet (its base object does).\n\n` +
          `Create it and apply the same edit in ONE call:\n  ` +
          renderCreateWithOperations(objectType, objectName, operation, args as Record<string, unknown>),
        );
      }
    }

    if (!filePath) {
      throw new Error(
        `File not found for ${objectType} "${objectName}".\n\n` +
        `Retry options (do NOT use PowerShell — this tool can handle it):\n` +
        `  1. Pass modelName="<YourModel>" — triggers filesystem lookup by path.\n` +
        `  2. Pass packagePath="<root that contains the model>" if the metadata lives outside the default PackagesLocalDirectory (e.g. a repo checkout).\n` +
        `  3. Pass filePath="K:\\\\AosService\\\\PackagesLocalDirectory\\\\<pkg>\\\\<model>\\\\${objectName}.xml" — bypasses all lookup.\n` +
        `  4. If the object was just created, re-run d365fo_file(action="create") first and use the returned path as filePath.\n\n` +
        `If the file exists but bridge operations still fail to resolve the object, the C# bridge's metadata roots ` +
        `(fixed at startup) likely don't include this model — set context.customPackagesPath / D365FO_CUSTOM_PACKAGES_PATH and restart the server.`
      );
    }

    // 1a. Path containment guard — every write target must live under a configured
    //     <PackagesLocalDirectory>/<Package>/<Model>/Ax<Type>/<File>.xml layout.
    //     Refuses path traversal via explicit filePath or JSON sourcePath (security-critical).
    //     A caller-supplied packagePath (metadata outside PLD, e.g. a repo checkout) is
    //     honored as an allowed root — findD365File already resolves against it, so the
    //     containment list must include it too or valid writes get wrongly rejected.
    const extraRoots = args.packagePath ? [args.packagePath] : undefined;
    const containment = await assertWritePathAllowed(filePath, modelName, {
      extraRoots,
      allowDescriptor: objectType === 'model-descriptor',
    });
    if (!containment.ok) {
      throw new Error(containment.reason || 'Path containment check failed');
    }

    // 1b. Model-ownership guard: refuse to modify objects in standard Microsoft models.
    // This prevents accidental writes to ApplicationSuite, ApplicationFoundation, etc.
    const resolvedModelFromPath = extractModelFromFilePath(filePath);
    if (resolvedModelFromPath && isStandardModel(resolvedModelFromPath)) {
      const configManager = getConfigManager();
      const configuredModel = modelName || configManager.getModelName();
      // Only block if the resolved model differs from the user's explicitly configured model.
      // If user explicitly set modelName=ApplicationSuite, they know what they're doing.
      if (!modelName || modelName !== resolvedModelFromPath) {
        throw new Error(
          `⛔ Refusing to modify "${objectName}" — the resolved file belongs to standard Microsoft model "${resolvedModelFromPath}".\n\n` +
          `Your configured model is "${configuredModel || '(not set)'}".\n` +
          `Modifying standard objects is not permitted — it can corrupt the base application.\n\n` +
          `To extend a standard object, create an extension instead:\n` +
          `  • Table: d365fo_file(action="create", objectType="table-extension", objectName="${objectName}.${configuredModel || 'YourModel'}Extension")\n` +
          `  • Class: d365fo_file(action="create", objectType="class-extension", objectName="${objectName}_Extension")\n` +
          `  • Form:  d365fo_file(action="create", objectType="form-extension", objectName="${objectName}.${configuredModel || 'YourModel'}Extension")\n` +
          `  • Role / duty: objectType="security-role-extension" / "security-duty-extension", same objectName form`
        );
      }
    }

    // 1b-i. The same ownership guard for a descriptor, which 1b cannot see:
    //       extractModelFromFilePath keys on the `/<Model>/Ax<Type>/` segment an
    //       AOT path has and a descriptor path does not, so it returns null here
    //       and 1b stands down — leaving ApplicationSuite's own manifest writable.
    //       The model a descriptor describes is its own basename, which
    //       assertWritePathAllowed has already put in modelSegment.
    if (objectType === 'model-descriptor') {
      const descriptorModel = containment.modelSegment ?? objectName;
      if (isStandardModel(descriptorModel) && (!modelName || modelName !== descriptorModel)) {
        throw new Error(
          `⛔ Refusing to modify the descriptor of standard Microsoft model "${descriptorModel}".\n\n` +
          `Module references are declared by the model that NEEDS them. To use a type from ` +
          `"${descriptorModel}", add "${descriptorModel}" to YOUR model's <ModuleReferences> instead:\n` +
          `  d365fo_file(action="modify", objectType="model-descriptor", modelName="<YourModel>", ` +
          `operation="add-module-reference", params: { moduleReference: "${descriptorModel}" })`,
        );
      }
    }

    // 1c. Cross-model guard: the object is custom, but owned by a DIFFERENT custom
    // model than the one this workspace targets (shared "Core" model vs. the country
    // model that extends it). Editing it in place silently changes code the active
    // model only consumes — the wanted change is an extension in the active model.
    // Ownership comes from the path's <Model> segment, not the <Package> segment
    // used above: one package can carry several models.
    const owningModel = containment.modelSegment ?? null;
    // The write ANCHOR, not the active model: a get_workspace_info project switch
    // moves reads, and must not move what this guard measures writes against.
    // Resolved, not read synchronously: where the model comes only from the
    // background .rnrproj scan, the sync getter can still be null here — and a
    // null anchor makes the guard stand down.
    const activeModel = await resolveAnchorModel(getConfigManager());
    const crossModelCheck = {
      objectName,
      objectType,
      owningModel,
      owningPackage: containment.packageSegment ?? resolvedModelFromPath,
      activeModel,
      toolSwitchedModel: getConfigManager().getToolProjectSwitch()?.forcedModel ?? null,
      action: 'modify' as const,
      dependency: await resolveModelDependency(owningModel, activeModel, filePath),
      existingExtensions: findExtensionsInModel(
        symbolIndex,
        baseObjectOf(objectName, objectType),
        activeModel,
      ),
    };
    const crossModelRefusal = crossModelWriteRefusal(crossModelCheck);
    if (crossModelRefusal) {
      throw new Error(crossModelRefusal);
    }
    // Allowed, but possibly not into this model — see standDownNotice.
    const crossModelNotice = standDownNotice(crossModelCheck);

    // 2. Resolve actual XML file path (DB may store JSON metadata with sourcePath)
    let actualFilePath = filePath;
    let targetFileExists = true;
    try {
      const fileContent = await fs.readFile(filePath, 'utf-8');
      const trimmed = fileContent.trimStart();
      if (trimmed.startsWith('{')) {
        const data = JSON.parse(fileContent);
        if (data.sourcePath) {
          // Re-validate the indirect path: sourcePath also comes from user-influenced data.
          const srcContainment = await assertWritePathAllowed(data.sourcePath, modelName, { extraRoots });
          if (!srcContainment.ok) {
            throw new Error(`sourcePath rejected: ${srcContainment.reason}`);
          }
          actualFilePath = srcContainment.canonicalPath || data.sourcePath;
        } else {
          throw new Error(`Metadata file has no sourcePath: ${filePath}`);
        }
      }
    } catch (readError) {
      if (readError instanceof SyntaxError || (readError instanceof Error && readError.message.includes('sourcePath'))) {
        throw readError;
      }
      if (targetMayNotExistYet && (readError as NodeJS.ErrnoException)?.code === 'ENOENT') {
        targetFileExists = false;
      } else {
        const isRelative = !path.isAbsolute(filePath);
        const hint = isRelative
          ? ' The path is relative — the symbol DB returned a build-agent path. ' +
            'Pass filePath="<absolute path>" or modelName="<YourModel>" so the tool can locate the file on disk.'
          : '';
        throw new Error(`Cannot read file: ${filePath}${hint}`);
      }
    }

    // 3. Back up the file before the operation runs (planRecoverableModification
    //    decides whether one is needed). Settled below on success, in
    //    modifyD365FileTool on failure — a call that changed nothing keeps no copy.
    //    Skipped outright when the file does not exist yet: nothing to back up.
    backup.pending = targetFileExists ? await planRecoverableModification(actualFilePath, createBackup) : null;

    // 3b. Derive the authoritative object name from the resolved file path.
    //     The caller may pass objectName="RentEquipment" while the file on disk
    //     is ContosoRentEquipment.xml (auto-prefixed at create time). The C# bridge
    //     resolves objects by name from its metadata model — if the name doesn't
    //     match the file it will always return null, regardless of refreshes.
    //     Use path.win32.basename so Windows backslash paths are handled correctly
    //     on all platforms (path.posix.basename treats '\\' as a regular character).
    const fileBaseName = path.win32.basename(actualFilePath, '.xml');
    const bridgeObjectName = fileBaseName !== objectName ? fileBaseName : objectName;
    if (bridgeObjectName !== objectName) {
      console.error(
        `[modify_d365fo_file] ℹ️  objectName "${objectName}" → resolved to "${bridgeObjectName}" from file basename`,
      );
      objectName = bridgeObjectName;
    }

    // ── Bridge-only modify via IMetadataProvider.Update() ────────────────────
    // ALL modify operations go through the C# bridge. The bridge reads, modifies,
    // and writes via the official D365FO metadata API — no xml2js needed.
    // If the bridge is unavailable or fails, we throw an error (no fallback).
    if (!context?.bridge) {
      throw new Error(
        'C# metadata bridge is not available. The bridge is required for all modify operations.\n' +
        'Start the bridge by building the D365MetadataBridge project and restarting the MCP server.'
      );
    }
    if (!canBridgeModify(objectType, operation)) {
      throw new Error(`Operation '${operation}' on object type '${objectType}' is not supported by the bridge.`);
    }

    // The field name as the caller spelled it, before the prefix below rewrites it:
    // the enum-name derivation in add-field matches against the UNPREFIXED name
    // (a field named after its enum is prefixed, the enum it names is not).
    const preprefixFieldName = typeof args.fieldName === 'string' ? args.fieldName : undefined;

    // Members added INSIDE an extension must carry the model's prefix — an
    // extension lives in your model but its host object is Microsoft's, so an
    // unprefixed field/index/enum value collides with anything Microsoft or
    // another ISV adds to the same host later. Microsoft's naming guideline
    // spells this out ("Fields in extensions → {Prefix}{FieldName}") and BP
    // rejects the unprefixed form. This is applied once, here, so every writer
    // below (bridge op and direct-XML fallback alike) sees the final name.
    const memberPrefixNote = applyExtensionMemberPrefix(
      args,
      objectType,
      operation,
      // The MODEL segment, not the package: members added to an extension must
      // carry the prefix of the model that owns the extension file (ContosoFinanceSK
      // → ContosoSK_), and a package can hold a model whose prefix differs.
      containment.modelSegment || resolvedModelFromPath || modelName || getConfigManager().getModelName() || '',
    );
    if (memberPrefixNote) generationNote += memberPrefixNote;

    // The other half of that rename: an operation that REFERS to a member the
    // prefix has already renamed. add-field-to-field-group mints no name, so it
    // is rightly absent from the table above — but it names the field the
    // add-field before it just renamed, and pointed the group at a field that
    // does not exist. Corrected here, where the extension's real fields can be
    // read, and only when there is one reading (see the helper).
    if (autoCorrect) {
      const retargetNote = await resolveFieldNameForFieldGroup(
        args as Record<string, any>,
        objectType,
        operation,
        containment.modelSegment || resolvedModelFromPath || modelName || getConfigManager().getModelName() || '',
        actualFilePath,
        symbolIndex,
      );
      if (retargetNote) noteAutoCorrection(autoCorrectNotes, retargetNote);

      // Raw label TEXT on fieldLabel / fieldGroupLabel / enumValueLabel becomes a
      // real @LabelFile:Id here rather than a BP advisory the caller has to spend
      // a `labels` round trip (or three) acting on. See autoResolveOperationLabels.
      const labelNotes = await timer.time('label auto-resolve', () => autoResolveOperationLabels(
        args as Record<string, unknown>,
        {
          model: containment.modelSegment || resolvedModelFromPath || modelName ||
            getConfigManager().getModelName() || '',
          packagePath: args.packagePath,
          projectPath: (args as Record<string, unknown>).projectPath as string | undefined,
        },
        symbolIndex,
      ));
      for (const note of labelNotes) noteAutoCorrection(autoCorrectNotes, note);
    }

    // Settle a rebuild an earlier create/modify scheduled but did not wait for, so
    // an object written moments ago resolves on the FIRST attempt. Without this the
    // retry loop below would still recover — at the cost of a wasted bridge round
    // trip plus a full rebuild. Free when no write is outstanding.
    await timer.time('provider refresh (pending writes)', () => debouncedRefresh.flush());

    let bridgeResult: { success: boolean; message: string; viaXmlFallback?: boolean; skipped?: boolean } | null = null;
    /** File content captured before a replace-code, to diff the reply against. */
    let replaceCodeBefore: string | null = null;
    /**
     * The whole file as it stood before this operation, for the preservation
     * guard below. Read once, and only for the XML shapes it can reason about —
     * see preserveMetadataElements.ts for why a write that drops a property
     * nobody asked about has to be caught here rather than at the next build.
     */
    const preImage: string | null = await timer.time('pre-write image',
      async () => readForMatching(actualFilePath).catch(() => null));
    if (outcome?.captureOriginal && outcome.originalBytes === undefined) outcome.originalBytes = await fs.readFile(actualFilePath).catch(() => null);
    // The form as it was, so the DataMethods this write introduces can be judged (formDataMethodGate.ts).
    const formBefore = objectType === 'form' || objectType === 'form-extension' ? await fs.readFile(actualFilePath, 'utf-8').catch(() => null) : null;
    let _bridgeRetried = false;
    const addMethodOrXml = (methodName: string, source: string) =>
      addMethodWithXmlFallback(context.bridge, objectType, objectName, actualFilePath, methodName, source);
    // Retry loop: on the first null result with all required params present,
    // refresh the bridge provider (picks up objects created this session) and
    // re-run the operation once. Max 1 auto-refresh retry (_bridgeRetried guard).
    const bridgeStartedAt = Date.now();
    _bridgeRetry: do {
      bridgeResult = null;

    switch (operation) {
      case 'add-method': {
        // sourceCode and methodCode are aliases; sourceCode wins when both are set.
        const methodSource = args.sourceCode ?? (args as any).methodCode;
        if (methodSource) {
          // A single call may carry several methods — split and add each as its own
          // <Method> so callers don't have to issue one tool call per method.
          const bodies = countTopLevelMethodBodies(methodSource) > 1
            ? splitTopLevelMethodBodies(methodSource)
            : [methodSource];

          if (bodies.length > 1) {
            const added: string[] = [];
            let lastResult: { success: boolean; message: string; viaXmlFallback?: boolean } | null = null;
            let failed = false;
            for (const body of bodies) {
              const mName = extractMethodNameFromSource(body);
              if (!mName) {
                // A body without a derivable method name is typically a class/extension declaration
                // (e.g. "[ExtensionOf(tableStr(T))] final class T_Extension { }"). Such blocks are
                // NOT methods and do not belong in add-method — skip and continue.
                // The regex handles: optional attribute block(s) → optional modifiers (final/abstract/
                // public/static/…) → class or interface keyword.
                const trimmed = body.trim();
                if (/^\s*(?:\[[^\]]*\]\s*)*(?:(?:public|private|protected|final|abstract|static|internal|sealed)\s+)*(?:class|interface)\b/i.test(trimmed)) {
                  console.warn(`[add-method] Skipping class/interface declaration block (not a method): ${trimmed.slice(0, 80)}...`);
                  continue;
                }
                throw new Error(
                  `⛔ add-method: could not derive a method name from one of the ${bodies.length} method bodies. ` +
                  `Ensure each method has a complete signature (e.g. "public void foo()").`,
                );
              }
              lastResult = await addMethodOrXml(mName, body);
              if (!lastResult) {
                throw new Error(
                  `Bridge add-method failed for '${mName}' (${added.length} of ${bodies.length} method(s) added successfully: ${added.join(', ') || 'none'}).`,
                );
              }
              // Stop at the first refusal and hand it to the shared failure path
              // with its own message — summarising it as "Added N methods" made a
              // failed write read as a list of successes.
              if (!lastResult.success) {
                failed = true;
                bridgeResult = {
                  ...lastResult,
                  message: `${lastResult.message} ('${mName}'; ${added.length} of ${bodies.length} method(s) added before it: ${added.join(', ') || 'none'})`,
                };
                break;
              }
              added.push(mName);
            }
            // Summarize as a single result for the downstream success message.
            if (!failed) {
              bridgeResult = lastResult
                ? { ...lastResult, message: `Added ${added.length} methods: ${added.join(', ')}` }
                : null;
            }
          } else if (args.methodName) {
            bridgeResult = await addMethodOrXml(args.methodName, methodSource);
          }
        }
        break;
      }
      case 'add-display-method': {
        // Explicit source wins; otherwise generate a stub from displayMethodReturnEdt.
        let methodSource = args.sourceCode ?? (args as any).methodCode;
        const methodName = args.methodName;
        if (!methodSource && methodName && (args as any).displayMethodReturnEdt) {
          methodSource = generateDisplayMethodSource(
            methodName,
            (args as any).displayMethodReturnEdt,
          );
          generationNote =
            `\n\n> 🔧 Display method \`${methodName}\` generated returning ` +
            `\`${(args as any).displayMethodReturnEdt}\` (stub — fill in the computation).`;
        }
        if (methodName && methodSource) {
          bridgeResult = await addMethodOrXml(methodName, methodSource);
        }
        break;
      }
      case 'add-table-method': {
        // Explicit source wins; otherwise generate from tableMethodType.
        let methodSource = args.sourceCode ?? (args as any).methodCode;
        let methodName = args.methodName;
        if (!methodSource && (args as any).tableMethodType) {
          const gen = generateTableMethodSource(
            objectName,
            (args as any).tableMethodType,
            (args as any).tableKeyField,
            symbolIndex.getReadDb(),
          );
          methodName = gen.methodName;
          methodSource = gen.source;
          generationNote =
            `\n\n> 🔧 Table method \`${gen.methodName}\` generated from ` +
            `tableMethodType="${(args as any).tableMethodType}".` +
            (gen.note ? `\n> ${gen.note}` : '');
        }
        // When caller supplies custom source (methodCode/sourceCode) + tableMethodType
        // but omits methodName, the method name equals the tableMethodType value
        // (find / exist / findByRecId / validateWrite / validateDelete / initValue).
        if (!methodName && (args as any).tableMethodType && methodSource) {
          methodName = (args as any).tableMethodType as string;
        }
        if (methodName && methodSource) {
          bridgeResult = await addMethodOrXml(methodName, methodSource);
        }
        break;
      }
      case 'remove-method': {
        if (args.methodName) {
          bridgeResult = await removeMethodWithXmlFallback(
            context.bridge, objectType, objectName, actualFilePath, args.methodName,
          );
        }
        break;
      }
      case 'add-field': {
        // A data-entity-extension field is an AxDataEntityViewMappedField
        // (Name/DataField/DataSource/Label/Mandatory) — it has no EDT and no base type,
        // so none of the fieldType/fieldBaseType resolution below applies. It goes
        // through the same bridge op with the mapped-field binding attached; the bridge
        // routes on that binding, not on the object name.
        if ((objectType === 'data-entity' || objectType === 'data-entity-extension') && args.fieldName && isUnmappedEntityField(args as any)) { bridgeResult = await entityAddUnmappedField(actualFilePath, args as any, symbolIndex); break; } // unmapped field
        if (objectType === 'data-entity-extension' && args.fieldName) {
          const dataField = (args as any).dataField as string | undefined;
          const dataSource = (args as any).dataSource as string | undefined;
          if (!dataField || !dataSource) {
            return {
              content: [{
                type: 'text',
                text:
                  `❌ add-field on a data-entity-extension needs BOTH dataField and dataSource — ` +
                  `nothing was written.\n` +
                  `A mapped field has no EDT of its own: it names an entity-side field (fieldName) that ` +
                  `points at dataField on the entity data source dataSource.\n` +
                  `Half of the binding serialises fine and then fails to compile, so it is refused here.\n` +
                  `\n${renderOpSpec('add-field')}`,
              }],
              isError: true,
            };
          }
          bridgeResult = await bridgeAddField(
            context.bridge,
            objectName,
            args.fieldName,
            '',              // no base type — the mapped-field path ignores it
            undefined,       // no EDT
            args.fieldMandatory,
            args.fieldLabel,
            { dataField, dataSource, fieldGroupName: (args as any).fieldGroupName },
          );
          // Same-session fallback, same shape as add-index/add-control: the bridge
          // provider resolves against metadata roots fixed at startup, so an extension
          // CREATED THIS SESSION reports "not found" no matter what (ec07ca3).
          if (!bridgeResult || !bridgeResult.success) {
            const xmlFallbackResult = await directXmlAddDataEntityExtensionField(
              actualFilePath,
              args.fieldName,
              dataField,
              dataSource,
              args.fieldLabel,
              (args as any).fieldGroupName,
            );
            if (xmlFallbackResult) bridgeResult = viaXmlFallback(xmlFallbackResult);
          }
          break;
        }
        // A data-entity's own mapped field (the bridge only maps fields on an EXTENSION).
        if (objectType === 'data-entity' && args.fieldName) {
          const bindingError = entityAddFieldBindingError(args as any);
          if (bindingError) return { content: [{ type: 'text', text: bindingError }], isError: true };
          bridgeResult = await entityAddField(actualFilePath, args as any);
          break;
        }
        // A view field is an AxViewFieldBound: a field of one of the view's data
        // sources, with no EDT of its own. Views used to fall through to the table
        // path below — dataField/dataSource were refused as "data-entity only", and
        // fieldType reached the bridge, whose AddField resolves tables only.
        if (objectType === 'view' && args.fieldName) {
          const dataSource = ((args as any).dataSource as string | undefined)?.trim();
          const dataField = ((args as any).dataField as string | undefined)?.trim() || args.fieldName;
          if (!dataSource) {
            return {
              content: [{
                type: 'text',
                text:
                  `❌ add-field on a view needs dataSource — nothing was written.\n` +
                  `A view field has no EDT of its own: it binds fieldName to dataField (default: fieldName) ` +
                  `on dataSource, one of the view's data sources.` +
                  (args.fieldType || (args as any).fieldEnumType
                    ? ` fieldType/fieldEnumType do not apply to a view field.` : '') +
                  `\n\n${renderOpSpec('add-field')}`,
              }],
              isError: true,
            };
          }
          const bad = [args.fieldName, dataField, dataSource].find(v => !/^[A-Za-z_]\w*$/.test(v));
          if (bad) {
            return {
              content: [{ type: 'text', text: `❌ "${bad}" is not a valid AOT name — nothing was written.` }],
              isError: true,
            };
          }
          bridgeResult = viaXmlFallback(
            await directXmlAddViewField(actualFilePath, args.fieldName, dataField, dataSource, args.fieldLabel),
          );
          break;
        }

        // Everything else is an AxTableField. `required` on add-field is only fieldName
        // (the mapped-field path above has no fieldType at all), so the type-specific half
        // of the contract is enforced here instead of silently falling through to a null
        // bridge result and a generic "required parameters may be missing".
        let enumTypeArg = ((args as any).fieldEnumType as string | undefined)?.trim() || undefined;

        // fieldType is an EDT NAME here. In `create` the sibling key fields[].fieldType is
        // the XML element name ("AxTableFieldEnum"), and that collision gets carried over
        // into add-field, where it used to be accepted and produce a bare AxTableFieldString
        // referencing a non-existent EDT — a wrong field, discovered only at build time.
        // Anchored on the metamodel's own container names, not on "starts with Ax
        // and contains Field": that broader shape also rejected any legitimate EDT
        // whose name happens to read that way, and refusing a valid EDT is the
        // same class of wrong answer this check exists to prevent.
        if (args.fieldType && /^Ax(Table|View|Query|Map|DataEntityView)[A-Za-z]*Field[A-Za-z0-9]*$/i.test(args.fieldType)) {
          // ── AUTO-CORRECT ──────────────────────────────────────────────────
          // The *Enum element is the one member of that family that names its own
          // fix: it says "this is an enum field", and the enum itself is either in
          // the same payload (fieldEnumType) or is the field's own name confirmed
          // as an enum in the symbol index. Both leave exactly ONE valid reading,
          // so apply it. Every other element name (AxTableFieldString, …) carries
          // no EDT to derive and still errors.
          const derivedEnum = autoCorrect
            ? resolveEnumForFieldElement(args.fieldType, enumTypeArg, [args.fieldName, preprefixFieldName], symbolIndex)
            : undefined;
          if (derivedEnum) {
            noteAutoCorrection(
              autoCorrectNotes,
              `fieldType="${args.fieldType}" is an XML element name; treated as fieldEnumType="${derivedEnum}". ` +
              `Pass fieldEnumType (and no fieldType) for an enum field.`,
            );
            enumTypeArg = derivedEnum;
            args.fieldType = undefined;   // an enum field takes no EDT
          } else {
            return {
              content: [{
                type: 'text',
                text:
                  `❌ fieldType="${args.fieldType}" is an XML element name, not an EDT — nothing was written.\n` +
                  `On add-field, fieldType is the EDT NAME (e.g. "TransDate", "ItemId"); the XML element is ` +
                  `chosen from fieldBaseType.\n` +
                  `For an enum field pass fieldEnumType="<enum name>" instead — no EDT is needed:\n` +
                  `  d365fo_file(action="modify", objectType="${objectType}", objectName="…", ` +
                  `operation="add-field", fieldName="${args.fieldName ?? 'MyField'}", fieldEnumType="MyEnum")\n` +
                  `\n${renderOpSpec('add-field')}`,
              }],
              isError: true,
            };
          }
        }

        // Container field with NO EDT — the minority spelling (52 of 332 shipped
        // container fields; the other 280 name a container EDT and never reach here,
        // the ladder below resolves AxEdtContainer on its own). `container` is a
        // primitive, never an EDT name, so it used to be refused with "extended data
        // type 'Container' does not exist — create the EDT first". The bridge has
        // handled it all along; only this side never routed to it. See
        // tests/tools/addFieldContainer.test.ts for the census and the BP cost.
        const containerRequested =
          /^container$/i.test((((args as Record<string, unknown>).fieldBaseType as string | undefined) ?? '').trim())
          || /^container$/i.test((args.fieldType ?? '').trim());
        if (args.fieldName && containerRequested && !enumTypeArg) {
          bridgeResult = await bridgeAddField(
            context.bridge,
            objectName,
            args.fieldName,
            'Container',
            undefined,           // a container field takes no EDT
            args.fieldMandatory,
            args.fieldLabel,
          );
          break;
        }

        if (args.fieldName && !args.fieldType && !enumTypeArg) {
          const mappedOnly = (args as any).dataField || (args as any).dataSource;
          return {
            content: [{
              type: 'text',
              text:
                (mappedOnly
                  ? `❌ dataField/dataSource describe a data-entity mapped field and do not apply to ` +
                    `objectType="${objectType}" — nothing was written.\n` +
                    `On a table or table-extension a field needs fieldType (its EDT), or ` +
                    `fieldEnumType for an enum field.\n`
                  : `❌ add-field on objectType="${objectType}" requires fieldType (the EDT), ` +
                    `fieldEnumType for an enum field, or fieldBaseType="Container" for a container field — nothing was written.\n`) +
                `\n${renderOpSpec('add-field')}`,
            }],
            isError: true,
          };
        }

        // Enum field: AxTableFieldEnum + <EnumType>, and NO EDT — an enum-typed table
        // field does not need one. Requiring an EDT here is what used to send callers off
        // building an AxEdtEnum wrapper, guessing at <Extends>, and failing the build twice
        // before getting there. fieldType stays accepted for the rarer "enum EDT" case.
        if (args.fieldName && enumTypeArg) {
          bridgeResult = await bridgeAddField(
            context.bridge,
            objectName,
            args.fieldName,
            'Enum',
            args.fieldType,      // usually undefined; an enum EDT when the caller has one
            args.fieldMandatory,
            args.fieldLabel,
          );
          // EnumType is set in a second call on purpose: the bridge's AddField RPC has no
          // enumType parameter, while ModifyField does. Doing it here keeps this a
          // single tool call for the caller AND works with the bridge already deployed —
          // no rebuild, which is the part that silently keeps the old binary.
          // Never after a skip: the rollback below would delete the EXISTING field.
          if (bridgeResult?.success && !bridgeResult.skipped) {
            const enumSet = await bridgeModifyField(
              context.bridge,
              objectName,
              args.fieldName,
              { enumType: enumTypeArg },
            );
            if (enumSet && !enumSet.success) {
              // Undo the half-written field. Two calls are not atomic, and what
              // they can leave behind — an AxTableFieldEnum with no enum — is a
              // field the caller did not ask for. (AddField now skips a field that
              // exists, so a repeat no longer adds it twice, and the skip guard
              // above keeps this rollback off an existing field.) Rolling back
              // restores the pre-call state, which is the
              // only state a failed operation may leave.
              const undone = await bridgeRemoveField(context.bridge, objectName, args.fieldName);
              bridgeResult = {
                success: false,
                message: undone?.success
                  ? `EnumType could not be set (${enumSet.message}) — the field was rolled back and ` +
                    `nothing was written. Check that enum "${enumTypeArg}" exists ` +
                    `(get_object_info objectType="enum"), then retry add-field.`
                  : `Field '${args.fieldName}' was created but EnumType could not be set ` +
                    `(${enumSet.message}), and rolling the field back failed too. The field is an ` +
                    `AxTableFieldEnum with no enum — do NOT repeat add-field, it would add a SECOND ` +
                    `field of the same name. Fix it with operation="modify-field", ` +
                    `fieldEnumType="${enumTypeArg}", or remove it with operation="remove-field".`,
              };
            }
          }
          break;
        }

        if (args.fieldName && args.fieldType) {
          // fieldType is the EDT name; fieldBaseType is the primitive base type.
          // When fieldBaseType is omitted, auto-resolve it from the symbol index so the
          // correct AxTableField XML element is emitted. Always pass fieldType as edtName
          // so the <ExtendedDataType> reference is always written — previously, omitting
          // fieldBaseType left edtName undefined and produced fields with no EDT reference.
          const edtName = args.fieldType;
          let baseType: string = (args as any).fieldBaseType ?? '';
          if (!baseType) {
            // Same resolution ladder as create's fields[] (createD365File.ts): the live
            // metadata first, then the edt_metadata chain, then the name heuristic.
            // The old chain walk alone handed the bridge the ROOT EDT NAME for any EDT
            // whose root is not a primitive in the index (FromDate → TransDate), and
            // the bridge then wrote an AxTableFieldString — "Data type mismatch" at
            // build (Phase F, L2-date-effective-table: ValidFrom/ValidTo).
            let rdb: any;
            try { rdb = symbolIndex.getReadDb(); } catch { rdb = undefined; }
            baseType =
              (await bridgeEdtBaseType(context.bridge, edtName))
              ?? (rdb ? resolveEdtBaseType(edtName, rdb) : undefined)
              ?? heuristicEdtBaseType(edtName)
              ?? (rdb ? resolveEdtBaseTypeForField(edtName, rdb) : edtName);
          }
          bridgeResult = await bridgeAddField(
            context.bridge,
            objectName,
            args.fieldName,
            baseType,
            edtName,
            args.fieldMandatory,
            args.fieldLabel,
          );
        }
        break;
      }
      case 'modify-field': {
        if (args.fieldName) bridgeResult = (await tagsOnlyResult(actualFilePath, operation, args as any)) ?? await modifyFieldOp(context.bridge, objectName, actualFilePath, args as any, symbolIndex);
        break;
      }
      case 'rename-field': {
        if (args.fieldName && (args as any).fieldNewName) {
          bridgeResult = await bridgeRenameField(
            context.bridge,
            objectName,
            args.fieldName,
            (args as any).fieldNewName,
          );
        }
        break;
      }
      case 'remove-field': {
        if (objectType === 'data-entity') { bridgeResult = await entityRemoveField(actualFilePath, args as any); break; }
        if (args.fieldName) {
          bridgeResult = await withRemovedFieldCleanup(await bridgeRemoveField(
            context.bridge,
            objectName,
            args.fieldName,
          ), actualFilePath, args.fieldName);
        }
        break;
      }
      case 'replace-all-fields': {
        if ((args as any).fields) {
          const rawFields: any[] = (args as any).fields;
          const resolvedFields = rawFields.map((f: any) => {
            if (!f.type && f.edt) {
              try {
                const rdb = symbolIndex.getReadDb();
                return { ...f, type: resolveEdtBaseTypeForField(f.edt, rdb) };
              } catch {
                return f;
              }
            }
            return f;
          });
          bridgeResult = await bridgeReplaceAllFields(
            context.bridge,
            objectName,
            resolvedFields,
          );
        }
        break;
      }
      case 'add-index': {
        if ((args as any).indexName) {
          // indexFields is documented (Zod + MCP schema) as [{ fieldName, direction? }],
          // but the bridge's addIndex expects a flat string[] of field names. Map the
          // objects to their fieldName here — passing the objects straight through makes
          // the C# side deserialize [{fieldName:…}] into List<string>, which throws and
          // surfaces as a null bridge result (misreported as "could not resolve table").
          const indexFieldNames: string[] | undefined = Array.isArray((args as any).indexFields)
            ? (args as any).indexFields.map((f: any) => (typeof f === 'string' ? f : f?.fieldName)).filter(Boolean)
            : undefined;
          // indexAllowDuplicates / indexAlternateKey are booleans on the wire, but
          // the AxTable XML value is No/Yes — callers naturally pass the STRING and
          // used to get a bare "expected boolean" rejection (#27). Accept both.
          const allowDuplicates = coerceNoYesFlag((args as any).indexAllowDuplicates);
          const alternateKey = coerceNoYesFlag((args as any).indexAlternateKey);
          bridgeResult = await bridgeAddIndex(
            context.bridge,
            objectName,
            (args as any).indexName,
            indexFieldNames,
            allowDuplicates,
            alternateKey,
          );
          // Fallback: the bridge's AddIndex resolves the table via
          // _provider.Tables.Read, whose metadata roots are fixed at startup, so a
          // table CREATED THIS SESSION reports "Table '<name>' not found" — even
          // after update_symbol_index and even when an explicit filePath was
          // supplied (see corpus L2-error-handling-infolog / L3-workflow-document-
          // submit). Rather than push the agent into the forbidden whole-file
          // overwrite (which also drops allowDuplicates/alternateKey — #35), write
          // the index straight into the on-disk XML.
          if (!bridgeResult || !bridgeResult.success) {
            const xmlFallbackResult = await directXmlAddIndex(
              actualFilePath,
              (args as any).indexName,
              indexFieldNames,
              allowDuplicates,
              alternateKey,
            );
            if (xmlFallbackResult) bridgeResult = viaXmlFallback(xmlFallbackResult);
          }
          // Valid-time-state key/mode live outside what the bridge's AddIndex knows —
          // stamp them into the on-disk XML once the index exists (either path, not a skip).
          if (bridgeResult?.success && !bridgeResult.skipped) {
            const vtsResult = await directXmlSetIndexValidTimeState(
              actualFilePath,
              (args as any).indexName,
              coerceNoYesFlag((args as any).indexValidTimeStateKey),
              (args as any).indexValidTimeStateMode,
            );
            if (vtsResult) {
              bridgeResult = vtsResult.success
                ? { ...bridgeResult, message: `${bridgeResult.message}\n${vtsResult.message}` }
                : { success: false, message: `${bridgeResult.message}\n❌ ${vtsResult.message}` };
            }
          }
        }
        break;
      }
      case 'remove-index': {
        if ((args as any).indexName) {
          bridgeResult = await bridgeRemoveIndex(
            context.bridge,
            objectName,
            (args as any).indexName,
          );
          if (bridgeResult?.success && !bridgeResult.skipped) {
            const roles = await directXmlClearRemovedIndexRoles(actualFilePath, (args as any).indexName);
            if (roles) bridgeResult = { ...bridgeResult, message: `${bridgeResult.message}
${roles.message}` };
          }
        }
        break;
      }
      case 'add-full-text-index': {
        if ((args as any).indexName) {
          // indexFields carries the same [{fieldName}] shape add-index documents.
          const fullTextFields: string[] | undefined = Array.isArray((args as any).indexFields)
            ? (args as any).indexFields.map((f: any) => (typeof f === 'string' ? f : f?.fieldName)).filter(Boolean)
            : undefined;
          bridgeResult = await bridgeAddFullTextIndex(
            context.bridge,
            objectName,
            (args as any).indexName,
            fullTextFields,
          );
        }
        break;
      }
      case 'remove-full-text-index': {
        if ((args as any).indexName) {
          bridgeResult = await bridgeRemoveFullTextIndex(
            context.bridge,
            objectName,
            (args as any).indexName,
          );
        }
        break;
      }
      case 'add-table-mapping': {
        if ((args as any).mapName) {
          bridgeResult = await bridgeAddTableMapping(
            context.bridge,
            objectName,
            (args as any).mapName,
            (args as any).mappingTable,
            (args as any).mappingConnections,
          );
        }
        break;
      }
      case 'remove-table-mapping': {
        if ((args as any).mapName) {
          bridgeResult = await bridgeRemoveTableMapping(
            context.bridge,
            objectName,
            (args as any).mapName,
          );
        }
        break;
      }
      case 'add-relation': {
        if (objectType === 'data-entity') { bridgeResult = await entityAddRelation(actualFilePath, objectName, args as any, symbolIndex); break; }
        const onDel = (args as any).relationOnDelete && (args as any).relationName ? await directXmlSetRelationOnDelete(actualFilePath, objectName, (args as any).relationName, (args as any).relationOnDelete) : null;
        if (onDel) { if (!onDel.success) return { content: [{ type: 'text', text: onDel.message }], isError: true }; bridgeResult = viaXmlFallback(onDel); break; }
        if ((args as any).relationName && (args as any).relatedTable) {
          // relationConstraints is documented as [{ fieldName, relatedFieldName }], but the
          // bridge/C# WriteRelationConstraint deserializes the JSON keys { field, relatedField }.
          // Without this remap the keys don't match: C# sees no `field`/`relatedField`, leaves
          // both null, and silently writes a relation with EMPTY constraints (no hard error —
          // the corruption only surfaces at compile time). Map the field names explicitly.
          const constraints: Array<{ field?: string; relatedField?: string }> | undefined =
            Array.isArray((args as any).relationConstraints)
              ? (args as any).relationConstraints.map((c: any) => ({
                  field: c?.field ?? c?.fieldName,
                  relatedField: c?.relatedField ?? c?.relatedFieldName,
                }))
              : undefined;
          const relationProperties = {
            relationCardinality: (args as any).relationCardinality ?? 'ZeroMore',
            relatedTableCardinality: (args as any).relatedTableCardinality ?? 'ExactlyOne',
            relationshipType: (args as any).relationshipType ?? 'Association',
          };
          bridgeResult = await bridgeAddRelation(
            context.bridge,
            objectName,
            (args as any).relationName,
            (args as any).relatedTable,
            constraints,
            relationProperties,
          );
          // The bridge now sets Cardinality/RelatedTableCardinality/RelationshipType
          // through the provider (verified on the VM: they serialise in the SDK's own
          // element order). Dropping them is what raised
          // BPErrorTableRelationshipPropertiesCompleteness on a relation reported as
          // added, with no repair path — modify-property rejects
          // Relations/<name>/RelationshipType (findings #5 / #35).
          //
          // The on-disk writer stays as the fallback for an OLD bridge binary, which
          // ignores the new params without complaint; it no-ops when the properties are
          // already present, so the bridge path costs one file read.
          if (bridgeResult?.success && !bridgeResult.skipped && !(bridgeResult as any).propertiesWritten) {
            const relProps = await directXmlEnsureRelationProperties(
              actualFilePath,
              (args as any).relationName,
              relationProperties.relationCardinality,
              relationProperties.relatedTableCardinality,
              relationProperties.relationshipType,
            );
            if (relProps && relProps.applied.length > 0) {
              bridgeResult = {
                success: true,
                message: `${bridgeResult.message} (+ ${relProps.applied.join(', ')} written directly to the XML)`,
              };
            }
          }
          const newOnDel = bridgeResult?.success && (args as any).relationOnDelete ? await directXmlSetRelationOnDelete(actualFilePath, objectName, (args as any).relationName, (args as any).relationOnDelete) : null;
          if (newOnDel && bridgeResult) bridgeResult = { ...bridgeResult, success: newOnDel.success, message: `${bridgeResult.message}\n${newOnDel.message}` };
          if (bridgeResult?.success && !bridgeResult.skipped && objectType === 'table' && constraints?.length) {
            const edtNote = await ignoreEdtRelationOnConstrainedFields(
              actualFilePath,
              constraints.map(c => c.field).filter((f): f is string => !!f),
              (() => { try { return symbolIndex?.getReadDb?.(); } catch { return undefined; } })(),
            );
            if (edtNote) bridgeResult = { ...bridgeResult, message: `${bridgeResult.message}${edtNote}` };
          }
        }
        break;
      }
      case 'remove-relation': {
        if (objectType === 'data-entity') { bridgeResult = await entityRemoveRelation(actualFilePath, args as any); break; }
        if ((args as any).relationName) {
          bridgeResult = await bridgeRemoveRelation(
            context.bridge,
            objectName,
            (args as any).relationName,
          );
        }
        break;
      }
      case 'add-delete-action':
      case 'remove-delete-action': {
        // No bridge op exists for DeleteActions (#36) — this is the only path.
        const daName = (args as any).deleteActionName ?? (args as any).deleteActionTable;
        let relationNote = '';
        if (daName && operation === 'add-delete-action' && (args as any).deleteActionRelation) {
          // A relation that carries OnDelete cannot also be named by a delete action: xppc fails the table.
          const check = await checkDeleteActionRelation(
            context.symbolIndex,
            objectName,
            (args as any).deleteActionTable ?? daName,
            (args as any).deleteActionRelation,
          );
          if (check.kind === 'conflict') return { content: [{ type: 'text', text: check.message }], isError: true };
          if (check.kind === 'unchecked') relationNote = check.note;
        }
        if (daName) {
          bridgeResult = viaXmlFallback(await directXmlDeleteAction(
            actualFilePath,
            operation === 'add-delete-action' ? 'add' : 'remove',
            daName,
            (args as any).deleteActionTable,
            (args as any).deleteActionType,
            (args as any).deleteActionRelation,
          ));
          if (relationNote && bridgeResult?.success) bridgeResult = { ...bridgeResult, message: bridgeResult.message + relationNote };
        }
        break;
      }
      case 'add-field-group': {
        if ((args as any).fieldGroupName) {
          bridgeResult = await bridgeAddFieldGroup(
            context.bridge,
            objectName,
            (args as any).fieldGroupName,
            (args as any).fieldGroupLabel,
            (args as any).fieldGroupFields,
          );
        }
        break;
      }
      case 'remove-field-group': {
        if ((args as any).fieldGroupName) {
          bridgeResult = await bridgeRemoveFieldGroup(
            context.bridge,
            objectName,
            (args as any).fieldGroupName,
          );
        }
        break;
      }
      case 'add-field-to-field-group': {
        if ((args as any).fieldGroupName && args.fieldName) {
          const groupName = (args as any).fieldGroupName as string;
          const extendFlag = (args as any).extendBaseFieldGroup as boolean | undefined;
          bridgeResult = await bridgeAddFieldToFieldGroup(
            context.bridge,
            objectName,
            groupName,
            args.fieldName,
            extendFlag,
          );

          // ── AUTO-CORRECT ────────────────────────────────────────────────────
          // The bridge refuses with a message that states its own fix: the group is
          // absent from the extension's own <FieldGroups>, so if the BASE table
          // defines it, <FieldGroupExtensions> is the only place the field can go.
          // Confirm that against the base table's XML before acting — the bridge
          // does not check it, and creating a FieldGroupExtension for a group that
          // exists nowhere would write metadata no form ever reads.
          // Only when the caller left extendBaseFieldGroup unset: an explicit
          // false is a decision, not an omission.
          if (
            autoCorrect &&
            extendFlag === undefined &&
            objectType === 'table-extension' &&
            bridgeResult && !bridgeResult.success &&
            isBaseFieldGroupMissError(bridgeResult.message)
          ) {
            const baseTable = objectName.split('.')[0];
            if (await baseObjectDefinesFieldGroup(baseTable, groupName, symbolIndex)) {
              const retried = await bridgeAddFieldToFieldGroup(
                context.bridge,
                objectName,
                groupName,
                args.fieldName,
                true,
              );
              if (retried?.success) {
                bridgeResult = retried;
                noteAutoCorrection(
                  autoCorrectNotes,
                  `'${groupName}' is defined by the base table "${baseTable}"; extended it through ` +
                  `<FieldGroupExtensions> instead of creating a new group. ` +
                  `Pass extendBaseFieldGroup=true for a base-table group.`,
                );
              }
            }
          }
        }
        break;
      }
      case 'remove-field-from-field-group': {
        // The bridge removes a whole group, never one entry — XML only. Works on a group the extension
        // owns and on a <FieldGroupExtensions> entry of a base-table group.
        if ((args as any).fieldGroupName && args.fieldName) {
          bridgeResult = viaXmlFallback(await directXmlRemoveFieldFromFieldGroup(
            actualFilePath,
            (args as any).fieldGroupName,
            args.fieldName,
          ));
        }
        break;
      }
      case 'modify-property': {
        if (args.propertyPath && args.propertyValue !== undefined) {
          const tagsWrite = await modifyObjectTagsProperty(actualFilePath, args as any);
          if (tagsWrite) { if (!tagsWrite.success) return { content: [{ type: 'text', text: tagsWrite.message }], isError: true }; bridgeResult = viaXmlFallback(tagsWrite); break; }
          const secWrite = await modifySecurityScalarProperty(actualFilePath, objectType, args as any);
          if (secWrite) { if (!secWrite.success) return { content: [{ type: 'text', text: secWrite.message }], isError: true }; bridgeResult = viaXmlFallback(secWrite); break; }
          const secRefusal = securityPropertyRefusal(objectType, args.propertyPath, args as any);
          if (secRefusal) return { content: [{ type: 'text', text: secRefusal }], isError: true };
          // OperationalDomain / SubscriberAccessLevel on a table or menu item: XML only, never the bridge.
          const bpWrite = await directXmlSetBpAccessProperty(actualFilePath, objectType, objectName, args.propertyPath, args.propertyValue);
          if (bpWrite) { if (!bpWrite.success) return { content: [{ type: 'text', text: bpWrite.message }], isError: true }; bridgeResult = viaXmlFallback(bpWrite); break; }
          // ReferenceField on an EDT: a child of <TableReferences>, XML only as well.
          const edtRef = await directXmlSetEdtTableReference(actualFilePath, objectType, objectName, args.propertyPath, args.propertyValue);
          if (edtRef) { if (!edtRef.success) return { content: [{ type: 'text', text: edtRef.message }], isError: true }; bridgeResult = viaXmlFallback(edtRef); break; }
          // dataSourceName: a property of a data source the form itself defines (JoinSource, LinkType, …).
          const dsName = (args as { dataSourceName?: string }).dataSourceName;
          if (dsName) { bridgeResult = viaXmlFallback(await directXmlModifyFormDataSourceProperty(actualFilePath, objectType, objectName, dsName, args.propertyPath, String(args.propertyValue))); break; }
          const own = await directXmlModifyControlProperty(actualFilePath, objectType, objectName, args.propertyPath, String(args.propertyValue), (args as { controlName?: string }).controlName);
          if (own) { bridgeResult = viaXmlFallback(own); break; } // a control this file defines (own form, or one an extension adds)
          // ── Form extension targeting a BASE-FORM control ─────────────────────
          // Must run BEFORE the bridge: a control-level request handed to the
          // generic property writer lands in the extension's ROOT
          // <PropertyModifications>, i.e. it hides/relabels the WHOLE FORM and
          // reports success. The base form's controls live in
          // <ControlModifications>, a different collection nothing else writes.
          // See formExtensionControlModifications.ts (eval case
          // L2-form-control-removal-lifecycle).
          if (objectType === 'form-extension') {
            const target = resolveControlPropertyTarget(
              args.propertyPath,
              (args as { controlName?: string }).controlName,
            );
            if (target) {
              const beforeXml = await fs.readFile(actualFilePath, 'utf-8');
              const outcome = upsertFormExtensionControlProperty(
                beforeXml.replace(/^﻿/, ''),
                target.controlName,
                target.propertyName,
                String(args.propertyValue),
              );
              if (!outcome.ok) {
                return {
                  content: [{
                    type: 'text',
                    text:
                      `❌ Could not modify '${target.controlName}.${target.propertyName}' on ` +
                      `${objectName}: ${outcome.reason}\n\n` +
                      `A base-form control is customised through <ControlModifications>, not the ` +
                      `extension's own properties — writing it as an extension property would change ` +
                      `the whole form.`,
                  }],
                  isError: true,
                };
              }
              if (outcome.changed) {
                await writeFileAtomic(actualFilePath, normalizeD365Xml(outcome.xml));
              }
              bridgeResult = viaXmlFallback({
                success: true,
                message:
                  `${outcome.changed ? '✅' : 'ℹ️'} ${outcome.detail} on base-form control ` +
                  `'${target.controlName}' (written to <ControlModifications>` +
                  `${outcome.changed ? '' : '; already in that state, nothing written'}). ` +
                  `File: ${actualFilePath}`,
              });
              break;
            }
          }

          // ── Semantic guard for AxEdtExtension property changes ───────────────
          // D365FO silently accepts illegal extension edits (e.g. widening
          // StringSize on a derived EDT) but the change is ineffective at
          // runtime and corrupts the metadata model. Block them here with a
          // clear explanation of the proper alternative.
          if (objectType === 'edt-extension') {
            const guard = await validateEdtExtensionChange(
              objectName,
              args.propertyPath,
              String(args.propertyValue),
              symbolIndex.getReadDb(),
              context.bridge,
            );
            if (!guard.ok) {
              return {
                content: [{ type: 'text', text: guard.message ?? 'EDT extension change rejected.' }],
                isError: true,
              };
            }
          }

          bridgeResult = await bridgeSetProperty(
            context.bridge,
            objectType,
            objectName,
            args.propertyPath,
            args.propertyValue,
          );

          // Fallback: some object types (confirmed: AxForm) are rejected by the
          // bridge outright for modify-property even though the property is a
          // plain text element trivially editable by string replacement.
          if (!bridgeResult || !bridgeResult.success) {
            const xmlFallbackResult = await directXmlModifyProperty(
              actualFilePath, args.propertyPath, String(args.propertyValue),
              describeBridgeFallbackReason(context.bridge, objectType, 'modify-property', bridgeResult),
            );
            if (xmlFallbackResult) {
              bridgeResult = viaXmlFallback(xmlFallbackResult);
            }
          }

          // An EMPTY value means "back to the default". The SDK serialiser then
          // writes `<PrimaryIndex></PrimaryIndex>` — an element no shipped table
          // carries (absence IS the default, e.g. the surrogate-key primary index of
          // every date-effective table). Drop it so the file stays canonical.
          if (bridgeResult?.success && String(args.propertyValue).trim() === '') {
            const cleared = await directXmlClearEmptyProperty(actualFilePath, args.propertyPath);
            if (cleared) {
              bridgeResult = { ...bridgeResult, message: `${bridgeResult.message}\n${cleared.message}` };
            }
          }
        }
        break;
      }
      case 'replace-code': {
        // Auto-detect common mistake: agent sends sourceCode/methodCode instead of oldCode/newCode
        const hasOldNew = args.oldCode && args.newCode !== undefined;
        const sentSourceCode = args.sourceCode || (args as any).methodCode;
        
        if (!hasOldNew && sentSourceCode) {
          throw new Error(
            `⛔ replace-code requires 'oldCode' and 'newCode' — NOT 'sourceCode'/'methodCode'.\n\n` +
            `You sent sourceCode/methodCode but replace-code needs:\n` +
            `  • oldCode = the exact existing snippet to find\n` +
            `  • newCode = the replacement snippet\n\n` +
            `Example:\n` +
            `  d365fo_file(action="modify", objectType="form", objectName="MyForm",\n` +
            `    operation="replace-code",\n` +
            `    methodName="PostButton.clicked",\n` +
            `    oldCode="ttsbegin;",\n` +
            `    newCode="")\n\n` +
            `If you want to replace an entire existing method, pass the full old method source as oldCode and the full new method source as newCode so the edit stays in place. Use remove-method + add-method only when you intentionally want a remove/add operation.`
          );
        }
        
        if (hasOldNew) {
          // Decided before the bridge's replace-ALL semantics act on it.
          const beforeContent = await readForMatching(actualFilePath);
          if (beforeContent !== null) {
            replaceCodeBefore = beforeContent;
            const verdict = preflightReplaceCode(beforeContent, args.oldCode!, args.newCode!, args.methodName);
            if (verdict?.kind === 'refuse') throw new Error(verdict.message);
            if (verdict?.kind === 'noop') {
              // An already-correct file is a success; "oldCode not found" would
              // read as "the file is still wrong" and invite a retry. Nothing was
              // written, so a batch must count it as skipped, not applied.
              if (outcome) outcome.skipped = true;
              return {
                content: [{
                  type: 'text',
                  text:
                    `✅ ${operation} on ${objectType} "${objectName}" — no change needed.\n\n` +
                    `**File:** ${actualFilePath}\n${verdict.message}`,
                }],
              };
            }
          }

          // Try bridge first, in the file's own line endings: it matches with Contains.
          const eol = await readFileEol(actualFilePath);
          bridgeResult = await bridgeReplaceCode(
            context.bridge,
            objectType,
            objectName,
            args.methodName,
            withEol(args.oldCode!, eol),
            withEol(args.newCode!, eol),
          );

          // Fallback: if bridge returns null (unsupported type or not connected)
          // or success=false (SDK couldn't find the code — e.g. form control override),
          // do direct string replacement in the XML file.
          // This handles form control override methods which the SDK may not expose.
          if (!bridgeResult || !bridgeResult.success) {
            const xmlFallbackResult = await directXmlReplaceCode(
              actualFilePath, args.oldCode!, args.newCode!,
              describeBridgeFallbackReason(context.bridge, objectType, 'replace-code', bridgeResult),
              args.methodName,
            );
            if (xmlFallbackResult) {
              bridgeResult = viaXmlFallback(xmlFallbackResult);
            }
          }
        } else {
          throw new Error(
            `replace-code requires both 'oldCode' and 'newCode' parameters.\n` +
            `  oldCode: ${args.oldCode ? 'provided' : '⛔ MISSING'}\n` +
            `  newCode: ${args.newCode !== undefined ? 'provided' : '⛔ MISSING'}\n` +
            `Note: 'sourceCode' is NOT an alias for replace-code — you must use 'oldCode' and 'newCode'.\n\n` +
            renderOpSpec('replace-code')
          );
        }
        break;
      }
      case 'add-enum-value': {
        if ((args as any).enumValueName !== undefined) {
          bridgeResult = await bridgeAddEnumValue(
            context.bridge,
            objectName,
            (args as any).enumValueName,
            (args as any).enumValueInt ?? (objectType === 'enum' ? nextEnumValue(await readForMatching(actualFilePath)) : 0),
            (args as any).enumValueLabel,
            (args as any).enumValueCountryRegionCodes,
          );
        }
        break;
      }
      case 'modify-enum-value': {
        if ((args as any).enumValueName) {
          const evProps: Record<string, string> = {};
          if ((args as any).enumValueNewName) evProps.name = (args as any).enumValueNewName;
          if ((args as any).enumValueLabel) evProps.label = (args as any).enumValueLabel;
          if ((args as any).enumValueInt !== undefined) evProps.value = String((args as any).enumValueInt);
          bridgeResult = (await tagsOnlyResult(actualFilePath, operation, args as any)) ?? await bridgeModifyEnumValue(
            context.bridge,
            objectName,
            (args as any).enumValueName,
            Object.keys(evProps).length > 0 ? evProps : undefined,
          );
        }
        break;
      }
      case 'remove-enum-value': {
        if ((args as any).enumValueName) {
          bridgeResult = await bridgeRemoveEnumValue(
            context.bridge,
            objectName,
            (args as any).enumValueName,
          );
        }
        break;
      }
      case 'add-control': {
        if ((args as any).controlName && (args as any).parentControl) {
          // A surrogate foreign key gets the designer's reference group (referenceGroupControl.ts).
          const { controlType: resolvedControlType, note: controlTypeNote } = await pickAddControlType(
            args as any, objectType, objectName, actualFilePath, symbolIndex,
            (args as any).controlType
              ?? resolveControlTypeForField((args as any).controlDataSource, (args as any).controlDataField, symbolIndex?.getReadDb?.())
              ?? 'String');
          addControlNote += controlTypeNote;
          // The bridge's AddControl resolves its target via _provider.Forms, which
          // never contains a form EXTENSION (keyed "Base.Suffix" in FormExtensions).
          // Calling it would always fail with 'Form "<ext>" not found' and log a
          // bridge error for a call that cannot succeed, so extensions go straight
          // to the XML writer. Metadata-root freshness is not a factor either way.
          const isFormExtension = objectType === 'form-extension';

          // Nested creation and patterns are written by the form-extension XML writer; the bridge's
          // AddControl on a plain form takes one control and no pattern, and would drop the rest in silence.
          if (!isFormExtension && ((args as any).controlChildren?.length || (args as any).controlPattern || (args as any).controlPatternVersion)) {
            return {
              content: [{
                type: 'text',
                text:
                  `❌ controlChildren / controlPattern / controlPatternVersion are supported on objectType="form-extension" only — ` +
                  `nothing was written. On a form, call add-control once per control (parent first).`,
              }],
              isError: true,
            };
          }
          if (isFormExtension && (args as any).controlChildren?.length) {
            (args as any).controlChildren = resolveChildControlTypes((args as any).controlChildren, (ds, field) =>
            resolveControlTypeForField(ds, field, symbolIndex?.getReadDb?.()));
          }

          if (!isFormExtension) {
            // The bridge appends; addBaseFormControl moves the control to previousSibling/positionType.
            bridgeResult = await addBaseFormControl(actualFilePath, args as any, () => bridgeAddFormControl(
              context.bridge, actualFilePath, objectName, args as any, resolvedControlType));
          }

          if (isFormExtension && (!bridgeResult || !bridgeResult.success)) {
            const xmlFallbackResult = await directXmlAddControl(
              actualFilePath,
              (args as any).controlName,
              (args as any).parentControl,
              resolvedControlType,
              (args as any).controlDataSource,
              (args as any).controlDataField,
              (args as any).controlLabel,
              (args as any).previousSibling,
              (args as any).positionType,
              args as any,
            );
            if (xmlFallbackResult) bridgeResult = viaXmlFallback(xmlFallbackResult);
          }
          // A String column that would render multi-line in a grid gets DisplayHeight=1 / Fixed.
          if (bridgeResult?.success) addControlNote += await fitAddedGridColumnFor(actualFilePath, args as any, resolvedControlType, objectName, symbolIndex);
        }
        break;
      }
      case 'remove-control': {
        // No bridge op exists for control removal (neither form nor extension) —
        // this is the only path, so the XML writer is called directly rather than
        // as a fallback behind a bridge attempt that cannot exist.
        if ((args as any).controlName) {
          bridgeResult = viaXmlFallback(await directXmlRemoveControl(
            actualFilePath,
            (args as any).controlName,
            (args as any).removeSeparator,
          ));
        }
        break;
      }
      case 'rename-control': {
        // XML only: no bridge operation exists, and only a form EXTENSION's own controls are renamed here.
        if (objectType !== 'form-extension') {
          bridgeResult = {
            success: false,
            message:
              `rename-control applies to controls a form-extension defines. On a form, X++ and other controls refer ` +
              `to a control by name, so replace it instead: remove-control, then add-control with the new name.`,
          };
        } else if ((args as any).controlName && (args as any).newControlName) {
          bridgeResult = viaXmlFallback(await directXmlRenameControl(
            actualFilePath,
            (args as any).controlName,
            (args as any).newControlName,
          ));
        }
        break;
      }
      case 'add-entry-point': {
        // Security objects have no bridge write path at all (see the writer).
        const epObject = (args as any).entryPointObjectName;
        const epType = (args as any).entryPointObjectType;
        if (epObject && epType) {
          bridgeResult = viaXmlFallback(await directXmlAddEntryPoint(actualFilePath, {
            objectName: epObject,
            objectType: epType,
            name: (args as any).entryPointName,
            accessLevel: (args as any).accessLevel,
          }));
        }
        break;
      }
      case 'remove-entry-point': {
        // Security objects have no bridge write path at all (see the writer).
        const epName = (args as any).entryPointName;
        const epObject = (args as any).entryPointObjectName;
        if (epName || epObject) {
          bridgeResult = viaXmlFallback(await directXmlRemoveEntryPoint(actualFilePath, {
            name: epName,
            objectName: epObject,
            objectType: (args as any).entryPointObjectType,
          }));
        }
        break;
      }
      case 'add-duty': case 'remove-duty': case 'add-privilege': case 'remove-privilege': {
        // Security objects have no bridge write path at all (see the writer).
        bridgeResult = viaXmlFallback(await applySecurityReferenceOperation(actualFilePath, operation, args, {
          objectType, symbolIndex, baseNames: baseObjectNameCandidates(objectName, modelName),
        }));
        break;
      }
      case 'remove-diagnostic-suppression': {
        // Not an AOT object at all — no bridge write path exists (see the writer).
        const diagnosticPath = (args as any).diagnosticPath;
        if (diagnosticPath) {
          bridgeResult = viaXmlFallback(await directXmlRemoveDiagnosticSuppression(actualFilePath, {
            path: diagnosticPath,
            moniker: (args as any).diagnosticMoniker,
          }));
        }
        break;
      }
      case 'add-diagnostic-suppression': {
        // Not an AOT object at all — no bridge write path exists (see the writer).
        if ((args as any).diagnosticMoniker) {
          bridgeResult = viaXmlFallback(await directXmlAddDiagnosticSuppression(actualFilePath, {
            moniker: (args as any).diagnosticMoniker,
            path: (args as any).diagnosticPath,
            elementType: (args as any).diagnosticElementType,
            elementName: (args as any).diagnosticElementName,
            justification: (args as any).diagnosticJustification,
            message: (args as any).diagnosticMessage,
            severity: (args as any).diagnosticSeverity,
            itemSpecific: (args as any).diagnosticItemSpecific,
          }));
        }
        break;
      }
      case 'add-module-reference':
      case 'remove-module-reference': {
        // Not an AOT object at all — no bridge write path exists (see the writer).
        // The objectType is re-checked here, and not left to canBridgeModify:
        // that gate is `op ∈ OPS && (type ∈ TYPES || pair)`, so an operation
        // listed for the XML-only pair is ALSO admitted on every ordinary bridge
        // type. Without this, add-module-reference against a table would reach
        // the writer, be refused for having no <ModuleReferences> element, and
        // report the descriptor's message about a table — true, and useless.
        if (objectType !== 'model-descriptor') {
          bridgeResult = viaXmlFallback({
            success: false,
            message:
              `'${operation}' applies to objectType="model-descriptor" only — it edits a model's ` +
              `<ModuleReferences>, which a ${objectType} does not have. ` +
              `Re-run with objectType="model-descriptor" and modelName="<the model that needs the reference>".`,
          });
          break;
        }
        if ((args as any).internalsVisibleTo !== undefined) { bridgeResult = viaXmlFallback(await directXmlInternalsVisibleTo(actualFilePath, operation, args as any)); break; }
        const moduleRef = String((args as any).moduleReference ?? '').trim();
        if (!isValidModuleReferenceName(moduleRef)) {
          // Refused before the existence probe, which would otherwise join an
          // arbitrary string onto every packages root.
          bridgeResult = viaXmlFallback({
            success: false,
            message:
              `${operation} needs params.moduleReference spelled exactly as a package folder is ` +
              `(letters, digits, '_', '-' or '.', no spaces) — got ${JSON.stringify((args as any).moduleReference ?? null)}. ` +
              `Nothing was written.`,
          });
        } else {
          bridgeResult = operation === 'add-module-reference'
            ? viaXmlFallback(await directXmlAddModuleReference(
                actualFilePath, moduleRef, await moduleExistenceNote(moduleRef, args.packagePath),
              ))
            : viaXmlFallback(await directXmlRemoveModuleReference(actualFilePath, moduleRef));
        }
        break;
      }
      case 'add-data-source': {
        // InsertIfEmpty is a FORM data-source property: on a query, a view or an entity
        // the data source would be added and the setter would then report it "not
        // found" (or, on an entity, never run) — refuse before anything is written instead.
        if ((args as any).insertIfEmpty !== undefined && objectType !== 'form' && objectType !== 'form-extension') {
          bridgeResult = {
            success: false,
            message: `insertIfEmpty applies to form data sources only, not to objectType "${objectType}". Omit it and retry.`,
          };
          break;
        }
        // An entity's datasource is an embedded QUERY datasource the bridge cannot add.
        if (objectType === 'data-entity') {
          bridgeResult = await entityAddDataSource(actualFilePath, args as any);
          break;
        }
        if ((args as any).dataSourceName && (args as any).dataSourceTable) {
          bridgeResult = await bridgeAddDataSource(
            context.bridge,
            objectType,
            objectName,
            (args as any).dataSourceName,
            (args as any).dataSourceTable,
            (args as any).joinSource,
            (args as any).linkType,
          );
          // The bridge's AddDataSource takes no InsertIfEmpty, so it is set on the
          // file it just wrote. On a skip too: the data source of that name is already
          // there, and this is the only way to set the property on it — and the way a
          // retry finishes a call whose setter failed after the data source was added.
          const insertIfEmpty = (args as any).insertIfEmpty as boolean | undefined;
          if (insertIfEmpty !== undefined && bridgeResult?.success) {
            const set = await directXmlSetFormDataSourceInsertIfEmpty(actualFilePath, (args as any).dataSourceName, insertIfEmpty);
            // Credit the writer that changed the file; a setter failure is never the bridge's.
            const xmlOnly = !!bridgeResult.skipped && !!set.changed;
            bridgeResult = set.success
              ? { ...bridgeResult, skipped: bridgeResult.skipped && !set.changed, ...(xmlOnly ? { viaXmlFallback: true } : {}),
                  message: `${bridgeResult.message} ${set.message}` }
              : viaXmlFallback({
                  success: false,
                  message:
                    `${bridgeResult.message} — but ${set.message} The data source is in the file; ` +
                    `retry the same call to set InsertIfEmpty on it.`,
                });
          }
        }
        break;
      }
      case 'report-design': {
        // refresh-dataset / add-parameter: metadata only. fix-labels / add-column edit the
        // RDL (reportRdlXml.ts), validated before any write and refusing unknown designs.
        const reportAction = String((args as any).reportAction ?? '').trim();
        if (reportAction === 'refresh-dataset') {
          bridgeResult = viaXmlFallback(await refreshReportDataset(
            actualFilePath,
            String((args as any).tableName ?? ''),
            (args as any).datasetName,
          ));
        } else if (reportAction === 'add-parameter') {
          bridgeResult = viaXmlFallback(await addReportParameter(
            actualFilePath,
            String((args as any).parameterName ?? ''),
            {
              dataType: (args as any).parameterDataType,
              hidden: (args as any).parameterHidden === true,
              promptString: (args as any).promptString,
              datasetName: (args as any).datasetName,
            },
          ));
        } else if (reportAction === 'fix-labels') {
          bridgeResult = viaXmlFallback(await fixReportLabelIds(actualFilePath));
        } else if (reportAction === 'add-column') {
          bridgeResult = viaXmlFallback(await addReportColumn(
            actualFilePath,
            String((args as any).fieldName ?? ''),
            { datasetName: (args as any).datasetName, caption: (args as any).promptString },
          ));
        } else {
          bridgeResult = viaXmlFallback({
            success: false,
            message:
              `❌ report-design: reportAction '${reportAction || '(missing)'}' is not one this operation ` +
              'knows. Pass "refresh-dataset", "add-parameter", "fix-labels" (bare @label ids in textboxes ' +
              'to =Labels!) or "add-column". Other layout changes stay with the Report Designer.',
          });
        }
        break;
      }
      case 'add-query-range': {
        // No bridge API exists for this — direct XML is the only path.
        if ((args as any).dataSourceName && (args as any).rangeField) {
          const rangeField: string = (args as any).rangeField;
          const rangeName: string = (args as any).rangeName || rangeField;
          const rangeValue: string = (args as any).rangeValue ?? '';
          bridgeResult = viaXmlFallback(await directXmlAddQueryRange(
            actualFilePath,
            (args as any).dataSourceName,
            rangeField,
            rangeName,
            rangeValue,
          ));
        }
        break;
      }
      case 'remove-query-range': {
        // No bridge API exists for this — direct XML is the only path.
        if ((args as any).dataSourceName && (args as any).rangeName) {
          bridgeResult = viaXmlFallback(await directXmlRemoveQueryRange(
            actualFilePath,
            (args as any).dataSourceName,
            (args as any).rangeName,
          ));
        }
        break;
      }
      case 'add-field-modification': {
        if (args.fieldName) {
          bridgeResult = await bridgeAddFieldModification(
            context.bridge,
            objectName,
            args.fieldName,
            (args as any).fieldLabel,
            (args as any).fieldMandatory,
          );
        }
        break;
      }
      case 'add-menu-item-to-menu': {
        // No bridge path for a menu extension, and the AxMenu fallback below writes the wrong shape into one.
        if ((args as any).menuItemToAdd && objectType === 'menu-extension') {
          bridgeResult = viaXmlFallback(await directXmlAddMenuItemToMenuExtension(actualFilePath, args as any, symbolIndex));
        } else if ((args as any).menuItemToAdd && (args as any).parentMenuElement) {
          // The C# op has no parent: an item into a submenu of a menu is XML only.
          bridgeResult = viaXmlFallback(await directXmlAddMenuItemToMenu(actualFilePath, (args as any).menuItemToAdd, (args as any).menuItemToAddType ?? 'display', (args as any).parentMenuElement));
        } else if ((args as any).menuItemToAdd) {
          bridgeResult = await bridgeAddMenuItemToMenu(
            context.bridge,
            objectName,
            (args as any).menuItemToAdd,
            (args as any).menuItemToAddType,
          );
          // Fallback: bridge requires the menu to exist in its loaded metadata roots.
          // Newly created menus aren't there yet — write directly to the XML file.
          if (!bridgeResult || !bridgeResult.success) {
            const xmlFallbackResult = await directXmlAddMenuItemToMenu(
              actualFilePath,
              (args as any).menuItemToAdd,
              (args as any).menuItemToAddType ?? 'display',
            );
            if (xmlFallbackResult) {
              bridgeResult = viaXmlFallback(xmlFallbackResult);
            }
          }
        }
        break;
      }
      case 'move-control': case 'wrap-controls': bridgeResult = await formStructureOp(operation, objectType, actualFilePath, args as any); break;
      case 'add-submenu': {
        // No C# op adds a submenu: XML only, on a menu and a menu extension alike.
        if ((args as any).submenuName) bridgeResult = viaXmlFallback(await directXmlAddSubmenu(actualFilePath, args as any, symbolIndex));
        break;
      }
      default:
        throw new Error(`Unsupported operation: ${operation}`);
    }

    if (!bridgeResult) {
      // Required params + full per-op specs live in the central registry
      // (d365foFileOpSpecs.ts) — the published schema only advertises a
      // free-form `params` object, so this error must carry the whole spec.
      const required = getRequiredParams(operation);
      // Treat a supplied alias as satisfying the requirement.
      const isProvided = (p: string) =>
        (args as any)[p] !== undefined || (OP_PARAM_ALIASES[p] ?? []).some(a => (args as any)[a] !== undefined);
      const missing = required.filter(p => !isProvided(p));

      // Auto-refresh retry: all required params are present but bridge returned
      // null — the object was likely written this session and isn't in the
      // bridge's metadata model yet (roots are fixed at startup). Refresh once
      // and re-run the operation. Afterwards the normal error path takes over.
      if (missing.length === 0 && !_bridgeRetried && context.bridge) {
        console.error(
          `[modify_d365fo_file] ⚠️ '${operation}' on '${objectName}' returned null — ` +
          `refreshing bridge provider and retrying once`,
        );
        try { await bridgeRefreshProvider(context.bridge); } catch { /* best-effort */ }
        _bridgeRetried = true;
        continue _bridgeRetry;
      }

      // Two distinct causes produce a null bridge result; pick the message that
      // matches reality instead of always blaming missing parameters.
      if (missing.length > 0) {
        const missingList = missing.map(p => `  ⛔ ${p}: MISSING`);
        const providedList = required.filter(isProvided).map(p => `  ✅ ${p}: provided`);
        throw new Error(
          `Bridge operation '${operation}' returned null — required parameters are missing.\n` +
          `Required parameters for '${operation}':\n${[...providedList, ...missingList].join('\n')}\n` +
          `Provided args: ${Object.keys(args).filter(k => (args as any)[k] !== undefined).join(', ')}\n\n` +
          renderOpSpec(operation)
        );
      }

      // All required params were supplied, yet the bridge returned null (it never
      // attempted the op — e.g. provider not ready). Surface the actionable
      // same-session resolution guidance.
      throw new Error(unresolvedObjectError(operation, objectType, objectName, actualFilePath));
    }

    // Bridge executed but reported failure. A resolution failure (object created
    // this session, not yet in the provider's fixed-root model) gets the same
    // one-shot refresh+retry the null path gets; any other failure falls through
    // to the real-message throw below — no longer masked as a generic guess.
    if (
      !bridgeResult.success &&
      !_bridgeRetried &&
      context.bridge &&
      // A refusal from this server's own XML writer never touched the bridge, so
      // there is no provider state a refresh could change — replaying it costs a
      // provider reload and a full retry to reach the identical answer.
      !bridgeResult.viaXmlFallback &&
      isUnresolvedObjectError(bridgeResult.message)
    ) {
      console.error(
        `[modify_d365fo_file] ⚠️ '${operation}' on '${objectName}' failed (${bridgeResult.message}) — ` +
        `refreshing bridge provider and retrying once`,
      );
      try { await bridgeRefreshProvider(context.bridge); } catch { /* best-effort */ }
      _bridgeRetried = true;
      continue _bridgeRetry;
    }
    break _bridgeRetry;
    // Labelled retry loop: every exit is an explicit `break _bridgeRetry`, so the
    // condition is deliberately unconditional.
    // biome-ignore lint/correctness/noConstantCondition: labelled retry loop, exits via break
    } while (true); // end of retry loop
    timer.add(`C# bridge ${operation}`, Date.now() - bridgeStartedAt);

    if (!bridgeResult!.success) {
      // A refusal from this server's own XML writer is not a bridge failure and
      // must not be rendered as one. Naming an API that never ran is the problem
      // viaXmlFallback was added to fix on the success branch; on this branch it
      // also sends the reader after provider and metadata-root causes that cannot
      // apply, past a message that already says exactly what to do.
      if (bridgeResult!.viaXmlFallback) throw new Error(bridgeResult!.message);

      // Surface the real bridge error. For an object-resolution failure keep the
      // actionable same-session fallback guidance, now including exactly what the
      // bridge reported instead of a generic "could not resolve" guess.
      if (isUnresolvedObjectError(bridgeResult!.message)) {
        throw new Error(
          unresolvedObjectError(operation, objectType, objectName, actualFilePath, bridgeResult!.message),
        );
      }
      let opErrorMsg = `Bridge operation '${operation}' failed: ${bridgeResult!.message}`;
      if (operation === 'add-control' && /parent control .* not found/i.test(bridgeResult!.message ?? '')) {
        opErrorMsg +=
          `\n\n💡 The ${objectType} '${objectName}' WAS found — only the parent container was not.\n` +
          `  • To add a control at the TOP LEVEL of the form design, pass parentControl="Design".\n` +
          `  • Otherwise list the existing containers first: get_object_info(objectType="${objectType}", name="${objectName}")\n` +
          `    and pass the exact container name (e.g. a Tab, TabPage, Group or Grid) as parentControl.\n` +
          `  • Do not rewrite the whole object from hand-authored XML — it loses metadata the ` +
          `provider writes for you. Fix the parentControl instead.`;
      }
      if (operation === 'replace-code' && /oldCode not found/i.test(bridgeResult!.message ?? '')) {
        opErrorMsg +=
          `\n\n💡 Tip: The oldCode must match the exact source currently on disk.\n` +
          `  • Fetch the current source first: get_object_info(objectType="${objectType}", name="${objectName}")\n` +
          `  • Then copy the exact snippet from the output as oldCode.\n` +
          `  • Alternative: use add-method with the complete new method body — it overwrites the existing method.`;
      }
      throw new Error(opErrorMsg);
    }

    console.error(`[modify_d365fo_file] ✅ Bridge ${operation}: ${bridgeResult.message}`);
    if (formBefore !== null) {
      const dm = await recheckWrittenForm(actualFilePath, formBefore, objectType, objectName, symbolIndex, `${operation} on ${objectType} ${objectName}`);
      if (dm.error) { if (context.bridge) void debouncedRefresh.refresh(context.bridge); throw new Error(dm.error); }
      if (dm.note) noteAutoCorrection(autoCorrectNotes, dm.note);
    }

    // Tags on the element this operation added or edited (explicit `tags`, else D365FO_DEFAULT_TAG for an add).
    const tagsNote = bridgeResult.skipped === true ? '' : await timer.time('tags', () => applyOperationTags(actualFilePath, operation, args as any));

    const bridgeValidation = '';
    // Schedule the provider rebuild so the NEXT read sees this write — toolHandler's
    // flush() settles it before the following bridge-backed call. This used to happen
    // only as a side effect INSIDE bridgeValidateAfterWrite, so it has to be explicit
    // now that the validation no longer runs by default.
    if (context.bridge) void debouncedRefresh.refresh(context.bridge);
    // The read-back validation itself never reached the caller — every outcome went
    // to stderr — while its validateObject RPC sat in the sequential bridge pipe and
    // delayed the next MCP call. Kept for debugging, off the default path.
    // See: https://github.com/dynamics365ninja/d365fo-mcp-server/issues/407
    if (process.env.DEBUG_LOGGING === 'true') {
      bridgeValidateAfterWrite(
        context.bridge,
        objectType,
        objectName,
      ).then(validationMsg => {
        if (validationMsg) {
          console.error(`[modify_d365fo_file] Bridge validation: ${validationMsg}`);
        }
      }).catch(e => {
        console.error(`[modify_d365fo_file] Bridge validation skipped: ${e}`);
      });
    }

    // Register the edited file in the ACTIVE project unless it is already there.
    //
    // Being referenced by a sibling project of the same model is not a reason to
    // skip this: an element may belong to several .rnrproj, the model is the
    // build unit and it compiles once regardless, and a project that does not
    // contain the object cannot build or hand over the change just made to it.
    // The previous gate stopped at 'registered somewhere', which left an edited
    // object missing from the very project it was edited in.
    // A descriptor belongs to the PACKAGE, not to any project inside it: no
    // .rnrproj lists it, Visual Studio edits it through the model's properties
    // dialog, and registering it would put a file in a project that has no
    // element type for it.
    let projectMessage = '';
    if (args.addToProject && objectType !== 'model-descriptor') {
      const configManager = getConfigManager();
      await configManager.ensureLoaded();

      // The object's own model, not the active one: its project is that model's (#1332).
      const objectModel = owningModel || (modelName !== 'any' && modelName) || configManager.getModelName() || undefined;
      let resolvedProjectPath = args.projectPath || await configManager.getProjectPath() || undefined;
      const resolvedSolutionPath = args.solutionPath || await configManager.getSolutionPath() || undefined;

      if (!resolvedProjectPath && resolvedSolutionPath) {
        resolvedProjectPath = await ProjectFileFinder.findProjectInSolution(resolvedSolutionPath, objectModel || '') || undefined;
      }

      projectMessage = await registerFileInActiveProject(
        objectType,
        objectName,
        objectModel,
        resolvedProjectPath,
      );
      // The "no project references this, and none is configured" variant is a
      // fact about the workspace and repeats verbatim on every write. Adding a
      // file to a project is an ACTION and is never collapsed.
      if (projectMessage.includes('No project of model')) {
        const model = objectModel || '(unknown)';
        projectMessage = sayOncePerSession(
          'no-project',
          model,
          projectMessage,
          `\n\n⚠️ "${objectName}" is in no project of model "${model}" either ` +
            `(no projectPath configured — see above).`,
        );
      }
    }

    // Did this write drop a property it was never asked about? Both halves of the
    // 2026-08-31 L4-headerlines-document-slice defect looked exactly like a
    // successful write from here — the note is what turns that silence into an
    // answer, and the restore is what keeps the value.
    let preservationNote = '';
    if (preImage) {
      try {
        let postImage = await readForMatching(actualFilePath);
        if (postImage) {
          const preserved = preserveDroppedProperties(
            preImage,
            postImage,
            operation,
            (args as any).propertyPath,
          );
          if (preserved.restored.length > 0) {
            await writeFileAtomic(actualFilePath, normalizeD365Xml(preserved.xml));
            console.error(
              `[modify_d365fo_file] 🔧 restored after '${operation}': ${preserved.restored.join(', ')}`,
            );
            preservationNote = renderPreservationNote(preserved.restored);
            postImage = preserved.xml;
          }
          // …and did the thing the caller actually asked for survive? Same file
          // read, the other half of the question.
          preservationNote += renderClaimCheck(
            claimedMarkerFor(operation, args as unknown as Record<string, unknown>),
            postImage,
          );
        }
      } catch (e) {
        // Advisory. A guard that turns a good write into a reported failure is a
        // worse defect than the one it guards against.
        console.error(`[modify_d365fo_file] preservation guard skipped: ${e}`);
      }
    }

    // Advisory X++ select-statement lint on the source just written (add-method /
    // replace-code etc.). Non-blocking: surfaces a likely "WHERE after join" mistake
    // up front instead of letting it become a build error the agent hunts by hand.
    const writtenXpp = args.sourceCode ?? (args as any).methodCode ?? args.newCode;
    const xppLintWarnings = lintXppSelect(writtenXpp);
    const xppLintNote = xppLintWarnings.length > 0 ? `\n\n${xppLintWarnings.join('\n\n')}` : '';

    // One read back of what is now on disk, used for both of the notes below.
    const afterContent = writtenXpp || replaceCodeBefore !== null
      ? await readForMatching(actualFilePath)
      : null;

    // The offline rule set on the same text. The object's <Declaration> supplies
    // the class header a method snippet lacks; without it, fewer rules apply.
    const xppRuleNote = writtenXpp ? validateWrittenXpp(writtenXpp, afterContent, operation === 'replace-code' ? args.oldCode : undefined) : '';

    const changedLinesNote = replaceCodeBefore !== null && afterContent !== null
      ? renderChangedLines(replaceCodeBefore, afterContent)
      : '';

    // Two BP rules fire on a field that compiles perfectly, so they are invisible
    // until a BP run several steps later — and one of them (the label copy) then
    // needs new labels, i.e. rework of what was just written. Say it here instead.
    //
    // The field-group note used to spell out a whole follow-up call, so the agent
    // made one: every add-field manufactured a second round trip. It now points at
    // operations[], where the group entry travels in the SAME call as the field —
    // and stays quiet when that call already carries one.
    // A skip wrote nothing: every trailer below that describes the write would
    // describe one that did not happen (runModifyBatch drops them the same way).
    const wasSkipped = bridgeResult.skipped === true;

    // Settled here, so the failure path in modifyD365FileTool leaves it alone. A success
    // can still have changed nothing (a value already set, an idempotent writer that
    // does not say skipped): the bytes decide, as they do on the failure path.
    backup.settled = true;
    const keepBackup = !!backup.pending && !wasSkipped && !(await fileUnchangedSince(backup.pending));
    if (backup.pending && !keepBackup) await discardBackup(backup.pending);
    const backupNote = keepBackup ? keptBackupNote(backup.pending!) : '';

    let addFieldBpNote = '';
    if (!wasSkipped && operation === 'add-field' && (objectType === 'table' || objectType === 'table-extension')) {
      const notes: string[] = [];
      // Silent when the group entry is already in this batch — the advice has
      // been taken, and repeating it teaches the agent that these warnings do
      // not track what it actually did.
      //
      // batchAdvice, when present, decides: only the batch can see that three
      // add-field entries want ONE paragraph naming three fields, and that a
      // field whose group entry sits two lines below needs no paragraph at all.
      // peerOperations stays the fallback for a call that carries no batchAdvice.
      const advice = args.batchAdvice;
      const groupEntryInBatch = (args.peerOperations ?? []).includes('add-field-to-field-group');
      const suppressGroupNote = advice
        ? advice.suppressFieldGroupNote === true
        : groupEntryInBatch;
      const coveredFields = advice?.fieldGroupNoteFields?.length
        ? advice.fieldGroupNoteFields
        : (args.fieldName ? [args.fieldName] : []);
      if (!suppressGroupNote) {
        notes.push(
          `⚠️ BP: a table field must belong to a field group (BPErrorTableFieldNotInFieldGroup)` +
          `${coveredFields.length > 1 ? ` — applies to ${coveredFields.join(', ')}` : ''}. ` +
          `Send the group entry in the SAME call next time — d365fo_file(action="modify", ` +
          `objectType="${objectType}", objectName="${objectName}", operations=[{operation:"add-field", …}, ` +
          `{operation:"add-field-to-field-group", fieldName:"${coveredFields[0] ?? args.fieldName}", fieldGroupName:"<group>"}]).`,
        );
      }
      if ((args as any).fieldEnumType) {
        notes.push(
          `⚠️ BP: the field's Label must be a DIFFERENT label id than the enum's own label ` +
          `(BPErrorFieldLabelIsCopyOfEnumLabel) — same visible text is fine, same id is not.`,
        );
      }
      addFieldBpNote = notes.length > 0 ? `\n\n${notes.join('\n')}` : '';
    }

    // A field group already rendered on a form via <DataGroup> puts the field on
    // that form by itself — said now, before a form extension gets created for it.
    // And when the group is rendered by nothing, say THAT, naming the groups that
    // are: a new group on a table extension reaches no form on its own, and an
    // agent that does not know it goes and builds the form extension anyway.
    let fieldGroupRenderNote = '';
    if (
      !wasSkipped &&
      (operation === 'add-field-to-field-group' || operation === 'add-field-group') &&
      (objectType === 'table' || objectType === 'table-extension') &&
      (args as any).fieldGroupName
    ) {
      const baseTableName = objectType === 'table' ? objectName : objectName.split('.')[0];
      const groupName = (args as any).fieldGroupName as string;
      if (operation === 'add-field-to-field-group' && args.fieldName) {
        fieldGroupRenderNote = await timer.time('field-group render probe', () =>
          describeFieldGroupRendering(baseTableName, groupName, args.fieldName!, symbolIndex));
      }
      if (!fieldGroupRenderNote) {
        fieldGroupRenderNote = await timer.time('field-group reach probe', () =>
          describeUnrenderedFieldGroup(baseTableName, groupName, symbolIndex));
      }
      // The group is the BASE table's (a <FieldGroupExtensions> entry): the one
      // sentence that keeps the developer from assuming it reaches a form.
      if (
        !fieldGroupRenderNote &&
        operation === 'add-field-to-field-group' &&
        objectType === 'table-extension' &&
        (await baseObjectDefinesFieldGroup(baseTableName, groupName, symbolIndex))
      ) {
        fieldGroupRenderNote = await timer.time('base field-group unrendered probe', () =>
          warnBaseFieldGroupUnrendered(baseTableName, groupName, symbolIndex));
      }
    }

    // Written, not refused — but name the existing bindings (formDataSourceNote.ts).
    const dataSourceTableNote = !wasSkipped && bridgeResult.success && operation === 'add-data-source'
      ? await timer.time('data-source table probe', () => describeTableAlreadyBound(actualFilePath,
          objectType, objectName, (args as any).dataSourceName, (args as any).dataSourceTable, symbolIndex))
      : '';

    // Corrections the server applied on its own. Kept in the payload so the agent
    // learns the correct form for next time and the write stays auditable.
    const autoCorrectNote = autoCorrectNotes.length > 0
      ? `\n\n${autoCorrectNotes.map(n => `📝 Note: ${n}`).join('\n')}\n` +
        `(Pass autoCorrect=false to have corrections like this raise an error instead.)`
      : '';

    // Inside a batch every one of the trailers below is the SAME answer about the
    // SAME file, and each entry re-ran the work to produce it: a 20-operation
    // batch stat()ed one file 20 times, re-parsed it into the symbol index 20
    // times, and repeated ~250 chars of trailer 20 times. runModifyBatch does all
    // of it once, after the loop — it is told which file to do it for through
    // `outcome` below.
    const inBatch = Array.isArray(args.peerOperations);
    if (outcome) {
      outcome.filePath = actualFilePath;
      outcome.objectType = objectType;
      outcome.objectName = objectName;
      outcome.modelName = modelName || getConfigManager().getModelName() || undefined;
      outcome.skipped = wasSkipped;
    }

    // Re-index the modified object in-process. A modify changes the symbols the
    // index holds (a renamed field, a new method), and the parser is right here —
    // making the agent spend a round trip on update_symbol_index for a file this
    // process just wrote, and another on the lookup that failed for want of it,
    // was pure waste.
    const indexNote = inBatch || wasSkipped ? '' : await timer.time('symbol index upsert',
      () => upsertWrittenFileIntoIndex(actualFilePath, context));

    // Verify the write here rather than leaving the caller to spend a
    // verify_d365fo_project round trip asking what this call already knows.
    // The project path resolved inside the addToProject branch is block-scoped,
    // and a modify commonly runs with addToProject off — re-resolve it here so the
    // .rnrproj check still happens (config reads are cached).
    const verifyProjectPath =
      args.projectPath || (await getConfigManager().getProjectPath()) || undefined;
    // membershipOf returns undefined for a type with no Ax* folder (a model
    // descriptor), so no .rnrproj question is asked about one. The guard lives
    // there rather than here because this is not the only call site — the batch
    // wrapper in d365foFile.ts asks the same question.
    const verifyNote = inBatch || wasSkipped ? '' : renderWriteVerification(
      await timer.time('write verification', () => verifyWrittenFile(
        actualFilePath,
        verifyProjectPath,
        membershipOf(objectType, objectName, modelName || getConfigManager().getModelName()),
      )),
    );
    const bpNote = await timer.time('inline BP check',
      () => runInlineBpCheck((args as any).bpCheck, objectType, objectName, context));
    // A modify can INTRODUCE an out-of-order element — an insertion at the wrong
    // offset is exactly the #979 defect — and the deserializer drops those in
    // silence. Only checkable after the operation has applied (#989).
    const formOrderNote = await timer.time('form element order',
      () => verifyFormElementOrder(actualFilePath, objectType));
    // Is what this operation asked for in the file? No bridge round trip, every object type (#1161).
    const readBackNote = wasSkipped ? '' : await timer.time('read-back comparison', () => readBackAfterModify(actualFilePath, operation, objectType,
      args as unknown as Record<string, unknown>, preservationNote, s => countTopLevelMethodBodies(s) > 1 ? splitTopLevelMethodBodies(s).map(extractMethodNameFromSource) : null));

    return {
      content: [
        {
          type: 'text',
          text:
            // A skip is not an application. Saying "✅ … applied" over a write the
            // provider declined is how three dropped data sources read as three
            // successes; a skip keeps the bridge's own message, which carries the
            // reason.
            //
            // An applied write says only what varies with the call, plus the one
            // fixed tail below. Gone: "— applied via IMetadataProvider.Update()"
            // (or "via this server's XML writer") and a `🔧 API: ✅ <thing> added
            // via <Api>` line restating the headline.
            (bridgeResult.skipped
              ? `⏭️ ${operation} on ${objectType} "${objectName}" — SKIPPED, nothing was written${crossModelNotice}${autoCorrectNote}\n`
              : `✅ ${operation} on ${objectType} "${objectName}"${crossModelNotice}${autoCorrectNote}\n`) +
            `**File:** ${actualFilePath}${tagsNote}${addControlNote}${generationNote}${bridgeValidation}${projectMessage}` +
            (bridgeResult.skipped ? `\n${bridgeResult.message}` : bridgeMessageNote(bridgeResult.message, actualFilePath)) +
            `${preservationNote}${changedLinesNote}${xppLintNote}${xppRuleNote}${addFieldBpNote}${fieldGroupRenderNote}${dataSourceTableNote}${backupNote}${verifyNote}${indexNote}${bpNote}${formOrderNote}${readBackNote}${timer.render()}` +
            // "Review changes in Visual Studio" is not something the caller can act
            // on, and it rode along on every write.
            (ignoredParamsWarning ? `\n\n${ignoredParamsWarning}` : '') +
            // Fixed, but measured: see the create tail in createD365File.ts. Not in a
            // batch (runModifyBatch emits one for the call) or after a skip.
            (inBatch || bridgeResult.skipped
              ? ''
              : `\n\nNext: build_d365fo_project(bpCheck:true) — builds and runs the best-practice check in one call.` +
                renderBatchEditHint(objectType, objectName)),
        },
      ],
    };

  } catch (error) {
    // A parameter of the RIGHT name but the WRONG shape used to escape to the
    // generic message below, which renders a ZodError as its raw issue array:
    //
    //   ❌ Error modifying D365FO file: [ { "expected": "object", "code":
    //     "invalid_type", "path": [ "indexFields", 0 ], … } ]
    //
    // observed live on add-index called with indexFields: ["ProbeId"] instead of
    // [{fieldName:"ProbeId"}]. The published schema promises "A missing/wrong one
    // returns that COMPLETE spec — follow it, do not guess", and the missing-param
    // path above keeps that promise; this one did not, so the caller either guessed
    // or spent a round trip on get_knowledge to find out what it already asked for.
    //
    // normalizeModifyArgs now reshapes the single-reading cases before validation,
    // so this branch is reached by autoCorrect=false callers and by shapes that
    // genuinely have more than one reading — both of which want the spec.
    const rawArgs = (request.params.arguments ?? {}) as Record<string, unknown>;
    const opName = typeof rawArgs.operation === 'string' ? rawArgs.operation : undefined;
    if (error instanceof z.ZodError && opName) {
      const issues = error.issues
        .map(i => `  • ${i.path.join('.') || '(root)'}: ${i.message}`)
        .join(String.fromCharCode(10));
      return {
        content: [{
          type: 'text',
          text:
            `❌ '${opName}': a parameter does not match the contract.\n` +
            issues + '\n\n' +
            renderOpSpec(opName),
        }],
        isError: true,
      };
    }
    return {
      content: [
        {
          type: 'text',
          text: `❌ Error modifying D365FO file: ${error instanceof Error ? error.message : 'Unknown error'}`,
        },
      ],
      isError: true,
    };
  }
}

// ── Auto-create for a modify that names an extension nobody has created yet ──

/**
 * Base-object names an extension name can refer to, best guess first.
 *
 * Dot notation (`CustTable.FmExtension`) says it outright. The element-style
 * class form (`CustTable_Extension`, `CustTableFm_Extension`) carries the model
 * infix in front of the word, so the plain strip is tried first and the
 * infix-stripped form after it - both are real spellings this repo produces.
 */
export function baseObjectNameCandidates(objectName: string, modelName?: string): string[] {
  const dot = objectName.indexOf('.');
  if (dot > 0) return [objectName.slice(0, dot)];
  if (!/extension$/i.test(objectName)) return [];

  const stripped = objectName.slice(0, -'Extension'.length).replace(/_+$/, '');
  if (!stripped) return [];
  const out = [stripped];
  const prefix = resolveObjectPrefix(modelName ?? '');
  // The model token too: model-name style (and naming.prefixSource=none, which
  // forces it) writes Base_Model_Extension, whose base is Base.
  const modelToken = modelName ? normalizeModelToken(modelName) : '';
  for (const token of [deriveExtensionInfix(prefix, modelName), prefix, modelToken]) {
    if (!token) continue;
    if (stripped.toLowerCase().endsWith(token.toLowerCase())) {
      const shorter = stripped.slice(0, -token.length).replace(/_+$/, '');
      if (shorter && !out.includes(shorter)) out.push(shorter);
    }
  }
  return out;
}

/** The call to send when the server may not create the extension on its own. */
function renderCreateWithOperations(
  objectType: string,
  objectName: string,
  operation: string,
  args: Record<string, unknown>,
): string {
  const spec = D365FO_FILE_OP_SPECS[operation];
  const params = [...(spec?.required ?? []), ...(spec?.optional ?? [])]
    .filter(name => args[name] !== undefined)
    .map(name => `${name}: ${JSON.stringify(args[name])}`);
  return (
    `d365fo_file(action="create", objectType="${objectType}", objectName="${objectName}", ` +
    `operations:[{operation: "${operation}"${params.length ? ', ' + params.join(', ') : ''}}])`
  );
}

interface MissingExtensionVerdict {
  /** The extension to create before the edit can run. */
  createFirst?: { objectType: string; objectName: string };
  /** Complete reply to return instead: it must not be created on our behalf. */
  refusal?: string;
}

/**
 * Decide whether a modify that found no file is really a missing extension.
 *
 * Only ever for an "-extension" objectType whose BASE object exists: without a
 * base there is nothing to extend, and the "not found" answer with its lookup
 * options is then the right one. Never for a plain object - a modify naming a
 * table that does not exist is a mistake, not a missing scaffold.
 *
 * Grounding is re-checked against the CREATE that would follow. It is the same
 * token and the same object the modify was already gated on, so in practice it
 * passes; the explicit check is what guarantees that turning GROUNDING_ENFORCE
 * on cannot be side-stepped by asking for a modify instead of a create. When it
 * refuses, the reply is the exact create call to send by hand.
 */
async function missingExtensionVerdict(
  args: Record<string, unknown>,
  objectType: string,
  objectName: string,
  operation: string,
  symbolIndex: any,
): Promise<MissingExtensionVerdict> {
  const modelName = (args.modelName as string | undefined) || getConfigManager().getModelName() || undefined;
  const baseType = objectType.slice(0, -'-extension'.length);
  const packagePath = args.packagePath as string | undefined;

  let baseFound: string | null = null;
  for (const candidate of baseObjectNameCandidates(objectName, modelName)) {
    baseFound = await resolveD365FileByName(symbolIndex, baseType, candidate, undefined, packagePath);
    // The name lookup reads security types in the configured model only, and the
    // base of a role extension is usually Microsoft's: ask the index as well.
    if (!baseFound && baseType.startsWith('security-')) baseFound = await findBaseObjectXml(baseType, candidate, symbolIndex);
    if (baseFound) break;
  }
  // Nothing to extend — fall through to the ordinary "file not found" answer,
  // whose lookup options are exactly what a mistyped base name needs.
  if (!baseFound) return {};

  const groundingRefusal = enforceGrounding(
    args.groundingToken as string | undefined,
    `d365fo_file(action="create", objectType="${objectType}", objectName="${objectName}")`,
    objectName,
  );
  if (groundingRefusal) {
    return {
      refusal:
        `❌ ${objectType} "${objectName}" does not exist yet, and GROUNDING_ENFORCE=true means it ` +
        `cannot be created on your behalf without a groundingToken for it.\n\n` +
        `Create it and apply the same edit in ONE call:\n  ` +
        renderCreateWithOperations(objectType, objectName, operation, args) +
        `\n\n(prepare(mode="change", objectName="${objectName}") returns the groundingToken.)`,
    };
  }

  return { createFirst: { objectType, objectName } };
}

/** Object types whose members belong to a Microsoft-owned host object. */
const EXTENSION_OBJECT_TYPES = new Set([
  'table-extension', 'form-extension', 'enum-extension', 'edt-extension',
  'view-extension', 'query-extension', 'map-extension', 'data-entity-extension',
  'class-extension', 'menu-extension',
  'menu-item-display-extension', 'menu-item-action-extension', 'menu-item-output-extension',
  'security-duty-extension', 'security-role-extension',
]);

/**
 * Which `args` key each operation mints a NEW member name in, for extensions.
 *
 * Deliberately absent:
 *  - every method operation. A CoC/extension-class method name must MATCH the
 *    base method it wraps (`public void insert() { next insert(); }`) — renaming
 *    it turns an override into a dead method that never runs.
 *  - add-field-to-field-group's fieldGroupName. That names an EXISTING, usually
 *    Microsoft-owned group being extended; prefixing it would point the write at
 *    a group that does not exist.
 *  - every remove-/modify- operation, which addresses members that already exist
 *    under whatever name they were created with.
 */
const EXTENSION_MEMBER_NAME_ARG: Record<string, string> = {
  'add-field': 'fieldName',
  'add-index': 'indexName',
  'add-full-text-index': 'indexName',
  'add-field-group': 'fieldGroupName',
  'add-enum-value': 'enumValueName',
};

/**
 * Extensions of `baseObject` that already live in `model` — so the cross-model
 * refusal can point at the extension the active model ALREADY has instead of
 * telling the agent to create a second one next to it.
 *
 * Reads `extension_metadata`, which is indexed on base_object_name and small
 * enough that COLLATE NOCASE here costs nothing (unlike the 1M-row symbols
 * table). Best-effort: a missing table or unbuilt index yields no suggestions,
 * never an error — the refusal itself does not depend on it.
 */
function findExtensionsInModel(
  symbolIndex: any,
  baseObject: string,
  model: string,
): ExistingExtension[] {
  if (!baseObject || !model) return [];
  try {
    const rdb = symbolIndex?.getReadDb?.();
    if (!rdb) return [];
    const rows = rdb.prepare(
      `SELECT extension_name AS name, extension_type AS type
         FROM extension_metadata
        WHERE base_object_name = ? COLLATE NOCASE
          AND model = ? COLLATE NOCASE
        LIMIT 5`,
    ).all(baseObject, model) as ExistingExtension[];
    return rows ?? [];
  } catch {
    return [];
  }
}

/**
 * Prefix the new member name this operation carries, when writing into an
 * extension. Mutates `args` in place and returns a note for the response (empty
 * when nothing changed), so the agent learns the real name and addresses the
 * member correctly in its next call.
 *
 * Idempotent: a name that already carries the prefix — in either the underscore
 * or the bare form, case-insensitively — is left untouched, so an agent that
 * prefixes by hand does not end up with DEMO_DEMO_Foo.
 */
export function applyExtensionMemberPrefix(
  args: Record<string, any>,
  objectType: string,
  operation: string,
  modelName: string,
): string {
  if (!EXTENSION_OBJECT_TYPES.has(objectType)) return '';

  const argKey = EXTENSION_MEMBER_NAME_ARG[operation];
  if (!argKey) return '';

  const original = args[argKey];
  if (typeof original !== 'string' || original.trim().length === 0) return '';

  const token = resolveRegularObjectPrefixToken(modelName);
  if (!token) return '';

  const bare = token.replace(/_+$/, '');
  const lower = original.toLowerCase();
  if (lower.startsWith(token.toLowerCase()) || lower.startsWith(bare.toLowerCase())) return '';

  const prefixed = `${token}${original.charAt(0).toUpperCase()}${original.slice(1)}`;
  args[argKey] = prefixed;
  console.error(`[modifyD365File] Extension member prefixed: ${original} → ${prefixed} (model ${modelName})`);

  return (
    `\n\n> 🔖 Named \`${prefixed}\` — members added to an extension carry model ` +
    `"${modelName}"'s prefix \`${token}\`. Use that name in later calls.`
  );
}

/** Field names declared by a table extension's own `<Fields>`, as spelled there. */
function extensionFieldNames(xml: string): string[] {
  const names: string[] = [];
  // <Name> is the first child of every <AxTableField>, so a non-greedy hop from
  // the opening tag to the first Name reads one field name per block. Field
  // GROUP entries use <DataField>, so they cannot be picked up by accident.
  for (const m of xml.matchAll(/<AxTableField\b[^>]*>[\s\S]*?<Name>([^<]+)<\/Name>/g)) {
    names.push(m[1].trim());
  }
  return names;
}

/** Whether the base table declares a field of this name. */
function baseTableDeclaresField(xml: string, fieldName: string): boolean {
  const needle = fieldName.trim().toLowerCase();
  return extensionFieldNames(xml).some(n => n.toLowerCase() === needle);
}

/**
 * Point `add-field-to-field-group` at the field that actually exists.
 *
 * add-field on an extension renames what it adds — `QualityTier` becomes
 * `CtsoSK_QualityTier`, because a member added to someone else's table has to
 * carry your prefix — and says so in the response. The group entry that follows
 * it names the SAME field, and it was left exactly as the caller spelled it:
 * applyExtensionMemberPrefix mints names for new members and this operation
 * mints none, so it is correctly absent from EXTENSION_MEMBER_NAME_ARG.
 *
 * The result was a dangling reference. The bridge validates no DataField, so
 * `<DataField>QualityTier</DataField>` was written against a field named
 * `CtsoSK_QualityTier`, reported as applied, and the group silently pointed at
 * nothing. Sending both operations in ONE call — which every add-field response
 * tells the agent to do — hit it every time.
 *
 * Blind prefixing is the wrong repair: a group extension may perfectly well
 * carry a BASE-table field, which has no prefix. So this corrects only the case
 * with one reading — the name as given is not a field of the extension, the
 * prefixed name is, and the base table has no field by the given name either.
 * Anything else is left untouched.
 *
 * Advisory, like every other auto-correction: it runs before a write that is
 * perfectly capable of succeeding without it, so anything unreadable — the
 * extension file, the base table, the prefix rules — means "no correction", not
 * a failed modify.
 */
export async function resolveFieldNameForFieldGroup(
  args: Record<string, any>,
  objectType: string,
  operation: string,
  modelName: string,
  actualFilePath: string,
  symbolIndex: any,
): Promise<string> {
  if (operation !== 'add-field-to-field-group' || objectType !== 'table-extension') return '';

  const given = args.fieldName;
  if (typeof given !== 'string' || given.trim().length === 0) return '';

  try {
    const token = resolveRegularObjectPrefixToken(modelName);
    if (!token) return '';
    const bare = token.replace(/_+$/, '');
    const lower = given.toLowerCase();
    if (lower.startsWith(token.toLowerCase()) || lower.startsWith(bare.toLowerCase())) return '';

    const extensionXml = await fs.readFile(actualFilePath, 'utf-8');
    const fields = extensionFieldNames(extensionXml);
    // Already a field of this extension — nothing to correct.
    if (fields.some(n => n.toLowerCase() === lower)) return '';

    const prefixed = `${token}${given.charAt(0).toUpperCase()}${given.slice(1)}`;
    const match = fields.find(n => n.toLowerCase() === prefixed.toLowerCase());
    if (!match) return '';

    // A base-table field of the given name makes both readings valid; say
    // nothing and let the caller's spelling stand.
    const baseTable = String(args.objectName ?? '').split('.')[0];
    if (baseTable) {
      const baseXml = await findBaseObjectXml('table', baseTable, symbolIndex);
      if (baseXml && baseTableDeclaresField(baseXml, given)) return '';
    }

    args.fieldName = match;
    console.error(`[modifyD365File] Field-group entry retargeted: ${given} → ${match}`);
    return (
      `'${given}' is not a field of this extension, but '${match}' is — the group entry now points at it. ` +
      `Members added to an extension carry the model's prefix \`${token}\`; use that name when referring to them.`
    );
  } catch {
    return '';
  }
}

/**
 * Find D365FO file path
 */
async function findD365File(
  symbolIndex: any,
  objectType: string,
  objectName: string,
  modelName?: string,
  _workspacePath?: string,
  explicitFilePath?: string,
  packagePath?: string,
): Promise<string | null> {
  // Explicit path bypasses all lookup — use when caller knows the exact location
  // (e.g. the path was returned by create_d365fo_file).
  if (explicitFilePath) {
    return explicitFilePath;
  }

  // Resolve by the given name first; if that misses, retry once with the model
  // prefix applied. create_d365fo_file auto-prefixes new object names (e.g.
  // "RentEquipmentTable" → "ContosoRentEquipmentTable"), so a modify call with the bare
  // name would otherwise fail to locate the file. The bridge object name is then
  // re-derived from the resolved file's basename, so the prefixed name flows through.
  const direct = await resolveD365FileByName(symbolIndex, objectType, objectName, modelName, packagePath);
  if (direct) return direct;

  // Retry under the name `create` would have written the file as.
  //
  // The old retry here called applyObjectPrefix and explicitly skipped every
  // "-extension" type, so `modify(objectType: "table-extension", objectName:
  // "PurchTable")` never looked for "PurchTable.CtsoExtension" — the exact file
  // `create` had produced from those same two arguments, whose path it had
  // printed one call earlier. The answer was "File not found for
  // table-extension", and the only way out was passing filePath by hand.
  // normalizeObjectName is what create uses, so the two now agree by
  // construction rather than by two implementations staying in sync.
  const effectiveModel = modelName || getConfigManager().getModelName() || undefined;
  const normalized = normalizeObjectName(objectName, objectType, effectiveModel);
  if (normalized && normalized.toLowerCase() !== objectName.toLowerCase()) {
    const viaNormalized = await resolveD365FileByName(symbolIndex, objectType, normalized, modelName, packagePath);
    if (viaNormalized) {
      console.error(`[modifyD365File] '${objectName}' not found — resolved via normalized name '${normalized}'`);
      return viaNormalized;
    }
  }
  return null;
}

/** Resolve a D365FO file by an exact object name (symbol DB, then filesystem). */
async function resolveD365FileByName(
  symbolIndex: any,
  objectType: string,
  objectName: string,
  modelName?: string,
  packagePath?: string,
): Promise<string | null> {
  // Symbol DB only indexes a subset of types — for the rest go straight to filesystem.
  const dbTypeMap: Record<string, string> = {
    class: 'class',
    table: 'table',
    form: 'form',
    enum: 'enum',
    query: 'query',
    view: 'view',
  };

  const symbolType = dbTypeMap[objectType];

  // Query database when a symbol type mapping exists
  if (symbolType) {
    let dbResult: string | null = null;
    const rdb = symbolIndex.getReadDb();
    if (modelName) {
      const stmt = rdb.prepare(`
        SELECT file_path
        FROM symbols
        WHERE type = ? AND name = ? AND model = ?
        LIMIT 1
      `);
      const row = stmt.get(symbolType, objectName, modelName);
      dbResult = row ? row.file_path : null;
    } else {
      // No modelName specified — prefer the user's configured model to avoid
      // accidentally resolving to a standard Microsoft model (issue #369).
      const configuredModel = getConfigManager().getModelName();
      if (configuredModel) {
        const stmtPref = rdb.prepare(`
          SELECT file_path
          FROM symbols
          WHERE type = ? AND name = ? AND model = ?
          LIMIT 1
        `);
        const prefRow = stmtPref.get(symbolType, objectName, configuredModel);
        dbResult = prefRow ? prefRow.file_path : null;
      }
      if (!dbResult) {
        // Fallback: any model (still guarded by the standard-model check after findD365File)
        const stmt = rdb.prepare(`
          SELECT file_path
          FROM symbols
          WHERE type = ? AND name = ?
          ORDER BY model
          LIMIT 1
        `);
        const row = stmt.get(symbolType, objectName);
        dbResult = row ? row.file_path : null;
      }
    }

    // Only trust the DB path when it is an absolute .xml/.xpp path that actually
    // exists on disk. The DB file_path column stores paths from the CI build agent
    // (e.g. C:\home\vsts\work\...) which are never accessible at runtime. Relative
    // paths (e.g. "ContosoExt/ContosoExt/AxClass/Foo.xml") also come from this source
    // and cannot be used directly.
    // Fall through to findD365FileOnDisk which builds the correct absolute path from config.
    //
    // Use cross-platform absolute detection so that Windows-style drive paths (C:\...)
    // are recognised as absolute even when the server runs on Linux/macOS (path.isAbsolute
    // returns false for Windows paths on POSIX hosts, causing spurious fallback loops).
    const isAbsoluteXPlat = (p: string) =>
      path.isAbsolute(p) || /^[a-zA-Z]:[\\/]/.test(p) || /^\\\\/.test(p);
    // Guard against a poisoned file_path: index* functions (e.g. indexEnums,
    // indexEdts) fall back to the pre-extracted JSON cache file's own path when the
    // cached object has no `sourcePath` (this is the documented, legacy shape for
    // enums/EDTs — `{ raw: "<xml>..." }`, no sourcePath at all). That cache file is
    // itself a real, accessible file on disk, so the plain existence check below
    // would wrongly trust it as the write target. Reject anything that isn't the
    // real AOT source file so we fall through to findD365FileOnDisk instead.
    const looksLikeAotSourceFile = (p: string) =>
      /\.(xml|xpp)$/i.test(p);
    if (dbResult && isAbsoluteXPlat(dbResult) && looksLikeAotSourceFile(dbResult)) {
      try {
        await import('fs').then(m => m.promises.access(dbResult!));
        return dbResult;
      } catch {
        // Absolute path from DB but not accessible — fall through to filesystem lookup
        console.error(`[modifyD365File] DB path not accessible: ${dbResult} — falling back to filesystem lookup`);
      }
    } else if (dbResult && isAbsoluteXPlat(dbResult)) {
      console.error(`[modifyD365File] DB returned a non-AOT-source path (likely a stale metadata cache entry): ${dbResult} — falling back to filesystem lookup`);
    } else if (dbResult) {
      console.error(`[modifyD365File] DB returned relative path: ${dbResult} — falling back to filesystem lookup`);
    }
  }

  // Filesystem fallback: handles newly created files not yet in the symbol index,
  // and all types not covered by the symbol DB (edt, report, extensions, security, menu …).
  return findD365FileOnDisk(objectType, objectName, modelName, packagePath);
}

// ─── Form parent-control auto-resolution ────────────────────────────────────
//
// When add-control is called with a fuzzy parentControl (e.g. "general"),
// these helpers find the base form XML, walk the control hierarchy, and return
// the exact control name so the caller never has to call get_object_info(form) first.

interface ResolvedControl {
  name: string;
  parentName: string | null;
  pathStr: string;
}

/**
 * Recursively walk an AxFormControl node forest and collect every control.
 */
function walkFormControls(
  nodes: any[],
  out: ResolvedControl[],
  parentName: string | null,
  pathParts: string[],
): void {
  for (const node of nodes) {
    if (!node || typeof node !== 'object') continue;
    const name: string = Array.isArray(node.Name) ? node.Name[0] : (node.Name ?? '');
    if (!name) continue;
    const currentPath = [...pathParts, name];
    out.push({ name, parentName, pathStr: currentPath.join(' › ') });
    const cn = Array.isArray(node.Controls) ? node.Controls[0] : node.Controls;
    if (cn?.AxFormControl) {
      const children = Array.isArray(cn.AxFormControl) ? cn.AxFormControl : [cn.AxFormControl];
      walkFormControls(children, out, name, currentPath);
    }
  }
}

/**
 * Extract all controls from a parsed AxForm xmlObj.
 */
function allControlsFromFormXmlObj(xmlObj: any): ResolvedControl[] {
  const results: ResolvedControl[] = [];
  const axForm = xmlObj.AxForm;
  if (!axForm) return results;

  const designNode = Array.isArray(axForm.Design) ? axForm.Design[0] : axForm.Design;
  if (!designNode) return results;

  let rootNodes: any[] = [];
  // AxFormDesign wrapper (standard D365FO 10.0 format)
  if (designNode.AxFormDesign) {
    const fds = Array.isArray(designNode.AxFormDesign) ? designNode.AxFormDesign : [designNode.AxFormDesign];
    for (const fd of fds) {
      const cn = Array.isArray(fd.Controls) ? fd.Controls[0] : fd.Controls;
      if (cn?.AxFormControl) {
        const items = Array.isArray(cn.AxFormControl) ? cn.AxFormControl : [cn.AxFormControl];
        rootNodes = rootNodes.concat(items);
      }
    }
  } else if (designNode.Controls) {
    const cn = Array.isArray(designNode.Controls) ? designNode.Controls[0] : designNode.Controls;
    if (cn?.AxFormControl) {
      rootNodes = Array.isArray(cn.AxFormControl) ? cn.AxFormControl : [cn.AxFormControl];
    }
  }
  walkFormControls(rootNodes, results, null, []);
  return results;
}

// ── Auto-correction helpers ────────────────────────────────────────────────
// A correction is applied ONLY where the failure has exactly one valid reading
// that the server can derive from state it already holds. Everything else keeps
// erroring — a wrong write costs far more than the retry round trip this saves.

/** Record a correction, ignoring a repeat from the bridge auto-refresh retry. */
function noteAutoCorrection(notes: string[], note: string): void {
  if (!notes.includes(note)) notes.push(note);
}

/**
 * The operation parameters that end up as a `<Label>` element, and what the
 * label belongs to (for the note the caller reads back).
 *
 * `propertyValue` is deliberately absent: modify-property's value is generic —
 * it is a TableGroup or a field name just as often as a label — and rewriting it
 * on the strength of the propertyPath would be a guess, not a determined
 * correction.
 */
const LABEL_OP_PARAMS: Array<{ key: string; noun: string; nameKey: string }> = [
  { key: 'fieldLabel', noun: 'field', nameKey: 'fieldName' },
  { key: 'fieldGroupLabel', noun: 'field group', nameKey: 'fieldGroupName' },
  { key: 'enumValueLabel', noun: 'enum value', nameKey: 'enumValueName' },
];

/**
 * Replace raw label TEXT on an operation with a real label reference, reusing an
 * existing label when one already carries that exact text.
 *
 * Same reason as the create path (see autoResolveRawLabels there): in a
 * 1,515-call corpus `labels` was called 268 times against 171 writes, nearly all
 * of it search-then-create in front of a write that already carried the text.
 * A value that is already an `@Ref` is written verbatim and produces no note.
 */
async function autoResolveOperationLabels(
  args: Record<string, unknown>,
  target: AutoLabelTarget,
  symbolIndex?: any,
): Promise<string[]> {
  if (!target.model) return [];
  const notes: string[] = [];

  for (const { key, noun, nameKey } of [...LABEL_OP_PARAMS, ...securityLabelTextParams(args)]) {
    if (!isRawLabelText(args[key])) continue;
    const name = typeof args[nameKey] === 'string' ? args[nameKey] as string : undefined;
    const outcome = await resolveOrCreateLabelRef(
      {
        text: args[key] as string,
        what: `${noun}${name ? ` "${name}"` : ''}`,
        // Only a FIELD's label can collide with an enum's own label; a field
        // group or an enum value has no enum behind it.
        enumType: key === 'fieldLabel' && typeof args.fieldEnumType === 'string'
          ? args.fieldEnumType as string
          : undefined,
      },
      target,
      symbolIndex,
    );
    if (!outcome) continue;
    if (outcome.ref) args[key] = outcome.ref;
    notes.push(outcome.note);
  }

  return notes;
}

/**
 * add-field was given an XML element name as fieldType. For the *Enum element
 * — and only that one — the intent is unambiguous ("this field is enum-typed"),
 * so the enum name is all that is missing. It comes from the payload itself
 * (fieldEnumType), or from the field name when the symbol index confirms an enum
 * of exactly that name. Anything else returns undefined and the call still fails.
 */
function resolveEnumForFieldElement(
  fieldTypeElement: string,
  explicitEnumType: string | undefined,
  fieldNameCandidates: readonly (string | undefined)[],
  symbolIndex: any,
): string | undefined {
  if (!/Enum$/i.test(fieldTypeElement)) return undefined;
  if (explicitEnumType) return explicitEnumType;

  for (const candidate of fieldNameCandidates) {
    if (!candidate) continue;
    try {
      const row = symbolIndex.getReadDb().prepare(
        `SELECT name FROM symbols WHERE type = 'enum' AND name = ? COLLATE NOCASE LIMIT 1`
      ).get(candidate) as { name?: string } | undefined;
      // Use the INDEXED spelling — the caller's casing may differ from the AOT name.
      if (row?.name) return row.name;
    } catch { /* index unavailable — no derivation, keep erroring */ }
  }
  return undefined;
}

/** The bridge's add-field-to-field-group refusal that names extendBaseFieldGroup as its fix. */
function isBaseFieldGroupMissError(message: string | undefined): boolean {
  if (!message) return false;
  return /field group .* not found on table-extension/i.test(message)
    && /extendBaseFieldGroup=true/i.test(message);
}

/**
 * Resolve a possibly-fuzzy `parentControl` value to the exact control name in the base form.
 *
 * Returns:
 *  { resolved, pathStr }   — unique case-insensitive substring match (use this name)
 *  { multiple }            — ambiguous (return candidates to caller)
 *  null                    — form not found or no controls matched; caller uses original value
 */
async function resolveParentControl(
  extensionObjectName: string,
  parentControlQuery: string,
  symbolIndex: any,
  explicitBaseFormName?: string,
): Promise<{ resolved: string; pathStr: string } | { multiple: ResolvedControl[] } | null> {
  // Base form name: "CustTable.MyExt" → "CustTable"
  const baseFormName = explicitBaseFormName || extensionObjectName.split('.')[0];
  if (!baseFormName) return null;

  const xmlContent = await findBaseFormXml(baseFormName, symbolIndex);
  if (!xmlContent) return null;

  let xmlObj: any;
  try { xmlObj = await parseStringPromise(xmlContent); } catch { return null; }

  const all = allControlsFromFormXmlObj(xmlObj);
  const lq = parentControlQuery.toLowerCase();
  const matches = all.filter(c => c.name.toLowerCase().includes(lq));

  if (matches.length === 0) return null; // No match — caller proceeds with original
  if (matches.length === 1) return { resolved: matches[0].name, pathStr: matches[0].pathStr };

  // Multiple substring matches — try an exact case-insensitive match first
  const exact = matches.filter(c => c.name.toLowerCase() === lq);
  if (exact.length === 1) return { resolved: exact[0].name, pathStr: exact[0].pathStr };

  return { multiple: matches };
}

// This handler has no schema of its own — it is reached through a unified
// tool. Tool registration (name, description, inputSchema) lives in
// src/server/toolSchemas/, one file per published tool, aggregated by
// toolSchemas/index.ts. It is NOT in mcpServer.ts; that file only spreads
// the aggregated array into the ListTools response.

/**
 * Resolve the primitive base type for an EDT by walking the edt_metadata chain.
 * Used by add-field to auto-fill fieldBaseType when the caller omits it.
 * A newly-created EDT not yet in the index returns the EDT name so the bridge
 * can still apply its own name-based heuristics.
 */
function resolveEdtBaseTypeForField(edtName: string, db: any, depth = 0): string {
  const PRIMITIVES = new Set([
    'String', 'Integer', 'Int64', 'Real', 'Date', 'UtcDateTime', 'DateTime',
    'Enum', 'Container', 'Guid', 'GUID',
  ]);
  if (depth > 8) return edtName;
  if (PRIMITIVES.has(edtName)) return edtName;
  try {
    const row = db.prepare(
      `SELECT extends, enum_type FROM edt_metadata WHERE edt_name = ? LIMIT 1`
    ).get(edtName) as { extends: string | null; enum_type: string | null } | undefined;
    if (!row) return edtName; // not yet indexed — let bridge use name heuristics
    if (row.enum_type && !row.extends) return 'Enum';
    if (!row.extends) return edtName;
    if (PRIMITIVES.has(row.extends)) return row.extends;
    return resolveEdtBaseTypeForField(row.extends, db, depth + 1);
  } catch {
    return edtName;
  }
}

/** Lower-case the first character — D365FO convention for a table buffer variable. */
function bufferVarName(tableName: string): string {
  return tableName.charAt(0).toLowerCase() + tableName.slice(1);
}

/**
 * Resolve the EDT/type of a table field from the symbol index so generated
 * find/exist signatures use the correct parameter type. The field's `signature`
 * column stores its EDT name. Returns null when the field is not indexed.
 */
/** Metadata base-type keywords (the stripped i:type, e.g. AxTableFieldString → "String").
 *  These are NOT valid X++ parameter types — a field's signature in the index stores
 *  the base type, not its EDT, so a resolved value matching one of these must be
 *  discarded in favour of the field name (D365 fields are conventionally named after
 *  their EDT, e.g. field ItemId uses EDT ItemId). */
const METADATA_BASE_TYPE_KEYWORDS = new Set([
  'string', 'integer', 'int', 'int64', 'real', 'date', 'time', 'datetime',
  'utcdatetime', 'guid', 'container', 'enum', 'boolean', 'memo',
]);

function isMetadataBaseTypeKeyword(t: string): boolean {
  return METADATA_BASE_TYPE_KEYWORDS.has(t.trim().toLowerCase());
}

/**
 * The form control type to bind to a table field: ComboBox for an enum, the
 * EDT's base type otherwise.
 *
 * This used to be `heuristicEdtBaseType(fieldName)` — a guess from the field's
 * NAME, with a comment saying an index lookup was out of scope because it would
 * mean resolving the data source back to its table. It costs one query:
 * resolveFieldEdt() already answers "what type is field F of table T", and a
 * form data source is conventionally named after its table, which is the case
 * the fallbacks below cover when it is not.
 *
 * The gap it left was enums. A name heuristic has nothing to match on, so an
 * enum field got the String default and became an AxFormStringControl — a text
 * box over an enum. Recovering from that took an undo, a re-create and a
 * re-modify, because a control's type cannot be changed in place.
 */
export function resolveControlTypeForField(
  dataSource: string | undefined,
  dataField: string | undefined,
  db: any,
): string | undefined {
  if (!dataField) return undefined;

  // The field's own AxTableField type is the one thing that cannot be wrong. The EDT chain cannot tell a
  // root Real/Date EDT from a String one (the index stores no primitive for it), so a Real-based EDT used
  // to fall through to the String default and fail the build with "Data type mismatch". Strings and enums
  // stay with the paths below (an enum's control depends on WHICH enum).
  const own = dataSource && db ? getFieldControlMap(db, dataSource).get(dataField.toLowerCase()) : undefined;
  if (own && own.typeValue !== 'String' && own.typeValue !== 'ComboBox' && own.typeValue !== 'CheckBox') return own.typeValue;

  // The field's declared EDT or enum type, via the data source's table. Form
  // data sources are conventionally named after the table they bind.
  const declared = dataSource && db ? resolveFieldEdt(dataSource, dataField, db) : null;

  // resolveEdtBaseType answers "Enum" for an enum-backed EDT, and "Enum" is not
  // a form control type — left as-is it falls through to the String default and
  // reintroduces the text-box-over-an-enum this function exists to stop.
  const asControlType = (baseType: string | undefined): string | undefined =>
    baseType === 'Enum' ? 'ComboBox' : baseType;

  if (declared && db) {
    if (isEnumName(declared, db)) return enumControlType(declared);
    // Which enum, not just "an enum": a NoYes-backed EDT (the overwhelmingly
    // common flag field) is a CheckBox everywhere in the product, and a ComboBox
    // over it compiles fine but reads as a two-item dropdown the designer would
    // never have produced.
    const enumType = resolveEdtEnumType(declared, db);
    if (enumType) return enumControlType(enumType);
    const base = asControlType(resolveEdtBaseType(declared, db));
    if (base) return base;
  }

  // No data source, no index, or an unindexed field: the field name itself is
  // conventionally the EDT or enum name in X++, so try it directly before
  // falling back to the pure name heuristic.
  if (db) {
    if (isEnumName(dataField, db)) return enumControlType(dataField);
    const enumType = resolveEdtEnumType(dataField, db);
    if (enumType) return enumControlType(enumType);
    const base = asControlType(resolveEdtBaseType(dataField, db));
    if (base) return base;
  }
  return asControlType(heuristicEdtBaseType(dataField));
}

/**
 * The form control an enum binds to. Every enum is a ComboBox EXCEPT the boolean
 * ones: D365FO renders NoYes / NoYesId as a CheckBox, and the VS designer emits
 * AxFormCheckBoxControl for such a field. NoYesCombo is deliberately absent — it
 * is the enum you pick precisely when you DO want the dropdown.
 */
const BOOLEAN_ENUMS = new Set(['noyes', 'noyesid']);

function enumControlType(enumName: string): string {
  return BOOLEAN_ENUMS.has(enumName.toLowerCase()) ? 'CheckBox' : 'ComboBox';
}

function resolveFieldEdt(tableName: string, fieldName: string, db: any): string | null {
  try {
    // Canonicalize the parent — `parent_name = ? COLLATE NOCASE` cannot use
    // idx_parent_type_name and scans all 360k field rows (180 s cold). NOCASE
    // on the field name is fine inside the indexed parent+type range.
    const canonical = lookupSymbolNocase(db, tableName)?.name ?? tableName;
    const row = db.prepare(
      `SELECT signature FROM symbols WHERE type = 'field' AND parent_name = ? AND name = ? COLLATE NOCASE LIMIT 1`
    ).get(canonical, fieldName) as { signature: string | null } | undefined;
    const sig = row?.signature?.trim();
    // The signature is the field's EDT/EnumType, but it is a BASE TYPE (e.g. "String") for
    // a field that has neither, and for every field in an index built before the full build
    // stored the EDT. A base-type keyword is not a usable X++ parameter type, so treat it as
    // unresolved — the caller then falls back to the field name, which is conventionally the EDT.
    if (!sig || isMetadataBaseTypeKeyword(sig)) return null;
    return sig;
  } catch {
    return null;
  }
}

/**
 * Generate idiomatic X++ source for a standard table method from a high-level
 * `tableMethodType`. The method name is implied by the type (find/exist/…), so
 * callers need not pass methodName or sourceCode — only tableMethodType (plus
 * tableKeyField for find/exist).
 *
 * Returns the generated method name, source, and an optional advisory note
 * (e.g. when the key field's EDT could not be resolved from the index).
 */
export function generateTableMethodSource(
  tableName: string,
  methodType: 'find' | 'exist' | 'findByRecId' | 'validateWrite' | 'validateDelete' | 'initValue',
  keyField: string | undefined,
  db: any,
): { methodName: string; source: string; note?: string } {
  const buf = bufferVarName(tableName);

  switch (methodType) {
    case 'find':
    case 'exist': {
      if (!keyField) {
        throw new Error(
          `add-table-method with tableMethodType="${methodType}" requires tableKeyField ` +
          `(the primary key field to select on, e.g. tableKeyField="ItemId").`
        );
      }
      const resolvedEdt = resolveFieldEdt(tableName, keyField, db);
      const paramType = resolvedEdt ?? keyField;
      const note = resolvedEdt
        ? undefined
        : `⚠️ Could not resolve the EDT for field "${keyField}" on "${tableName}" from the index — ` +
          `the parameter type defaulted to "${keyField}". Verify it compiles, or pass full sourceCode instead.`;
      const param = `_${bufferVarName(keyField)}`;

      if (methodType === 'find') {
        const source =
          `/// <summary>\n` +
          `/// Finds the <c>${tableName}</c> record for the given ${keyField}.\n` +
          `/// </summary>\n` +
          `/// <param name = "${param}">The ${keyField} value to find.</param>\n` +
          `/// <param name = "_forUpdate">Select the record for update; optional.</param>\n` +
          `/// <returns>The matching <c>${tableName}</c> record; an empty buffer if none exists.</returns>\n` +
          `public static ${tableName} find(${paramType} ${param}, boolean _forUpdate = false)\n` +
          `{\n` +
          `    ${tableName} ${buf};\n` +
          `\n` +
          `    if (${param})\n` +
          `    {\n` +
          `        ${buf}.selectForUpdate(_forUpdate);\n` +
          `\n` +
          `        select firstonly ${buf}\n` +
          `            where ${buf}.${keyField} == ${param};\n` +
          `    }\n` +
          `\n` +
          `    return ${buf};\n` +
          `}`;
        return { methodName: 'find', source, note };
      }

      // exist
      const source =
        `/// <summary>\n` +
        `/// Checks whether a <c>${tableName}</c> record exists for the given ${keyField}.\n` +
        `/// </summary>\n` +
        `/// <param name = "${param}">The ${keyField} value to check.</param>\n` +
        `/// <returns>true if a matching record exists; otherwise false.</returns>\n` +
        `public static boolean exist(${paramType} ${param})\n` +
        `{\n` +
        `    return ${param} &&\n` +
        `        (select firstonly RecId from ${buf}\n` +
        `            where ${buf}.${keyField} == ${param}).RecId != 0;\n` +
        `}`;
      return { methodName: 'exist', source, note };
    }

    case 'findByRecId': {
      const source =
        `/// <summary>\n` +
        `/// Finds the <c>${tableName}</c> record for the given RecId.\n` +
        `/// </summary>\n` +
        `/// <param name = "_recId">The RecId to find.</param>\n` +
        `/// <param name = "_forUpdate">Select the record for update; optional.</param>\n` +
        `/// <returns>The matching <c>${tableName}</c> record; an empty buffer if none exists.</returns>\n` +
        `public static ${tableName} findByRecId(RefRecId _recId, boolean _forUpdate = false)\n` +
        `{\n` +
        `    ${tableName} ${buf};\n` +
        `\n` +
        `    if (_recId)\n` +
        `    {\n` +
        `        ${buf}.selectForUpdate(_forUpdate);\n` +
        `\n` +
        `        select firstonly ${buf}\n` +
        `            where ${buf}.RecId == _recId;\n` +
        `    }\n` +
        `\n` +
        `    return ${buf};\n` +
        `}`;
      return { methodName: 'findByRecId', source };
    }

    case 'validateWrite':
    case 'validateDelete': {
      const source =
        `/// <summary>\n` +
        `/// Validates the record before ${methodType === 'validateWrite' ? 'writing' : 'deletion'}.\n` +
        `/// </summary>\n` +
        `/// <returns>true if the record is valid; otherwise false.</returns>\n` +
        `public boolean ${methodType}()\n` +
        `{\n` +
        `    boolean ret;\n` +
        `\n` +
        `    ret = super();\n` +
        `\n` +
        `    // TODO: add custom ${methodType} validation\n` +
        `\n` +
        `    return ret;\n` +
        `}`;
      return { methodName: methodType, source };
    }

    case 'initValue': {
      const source =
        `/// <summary>\n` +
        `/// Initializes the record with default field values.\n` +
        `/// </summary>\n` +
        `public void initValue()\n` +
        `{\n` +
        `    super();\n` +
        `\n` +
        `    // TODO: set default field values\n` +
        `}`;
      return { methodName: 'initValue', source };
    }

    default: {
      // Exhaustiveness guard — the schema enum should keep this unreachable.
      throw new Error(`Unsupported tableMethodType: ${methodType as string}`);
    }
  }
}

/**
 * Generate an X++ display method stub returning the given EDT/type.
 * Used when add-display-method is called with displayMethodReturnEdt but no
 * explicit sourceCode/methodCode.
 */
export function generateDisplayMethodSource(methodName: string, returnEdt: string): string {
  return (
    `/// <summary>\n` +
    `/// Display method returning <c>${returnEdt}</c>.\n` +
    `/// </summary>\n` +
    `/// <returns>The computed ${returnEdt} value.</returns>\n` +
    `public display ${returnEdt} ${methodName}()\n` +
    `{\n` +
    `    ${returnEdt} ret;\n` +
    `\n` +
    `    // TODO: compute the display value\n` +
    `\n` +
    `    return ret;\n` +
    `}`
  );
}

// The once-per-session advisory memory moved to src/utils/repeatedNotes.ts so
// createD365File can share it — the layering guard forbids the two write tools
// from importing each other. Re-exported here because the test seam was part of
// this module's surface before the move.
export { resetRepeatedNoteMemory };

// The base-object XML locator moved to src/utils/baseObjectXml.ts so a generator
// can read a form without importing this write tool. Re-exported because it was
// part of this module's surface.
export { findBaseObjectXml, findBaseFormXml };
// Where the field-group render probes live; re-exported so existing importers keep working.
export { describeFieldGroupRendering, describeUnrenderedFieldGroup, warnBaseFieldGroupUnrendered };
