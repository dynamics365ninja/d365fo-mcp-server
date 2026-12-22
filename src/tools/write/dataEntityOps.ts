/**
 * Dispatch glue for what the bridge cannot do on a data entity, and for the table-field
 * properties written to the XML (AllowEdit / IgnoreEDTRelation / GroupPrompt). Lives here because modifyD365File.ts is held to a line budget
 * (tests/utils/layering.test.ts); the writers are in directXmlWriters.ts.
 */

import * as fs from 'fs/promises';
import {
  directXmlAddDataEntityDataSource, directXmlAddDataEntityField, directXmlSetTableFieldProperties,
  directXmlMakeEntityFieldComputed, directXmlRemoveDataEntityField, directXmlAddDataEntityUnmappedField, viaXmlFallback,
  directXmlAddDataEntityRelation, directXmlRemoveDataEntityRelation, directXmlSetEntityExtensionFieldProps,
  directXmlAddQueryField,
} from './directXmlWriters.js';
import * as path from 'path';
import { hasTagsToWrite } from './tagsApply.js';
import { normalizeTagsInput } from '../xml/tagsEdit.js';
import { entityFieldNames } from '../xml/dataEntityRelationEdit.js';
import { renderOpSpec } from '../specs/d365foFileOpSpecs.js';
import { z } from 'zod';
import { normalizeFieldBaseType, type AxFieldBaseType } from '../../utils/axFieldTypes.js';
import { resolveEdtBaseType } from '../smart/generateSmartTable.js';
import { bridgeModifyField } from '../../bridge/index.js';
import { findBaseObjectXml } from '../../utils/baseObjectXml.js';
import { xppMethodSourceForXml } from '../../utils/xppFormat.js';
import { ensureXppDocComment } from '../../utils/xppDocGen.js';
import {
  entityMappedFieldBinding, tableFieldComputedType, returnFieldMethodSource,
} from '../xml/entityComputedField.js';
import { baseFieldGroupPromptRefusal } from '../xml/tableFieldPropertyEdit.js';

type Args = Record<string, any>;
export type OpResult = { success: boolean; message: string; viaXmlFallback?: boolean } | null;

/** remove-field on a data-entity: the field plus the data-source field entry it reads (only in dataSourceName, if given). */
export async function entityRemoveField(filePath: string, args: Args): Promise<OpResult> {
  if (!args.fieldName) return null;
  const r = await directXmlRemoveDataEntityField(filePath, args.fieldName, args.dataSourceName);
  return r ? viaXmlFallback(r) : null;
}

/** Fields of a related entity: the file next to this one first (a new, unindexed entity), then the index / packages. */
async function relatedEntityFields(filePath: string, name: string, symbolIndex?: any): Promise<string[] | null> {
  let xml: string | null = null;
  try { xml = await fs.readFile(path.join(path.dirname(filePath), `${name}.xml`), 'utf-8'); } catch { /* not beside it */ }
  if (!xml) xml = await findBaseObjectXml('data-entity', name, symbolIndex).catch(() => null);
  return xml && /<AxDataEntityView[\s>]/.test(xml) ? entityFieldNames(xml) : null;
}

