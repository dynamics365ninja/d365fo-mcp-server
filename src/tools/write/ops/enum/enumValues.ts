/**
 * Enum value operations of d365fo_file modify: add-enum-value,
 * modify-enum-value and remove-enum-value (on an enum and an enum extension).
 *
 * Moved unchanged from the operation switch in modifyD365File.ts, which still runs
 * the shared steps before and after every operation (see ../operation.ts).
 */

import { bridgeAddEnumValue, bridgeModifyEnumValue, bridgeRemoveEnumValue } from '../../../../bridge/index.js';
import { assertEnumValueNotReserved, nextEnumValue } from '../../../../utils/axEnumProperties.js';
import { tagsOnlyResult } from '../../tagsApply.js';
import { readForMatching } from '../fileText.js';
import type { ModifyBridgeResult, ModifyOperation } from '../operation.js';
import { ENUM_OP_SPECS } from './specs.js';

export const addEnumValue: ModifyOperation = {
  name: 'add-enum-value',
  spec: ENUM_OP_SPECS['add-enum-value'],
  async run({ objectType, objectName, actualFilePath, args, bridge }) {
    let bridgeResult: ModifyBridgeResult | null = null;
    if ((args as any).enumValueName !== undefined) {
      assertEnumValueNotReserved((args as any).enumValueInt, objectName, (args as any).enumValueName);
      bridgeResult = await bridgeAddEnumValue(
        bridge,
        objectName,
        (args as any).enumValueName,
        (args as any).enumValueInt ?? (objectType === 'enum' ? nextEnumValue(await readForMatching(actualFilePath)) : 0),
        (args as any).enumValueLabel,
        (args as any).enumValueCountryRegionCodes,
      );
    }
    return { bridgeResult };
  },
};

export const modifyEnumValue: ModifyOperation = {
  name: 'modify-enum-value',
  spec: ENUM_OP_SPECS['modify-enum-value'],
  async run({ operation, objectName, actualFilePath, args, bridge }) {
    let bridgeResult: ModifyBridgeResult | null = null;
    if ((args as any).enumValueName) {
      assertEnumValueNotReserved((args as any).enumValueInt, objectName, (args as any).enumValueName);
      const evProps: Record<string, string> = {};
      if ((args as any).enumValueNewName) evProps.name = (args as any).enumValueNewName;
      if ((args as any).enumValueLabel) evProps.label = (args as any).enumValueLabel;
      if ((args as any).enumValueInt !== undefined) evProps.value = String((args as any).enumValueInt);
      bridgeResult = (await tagsOnlyResult(actualFilePath, operation, args as any)) ?? await bridgeModifyEnumValue(
        bridge,
        objectName,
        (args as any).enumValueName,
        Object.keys(evProps).length > 0 ? evProps : undefined,
      );
    }
    return { bridgeResult };
  },
};

export const removeEnumValue: ModifyOperation = {
  name: 'remove-enum-value',
  spec: ENUM_OP_SPECS['remove-enum-value'],
  async run({ objectName, args, bridge }) {
    let bridgeResult: ModifyBridgeResult | null = null;
    if ((args as any).enumValueName) {
      bridgeResult = await bridgeRemoveEnumValue(
        bridge,
        objectName,
        (args as any).enumValueName,
      );
    }
    return { bridgeResult };
  },
};
