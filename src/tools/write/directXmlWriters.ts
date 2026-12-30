/**
 * Direct-XML writers — the fallback that lands a change the bridge could not.
 *
 * Every one of these reads the object's XML, patches the string and writes it
 * back, and each is wrapped in `serializedOnFile` because two that overlap on
 * one file would both read the same original and the second write would silently
 * drop the first one's element.
 *
 * They lived inside modifyD365File.ts, which the 2026-08-25 audit found at 5,645
 * lines and growing 44% between audits — a 62-arm operation switch, the argument
 * schema, the disk locators and these fifteen writers in one file. This is a pure
 * move: the block needed exactly one symbol from its old home
 * (`serializedOnFile`, used nowhere else in src, so it came too) and exports the
 * nineteen the switch consumes.
 */

import * as fs from 'fs/promises';
import path from 'path';
import { withFileLock, writeFileAtomic } from '../../utils/atomicFileWrite.js';
import { normalizeD365Xml } from '../../utils/d365XmlNormalizer.js';
import { insertFormExtensionControl, type FormExtensionChildSpec } from '../../utils/formExtensionControlXml.js';
import { removeFormControl } from '../../utils/formControlRemoval.js';
import { renameFormExtensionControl } from '../../utils/formExtensionControlRename.js';
import { removeFieldFromFieldGroup } from '../../utils/tableFieldGroupFieldXml.js';
import { type IndexFieldSpec, rewriteIndexFields } from '../../utils/tableIndexFieldsXml.js';
import { findBaseObjectXml } from '../../utils/baseObjectXml.js';
import { readMenuExtensions } from '../../utils/menuFiles.js';
import { checkNewControlPosition, findFormControl, formDefinesControl, placeFormControl, type PlaceFormControlSpec } from '../../utils/formControlPlacement.js';
import { addDataEntityPermission, addSecurityEntryPoint, removeSecurityEntryPoint } from '../xml/securityPrivilegeXml.js';
import {
  addSecurityReference, removeSecurityReference, SECURITY_REFERENCE_SHAPES, type SecurityReferenceKind,
} from '../xml/securityDutyRoleXml.js';
import { type AddSubmenuResult, addMenuExtensionItem, addMenuExtensionSubmenu, menuElementNames, menuSubmenuNames } from '../xml/menuExtensionXml.js';
import { addMenuItem, addMenuSubmenu } from '../xml/menuXml.js';
import { removeDiagnosticSuppression, addDiagnosticSuppression, emptySuppressionListXml } from '../../utils/ignoreDiagnosticListXml.js';
import { buildSuppressionXml } from '../../knowledge/bpMonikers/index.js';
import { upsertAxTableSubscriberAccessLevel, AX_TABLE_NON_EXISTENT_PROPERTIES } from '../../utils/axTablePropertyOrder.js';
import { removeRootElement, rootChild } from '../../utils/rootElementEdit.js';
import { setElementAtPath } from '../../utils/elementPath.js';
import { rootElementOrder, rootScalarNames } from '../../utils/rootElementOrder.js';
import { rootElementOf } from './serializerOmittedDefaults.js';
import { checkScalarValue, scalarProperty } from '../xml/metamodelScalars.js';
import { upsertPropertyModification } from '../xml/extensionPropertyWrite.js';
import { classHeaderProperty, editClassHeader } from './classHeaderEdit.js';
import { extensionPropertyName, recordsPropertyChanges } from '../xml/extensionPropertyName.js';
import { bridgeSetsProperty, rootScalarName, upsertRootScalar } from '../xml/rootScalarWrite.js';
import { describeSubscriberAccessLevel, subscriberAccessLevelValue } from '../../utils/subscriberAccessLevel.js';
import { upsertAxFormDesignProperty } from '../../utils/axFormDesignProperties.js';
import { bpAccessPropertyOf, isBpAccessObjectType, setBpAccessProperty } from '../xml/bpAccessPropertyModify.js';
import { insertTableRelation, readRelationOnDelete, relationDefinitionMismatch, setRelationOnDelete, setRelationValidate, type InsertTableRelationSpec } from '../xml/tableBpDefaults.js';
import { isEdtReferenceFieldProperty, setEdtTableReference } from '../xml/edtTableReferenceEdit.js';
import { upsertMenuProperty } from '../xml/menuPropertyUpsert.js';
import { upsertFormControlProperty } from '../../utils/formControlPropertyXml.js';
import {
  FORM_DATA_SOURCE_AFTER_INSERT_IF_EMPTY as AFTER_INSERT_IF_EMPTY, upsertFormDataSourceProperty,
} from '../../utils/formDataSourcePropertyXml.js';
import { addFormControlMethod, renderSourceMethod } from '../../utils/formControlMethodXml.js';
import { resolveControlPropertyTarget } from '../../utils/formExtensionControlModifications.js';
import { buildAxDataEntityViewFieldXml } from '../xml/dataEntityViewExtensionXml.js';
import {
  upsertDataEntityProperty, addDataEntityDataSource, addDataEntityMappedField, removeDataEntityField,
  ENTITY_FIELD_ELEMENT_ORDER, type EntityDataSourceSpec, type EntityMappedFieldSpec,
} from '../xml/dataEntityViewEdit.js';
import { addDataEntityRelation, removeDataEntityRelation, type EntityRelationSpec } from '../xml/dataEntityRelationEdit.js';
import { addServiceOperation, removeServiceOperation } from '../xml/serviceXml.js';
import { addFormPartReference, removeFormPartReference, type FormPartSpec } from '../xml/formPartReferenceXml.js';
import { escapeXml } from '../../utils/xmlEscape.js';
import { methodSourceSpans, occurrencesInSpans } from '../../utils/methodSourceSpans.js';
import { upsertTableFieldProperty } from '../xml/tableFieldPropertyEdit.js';
import { type IndexProperty, setIndexProperty } from '../xml/tableIndexProperties.js';
import { clearRemovedIndexRoles } from '../xml/removedIndexRoles.js';
import { cleanRemovedFieldReferences, renderRemovedFieldCleanup } from '../xml/tableFieldRemoval.js';
import type { RestructureResult } from '../xml/formRestructure.js';
import { convertEntityFieldToComputed, type ComputedFieldType } from '../xml/entityComputedField.js';
import { addEntityUnmappedField, type EntityUnmappedFieldSpec } from '../xml/entityUnmappedField.js';
import { normalizeFieldBaseType } from '../../utils/axFieldTypes.js';
import type { AxFieldBaseType } from '../../utils/axFieldTypes.js';
import {
  addModuleReference, removeModuleReference, parseModuleReferences, parseInternalsVisibleTo, invalidateModelVisibility,
  isValidModuleReferenceName,
  type DescriptorListTag,
} from '../../metadata/modelDescriptor.js';
import { clearSharedPackageMaps } from '../../utils/packageResolver.js';

/**
 * Drop what was memoised from a model descriptor that has just been rewritten:
 * the model's visibility set, and the shared model-to-package map, which is
 * built from the descriptors and would otherwise keep what they said before.
 */
function invalidateDescriptorCaches(descriptorPath: string): void {
  invalidateModelVisibility(path.basename(descriptorPath, '.xml'));
  clearSharedPackageMaps();
}

/**
 * Serializes a direct-XML editor on the file it edits.
 *
 * Each of these functions reads the whole file, patches the string and writes it
 * back. Two that overlap on one file both read the same original, so the second
 * write silently drops whatever element the first one added — and modify calls do
 * arrive concurrently, since `d365fo_file` is excluded from the in-flight call dedup
 * (writes must never be coalesced). The lock is per-path and in-process; see
 * utils/atomicFileWrite.ts for what it does and does not cover.
 */
function serializedOnFile<A extends unknown[], R>(
  fn: (filePath: string, ...args: A) => Promise<R>,
): (filePath: string, ...args: A) => Promise<R> {
  return (filePath, ...args) => withFileLock(filePath, () => fn(filePath, ...args));
}


/**
 * Direct XML file-level replace-code fallback, used when the C# bridge can't
 * reach a method (e.g. form/form-extension control overrides not exposed via
 * the Methods API). Last resort — the bridge is always preferred.
 *
 * `reason` comes from describeBridgeFallbackReason so the success message names the
 * cause that actually applied instead of asserting an outage that may not exist.
 */
export const directXmlReplaceCode = serializedOnFile(async (
  filePath: string,
  oldCode: string,
  newCode: string,
  reason: string,
  methodName?: string,
): Promise<{ success: boolean; message: string } | null> => {
  try {
    // Files on disk are CRLF; oldCode from get_method_source is typically LF-only.
    // Normalize both to LF for matching, then normalizeD365Xml restores CRLF on write.
    const rawContent = await fs.readFile(filePath, 'utf-8');
    const content = rawContent.replace(/^﻿/, '').replace(/\r\n/g, '\n');
    const normOld = oldCode.replace(/\r\n/g, '\n');
    const normNew = newCode.replace(/\r\n/g, '\n');

    // Scoped by methodName the way the bridge is, so a snippet that also occurs
    // in another method is not ambiguous, and never edits that other method.
    const spans = methodSourceSpans(content, methodName);
    const hits = occurrencesInSpans(content, normOld, spans ?? [{ start: 0, end: content.length }]);
    if (hits.length === 0) {
      return null; // oldCode not found in scope
    }

    // Replace one site only, so require exactly one match to avoid silently
    // picking the wrong one.
    if (hits.length > 1) {
      const scope = spans ? `${methodName} in ${filePath}` : filePath;
      return {
        success: false,
        message: `❌ directXmlReplaceCode: oldCode appears ${hits.length} times in ${scope} — replacement is ambiguous. Provide a more specific oldCode snippet.`,
      };
    }

    const at = hits[0];
    const updated = content.slice(0, at) + normNew + content.slice(at + normOld.length);
    if (updated === content) {
      return null; // no change made
    }

    await writeFileAtomic(filePath, normalizeD365Xml(updated));

    // Read back before claiming it. The bridge declining is normal here (a class
    // DECLARATION is not a method, so its Methods API never finds the snippet),
    // but a message that led with that error and only then said ✅ read as a
    // failure — the caller re-did the same edit by hand with a plain text tool,
    // which is the AOT-XML bypass this server exists to remove. Confirming the
    // new code is on disk lets the message lead with the fact instead.
    const after = (await fs.readFile(filePath, 'utf-8')).replace(/^﻿/, '').replace(/\r\n/g, '\n');
    if (!after.includes(normNew)) {
      return {
        success: false,
        message: `❌ directXmlReplaceCode: wrote ${filePath} but newCode is not in the file afterwards — ` +
          `the write did not take effect. Re-read the file and retry; do not assume the change landed.`,
      };
    }

    console.error(`[modify_d365fo_file] ✅ directXmlReplaceCode fallback (${reason}): replaced in ${filePath}`);
    return {
      success: true,
      message: `✅ Code replaced and verified on disk — newCode is present in ${filePath}. ` +
        `No further edit is needed; do NOT re-apply it with a text editor.\n` +
        `   (Written by this server's XML writer rather than the bridge — ${reason})`,
    };
  } catch (err) {
    console.error(`[modify_d365fo_file] directXmlReplaceCode failed: ${err}`);
    return null;
  }
});

/**
 * add-relation with relationOnDelete on a relation the table or table extension
 * ALREADY has: sets <OnDelete> in place (tools/xml/tableBpDefaults.ts) instead of
 * adding a second relation. Null when there is no relation of that name, so the
 * dispatcher adds it. A failure result means nothing was written.
 */
export const directXmlSetRelationOnDelete = serializedOnFile(async (
  filePath: string,
  objectName: string,
  relationName: string,
  onDelete: string,
): Promise<{ success: boolean; message: string } | null> => {
  const before = (await fs.readFile(filePath, 'utf-8')).replace(/^﻿/, '');
  const outcome = setRelationOnDelete(before, relationName, onDelete);
  if (!outcome) return null;
  if (!outcome.ok) {
    return { success: false, message: `❌ Could not set OnDelete on relation '${relationName}' of ${objectName}: ${outcome.error} Nothing was written.` };
  }
  if (outcome.changed) await writeFileAtomic(filePath, normalizeD365Xml(outcome.xml));
  return {
    success: true,
    message: outcome.changed
      ? `✅ Relation '${relationName}' on ${objectName}: OnDelete=${outcome.value}` +
        `${outcome.previous ? ` (was ${outcome.previous})` : ''}, written via direct XML in canonical element order. File: ${filePath}`
      : `ℹ️ Relation '${relationName}' on ${objectName} already has OnDelete=${outcome.value}, nothing written. File: ${filePath}`,
  };
});

/**
 * add-relation on a relation the table or table extension ALREADY has, with relationOnDelete,
 * validate and/or tags: sets only those properties in place (everything else in the relation is
 * kept) instead of adding a second relation. The tags themselves are written afterwards by
 * applyOperationTags; this step only reports that the relation exists. Null when there is no
 * relation of that name, so the dispatcher adds it. A failure result means nothing was written.
 */
export const directXmlEditExistingRelation = serializedOnFile(async (
  filePath: string,
  objectName: string,
  relationName: string,
  edit: { onDelete?: string; validate?: unknown; want?: { relatedTable?: string; constraints?: Array<{ field?: string; relatedField?: string }> } },
): Promise<{ success: boolean; message: string; tagsOnly?: boolean; unchanged?: boolean } | null> => {
  const before = (await fs.readFile(filePath, 'utf-8')).replace(/^﻿/, '');
  const mismatch = edit.want ? relationDefinitionMismatch(before, relationName, edit.want) : null;
  if (mismatch) {
    return { success: false, message: `❌ Relation '${relationName}' on ${objectName} already exists with a different definition (${mismatch}). Nothing was written. To change the definition, remove-relation then add-relation (re-send validate / relationOnDelete / tags, which a re-add does not keep); to change only OnDelete, Validate or tags, send just those.` };
  }
  let xml = before;
  const lines: string[] = [];
  if (edit.onDelete) {
    const o = setRelationOnDelete(xml, relationName, edit.onDelete);
    if (!o) return null;
    if (!o.ok) return { success: false, message: `❌ Could not set OnDelete on relation '${relationName}' of ${objectName}: ${o.error} Nothing was written.` };
    xml = o.xml;
    lines.push(o.changed ? `OnDelete=${o.value}${o.previous ? ` (was ${o.previous})` : ''}` : `OnDelete already ${o.value}`);
  }
  if (edit.validate !== undefined) {
    const v = setRelationValidate(xml, relationName, edit.validate);
    if (!v) return null;
    if (!v.ok) return { success: false, message: `❌ Could not set Validate on relation '${relationName}' of ${objectName}: ${v.error} Nothing was written.` };
    xml = v.xml;
    lines.push(v.changed ? `Validate=${v.value}${v.previous ? ` (was ${v.previous})` : ''}` : `Validate already ${v.value}`);
  }
  if (lines.length === 0) {
    // Tags only: the caller applies them; just prove the relation is there.
    if (readRelationOnDelete(xml, relationName) === undefined) return null;
    return { success: true, tagsOnly: true, message: `ℹ️ Relation '${relationName}' on ${objectName} already exists; only its tags are updated, nothing else changes. File: ${filePath}` };
  }
  if (xml !== before) await writeFileAtomic(filePath, normalizeD365Xml(xml));
  return {
    success: true,
    unchanged: xml === before,
    message: `${xml !== before ? '✅' : 'ℹ️'} Relation '${relationName}' on ${objectName}: ${lines.join(', ')}; nothing else changed ` +
      `(direct XML, canonical element order). File: ${filePath}`,
  };
});

/**
 * modify-property for a plain-value property of the object itself: its value checked against the
 * metamodel and, when the bridge has no case for it, written (rootScalarWrite.ts). Without
 * `written` the caller carries on, with the value as the metamodel spells it.
 */
export const setRootScalar = serializedOnFile(async (
  filePath: string, objectType: string, name: string, value: string, ofChild = false,
): Promise<{ refusal: string } | { name: string; value: string; written?: { success: boolean; message: string } }> => {
  const raw = await fs.readFile(filePath, 'utf-8').catch(() => undefined);
  if (raw === undefined) return { name, value }; // the writers after this report it
  name = name.trim().replace(/^Properties[./]/i, ''); // what the property sheet is called, not an element
  const ofBase = ofChild ? undefined : extensionPropertyName(objectType, name);
  if (ofBase && 'refusal' in ofBase) return { refusal: `❌ ${ofBase.refusal} Nothing was written.` };
  if (ofBase) name = ofBase.name;
  // A path into the document is checked against the type of the member it names (setElementAtPath).
  if (!ofBase && /[./]/.test(name)) return { name, value };
  const checked = checkScalarValue(ofBase?.root ?? rootElementOf(raw), name, value);
  if (checked && 'refusal' in checked) return { refusal: `❌ ${checked.refusal} Nothing was written.` };
  if (checked) value = checked.value;
  // A control's or a data source's property is not the object's own.
  if (ofChild || bridgeSetsProperty(objectType, name) === true) return { name, value };
  const edit = upsertRootScalar(raw.replace(/^\uFEFF/, ''), name, value);
  if (!edit) return { name, value };
  if (!edit.ok) return { refusal: `❌ ${edit.error} Nothing was written.` };
  if (edit.changed) await writeFileAtomic(filePath, withBomOf(raw, normalizeD365Xml(edit.xml)));
  const message = `${edit.changed ? '✅' : 'ℹ️'} ${edit.name}='${value}' (${edit.detail}). File: ${filePath}`;
  return { name: edit.name, value, written: { success: true, message } };
});

/** modify-property on the header of a class. Null when the property is not part of it. */
export const directXmlSetClassHeader = serializedOnFile(async (
  filePath: string, objectType: string, propertyPath: string, propertyValue: unknown,
): Promise<{ success: boolean; message: string } | null> => {
  const property = classHeaderProperty(objectType, propertyPath);
  if (!property) return null;
  const raw = await fs.readFile(filePath, 'utf-8');
  const edit = editClassHeader(raw, property, String(propertyValue));
  if (!edit.ok) return { success: false, message: `❌ ${edit.error} Nothing was written.` };
  if (edit.changed) await writeFileAtomic(filePath, edit.xml);
  return { success: true, message: `${edit.changed ? '✅ Class header is now' : 'ℹ️ Nothing to change in'}: ${edit.header}. File: ${filePath}` };
});

/**
 * modify-property OperationalDomain / SubscriberAccessLevel on a table or menu
 * item, written on the XML and never by the bridge (no menu item case there,
 * child elements on SubscriberAccessLevel). See tools/xml/bpAccessPropertyModify.ts.
 * Null when the request is not one of these, so the dispatcher carries on; a
 * failure result means nothing was written.
 */
export const directXmlSetBpAccessProperty = serializedOnFile(async (
  filePath: string,
  objectType: string,
  objectName: string,
  propertyPath: string,
  propertyValue: unknown,
): Promise<{ success: boolean; message: string } | null> => {
  const property = bpAccessPropertyOf(propertyPath);
  if (!property || !isBpAccessObjectType(objectType)) return null;
  const before = (await fs.readFile(filePath, 'utf-8')).replace(/^﻿/, '');
  const outcome = setBpAccessProperty(before, property, propertyValue);
  if (!outcome) return null;
  if (!outcome.ok) {
    return { success: false, message: `❌ Could not set ${property} on ${objectName}: ${outcome.error} Nothing was written.` };
  }
  if (outcome.changed) await writeFileAtomic(filePath, normalizeD365Xml(outcome.xml));
  return {
    success: true,
    message:
      `${outcome.changed ? '✅' : 'ℹ️'} ${outcome.written} on ${objectName} via direct XML ` +
      `(${outcome.changed ? 'in canonical element order' : 'already in that state, nothing written'}). ` +
      `File: ${filePath}` +
      (outcome.bpNote ? `\n⚠️ ${outcome.bpNote}` : ''),
  };
});

/**
 * modify-property ReferenceField on an EDT: the related field of the EDT's table
 * reference, a child of <TableReferences> that no scalar property setter can
 * write. See tools/xml/edtTableReferenceEdit.ts. Null when the request is not
 * this one, so the dispatcher carries on; a failure result means nothing was
 * written.
 */
export const directXmlSetEdtTableReference = serializedOnFile(async (
  filePath: string,
  objectType: string,
  objectName: string,
  propertyPath: string,
  propertyValue: unknown,
): Promise<{ success: boolean; message: string } | null> => {
  if (objectType !== 'edt' || !isEdtReferenceFieldProperty(propertyPath)) return null;
  const before = (await fs.readFile(filePath, 'utf-8')).replace(/^﻿/, '');
  const outcome = setEdtTableReference(before, propertyValue);
  if (!outcome) return null;
  if (!outcome.ok) {
    return { success: false, message: `❌ Could not set ReferenceField on ${objectName}: ${outcome.error} Nothing was written.` };
  }
  if (outcome.changed) await writeFileAtomic(filePath, normalizeD365Xml(outcome.xml));
  return {
    success: true,
    message: outcome.changed
      ? `✅ Table reference of ${objectName} set to ${outcome.table}.${outcome.relatedField} via direct XML ` +
        `(<TableReferences>${outcome.wroteReferenceTable ? ' and <ReferenceTable>' : ''}). ` +
        (outcome.syncedLegacyRelation ? `The EDT's legacy relation (<Relations><AxEdtRelation>) was updated to the same table and field. ` : '') +
        `File: ${filePath}`
      : `ℹ️ ${objectName} already references ${outcome.table}.${outcome.relatedField}, nothing written. File: ${filePath}`,
  };
});

/**
 * Direct XML fallback for modify-property, used when the bridge rejects
 * modify-property for an object type (e.g. AxForm) even though the property
 * is a plain text element (e.g. <Caption>) editable by string replacement.
 * Only used when the bridge itself reports failure.
 *
 * `propertyPath` is a bare element name (no XPath/dotted-path support).
 * Refuses to act if the element is missing (returns null so the caller
 * surfaces the original bridge error), ambiguous (appears more than once),
 * or is not a leaf — string replacement can only express a text value, and
 * writing one over an element that has children produces malformed XML.
 */
export const directXmlModifyProperty = serializedOnFile(async (
  filePath: string,
  propertyPath: string,
  propertyValue: string,
  reason: string,
): Promise<{ success: boolean; message: string } | null> => {
  try {
    const rawContent = await fs.readFile(filePath, 'utf-8');
    const content = rawContent.replace(/^﻿/, '');
    const escapedValue = String(propertyValue)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

    const parts = propertyPath.split(/[./]/);
    const tagName = parts.at(-1)!;
    const nested = parts.length > 1;

    // Anything that is not a plain XML element name has no meaning here.
    if (!/^[A-Za-z_][A-Za-z0-9_.:-]*$/.test(tagName)) {
      return {
        success: false,
        message:
          `❌ directXmlModifyProperty: '${propertyPath}' does not name a plain XML element ` +
          `(resolved to "${tagName}") — nothing was written.`,
      };
    }

    // AxTable SubscriberAccessLevel holds child elements (one per permission), so
    // the leaf replacement below would refuse it, and the bridge's setProperty has
    // no case for it. "Read=Allow,Create=Deny", a JSON object, or "None" (#1073).
    if (!nested && tagName.toLowerCase() === 'subscriberaccesslevel' && /<AxTable[\s>]/.test(content)) {
      const parsed = subscriberAccessLevelValue(propertyValue);
      if (!parsed.ok) return { success: false, message: `❌ ${parsed.error} Nothing was written.` };
      const patched = upsertAxTableSubscriberAccessLevel(content, parsed.level);
      if (!patched) return null;
      if (patched !== content) await writeFileAtomic(filePath, normalizeD365Xml(patched));
      return {
        success: true,
        message:
          `✅ SubscriberAccessLevel set to ${describeSubscriberAccessLevel(parsed.level)} via direct XML ` +
          `(${patched === content ? 'already in that state, nothing written' : 'in canonical AxTable element order'}). File: ${filePath}`,
      };
    }

    // Forms first: the bridge refuses modify-property for AxForm entirely, and the
    // generic path below cannot serve Design properties either — Caption/Style also
    // occur on controls, so it sees several matches and refuses (#37).
    // A longer path than "Design.Caption" names something inside the design.
    const ofDesign = !nested || (parts.length === 2 && parts[0].toLowerCase() === 'design');
    const design = ofDesign && rootElementOf(content) === 'AxForm' ? checkScalarValue('AxFormDesign', tagName, String(propertyValue)) : undefined;
    if (design && 'refusal' in design) return { success: false, message: `❌ ${design.refusal} Nothing was written.` };
    const formPatched = ofDesign ? upsertAxFormDesignProperty(content, tagName, design?.value ?? escapedValue) : null;
    if (formPatched) {
      await writeFileAtomic(filePath, normalizeD365Xml(formPatched));
      return {
        success: true,
        message: `✅ Form Design property '${tagName}'='${propertyValue}' set via direct XML (the bridge does not support modify-property for forms). File: ${filePath}`,
      };
    }

    // Entity properties: the element is usually absent (defaults are omitted) and names like
    // Label recur inside fields, so the generic whole-file match below cannot serve them.
    if (!nested && /<AxDataEntityView[\s>]/.test(content)) {
      const edited = upsertDataEntityProperty(content.replace(/\r\n/g, '\n'), tagName, String(propertyValue));
      if (!edited.ok) {
        return { success: false, message: `❌ ${edited.message} — nothing was written.` };
      }
      await writeFileAtomic(filePath, normalizeD365Xml(edited.xml!));
      return {
        success: true,
        message:
          `✅ Entity property '${tagName}'='${propertyValue}' set via direct XML (${edited.message}, ` +
          `in canonical AxDataEntityView element order). File: ${filePath}`,
      };
    }

    // Menu items and menus: the bridge has a case for a handful of menu item properties
    // and none for a menu, and the generic match below needs the element to be in the
    // file already. A top-level property is replaced, or inserted where the serialiser
    // puts it (tools/xml/menuPropertyUpsert.ts).
    const menuEdit = upsertMenuProperty(content, propertyPath, String(propertyValue));
    if (menuEdit) {
      if (!menuEdit.ok) return { success: false, message: `❌ ${menuEdit.error} Nothing was written.` };
      if (menuEdit.changed) await writeFileAtomic(filePath, withBomOf(rawContent, normalizeD365Xml(menuEdit.xml)));
      return {
        success: true,
        message:
          `${menuEdit.changed ? '✅' : 'ℹ️'} ${menuEdit.root} property ${menuEdit.written} via direct XML ` +
          `(${menuEdit.detail}). File: ${filePath}`,
      };
    }

    // A change of the base object's property. The name was checked before the bridge (setRootScalar).
    const root = rootElementOf(content);
    if (!nested && recordsPropertyChanges(root)) {
      const edit = upsertPropertyModification(content, tagName, String(propertyValue));
      if (!edit) return { success: false, message: `❌ The file does not close its <${root}> element. Nothing was written.` };
      if (edit.changed) await writeFileAtomic(filePath, withBomOf(rawContent, normalizeD365Xml(edit.xml)));
      return {
        success: true,
        message: `${edit.changed ? '✅' : 'ℹ️'} ${tagName}='${propertyValue}' ${edit.changed ? 'recorded' : 'is recorded already'} in <PropertyModifications> via direct XML. File: ${filePath}`,
      };
    }

    // A property of the object itself, on any type whose elements are known.
    const order = rootElementOrder(root);
    if (root && order && !nested) {
      const nonExistent = root === 'AxTable' ? AX_TABLE_NON_EXISTENT_PROPERTIES[tagName] : undefined;
      if (nonExistent) {
        return { success: false, message: `❌ '${tagName}' is not an AxTable property — nothing was written. ${nonExistent}` };
      }
      const edit = upsertRootScalar(content, tagName, String(propertyValue));
      if (edit && !edit.ok) return { success: false, message: `❌ ${edit.error} Nothing was written.` };
      if (edit?.ok) {
        if (edit.changed) await writeFileAtomic(filePath, withBomOf(rawContent, normalizeD365Xml(edit.xml)));
        return {
          success: true,
          message:
            `${edit.changed ? '✅' : 'ℹ️'} ${root} property '${edit.name}'='${propertyValue}' via direct XML ` +
            `(${edit.detail}). File: ${filePath}`,
        };
      }
      const hint = tagName.toLowerCase() === 'name' ? 'Rename an object with operation="rename-object".'
        : `Properties: ${[...rootScalarNames(root)!].filter(n => n !== 'Name').join(', ')}.`;
      return {
        success: false,
        message: order.some(n => n.toLowerCase() === tagName.toLowerCase()) && tagName.toLowerCase() !== 'name'
          ? `❌ <${tagName}> of ${root} holds child elements, not a text value — nothing was written.`
          : `❌ '${tagName}' is not a property of ${root} that this operation writes — nothing was written. ${hint}`,
      };
    }

    const edit = setElementAtPath(content, propertyPath, String(propertyValue),
      (type, property, value) => {
        const checked = checkScalarValue(type, property, value);
        return checked && 'value' in checked ? { ...checked, isDefault: scalarProperty(type, property)?.defaultValue === checked.value } : checked;
      });
    if (!edit && root === 'AxForm') {
      const known = [...rootScalarNames('AxFormDesign')!].filter(n => n !== 'Tags').join(', ');
      return { success: false, message: `❌ '${tagName}' is not a property of a form's design. Properties: ${known}. A control's property goes with controlName. Nothing was written.` };
    }
    if (!edit && root === 'AxClass') {
      return { success: false, message: `❌ '${tagName}' is not a property of a class that this operation writes. It writes Extends, Implements, Abstract and Final, in the class header. Nothing was written.` };
    }
    if (!edit) return null; // surface the original bridge error
    if (!edit.ok) return { success: false, message: `❌ ${edit.error} Nothing was written.` };
    if (edit.changed) await writeFileAtomic(filePath, withBomOf(rawContent, normalizeD365Xml(edit.xml)));
    return {
      success: true,
      message: edit.changed
        ? `✅ Property '${edit.where}' set via direct XML (${reason}). File: ${filePath}`
        : `ℹ️ Property '${edit.where}' has that value already, nothing written. File: ${filePath}`,
    };
  } catch (err) {
    console.error(`[modify_d365fo_file] directXmlModifyProperty failed: ${err}`);
    return null;
  }
});