/** add-relation on a data-entity: relatedTable names the related ENTITY. Returns null when the call has no relationName / relatedTable. */
export async function entityAddRelation(filePath: string, objectName: string, args: Args, symbolIndex?: any): Promise<OpResult> {
  if (!args.relationName || !args.relatedTable) return null;
  const related = String(args.relatedTable);
  const fields = related.toLowerCase() === objectName.toLowerCase()
    ? (own: string) => entityFieldNames(own)
    : await relatedEntityFields(filePath, related, symbolIndex);
  const constraints = Array.isArray(args.relationConstraints)
    ? args.relationConstraints.map((c: any) => ({ field: String(c?.field ?? c?.fieldName ?? ''), relatedField: String(c?.relatedField ?? c?.relatedFieldName ?? '') }))
    : [];
  const r = await directXmlAddDataEntityRelation(filePath, {
    name: String(args.relationName), relatedEntity: related, constraints,
    cardinality: args.relationCardinality, relatedCardinality: args.relatedTableCardinality,
    relationshipType: args.relationshipType, role: args.role, relatedEntityRole: args.relatedEntityRole,
    useDefaultRoleNames: args.useDefaultRoleNames, validate: args.validate,
  }, fields);
  const type = String(args.relationshipType ?? '').toLowerCase();
  if (r.success && type === 'composition' && !args.role) {
    r.message += '\nNote: no role given, so the related entity gets a default navigation property name. For OData $expand from a parent to its lines put the Composition on the CHILD entity and pass role = the collection navigation property name on the parent.';
  }
  if (r.success && args.relationOnDelete) {
    r.message += '\n⚠️ Not applied: relationOnDelete — a data entity relation has no OnDelete.';
  }
  // Same definition already there + explicit tags: the tags are the change, so the skip is lifted and
  // applyOperationTags retags the relation and its constraints.
  if (r.success && r.skipped && hasTagsToWrite(args.tags)) {
    return viaXmlFallback({ ...r, skipped: false, message: `relation ${args.relationName} already exists with this definition; only its tags are updated, nothing else changes` });
  }
  return viaXmlFallback(r);
}

/** remove-relation on a data-entity. */
export async function entityRemoveRelation(filePath: string, args: Args): Promise<OpResult> {
  return args.relationName ? viaXmlFallback(await directXmlRemoveDataEntityRelation(filePath, String(args.relationName))) : null;
}

/** add-data-source on a data-entity: an embedded, joined query datasource. */
export async function entityAddDataSource(filePath: string, args: Args): Promise<OpResult> {
  if (!args.dataSourceName || !args.dataSourceTable) return null;
  const mode = String(args.linkType ?? '').trim();
  // The form vocabulary (ExistJoin/NotExistJoin) is accepted for the query's ExistsJoin/NoExistsJoin.
  const joinMode = /^exist(s)?join$/i.test(mode) ? 'ExistsJoin'
    : /^notexist(s)?join$/i.test(mode) ? 'NoExistsJoin' : (mode || undefined);
  const dynamicFieldsOff = args.dynamicFields === false || args.dynamicFields === 'false' || args.dynamicFields === 'No';
  const r = await directXmlAddDataEntityDataSource(filePath, {
    name: args.dataSourceName,
    table: args.dataSourceTable,
    joinSource: args.joinSource,
    joinMode,
    joinField: args.joinField,
    relatedField: args.relatedField,
    readOnly: args.dataSourceReadOnly === true,
    dynamicFields: dynamicFieldsOff ? false : undefined,
  });
  if (r?.success && dynamicFieldsOff) {
    r.message += `\nDynamicFields is off: it selects no columns yet. Select them with add-query-field ` +
      `(objectType="data-entity", dataSource="${args.dataSourceName}"), or by add-field (dataField + dataSource), which adds the entry itself.`;
  }
  return r ? viaXmlFallback(r) : null;
}

/**
 * add-field on a data-entity(-extension): true when an UNMAPPED field is meant — only on an explicit
 * `unmapped: true` (or a computedFieldMethod). A bare fieldType never selects it: a caller who types
 * a table-style add-field would otherwise get an empty field that builds clean. `unmapped: true`
 * together with a dataField/dataSource binding is routed here and refused.
 */
export function isUnmappedEntityField(args: Args): boolean {
  if (args.unmapped === false) return false;
  if (args.unmapped === true) return true;
  return !!args.computedFieldMethod && !args.dataField && !args.dataSource;
}

