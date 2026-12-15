/**
 * Helpers of add-field that sit beside fields.ts to keep each module of the operation registry small:
 * the fieldGroupPrompt step after the bridge's AddField, and the computed field of a view.
 */

import { resolveEdtBaseType } from '../../../smart/generateSmartTable.js';
import { normalizeFieldBaseType } from '../../../../utils/axFieldTypes.js';
import { xppMethodSourceForXml } from '../../../../utils/xppFormat.js';
import { ensureXppDocComment } from '../../../../utils/xppDocGen.js';
import { directXmlAddViewComputedField, directXmlSetTableFieldProperties, viaXmlFallback } from '../../directXmlWriters.js';
import type { ModifyBridgeResult } from '../operation.js';

/**
 * add-field fieldGroupPrompt, after the bridge added the field. Not on a skip: the field was
 * already there, and add-field does not change an existing field (modify-field does). When the
 * GroupPrompt cannot be written the field still exists, and the message says so, so the caller
 * does not add it a second time.
 */
export async function applyAddFieldGroupPrompt(
  bridgeResult: ModifyBridgeResult | null,
  filePath: string,
  fieldName: string | undefined,
  groupPrompt: string,
): Promise<ModifyBridgeResult | null> {
  if (!groupPrompt || !fieldName || !bridgeResult?.success) return bridgeResult;
  if (bridgeResult.skipped) {
    return {
      ...bridgeResult,
      message: `${bridgeResult.message}\n⚠️ fieldGroupPrompt NOT applied: the field already exists and add-field leaves it ` +
        `unchanged — use operation="modify-field", fieldGroupPrompt="${groupPrompt}".`,
    };
  }
  const r = await directXmlSetTableFieldProperties(filePath, fieldName, { GroupPrompt: groupPrompt });
  if (r?.success) return { ...bridgeResult, message: `${bridgeResult.message}\n${r.message}` };
  const why = r ? r.message.replace(/^❌ modify-field: /, '').replace(/ — nothing was written\.$/, '') : 'the file is not a table XML';
  return viaXmlFallback({
    success: false,
    message: `Field '${fieldName}' WAS added (${bridgeResult.message}), but its GroupPrompt could not be written: ${why}.\n` +
      `Do NOT repeat add-field — set it with operation="modify-field", fieldGroupPrompt="${groupPrompt}".`,
  });
}

/** add-field on a view with computedFieldMethod: one AxViewFieldComputed<Type>, or the reason it is refused. */
export async function addViewComputedField(
  filePath: string,
  args: any,
  computedMethod: string,
  hasBinding: boolean,
  symbolIndex: unknown,
): Promise<{ bridgeResult: ModifyBridgeResult | null } | { content: Array<{ type: 'text'; text: string }>; isError: true }> {
  if (hasBinding) {
    return {
      content: [{ type: 'text', text: `❌ add-field on a view: computedFieldMethod cannot be combined with dataField/dataSource (a bound field) — nothing was written.` }],
      isError: true,
    };
  }
  let db: any;
  try { db = (symbolIndex as any)?.getReadDb?.(); } catch { db = undefined; }
  const sourceCode = (args.sourceCode ?? args.methodCode) as string | undefined;
  const bridgeResult = viaXmlFallback(await directXmlAddViewComputedField(filePath, {
    name: args.fieldName,
    method: computedMethod,
    edt: args.fieldType ? String(args.fieldType) : undefined,
    baseType: args.fieldBaseType,
    enumType: args.fieldEnumType,
    label: args.fieldLabel,
    helpText: args.fieldHelpText,
    stringSize: args.fieldStringSize,
  }, {
    methodSource: sourceCode ? xppMethodSourceForXml(ensureXppDocComment(String(sourceCode))) : null,
    resolveEdtBase: (edt: string) => { try { return normalizeFieldBaseType(resolveEdtBaseType(edt, db)); } catch { return undefined; } },
  }));
  return { bridgeResult };
}