/** Text of a name as written in the file, back to what the caller typed. */
export const fromXmlText = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/**
 * Direct XML writer for add-menu-item-to-menu on an AxMenu.
 * The C# bridge can only modify menus it has loaded from its startup roots;
 * newly created menus trigger a NullRef because they aren't in the bridge's
 * in-memory model yet (even after update_symbol_index). This function edits
 * the XML file directly as a last-resort fallback — and it is the only path for
 * an item into a SUBMENU of the menu (`parent`), since the C# AddMenuItemToMenu
 * has no parent. Shape and insertion point: menuXml.ts.
 *
 * An AxMenu's <Elements> holds AxMenuElement entries discriminated by i:type —
 * `AxMenuElementMenuItem` for a menu-item reference. `AxMenuFunctionItem` is not
 * a type in the metadata model at all (zero of the 73 shipped AxMenu files use
 * it), so the element deserializes into nothing and the menu comes out empty:
 * the 2026-07-21 eval sweep, finding #30.
 */
export const directXmlAddMenuItemToMenu = serializedOnFile(async (
  filePath: string,
  menuItemToAdd: string,
  menuItemToAddType: string,
  parent?: string,
): Promise<{ success: boolean; message: string; skipped?: boolean } | null> => {
  try {
    const content = (await fs.readFile(filePath, 'utf-8')).replace(/^﻿/, '').replace(/\r\n/g, '\n');
    const outcome = addMenuItem(content, { menuItemName: menuItemToAdd, menuItemType: menuItemToAddType, parent });
    const where = parent ? ` under submenu '${parent}'` : '';
    switch (outcome.kind) {
      case 'unsupported':
      case 'no-collection':
        // Behind the bridge, null keeps the bridge's own error. With a parent no
        // bridge call was made, so say what is wrong with the file.
        return parent ? { success: false, message: `${filePath} is no AxMenu with an <Elements> collection — nothing was written.` } : null;
      case 'no-parent':
        return {
          success: false,
          message:
            `Submenu '${parent}' is not in menu '${path.basename(filePath, '.xml')}' — nothing was written.\n` +
            `   Submenus: ${outcome.submenus.map(fromXmlText).join(', ') || '(none — add one with add-submenu, or omit parentMenuElement)'}`,
        };
      case 'already-present':
        return {
          success: true,
          skipped: true,
          message: `Menu item '${menuItemToAdd}' is already${where || ' on the top level'} — skipped (idempotent). File: ${filePath}`,
        };
    }
    await writeFileAtomic(filePath, normalizeD365Xml(outcome.xml));
    console.error(`[modify_d365fo_file] ✅ directXmlAddMenuItemToMenu: added '${menuItemToAdd}' to ${filePath}`);
    return {
      success: true,
      message:
        `✅ Menu item '${menuItemToAdd}' (${outcome.menuItemType}) added${where} via direct XML${parent ? '' : ' fallback'}. ` +
        `File: ${filePath}${renamedElementNote(menuItemToAdd, outcome.elementName)}`,
    };
  } catch (err) {
    console.error(`[modify_d365fo_file] directXmlAddMenuItemToMenu failed: ${err}`);
    return null;
  }
});

/**
 * The element name actually written, when it is not the menu item's own: a menu's
 * element names are unique (menuElementNames), so the same item a second time gets
 * `<item>N`.
 */
function renamedElementNote(menuItemName: string, elementName: string): string {
  return fromXmlText(elementName).toLowerCase() === menuItemName.trim().toLowerCase()
    ? ''
    : `\nℹ️ Another element of the menu is already named '${menuItemName.trim()}' (element names are unique in a menu, ` +
      `base menu and extensions included), so this element is named '${fromXmlText(elementName)}'; it still opens '${menuItemName.trim()}'.`;
}

/** The XML of the OTHER extensions of `baseMenu` (readMenuExtensions). */
async function otherExtensionXmls(baseMenu: string, self: string, symbolIndex: unknown): Promise<string[]> {
  return (await readMenuExtensions(baseMenu, symbolIndex, self)).map(e => e.xml);
}

/** Submenus the OTHER extensions of `baseMenu` add; a <Parent> may name one. */
async function otherExtensionSubmenus(baseMenu: string, self: string, symbolIndex: unknown): Promise<string[]> {
  return (await otherExtensionXmls(baseMenu, self, symbolIndex)).flatMap(menuSubmenuNames);
}

/**
 * A menu extension's `parentMenuElement`, checked before anything is written: a
 * <Parent> naming no submenu failed the build on one dev VM and passed it without a
 * message on another (compiler 7.0.8199.70), so the build is no check for it, and the
 * refusal names the submenus that do exist while the agent can still correct the
 * call. It may be a submenu of the base menu (the extension name before the first
 * dot), one this extension adds itself (the caller then nests inside it), or one
 * another extension of the same base menu adds — shipped extensions do all three.
 * When the name is found nowhere and the base menu could not be read, the result
 * carries a warning that the parent went unchecked. `others` saves a second read
 * of the other extensions when the caller already has them.
 */
async function checkExtensionParent(
  content: string, extensionName: string, baseMenu: string, baseXml: string | null,
  parent: string, symbolIndex: unknown, others?: string[],
): Promise<{ parent: string; note: string } | { refusal: string }> {
  let known = [...new Set([...(baseXml ? menuSubmenuNames(baseXml) : []), ...menuSubmenuNames(content)])];
  const find = () => known.find(n => n.toLowerCase() === escapeXml(parent).toLowerCase());
  // Only on a miss: the other extensions of the base menu are a file read each.
  if (!find()) known = [...new Set([...known, ...(others ?? await otherExtensionSubmenus(baseMenu, extensionName, symbolIndex))])];
  const hit = find();
  if (hit) return { parent: fromXmlText(hit), note: '' };
  if (baseXml) {
    return {
      refusal:
        `Submenu '${parent}' is not in menu '${baseMenu}', nor added by ${extensionName} or another extension ` +
        `of it — nothing was written. A build can pass without reporting a <Parent> that names no submenu, and the element is then missing from the menu.\n` +
        `   Submenus: ${known.length ? known.map(fromXmlText).join(', ') : '(none — omit parentMenuElement for the top level)'}`,
    };
  }
  return { parent, note: `\n⚠️ Base menu '${baseMenu}' could not be read, so submenu '${parent}' was NOT checked — verify it exists.` };
}

/** The extension's own <Name>, and the base menu it extends (the part before the first dot). */
function extensionNames(content: string, filePath: string): { extensionName: string; baseMenu: string } {
  const extensionName = /<Name>([^<]*)<\/Name>/.exec(content)?.[1].trim() ?? path.basename(filePath, '.xml');
  return { extensionName, baseMenu: extensionName.split('.')[0] };
}

/**
 * add-menu-item-to-menu on a menu-extension. XML only: the C# AddMenuItemToMenu
 * reads an AxMenu and cannot resolve an extension name, and the AxMenu writer above
 * writes the wrong shape for one (see menuExtensionXml.ts). The parent is checked
 * by checkExtensionParent.
 */
export const directXmlAddMenuItemToMenuExtension = serializedOnFile(async (
  filePath: string,
  args: { menuItemToAdd: string; menuItemToAddType?: string; parentMenuElement?: string },
  symbolIndex: unknown,
): Promise<{ success: boolean; message: string; skipped?: boolean }> => {
  const content = (await fs.readFile(filePath, 'utf-8')).replace(/^﻿/, '').replace(/\r\n/g, '\n');
  const { extensionName, baseMenu } = extensionNames(content, filePath);
  const menuItemName = args.menuItemToAdd;
  const parent = args.parentMenuElement?.trim();

  // Read with or without a parent: the element's <Name> must be new in the whole
  // menu — the base menu and its other extensions too — or the build fails.
  const baseXml = await findBaseObjectXml('menu', baseMenu, symbolIndex).catch(() => null);
  const othersXml = await otherExtensionXmls(baseMenu, extensionName, symbolIndex);
  let parentNote = '';
  let canonicalParent = parent;
  if (parent) {
    const checked = await checkExtensionParent(
      content, extensionName, baseMenu, baseXml, parent, symbolIndex, othersXml.flatMap(menuSubmenuNames));
    if ('refusal' in checked) return { success: false, message: checked.refusal };
    canonicalParent = checked.parent;
    parentNote = checked.note;
  }

  const takenNames = [...(baseXml ? menuElementNames(baseXml) : []), ...othersXml.flatMap(menuElementNames)];
  const outcome = addMenuExtensionItem(content, { menuItemName, menuItemType: args.menuItemToAddType, parent: canonicalParent, takenNames });
  const where = !canonicalParent
    ? 'on the top level'
    : outcome.kind === 'added' && outcome.nested
      ? `inside submenu '${canonicalParent}', which this extension adds,`
      : `under submenu '${canonicalParent}'`;
  switch (outcome.kind) {
    case 'unsupported':
      return { success: false, message: `${filePath} is not an AxMenuExtension — nothing was written.` };
    case 'no-collection':
      return {
        success: false,
        message:
          `${filePath} has no <Elements> collection to add to — nothing was written. ` +
          `A menu extension written by this tool always has one; a hand-edited file may not.`,
      };
    case 'already-present':
      return {
        success: true,
        skipped: true,
        message: `Menu item '${menuItemName}' is already ${where} of ${extensionName} — skipped (idempotent). File: ${filePath}`,
      };
  }
  await writeFileAtomic(filePath, normalizeD365Xml(outcome.xml));
  console.error(`[modify_d365fo_file] ✅ directXmlAddMenuItemToMenuExtension: added '${menuItemName}' to ${filePath}`);
  return {
    success: true,
    message:
      `✅ Menu item '${menuItemName}' (${outcome.menuItemType}) added ${where} of menu '${baseMenu}'. ` +
      `File: ${filePath}${parentNote}${renamedElementNote(menuItemName, outcome.elementName)}`,
  };
});

/** A submenu name another element (a menu item, …) of the menu already has. */
function nameInUseMessage(name: string, menuName: string): string {
  return (
    `'${name}' is already the name of an element (a menu item or another non-submenu element) of menu '${menuName}' — ` +
    `nothing was written. Element names are unique in a menu, base menu and extensions included, and a duplicate fails ` +
    `the build ("Multiple elements have the same name"): choose another submenuName.`
  );
}

/**
 * add-submenu, on a menu (an AxMenu of one's own model) or on a menu extension.
 * XML only: MetadataWriteService has no submenu op. Every <Parent> that points at a
 * submenu names it by its plain name, so a name already taken anywhere in the menu
 * — the base menu, this extension, another indexed extension of the base menu — is
 * refused rather than written twice; the same name under the same parent again is
 * a skip.
 */
export const directXmlAddSubmenu = serializedOnFile(async (
  filePath: string,
  args: { submenuName: string; submenuLabel?: string; parentMenuElement?: string },
  symbolIndex: unknown,
): Promise<{ success: boolean; message: string; skipped?: boolean }> => {
  const content = (await fs.readFile(filePath, 'utf-8')).replace(/^﻿/, '').replace(/\r\n/g, '\n');
  const name = args.submenuName.trim();
  const label = args.submenuLabel?.trim() ?? '';
  let parent = args.parentMenuElement?.trim() || undefined;
  let menuName = path.basename(filePath, '.xml');
  let note = label && !label.startsWith('@')
    ? `\n⚠️ submenuLabel '${label}' is not a label id — BP expects a label (@Model:Id): create one with labels(action="create") and pass its id.`
    : '';

  let outcome: AddSubmenuResult;
  if (/<AxMenuExtension\b/.test(content)) {
    const { extensionName, baseMenu } = extensionNames(content, filePath);
    menuName = baseMenu;
    const baseXml = await findBaseObjectXml('menu', baseMenu, symbolIndex).catch(() => null);
    const othersXml = await otherExtensionXmls(baseMenu, extensionName, symbolIndex);
    const others = othersXml.flatMap(menuSubmenuNames);
    const isName = (n: string) => fromXmlText(n).toLowerCase() === name.toLowerCase();
    if ([...(baseXml ? menuSubmenuNames(baseXml) : []), ...others].some(isName)) {
      return {
        success: false,
        message:
          `Submenu '${name}' already exists in menu '${baseMenu}' (the base menu or another extension of it) — nothing was written. ` +
          `To put items into it, use add-menu-item-to-menu with parentMenuElement="${name}".`,
      };
    }
    if ([...(baseXml ? menuElementNames(baseXml) : []), ...othersXml.flatMap(menuElementNames)].some(isName)) {
      return { success: false, message: nameInUseMessage(name, baseMenu) };
    }
    if (!baseXml) note += `\n⚠️ Base menu '${baseMenu}' could not be read, so '${name}'${parent ? ` and submenu '${parent}' were` : ' was'} NOT checked against it.`;
    if (parent) {
      const checked = await checkExtensionParent(content, extensionName, baseMenu, baseXml, parent, symbolIndex, others);
      if ('refusal' in checked) return { success: false, message: checked.refusal };
      parent = checked.parent;
    }
    outcome = addMenuExtensionSubmenu(content, { name, label, parent });
  } else {
    outcome = addMenuSubmenu(content, { name, label, parent });
  }

  const where = parent ? `under submenu '${parent}'` : 'on the top level';
  switch (outcome.kind) {
    case 'unsupported':
      return { success: false, message: `${filePath} is neither an AxMenu nor an AxMenuExtension — nothing was written.` };
    case 'no-collection':
      return { success: false, message: `${filePath} has no <Elements> collection to add to — nothing was written.` };
    case 'no-parent':
      return {
        success: false,
        message:
          `Submenu '${parent}' is not in menu '${menuName}' — nothing was written.\n` +
          `   Submenus: ${outcome.submenus.map(fromXmlText).join(', ') || '(none — omit parentMenuElement for the top level)'}`,
      };
    case 'exists':
      return {
        success: false,
        message:
          `Submenu '${name}' already exists ${outcome.parent ? `under '${fromXmlText(outcome.parent)}'` : 'on the top level'} ` +
          `of menu '${menuName}' — nothing was written. A <Parent> names a submenu by its plain name, so a second one of ` +
          `that name could not be told apart. To put items into it, use add-menu-item-to-menu with parentMenuElement="${name}".`,
      };
    case 'name-in-use':
      return { success: false, message: nameInUseMessage(name, menuName) };
    case 'already-present':
      return { success: true, skipped: true, message: `Submenu '${name}' is already ${where} of menu '${menuName}' — skipped (idempotent). File: ${filePath}` };
  }
  await writeFileAtomic(filePath, normalizeD365Xml(outcome.xml));
  console.error(`[modify_d365fo_file] ✅ directXmlAddSubmenu: added '${name}' to ${filePath}`);
  return {
    success: true,
    message:
      `✅ Submenu '${name}' added ${where} of menu '${menuName}'. Add its items with add-menu-item-to-menu and ` +
      `parentMenuElement="${name}". File: ${filePath}${note}`,
  };
});

/**
 * controlType (as passed to add-control) → the form control element emitted inside
 * a form-extension's <FormControl>, together with its <Type> value. Verified against
 * shipped standard form extensions (e.g. InventItemSampling.AdvancedQualityManagement).
 * NOTE: an integer control is `AxFormIntegerControl` (Type=Integer) — NOT
 * `AxFormIntControl`. A type the CALLER named that is not here is refused; one
 * resolved from the field's EDT falls back to String, which is always valid.
 */
const CONTROL_TYPE_TO_FORM_CONTROL: Record<string, { iType: string; typeValue: string }> = {
  string:      { iType: 'AxFormStringControl',   typeValue: 'String' },
  integer:     { iType: 'AxFormIntegerControl',  typeValue: 'Integer' },
  int:         { iType: 'AxFormIntegerControl',  typeValue: 'Integer' },
  int64:       { iType: 'AxFormInt64Control',    typeValue: 'Int64' },
  real:        { iType: 'AxFormRealControl',     typeValue: 'Real' },
  date:        { iType: 'AxFormDateControl',     typeValue: 'Date' },
  datetime:    { iType: 'AxFormDateTimeControl', typeValue: 'DateTime' },
  utcdatetime: { iType: 'AxFormDateTimeControl', typeValue: 'DateTime' },
  time:        { iType: 'AxFormTimeControl',     typeValue: 'Time' },
  guid:        { iType: 'AxFormGuidControl',     typeValue: 'Guid' },
  checkbox:    { iType: 'AxFormCheckBoxControl', typeValue: 'CheckBox' },
  combobox:    { iType: 'AxFormComboBoxControl', typeValue: 'ComboBox' },
  // An enum binds to a ComboBox. Spelled out because "Enum" is what the EDT
  // resolver and the op-spec both call it, and an unmapped type silently
  // becomes a String control over enum data.
  enum:        { iType: 'AxFormComboBoxControl', typeValue: 'ComboBox' },
  button:      { iType: 'AxFormButtonControl',   typeValue: 'Button' },
  // Both are advertised by the controlType param; unmapped, they fell through to
  // DEFAULT_FORM_CONTROL and a requested button was written as a String field.
  commandbutton:      { iType: 'AxFormCommandButtonControl',      typeValue: 'CommandButton' },
  menufunctionbutton: { iType: 'AxFormMenuFunctionButtonControl', typeValue: 'MenuFunctionButton' },
  group:       { iType: 'AxFormGroupControl',    typeValue: 'Group' },
  // A page of a Tab control. Takes <Pattern>/<PatternVersion> and holds a group (or fields) in <Controls>.
  tabpage:     { iType: 'AxFormTabPageControl',  typeValue: 'TabPage' },
  // Bound by <ReferenceField>, not <DataField>: see innerControlLines.
  referencegroup: { iType: 'AxFormReferenceGroupControl', typeValue: 'ReferenceGroup' },
};
const DEFAULT_FORM_CONTROL = { iType: 'AxFormStringControl', typeValue: 'String' };

/**
 * Mark a write result as having come from this server's XML writer rather than
 * the bridge, so the success banner can name the path that actually did the work.
 *
 * The headline used to read "applied via IMetadataProvider.Update()"
 * unconditionally, while the line below it said "via direct XML fallback" — the
 * reply named an API that never ran. That matters beyond tidiness: a reader who
 * believes the metadata API performed the write also believes the write was
 * validated by it, which is exactly the assumption that let a silently-discarded
 * control read as a success.
 */
export function viaXmlFallback<T extends { success: boolean; message: string } | null>(result: T): T {
  return (result ? { ...result, viaXmlFallback: true } : result) as T;
}

/**
 * Wrapper <Name> of the <AxFormExtensionControl> envelope around a control, derived from the name of
 * the control it wraps ("MyTabPage" → "MyTabPageExtension").
 *
 * The designer and this tool used to write FormExtensionControl<random>, which says nothing about
 * what it wraps and differs on every run. Shipped extensions use both that and hand-chosen names
 * (the wrapper only has to be unique among the extension's envelopes), so a name that reads as
 * "the extension of <control>" is as valid as any and stable. insertFormExtensionControl numbers it
 * (…Extension2) when a wrapper of that name is already in the file.
 */
export function formExtensionControlWrapperName(controlName: string): string {
  return `${controlName}Extension`;
}

/**
 * Direct XML fallback for add-control on a form-extension.
 *
 * The C# bridge's AddControl resolves its target via _provider.Forms.Read(name),
 * which can NEVER find a form EXTENSION (named "BaseForm.Suffix") — it always
 * reports 'Form "<ext>" not found'. add-control on a form-extension therefore has
 * no working bridge path at all (independent of metadata-root freshness). This
 * edits the file on disk, so it is unaffected by what the bridge has loaded.
 *
 * The shape and the insertion point both come from where `parentControl` lives:
 * an <AxFormExtensionControl> envelope in the extension's ROOT <Controls> for a
 * base-form parent, a bare <AxFormControl> in the parent's NESTED <Controls>
 * when the extension defines that parent itself. See formExtensionControlXml.ts
 * — the placement logic lives there, pure and unit-tested, because getting it
 * wrong writes structurally invalid metadata under a ✅.
 */
export const directXmlAddControl = serializedOnFile(async (
  filePath: string,
  controlName: string,
  parentControl: string,
  controlType: string,
  dataSource?: string,
  dataField?: string,
  label?: string,
  previousSibling?: string,
  positionType?: string,
  /** What the CALLER passed (controlType above is already defaulted), for the note on a control that exists. */
  asked?: ControlCreationArgs,
): Promise<{ success: boolean; message: string; skipped?: boolean } | null> => {
  try {
    const rawContent = await fs.readFile(filePath, 'utf-8');
    const content = rawContent.replace(/^﻿/, '').replace(/\r\n/g, '\n');

    const mapped = CONTROL_TYPE_TO_FORM_CONTROL[(controlType || 'String').toLowerCase()];
    // A ReferenceGroup used to come out as a String control under a ✅: an unknown type
    // the caller asked for is refused, not swapped.
    if (!mapped && asked?.controlType) {
      const known = [...new Set(Object.values(CONTROL_TYPE_TO_FORM_CONTROL).map(c => c.typeValue))].join(', ');
      return {
        success: false,
        message: `controlType "${asked.controlType}" cannot be written into a form extension — nothing was written. ` +
          `Supported: ${known}.`,
      };
    }
    const { iType, typeValue } = mapped ?? DEFAULT_FORM_CONTROL;

    const built = buildChildSpecs(asked?.controlChildren);
    if (typeof built === 'string') return { success: false, message: built };
    const patternOf = patternFor(typeValue, asked?.controlPattern, asked?.controlPatternVersion);

    const outcome = insertFormExtensionControl(content, {
      controlName, parentControl, iType, typeValue,
      dataSource, dataField, label,
      wrapperName: formExtensionControlWrapperName(controlName),
      previousSibling, positionType,
      ...patternOf,
      ...(built.length ? { children: built } : {}),
    });

    switch (outcome.kind) {
      case 'unsupported':
        return null; // not a form-extension shape we recognise — caller falls through
      case 'exists':
        // Asked for a position: the caller is moving the control it added earlier, and
        // "skipped" with a ✅ would leave it where it was while saying all is well.
        if (previousSibling || positionType) {
          // Awaited, so a throw inside it reaches the catch below like every other failure here.
          return withIgnoredOnExisting(
            await placeInFile(filePath, content, { controlName, parentControl, previousSibling, positionType }),
            asked,
          );
        }
        return withIgnoredOnExisting({
          success: true,
          skipped: true,
          message: `ℹ️ Control '${controlName}' already present${elsewhereNote(content, controlName, parentControl)} ` +
            `in ${filePath} — skipped (idempotent). ` +
            `To move it, call add-control again with previousSibling or positionType.`,
        }, asked);
      case 'refused':
        return { success: false, message: outcome.message };
    }

    await writeFileAtomic(filePath, normalizeD365Xml(outcome.xml));
    console.error(`[modify_d365fo_file] ✅ directXmlAddControl: added '${controlName}' (${iType}) to ${filePath}`);

    const shape = outcome.representation === 'nested'
      ? `nested <AxFormControl> under extension-owned parent`
      : `<AxFormExtensionControl> in the extension's root <Controls>`;
    const notes = outcome.notes.length
      ? '\n' + outcome.notes.map(n => `⚠️ ${n}`).join('\n')
      : '';
    return {
      success: true,
      message:
        `✅ Control '${controlName}' (${iType}) added to '${parentControl}' via direct XML fallback ` +
        `as a ${shape}. File: ${filePath}${notes}`,
    };
  } catch (err) {
    console.error(`[modify_d365fo_file] directXmlAddControl failed: ${err}`);
    return null;
  }
});

/** A control to create inside the one add-control names (controlChildren), same keys as the call itself. */
export interface ControlChildArgs {
  controlName?: string;
  controlType?: string;
  controlDataSource?: string;
  controlDataField?: string;
  controlLabel?: string;
  controlPattern?: string;
  controlPatternVersion?: string;
  controlChildren?: ControlChildArgs[];
}

/** What add-control CREATES a control with; none of it applies to a control that already exists. */
export interface ControlCreationArgs {
  controlType?: string;
  controlDataSource?: string;
  controlDataField?: string;
  controlLabel?: string;
  controlPattern?: string;
  controlPatternVersion?: string;
  controlChildren?: ControlChildArgs[];
}

const CREATION_ARG_NAMES = [
  'controlType', 'controlDataSource', 'controlDataField', 'controlLabel', 'controlPattern', 'controlPatternVersion',
] as const;

/** Pattern the designer gives a new tab page: the "Fields and field groups" form pattern. */
const TAB_PAGE_DEFAULT_PATTERN = { pattern: 'FieldsFieldGroups', patternVersion: '1.1' } as const;

/**
 * The <Pattern>/<PatternVersion> a control is written with. A TabPage gets the designer's default
 * (FieldsFieldGroups 1.1) unless the caller names one; a pattern without a version gets the one
 * version the pattern is known to ship as (1.1) — an unknown pattern is left versionless rather
 * than guessed at.
 */
function patternFor(
  typeValue: string,
  pattern: string | undefined,
  patternVersion: string | undefined,
): { pattern?: string; patternVersion?: string } {
  const asked = pattern?.trim();
  if (asked?.toLowerCase() === 'none') return {};
  if (!asked) {
    if (typeValue !== 'TabPage') return patternVersion ? { patternVersion } : {};
    return { ...TAB_PAGE_DEFAULT_PATTERN, ...(patternVersion?.trim() ? { patternVersion: patternVersion.trim() } : {}) };
  }
  const version = patternVersion?.trim() || (asked === TAB_PAGE_DEFAULT_PATTERN.pattern ? TAB_PAGE_DEFAULT_PATTERN.patternVersion : undefined);
  return { pattern: asked, ...(version ? { patternVersion: version } : {}) };
}

/** Maximum nesting add-control builds in one call: tab page → group → field is 3 levels deep, 6 is generous. */
const MAX_CONTROL_CHILD_DEPTH = 6;

/**
 * controlChildren → specs the XML writer nests. A string is the refusal to return as-is; a child
 * needs a name and a type this writer can emit, because a silently swapped type is a wrong form
 * under a ✅.
 */