/** add-field, unmapped: one AxDataEntityViewUnmappedField<Type> in the entity's / extension's <Fields>. */
export async function entityAddUnmappedField(filePath: string, args: Args, symbolIndex?: any): Promise<OpResult> {
  if (args.dataField || args.dataSource) {
    return { success: false, message: '❌ add-field: unmapped=true cannot be combined with dataField/dataSource (a mapped field) — nothing was written.' };
  }
  if (args.fieldGroupName) {
    return { success: false, message: '❌ add-field: fieldGroupName does not apply to an unmapped field (field groups hold mapped fields) — nothing was written.' };
  }
  let db: any;
  try { db = symbolIndex?.getReadDb?.(); } catch { db = undefined; }
  const resolveEdtBase = (edt: string): AxFieldBaseType | undefined => {
    try { return normalizeFieldBaseType(resolveEdtBaseType(edt, db)); } catch { return undefined; }
  };
  const method = args.computedFieldMethod ? String(args.computedFieldMethod).trim() : undefined;
  const r = await directXmlAddDataEntityUnmappedField(filePath, {
    name: args.fieldName,
    edt: args.fieldType ? String(args.fieldType) : undefined,
    baseType: args.fieldBaseType ? String(args.fieldBaseType) : undefined,
    enumType: args.fieldEnumType ? String(args.fieldEnumType) : undefined,
    stringSize: args.fieldStringSize,
    label: args.fieldLabel,
    helpText: args.fieldHelpText,
    mandatory: args.fieldMandatory,
    computedFieldMethod: method,
  }, {
    resolveEdtBase,
    methodSource: method && args.sourceCode ? xppMethodSourceForXml(ensureXppDocComment(String(args.sourceCode))) : null,
  });
  return r ? viaXmlFallback(r) : null;
}

/** add-field on a data-entity: the refusal text when the binding is half-given, else null. */
export function entityAddFieldBindingError(args: Args): string | null {
  if (args.dataField && args.dataSource) return null;
  return (
    `❌ add-field on a data-entity needs BOTH dataField and dataSource — nothing was written.\n` +
    `An entity field is a mapped field: fieldName is the entity-facing name, dataField the ` +
    `field on dataSource, which must be a datasource of the entity's own query ` +
    `(add it first with add-data-source). For an UNMAPPED field (own type, filled in code) pass ` +
    `unmapped=true plus fieldType and/or fieldBaseType, and no dataField.\n\n${renderOpSpec('add-field')}`
  );
}

/** add-field on a data-entity: one mapped field bound to an entity datasource. */
export async function entityAddField(filePath: string, args: Args): Promise<OpResult> {
  const r = await directXmlAddDataEntityField(filePath, {
    name: args.fieldName,
    dataField: args.dataField,
    dataSource: args.dataSource,
    label: args.fieldLabel,
    mandatory: args.fieldMandatory === undefined ? undefined : String(args.fieldMandatory),
  });
  if (r?.success) {
    // A data source with DynamicFields=No selects only what its <Fields> list names: without the entry the
    // mapped field fails at build. DynamicFields=Yes is reported by the writer and left alone.
    const tags = normalizeTagsInput(args.tags) || undefined;
    const q = await directXmlAddQueryField(filePath, [{ dataSource: String(args.dataSource), fieldName: String(args.dataField), tags }]);
    if (!q) r.message += `\n⚠️ Could not check whether data source '${args.dataSource}' selects '${args.dataField}'; verify with add-query-field.`;
    else if (!q.success) {
      // The entity field is already written: say so, and fail, so the build break is not hidden behind a ✅.
      return viaXmlFallback({
        success: false,
        message: `${r.message}\n❌ The entity field was written, but its query field was not: ${q.message}\n` +
          `Fix it with add-query-field (objectType="data-entity", dataSource="${args.dataSource}", fieldName="${args.dataField}", fieldAlias=<free name>).`,
      });
    }
    else if (q.message.includes('✅')) r.message += `\n${q.message.split('\n')[0]}`;
  }
  return r ? viaXmlFallback(r) : null;
}

