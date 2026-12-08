/**
 * Table field-group operations of d365fo_file modify: add-field-group,
 * remove-field-group, add-field-to-field-group and remove-field-from-field-group.
 *
 * Moved unchanged from the operation switch in modifyD365File.ts, which still runs
 * the shared steps before and after every operation (see ../operation.ts).
 */

import { baseObjectDefinesFieldGroup } from '../../fieldGroupRenderProbe.js';
import { bridgeAddFieldGroup, bridgeAddFieldToFieldGroup, bridgeRemoveFieldGroup } from '../../../../bridge/index.js';
import { existingElementTagsOnlyResult } from '../../tagsApply.js';
import { directXmlRemoveFieldFromFieldGroup, viaXmlFallback } from '../../directXmlWriters.js';
import { noteAutoCorrection, type ModifyBridgeResult, type ModifyOperation } from '../operation.js';
import { TABLE_OP_SPECS } from './specs.js';

export const addFieldGroup: ModifyOperation = {
  name: 'add-field-group',
  spec: TABLE_OP_SPECS['add-field-group'],
  async run({ objectName, actualFilePath, args, bridge }) {
    let bridgeResult: ModifyBridgeResult | null = null;
    // A group the table already has, re-sent with only `tags`: retag it in place (the add would be skipped).
    const tagsOnly = await existingElementTagsOnlyResult(actualFilePath, 'field-group', (args as any).fieldGroupName, args as any, ['fieldGroupFields', 'fieldGroupLabel']);
    if (tagsOnly) return { bridgeResult: viaXmlFallback(tagsOnly) };
    if ((args as any).fieldGroupName) {
      bridgeResult = await bridgeAddFieldGroup(
        bridge,
        objectName,
        (args as any).fieldGroupName,
        (args as any).fieldGroupLabel,
        (args as any).fieldGroupFields,
      );
    }
    return { bridgeResult };
  },
};

export const removeFieldGroup: ModifyOperation = {
  name: 'remove-field-group',
  spec: TABLE_OP_SPECS['remove-field-group'],
  async run({ objectName, args, bridge }) {
    let bridgeResult: ModifyBridgeResult | null = null;
    if ((args as any).fieldGroupName) {
      bridgeResult = await bridgeRemoveFieldGroup(
        bridge,
        objectName,
        (args as any).fieldGroupName,
      );
    }
    return { bridgeResult };
  },
};

export const addFieldToFieldGroup: ModifyOperation = {
  name: 'add-field-to-field-group',
  spec: TABLE_OP_SPECS['add-field-to-field-group'],
  async run({ objectType, objectName, args, bridge, symbolIndex, autoCorrect, autoCorrectNotes }) {
    let bridgeResult: ModifyBridgeResult | null = null;
    if ((args as any).fieldGroupName && args.fieldName) {
      const groupName = (args as any).fieldGroupName as string;
      const extendFlag = (args as any).extendBaseFieldGroup as boolean | undefined;
      bridgeResult = await bridgeAddFieldToFieldGroup(
        bridge,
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
            bridge,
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
    return { bridgeResult };
  },
};

export const removeFieldFromFieldGroup: ModifyOperation = {
  name: 'remove-field-from-field-group',
  spec: TABLE_OP_SPECS['remove-field-from-field-group'],
  async run({ actualFilePath, args }) {
    let bridgeResult: ModifyBridgeResult | null = null;
    // The bridge removes a whole group, never one entry — XML only. Works on a group the extension
    // owns and on a <FieldGroupExtensions> entry of a base-table group.
    if ((args as any).fieldGroupName && args.fieldName) {
      bridgeResult = viaXmlFallback(await directXmlRemoveFieldFromFieldGroup(
        actualFilePath,
        (args as any).fieldGroupName,
        args.fieldName,
      ));
    }
    return { bridgeResult };
  },
};

/** The bridge's add-field-to-field-group refusal that names extendBaseFieldGroup as its fix. */
function isBaseFieldGroupMissError(message: string | undefined): boolean {
  if (!message) return false;
  return /field group .* not found on table-extension/i.test(message)
    && /extendBaseFieldGroup=true/i.test(message);
}