function buildChildSpecs(children: ControlChildArgs[] | undefined, depth = 1): FormExtensionChildSpec[] | string {
  if (!children?.length) return [];
  if (depth > MAX_CONTROL_CHILD_DEPTH) return `controlChildren nests deeper than ${MAX_CONTROL_CHILD_DEPTH} levels — nothing was written.`;
  const specs: FormExtensionChildSpec[] = [];
  for (const child of children) {
    const name = typeof child?.controlName === 'string' ? child.controlName.trim() : '';
    if (!name) return 'Every entry of controlChildren needs a controlName — the control name is what the form, X++ and later edits refer to. Nothing was written.';
    const requested = child.controlType?.trim() || (child.controlChildren?.length ? 'Group' : 'String');
    const mapped = CONTROL_TYPE_TO_FORM_CONTROL[requested.toLowerCase()];
    if (!mapped) {
      const known = [...new Set(Object.values(CONTROL_TYPE_TO_FORM_CONTROL).map(c => c.typeValue))].join(', ');
      return `controlType "${requested}" of child "${name}" cannot be written into a form extension — nothing was written. Supported: ${known}.`;
    }
    const nested = buildChildSpecs(child.controlChildren, depth + 1);
    if (typeof nested === 'string') return nested;
    specs.push({
      controlName: name,
      iType: mapped.iType,
      typeValue: mapped.typeValue,
      dataSource: child.controlDataSource,
      dataField: child.controlDataField,
      label: child.controlLabel,
      ...patternFor(mapped.typeValue, child.controlPattern, child.controlPatternVersion),
      ...(nested.length ? { children: nested } : {}),
    });
  }
  return specs;
}

/**
 * Append the creation arguments a call on an EXISTING control did not apply. The
 * reply used to read "✅ moved" while a controlType/controlDataField in the same call
 * was dropped without a word — read as a re-typed or re-bound control.
 */
function withIgnoredOnExisting<T extends { success: boolean; message: string }>(
  result: T,
  asked: ControlCreationArgs | undefined,
): T {
  const ignored: string[] = CREATION_ARG_NAMES
    .filter(k => {
      const v = asked?.[k];
      return typeof v === 'string' && v.trim() !== '';
    })
    .map(k => `${k}="${asked?.[k]}"`);
  if (asked?.controlChildren?.length) {
    ignored.push(`controlChildren=[${asked.controlChildren.map(c => c?.controlName).join(', ')}]`);
  }
  if (!result.success || ignored.length === 0) return result;
  return {
    ...result,
    message:
      `${result.message}\n⚠️ Not applied: ${ignored.join(', ')} — the control ` +
      `already exists, so add-control only positions it. DataSource, DataField and Label are set on an ` +
      `existing control with modify-property and controlName; another control type needs remove-control, ` +
      `then add-control.`,
  };
}

/**
 * Whether this add-control MOVES a control the form (or extension) file already
 * defines: a position is given and the control exists. Such a call creates nothing
 * (addBaseFormControl / directXmlAddControl), so the DataGroup and sub-pattern
 * pre-flights — which judge a NEW control by its controlType/controlDataField —
 * must not refuse it over arguments it never applies. One read, and only for a
 * positioned add-control.
 */
export async function addControlMovesExisting(
  args: { controlName?: string; previousSibling?: string; positionType?: string },
  objectType: string,
  objectName: string,
  explicitFilePath: string | undefined,
  symbolIndex: unknown,
): Promise<boolean> {
  if (objectType !== 'form' && objectType !== 'form-extension') return false;
  if (!args.controlName || !(args.previousSibling?.trim() || args.positionType?.trim())) return false;
  let ownXml: string | null = null;
  if (explicitFilePath) ownXml = await fs.readFile(explicitFilePath, 'utf-8').catch(() => null);
  ownXml ??= await findBaseObjectXml(objectType, objectName, symbolIndex).catch(() => null);
  return !!ownXml && formDefinesControl(ownXml, args.controlName);
}

/** " (in 'Grp', not 'Design')" when the control lives under another parent than the one named. */
function elsewhereNote(xml: string, controlName: string, parentControl: string | undefined): string {
  const found = findFormControl(xml, controlName, parentControl);
  return found && !found.inRequestedParent ? ` (in '${found.parentName}', not '${parentControl}')` : '';
}

/** Move a control the file defines; shared by the two writers below, which hold the file lock. */
async function placeInFile(
  filePath: string,
  content: string,
  spec: PlaceFormControlSpec,
): Promise<{ success: boolean; message: string; skipped?: boolean }> {
  const outcome = placeFormControl(content, spec);
  switch (outcome.kind) {
    case 'unsupported':
      return { success: false, message: `${filePath} is not an AxForm or AxFormExtension; no control could be positioned in it.` };
    case 'not-found':
      return {
        success: false,
        message: `Control '${spec.controlName}' is not defined in ${filePath}. ` +
          (outcome.present.length ? `Controls in this file: ${outcome.present.join(', ')}.` : 'This file defines no controls.'),
      };
    case 'refused':
      return { success: false, message: outcome.message };
  }
  if (outcome.changed) await writeFileAtomic(filePath, normalizeD365Xml(outcome.xml));
  return {
    success: true,
    ...(outcome.changed ? {} : { skipped: true }),
    message: `${outcome.changed ? '✅' : 'ℹ️'} ${outcome.detail}. File: ${filePath}`,
  };
}

/** Move a control already in the file to previousSibling / positionType. */
export const directXmlPlaceControl = serializedOnFile(async (
  filePath: string,
  spec: PlaceFormControlSpec,
): Promise<{ success: boolean; message: string; skipped?: boolean }> => {
  const content = (await fs.readFile(filePath, 'utf-8')).replace(/^﻿/, '').replace(/\r\n/g, '\n');
  return placeInFile(filePath, content, spec);
});

/**
 * add-control on a plain form: the bridge creates the control, the XML puts it in place.
 *
 * The bridge's AddControl has no position (it appends to the parent) and no duplicate
 * check, so a control the form already defines is not added again: it is moved when a
 * position was asked for, and reported as present otherwise. A control the bridge did
 * add is then moved to previousSibling / positionType; a failure there leaves it, added,
 * at the end of its parent, and says so. A position that cannot work is refused before
 * the bridge writes anything.
 *
 * Every outcome the bridge took no part in is marked viaXmlFallback (and skipped when
 * nothing was written), so the reply neither credits nor blames IMetadataProvider.
 */
export async function addBaseFormControl(
  filePath: string,
  spec: PlaceFormControlSpec & { parentControl: string } & ControlCreationArgs,
  addViaBridge: () => Promise<{ success: boolean; message: string } | null>,
): Promise<{ success: boolean; message: string; viaXmlFallback?: boolean; skipped?: boolean } | null> {
  const positioned = !!(spec.previousSibling || spec.positionType);
  let existing = '';
  try { existing = (await fs.readFile(filePath, 'utf-8')).replace(/\r\n/g, '\n'); } catch { /* the bridge resolves the form itself */ }
  if (existing && formDefinesControl(existing, spec.controlName)) {
    return viaXmlFallback(withIgnoredOnExisting(positioned
      ? await directXmlPlaceControl(filePath, spec)
      : {
          success: true,
          skipped: true,
          message: `ℹ️ Control '${spec.controlName}' is already on the form` +
            `${elsewhereNote(existing, spec.controlName, spec.parentControl)} — nothing added. ` +
            `To move it, call add-control again with previousSibling or positionType. File: ${filePath}`,
        }, spec));
  }
  const refusal = positioned ? checkNewControlPosition(existing, spec) : undefined;
  if (refusal) return viaXmlFallback({ success: false, message: refusal });
  const added = await addViaBridge();
  if (!added?.success || !positioned) return added;
  // The bridge has saved the control: from here every outcome is a success that says
  // where the control is. A throw (a locked file, say) must not become ❌ over a
  // control that IS on the form.
  let placed: { success: boolean; message: string };
  try {
    placed = await directXmlPlaceControl(filePath, spec);
  } catch (err) {
    placed = { success: false, message: err instanceof Error ? err.message : String(err) };
  }
  return {
    success: true,
    message: placed.success
      ? `${added.message}\n${placed.message}`
      : `${added.message}\n⚠️ Added at the END of '${spec.parentControl}' — it could not be positioned: ${placed.message}`,
  };
}

/**
 * Normalises a NoYes-shaped flag to a boolean.
 *
 * The wire type is boolean, but the value these params end up as in AxTable XML
 * is `No`/`Yes`, so callers legitimately pass the string spelling (corpus #27:
 * indexAllowDuplicates="No" was rejected with a bare "expected boolean").
 * Anything unrecognised returns undefined so the op's own default applies.
 */
export function coerceNoYesFlag(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const v = value.trim().toLowerCase();
    if (v === 'yes' || v === 'true' || v === '1') return true;
    if (v === 'no' || v === 'false' || v === '0') return false;
  }
  return undefined;
}

/**
 * Direct XML fallback for add-index on a TABLE.
 *
 * The C# bridge's AddIndex resolves its target via _provider.Tables.Read(name),
 * whose DiskProvider metadata roots are fixed at bridge startup. A table CREATED
 * THIS SESSION is therefore reported "Table '<name>' not found" — even after
 * update_symbol_index and even when an explicit filePath was supplied (filePath
 * only steers the TS-side file lookup, never the bridge's own name resolution).
 * Corpus evidence: 2026-07-21T19__L2-error-handling-infolog (add-index on
 * ConDemoTicket failed 3×) and 2026-07-21T20__L3-workflow-document-submit.
 * With no working grounded path the only way to land the index was
 * d365fo_file(action="create", overwrite=true) — the whole-file escape hatch the
 * eval loop forbids.
 *
 * This writes an <AxTableIndex> element straight into the table's <Indexes>
 * collection, in the shape the D365FO SDK serialises: <Name>, <AllowDuplicates>,
 * optional <AlternateKey>, then <Fields> of <AxTableIndexField><DataField>.
 * <Indexes> is a collection sibling, NOT part of the order-sensitive top-level
 * property block, so appending to it is safe. Unlike the bridge it edits the file
 * on disk, so it is unaffected by what the provider loaded at startup — and it
 * carries allowDuplicates/alternateKey, which the whole-file overwrite workaround
 * dropped (cluster #35).
 */
export const directXmlAddIndex = serializedOnFile(async (
  filePath: string,
  indexName: string,
  fields: string[] | undefined,
  allowDuplicates: boolean | undefined,
  alternateKey: boolean | undefined,
): Promise<{ success: boolean; message: string; skipped?: boolean } | null> => {
  // The bridge refuses an index with no fields (it writes <Fields /> — an index that
  // compiles, warns about nothing and indexes nothing). This fallback runs precisely
  // when the bridge call failed, so without the same gate it would catch the refusal
  // and land the empty index anyway, under a ✅.
  const namedFields = (fields ?? []).filter(f => typeof f === 'string' && f.trim() !== '');
  if (namedFields.length === 0) {
    return {
      success: false,
      message:
        `Index '${indexName}' has no fields — pass indexFields as [{ fieldName: "<field>" }]. ` +
        `An index with an empty <Fields /> collection compiles clean and indexes nothing.`,
    };
  }

  try {
    const rawContent = await fs.readFile(filePath, 'utf-8');
    const content = rawContent.replace(/^﻿/, '').replace(/\r\n/g, '\n');

    // Only tables and table-extensions carry an <Indexes> collection — bail on any
    // other shape so a mis-typed objectType never corrupts an unrelated file.
    //
    // AxTableExtension is included deliberately: the bridge gained a table-extension
    // path for AddIndex (#799), but its provider still resolves against metadata roots
    // fixed at startup, so an extension CREATED THIS SESSION is unresolvable there —
    // the very hole this fallback exists to close. The extension's <Indexes> collection
    // holds the same <AxTableIndex> element as a table's, so the patch below is
    // shape-identical. Note `\b` does NOT match `<AxTableExtension` (E is a word char),
    // which is why the extension needs its own alternative rather than a looser pattern.
    if (!/<AxTable\b/.test(content) && !/<AxTableExtension\b/.test(content)) return null;

    // Idempotent: if an index with this name already exists, nothing is written —
    // and that is a skip, not an add. "✅ … already present" counted as applied in a
    // batch, and read as success when the existing index had different fields.
    if (new RegExp(`<AxTableIndex>\\s*<Name>${indexName}</Name>`).test(content)) {
      return {
        success: true,
        skipped: true,
        message: `⏭️ NOT written — index '${indexName}' already exists in ${filePath}. ` +
          `To change it, remove-index then add-index.`,
      };
    }

    const fieldElements = namedFields
      .map(f =>
        `\t\t\t\t<AxTableIndexField>\n` +
        `\t\t\t\t\t<DataField>${f}</DataField>\n` +
        `\t\t\t\t</AxTableIndexField>`)
      .join('\n');

    const newElement =
      `\t\t<AxTableIndex>\n` +
      `\t\t\t<Name>${indexName}</Name>\n` +
      `\t\t\t<AllowDuplicates>${allowDuplicates ? 'Yes' : 'No'}</AllowDuplicates>\n` +
      (alternateKey ? `\t\t\t<AlternateKey>Yes</AlternateKey>\n` : '') +
      `\t\t\t<Fields>\n${fieldElements}\n\t\t\t</Fields>\n` +
      `\t\t</AxTableIndex>`;

    let updated: string;
    if (content.includes('<Indexes />')) {
      updated = content.replace('<Indexes />', `<Indexes>\n${newElement}\n\t</Indexes>`);
    } else if (content.includes('</Indexes>')) {
      updated = content.replace('</Indexes>', `${newElement}\n\t</Indexes>`);
    } else {
      // No <Indexes> collection at all — not a shape we can safely patch.
      return null;
    }

    if (updated === content) return null;

    await writeFileAtomic(filePath, normalizeD365Xml(updated));
    console.error(`[modify_d365fo_file] ✅ directXmlAddIndex: added '${indexName}' to ${filePath}`);
    return {
      success: true,
      message: `✅ Index '${indexName}' added via direct XML fallback (bridge could not resolve the same-session table). File: ${filePath}`,
    };
  } catch (err) {
    console.error(`[modify_d365fo_file] directXmlAddIndex failed: ${err}`);
    return null;
  }
});

/**
 * Direct XML writer for modify-index on a TABLE or TABLE-EXTENSION.
 *
 * The C# bridge has no ModifyIndex operation. The workaround of remove-index +
 * add-index drops the table's PrimaryIndex back-reference, requiring a follow-up
 * modify-property call to restore it. This writer patches only the properties the
 * caller names on the existing index block, leaving the field list and every other
 * element untouched.
 *
 * Returns null when the file is not an AxTable / AxTableExtension so the caller
 * can surface the right error. A missing index returns a failure (not null) so
 * the dispatcher does NOT retry as a missing-parameter case.
 */
export const directXmlModifyIndex = serializedOnFile(async (
  filePath: string,
  indexName: string,
  allowDuplicates: boolean | undefined,
  alternateKey: boolean | undefined,
  more: { enabled?: boolean; validTimeStateKey?: boolean; validTimeStateMode?: string } = {},
): Promise<{ success: boolean; message: string; skipped?: boolean } | null> => {
  if ([allowDuplicates, alternateKey, ...Object.values(more)].every(v => v === undefined)) return null;

  try {
    const rawContent = await fs.readFile(filePath, 'utf-8');
    const content = rawContent.replace(/^﻿/, '').replace(/\r\n/g, '\n');

    if (!/<AxTable\b/.test(content) && !/<AxTableExtension\b/.test(content)) return null;

    // Locate the AxTableIndex block matching the caller's name.
    const blockRe = /<AxTableIndex>[\s\S]*?<\/AxTableIndex>/g;
    let m: RegExpExecArray | null;
    let targetStart = -1;
    let targetEnd = -1;
    let targetBlock = '';

    while ((m = blockRe.exec(content)) !== null) {
      const block = m[0];
      const nameMatch = /<Name>\s*([^<]*?)\s*<\/Name>/.exec(block);
      if (nameMatch && nameMatch[1].toLowerCase() === indexName.trim().toLowerCase()) {
        targetStart = m.index;
        targetEnd = m.index + block.length;
        targetBlock = block;
        break;
      }
    }

    if (targetStart === -1) {
      return {
        success: false,
        message:
          `❌ Index '${indexName}' not found in ${filePath} — nothing was written. ` +
          `Use add-index to create it.`,
      };
    }

    let patchedBlock = targetBlock;
    const changes: string[] = [];

    const set = (property: IndexProperty, wanted: boolean | string | undefined): void => {
      if (wanted === undefined) return;
      const value = typeof wanted === 'string' ? wanted : wanted ? 'Yes' : 'No';
      const r = setIndexProperty(patchedBlock, property, value);
      changes.push(r.block === patchedBlock ? `${property} already ${value}` : `${property}=${value} (was ${r.previous})`);
      patchedBlock = r.block;
    };
    set('AllowDuplicates', allowDuplicates);
    set('AlternateKey', alternateKey);
    set('Enabled', more.enabled);
    set('ValidTimeStateKey', more.validTimeStateKey);
    set('ValidTimeStateMode', more.validTimeStateMode);

    if (patchedBlock === targetBlock) {
      return {
        success: true,
        skipped: true,
        message:
          `ℹ️ Index '${indexName}' already has the requested values (${changes.join(', ')}) — ` +
          `nothing written. File: ${filePath}`,
      };
    }

    const updated = content.slice(0, targetStart) + patchedBlock + content.slice(targetEnd);
    await writeFileAtomic(filePath, normalizeD365Xml(updated));
    console.error(`[modify_d365fo_file] ✅ directXmlModifyIndex: modified '${indexName}' in ${filePath}`);
    return {
      success: true,
      message: `✅ Index '${indexName}': ${changes.join(', ')}. File: ${filePath}`,
    };
  } catch (err) {
    console.error(`[modify_d365fo_file] directXmlModifyIndex failed: ${err}`);
    return { success: false, message: `❌ modify-index failed: ${err}` };
  }
});

/**
 * Write the key fields and included columns of an EXISTING index in place (see
 * utils/tableIndexFieldsXml.ts). Neither the bridge's AddIndex nor any other bridge call knows
 * <IncludedColumn>, so add-index stamps it here after the index is written, and re-sending an
 * existing index with the same key fields but other included columns lands here directly —
 * without the remove-index + add-index round trip, which clears the table's PrimaryIndex /
 * ClusteredIndex / ReplacementKey references and moves the index to the end of <Indexes>.
 */
export const directXmlSetIndexFields = serializedOnFile(async (
  filePath: string,
  indexName: string,
  fields: IndexFieldSpec[],
): Promise<{ success: boolean; message: string } | null> => {
  try {
    const rawContent = await fs.readFile(filePath, 'utf-8');
    const content = rawContent.replace(/^﻿/, '').replace(/\r\n/g, '\n');
    if (!/<AxTable\b/.test(content) && !/<AxTableExtension\b/.test(content)) return null;
    const r = rewriteIndexFields(content, indexName, fields);
    if (r.kind === 'refused') return { success: false, message: r.message };
    const summary =
      `key fields [${r.keys.join(', ')}]` +
      (r.included.length ? `, included columns [${r.included.join(', ')}]` : ', no included columns');
    if (!r.changed) {
      return { success: true, message: `✅ Index '${indexName}' already has ${summary} — nothing to write.` };
    }
    await writeFileAtomic(filePath, normalizeD365Xml(r.xml));
    console.error(`[modify_d365fo_file] ✅ directXmlSetIndexFields: '${indexName}' in ${filePath}`);
    const delta = [
      r.added.length ? `added ${r.added.join(', ')}` : '',
      r.removed.length ? `removed ${r.removed.join(', ')}` : '',
    ].filter(Boolean).join('; ');
    return {
      success: true,
      message: `✅ Index '${indexName}': ${summary}${delta ? ` (${delta})` : ''} written into the XML.`,
    };
  } catch (err) {
    console.error(`[modify_d365fo_file] directXmlSetIndexFields failed: ${err}`);
    return null;
  }
});

/**
 * The two element names a data source can carry inside a query's <DataSources>:
 * the root of the query, and a joined child. A child is NOT a nested
 * <AxQuerySimpleRootDataSource> — that element never nests — so both names have
 * to be scanned, or every joined data source is unreachable.
 */
const QUERY_DATASOURCE_TAGS: readonly string[] = [
  'AxQuerySimpleRootDataSource',
  'AxQuerySimpleEmbeddedDataSource',
  'AxQuerySimpleDerivedDataSource',
];

/** One data source inside <ViewMetadata>: its own block bounds, element and <Name>. */
interface QueryDataSourceBlock {
  start: number;
  end: number;
  tag: string;
  name: string;
}

/** A direct child element located inside a parent block, with its content bounds. */
type DirectChild =
  | { selfClosing: true; start: number; end: number }
  | { selfClosing: false; start: number; end: number; innerStart: number; innerEnd: number };

/** The tag grammar every scan below shares. Cloned per use — /g carries lastIndex. */
const XML_TAG_SOURCE = /<(\/?)([A-Za-z_][\w.-]*)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>/.source;

/**
 * Blanks CDATA sections and comments while preserving every offset, so a tag scan
 * cannot be derailed by markup-looking text inside them: a <ViewMetadata> always
 * carries a <SourceCode> CDATA block ahead of its <DataSources>. Offsets from a
 * masked scan index the original string unchanged.
 */
function maskXmlNonMarkup(content: string): string {
  return content.replace(/<!\[CDATA\[[\s\S]*?\]\]>|<!--[\s\S]*?-->/g, m => ' '.repeat(m.length));
}

/**
 * Offsets of the FIRST DIRECT child element named `childName` inside `block`,
 * where `block` starts with its parent's opening tag and ends with the matching
 * close.
 *
 * Depth-counted, so a same-named element inside a NESTED child never matches.
 * <Ranges> needs this more than any other collection: a joined data source has a
 * <Ranges> of its own and it comes FIRST in document order, so
 * `block.replace('<Ranges />', …)` writes the range onto the joined table instead
 * of the one that was asked for — valid XML, different query.
 */
function findDirectChild(block: string, childName: string): DirectChild | null {
  const openTag = /^<[A-Za-z_][\w.-]*(?:"[^"]*"|'[^']*'|[^>"'])*?>/.exec(block);
  if (!openTag) return null;

  const tagRe = new RegExp(XML_TAG_SOURCE, 'g');
  tagRe.lastIndex = openTag[0].length;
  let depth = 0;
  let m: RegExpExecArray | null;

  while ((m = tagRe.exec(block)) !== null) {
    const [full, closing, name, , selfClosing] = m;
    if (selfClosing) {
      if (depth === 0 && name === childName) {
        return { selfClosing: true, start: m.index, end: m.index + full.length };
      }
      continue;
    }
    if (closing) {
      if (depth === 0) return null;   // the parent's own closing tag — child absent
      depth--;
      continue;
    }
    if (depth === 0 && name === childName) {
      const innerStart = m.index + full.length;
      let inner = 1;
      const innerRe = new RegExp(XML_TAG_SOURCE, 'g');
      innerRe.lastIndex = innerStart;
      let im: RegExpExecArray | null;
      while ((im = innerRe.exec(block)) !== null) {
        if (im[4]) continue;          // self-closing: no depth change
        if (im[1]) {
          inner--;
          if (inner === 0) {
            return { selfClosing: false, start: m.index, end: im.index + im[0].length, innerStart, innerEnd: im.index };
          }
        } else {
          inner++;
        }
      }
      return null;
    }
    depth++;
  }
  return null;
}

/**
 * Every data source in `maskedContent`, root and joined alike, with the block
 * bounds and the <Name> each one carries.
 */
function findQueryDataSourceBlocks(content: string, maskedContent: string): QueryDataSourceBlock[] {
  const tagRe = new RegExp(XML_TAG_SOURCE, 'g');
  const open: Array<{ tag: string; start: number }> = [];
  const found: QueryDataSourceBlock[] = [];
  let m: RegExpExecArray | null;

  while ((m = tagRe.exec(maskedContent)) !== null) {
    const [full, closing, tag, , selfClosing] = m;
    if (selfClosing || !QUERY_DATASOURCE_TAGS.includes(tag)) continue;
    if (!closing) {
      open.push({ tag, start: m.index });
      continue;
    }
    const started = open.pop();
    // Unbalanced markup — stop rather than pair the wrong tags up.
    if (!started || started.tag !== tag) return found;
    const end = m.index + full.length;
    const block = maskedContent.slice(started.start, end);
    const nameChild = findDirectChild(block, 'Name');
    found.push({
      start: started.start,
      end,
      tag: started.tag,
      name: nameChild && !nameChild.selfClosing
        ? content.slice(started.start + nameChild.innerStart, started.start + nameChild.innerEnd)
        : '',
    });
  }
  return found;
}

/** The leading tabs/spaces of the line `offset` sits on ('' when it is not indented). */
function lineIndentAt(content: string, offset: number): string {
  const lineStart = content.lastIndexOf('\n', offset - 1) + 1;
  const lead = content.slice(lineStart, offset);
  return /^[\t ]*$/.test(lead) ? lead : '';
}

/** Resolution of `dataSourceName` to exactly one data source and its OWN <Ranges>. */
type QueryRangesTarget =
  | { ok: true; ds: QueryDataSourceBlock; ranges: DirectChild; indent: string }
  | { ok: false; reason: 'not-found'; known: string[] }
  | { ok: false; reason: 'ambiguous' }
  | { ok: false; reason: 'no-ranges' };

/**
 * Resolves the named data source and locates the <Ranges> collection that data
 * source OWNS — never a joined child's, and never a parent's.
 *
 * Refuses to guess when two data sources share the name, per the rule every XML
 * writer here follows: an ambiguous target is an error, not a coin flip.
 */
function resolveQueryRanges(
  content: string,
  maskedContent: string,
  dataSourceName: string,
): QueryRangesTarget {
  const blocks = findQueryDataSourceBlocks(content, maskedContent);
  const matches = blocks.filter(b => b.name === dataSourceName);
  if (matches.length === 0) {
    return { ok: false, reason: 'not-found', known: blocks.map(b => b.name).filter(Boolean) };
  }
  if (matches.length > 1) return { ok: false, reason: 'ambiguous' };

  const ds = matches[0];
  const ranges = findDirectChild(maskedContent.slice(ds.start, ds.end), 'Ranges');
  if (!ranges) return { ok: false, reason: 'no-ranges' };

  return { ok: true, ds, ranges, indent: lineIndentAt(content, ds.start + ranges.start) };
}

/** Every <AxQuerySimpleDataSourceRange> element inside a <Ranges> body, with its own <Name>. */
function queryRangeElements(rangesInner: string): Array<{ start: number; end: number; name: string }> {
  const re = /[\t ]*<AxQuerySimpleDataSourceRange>[\s\S]*?<\/AxQuerySimpleDataSourceRange>\n?/g;
  const out: Array<{ start: number; end: number; name: string }> = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(rangesInner)) !== null) {
    // <Name> is FIRST in every one of the 1192 ranges Microsoft ships, but the
    // deserializer does not care about order, so neither does this.
    const name = /<Name>([\s\S]*?)<\/Name>/.exec(m[0]);
    out.push({ start: m.index, end: m.index + m[0].length, name: name ? name[1] : '' });
  }
  return out;
}

/** AOT names are identifiers — 9275 shipped query data sources and every range agree. */
function nonIdentifierName(value: string): boolean {
  return !/^[A-Za-z_][A-Za-z0-9_]*$/.test(value);
}

/** Renders the resolution failure the same way for both query-range writers. */
function queryRangeTargetError(
  op: string,
  target: Exclude<QueryRangesTarget, { ok: true }>,
  dataSourceName: string,
  filePath: string,
): { success: false; message: string } {
  if (target.reason === 'ambiguous') {
    return {
      success: false,
      message:
        `❌ ${op}: '${dataSourceName}' names more than one data source in the ViewMetadata of '${filePath}' — ` +
        `refusing to guess which one to write. Rename one of them, or edit this entity in Visual Studio.`,
    };
  }
  if (target.reason === 'no-ranges') {
    return {
      success: false,
      message:
        `❌ ${op}: data source '${dataSourceName}' in '${filePath}' has no <Ranges> collection of its own. ` +
        `The ViewMetadata structure may not follow the expected layout.`,
    };
  }
  const known = target.known.length > 0 ? target.known.join(', ') : '(none)';
  return {
    success: false,
    message:
      `❌ ${op}: data source '${dataSourceName}' not found in ViewMetadata of '${filePath}'. ` +
      `Data sources in this entity: ${known}. ` +
      `Pass the <Name> of the root data source (usually the primary table) or of a joined data source.`,
  };
}

/**
 * Direct XML writer for add-query-range on an AxDataEntityView.
 *
 * Inserts an <AxQuerySimpleDataSourceRange> into the <Ranges> the named data
 * source OWNS, inside <ViewMetadata>. There is no bridge API for this operation —
 * the C# bridge does not expose AddQueryRange on entities — so this direct writer
 * is the only path.
 *
 * Idempotent: a RANGE (not merely some element) with the same Name already in that
 * collection is left unchanged and success is returned.
 */