/**
 * modify-field on a data-entity or data-entity-extension: Label / HelpText / Mandatory / AllowEdit /
 * AllowEditOnCreate of a mapped field already in the file, edited in place (the bridge's ModifyField
 * only looks up tables). An empty fieldLabel / fieldHelpText removes the element. Anything else is
 * refused by name. Returns null when the file is neither (the caller then falls through to the bridge).
 */
export async function modifyEntityFieldOp(filePath: string, args: Args, kind: 'data-entity' | 'data-entity-extension' = 'data-entity-extension'): Promise<OpResult> {
  const unsupported = ['fieldType', 'fieldEnumType', 'fieldStringSize', 'fieldIgnoreEdtRelation', 'fieldGroupPrompt', 'dataField', 'dataSource']
    .filter(k => args[k] !== undefined && args[k] !== '');
  if (unsupported.length) {
    return {
      success: false,
      message:
        `❌ modify-field on a ${kind} supports fieldLabel, fieldHelpText, fieldMandatory, fieldAllowEdit and fieldAllowEditOnCreate only; ` +
        `${unsupported.join(', ')} not supported — nothing was written.` +
        (kind === 'data-entity' ? ' To change the binding or type of a mapped field, remove-field and add-field it again.' : ''),
    };
  }
  const props: Record<string, string> = {};
  // Blank (empty or whitespace-only) text clears the property.
  const text = (v: unknown) => (String(v).trim() === '' ? '' : String(v));
  if (args.fieldLabel !== undefined && args.fieldLabel !== null) props.Label = text(args.fieldLabel);
  if (args.fieldHelpText !== undefined && args.fieldHelpText !== null) props.HelpText = text(args.fieldHelpText);
  if (args.fieldMandatory !== undefined) props.Mandatory = args.fieldMandatory ? 'Yes' : 'No';
  if (args.fieldAllowEdit !== undefined) props.AllowEdit = args.fieldAllowEdit ? 'Yes' : 'No';
  if (args.fieldAllowEditOnCreate !== undefined) props.AllowEditOnCreate = args.fieldAllowEditOnCreate ? 'Yes' : 'No';
  if (!Object.keys(props).length) {
    return { success: false, message: '❌ modify-field: nothing to change — pass fieldLabel, fieldHelpText, fieldMandatory, fieldAllowEdit or fieldAllowEditOnCreate.' };
  }
  return directXmlSetEntityExtensionFieldProps(filePath, String(args.fieldName), props);
}

/** modify-field properties written to the XML (AllowEdit / IgnoreEDTRelation / GroupPrompt / Label / HelpText when clearing), as XML property → value. */
export function xmlOnlyFieldProps(args: Args): Record<string, string> {
  const out: Record<string, string> = {};
  if (args.fieldAllowEdit !== undefined) out.AllowEdit = args.fieldAllowEdit ? 'Yes' : 'No';
  if (args.fieldAllowEditOnCreate !== undefined) out.AllowEditOnCreate = args.fieldAllowEditOnCreate ? 'Yes' : 'No';
  if (args.fieldIgnoreEdtRelation !== undefined) out.IgnoreEDTRelation = args.fieldIgnoreEdtRelation ? 'Yes' : 'No';
  // An empty string is a value here: it removes the element.
  if (args.fieldGroupPrompt !== undefined && args.fieldGroupPrompt !== null) out.GroupPrompt = String(args.fieldGroupPrompt);
  // An explicit empty string means "remove the <Label> / <HelpText> element". Non-empty values
  // go through the bridge (fieldProps.label / .helpText), so only the removal case lands here.
  if (args.fieldLabel === '') out.Label = '';
  if (args.fieldHelpText === '') out.HelpText = '';
  return out;
}

/**
 * Why fieldGroupPrompt cannot be written to this file, or null when it can. Checked before
 * anything is written: GroupPrompt is an AxTableField property, so a data entity, a view or
 * any other object is refused, and so is a field a table EXTENSION does not define itself
 * (`requireOwnField`, modify-field) — see baseFieldGroupPromptRefusal.
 */
