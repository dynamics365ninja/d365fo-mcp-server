/**
 * The table operations of d365fo_file modify, in the order D365FO_FILE_OP_SPECS
 * publishes them.
 */

import type { ModifyOperation } from '../operation.js';
import { addField, modifyField, renameField, removeField, replaceAllFields, addFieldModification } from './fields.js';
import { addIndex, modifyIndex, removeIndex, addFullTextIndex, removeFullTextIndex, addTableMapping, removeTableMapping } from './indexes.js';
import { addRelation, removeRelation, addDeleteAction, removeDeleteAction } from './relations.js';
import { addFieldGroup, removeFieldGroup, removeFieldFromFieldGroup, addFieldToFieldGroup } from './fieldGroups.js';

export const TABLE_OPERATIONS: readonly ModifyOperation[] = [
  addField, modifyField, renameField, removeField, replaceAllFields,
  addIndex, modifyIndex, removeIndex, addFullTextIndex, removeFullTextIndex,
  addTableMapping, removeTableMapping,
  addRelation, removeRelation, addDeleteAction, removeDeleteAction,
  addFieldGroup, removeFieldGroup, removeFieldFromFieldGroup, addFieldToFieldGroup,
  addFieldModification,
];