export const directXmlAddQueryRange = serializedOnFile(async (
  filePath: string,
  dataSourceName: string,
  rangeField: string,
  rangeName: string,
  rangeValue: string,
): Promise<{ success: boolean; message: string } | null> => {
  try {
    const rawContent = await fs.readFile(filePath, 'utf-8');
    const content = rawContent.replace(/^﻿/, '').replace(/\r\n/g, '\n');

    if (!/<AxDataEntityView\b/.test(content)) {
      return {
        success: false,
        message:
          `❌ add-query-range: '${filePath}' is not an AxDataEntityView — nothing was written. ` +
          `Use objectType="data-entity". An AOT query takes its ranges at create time: ` +
          `d365fo_file(action="create", objectType="query") with properties.ranges.`,
      };
    }

    const badName = [
      ['dataSourceName', dataSourceName], ['rangeField', rangeField], ['rangeName', rangeName],
    ].find(([, v]) => nonIdentifierName(v));
    if (badName) {
      return {
        success: false,
        message:
          `❌ add-query-range: ${badName[0]} '${badName[1]}' is not a valid AOT name — ` +
          `letters, digits and underscore only, not starting with a digit.`,
      };
    }

    // A range with no value filters nothing, and NONE of the 1192 ranges Microsoft
    // ships omits <Value> — so an omitted value is a mistake worth naming, not a
    // shape to invent. The empty-string filter is the two-character value "".
    if (rangeValue === '') {
      return {
        success: false,
        message:
          `❌ add-query-range: rangeValue is required — a range with no value filters nothing. ` +
          `Pass the value to filter on (e.g. "1" for a NoYes field, "Sales" for an enum), ` +
          `or the two characters "" for the empty-string filter, which is how D365FO stores it.`,
      };
    }

    const masked = maskXmlNonMarkup(content);
    const target = resolveQueryRanges(content, masked, dataSourceName);
    if (!target.ok) return queryRangeTargetError('add-query-range', target, dataSourceName, filePath);

    const { ds, ranges, indent } = target;
    const rangesInner = ranges.selfClosing
      ? ''
      : content.slice(ds.start + ranges.innerStart, ds.start + ranges.innerEnd);

    // Idempotent — scoped to THIS collection and anchored on the range element, so
    // a mapped field, a relation or the data source's own <Name> never reads as a
    // range that is already there (which silently skipped the write it was meant
    // to guard).
    if (queryRangeElements(rangesInner).some(r => r.name === rangeName)) {
      return {
        success: true,
        message:
          `✅ Range '${rangeName}' already present in datasource '${dataSourceName}' — skipped (idempotent).`,
      };
    }

    // Canonical shape and order — <Name>, <Field>, <Value> — indented off the
    // <Ranges> that was actually found, so a joined data source nests correctly.
    const rangeElement =
      `${indent}\t<AxQuerySimpleDataSourceRange>\n` +
      `${indent}\t\t<Name>${escapeXml(rangeName)}</Name>\n` +
      `${indent}\t\t<Field>${escapeXml(rangeField)}</Field>\n` +
      `${indent}\t\t<Value>${escapeXml(rangeValue)}</Value>\n` +
      `${indent}\t</AxQuerySimpleDataSourceRange>`;

    // Existing entries stay verbatim; only the newline + indent that sat in front
    // of </Ranges> is rebuilt around the new element.
    const existing = rangesInner.replace(/\s*$/, '');
    const newRanges = `<Ranges>${existing}\n${rangeElement}\n${indent}</Ranges>`;

    const updated =
      content.slice(0, ds.start + ranges.start) + newRanges + content.slice(ds.start + ranges.end);
    if (updated === content) return null;

    await writeFileAtomic(filePath, normalizeD365Xml(updated));
    console.error(
      `[modify_d365fo_file] ✅ directXmlAddQueryRange: added range '${rangeName}' ` +
      `(${rangeField}=${rangeValue}) to '${dataSourceName}' in ${filePath}`,
    );
    return {
      success: true,
      message:
        `✅ Query range '${rangeName}' (${rangeField} = '${rangeValue}') added to datasource '${dataSourceName}'. ` +
        `File: ${filePath}`,
    };
  } catch (err) {
    console.error(`[modify_d365fo_file] directXmlAddQueryRange failed: ${err}`);
    return null;
  }
});

/**
 * Direct XML writer for remove-query-range on an AxDataEntityView.
 *
 * Removes the <AxQuerySimpleDataSourceRange> whose <Name> equals `rangeName` from
 * the <Ranges> the named data source OWNS — a same-named range on a joined data
 * source is left alone. Collapses <Ranges>…</Ranges> to <Ranges /> when the
 * collection becomes empty. Idempotent: not-found is reported as success.
 */
export const directXmlRemoveQueryRange = serializedOnFile(async (
  filePath: string,
  dataSourceName: string,
  rangeName: string,
): Promise<{ success: boolean; message: string } | null> => {
  try {
    const rawContent = await fs.readFile(filePath, 'utf-8');
    const content = rawContent.replace(/^﻿/, '').replace(/\r\n/g, '\n');

    if (!/<AxDataEntityView\b/.test(content)) {
      return {
        success: false,
        message:
          `❌ remove-query-range: '${filePath}' is not an AxDataEntityView — nothing was written. ` +
          `Use objectType="data-entity".`,
      };
    }

    const badName = [['dataSourceName', dataSourceName], ['rangeName', rangeName]]
      .find(([, v]) => nonIdentifierName(v));
    if (badName) {
      return {
        success: false,
        message:
          `❌ remove-query-range: ${badName[0]} '${badName[1]}' is not a valid AOT name — ` +
          `letters, digits and underscore only, not starting with a digit.`,
      };
    }

    const masked = maskXmlNonMarkup(content);
    const target = resolveQueryRanges(content, masked, dataSourceName);
    if (!target.ok) return queryRangeTargetError('remove-query-range', target, dataSourceName, filePath);

    const { ds, ranges } = target;
    if (ranges.selfClosing) {
      return {
        success: true,
        message:
          `✅ Range '${rangeName}' not present in datasource '${dataSourceName}' — nothing to remove.`,
      };
    }

    const rangesInner = content.slice(ds.start + ranges.innerStart, ds.start + ranges.innerEnd);
    const elements = queryRangeElements(rangesInner);
    const doomed = elements.find(r => r.name === rangeName);
    if (!doomed) {
      return {
        success: true,
        message:
          `✅ Range '${rangeName}' not present in datasource '${dataSourceName}' — nothing to remove.`,
      };
    }

    const remainingInner = rangesInner.slice(0, doomed.start) + rangesInner.slice(doomed.end);
    const newRanges = elements.length === 1
      ? '<Ranges />'
      : `<Ranges>${remainingInner}</Ranges>`;

    const updated =
      content.slice(0, ds.start + ranges.start) + newRanges + content.slice(ds.start + ranges.end);
    if (updated === content) return null;

    await writeFileAtomic(filePath, normalizeD365Xml(updated));
    console.error(
      `[modify_d365fo_file] ✅ directXmlRemoveQueryRange: removed range '${rangeName}' ` +
      `from '${dataSourceName}' in ${filePath}`,
    );
    return {
      success: true,
      message:
        `✅ Query range '${rangeName}' removed from datasource '${dataSourceName}'. File: ${filePath}`,
    };
  } catch (err) {
    console.error(`[modify_d365fo_file] directXmlRemoveQueryRange failed: ${err}`);
    return null;
  }
});

/** One field to append to one query data source. */
export interface QueryFieldRequest {
  dataSource: string;
  fieldName: string;
  /** <Name> of the new entry; defaults to fieldName. */
  fieldAlias?: string;
  /** Written as <Tags> between <Name> and <Field> (AxQuerySimpleDataSourceField order: Name, Tags, DerivedTable, Field). */
  tags?: string;
}

/**
 * Optional table-field probe. Returns false only when the table is known AND the
 * field is not one of its columns; true when it is, or when nothing can be said.
 */
export type QueryFieldProbe = (table: string, field: string) => boolean;

/** Direct child text of a data source block (`<Table>`, `<DynamicFields>`), '' when absent. */
function dataSourceChildText(content: string, maskedContent: string, ds: QueryDataSourceBlock, child: string): string {
  const c = findDirectChild(maskedContent.slice(ds.start, ds.end), child);
  if (!c || c.selfClosing) return '';
  return content.slice(ds.start + c.innerStart, ds.start + c.innerEnd).trim();
}

/** Every <AxQuerySimpleDataSourceField> in a <Fields> body, with its start/end, <Name> and <Field>. */
function queryFieldEntries(
  fieldsInner: string,
  maskedInner: string,
): Array<{ start: number; end: number; name: string; field: string; plain: boolean }> {
  // Matched on the masked text, so a commented-out entry is not an entry; read from the real text.
  const re = /<AxQuerySimpleDataSourceField\b[^>]*>[\s\S]*?<\/AxQuerySimpleDataSourceField>/g;
  const out: Array<{ start: number; end: number; name: string; field: string; plain: boolean }> = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(maskedInner)) !== null) {
    const text = fieldsInner.slice(m.index, m.index + m[0].length);
    const name = /<Name>([\s\S]*?)<\/Name>/.exec(text);
    const field = /<Field>([\s\S]*?)<\/Field>/.exec(text);
    out.push({
      start: m.index,
      end: m.index + m[0].length,
      name: name ? name[1] : '',
      field: field ? field[1] : '',
      // An aggregate entry (i:type="…FieldMax" and the like) selects a computed value, and an entry with a
      // <DerivedTable> a column of a derived table (12,614 shipped entries): neither is the plain column.
      plain: !/\bi:type\s*=/.test(text.slice(0, text.indexOf('>') + 1)) && !/<DerivedTable\b/.test(text),
    });
  }
  return out;
}

/**
 * Pure insertion of one <AxQuerySimpleDataSourceField> as the LAST entry of the named
 * data source's own <Fields>. Nothing else in `content` is touched: BOM, indentation,
 * line endings and every other byte survive, because the new text is spliced in, not
 * re-serialized. A nested data source's <Fields> is never mistaken for the parent's.
 */
export function insertQueryDataSourceField(
  content: string,
  req: QueryFieldRequest,
  probe?: QueryFieldProbe,
): { ok: true; content: string; changed: boolean; message: string; kind?: 'present' | 'dynamic' } | { ok: false; message: string } {
  const { dataSource, fieldName } = req;
  const alias = req.fieldAlias || fieldName;
  const bad = [['dataSource', dataSource], ['fieldName', fieldName], ['fieldAlias', alias]]
    .find(([, v]) => nonIdentifierName(v));
  if (bad) {
    return {
      ok: false,
      message: `${bad[0]} '${bad[1]}' is not a valid AOT name — letters, digits and underscore only, not starting with a digit.`,
    };
  }

  const masked = maskXmlNonMarkup(content);
  const blocks = findQueryDataSourceBlocks(content, masked);
  const names = blocks.map(b => b.name).filter(Boolean);
  const matches = blocks.filter(b => b.name === dataSource);
  if (matches.length === 0) {
    return {
      ok: false,
      message: `data source '${dataSource}' not found. Data sources in this query: ${names.length ? names.join(', ') : '(none)'}.`,
    };
  }
  if (matches.length > 1) {
    return {
      ok: false,
      message:
        `'${dataSource}' names more than one data source (${matches.length}) — refusing to guess which one to write. ` +
        `Data sources in this query: ${names.join(', ')}. Rename one of them, or edit this query in Visual Studio.`,
    };
  }

  const ds = matches[0];
  if (/^yes$/i.test(dataSourceChildText(content, masked, ds, 'DynamicFields'))) {
    return {
      ok: true,
      content,
      changed: false,
      kind: 'dynamic',
      message: `data source '${dataSource}' has DynamicFields=Yes — '${fieldName}' is selected dynamically, nothing written.`,
    };
  }

  const fields = findDirectChild(masked.slice(ds.start, ds.end), 'Fields');
  if (!fields) {
    return {
      ok: false,
      message: `data source '${dataSource}' has no <Fields> collection of its own — the query structure is not the expected layout.`,
    };
  }

  const table = dataSourceChildText(content, masked, ds, 'Table');
  if (probe && table && !probe(table, fieldName)) {
    return {
      ok: false,
      message:
        `'${fieldName}' is not a field of '${table}' (data source '${dataSource}') according to the index — ` +
        `check the spelling, and update the index if the field was only just added.`,
    };
  }

  const fieldsStart = ds.start + fields.start;
  const fieldsEnd = ds.start + fields.end;
  const innerStart = fields.selfClosing ? 0 : ds.start + fields.innerStart;
  const inner = fields.selfClosing ? '' : content.slice(innerStart, ds.start + fields.innerEnd);
  const entries = queryFieldEntries(inner, fields.selfClosing ? '' : maskXmlNonMarkup(inner));

  // Only a plain entry counts as "selected": an aggregate of the column (Max, Sum, …) is a different select.
  // Without an explicit alias, the same column under any plain name is already selected.
  const present = entries.find(e => e.plain && e.field === fieldName && (e.name === alias || !req.fieldAlias));
  if (present) {
    return {
      ok: true,
      content,
      changed: false,
      kind: 'present',
      message:
        `'${fieldName}' is already selected in data source '${dataSource}'` +
        `${present.name !== fieldName ? ` (as '${present.name}')` : ''} — skipped (idempotent).`,
    };
  }
  const clash = entries.find(e => e.name === alias);
  if (clash) {
    return {
      ok: false,
      message:
        `data source '${dataSource}' already has an entry named '${alias}' selecting '${clash.field}'. ` +
        `Pass fieldAlias to give the new entry another name.`,
    };
  }

  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const fieldsIndent = lineIndentAt(content, fieldsStart);
  const found = entries.length ? lineIndentAt(content, innerStart + entries[0].start) : '';
  const unit = fieldsIndent.includes(' ') && !fieldsIndent.includes('\t') ? '    ' : '\t';
  const entryIndent = found || fieldsIndent + unit;
  const sub = found.startsWith(fieldsIndent) && found.length > fieldsIndent.length
    ? found.slice(fieldsIndent.length)
    : unit;
  const entry =
    `${entryIndent}<AxQuerySimpleDataSourceField>${eol}` +
    `${entryIndent}${sub}<Name>${escapeXml(alias)}</Name>${eol}` +
    (req.tags ? `${entryIndent}${sub}<Tags>${escapeXml(req.tags)}</Tags>${eol}` : '') +
    `${entryIndent}${sub}<Field>${escapeXml(fieldName)}</Field>${eol}` +
    `${entryIndent}</AxQuerySimpleDataSourceField>`;

  let updated: string;
  if (fields.selfClosing) {
    updated =
      content.slice(0, fieldsStart) +
      `<Fields>${eol}${entry}${eol}${fieldsIndent}</Fields>` +
      content.slice(fieldsEnd);
  } else if (entries.length === 0) {
    updated =
      content.slice(0, innerStart) + eol + entry + (inner.includes('\n') ? '' : eol + fieldsIndent) +
      content.slice(innerStart);
  } else {
    const at = innerStart + entries[entries.length - 1].end;
    updated = content.slice(0, at) + eol + entry + content.slice(at);
  }
  return {
    ok: true,
    content: updated,
    changed: true,
    message: `'${fieldName}' appended to data source '${dataSource}'${alias !== fieldName ? ` as '${alias}'` : ''}.`,
  };
}

/**
 * Direct XML writer for add-query-field on an AxQuery: appends fields to the explicit
 * <Fields> list of one or more data sources (root or embedded, any depth). All requests
 * are applied to one in-memory copy and written once, or not at all if any fails — a
 * union query's branches must never end up with different field lists.
 */
export const directXmlAddQueryField = serializedOnFile(async (
  filePath: string,
  requests: QueryFieldRequest[],
  probe?: QueryFieldProbe,
): Promise<{ success: boolean; message: string } | null> => {
  try {
    // Raw read, no BOM/EOL normalization: the file is only ever spliced.
    const raw = await fs.readFile(filePath, 'utf-8');
    // An AxQuery, or a data entity: its ViewMetadata holds the same data source elements.
    if (!/<AxQuery\b/.test(raw) && !/<AxDataEntityView[\s>]/.test(raw)) {
      return {
        success: false,
        message:
          `❌ add-query-field: '${filePath}' is not an AxQuery or an AxDataEntityView — nothing was written. ` +
          `Use objectType="query", "query-extension" or "data-entity".`,
      };
    }
    let current = raw;
    const lines: string[] = [];
    let changed = 0;
    const alreadyThere: string[] = [];
    for (const req of requests) {
      const r = insertQueryDataSourceField(current, req, probe);
      if (!r.ok) {
        return {
          success: false,
          message:
            `❌ add-query-field: ${r.message} Nothing was written` +
            `${requests.length > 1 ? ' (all-or-nothing across data sources)' : ''}.`,
        };
      }
      current = r.content;
      if (r.changed) changed++;
      if (r.kind === 'present') alreadyThere.push(req.dataSource);
      lines.push(`${r.changed ? '✅' : '⏭️'} ${r.message}`);
    }
    // A union needs the same column order in every branch: appending last in some branches while
    // others already carry the field elsewhere would leave them out of step.
    if (changed > 0 && alreadyThere.length > 0) {
      return {
        success: false,
        message:
          `❌ add-query-field: '${alreadyThere.join("', '")}' already select(s) the field, the other data ` +
          `source(s) do not — appending it last in only some of them would put the branches' columns out of ` +
          `order. Nothing was written. Align the branches in Visual Studio, or add the field to the missing ` +
          `data sources only (dataSources=[...]) if their column order already matches.`,
      };
    }
    if (changed > 0) {
      await writeFileAtomic(filePath, current);
      console.error(`[modify_d365fo_file] ✅ directXmlAddQueryField: ${changed} field(s) added in ${filePath}`);
    }
    return { success: true, message: `${lines.join('\n')}${changed > 0 ? `\nFile: ${filePath}` : ''}` };
  } catch (err) {
    console.error(`[modify_d365fo_file] directXmlAddQueryField failed: ${err}`);
    return null;
  }
});

/**
 * Locates ONE top-level collection element inside a root element's body, e.g.
 * `<Fields>` directly under `<AxDataEntityViewExtension>`.
 *
 * A plain `content.replace('</Fields>', …)` is wrong here and silently so: an
 * AxDataEntityViewExtension carries `<FieldGroupExtensions>` BEFORE `<Fields>`, and
 * each `<AxTableFieldGroupExtension>` inside it has a nested `<Fields>` of its own.
 * The first `</Fields>` in the file therefore closes the field GROUP, and the new
 * element lands in a collection the deserializer will not read it from.
 *
 * Depth-counts from the root's opening tag so only a DIRECT child matches.
 * Returns the insertion offset (just before the collection's closing tag), or a
 * `selfClosingAt` range when the collection is `<Fields />` and must be expanded.
 */
export function findTopLevelCollection(
  content: string,
  rootElement: string,
  collection: string,
): { insertAt: number } | { selfClosingAt: [number, number] } | null {
  const rootOpen = new RegExp(`<${rootElement}\\b[^>]*>`).exec(content);
  if (!rootOpen) return null;

  const pos = rootOpen.index + rootOpen[0].length;
  let depth = 0;
  const tagRe = /<(\/?)([A-Za-z_][\w.-]*)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>/g;
  tagRe.lastIndex = pos;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(content)) !== null) {
    const [full, closing, name, , selfClosing] = m;
    if (closing) {
      if (name === rootElement && depth === 0) return null;
      depth--;
      continue;
    }
    if (selfClosing) {
      if (depth === 0 && name === collection) {
        return { selfClosingAt: [m.index, m.index + full.length] };
      }
      continue;
    }
    if (depth === 0 && name === collection) {
      // Walk to this element's matching close tag at the same depth.
      let inner = 1;
      const innerRe = new RegExp(tagRe.source, 'g');
      innerRe.lastIndex = m.index + full.length;
      let im: RegExpExecArray | null;
      while ((im = innerRe.exec(content)) !== null) {
        if (im[4]) continue;            // self-closing: no depth change
        if (im[1]) {
          inner--;
          if (inner === 0) return { insertAt: im.index };
        } else {
          inner++;
        }
      }
      return null;
    }
    depth++;
  }
  return null;
}

/**
 * Appends `fieldName` to a base-entity field group inside <FieldGroupExtensions>,
 * creating the <AxTableFieldGroupExtension> entry when the group is not there yet.
 *
 * <FieldGroups> (groups the extension OWNS) and <FieldGroupExtensions> (appending to a
 * group the BASE entity owns) are not interchangeable — picking the wrong one is silent,
 * the field lands in the file and never surfaces. This only ever touches the latter.
 */
function upsertDataEntityFieldGroupExtension(
  content: string,
  groupName: string,
  fieldName: string,
): string | null {
  const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const entry = `\t\t\t\t<AxTableFieldGroupField>\n\t\t\t\t\t<DataField>${fieldName}</DataField>\n\t\t\t\t</AxTableFieldGroupField>`;

  // Scope every probe to THIS group's own block. Searching the whole file for
  // <DataField>{fieldName}</DataField> also finds the mapped field just written into
  // <Fields> — the group would then look "already registered" and silently stay empty.
  const blockRe = new RegExp(
    `<AxTableFieldGroupExtension>\\s*<Name>${escapeRe(groupName)}</Name>[\\s\\S]*?</AxTableFieldGroupExtension>`,
  );
  const block = blockRe.exec(content);
  if (block) {
    if (new RegExp(`<DataField>${escapeRe(fieldName)}</DataField>`).test(block[0])) {
      return content; // already registered in this group
    }
    const updatedBlock = block[0].includes('<Fields />')
      ? block[0].replace('<Fields />', `<Fields>\n${entry}\n\t\t\t</Fields>`)
      : block[0].replace('</Fields>', `${entry}\n\t\t\t</Fields>`);
    return content.slice(0, block.index) + updatedBlock + content.slice(block.index + block[0].length);
  }

  const newGroup =
    `\t\t<AxTableFieldGroupExtension>\n` +
    `\t\t\t<Name>${groupName}</Name>\n` +
    `\t\t\t<Fields>\n${entry}\n\t\t\t</Fields>\n` +
    `\t\t</AxTableFieldGroupExtension>`;

  const target = findTopLevelCollection(content, 'AxDataEntityViewExtension', 'FieldGroupExtensions');
  if (!target) return null;
  if ('selfClosingAt' in target) {
    const [from, to] = target.selfClosingAt;
    return `${content.slice(0, from)}<FieldGroupExtensions>\n${newGroup}\n\t</FieldGroupExtensions>${content.slice(to)}`;
  }
  return `${content.slice(0, target.insertAt)}${newGroup}\n\t${content.slice(target.insertAt)}`;
}

/**
 * Writes the LF-normalised text derived from rawOriginal back with the original's BOM and
 * line endings, so an insertion leaves every other byte of the file as it was.
 */
async function writeKeepingFormat(filePath: string, rawOriginal: string, updatedLf: string): Promise<void> {
  const bom = rawOriginal.charCodeAt(0) === 0xFEFF ? '﻿' : '';
  const crlf = rawOriginal.includes('\r\n');
  await writeFileAtomic(filePath, bom + (crlf ? updatedLf.replace(/\n/g, '\r\n') : updatedLf));
}

/**
 * Element order inside an AxDataEntityViewField (mapped and unmapped alike), up to the binding, as the
 * metamodel serializes it. Tags sits AFTER Mandatory; an element written before an earlier sibling is
 * dropped by the platform's reader without an error.
 */
const ENTITY_FIELD_PROP_ORDER: readonly string[] =
  ENTITY_FIELD_ELEMENT_ORDER.slice(1, ENTITY_FIELD_ELEMENT_ORDER.indexOf('Tags') + 1);

/**
 * modify-field on a data-entity or data-entity-extension: sets (or, with an empty value, clears) Label / HelpText / Mandatory / AllowEdit of a
 * mapped field already in the file. An existing element is replaced in place; a missing one is
 * inserted in serializer order. Nothing else in the file is touched. Also handles AllowEditOnCreate.
 * Returns null when the file is neither a data entity nor a data-entity extension.
 */
export const directXmlSetEntityExtensionFieldProps = serializedOnFile(async (
  filePath: string,
  fieldName: string,
  props: Record<string, string>,
): Promise<{ success: boolean; message: string; skipped?: boolean } | null> => {
  let raw: string;
  try { raw = await fs.readFile(filePath, 'utf-8'); } catch { return null; }
  const content = raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const isExtension = /<AxDataEntityViewExtension\b/.test(content);
  if (!isExtension && !/<AxDataEntityView[\s>]/.test(content)) return null;
  const owner = isExtension ? 'the extension' : 'the entity';
  const escapedName = fieldName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const fieldRe = new RegExp(
    `<AxDataEntityViewField\\b[^>]*>\\s*<Name>${escapedName}</Name>[\\s\\S]*?</AxDataEntityViewField>`, 'i');
  const found = fieldRe.exec(content);
  if (!found) {
    return { success: false, message: `❌ modify-field: ${owner} has no field '${fieldName}' — nothing was written.` };
  }
  let el = found[0];
  const indent = /\n([ \t]*)<Name>/.exec(el)?.[1] ?? '\t\t\t';
  for (const [prop, value] of Object.entries(props)) {
    // An element may be empty (<Label />) or carry attributes; replace it whole, never add a second.
    const elementOf = (tag: string) => new RegExp(`<${tag}(?:\\s[^>]*)?(?:/>|>[^<]*</${tag}>)`);
    const existing = elementOf(prop);
    // An empty value clears the property: the element is removed (an empty <Label/> would read as "no label"
    // too, but leaves noise and differs from what the designer writes).
    if (value === '') { el = el.replace(new RegExp(`(?:\\n[ \\t]*)?${existing.source}`), ''); continue; }
    const text = `<${prop}>${escapeXml(value)}</${prop}>`;
    if (existing.test(el)) { el = el.replace(existing, () => text); continue; }
    // Insert after the last element that precedes it in serializer order (else after <Name>).
    const before = ENTITY_FIELD_PROP_ORDER.slice(0, ENTITY_FIELD_PROP_ORDER.indexOf(prop)).reverse();
    let anchor = /<Name>[^<]*<\/Name>/.exec(el)!;
    for (const b of before) {
      const m = elementOf(b).exec(el);
      if (m) { anchor = m; break; }
    }
    const at = anchor.index + anchor[0].length;
    el = `${el.slice(0, at)}\n${indent}${text}${el.slice(at)}`;
  }
  const updated = content.slice(0, found.index) + el + content.slice(found.index + found[0].length);
  if (updated === content) return { success: true, skipped: true, message: `✅ Field '${fieldName}' already has these values — nothing to change.` };
  await writeKeepingFormat(filePath, raw, updated);
  return {
    success: true,
    message: `✅ Field '${fieldName}' updated on ${owner} (${Object.keys(props).join(', ')}); everything else in the file is untouched.`,
  };
});

/**
 * Direct XML fallback for add-field on a DATA-ENTITY-EXTENSION.
 *
 * The bridge handles this via IMetaDataEntityViewExtensionProvider; this is the
 * same-session escape hatch that add-index and add-control already have — the
 * provider resolves against metadata roots fixed at startup, so an extension
 * created THIS session is invisible to it.
 *
 * The element itself comes from the shared builder (dataEntityViewExtensionXml.ts)
 * so the modify path cannot drift from the create path: sub-element ORDER is not
 * cosmetic, the deserializer drops children it meets out of order, and Label must
 * precede the DataField/DataSource binding pair.
 */