export async function groupPromptRefusal(
  filePath: string,
  objectName: string,
  fieldName: string,
  requireOwnField: boolean,
): Promise<string | null> {
  let xml: string;
  try { xml = await fs.readFile(filePath, 'utf-8'); } catch { return null; } // the write path reports a missing file
  const root = /<(AxTableExtension|AxTable)[\s>]/.exec(xml)?.[1];
  if (!root) {
    return `❌ fieldGroupPrompt applies to table and table-extension fields only (GroupPrompt is an AxTableField property) — nothing was written.`;
  }
  if (requireOwnField && root === 'AxTableExtension') {
    const esc = fieldName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const own = new RegExp(`<AxTableField\\b[^>]*>\\s*<Name>${esc}</Name>`, 'i').test(xml);
    if (!own) return baseFieldGroupPromptRefusal(objectName, fieldName);
  }
  return null;
}

/**
 * True when a raw-text fieldGroupPrompt must NOT be turned into a label: the operation ignores the
 * parameter, or the write is going to be refused (groupPromptRefusal). The label auto-resolve runs
 * before the operation, so without this a refusal that says "nothing was written" would already
 * have created the label.
 */
export async function skipGroupPromptLabel(
  operation: string,
  filePath: string,
  objectName: string,
  args: Args,
): Promise<boolean> {
  if (typeof args.fieldGroupPrompt !== 'string') return false;
  if (operation !== 'add-field' && operation !== 'modify-field') return true;
  return (await groupPromptRefusal(filePath, objectName, String(args.fieldName ?? ''), operation === 'modify-field')) !== null;
}

/** Apply those properties; joins the bridge's message when it also changed something. */
export async function applyXmlOnlyFieldProps(
  filePath: string,
  fieldName: string,
  props: Record<string, string>,
  bridgeResult: OpResult,
  bridgeChangedSomething: boolean,
): Promise<OpResult> {
  const r = await directXmlSetTableFieldProperties(filePath, fieldName, props);
  if (!r) return bridgeResult;
  return viaXmlFallback(bridgeResult?.success && bridgeChangedSomething
    ? { success: r.success, message: `${bridgeResult.message}\n${r.message}` }
    : r);
}

/**
 * modify-field: the other field params go through the bridge; AllowEdit / IgnoreEDTRelation /
 * GroupPrompt are written to the XML afterwards (the bridge reads allowEdit but not IgnoreEDTRelation, and the
 * XML path also works without it). `bridge` is the context's bridge client.
 */
