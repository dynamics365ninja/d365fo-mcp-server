/**
 * Shared object-reader dispatch registry.
 *
 * Maps an objectType discriminator → the underlying get_*_info handler, its tool
 * name, and an args builder. Single source of truth for get_object_info, in both
 * its single-object form ({objectType, name} with type-specific options
 * passthrough) and its plural form ({objects:[…]} fanned out in parallel).
 *
 * The handler functions live in their own files and stay there — consolidating
 * the MCP *surface* into get_object_info does not delete the handlers.
 */

import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import type { XppServerContext } from '../../types/context.js';
import { isNotFoundResultText, buildNotFoundGuidance } from '../../utils/metadataResolver.js';
import { classInfoTool } from './classInfo.js';
import { tableInfoTool } from './tableInfo.js';
import { getFormInfoTool } from './formInfo.js';
import { getQueryInfoTool } from './queryInfo.js';
import { getViewInfoTool } from './viewInfo.js';
import { getEnumInfoTool } from './enumInfo.js';
import { getEdtInfoTool } from './edtInfo.js';
import { getReportInfoTool } from './reportInfo.js';
import { dataEntityInfoTool } from './dataEntityInfo.js';
import { menuItemInfoTool } from './menuItemInfo.js';
import { getServiceInfoTool } from './serviceInfo.js';
import { getMapInfoTool } from './mapInfo.js';
import { getConfigKeyInfoTool } from './configKeyInfo.js';
import { getSecurityPolicyInfoTool } from './securityPolicyInfo.js';
import { getSecurityPrivilegeInfoTool } from './securityPrivilegeInfo.js';
import { getIgnoreDiagnosticListInfoTool } from './ignoreDiagnosticListInfo.js';
import { getMacroInfoTool } from './macroInfo.js';
import { menuExtensionInfoTool, menuInfoTool } from './menuInfo.js';
import { modelInfoTool } from './modelInfo.js';
import {
  tileInfoTool, kpiInfoTool, cueInfoTool, aggregateInfoTool, skillInfoTool, serviceGroupInfoTool, businessEventInfoTool,
  queryExtensionInfoTool, viewExtensionInfoTool, menuItemExtensionInfoTool,
} from './aotObjectInfo.js';
import { workflowInfoTool } from './workflowProviders.js';
import { tableExtensionInfoTool, formExtensionInfoTool, enumExtensionInfoTool, edtExtensionInfoTool, dataEntityExtensionInfoTool, classExtensionInfoTool } from './tableExtensionInfo.js';

export type InfoTool = (request: CallToolRequest, context: XppServerContext) => Promise<any>;

/**
 * Append actionable "use search / update_symbol_index, don't grep the disk" guidance
 * to a reader result that failed to resolve the object. Applied on every
 * get_object_info lookup (single or plural) so every reader benefits from a
 * single choke point.
 *
 * No-op unless the result is an error whose text reads like a not-found (so genuine
 * operation errors aren't masked), and skipped when a type-mismatch hint or our own
 * guidance is already present (keeps it idempotent and avoids double guidance).
 */
export function withNotFoundGuidance(result: any, name: string, objectType: string): any {
  if (!result?.isError) return result;
  const text: string | undefined = result.content?.[0]?.text;
  if (!isNotFoundResultText(text)) return result;
  if (/Type Mismatch/i.test(text!) || /Resolve `.*` .* with the right tool/.test(text!)) return result;
  return {
    ...result,
    content: [{ type: 'text', text: text + buildNotFoundGuidance(name, objectType) }],
  };
}

export interface ReaderDispatch {
  tool: InfoTool;
  toolName: string;
  /** Build the underlying handler args from the object name + optional type-specific options. */
  buildArgs: (name: string, options?: Record<string, unknown>) => Record<string, unknown>;
}

/** name + spread options; unknown option keys are stripped by each handler's zod schema. */
const byName = (key: string): ReaderDispatch['buildArgs'] =>
  (name, options) => ({ [key]: name, ...(options ?? {}) });

/**
 * Like byName, but for extension lookups: accepts either the base object name or
 * a full extension name and passes only the base name (dot suffix stripped) under `key`.
 */
const byBaseName = (key: string): ReaderDispatch['buildArgs'] =>
  (name, options) => ({ [key]: name.includes('.') ? name.split('.')[0] : name, ...(options ?? {}) });