export const directXmlAddDataEntityExtensionField = serializedOnFile(async (
  filePath: string,
  fieldName: string,
  dataField: string,
  dataSource: string,
  label?: string,
  fieldGroupName?: string,
  mandatory?: boolean,
): Promise<{ success: boolean; message: string; skipped?: boolean } | null> => {
  try {
    const rawContent = await fs.readFile(filePath, 'utf-8');
    const content = rawContent.replace(/^﻿/, '').replace(/\r\n/g, '\n');

    // Only data-entity extensions carry a <Fields> collection of mapped fields
    // shaped like this — bail on any other file shape.
    if (!/<AxDataEntityViewExtension\b/.test(content)) return null;

    // Idempotency: scoped to the mapped-field elements. Matching a bare
    // <Name>…</Name> anywhere in the file also hits the extension's own name, every
    // field-group name and every AxPropertyModification — a false hit there answers
    // "already present" and writes nothing.
    const escapedName = fieldName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`<AxDataEntityViewField\\b[^>]*>\\s*<Name>${escapedName}</Name>`, 'i').test(content)) {
      return {
        success: true,
        skipped: true,
        message: `✅ Field '${fieldName}' already present in ${filePath} — skipped (idempotent).`,
      };
    }

    const newElement = buildAxDataEntityViewFieldXml({
      name: fieldName, dataField, dataSource, label,
      ...(mandatory === undefined ? {} : { mandatory: mandatory ? 'Yes' : 'No' }),
    });

    const target = findTopLevelCollection(content, 'AxDataEntityViewExtension', 'Fields');
    if (!target) return null;

    let updated: string;
    if ('selfClosingAt' in target) {
      const [from, to] = target.selfClosingAt;
      updated = `${content.slice(0, from)}<Fields>\n${newElement}\n\t</Fields>${content.slice(to)}`;
    } else {
      // insertAt sits after the tab that indents </Fields>, so the element starts one tab short.
      updated = `${content.slice(0, target.insertAt)}${newElement.replace(/^\t/, '')}\n\t${content.slice(target.insertAt)}`;
    }

    let groupNote = '';
    if (fieldGroupName) {
      const grouped = upsertDataEntityFieldGroupExtension(updated, fieldGroupName, fieldName);
      if (grouped) {
        updated = grouped;
        groupNote = ` and registered in field group '${fieldGroupName}'`;
      } else {
        groupNote = ` ⚠ NOT registered in field group '${fieldGroupName}': the extension has no <FieldGroupExtensions> element to add it to`;
      }
    }

    if (updated === content) return null;

    await writeKeepingFormat(filePath, rawContent, updated);
    console.error(`[modify_d365fo_file] ✅ directXmlAddDataEntityExtensionField: added '${fieldName}' to ${filePath}`);
    return {
      success: true,
      message:
        `✅ Mapped field '${fieldName}' (${dataSource}.${dataField}) added by direct XML insertion ` +
        `(existing elements, BOM and line endings untouched)` +
        groupNote +
        `. File: ${filePath}`,
    };
  } catch (err) {
    console.error(`[modify_d365fo_file] directXmlAddDataEntityExtensionField failed: ${err}`);
    return null;
  }
});

/**
 * add-field on a VIEW: appends an `AxViewFieldBound` to the view's own <Fields>.
 *
 * A view field has no EDT of its own — it names a field (`dataField`) of one of the
 * view's data sources (`dataSource`). The bridge has no view path (its AddField
 * resolves tables and table extensions only), so this is the only writer.
 *
 * Shape measured on the 2,987 shipped views (source XML, not XppMetadata): 28,493
 * bound fields, every one with a <DataSource>; 25,946 are exactly Name, DataField,
 * DataSource, and an optional Label (1,325 + 100) sits between Name and DataField.
 *
 * `dataSource` is checked against the data sources the view declares in its own
 * <ViewMetadata> and takes their casing. A view built on an AxQuery declares none
 * of its own, so there the name cannot be checked here — the build checks it.
 */
export const directXmlAddViewField = serializedOnFile(async (
  filePath: string,
  fieldName: string,
  dataField: string,
  dataSource: string,
  label?: string,
): Promise<{ success: boolean; message: string; skipped?: boolean }> => {
  const rawContent = await fs.readFile(filePath, 'utf-8');
  const content = rawContent.replace(/^﻿/, '').replace(/\r\n/g, '\n');
  if (!/<AxView\b/.test(content)) {
    return { success: false, message: `${filePath} is not an AxView — nothing was written.` };
  }

  const declared = [...content.matchAll(
    /<AxQuerySimple(?:Root|Embedded|Derived)DataSource>\s*<Name>([^<]+)<\/Name>/g,
  )].map(m => m[1].trim());
  let boundTo = dataSource;
  if (declared.length > 0) {
    const match = declared.find(d => d.toLowerCase() === dataSource.toLowerCase());
    if (!match) {
      return {
        success: false,
        message:
          `View data source '${dataSource}' does not exist — nothing was written. ` +
          `This view declares: ${declared.join(', ')}. ` +
          `dataSource names a data source of the view, which is not always its table name.`,
      };
    }
    boundTo = match;
  }

  // Scoped to this field's own element: a bare <Name> match would also hit the
  // view's name, its field groups and its data sources.
  const fieldsBlock = /^\t<Fields>[\s\S]*?^\t<\/Fields>/m.exec(content)?.[0] ?? '';
  const escapedName = fieldName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const existing = new RegExp(
    `<AxViewField\\b[^>]*>\\s*<Name>${escapedName}</Name>[\\s\\S]*?</AxViewField>`, 'i',
  ).exec(fieldsBlock);
  if (existing) {
    const has = (tag: string, value: string) => existing[0].toLowerCase().includes(`<${tag}>${value}</${tag}>`.toLowerCase());
    const same = has('DataField', dataField) && has('DataSource', boundTo);
    return same
      ? { success: true, skipped: true, message: `View field '${fieldName}' (${boundTo}.${dataField}) is already there — skipped (idempotent).` }
      : { success: false, message: `View '${filePath}' already has a field '${fieldName}' with a different binding — nothing was written. Pick another fieldName.` };
  }

  const element =
    `\t\t<AxViewField xmlns=""\n\t\t\ti:type="AxViewFieldBound">\n` +
    `\t\t\t<Name>${fieldName}</Name>\n` +
    (label ? `\t\t\t<Label>${escapeXml(label)}</Label>\n` : '') +
    `\t\t\t<DataField>${dataField}</DataField>\n` +
    `\t\t\t<DataSource>${boundTo}</DataSource>\n` +
    `\t\t</AxViewField>`;

  const target = findTopLevelCollection(content, 'AxView', 'Fields');
  if (!target) {
    return { success: false, message: `${filePath} has no top-level <Fields> collection — nothing was written.` };
  }
  const updated = 'selfClosingAt' in target
    ? `${content.slice(0, target.selfClosingAt[0])}<Fields>\n${element}\n\t</Fields>${content.slice(target.selfClosingAt[1])}`
    : `${content.slice(0, target.insertAt)}${element}\n\t${content.slice(target.insertAt)}`;

  await writeFileAtomic(filePath, normalizeD365Xml(updated));
  return {
    success: true,
    message:
      `✅ View field '${fieldName}' bound to ${boundTo}.${dataField} (AxViewFieldBound)` +
      (declared.length === 0 ? ` — the view is built on a query, so '${boundTo}' was not checked here; the build will.` : '.'),
  };
});

/** View computed-field element suffix per base type (Integer's element is `Int`; there is no Container, Time or Guid). */
const VIEW_COMPUTED_SUFFIX: Partial<Record<AxFieldBaseType, string>> = {
  String: 'String', Integer: 'Int', Int64: 'Int64', Real: 'Real', Date: 'Date',
  UtcDateTime: 'UtcDateTime', Enum: 'Enum',
};

/**
 * add-field on a view, computed: one AxViewFieldComputed<Type> whose value comes from a static
 * method of the view (<ViewMethod>). Members in serializer order: Name, HelpText, Label,
 * ExtendedDataType | EnumType, ViewMethod. The method must exist on the view; `methodSource`
 * (a full X++ method) is upserted in the same write when given. Idempotent on name + method.
 */
export const directXmlAddViewComputedField = serializedOnFile(async (
  filePath: string,
  spec: {
    name: string; method: string; edt?: string; baseType?: string; enumType?: string;
    label?: string; helpText?: string; stringSize?: string | number;
  },
  opts: { methodSource?: string | null; resolveEdtBase?: (edt: string) => AxFieldBaseType | undefined } = {},
): Promise<{ success: boolean; message: string; skipped?: boolean }> => {
  const fail = (why: string) => ({ success: false, message: `❌ add-field on a view (computed): ${why} — nothing was written.` });
  const content = (await fs.readFile(filePath, 'utf-8')).replace(/^﻿/, '').replace(/\r\n/g, '\n');
  if (!/<AxView\b/.test(content)) return fail(`${filePath} is not an AxView`);

  const bad = [spec.name, spec.method].find(v => !/^[A-Za-z_]\w*$/.test(v));
  if (bad) return fail(`"${bad}" is not a valid AOT name`);

  // Type: an EDT carries it; otherwise fieldBaseType / fieldEnumType say it. Never guessed.
  const edtAsBase = spec.edt ? normalizeFieldBaseType(spec.edt) : undefined;
  const edt = edtAsBase ? undefined : spec.edt;
  if (edt && /^Ax\w*Field/i.test(edt)) return fail(`'${edt}' is an XML element name, not an EDT: pass the EDT name or fieldBaseType`);
  let base = spec.baseType ? normalizeFieldBaseType(spec.baseType) : edtAsBase;
  if (spec.baseType && !base) return fail(`fieldBaseType '${spec.baseType}' is not a field base type`);
  if (!base && spec.enumType) base = 'Enum';
  const edtBase = edt ? opts.resolveEdtBase?.(edt) : undefined;
  if (base && edtBase && base !== edtBase && base !== 'Enum' && edtBase !== 'Enum') {
    return fail(`EDT '${edt}' is a ${edtBase}, not a ${base}: drop fieldBaseType or fix it`);
  }
  if (!base) base = edtBase;
  if (!base) {
    return fail(
      `cannot tell the type of computed view field '${spec.name}'` +
      (edt ? ` (EDT '${edt}' is not in the index)` : '') +
      `: pass fieldType (an EDT the index knows) or fieldBaseType (String, Integer, Int64, Real, Date, UtcDateTime, Enum)`);
  }
  const suffix = VIEW_COMPUTED_SUFFIX[base];
  if (!suffix) return fail(`a view has no computed ${base} field`);
  if (base === 'Enum' && !spec.enumType) return fail('an Enum computed field needs fieldEnumType (an EDT alone does not name the enum)');
  if (base !== 'Enum' && spec.enumType) return fail(`fieldEnumType given but the field type is ${base}`);
  const sizeGiven = spec.stringSize !== undefined && String(spec.stringSize) !== '';
  if (sizeGiven && (base !== 'String' || !/^(-1|[1-9]\d*)$/.test(String(spec.stringSize)))) {
    return fail(`fieldStringSize '${spec.stringSize}' must be a positive integer (or -1) and applies to String fields only`);
  }

  // Idempotent: same name + same method is a no-op; same name otherwise is a clash.
  const fieldsBlock = /^[ \t]*<Fields>[\s\S]*?^[ \t]*<\/Fields>/m.exec(content)?.[0] ?? '';
  const escapedName = spec.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const existing = new RegExp(
    `<AxViewField\\b[^>]*>\\s*<Name>${escapedName}</Name>[\\s\\S]*?</AxViewField>`, 'i',
  ).exec(fieldsBlock);
  if (existing) {
    const has = (tag: string, value: string | undefined) =>
      value === undefined || existing[0].toLowerCase().includes(`<${tag}>${escapeXml(value)}</${tag}>`.toLowerCase());
    return existing[0].includes(`i:type="AxViewFieldComputed${suffix}"`) &&
      has('ViewMethod', spec.method) && has('ExtendedDataType', edt) &&
      has('EnumType', base === 'Enum' ? spec.enumType : undefined) &&
      has('StringSize', sizeGiven ? String(spec.stringSize) : undefined)
      ? { success: true, skipped: true, message: `View field '${spec.name}' (computed by ${spec.method}) is already there — skipped (idempotent).` }
      : fail(`view '${filePath}' already has a field '${spec.name}' that differs from this computed field (method, EDT, enum or size). Pick another fieldName`);
  }

  let xml = content;
  let replacedMethod = false;
  const hasMethod = locateSourceCodeMethods(xml)?.methodSpans
    .some(m => m.name.toLowerCase() === spec.method.toLowerCase());
  if (opts.methodSource == null && !hasMethod) {
    return fail(`the view has no method '${spec.method}' and no sourceCode was given (a static method on the view returning the field's type)`);
  }
  if (opts.methodSource != null) {
    // The stored method must be the one <ViewMethod> names, and static.
    const decl = new RegExp(`\\bstatic\\b[^(){};]*\\b${spec.method}\\s*\\(`);
    if (!decl.test(opts.methodSource)) {
      return fail(`sourceCode must declare a static method named '${spec.method}' (computedFieldMethod)`);
    }
    // A view created without methods has no <SourceCode> yet; the serializer puts it right after <Name>.
    if (!/^\t<SourceCode\b/m.test(xml)) {
      xml = xml.replace(/^(\t<Name>[^<]*<\/Name>\n)/m, '$1\t<SourceCode>\n\t\t<Methods xmlns="" />\n\t</SourceCode>\n');
    }
    const m = upsertSourceCodeMethod(xml, spec.method, opts.methodSource.replace(/\r\n/g, '\n'));
    if (!m.ok) return fail(m.message);
    xml = m.xml;
    replacedMethod = m.replaced;
  }

  const member = (tag: string, value?: string) => value ? `\t\t\t<${tag}>${escapeXml(value)}</${tag}>\n` : '';
  const element =
    `\t\t<AxViewField xmlns=""\n\t\t\ti:type="AxViewFieldComputed${suffix}">\n` +
    member('Name', spec.name) + member('HelpText', spec.helpText) + member('Label', spec.label) +
    member('ExtendedDataType', edt) +
    member('ViewMethod', spec.method) + member('EnumType', base === 'Enum' ? spec.enumType : undefined) +
    member('StringSize', sizeGiven ? String(spec.stringSize) : undefined) +
    `\t\t</AxViewField>`;

  const target = findTopLevelCollection(xml, 'AxView', 'Fields');
  if (!target) return fail(`${filePath} has no top-level <Fields> collection`);
  const updated = 'selfClosingAt' in target
    ? `${xml.slice(0, target.selfClosingAt[0])}<Fields>\n${element}\n\t</Fields>${xml.slice(target.selfClosingAt[1])}`
    : `${xml.slice(0, target.insertAt)}${element}\n\t${xml.slice(target.insertAt)}`;
  await writeFileAtomic(filePath, normalizeD365Xml(updated));
  return {
    success: true,
    message: `✅ View field '${spec.name}' added (AxViewFieldComputed${suffix}, computed by static method '${spec.method}').` +
      (replacedMethod ? ` ⚠ An existing method '${spec.method}' on the view was replaced by sourceCode.` : ''),
  };
});

/**
 * Sets InsertIfEmpty on the form data source `dataSourceName` — after the bridge has
 * added it, since its AddDataSource takes no such property.
 *
 * The 12,798 shipped data sources that carry the element all say No: Yes is the
 * default and the serializer omits it. So `false` writes `<InsertIfEmpty>No</…>`
 * before the first element that follows it (AFTER_INSERT_IF_EMPTY), and `true`
 * removes the element — the file then reads exactly as a defaulted one.
 */
export const directXmlSetFormDataSourceInsertIfEmpty = serializedOnFile(async (
  filePath: string,
  dataSourceName: string,
  insertIfEmpty: boolean,
): Promise<{ success: boolean; message: string; changed?: boolean }> => {
  const content = (await fs.readFile(filePath, 'utf-8')).replace(/^﻿/, '').replace(/\r\n/g, '\n');
  const escaped = dataSourceName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Case-insensitive, like the bridge's own "already exists" check: a call naming
  // "custtable" is skipped there as the existing CustTable, and must then find it here.
  const block = new RegExp(
    `^(\\t+)<AxFormDataSource xmlns="">\\n\\1\\t<Name>${escaped}</Name>\\n[\\s\\S]*?^\\1</AxFormDataSource>`, 'mi',
  ).exec(content);
  if (!block) {
    return { success: false, message: `InsertIfEmpty not set: data source '${dataSourceName}' was not found in ${filePath}.` };
  }
  const childIndent = `${block[1]}\t`;
  const existing = new RegExp(`^${childIndent}<InsertIfEmpty>\\w*</InsertIfEmpty>\\n`, 'm');
  let updated = block[0].replace(existing, '');
  if (!insertIfEmpty) {
    const next = new RegExp(`^${childIndent}<(?:${AFTER_INSERT_IF_EMPTY.join('|')})\\b`, 'm').exec(updated);
    if (!next) {
      return { success: false, message: `InsertIfEmpty not set: no insertion point in data source '${dataSourceName}'.` };
    }
    updated = `${updated.slice(0, next.index)}${childIndent}<InsertIfEmpty>No</InsertIfEmpty>\n${updated.slice(next.index)}`;
  }
  const changed = updated !== block[0];
  if (changed) {
    const result = content.slice(0, block.index) + updated + content.slice(block.index + block[0].length);
    await writeFileAtomic(filePath, normalizeD365Xml(result));
  }
  return {
    success: true,
    changed,
    message: insertIfEmpty
      ? (changed ? 'InsertIfEmpty set back to its default (Yes).' : 'InsertIfEmpty left at its default (Yes).')
      : (changed ? 'InsertIfEmpty=No set on the data source.' : 'InsertIfEmpty is already No.'),
  };
});

/**
 * modify-property with dataSourceName on a FORM or FORM-EXTENSION: sets JoinSource,
 * LinkType or InsertIfEmpty on a data source the file itself defines. The bridge
 * takes them only while it adds a data source, so an existing one could not be
 * re-joined without editing the XML by hand (#1161). Placement, validation and the
 * list of supported properties live in formDataSourcePropertyXml.ts.
 */
export const directXmlModifyFormDataSourceProperty = serializedOnFile(async (
  filePath: string,
  objectType: string,
  objectName: string,
  dataSourceName: string,
  propertyName: string,
  propertyValue: string,
): Promise<{ success: boolean; message: string; skipped?: boolean }> => {
  if (objectType !== 'form' && objectType !== 'form-extension') {
    return {
      success: false,
      message:
        `modify-property with dataSourceName sets a property on a FORM data source and applies to ` +
        `objectType="form" and "form-extension" only, not "${objectType}". Nothing was written.`,
    };
  }
  const content = (await fs.readFile(filePath, 'utf-8')).replace(/^﻿/, '');
  const outcome = upsertFormDataSourceProperty(content, dataSourceName, propertyName, propertyValue, {
    // An extension's data source may join one of the base form, which this file does not hold.
    joinSourceCheck: objectType === 'form-extension' ? 'skip-when-absent' : 'strict',
  });
  if (!outcome.ok) {
    return {
      success: false,
      message: `Could not set '${propertyName}' on data source '${dataSourceName}' of ${objectName}: ${outcome.reason}`,
    };
  }
  if (outcome.changed) await writeFileAtomic(filePath, normalizeD365Xml(outcome.xml));
  return {
    success: true,
    ...(outcome.changed ? {} : { skipped: true }),
    message: `${outcome.changed ? '✅' : 'ℹ️'} ${outcome.detail}${outcome.changed ? '' : ' — nothing written'}. File: ${filePath}`,
  };
});

/** DeleteAction values accepted by the AxTable serialiser. */
export const DELETE_ACTION_TYPES = ['None', 'Restricted', 'Cascade', 'CascadeRestricted'] as const;

/**
 * add-delete-action / remove-delete-action on a TABLE, written straight to the XML.
 *
 * There is no bridge operation for DeleteActions at all (finding #36), so a
 * cascading delete action was inexpressible through the modify surface — the only
 * route was the forbidden whole-file overwrite.
 *
 * ORDER INSIDE THE ENTRY IS LOAD-BEARING, and this writer had it wrong. The
 * comment here used to say "shape matches MetadataWriteService.cs: Name, Table,
 * DeleteAction" — that is the order of a C# object initialiser, which says
 * nothing about the order the DataContract serialiser reads. Microsoft's own
 * metadata is the oracle: all 126 <AxTableDeleteAction> entries shipped in
 * ApplicationSuite/Foundation/Common/Platform are
 *
 *     Name → DeleteAction → Relation → Table   (26 of them then add Tags)
 *
 * with no exceptions. Writing <DeleteAction> AFTER <Table> put it out of
 * declaration order, and the deserializer drops a misordered element in
 * silence — the same failure mode the top-level property block already had
 * (axTablePropertyOrder.ts, finding #13). The file on disk said Cascade, the
 * provider read the entry with DeleteAction at its default, and the next
 * bridge-backed Update() serialised the object back WITHOUT the element. The
 * 2026-08-31 capture run of L4-headerlines-document-slice recorded that as
 * "the bridge destroyed the delete action"; the bridge only wrote back what
 * the deserializer had been able to read.
 *
 * <Relation> is emitted when the caller names one: a delete action without an
 * explicit relation is legal but draws BPUpgradeMetadataDeleteAction. Which side
 * DECLARES that relation is not fixed — of the resolvable delete actions in the
 * four big packages, 5 name a relation declared on the related table and 4 name
 * one declared on the table that owns the delete action — so the op-spec tells
 * the caller to read it rather than derive it.
 */
export const directXmlDeleteAction = serializedOnFile(async (
  filePath: string,
  mode: 'add' | 'remove',
  name: string,
  table: string | undefined,
  deleteAction: string | undefined,
  relation?: string | undefined,
): Promise<{ success: boolean; message: string; skipped?: boolean } | null> => {
  try {
    const rawContent = await fs.readFile(filePath, 'utf-8');
    const content = rawContent.replace(/^﻿/, '').replace(/\r\n/g, '\n');

    // Only tables carry <DeleteActions> — bail on any other shape so a mis-typed
    // objectType never corrupts a non-table file.
    if (!/<AxTable\b/.test(content)) return null;

    const blockRe = new RegExp(
      `[\\t ]*<AxTableDeleteAction>\\s*<Name>${escapeRegExp(name)}</Name>[\\s\\S]*?</AxTableDeleteAction>\\n?`,
    );
    const existing = blockRe.exec(content);

    if (mode === 'remove') {
      if (!existing) {
        return { success: true, skipped: true, message: `✅ Delete action '${name}' not present in ${filePath} — nothing to remove.` };
      }
      // The last entry out leaves the collection empty, which the serializer writes as
      // <DeleteActions />, not as an open and close tag with nothing between them.
      const updated = content.replace(blockRe, '').replace(/<DeleteActions>\s*<\/DeleteActions>/, '<DeleteActions />');
      await writeFileAtomic(filePath, normalizeD365Xml(updated));
      return { success: true, message: `✅ Delete action '${name}' removed. File: ${filePath}` };
    }

    // Canonical serialised order, see the header: Name → DeleteAction → Relation →
    // Table → Tags. On a rewrite of an existing entry the values the caller did not
    // send are the entry's own: a change of type rebuilt the entry from the arguments
    // alone, so it lost its Relation and its Tags, and its Table fell back to the
    // entry name.
    const childOf = (block: string, tag: string): string | undefined =>
      new RegExp(`<${tag}>\\s*([^<]*?)\\s*</${tag}>`).exec(block)?.[1] || undefined;
    const renderEntry = (keep?: string): string => {
      const keptRelation = relation ?? (keep ? childOf(keep, 'Relation') : undefined);
      const keptTable = table ?? (keep ? childOf(keep, 'Table') : undefined) ?? name;
      const keptTags = keep ? childOf(keep, 'Tags') : undefined;
      return `\t\t<AxTableDeleteAction>\n` +
        `\t\t\t<Name>${name}</Name>\n` +
        `\t\t\t<DeleteAction>${deleteAction ?? 'Restricted'}</DeleteAction>\n` +
        (keptRelation ? `\t\t\t<Relation>${keptRelation}</Relation>\n` : '') +
        `\t\t\t<Table>${keptTable}</Table>\n` +
        (keptTags ? `\t\t\t<Tags>${keptTags}</Tags>\n` : '') +
        `\t\t</AxTableDeleteAction>`;
    };

    if (existing) {
      // Idempotency used to key on the NAME alone, so an entry whose DeleteAction
      // differed from the one asked for was reported "already present — skipped"
      // and left as it was. That removed the only forward-only repair path there
      // is: the capture run that found the ordering bug above could not correct
      // the value it had just written wrong without the delete+re-add the eval
      // loop forbids. Same name, different type ⇒ rewrite the entry in place.
      const current = /<DeleteAction>\s*(\w+)\s*<\/DeleteAction>/.exec(existing[0])?.[1];
      const wanted = deleteAction ?? 'Restricted';
      if (current === wanted) {
        // skipped: nothing was written, so the caller does not report a change (or retag).
        return { success: true, skipped: true, message: `✅ Delete action '${name}' already present in ${filePath} — skipped (idempotent).` };
      }
      const rewrittenEntry = renderEntry(existing[0]);
      const rewritten = content.replace(blockRe, () => `${rewrittenEntry}\n`);
      if (rewritten === content) return null;
      await writeFileAtomic(filePath, normalizeD365Xml(rewritten));
      const target = /<Table>([^<]*)<\/Table>/.exec(rewrittenEntry)?.[1] ?? name;
      return {
        success: true,
        message:
          `✅ Delete action '${name}' updated: ${current ?? '(none)'} → ${wanted} on ${target}. ` +
          `File: ${filePath}`,
      };
    }

    const newElement = renderEntry();

    let updated: string;
    if (content.includes('<DeleteActions />')) {
      updated = content.replace('<DeleteActions />', `<DeleteActions>\n${newElement}\n\t</DeleteActions>`);
    } else if (content.includes('</DeleteActions>')) {
      updated = content.replace('</DeleteActions>', `${newElement}\n\t</DeleteActions>`);
    } else {
      // No <DeleteActions> collection at all — not a shape we can safely patch.
      return null;
    }
    if (updated === content) return null;

    await writeFileAtomic(filePath, normalizeD365Xml(updated));
    return {
      success: true,
      message: `✅ Delete action '${name}' (${deleteAction ?? 'Restricted'} on ${table ?? name}) added. File: ${filePath}`,
    };
  } catch (err) {
    console.error(`[modify_d365fo_file] directXmlDeleteAction failed: ${err}`);
    return null;
  }
});

/**
 * remove-control on a FORM or FORM-EXTENSION, written straight to the XML.
 *
 * add-control has a bridge path for a plain form (AddControl) and a direct-XML
 * path for an extension; removal has neither — MetadataWriteService exposes no
 * RemoveControl at all — so this is the only grounded route, exactly as with
 * directXmlDeleteAction. Without it, taking a button off a form meant
 * d365fo_file(action="create", overwrite=true), the whole-file escape hatch the
 * eval loop forbids.
 *
 * The tree walk, the two form-extension shapes and the separator rule all live
 * in formControlRemoval.ts — pure and unit-tested, because a `<Name>` substring
 * replace here would cut the wrong element and report a ✅ for it.
 */
/**
 * modify-property on a control the FILE ITSELF defines: a control of the agent's
 * own form, or one a form extension ADDS. The bridge has no modify-property for
 * forms and the Design writer stops at <Design>, so without this a button's
 * MenuItemName or NeedsRecord could only be set by rewriting the whole form. The
 * property becomes a child of that control, in the order shipped metadata uses
 * for its type — see formControlPropertyXml.ts.
 *
 * Returns null when the request is not for such a control, so the caller carries
 * on: a form extension then means a BASE-form control (<ControlModifications>),
 * and a form with a dotted path that names no control ("Design.Caption") goes to
 * the Design writer, as before. A form with an explicit controlName it does not
 * define is refused instead — writing a Design property there would be a ✅ on
 * the wrong element. So is a dotted path whose first segment is neither Design
 * nor a control of the form ("PostButon.Caption"): the Design writer keeps only
 * the last segment, and would set the form's caption.
 */
export const directXmlModifyControlProperty = serializedOnFile(async (
  filePath: string,
  objectType: string,
  objectName: string,
  propertyPath: string,
  propertyValue: string,
  controlName: string | undefined,
): Promise<{ success: boolean; message: string; skipped?: boolean } | null> => {
  if (objectType !== 'form' && objectType !== 'form-extension') return null;
  const noSuchControl = (name: string) => ({
    success: false,
    message:
      `Form ${objectName} has no control named '${name}' — nothing was written. Read the form ` +
      `with get_object_info to see its control names. Without controlName or a dotted path, ` +
      `modify-property on a form sets a <Design> property (Caption, Style, …).`,
  });
  const path = propertyPath.split(/[./]/);
  const firstSegment = path[0];
  const namesDesign = firstSegment.toLowerCase() === 'design';
  const target = resolveControlPropertyTarget(propertyPath, controlName);
  if (controlName && path.length > 1 && path.at(-2)!.toLowerCase() !== controlName.toLowerCase()) {
    return { success: false, message: `controlName '${controlName}' and propertyPath '${propertyPath}' name two different controls — nothing was written. Pass the property alone.` };
  }
  if (!target) {
    // "PostButon.Caption.Text": not a control path, and not a Design one either.
    if (objectType === 'form' && /[./]/.test(propertyPath) && !namesDesign) return noSuchControl(firstSegment);
    return null;
  }

  const content = (await fs.readFile(filePath, 'utf-8')).replace(/^\uFEFF/, '');
  const outcome = upsertFormControlProperty(content, target.controlName, target.propertyName, propertyValue);
  if (!outcome) {
    if (objectType === 'form' && (controlName || !namesDesign)) return noSuchControl(target.controlName);
    return null;
  }
  if (!outcome.ok) {
    return {
      success: false,
      message: `Could not modify '${target.controlName}.${target.propertyName}' on ${objectName}: ${outcome.reason}`,
    };
  }
  if (outcome.changed) await writeFileAtomic(filePath, normalizeD365Xml(outcome.xml));
  return {
    success: true,
    ...(outcome.changed ? {} : { skipped: true }),
    message:
      `${outcome.changed ? '✅' : 'ℹ️'} ${outcome.detail} on control '${target.controlName}'` +
      `${outcome.changed ? '' : ' — nothing written'}. File: ${filePath}` +
      // Measured on 14,880 shipped form controls: NoOfDecimals is -1 or 1..12, never 0.
      (target.propertyName === 'NoOfDecimals' && propertyValue.trim() === '0'
        ? `\n⚠️ Shipped forms never write NoOfDecimals=0 (they use -1, "as the EDT says", or 1 and up); the platform may drop it ` +
          `on the next save and the control show the EDT's decimals again. Verify it survives a save in Visual Studio.`
        : ''),
  };
});