export async function modifyFieldOp(
  bridge: Parameters<typeof bridgeModifyField>[0],
  objectName: string,
  filePath: string,
  args: Args,
  symbolIndex?: unknown,
): Promise<OpResult> {
  if (args.fieldGroupPrompt !== undefined && args.fieldGroupPrompt !== null) {
    const refusal = await groupPromptRefusal(filePath, objectName, String(args.fieldName), true);
    if (refusal) return viaXmlFallback({ success: false, message: refusal });
  }
  if (args.computedFieldMethod) return entityFieldToComputed(objectName, filePath, args, symbolIndex);
  // Map the field-* params onto the bare prop keys the bridge expects.
  const fieldProps: Record<string, string> = {};
  if (args.fieldLabel) fieldProps.label = args.fieldLabel;
  if (args.fieldHelpText) fieldProps.helpText = args.fieldHelpText;
  if (args.fieldMandatory !== undefined) fieldProps.mandatory = String(args.fieldMandatory);
  if (args.fieldType) fieldProps.edt = args.fieldType;
  if (args.fieldEnumType) fieldProps.enumType = args.fieldEnumType;
  if (args.fieldStringSize) fieldProps.stringSize = String(args.fieldStringSize);
  const xmlOnly = xmlOnlyFieldProps(args);
  // Label/HelpText clearing only works on AxTable(Extension) XML. Catch non-table object types
  // early: directXmlSetTableFieldProperties returns null for them and the caller would see a
  // confusing "object not in metadata" error rather than a clear refusal.
  if (xmlOnly.Label === '' || xmlOnly.HelpText === '') {
    let xml = '';
    try { xml = await fs.readFile(filePath, 'utf-8'); } catch {}
    if (xml && !/<AxTable(?:Extension)?\b/.test(xml)) {
      const props = (['Label', 'HelpText'] as const).filter(k => xmlOnly[k] === '').join('/');
      return viaXmlFallback({ success: false, message: `❌ modify-field: clearing ${props} applies to table and table-extension fields only — nothing was written.` });
    }
  }
  const hasXmlOnly = Object.keys(xmlOnly).length > 0;
  const bridgeHasWork = Object.keys(fieldProps).length > 0;
  let result: OpResult = null;
  if (bridgeHasWork || !hasXmlOnly) {
    result = await bridgeModifyField(bridge, objectName, args.fieldName, bridgeHasWork ? fieldProps : undefined);
  }
  // Only when the bridge half was not needed or worked: else a lost change hides behind the XML success.
  if (hasXmlOnly && (!bridgeHasWork || result?.success)) {
    result = await applyXmlOnlyFieldProps(filePath, args.fieldName, xmlOnly, result, bridgeHasWork);
  }
  return result;
}

/**
 * modify-field computedFieldMethod on a data-entity: the entity's own mapped field becomes a
 * computed (unmapped) field of the source field's type, and its static method is written in
 * the same edit — sourceCode when given, else an existing method of that name, else a
 * SysComputedColumn::returnField over the field it was mapped to.
 */
async function entityFieldToComputed(objectName: string, filePath: string, args: Args, symbolIndex: unknown): Promise<OpResult> {
  const fail = (why: string): OpResult => ({ success: false, message: `❌ modify-field computedFieldMethod: ${why} — nothing was written.` });
  const method = String(args.computedFieldMethod).trim();
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(method)) return fail(`'${method}' is not a method name`);
  let xml: string;
  try { xml = (await fs.readFile(filePath, 'utf-8')).replace(/\r\n/g, '\n'); } catch { return null; }
  if (!/<AxDataEntityView[\s>]/.test(xml)) return fail('computedFieldMethod applies to a data-entity field only');
  const binding = entityMappedFieldBinding(xml, String(args.fieldName));
  if ('error' in binding) return fail(binding.error);
  // A system field is typed without its table: no lookup, which without an index walks every package.
  let type = tableFieldComputedType(null, binding.dataField);
  if (!type && binding.table) {
    type = tableFieldComputedType(await findBaseObjectXml('table', binding.table, symbolIndex).catch(() => null), binding.dataField);
  }
  if (!type) {
    return fail(
      `could not read the type of ${binding.table ?? `datasource ${binding.dataSource}`}.${binding.dataField} ` +
      `(${binding.table ? 'table XML not found or field not in it' : 'the datasource names no table'})`,
    );
  }
  if (args.fieldType) type.edt = String(args.fieldType);
  const methodExists = new RegExp(`<Method>\\s*<Name>${method}</Name>`, 'i').test(xml);
  let source: string | null = null;
  if (args.sourceCode) source = String(args.sourceCode);
  else if (!methodExists) {
    if (!binding.table) return fail(`datasource '${binding.dataSource}' names no table; pass the method as sourceCode`);
    source = returnFieldMethodSource(objectName, method, String(args.fieldName), binding as Required<typeof binding>);
  }
  const r = await directXmlMakeEntityFieldComputed(filePath, {
    fieldName: String(args.fieldName), methodName: method, type,
    source: source === null ? null : xppMethodSourceForXml(ensureXppDocComment(source)),
  });
  const ignored = ['fieldLabel', 'fieldHelpText', 'fieldMandatory', 'fieldEnumType', 'fieldStringSize', 'fieldAllowEdit', 'fieldAllowEditOnCreate', 'fieldIgnoreEdtRelation']
    .filter(k => args[k] !== undefined);
  if (r?.success && ignored.length) {
    r.message += `\n⚠️ Not applied together with computedFieldMethod: ${ignored.join(', ')}. Run modify-field again for them.`;
  }
  return r ? viaXmlFallback(r) : null;
}

