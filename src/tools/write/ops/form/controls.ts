/**
 * Form control operations of d365fo_file modify: add-control, rename-control,
 * remove-control, move-control and wrap-controls.
 *
 * Moved unchanged from the operation switch in modifyD365File.ts, which still runs
 * the shared steps before and after every operation (see ../operation.ts),
 * including the parentControl resolution and the data-group gate of add-control.
 */

import { fitAddedGridColumnFor } from '../../../../utils/gridColumnDisplayHeight.js';
import { bridgeAddFormControl, pickAddControlType } from '../../referenceGroupControl.js';
import { resolveChildControlTypes } from '../../addControlChildren.js';
import { formStructureOp } from '../../formStructureOps.js';
import { resolveControlTypeForField } from '../../fieldControlType.js';
import { addBaseFormControl, directXmlAddControl, directXmlRemoveControl, directXmlRenameControl, viaXmlFallback } from '../../directXmlWriters.js';
import type { ModifyBridgeResult, ModifyOperation } from '../operation.js';
import { FORM_OP_SPECS } from './specs.js';

export const addControl: ModifyOperation = {
  name: 'add-control',
  spec: FORM_OP_SPECS['add-control'],
  async run({ objectType, objectName, actualFilePath, args, bridge, symbolIndex }) {
    let bridgeResult: ModifyBridgeResult | null = null;
    let note = '';
    if ((args as any).controlName && (args as any).parentControl) {
      // A surrogate foreign key gets the designer's reference group (referenceGroupControl.ts).
      const { controlType: resolvedControlType, note: controlTypeNote } = await pickAddControlType(
        args as any, objectType, objectName, actualFilePath, symbolIndex,
        (args as any).controlType
          ?? resolveControlTypeForField((args as any).controlDataSource, (args as any).controlDataField, symbolIndex?.getReadDb?.())
          ?? 'String');
      note += controlTypeNote;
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
          bridge, actualFilePath, objectName, args as any, resolvedControlType));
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
      if (bridgeResult?.success) note += await fitAddedGridColumnFor(actualFilePath, args as any, resolvedControlType, objectName, symbolIndex);
    }
    return { bridgeResult, note };
  },
};

export const renameControl: ModifyOperation = {
  name: 'rename-control',
  spec: FORM_OP_SPECS['rename-control'],
  async run({ objectType, actualFilePath, args }) {
    let bridgeResult: ModifyBridgeResult | null = null;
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
    return { bridgeResult };
  },
};

export const removeControl: ModifyOperation = {
  name: 'remove-control',
  spec: FORM_OP_SPECS['remove-control'],
  async run({ actualFilePath, args }) {
    let bridgeResult: ModifyBridgeResult | null = null;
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
    return { bridgeResult };
  },
};

function formStructureOperation(name: 'move-control' | 'wrap-controls'): ModifyOperation {
  return {
    name,
    spec: FORM_OP_SPECS[name],
    async run({ operation, objectType, actualFilePath, args }) {
      return { bridgeResult: await formStructureOp(operation, objectType, actualFilePath, args as any) };
    },
  };
}

export const moveControl = formStructureOperation('move-control');
export const wrapControls = formStructureOperation('wrap-controls');