export const directXmlRemoveControl = serializedOnFile(async (
  filePath: string,
  controlName: string,
  removeSeparator: boolean | undefined,
): Promise<{ success: boolean; message: string } | null> => {
  try {
    const rawContent = await fs.readFile(filePath, 'utf-8');
    const content = rawContent.replace(/^﻿/, '').replace(/\r\n/g, '\n');

    const outcome = removeFormControl(content, { controlName, removeSeparator });

    switch (outcome.kind) {
      case 'unsupported':
        // Returned as a REFUSAL rather than null. A null here means "the bridge
        // never ran", which routes into the provider-refresh retry and then into
        // an unresolved-object error about metadata roots — none of which applies:
        // there is no bridge path for this op, and no refresh turns a non-form
        // file into a form.
        return {
          success: false,
          message:
            `${filePath} is not an AxForm or AxFormExtension (or its XML is unbalanced), so no ` +
            `control could be removed from it. Check objectType and the resolved file — ` +
            `remove-control only applies to objectType="form" and "form-extension".`,
        };
      case 'not-found':
        // NOT reported as success. An absent control is the case where a caller
        // most needs to know it named the wrong thing: the button is still on the
        // form, and a ✅ would send it to build_d365fo_project instead.
        return {
          success: false,
          message:
            `Control '${controlName}' is not defined in ${filePath} — nothing was removed.\n` +
            (outcome.present.length > 0
              ? `Controls in this file: ${outcome.present.join(', ')}.`
              : `This file defines no controls at all.`) +
            `\nA control shown on the form but absent here belongs to the BASE form — remove it there, ` +
            `or hide it with modify-property on a form extension.`,
        };
    }

    await writeFileAtomic(filePath, normalizeD365Xml(outcome.xml));
    console.error(`[modify_d365fo_file] ✅ directXmlRemoveControl: removed '${controlName}' from ${filePath}`);

    const notes = outcome.notes.length ? '\n' + outcome.notes.map(n => `ℹ️ ${n}`).join('\n') : '';
    return {
      success: true,
      message:
        `✅ Removed ${outcome.removed.length} control element(s) — ${outcome.removed.join(', ')}. ` +
        `File: ${filePath}${notes}`,
    };
  } catch (err) {
    console.error(`[modify_d365fo_file] directXmlRemoveControl failed: ${err}`);
    return null;
  }
});

/**
 * rename-control on a form extension: new name for a control the extension defines, plus its wrapper
 * name and every <Parent>/<PreviousSibling> in the file that points at it (formExtensionControlRename.ts).
 * XML only — there is no bridge operation for it.
 */
export const directXmlRenameControl = serializedOnFile(async (
  filePath: string,
  controlName: string,
  newName: string,
): Promise<{ success: boolean; message: string; skipped?: boolean }> => {
  const content = (await fs.readFile(filePath, 'utf-8')).replace(/^﻿/, '').replace(/\r\n/g, '\n');
  const outcome = renameFormExtensionControl(content, { controlName, newName });
  switch (outcome.kind) {
    case 'unsupported':
      return {
        success: false,
        message:
          `${filePath} is not an AxFormExtension (or its XML is unbalanced) — rename-control only applies to ` +
          `objectType="form-extension". Nothing was written.`,
      };
    case 'not-found':
      return {
        success: false,
        message:
          `Control '${controlName}' is not defined by this extension — nothing was renamed.\n` +
          (outcome.present.length > 0
            ? `Controls this extension defines: ${outcome.present.join(', ')}.`
            : `This extension defines no controls.`) +
          `\nA control of the BASE form cannot be renamed from an extension.`,
      };
    case 'refused':
      return { success: false, message: outcome.message };
    case 'unchanged':
      return { success: true, skipped: true, message: `ℹ️ ${outcome.detail} — nothing written (idempotent). File: ${filePath}` };
  }
  await writeFileAtomic(filePath, normalizeD365Xml(outcome.xml));
  console.error(`[modify_d365fo_file] ✅ directXmlRenameControl: '${controlName}' → '${newName}' in ${filePath}`);
  const notes = outcome.notes.length ? '\n' + outcome.notes.map(n => `⚠️ ${n}`).join('\n') : '';
  return { success: true, message: `✅ ${outcome.detail}. File: ${filePath}${notes}` };
});

/**
 * remove-field-from-field-group on a table or table extension: one field out of an extension-owned
 * group or out of a <FieldGroupExtensions> entry of a base group (tableFieldGroupFieldXml.ts).
 * XML only — the bridge can remove a whole group, never a single entry.
 */
export const directXmlRemoveFieldFromFieldGroup = serializedOnFile(async (
  filePath: string,
  groupName: string,
  fieldName: string,
): Promise<{ success: boolean; message: string; skipped?: boolean }> => {
  const content = (await fs.readFile(filePath, 'utf-8')).replace(/^﻿/, '').replace(/\r\n/g, '\n');
  const outcome = removeFieldFromFieldGroup(content, { groupName, fieldName });
  switch (outcome.kind) {
    case 'unsupported':
      return {
        success: false,
        message:
          `${filePath} is not an AxTable or AxTableExtension (or its XML is unbalanced) — ` +
          `remove-field-from-field-group applies to objectType="table" and "table-extension". Nothing was written.`,
      };
    case 'group-not-found':
      return {
        success: false,
        message:
          `Field group '${groupName}' is not listed in this file — nothing was removed.\n` +
          (outcome.present.length > 0
            ? `Groups listed here: ${outcome.present.join(', ')}.`
            : `This file lists no field groups.`) +
          `\nA group the file does not list belongs to the base table and has no entry to take the field out of.`,
      };
    case 'refused':
      return { success: false, message: outcome.message };
    case 'absent':
      return { success: true, skipped: true, message: `ℹ️ ${outcome.detail} File: ${filePath}` };
  }
  await writeFileAtomic(filePath, normalizeD365Xml(outcome.xml));
  console.error(`[modify_d365fo_file] ✅ directXmlRemoveFieldFromFieldGroup: '${fieldName}' out of '${groupName}' in ${filePath}`);
  return { success: true, message: `✅ ${outcome.detail}. File: ${filePath}` };
});

/**
 * add-entry-point on an AxSecurityPrivilege, written straight to the XML.
 *
 * The missing half of the pair. `create` takes ONE entry point, as the scalar
 * `properties.targetObject`, so a privilege granting two menu items could only
 * be produced by `create(overwrite=true, xmlContent=…)` — hand-authored XML that
 * bypasses the generator. That also left remove-entry-point's ambiguity refusal
 * unreachable through supported parameters and therefore untested against a real
 * privilege (eval case L2-object-delete-and-entry-point-cleanup, 2026-08-23).
 *
 * Same structural reason as its inverse for being XML-only: security objects
 * have no bridge write path — the generic `properties: Dictionary<string,string>`
 * channel cannot carry <EntryPoints>, which is why security-privilege is
 * excluded from BRIDGE_CREATE_TYPES.
 */
export const directXmlAddEntryPoint = serializedOnFile(async (
  filePath: string,
  spec: { objectName: string; objectType: string; name?: string; accessLevel?: string },
): Promise<{ success: boolean; message: string } | null> => {
  try {
    const rawContent = await fs.readFile(filePath, 'utf-8');
    const content = rawContent.replace(/^﻿/, '').replace(/\r\n/g, '\n');

    const outcome = addSecurityEntryPoint(content, spec);

    switch (outcome.kind) {
      case 'unsupported':
        // A refusal, not null — null would be read as a bridge-resolution
        // failure and send the caller after the wrong cause.
        return {
          success: false,
          message:
            `${filePath} is not an AxSecurityPrivilege, so it has no entry points. ` +
            `add-entry-point applies to objectType="security-privilege" only — a DUTY references ` +
            `privileges, not entry points, and a ROLE references duties.`,
        };
      case 'bad-object-type':
        return {
          success: false,
          message:
            `entryPointObjectType "${outcome.given}" is not an EntryPointType — nothing was written. ` +
            `Use MenuItemDisplay | MenuItemAction | MenuItemOutput | ServiceOperation | None. ` +
            `An unknown value deserializes to nothing, so the privilege would build clean, pass BP ` +
            `and grant access to no object at all.`,
        };
      case 'bad-access-level':
        return {
          success: false,
          message:
            `accessLevel "${outcome.given}" is not supported — nothing was written. ` +
            `Use "maintain" for Correct+Create+Delete+Read+Update (plus Invoke on a ServiceOperation) ` +
            `or "view"/"read" for Read only; anything else used to degrade silently to Read-only.`,
        };
      case 'no-collection':
        return {
          success: false,
          message:
            `${filePath} has no <EntryPoints> collection to add to — nothing was written. ` +
            `A privilege written by this tool always has one; a hand-edited file may not.`,
        };
      case 'already-present': {
        const e = outcome.existing;
        return {
          success: true,
          message:
            `ℹ️ Entry point '${e.name}' (${e.objectName}, ${e.objectType}) is already on the privilege — ` +
            `nothing written (idempotent). File: ${filePath}`,
        };
      }
      case 'different-target': {
        const e = outcome.existing;
        return {
          success: false,
          message:
            `Entry point '${e.name}' is already on the privilege for ${e.objectName} (${e.objectType}), not for ` +
            `${outcome.given.objectName} (${outcome.given.objectType}) — nothing was written. Give the new entry ` +
            `point its own entryPointName, or remove the existing one first with remove-entry-point.`,
        };
      }
      case 'grant-updated': {
        const e = outcome.existing;
        await writeFileAtomic(filePath, normalizeD365Xml(outcome.xml));
        return {
          success: true,
          message:
            `✅ Entry point '${e.name}' (${e.objectName}, ${e.objectType}) was already on the privilege; its grant ` +
            `changed from ${outcome.from} to ${outcome.to}. File: ${filePath}`,
        };
      }
    }

    await writeFileAtomic(filePath, normalizeD365Xml(outcome.xml));
    const { name, objectName, objectType } = outcome.added;
    console.error(`[modify_d365fo_file] ✅ directXmlAddEntryPoint: added '${name}' to ${filePath}`);
    return {
      success: true,
      message:
        `✅ Entry point '${name}' (${objectName}, ${objectType}) added to the privilege. ` +
        `File: ${filePath}`,
    };
  } catch (err) {
    console.error(`[modify_d365fo_file] directXmlAddEntryPoint failed: ${err}`);
    return null;
  }
});

/**
 * add-data-entity-permission on an AxSecurityPrivilege, written straight to the XML.
 *
 * The `create` path takes only ONE data entity (the scalar `properties.dataEntity`),
 * so a privilege granting two entities had no supported path. Security objects have no
 * bridge write path at all (they are excluded from BRIDGE_CREATE_TYPES), so this is the
 * direct-XML implementation, parallel to directXmlAddEntryPoint.
 */
export const directXmlAddDataEntityPermission = serializedOnFile(async (
  filePath: string,
  spec: { entityName: string; accessLevel?: string; methods?: unknown },
): Promise<{ success: boolean; message: string } | null> => {
  try {
    const rawContent = await fs.readFile(filePath, 'utf-8');
    const content = rawContent.replace(/^﻿/, '').replace(/\r\n/g, '\n');

    const outcome = addDataEntityPermission(content, spec);

    switch (outcome.kind) {
      case 'unsupported':
        return {
          success: false,
          message:
            `${filePath} is not an AxSecurityPrivilege, so it has no data entity permissions. ` +
            `add-data-entity-permission applies to objectType="security-privilege" only.`,
        };
      case 'bad-access-level':
        return {
          success: false,
          message:
            `accessLevel "${outcome.given}" is not supported — nothing was written. ` +
            `Use "maintain" for Correct+Create+Delete+Read+Update or "view"/"read" for Read only; ` +
            `anything else used to degrade silently to Read-only.`,
        };
      case 'no-collection':
        return {
          success: false,
          message:
            `${filePath} has no <DataEntityPermissions> collection to add to — nothing was written. ` +
            `A privilege written by this tool always has one; a hand-edited file may not.`,
        };
      case 'bad-method-name':
        return {
          success: false,
          message:
            `entityMethods entry "${outcome.given}" is not a method name — nothing was written. ` +
            `Pass the names of the data entity's methods, e.g. ["validateLines", "postJournal"].`,
        };
      case 'already-present': {
        const { entityName, methods } = outcome.existing;
        return {
          success: true,
          message:
            `ℹ️ Data entity permission for '${entityName}'${methods.length ? ` (methods: ${methods.join(', ')})` : ''} ` +
            `is already on the privilege — nothing written (idempotent). File: ${filePath}`,
        };
      }
      case 'grant-updated': {
        const { entityName } = outcome.existing;
        await writeFileAtomic(filePath, normalizeD365Xml(outcome.xml));
        return {
          success: true,
          message:
            `✅ Data entity permission for '${entityName}' was already on the privilege; its grant changed ` +
            `from ${outcome.from} to ${outcome.to}. File: ${filePath}`,
        };
      }
    }

    await writeFileAtomic(filePath, normalizeD365Xml(outcome.xml));
    const { entityName, methods } = outcome.added;
    console.error(`[modify_d365fo_file] ✅ directXmlAddDataEntityPermission: '${entityName}' in ${filePath}`);
    if (outcome.kind === 'methods-added') {
      const { skipped } = outcome.added;
      return {
        success: true,
        message:
          `✅ Invoke granted on ${methods.join(', ')} of '${entityName}', which the privilege already granted ` +
          (outcome.grant
            ? `(its own grant changed from ${outcome.grant.from} to ${outcome.grant.to}).`
            : `(its own grant is unchanged).`) +
          `${skipped.length ? ` Already granted: ${skipped.join(', ')}.` : ''} File: ${filePath}`,
      };
    }
    return {
      success: true,
      message:
        `✅ Data entity permission for '${entityName}' added to the privilege` +
        `${methods.length ? `, with Invoke on ${methods.join(', ')}` : ''}. File: ${filePath}`,
    };
  } catch (err) {
    console.error(`[modify_d365fo_file] directXmlAddDataEntityPermission failed: ${err}`);
    return null;
  }
});

/**
 * remove-entry-point on an AxSecurityPrivilege, written straight to the XML.
 *
 * Security objects have no bridge write path at all: the generic
 * `properties: Dictionary<string,string>` channel cannot carry <EntryPoints>,
 * which is why security-privilege is excluded from BRIDGE_CREATE_TYPES. So this
 * mirrors remove-relation / remove-field-group in shape while being, like the
 * delete-action pair, XML-only by necessity.
 *
 * The matching and the collapse of an emptied <EntryPoints> live in
 * securityPrivilegeXml.ts, next to the builder that writes the element — the two
 * halves of one shape drifting apart is how an entry point becomes unremovable.
 */
export const directXmlRemoveEntryPoint = serializedOnFile(async (
  filePath: string,
  criteria: { name?: string; objectName?: string; objectType?: string },
): Promise<{ success: boolean; message: string } | null> => {
  const asked = criteria.name ?? criteria.objectName ?? '(unnamed)';
  try {
    const rawContent = await fs.readFile(filePath, 'utf-8');
    const content = rawContent.replace(/^﻿/, '').replace(/\r\n/g, '\n');

    const outcome = removeSecurityEntryPoint(content, criteria);

    switch (outcome.kind) {
      case 'unsupported':
        // A refusal, not null — see directXmlRemoveControl for why null would be
        // read as a bridge-resolution failure and sent after the wrong cause.
        return {
          success: false,
          message:
            `${filePath} is not an AxSecurityPrivilege, so it has no entry points to remove. ` +
            `remove-entry-point applies to objectType="security-privilege" only — a DUTY references ` +
            `privileges, not entry points, and a ROLE references duties.`,
        };
      case 'not-found':
        return {
          success: false,
          message:
            `Entry point '${asked}' is not on the privilege in ${filePath} — nothing was removed.\n` +
            (outcome.present.length > 0
              ? `Entry points on this privilege: ` +
                outcome.present.map(e => `${e.name} (${e.objectName}, ${e.objectType})`).join('; ') + '.'
              : `This privilege has no entry points.`),
        };
      case 'ambiguous':
        return {
          success: false,
          message:
            `'${asked}' matches ${outcome.matches.length} entry points — refusing to guess which to ` +
            `remove, since removing the wrong one revokes access to a different object and still builds ` +
            `clean.\nMatches: ` +
            outcome.matches.map(e => `${e.name} (${e.objectName}, ${e.objectType})`).join('; ') +
            `.\nNarrow it with entryPointName, or entryPointObjectName + entryPointObjectType.`,
        };
    }

    await writeFileAtomic(filePath, normalizeD365Xml(outcome.xml));
    const { name, objectName, objectType } = outcome.removed;
    console.error(`[modify_d365fo_file] ✅ directXmlRemoveEntryPoint: removed '${name}' from ${filePath}`);
    return {
      success: true,
      message:
        `✅ Entry point '${name}' (${objectName}, ${objectType}) removed from the privilege. ` +
        `File: ${filePath}`,
    };
  } catch (err) {
    console.error(`[modify_d365fo_file] directXmlRemoveEntryPoint failed: ${err}`);
    return null;
  }
});

/** Why a file that is not a role, duty or extension cannot take this reference. */
function noSecurityReferenceList(
  filePath: string,
  kind: SecurityReferenceKind,
  root: string | undefined,
  operation: string,
): string {
  const { container, objectTypes } = SECURITY_REFERENCE_SHAPES[kind];
  return (
    `${filePath} is ${root ? `an ${root}` : 'not an AOT object'}, which has no <${container}> list — ` +
    `nothing was written. ${operation} applies to objectType=${objectTypes.map(t => `"${t}"`).join(' | ')}.`
  );
}

/**
 * add-duty / add-privilege on a role, duty or extension, written straight to the XML.
 *
 * XML-only for the reason add-entry-point is: security objects have no bridge write
 * path. The insert lives in securityDutyRoleXml.ts, next to the builders that write
 * the same element. `note` is what the checks against the index found, reported
 * ahead of the result the way add-module-reference reports an unknown module.
 */
export const directXmlAddSecurityReference = serializedOnFile(async (
  filePath: string,
  kind: SecurityReferenceKind,
  name: string,
  note: string,
): Promise<{ success: boolean; message: string; skipped?: boolean }> => {
  const operation = `add-${kind}`;
  const { container } = SECURITY_REFERENCE_SHAPES[kind];
  try {
    const rawContent = await fs.readFile(filePath, 'utf-8');
    const content = rawContent.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');

    const outcome = addSecurityReference(content, kind, name);
    switch (outcome.kind) {
      case 'unsupported':
        return { success: false, message: noSecurityReferenceList(filePath, kind, outcome.root, operation) };
      case 'invalid-name':
        return {
          success: false,
          message:
            `${JSON.stringify(name)} is not an AOT object name (letters, digits and '_') — nothing was ` +
            `written. ${operation} takes ONE name; send several as operations[] entries.`,
        };
      case 'no-collection':
        return {
          success: false,
          message:
            `${filePath} has no <${container}> element to add to — nothing was written. ` +
            `An object written by this tool or by Visual Studio always has one; a hand-edited file may not.`,
        };
      case 'already-present':
        return {
          success: true,
          skipped: true,
          message: `ℹ️ '${outcome.existing}' is already in <${container}> — nothing written (idempotent). File: ${filePath}`,
        };
    }

    await writeFileAtomic(filePath, normalizeD365Xml(outcome.xml));
    console.error(`[modify_d365fo_file] ✅ directXmlAddSecurityReference: added '${outcome.added}' to ${filePath}`);
    return { success: true, message: `${note}✅ '${outcome.added}' added to <${container}>. File: ${filePath}` };
  } catch (err) {
    // Real error, not null — see directXmlAddModuleReference.
    console.error(`[modify_d365fo_file] directXmlAddSecurityReference failed: ${err}`);
    return {
      success: false,
      message: `❌ Could not add '${name}' to ${filePath}: ${err instanceof Error ? err.message : err}`,
    };
  }
});

/**
 * remove-duty / remove-privilege on a role, duty or extension, written straight to
 * the XML. The inverse of directXmlAddSecurityReference, XML-only for the same reason.
 *
 * An extension only lists what it adds, so a reference the BASE object carries comes
 * back as not-found here. The reply says so, because the name can look right.
 */
export const directXmlRemoveSecurityReference = serializedOnFile(async (
  filePath: string,
  kind: SecurityReferenceKind,
  name: string,
): Promise<{ success: boolean; message: string }> => {
  const operation = `remove-${kind}`;
  const { container } = SECURITY_REFERENCE_SHAPES[kind];
  try {
    const rawContent = await fs.readFile(filePath, 'utf-8');
    const content = rawContent.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');

    const outcome = removeSecurityReference(content, kind, name);
    switch (outcome.kind) {
      case 'unsupported':
        return { success: false, message: noSecurityReferenceList(filePath, kind, outcome.root, operation) };
      case 'not-found':
        return {
          success: false,
          message:
            `'${name}' is not in <${container}> in ${filePath} — nothing was removed.\n` +
            (outcome.present.length > 0
              ? `<${container}> lists: ${outcome.present.join(', ')}.`
              : `<${container}> is empty.`) +
            (outcome.root.endsWith('Extension')
              ? ` An extension lists only what it adds: a reference of the base object cannot be removed here.`
              : ''),
        };
      case 'ambiguous':
        return {
          success: false,
          message:
            `'${name}' is listed ${outcome.matches.length} times in <${container}> — refusing to guess, since ` +
            `removing one copy leaves the access in place. Nothing was removed. Fix the duplicate by hand ` +
            `first: ${outcome.matches.join(', ')}.`,
        };
    }

    await writeFileAtomic(filePath, normalizeD365Xml(outcome.xml));
    console.error(`[modify_d365fo_file] ✅ directXmlRemoveSecurityReference: removed '${outcome.removed}' from ${filePath}`);
    return { success: true, message: `✅ '${outcome.removed}' removed from <${container}>. File: ${filePath}` };
  } catch (err) {
    console.error(`[modify_d365fo_file] directXmlRemoveSecurityReference failed: ${err}`);
    return {
      success: false,
      message: `❌ Could not remove '${name}' from ${filePath}: ${err instanceof Error ? err.message : err}`,
    };
  }
});

/**
 * remove-diagnostic-suppression on an AxIgnoreDiagnosticList, written straight
 * to the XML.
 *
 * Not an AOT object at all — MetadataWriteService has no notion of a
 * suppression list — so this is XML-only for the same structural reason as
 * remove-entry-point. The matching and the collapse of an emptied <Items> live
 * in ignoreDiagnosticListXml.ts, next to the bulk-removal helper delete uses
 * to strip suppressions for an object it just deleted.
 */
export const directXmlRemoveDiagnosticSuppression = serializedOnFile(async (
  filePath: string,
  criteria: { path: string; moniker?: string },
): Promise<{ success: boolean; message: string } | null> => {
  try {
    const rawContent = await fs.readFile(filePath, 'utf-8');
    const content = rawContent.replace(/^﻿/, '').replace(/\r\n/g, '\n');

    const outcome = removeDiagnosticSuppression(content, criteria);

    switch (outcome.kind) {
      case 'unsupported':
        return {
          success: false,
          message:
            `${filePath} is not a suppression list (no <IgnoreDiagnostics> root), so it has no <Diagnostic> ` +
            `entries to remove. remove-diagnostic-suppression applies to objectType="ignore-diagnostic-list" only.`,
        };
      case 'not-found':
        return {
          success: false,
          message:
            `No <Diagnostic> with <Path> '${criteria.path}'` +
            (criteria.moniker ? ` and <Moniker> '${criteria.moniker}'` : '') +
            ` was found in ${filePath} — nothing was removed.\n` +
            (outcome.present.length > 0
              ? `Suppressions in this file: ` +
                outcome.present.map(e => `${e.path} (${e.moniker})`).join('; ') + '.'
              : `This file defines no suppressions at all.`),
        };
      case 'ambiguous':
        return {
          success: false,
          message:
            `'${criteria.path}' matches ${outcome.matches.length} suppressions — refusing to guess which ` +
            `to remove, since removing the wrong one leaves a live BP finding silenced.\nMatches: ` +
            outcome.matches.map(e => `${e.path} (${e.moniker})`).join('; ') +
            `.\nNarrow it with diagnosticMoniker.`,
        };
    }

    await writeFileAtomic(filePath, normalizeD365Xml(outcome.xml));
    const { path: removedPath, moniker } = outcome.removed;
    console.error(`[modify_d365fo_file] ✅ directXmlRemoveDiagnosticSuppression: removed '${removedPath}' (${moniker}) from ${filePath}`);
    return {
      success: true,
      message: `✅ Suppression '${removedPath}' (${moniker}) removed. File: ${filePath}`,
    };
  } catch (err) {
    // Real error, not null — see directXmlAddDiagnosticSuppression's catch for
    // why a null here reads as a bridge-resolution failure it cannot be.
    console.error(`[modify_d365fo_file] directXmlRemoveDiagnosticSuppression failed: ${err}`);
    return {
      success: false,
      message:
        `❌ Could not remove the suppression from ${filePath}: ${err instanceof Error ? err.message : err}`,
    };
  }
});

/**
 * add-diagnostic-suppression on an AxIgnoreDiagnosticList, written straight to
 * the XML.
 *
 * The <Diagnostic> block itself is built by buildSuppressionXml
 * (bpMonikers/index.ts) — the SAME function get_knowledge(kind="bp-moniker",
 * action="suppress") uses to render one for a human to paste by hand, so the
 * two paths cannot describe two different shapes of suppression. This is only
 * the "place it in the file" half.
 *
 * When the model's suppression file does not exist yet, a fresh one is created
 * — skeleton and all, measured against a shipped PackagesLocalDirectory (see
 * emptySuppressionListXml). Creating it means creating its FOLDER too:
 * AxIgnoreDiagnosticList exists only in models that have suppressed something,
 * which is by definition not the model this branch runs for, and writeFileAtomic
 * does no mkdir — so without this the one path that advertises "creates the file
 * for you" failed with ENOENT on the directory, and the caller was told the C#
 * bridge could not resolve the object.
 */