/** Zod members for the parameters these operations add (spread into the modify schema). */
export const ENTITY_AND_FIELD_ZOD_PARAMS = {
  fieldAllowEdit: z.boolean().optional().describe('modify-field: false writes <AllowEdit>No</AllowEdit> (staging key fields; clears BPErrorTablePrimaryKeyEditable).'),
  fieldAllowEditOnCreate: z.boolean().optional().describe('modify-field: false writes <AllowEditOnCreate>No</AllowEditOnCreate> (staging key fields that must not be editable on create).'),
  fieldIgnoreEdtRelation: z.boolean().optional().describe('modify-field: true writes <IgnoreEDTRelation>Yes</IgnoreEDTRelation> (EDT with a relation; clears BPErrorEDTNotMigrated).'),
  joinField: z.string().optional().describe('add-data-source on a data-entity: field of the JOIN (parent) datasource the relation starts from. Required with relatedField.'),
  relatedField: z.string().optional().describe("add-data-source on a data-entity: field of the NEW datasource's table it joins to. Required with joinField."),
  computedFieldMethod: z.string().optional().describe('add-field on a view: name of a static view method; writes a computed view field (AxViewFieldComputed<Type>, ViewMethod) instead of a bound one. modify-field on a data-entity: turn the mapped field into a computed field whose ComputedFieldMethod is this static method; on add-field it makes the new unmapped field computed (add-field never generates the method: sourceCode or an existing one is required; on modify-field sourceCode, an existing method, or a generated SysComputedColumn::returnField).'),
  unmapped: z.boolean().optional().describe('add-field on a data-entity(-extension): write an UNMAPPED field (own type via fieldType/fieldBaseType/fieldEnumType, no dataField/dataSource) instead of a mapped one. Required to select an unmapped field; a bare fieldType does not.'),
  role: z.string().optional().describe('add-relation on a data-entity: <Role>, the name of the navigation property the relation adds to the RELATED entity. For an OData parent with expandable child lines, put a Composition on the CHILD entity and set role to the collection navigation property name on the parent.'),
  relatedEntityRole: z.string().optional().describe('add-relation on a data-entity: <RelatedDataEntityRole>, the navigation property name the relation adds to THIS entity (default: relationName when role is set).'),
  validate: z.boolean().optional().describe('add-relation: write <Validate>Yes|No (data-entity, table, table-extension). Not written when omitted (platform default); on an existing table relation it sets only Validate.'),
  useDefaultRoleNames: z.boolean().optional().describe('add-relation on a data-entity: write <UseDefaultRoleNames>. Default No when role / relatedEntityRole is given, else not written.'),
  dataSourceReadOnly: z.boolean().optional().describe('add-data-source on a data-entity: write IsReadOnly=Yes on the new datasource.'),
  dataSources: z.array(z.string()).optional().describe('add-query-field: several data sources of ONE query, all-or-nothing (e.g. every union branch).'),
  fieldAlias: z.string().optional().describe('add-query-field: <Name> of the new field entry; defaults to fieldName.'),
  useRelations: z.boolean().optional().describe('add-data-source on a query-extension: true writes UseRelations=Yes and no relation (instead of joinField + relatedField or relationName).'),
  dynamicFields: z.boolean().optional().describe('add-data-source on a query-extension or data-entity: false selects no fields (list them with add-query-field); default DynamicFields=Yes.'),
};