export const READER_DISPATCH: Record<string, ReaderDispatch> = {
  'class':              { tool: classInfoTool,            toolName: 'get_class_info',             buildArgs: byName('className') },
  'table':              { tool: tableInfoTool,            toolName: 'get_table_info',             buildArgs: byName('tableName') },
  'form':               { tool: getFormInfoTool,          toolName: 'get_form_info',              buildArgs: byName('formName') },
  'query':              { tool: getQueryInfoTool,         toolName: 'get_query_info',             buildArgs: byName('queryName') },
  'view':               { tool: getViewInfoTool,          toolName: 'get_view_info',              buildArgs: byName('viewName') },
  'enum':               { tool: getEnumInfoTool,          toolName: 'get_enum_info',              buildArgs: byName('enumName') },
  'edt':                { tool: getEdtInfoTool,           toolName: 'get_edt_info',               buildArgs: byName('edtName') },
  'report':             { tool: getReportInfoTool,        toolName: 'get_report_info',            buildArgs: byName('reportName') },
  'data-entity':        { tool: dataEntityInfoTool,       toolName: 'get_data_entity_info',       buildArgs: byName('entityName') },
  'menu-item':          { tool: menuItemInfoTool,         toolName: 'get_menu_item_info',         buildArgs: byName('name') },
  'menu':               { tool: menuInfoTool,             toolName: 'get_menu_info',              buildArgs: byName('name') },
  'service':            { tool: getServiceInfoTool,       toolName: 'get_service_info',           buildArgs: byName('serviceName') },
  'map':                { tool: getMapInfoTool,           toolName: 'get_map_info',               buildArgs: byName('mapName') },
  'config-key':         { tool: getConfigKeyInfoTool,     toolName: 'get_config_key_info',        buildArgs: byName('name') },
  'security-policy':    { tool: getSecurityPolicyInfoTool,     toolName: 'get_security_policy_info',    buildArgs: byName('policyName') },
  'security-privilege': { tool: getSecurityPrivilegeInfoTool, toolName: 'get_security_privilege_info', buildArgs: byName('privilegeName') },
  'macro':              { tool: getMacroInfoTool,         toolName: 'get_macro_info',             buildArgs: byName('macroName') },
  // BP suppression list: read from the file on disk (options.path / options.moniker filter).
  'ignore-diagnostic-list': { tool: getIgnoreDiagnosticListInfoTool, toolName: 'get_ignore_diagnostic_list_info', buildArgs: byName('name') },
  // Not an AOT object: read from the descriptors on disk. name="*" lists every custom model.
  'model':              { tool: modelInfoTool,            toolName: 'get_model_info',             buildArgs: byName('modelName') },
  'table-extension':         { tool: tableExtensionInfoTool,       toolName: 'get_table_extension_info',        buildArgs: byBaseName('tableName') },
  'form-extension':          { tool: formExtensionInfoTool,        toolName: 'get_form_extension_info',         buildArgs: byBaseName('baseName') },
  'enum-extension':          { tool: enumExtensionInfoTool,        toolName: 'get_enum_extension_info',         buildArgs: byBaseName('baseName') },
  'edt-extension':           { tool: edtExtensionInfoTool,         toolName: 'get_edt_extension_info',          buildArgs: byBaseName('baseName') },
  'data-entity-extension':   { tool: dataEntityExtensionInfoTool,  toolName: 'get_data_entity_extension_info',  buildArgs: byBaseName('baseName') },
  'class-extension':         { tool: classExtensionInfoTool,       toolName: 'get_class_extension_info',         buildArgs: byBaseName('baseName') },
  // Not byBaseName: a full extension name shows that one extension, a base name all of them.
  'menu-extension':          { tool: menuExtensionInfoTool,        toolName: 'get_menu_extension_info',         buildArgs: byName('name') },
  // Read from the XML (index, stored copy or package folders): see aotObjectInfo.ts.
  // A full extension name shows that one extension, a base name all of them.
  'query-extension':         { tool: queryExtensionInfoTool,       toolName: 'get_query_extension_info',        buildArgs: byName('name') },
  'view-extension':          { tool: viewExtensionInfoTool,        toolName: 'get_view_extension_info',         buildArgs: byName('name') },
  'menu-item-extension':     { tool: menuItemExtensionInfoTool,    toolName: 'get_menu_item_extension_info',    buildArgs: byName('name') },
  // Category, type (AxWorkflowTemplate), approval, task, automated task or provider: found by name.
  'workflow':           { tool: workflowInfoTool,         toolName: 'get_workflow_info',          buildArgs: byName('name') },
  'tile':               { tool: tileInfoTool,             toolName: 'get_tile_info',              buildArgs: byName('name') },
  'kpi':                { tool: kpiInfoTool,              toolName: 'get_kpi_info',               buildArgs: byName('name') },
  // A cue or a cue group; an aggregate measurement, dimension or data entity: found by name.
  'cue':                { tool: cueInfoTool,              toolName: 'get_cue_info',               buildArgs: byName('name') },
  'aggregate':          { tool: aggregateInfoTool,        toolName: 'get_aggregate_info',         buildArgs: byName('name') },
  'skill':              { tool: skillInfoTool,            toolName: 'get_skill_info',             buildArgs: byName('name') },
  'service-group':      { tool: serviceGroupInfoTool,     toolName: 'get_service_group_info',     buildArgs: byName('name') },
  // A class with [BusinessEvents] / extending BusinessEventsBase, and its contract's payload.
  'business-event':     { tool: businessEventInfoTool,    toolName: 'get_business_event_info',    buildArgs: byName('name') },
};

/** Homogeneous "object by name → structure" types exposed by get_object_info. */
export { OBJECT_INFO_TYPES } from './objectInfoTypes.js';