export const directXmlAddDiagnosticSuppression = serializedOnFile(async (
  filePath: string,
  input: {
    moniker: string;
    path?: string;
    elementType?: string;
    elementName?: string;
    justification?: string;
    message?: string;
    severity?: 'Error' | 'Warning';
    itemSpecific?: boolean;
  },
): Promise<{ success: boolean; message: string } | null> => {
  try {
    let content: string;
    let createdFresh = false;
    try {
      const rawContent = await fs.readFile(filePath, 'utf-8');
      content = rawContent.replace(/^﻿/, '').replace(/\r\n/g, '\n');
    } catch (readErr: any) {
      if (readErr?.code !== 'ENOENT') throw readErr;
      content = emptySuppressionListXml(path.win32.basename(filePath, '.xml'));
      createdFresh = true;
    }

    const built = buildSuppressionXml(input as any);
    if (built.errors.length > 0) {
      return { success: false, message: `❌ ${built.errors.join('\n❌ ')}` };
    }

    const outcome = addDiagnosticSuppression(content, built.xml);
    switch (outcome.kind) {
      case 'unsupported':
        return {
          success: false,
          message:
            `${filePath} is not a suppression list (no <IgnoreDiagnostics> root). ` +
            `add-diagnostic-suppression applies to objectType="ignore-diagnostic-list" only.`,
        };
      case 'duplicate':
        return {
          success: false,
          message:
            `A <Diagnostic> suppressing '${outcome.existing.moniker}' on '${outcome.existing.path}' is ` +
            `already in ${filePath} — nothing was added. Nothing needs re-suppressing; if the finding is ` +
            `still firing, the existing entry's <Path> may not match what BP-check now reports.`,
        };
      case 'no-items':
        return {
          success: false,
          message:
            `${filePath} has an <IgnoreDiagnostics> root but no <Items> collection, so there is nowhere ` +
            `to put the <Diagnostic> — nothing was written. Every real suppression list carries <Items> ` +
            `(empty ones as <Items /> or <Items></Items>); add it by hand and retry, or delete the file ` +
            `and let this operation write a fresh one.`,
        };
    }

    // The folder exists for every model that has ever suppressed anything — and
    // for no other, which is exactly the model this branch serves.
    if (createdFresh) {
      await fs.mkdir(path.win32.dirname(filePath), { recursive: true });
    }
    await writeFileAtomic(filePath, normalizeD365Xml(outcome.xml));
    console.error(`[modify_d365fo_file] ✅ directXmlAddDiagnosticSuppression: added '${built.xml.match(/<Path>([\s\S]*?)<\/Path>/)?.[1] ?? '?'}' to ${filePath}`);

    const warningText = built.warnings.length ? built.warnings.map(w => `⚠️ ${w}`).join('\n') + '\n' : '';
    const freshFileNote = createdFresh
      ? `\nℹ️ ${filePath} did not exist — created it, and its AxIgnoreDiagnosticList folder. ` +
        `Add it to the model's .rnrproj if Visual Studio does not pick it up automatically.`
      : '';
    return {
      success: true,
      message: `${warningText}✅ Suppression added. File: ${filePath}${freshFileNote}`,
    };
  } catch (err) {
    // Returning null here would send an I/O failure — ENOENT on the folder,
    // EACCES, a file Visual Studio holds open — through the "bridge returned
    // null" path, which retries a provider refresh and then blames the C#
    // bridge's metadata roots for an operation that never touched the bridge.
    // The real error is the only actionable thing there is.
    console.error(`[modify_d365fo_file] directXmlAddDiagnosticSuppression failed: ${err}`);
    return {
      success: false,
      message:
        `❌ Could not write the suppression to ${filePath}: ${err instanceof Error ? err.message : err}`,
    };
  }
});

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Writes the relation properties the bridge drops into an <AxTableRelation>.
 *
 * add-relation documents relationCardinality / relatedTableCardinality /
 * relationshipType WITH defaults, but neither bridgeClient.addRelation nor the
 * C# MetadataWriteService.AddRelation carries them: AddRelation only sets Name,
 * RelatedTable and the constraints. The result was a relation that reports
 * "✅ Relation 'X' added" and then fails BP with
 * BPErrorTableRelationshipPropertiesCompleteness naming exactly those three
 * properties — with no repair path, because modify-property rejects
 * Relations/<name>/RelationshipType (corpus findings #5 / #35).
 *
 * The C# side cannot be fixed or tested without the VM's metadata assemblies, so
 * the properties are written on disk after the relation lands. Element order is
 * the one both in-repo generators emit (createD365File.ts / generateTableRelation.ts,
 * matching the SDK serialiser): Name, Cardinality, RelatedTable,
 * RelatedTableCardinality, RelationshipType, Constraints. Order matters — AxTable
 * XML silently drops misordered properties (#13) — so nothing is guessed here:
 * each element is anchored to the sibling it must follow, and the function is a
 * no-op if the anchor is absent or the property is already present.
 */
export const directXmlEnsureRelationProperties = serializedOnFile(async (
  filePath: string,
  relationName: string,
  cardinality: string,
  relatedTableCardinality: string,
  relationshipType: string,
): Promise<{ applied: string[] } | null> => {
  try {
    const rawContent = await fs.readFile(filePath, 'utf-8');
    const content = rawContent.replace(/^﻿/, '').replace(/\r\n/g, '\n');

    // Locate the <AxTableRelation> block that carries this <Name>.
    const relRegex = /<AxTableRelation>[\s\S]*?<\/AxTableRelation>/g;
    let block: string | undefined;
    for (const m of content.matchAll(relRegex)) {
      if (new RegExp(`<Name>${relationName}</Name>`).test(m[0])) { block = m[0]; break; }
    }
    if (!block) return null;

    const indent = /\n(\s*)<Name>/.exec(block)?.[1] ?? '\t\t\t';
    let patched = block;
    const applied: string[] = [];

    // <Cardinality> goes directly after <Name>.
    if (!/<Cardinality>/.test(patched)) {
      patched = patched.replace(
        new RegExp(`(<Name>${relationName}</Name>)`),
        `$1\n${indent}<Cardinality>${cardinality}</Cardinality>`,
      );
      applied.push(`Cardinality=${cardinality}`);
    }
    // <RelatedTableCardinality> and <RelationshipType> go after <RelatedTable>,
    // in that order.
    const relatedTableMatch = /<RelatedTable>[^<]*<\/RelatedTable>/.exec(patched);
    if (relatedTableMatch) {
      let insertion = '';
      if (!/<RelatedTableCardinality>/.test(patched)) {
        insertion += `\n${indent}<RelatedTableCardinality>${relatedTableCardinality}</RelatedTableCardinality>`;
        applied.push(`RelatedTableCardinality=${relatedTableCardinality}`);
      }
      if (!/<RelationshipType>/.test(patched)) {
        insertion += `\n${indent}<RelationshipType>${relationshipType}</RelationshipType>`;
        applied.push(`RelationshipType=${relationshipType}`);
      }
      if (insertion) {
        patched = patched.replace(relatedTableMatch[0], `${relatedTableMatch[0]}${insertion}`);
      }
    }

    if (applied.length === 0 || patched === block) return { applied: [] };

    const updated = content.replace(block, patched);
    await writeFileAtomic(filePath, normalizeD365Xml(updated));
    console.error(
      `[modify_d365fo_file] ✅ directXmlEnsureRelationProperties: ${applied.join(', ')} on '${relationName}' in ${filePath}`,
    );
    return { applied };
  } catch (err) {
    console.error(`[modify_d365fo_file] directXmlEnsureRelationProperties failed: ${err}`);
    return null;
  }
});

/**
 * Stamp `<ValidTimeStateKey>` / `<ValidTimeStateMode>` onto an existing `<AxTableIndex>`.
 *
 * Neither the bridge's AddIndex nor its SetAxTableProperty knows these two index
 * properties, so a date-effective table (ValidTimeStateFieldType = Date/UtcDateTime)
 * could be created but never completed through the tool path — its valid-time-state
 * key index is exactly what xppc demands (Phase F, L2-date-effective-table). The
 * SDK serialises index properties alphabetically before the <Fields> collection
 * (Name, AllowDuplicates, AlternateKey, …, ValidTimeStateKey, ValidTimeStateMode,
 * Fields — see PersonnelCore/AxTable/HcmPositionDetail.xml), so both land right
 * before <Fields>. Idempotent: an already-present element is rewritten in place.
 *
 * ValidTimeStateMode: NoGap is the SDK DEFAULT and the serializer omits it — a
 * bridge round-trip of a table carrying <ValidTimeStateMode>NoGap</…> dropped the
 * element, and every shipped index that spells the mode out says Gap
 * (HcmEmployment, HcmJobDuration, HcmPositionHierarchy…). So NoGap REMOVES the
 * element and Gap writes it; either way the request is honoured.
 */
export const directXmlSetIndexValidTimeState = serializedOnFile(async (
  filePath: string,
  indexName: string,
  validTimeStateKey: boolean | undefined,
  validTimeStateMode: string | undefined,
): Promise<{ success: boolean; message: string } | null> => {
  if (validTimeStateKey === undefined && validTimeStateMode === undefined) return null;
  const mode = validTimeStateMode === undefined ? undefined : String(validTimeStateMode).trim();
  if (mode !== undefined && mode !== 'Gap' && mode !== 'NoGap') {
    return { success: false, message: `ValidTimeStateMode must be "Gap" or "NoGap", got "${mode}" — nothing was written.` };
  }
  try {
    const rawContent = await fs.readFile(filePath, 'utf-8');
    const content = rawContent.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
    if (!/<AxTable\b/.test(content) && !/<AxTableExtension\b/.test(content)) return null;

    const blockRe = new RegExp(`(<AxTableIndex>\\s*<Name>${indexName}</Name>)([\\s\\S]*?)(</AxTableIndex>)`);
    const m = content.match(blockRe);
    if (!m) {
      return {
        success: false,
        message: `Index '${indexName}' not found in ${filePath} — add it first (add-index), then set its valid-time-state properties.`,
      };
    }
    let body = m[2]
      .replace(/\s*<ValidTimeStateKey>[^<]*<\/ValidTimeStateKey>/g, '')
      .replace(/\s*<ValidTimeStateMode>[^<]*<\/ValidTimeStateMode>/g, '');
    const props =
      (validTimeStateKey === undefined ? '' : `\n\t\t\t<ValidTimeStateKey>${validTimeStateKey ? 'Yes' : 'No'}</ValidTimeStateKey>`) +
      (mode === 'Gap' ? `\n\t\t\t<ValidTimeStateMode>Gap</ValidTimeStateMode>` : '');
    const fieldsAt = body.search(/\n\s*<Fields\b/);
    body = fieldsAt >= 0 ? body.slice(0, fieldsAt) + props + body.slice(fieldsAt) : body + props;
    const updated = content.replace(blockRe, (_all, open: string, _old: string, close: string) => open + body + close);
    if (updated === content) {
      return { success: true, message: `✅ Index '${indexName}' already carries the requested valid-time-state properties — skipped (idempotent).` };
    }
    await writeFileAtomic(filePath, normalizeD365Xml(updated));
    console.error(`[modify_d365fo_file] ✅ directXmlSetIndexValidTimeState: '${indexName}' in ${filePath}`);
    const written = [
      validTimeStateKey === undefined ? null : `ValidTimeStateKey=${validTimeStateKey ? 'Yes' : 'No'}`,
      mode === undefined
        ? null
        : (mode === 'Gap' ? 'ValidTimeStateMode=Gap' : 'ValidTimeStateMode=NoGap (the SDK default — no element written)'),
    ].filter(Boolean).join(', ');
    return {
      success: true,
      message: `✅ Index '${indexName}': ${written} written into the AxTable XML (the C# bridge does not know these index properties).`,
    };
  } catch (err) {
    console.error(`[modify_d365fo_file] directXmlSetIndexValidTimeState failed: ${err}`);
    return null;
  }
});

/**
 * After remove-index: cut the table's PrimaryIndex / ClusteredIndex / ReplacementKey
 * references to the removed index, which the bridge leaves dangling.
 */
export const directXmlClearRemovedIndexRoles = serializedOnFile(async (
  filePath: string,
  indexName: string,
): Promise<{ success: boolean; message: string } | null> => {
  try {
    const raw = await fs.readFile(filePath, 'utf-8');
    const bom = raw.startsWith('﻿');
    const result = clearRemovedIndexRoles(raw.replace(/^﻿/, ''), indexName);
    if (!result) return null;
    await writeFileAtomic(filePath, bom ? '﻿' + result.xml : result.xml);
    return {
      success: true,
      message: `🔧 Removed the table's ${result.cleared.join(' and ')} reference to '${indexName}' (the index is gone; the default is expressed by absence). Set a new one with modify-property if needed.`,
    };
  } catch (err) {
    console.error(`[modify_d365fo_file] directXmlClearRemovedIndexRoles failed: ${err}`);
    return null;
  }
});

/**
 * Remove an EMPTY top-level property element (`<PrimaryIndex></PrimaryIndex>` or
 * `<PrimaryIndex />`) from an AOT XML file.
 *
 * modify-property with propertyValue="" is how a caller says "back to the default",
 * and the bridge's SetProperty obliges by writing the empty element the SDK
 * serialiser produces for an empty string — which no shipped file carries: the
 * default is expressed by ABSENCE (a table with no <PrimaryIndex> has the
 * surrogate-key primary index, the shape of every date-effective table). Only a
 * top-level, empty element is touched; a populated one is left alone.
 */
export const directXmlClearEmptyProperty = serializedOnFile(async (
  filePath: string,
  property: string,
): Promise<{ success: boolean; message: string } | null> => {
  if (!/^[A-Za-z][A-Za-z0-9]*$/.test(property)) return null;
  try {
    const rawContent = await fs.readFile(filePath, 'utf-8');
    const content = rawContent.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
    const element = rootChild(content, rootScalarName(rootElementOf(content), property) ?? property);
    if (!element || !/^<[^>]*(?:\/>|>\s*<\/[^>]*>)$/.test(content.slice(element.start, element.end))) return null;
    const updated = removeRootElement(content, element);
    await writeFileAtomic(filePath, normalizeD365Xml(updated));
    console.error(`[modify_d365fo_file] ✅ directXmlClearEmptyProperty: removed empty <${property}> from ${filePath}`);
    return {
      success: true,
      message: `🔧 Empty <${property}> element removed — the default is expressed by absence, no shipped file carries \`<${property}></${property}>\`.`,
    };
  } catch (err) {
    console.error(`[modify_d365fo_file] directXmlClearEmptyProperty failed: ${err}`);
    return null;
  }
});

/**
 * A descriptor's leading BOM, so it can be put back.
 *
 * normalizeD365Xml strips one and writeFileAtomic does not add it back, which is
 * tolerable on an AOT file the metadata provider rewrites anyway. A descriptor is
 * rewritten by nothing — it is a hand-curated file that goes through code review
 * on the way to `main`, and a whole-file "encoding changed" diff on it is exactly
 * the review hazard this operation exists to avoid.
 */
function withBomOf(original: string, updated: string): string {
  return original.charCodeAt(0) === 0xfeff ? '﻿' + updated : updated;
}

/**
 * add-module-reference on a model descriptor, written straight to the XML.
 *
 * A descriptor is not an AOT object — MetadataWriteService has no concept of one
 * — so this is XML-only for the same structural reason as
 * add-diagnostic-suppression, and the transform itself lives next to the readers
 * that already parse this element (src/metadata/modelDescriptor.ts) rather than
 * being a second, drifting copy of the same parse.
 *
 * Nothing is created implicitly. Unlike add-diagnostic-suppression, which writes
 * a first {Model}_BPSuppressions.xml for a model that has never suppressed
 * anything, a model with NO descriptor is not a model — it is a wrong path or a
 * wrong model name, and inventing `<AxModelInfo>` would hide that behind a ✅.
 * `unknownModuleNote` carries the same principle to the reference itself.
 */
export const directXmlAddModuleReference = serializedOnFile(async (
  filePath: string,
  moduleName: string,
  unknownModuleNote: string,
  tag: DescriptorListTag = 'ModuleReferences',
): Promise<{ success: boolean; message: string } | null> => {
  const iv = tag === 'InternalsVisibleTo';
  // What the entry is, for messages: a module reference or a friend (test) model.
  const kind = iv ? 'InternalsVisibleTo entry' : 'Module reference';
  try {
    const rawContent = await fs.readFile(filePath, 'utf-8');
    const content = rawContent.replace(/^﻿/, '').replace(/\r\n/g, '\n');

    const outcome = addModuleReference(content, moduleName, tag);
    switch (outcome.kind) {
      case 'no-element':
        return {
          success: false,
          message:
            `${filePath} has no <${tag}> element, so there is nowhere to add ` +
            `'${moduleName}' — nothing was written. One was NOT invented: its <d2p1:string> entries ` +
            `need the arrays-namespace prefix bound by an xmlns:d2p1 attribute, and guessing where ` +
            `that declaration belongs produces a descriptor Visual Studio rewrites on the next save. ` +
            `Add the element once in VS (or by hand) and re-run — every later reference goes through ` +
            `this operation.`,
        };
      case 'duplicate':
        return {
          success: false,
          message:
            `'${outcome.existing}' is already in <${tag}> — nothing was added. ` +
            `A second entry for one module changes nothing for xppc and is one more line for a ` +
            `reviewer.` +
            (outcome.existing === moduleName ? '' : ` (Spelled '${outcome.existing}' in the file.)`),
        };
      case 'invalid-name':
        return {
          success: false,
          message:
            `'${moduleName}' is not a ${iv ? 'model' : 'package folder'} name — nothing was written. ` +
            `${iv ? 'An entry' : 'A module reference'} is spelled exactly as the ${iv ? 'model' : 'package folder'} ` +
            `is: letters, digits, '_', '-' or '.', no spaces.`,
        };
    }

    await writeFileAtomic(filePath, withBomOf(rawContent, normalizeD365Xml(outcome.xml)));
    invalidateDescriptorCaches(filePath);
    console.error(`[modify_d365fo_file] ✅ directXmlAddModuleReference: added '${moduleName}' to <${tag}> of ${filePath}`);
    return {
      success: true,
      message: iv
        ? `✅ ${kind} '${moduleName}' added: model ${moduleName} may now see this model's internal members. ` +
          `File: ${filePath}\nℹ️ Takes effect on a FULL build of this model.`
        : `${unknownModuleNote}✅ ${kind} '${moduleName}' added. File: ${filePath}\n` +
          `ℹ️ A descriptor change only takes effect on a FULL build of this model — an incremental ` +
          `build reuses the old reference set, so a classStr/delegateStr/type error against the newly ` +
          `referenced module can survive it.`,
    };
  } catch (err) {
    // Real error, not null — a null here would be rendered as "the C# bridge
    // could not resolve the object", about an operation that never touched it.
    console.error(`[modify_d365fo_file] directXmlAddModuleReference failed: ${err}`);
    return {
      success: false,
      message:
        `❌ Could not add the module reference to ${filePath}: ${err instanceof Error ? err.message : err}`,
    };
  }
});

/**
 * remove-module-reference on a model descriptor, written straight to the XML.
 *
 * Removing a reference is the one direction that can break a build that
 * currently passes — every type the model resolves through that module goes
 * invisible to xppc — so the success message says so rather than leaving it to
 * be discovered at compile time.
 */
export const directXmlRemoveModuleReference = serializedOnFile(async (
  filePath: string,
  moduleName: string,
  tag: DescriptorListTag = 'ModuleReferences',
): Promise<{ success: boolean; message: string } | null> => {
  try {
    const rawContent = await fs.readFile(filePath, 'utf-8');
    const content = rawContent.replace(/^﻿/, '').replace(/\r\n/g, '\n');
    const iv = tag === 'InternalsVisibleTo';

    const outcome = removeModuleReference(content, moduleName, tag);
    switch (outcome.kind) {
      case 'no-element':
        return {
          success: false,
          message: `${filePath} has no <${tag}> element, so it ` +
            `${iv ? 'lists no models at all' : 'references no modules at all'} — there is nothing to remove.`,
        };
      case 'not-found':
        return {
          success: false,
          message:
            `'${moduleName}' is not in <${tag}> — nothing was removed.\n` +
            (outcome.present.length > 0
              ? `${iv ? 'This model lists' : 'This model references'}: ${outcome.present.join(', ')}.`
              : `${iv ? 'This model lists nothing' : 'This model references nothing'}.`),
        };
    }

    await writeFileAtomic(filePath, withBomOf(rawContent, normalizeD365Xml(outcome.xml)));
    invalidateDescriptorCaches(filePath);
    console.error(`[modify_d365fo_file] ✅ directXmlRemoveModuleReference: removed '${outcome.removed}' from <${tag}> of ${filePath}`);
    const left = iv ? parseInternalsVisibleTo(outcome.xml) : parseModuleReferences(outcome.xml);
    return {
      success: true,
      message: iv
        ? `✅ InternalsVisibleTo entry '${outcome.removed}' removed. File: ${filePath}\n` +
          `⚠️ Model ${outcome.removed} can no longer see this model's internal members — a test model ` +
          `that relies on it stops compiling; run a FULL build.\n` +
          `Still listed: ${left.length > 0 ? left.join(', ') : '(nothing)'}.`
        :
        `✅ Module reference '${outcome.removed}' removed. File: ${filePath}\n` +
        `⚠️ Every type this model resolved through '${outcome.removed}' is now invisible to xppc — ` +
        `run a FULL build of the model before trusting this change.\n` +
        `Still referenced: ${left.length > 0 ? left.join(', ') : '(nothing)'}.`,
    };
  } catch (err) {
    console.error(`[modify_d365fo_file] directXmlRemoveModuleReference failed: ${err}`);
    return {
      success: false,
      message:
        `❌ Could not remove the module reference from ${filePath}: ${err instanceof Error ? err.message : err}`,
    };
  }
});

/**
 * add-/remove-module-reference with params.internalsVisibleTo: the same two writers over
 * the descriptor's `<InternalsVisibleTo>`, after the checks the dispatcher would otherwise
 * carry. `operation` is add-module-reference or remove-module-reference.
 */
export async function directXmlInternalsVisibleTo(
  filePath: string,
  operation: string,
  args: { internalsVisibleTo?: unknown; moduleReference?: unknown },
): Promise<{ success: boolean; message: string } | null> {
  const model = args.internalsVisibleTo;
  if (args.moduleReference !== undefined) {
    return {
      success: false,
      message: `${operation} takes moduleReference OR internalsVisibleTo, not both — nothing was written.`,
    };
  }
  const name = String(model ?? '').trim();
  if (!isValidModuleReferenceName(name)) {
    return {
      success: false,
      message:
        `${operation} needs params.internalsVisibleTo spelled exactly as the model is (letters, digits, ` +
        `'_', '-' or '.', no spaces) — got ${JSON.stringify(model)}. Nothing was written.`,
    };
  }
  return operation === 'add-module-reference'
    ? directXmlAddModuleReference(filePath, name, '', 'InternalsVisibleTo')
    : directXmlRemoveModuleReference(filePath, name, 'InternalsVisibleTo');
}

/** Offset just past the last non-whitespace character before `end`. */
function endOfContentBefore(content: string, end: number): number {
  let i = end;
  while (i > 0 && /\s/.test(content[i - 1])) i--;
  return i;
}

interface SourceCodeMethodsLocation {
  /** Inner end of the root's <SourceCode> (just before `</SourceCode>`). */
  sourceCodeInnerEnd: number;
  /** Its direct <Methods> child, absolute offsets; null when the element is absent. */
  methods: DirectChild | null;
  /** Each direct <Method> inside <Methods>, by name. */
  methodSpans: Array<{ name: string; start: number; end: number }>;
}

/**
 * The root object's <SourceCode>/<Methods>, located on a CDATA-masked copy so a
 * `/// <summary>` doc comment inside X++ source cannot derail the tag scan.
 * Offsets index `content` unchanged. Null when the root has no open <SourceCode>.
 */
function locateSourceCodeMethods(content: string): SourceCodeMethodsLocation | null {
  const masked = maskXmlNonMarkup(content);
  const rootOpen = /<[A-Za-z_]/.exec(masked);
  if (!rootOpen) return null;
  const rootAt = rootOpen.index;

  const sc = findDirectChild(masked.slice(rootAt), 'SourceCode');
  if (!sc || sc.selfClosing) return null;
  const scStart = rootAt + sc.start;

  const m = findDirectChild(masked.slice(scStart, rootAt + sc.end), 'Methods');
  const methods: DirectChild | null = !m
    ? null
    : m.selfClosing
      ? { selfClosing: true, start: scStart + m.start, end: scStart + m.end }
      : {
          selfClosing: false,
          start: scStart + m.start,
          end: scStart + m.end,
          innerStart: scStart + m.innerStart,
          innerEnd: scStart + m.innerEnd,
        };

  const methodSpans: SourceCodeMethodsLocation['methodSpans'] = [];
  if (methods && !methods.selfClosing) {
    const inner = masked.slice(methods.innerStart, methods.innerEnd);
    const re = /<Method>\s*<Name>([^<]*)<\/Name>/g;
    let mm: RegExpExecArray | null;
    while ((mm = re.exec(inner)) !== null) {
      const close = inner.indexOf('</Method>', mm.index);
      if (close < 0) break;
      methodSpans.push({
        name: mm[1].trim(),
        start: methods.innerStart + mm.index,
        end: methods.innerStart + close + '</Method>'.length,
      });
      re.lastIndex = close;
    }
  }

  return { sourceCodeInnerEnd: rootAt + sc.innerEnd, methods, methodSpans };
}

/**
 * Adds a method to the root object's <SourceCode><Methods>, or replaces the source of
 * the method already there under that name — the same upsert the bridge's AddMethod
 * does via TryUpdateMethodSourceInPlace. Pure: returns the new XML, writes nothing.
 *
 * Element shape matches the create path (dataEntityXml.ts buildSourceCodeXml):
 * Name then Source, the CDATA opening on its own line and a blank line before `]]>`.
 */
export function upsertSourceCodeMethod(
  content: string,
  methodName: string,
  source: string,
): { ok: true; xml: string; replaced: boolean } | { ok: false; message: string } {
  if (source.includes(']]>')) {
    return { ok: false, message: `method source contains ']]>', which cannot be stored inside a CDATA section` };
  }
  const loc = locateSourceCodeMethods(content);
  if (!loc) return { ok: false, message: 'the object has no <SourceCode> block to add a method to' };

  // One <Method> shape for the object's own methods and for form control overrides.
  const element = renderSourceMethod(methodName, source, '\t\t\t').trimStart();

  const existing = loc.methodSpans.find(s => s.name.toLowerCase() === methodName.toLowerCase());
  if (existing) {
    return { ok: true, replaced: true, xml: content.slice(0, existing.start) + element + content.slice(existing.end) };
  }

  const { methods } = loc;
  if (!methods) {
    const at = endOfContentBefore(content, loc.sourceCodeInnerEnd);
    const block = `\n\t\t<Methods>\n\t\t\t${element}\n\t\t</Methods>`;
    return { ok: true, replaced: false, xml: content.slice(0, at) + block + content.slice(at) };
  }
  if (methods.selfClosing) {
    const block = `<Methods>\n\t\t\t${element}\n\t\t</Methods>`;
    return { ok: true, replaced: false, xml: content.slice(0, methods.start) + block + content.slice(methods.end) };
  }
  const at = endOfContentBefore(content, methods.innerEnd);
  return { ok: true, replaced: false, xml: `${content.slice(0, at)}\n\t\t\t${element}${content.slice(at)}` };
}

/**
 * Removes the named method from the root object's <SourceCode><Methods>, collapsing
 * the collection to `<Methods />` when it was the last one. Pure.
 */
export function removeSourceCodeMethod(
  content: string,
  methodName: string,
): { ok: true; xml: string } | { ok: false; message: string } {
  const loc = locateSourceCodeMethods(content);
  const span = loc?.methodSpans.find(s => s.name.toLowerCase() === methodName.toLowerCase());
  if (!loc || !span || !loc.methods || loc.methods.selfClosing) {
    return { ok: false, message: `method '${methodName}' not found` };
  }
  const from = endOfContentBefore(content, span.start);
  let xml = content.slice(0, from) + content.slice(span.end);

  const removed = span.end - from;
  const innerStart = loc.methods.innerStart;
  const innerEnd = loc.methods.innerEnd - removed;
  if (xml.slice(innerStart, innerEnd).trim() === '') {
    xml = xml.slice(0, loc.methods.start) + '<Methods />' + xml.slice(loc.methods.end - removed);
  }
  return { ok: true, xml };
}

/**
 * add-method fallback for object types the bridge declines (its AddMethod has no arm
 * for them — data-entity on bridges built before that arm existed). Upserts the method
 * into the root <SourceCode><Methods> and reads it back before claiming success.
 */
export const directXmlAddMethod = serializedOnFile(async (
  filePath: string,
  methodName: string,
  source: string,
  reason: string,
): Promise<{ success: boolean; message: string } | null> => {
  try {
    const raw = await fs.readFile(filePath, 'utf-8');
    const content = raw.replace(/^﻿/, '').replace(/\r\n/g, '\n');
    const r = upsertSourceCodeMethod(content, methodName, source.replace(/\r\n/g, '\n'));
    if (!r.ok) return { success: false, message: `❌ add-method '${methodName}': ${r.message} — nothing was written.` };

    await writeFileAtomic(filePath, normalizeD365Xml(r.xml));

    const after = (await fs.readFile(filePath, 'utf-8')).replace(/^﻿/, '').replace(/\r\n/g, '\n');
    if (!locateSourceCodeMethods(after)?.methodSpans.some(s => s.name.toLowerCase() === methodName.toLowerCase())) {
      return {
        success: false,
        message: `❌ add-method: wrote ${filePath} but method '${methodName}' is not in it afterwards — ` +
          `the write did not take effect. Re-read the file and retry; do not assume the change landed.`,
      };
    }
    console.error(`[modify_d365fo_file] ✅ directXmlAddMethod fallback (${reason}): '${methodName}' in ${filePath}`);
    return {
      success: true,
      message: `✅ Method '${methodName}' ${r.replaced ? 'replaced' : 'added'} and verified on disk in ${filePath}.\n` +
        `   (Written by this server's XML writer rather than the bridge — ${reason})`,
    };
  } catch (err) {
    console.error(`[modify_d365fo_file] directXmlAddMethod failed: ${err}`);
    return null;
  }
});

/**
 * add-method "Control.method" on a FORM, for a control override that does not exist
 * yet. The bridge's AddMethod has no arm for it: a first segment that is not a data
 * source falls through to the form-class path and becomes a form method literally
 * named "OkButton.clicked" (#1161). The override is written into the control's
 * holder under <SourceCode><DataControls> instead (formControlMethodXml.ts) and read
 * back with the locator replace-code uses.
 *
 * Returns null when the request is not a new control override, so the caller carries
 * on to the bridge: a data source ("DS.method", "DS.Field.method"), an override that
 * already exists (the bridge updates it in place), or a file that is not a form. A
 * first segment that is neither a data source nor a control is refused.
 */
export const directXmlAddFormControlMethod = serializedOnFile(async (
  filePath: string,
  objectName: string,
  methodName: string,
  source: string,
): Promise<{ success: boolean; message: string } | null> => {
  let content: string;
  try {
    content = (await fs.readFile(filePath, 'utf-8')).replace(/^﻿/, '').replace(/\r\n/g, '\n');
  } catch {
    return null;
  }
  const outcome = addFormControlMethod(content, methodName, source.replace(/\r\n/g, '\n'));
  switch (outcome.kind) {
    case 'not-a-form':
    case 'data-source':
    case 'exists':
      return null;
    case 'no-such-owner':
      return {
        success: false,
        message:
          `❌ add-method '${methodName}': form ${objectName} has no data source and no control named ` +
          `'${outcome.owner}' — nothing was written. ` +
          (outcome.close.length > 0
            ? `Close control names: ${outcome.close.join(', ')}. `
            : outcome.controlCount > 0
              ? `Read the form with get_object_info to see its ${outcome.controlCount} control names. `
              : `The form defines no controls. `) +
          `A dotted methodName is "DataSource.method", "DataSource.Field.method" or "Control.method"; ` +
          `a method of the form itself has no dot in its name.`,
      };
    case 'refused':
      return {
        success: false,
        message: `❌ add-method '${methodName}' on form ${objectName}: ${outcome.reason} Nothing was written.`,
      };
  }

  await writeFileAtomic(filePath, normalizeD365Xml(outcome.xml));

  const qualified = `${outcome.controlName}.${outcome.methodName}`;
  const after = (await fs.readFile(filePath, 'utf-8')).replace(/^﻿/, '').replace(/\r\n/g, '\n');
  if ((methodSourceSpans(after, qualified) ?? []).length === 0) {
    return {
      success: false,
      message: `❌ add-method: wrote ${filePath} but the override '${qualified}' is not in it afterwards — ` +
        `the write did not take effect. Re-read the file and retry; do not assume the change landed.`,
    };
  }
  return {
    success: true,
    message:
      `✅ Override '${outcome.methodName}' added to control '${outcome.controlName}' ` +
      `(${outcome.firstOverride ? 'its first override' : 'next to its existing overrides'}) and verified on disk ` +
      `in ${filePath}. Change it later with replace-code or add-method, methodName="${qualified}".`,
  };
});

/** remove-method fallback, same trigger as directXmlAddMethod. */
export const directXmlRemoveMethod = serializedOnFile(async (
  filePath: string,
  methodName: string,
  reason: string,
): Promise<{ success: boolean; message: string } | null> => {
  try {
    const raw = await fs.readFile(filePath, 'utf-8');
    const content = raw.replace(/^﻿/, '').replace(/\r\n/g, '\n');
    const r = removeSourceCodeMethod(content, methodName);
    if (!r.ok) return { success: false, message: `❌ remove-method: ${r.message} in ${filePath} — nothing was written.` };
    await writeFileAtomic(filePath, normalizeD365Xml(r.xml));
    console.error(`[modify_d365fo_file] ✅ directXmlRemoveMethod fallback (${reason}): '${methodName}' from ${filePath}`);
    return {
      success: true,
      message: `✅ Method '${methodName}' removed from ${filePath}.\n` +
        `   (Written by this server's XML writer rather than the bridge — ${reason})`,
    };
  } catch (err) {
    console.error(`[modify_d365fo_file] directXmlRemoveMethod failed: ${err}`);
    return null;
  }
});

/** add-data-source on a data-entity: an embedded, joined query datasource (no bridge operation exists). */
export const directXmlAddDataEntityDataSource = serializedOnFile(async (
  filePath: string,
  spec: EntityDataSourceSpec,
): Promise<{ success: boolean; message: string } | null> => {
  try {
    const raw = await fs.readFile(filePath, 'utf-8');
    const content = raw.replace(/^﻿/, '').replace(/\r\n/g, '\n');
    if (!/<AxDataEntityView[\s>]/.test(content)) return null;
    const r = addDataEntityDataSource(content, spec);
    if (!r.ok) return { success: false, message: `❌ add-data-source: ${r.message} — nothing was written.` };
    await writeFileAtomic(filePath, normalizeD365Xml(r.xml!));
    return {
      success: true,
      message:
        `✅ Datasource '${spec.name}' (${spec.table}, ${spec.joinMode ?? 'InnerJoin'} on ` +
        `${spec.joinSource ?? 'the root datasource'}.${spec.joinField} = ${spec.name}.${spec.relatedField}) ` +
        `added to the entity query via direct XML. Map its fields with add-field ` +
        `(dataField + dataSource="${spec.name}"). File: ${filePath}`,
    };
  } catch (err) {
    console.error(`[modify_d365fo_file] directXmlAddDataEntityDataSource failed: ${err}`);
    return null;
  }
});

/** add-field on a data-entity: one mapped field bound to an existing datasource of its query. */
export const directXmlAddDataEntityField = serializedOnFile(async (
  filePath: string,
  spec: EntityMappedFieldSpec,
): Promise<{ success: boolean; message: string } | null> => {
  try {
    const raw = await fs.readFile(filePath, 'utf-8');
    const content = raw.replace(/^﻿/, '').replace(/\r\n/g, '\n');
    if (!/<AxDataEntityView[\s>]/.test(content)) return null;
    const known = [...content.matchAll(/<(?:AxQuerySimpleRootDataSource|AxQuerySimpleEmbeddedDataSource)>\s*<Name>([^<]+)<\/Name>/g)]
      .map(m => m[1]);
    if (!known.includes(spec.dataSource)) {
      return {
        success: false,
        message:
          `❌ add-field: the entity has no datasource '${spec.dataSource}' (have: ${known.join(', ') || 'none'}). ` +
          `Add it first with add-data-source — nothing was written.`,
      };
    }
    const r = addDataEntityMappedField(content, spec);
    if (!r.ok) return { success: false, message: `❌ add-field: ${r.message} — nothing was written.` };
    await writeFileAtomic(filePath, normalizeD365Xml(r.xml!));
    return {
      success: true,
      message:
        `✅ Mapped field '${spec.name}' (${spec.dataSource}.${spec.dataField}) added to the entity via direct XML. ` +
        `File: ${filePath}`,
    };
  } catch (err) {
    console.error(`[modify_d365fo_file] directXmlAddDataEntityField failed: ${err}`);
    return null;
  }
});

/**
 * add-field on a data-entity or data-entity-extension: one UNMAPPED field (own type, no
 * DataField/DataSource, no query field). With spec.computedFieldMethod the field is computed
 * and `methodSource` (X++ static method, entity only) is upserted in the same write; null keeps
 * an existing method of that name.
 */
export const directXmlAddDataEntityUnmappedField = serializedOnFile(async (
  filePath: string,
  spec: EntityUnmappedFieldSpec,
  opts: { methodSource?: string | null; resolveEdtBase?: (edt: string) => AxFieldBaseType | undefined } = {},
): Promise<{ success: boolean; message: string } | null> => {
  try {
    const raw = await fs.readFile(filePath, 'utf-8');
    const content = raw.replace(/^﻿/, '').replace(/\r\n/g, '\n');
    const isExtension = /<AxDataEntityViewExtension[\s>]/.test(content);
    if (!isExtension && !/<AxDataEntityView[\s>]/.test(content)) return null;
    if (isExtension && spec.computedFieldMethod) {
      return { success: false, message: '❌ add-field: a computed field needs its static method on the entity itself; an extension cannot carry one — nothing was written.' };
    }
    const r = addEntityUnmappedField(content, spec, opts.resolveEdtBase);
    if (!r.ok) return { success: false, message: `❌ add-field: ${r.message} — nothing was written.` };
    let xml = r.xml!;
    if (spec.computedFieldMethod) {
      const has = locateSourceCodeMethods(xml)?.methodSpans.some(s => s.name.toLowerCase() === spec.computedFieldMethod!.toLowerCase());
      if (opts.methodSource == null && !has) {
        return { success: false, message: `❌ add-field: the entity has no method '${spec.computedFieldMethod}' and no sourceCode was given — nothing was written.` };
      }
      if (opts.methodSource != null) {
        const m = upsertSourceCodeMethod(xml, spec.computedFieldMethod, opts.methodSource.replace(/\r\n/g, '\n'));
        if (!m.ok) return { success: false, message: `❌ add-field: ${m.message} — nothing was written.` };
        xml = m.xml;
      }
    }
    await writeFileAtomic(filePath, normalizeD365Xml(xml));
    return {
      success: true,
      message:
        `✅ Unmapped field '${spec.name}' added to the ${isExtension ? 'entity extension' : 'entity'} via direct XML` +
        `${spec.computedFieldMethod ? ` (computed by '${spec.computedFieldMethod}')` : ''}. File: ${filePath}\n` +
        `ℹ️ An unmapped field is filled in code (or computed) and is NOT in the entity query. If the entity ` +
        `has a DMF staging table, add the same field there too (add-field on the staging table: same name, ` +
        `EDT/type) — otherwise import/export of this column fails.`,
    };
  } catch (err) {
    console.error(`[modify_d365fo_file] directXmlAddDataEntityUnmappedField failed: ${err}`);
    return null;
  }
});

/** modify-field AllowEdit / IgnoreEDTRelation, written to the XML; writes nothing when the field is absent. */
export const directXmlSetTableFieldProperties = serializedOnFile(async (
  filePath: string,
  fieldName: string,
  props: Record<string, string>,
): Promise<{ success: boolean; message: string } | null> => {
  try {
    const raw = await fs.readFile(filePath, 'utf-8');
    let content = raw.replace(/^﻿/, '').replace(/\r\n/g, '\n');
    if (!/<AxTable(Extension)?[\s>]/.test(content)) return null;
    const done: string[] = [];
    for (const [prop, value] of Object.entries(props)) {
      const r = upsertTableFieldProperty(content, fieldName, prop, value);
      if (!r.ok) return { success: false, message: `❌ modify-field: ${r.message} — nothing was written.` };
      content = r.xml!;
      done.push(r.message);
    }
    await writeFileAtomic(filePath, normalizeD365Xml(content));
    return { success: true, message: `✅ Field property set via direct XML (canonical order): ${done.join(', ')}. File: ${filePath}` };
  } catch (err) {
    console.error(`[modify_d365fo_file] directXmlSetTableFieldProperties failed: ${err}`);
    return null;
  }
});

/**
 * After remove-field: takes the removed field out of the file's field groups and
 * says what else in the file still names it (tools/xml/tableFieldRemoval.ts). The
 * bridge's RemoveField removes the field alone. Null when there is nothing to
 * say, when the file still defines the field, or when it cannot be read: the
 * removal itself already succeeded and this must not turn it into a failure.
 */
export const directXmlCleanRemovedFieldReferences = serializedOnFile(async (
  filePath: string,
  fieldName: string,
): Promise<{ message: string; removedFromGroups: string[] } | null> => {
  try {
    const raw = await fs.readFile(filePath, 'utf-8');
    const content = raw.replace(/^﻿/, '').replace(/\r\n/g, '\n');
    const cleanup = cleanRemovedFieldReferences(content, fieldName);
    if (!cleanup) return null;
    if (cleanup.removedFromGroups.length > 0) {
      await writeFileAtomic(filePath, normalizeD365Xml(cleanup.xml));
      console.error(
        `[modify_d365fo_file] ✅ directXmlCleanRemovedFieldReferences: '${fieldName}' out of ` +
        `${cleanup.removedFromGroups.join(', ')} in ${filePath}`,
      );
    }
    const message = renderRemovedFieldCleanup(fieldName, cleanup);
    return message ? { message, removedFromGroups: cleanup.removedFromGroups } : null;
  } catch (err) {
    console.error(`[modify_d365fo_file] directXmlCleanRemovedFieldReferences failed: ${err}`);
    return null;
  }
});

/**
 * A remove-field result with the cleanup above appended to its message. Runs only
 * after a removal that succeeded and was not skipped: a failed or skipped removal
 * left the field where it was, so nothing in the file is dangling.
 */
export async function withRemovedFieldCleanup<T extends { success: boolean; message: string; skipped?: boolean } | null>(
  result: T,
  filePath: string,
  fieldName: string,
): Promise<T> {
  if (!result?.success || result.skipped) return result;
  const cleaned = await directXmlCleanRemovedFieldReferences(filePath, fieldName);
  return cleaned ? { ...result, message: `${result.message}\n${cleaned.message}` } : result;
}

/**
 * move-control / wrap-controls on an AxForm (formRestructure.ts). XML only: the bridge
 * has no operation that changes a control's parent. Nothing is written when the edit is
 * refused or the control already sits where it was asked to.
 */
export const directXmlRestructureForm = serializedOnFile(async (
  filePath: string,
  edit: (xml: string) => RestructureResult,
): Promise<{ success: boolean; message: string; skipped?: boolean }> => {
  const raw = await fs.readFile(filePath, 'utf-8');
  const r = edit(raw.replace(/^﻿/, ''));
  if (!r.ok) return { success: false, message: `❌ ${r.message} — nothing was written. File: ${filePath}` };
  if (r.changed) await writeFileAtomic(filePath, normalizeD365Xml(r.xml));
  return {
    success: true,
    ...(r.changed ? {} : { skipped: true }),
    message: `${r.changed ? '✅' : 'ℹ️'} ${r.detail}. File: ${filePath}` + r.warnings.map(w => `\n⚠️ ${w}`).join(''),
  };
});

/**
 * modify-field computedFieldMethod on a data-entity: the mapped field becomes a computed
 * (unmapped) field and its method lands in the same write, so the entity is never left
 * pointing at a method it does not have. `source` = null keeps an existing method of that name.
 */
export const directXmlMakeEntityFieldComputed = serializedOnFile(async (
  filePath: string,
  spec: { fieldName: string; methodName: string; type: ComputedFieldType; source: string | null },
): Promise<{ success: boolean; message: string } | null> => {
  try {
    const raw = await fs.readFile(filePath, 'utf-8');
    const content = raw.replace(/^﻿/, '').replace(/\r\n/g, '\n');
    if (!/<AxDataEntityView[\s>]/.test(content)) return null;
    const conv = convertEntityFieldToComputed(content, spec.fieldName, spec.methodName, spec.type);
    if (!conv.ok) return { success: false, message: `❌ modify-field: ${conv.message} — nothing was written.` };
    const has = locateSourceCodeMethods(conv.xml)?.methodSpans.some(s => s.name.toLowerCase() === spec.methodName.toLowerCase());
    if (!has && spec.source === null) {
      return { success: false, message: `❌ modify-field: the entity has no method '${spec.methodName}' and none was given — nothing was written.` };
    }
    let xml = conv.xml;
    if (spec.source !== null) {
      const m = upsertSourceCodeMethod(xml, spec.methodName, spec.source.replace(/\r\n/g, '\n'));
      if (!m.ok) return { success: false, message: `❌ modify-field: ${m.message} — nothing was written.` };
      xml = m.xml;
    }
    await writeFileAtomic(filePath, normalizeD365Xml(xml));
    const t = spec.type;
    return {
      success: true,
      message:
        `✅ Field '${spec.fieldName}' is now a computed field (AxDataEntityViewUnmappedField${t.baseType}` +
        `${t.edt ? `, EDT ${t.edt}` : ''}${t.enumType ? `, enum ${t.enumType}` : ''}) with ComputedFieldMethod ` +
        `'${spec.methodName}' (${spec.source === null ? 'existing method kept' : has ? 'method replaced' : 'method added'}). ` +
        `A computed field is read only: build the model and sync the database. File: ${filePath}`,
    };
  } catch (err) {
    console.error(`[modify_d365fo_file] directXmlMakeEntityFieldComputed failed: ${err}`);
    return null;
  }
});

/**
 * add-relation on a table that has not been compiled yet: writes the relation
 * directly to the XML file when the bridge cannot find the table in its metadata.
 * Validates constraint fields against the table's own `<Fields>` section.
 */
export const directXmlAddTableRelation = serializedOnFile(async (
  filePath: string,
  tableName: string,
  spec: InsertTableRelationSpec,
): Promise<{ success: boolean; message: string } | null> => {
  let before: string;
  try { before = (await fs.readFile(filePath, 'utf-8')).replace(/^﻿/, ''); } catch { return null; }
  const result = insertTableRelation(before, tableName, spec);
  if (!result.ok) return { success: false, message: `❌ ${result.message} — nothing was written.` };
  await writeFileAtomic(filePath, normalizeD365Xml(result.xml));
  return {
    success: true,
    message:
      `✅ Relation '${spec.name}' added to '${tableName}' via direct XML ` +
      `(table not yet in compiled metadata — build the model to register it). File: ${filePath}`,
  };
});

/** add-relation on a data-entity: one AxDataEntityViewRelation (the bridge writes table relations only). */
export const directXmlAddDataEntityRelation = serializedOnFile(async (
  filePath: string,
  spec: EntityRelationSpec,
  relatedFields: string[] | null | ((ownXml: string) => string[] | null),
): Promise<{ success: boolean; message: string; skipped?: boolean }> => {
  try {
    const raw = await fs.readFile(filePath, 'utf-8');
    const content = raw.replace(/^﻿/, '').replace(/\r\n/g, '\n');
    // A relation to the entity itself reads its own fields.
    const r = addDataEntityRelation(content, spec, typeof relatedFields === 'function' ? relatedFields(content) : relatedFields);
    if (!r.ok) return { success: false, message: `❌ add-relation: ${r.message} — nothing was written.` };
    if (r.xml !== content) await writeFileAtomic(filePath, normalizeD365Xml(r.xml!));
    return { success: true, skipped: r.skipped, message: `✅ ${r.message} on the data entity via direct XML. File: ${filePath}` };
  } catch (err) {
    return { success: false, message: `❌ add-relation: could not edit ${filePath}: ${err instanceof Error ? err.message : err} — nothing was written.` };
  }
});

/** remove-relation on a data-entity. */
export const directXmlRemoveDataEntityRelation = serializedOnFile(async (
  filePath: string,
  name: string,
): Promise<{ success: boolean; message: string }> => {
  try {
    const raw = await fs.readFile(filePath, 'utf-8');
    const content = raw.replace(/^﻿/, '').replace(/\r\n/g, '\n');
    const r = removeDataEntityRelation(content, name);
    if (!r.ok) return { success: false, message: `❌ remove-relation: ${r.message} — nothing was written.` };
    await writeFileAtomic(filePath, normalizeD365Xml(r.xml!));
    return { success: true, message: `✅ ${r.message} from the data entity via direct XML. File: ${filePath}` };
  } catch (err) {
    return { success: false, message: `❌ remove-relation: could not edit ${filePath}: ${err instanceof Error ? err.message : err} — nothing was written.` };
  }
});

/** remove-field on a data-entity: the entity field and the query data-source field entry that feeds it. */
export const directXmlRemoveDataEntityField = serializedOnFile(async (
  filePath: string,
  fieldName: string,
  dataSourceName?: string,
): Promise<{ success: boolean; message: string } | null> => {
  try {
    const raw = await fs.readFile(filePath, 'utf-8');
    const content = raw.replace(/^﻿/, '').replace(/\r\n/g, '\n');
    if (!/<AxDataEntityView[\s>]/.test(content)) return { success: false, message: `❌ remove-field: ${filePath} is not an AxDataEntityView file — nothing was written.` };
    const r = removeDataEntityField(content, fieldName, dataSourceName);
    if (!r.ok) return { success: false, message: `❌ remove-field: ${r.message} — nothing was written.` };
    await writeFileAtomic(filePath, normalizeD365Xml(r.xml!));
    const warn = r.remaining?.length
      ? `
⚠️ Still named in: ${r.remaining.join('; ')}. Fix those or the entity will not build.`
      : '';
    return { success: true, message: `✅ ${r.message} via direct XML. File: ${filePath}${warn}` };
  } catch (err) {
    console.error(`[modify_d365fo_file] directXmlRemoveDataEntityField failed: ${err}`);
    return { success: false, message: `❌ remove-field: could not edit ${filePath}: ${err instanceof Error ? err.message : err} — nothing was written.` };
  }
});

/**
 * add-service-operation on an AxService, written straight to the XML.
 *
 * AxService has no bridge write path for <ServiceOperations>, so this is
 * XML-only, parallel to directXmlAddEntryPoint.  The insert lives in
 * serviceXml.ts, next to the remove helper, so the two halves of one shape
 * cannot drift apart.
 */
export const directXmlAddServiceOperation = serializedOnFile(async (
  filePath: string,
  spec: { operationName: string; methodName?: string },
): Promise<{ success: boolean; message: string } | null> => {
  try {
    const rawContent = await fs.readFile(filePath, 'utf-8');
    const content = rawContent.replace(/^﻿/, '').replace(/\r\n/g, '\n');

    const outcome = addServiceOperation(content, spec);

    switch (outcome.kind) {
      case 'unsupported':
        return {
          success: false,
          message:
            `${filePath} is not an AxService, so it has no service operations. ` +
            `add-service-operation applies to objectType="service" only.`,
        };
      case 'no-collection':
        return {
          success: false,
          message:
            `${filePath} has no <ServiceOperations> collection to add to — nothing was written. ` +
            `A service written by this tool or by Visual Studio always has one; a hand-edited file may not.`,
        };
      case 'already-present': {
        const { operationName, methodName } = outcome.existing;
        const wanted = spec.methodName?.trim();
        if (wanted && wanted.toLowerCase() !== methodName.toLowerCase()) {
          return {
            success: false,
            message:
              `❌ Service operation '${operationName}' is already on the service and calls method ` +
              `'${methodName}', not '${wanted}' — nothing was written. To change it, ` +
              `remove-service-operation first, then add it again. File: ${filePath}`,
          };
        }
        return {
          success: true,
          message:
            `ℹ️ Service operation '${operationName}' (method: ${methodName}) is already on the service — ` +
            `nothing written (idempotent). File: ${filePath}`,
        };
      }
    }

    await writeFileAtomic(filePath, normalizeD365Xml(outcome.xml));
    const { operationName, methodName } = outcome.added;
    console.error(`[modify_d365fo_file] ✅ directXmlAddServiceOperation: added '${operationName}' to ${filePath}`);
    return {
      success: true,
      message:
        `✅ Service operation '${operationName}' (method: ${methodName}) added to the service. ` +
        `File: ${filePath}`,
    };
  } catch (err) {
    console.error(`[modify_d365fo_file] directXmlAddServiceOperation failed: ${err}`);
    return null;
  }
});

/**
 * remove-service-operation on an AxService, written straight to the XML.
 *
 * The inverse of directXmlAddServiceOperation.  Matching and the collapse of
 * an emptied <ServiceOperations> live in serviceXml.ts, next to the add
 * helper.
 */
export const directXmlRemoveServiceOperation = serializedOnFile(async (
  filePath: string,
  spec: { operationName: string },
): Promise<{ success: boolean; message: string } | null> => {
  try {
    const rawContent = await fs.readFile(filePath, 'utf-8');
    const content = rawContent.replace(/^﻿/, '').replace(/\r\n/g, '\n');

    const outcome = removeServiceOperation(content, spec);

    switch (outcome.kind) {
      case 'unsupported':
        return {
          success: false,
          message:
            `${filePath} is not an AxService, so it has no service operations. ` +
            `remove-service-operation applies to objectType="service" only.`,
        };
      case 'not-found':
        return {
          success: false,
          message:
            `Service operation '${spec.operationName}' is not in ${filePath} — nothing was removed.\n` +
            (outcome.present.length > 0
              ? `Operations defined: ${outcome.present.join(', ')}.`
              : `The service defines no operations.`),
        };
    }

    await writeFileAtomic(filePath, normalizeD365Xml(outcome.xml));
    const { operationName } = outcome.removed;
    console.error(`[modify_d365fo_file] ✅ directXmlRemoveServiceOperation: removed '${operationName}' from ${filePath}`);
    return {
      success: true,
      message:
        `✅ Service operation '${operationName}' removed from the service. ` +
        `File: ${filePath}`,
    };
  } catch (err) {
    console.error(`[modify_d365fo_file] directXmlRemoveServiceOperation failed: ${err}`);
    return null;
  }
});

/**
 * add-part on an AxForm or AxFormExtension, written straight to the XML.
 *
 * The bridge has no write path for <Parts>. The shape lives in formPartReferenceXml.ts.
 */
export const directXmlAddFormPart = serializedOnFile(async (
  filePath: string,
  spec: FormPartSpec,
): Promise<{ success: boolean; message: string } | null> => {
  try {
    const rawContent = await fs.readFile(filePath, 'utf-8');
    const content = rawContent.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
    const outcome = addFormPartReference(content, spec);
    switch (outcome.kind) {
      case 'unsupported':
        return {
          success: false,
          message: `${filePath} is not a form or a form extension. add-part applies to objectType="form" and "form-extension" only.`,
        };
      case 'refused':
        return { success: false, message: `❌ add-part '${spec.partName}': ${outcome.reason} Nothing was written. File: ${filePath}` };
      case 'already-present':
        return {
          success: true,
          message: `ℹ️ Part '${spec.partName}' (menu item ${outcome.menuItemName}) is already there — nothing written (idempotent). File: ${filePath}`,
        };
    }
    await writeFileAtomic(filePath, normalizeD365Xml(outcome.xml));
    console.error(`[modify_d365fo_file] ✅ directXmlAddFormPart: added '${spec.partName}' to ${filePath}`);
    return {
      success: true,
      message:
        `✅ Part '${spec.partName}' (menu item ${outcome.menuItemName}) added ${outcome.placement} in <Parts>. File: ${filePath}`,
    };
  } catch (err) {
    console.error(`[modify_d365fo_file] directXmlAddFormPart failed: ${err}`);
    return null;
  }
});

/**
 * remove-part on an AxForm or AxFormExtension, written straight to the XML: the counterpart of
 * add-part. The shape lives in formPartReferenceXml.ts.
 */
export const directXmlRemoveFormPart = serializedOnFile(async (
  filePath: string,
  partName: string,
): Promise<{ success: boolean; message: string } | null> => {
  try {
    const rawContent = await fs.readFile(filePath, 'utf-8');
    const content = rawContent.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
    const outcome = removeFormPartReference(content, partName);
    switch (outcome.kind) {
      case 'unsupported':
        return {
          success: false,
          message: `${filePath} is not a form or a form extension. remove-part applies to objectType="form" and "form-extension" only.`,
        };
      case 'refused':
        return { success: false, message: `❌ remove-part '${partName}': ${outcome.reason} Nothing was written. File: ${filePath}` };
    }
    await writeFileAtomic(filePath, normalizeD365Xml(outcome.xml));
    console.error(`[modify_d365fo_file] ✅ directXmlRemoveFormPart: removed '${partName}' from ${filePath}`);
    return {
      success: true,
      message:
        `✅ Part '${partName}'${outcome.menuItemName ? ` (menu item ${outcome.menuItemName})` : ''} removed from <Parts>, ` +
        `${outcome.left} part(s) left. The menu item itself is unchanged. File: ${filePath}`,
    };
  } catch (err) {
    console.error(`[modify_d365fo_file] directXmlRemoveFormPart failed: ${err}`);
    return null;
  }
});
