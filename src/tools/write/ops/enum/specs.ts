/**
 * Parameter specs of the enum operations of d365fo_file modify.
 *
 * Kept apart from the operation code on purpose: d365foFileOpSpecs.ts splices
 * these into D365FO_FILE_OP_SPECS, and that table is read by get_knowledge and
 * prepare, which must not load the write path to answer. So this file has no
 * runtime imports (tests/utils/layering.test.ts holds it to that).
 */

import type { D365FileOpSpec } from '../../../specs/d365foFileOpSpecs.js';

export const ENUM_OP_SPECS = {
  'add-enum-value': {
    required: ['enumValueName'],
    optional: ['enumValueLabel', 'enumValueHelpText', 'enumValueInt', 'enumValueCountryRegionCodes', 'tags', 'tagsMode'],
  },
  'modify-enum-value': {
    required: ['enumValueName'],
    optional: ['enumValueNewName', 'enumValueLabel', 'enumValueInt', 'tags', 'tagsMode'],
    mutationOneOf: ['enumValueNewName', 'enumValueLabel', 'enumValueInt', 'tags'],
  },
  'remove-enum-value': { required: ['enumValueName'], optional: [] },
} satisfies Record<string, D365FileOpSpec>;
