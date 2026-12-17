/**
 * Parameter specs of the service operations of d365fo_file modify.
 *
 * No runtime imports — this file is spliced into D365FO_FILE_OP_SPECS, which
 * is read by get_knowledge and prepare without loading the write path.
 * tests/utils/layering.test.ts holds it to that constraint.
 */

import type { D365FileOpSpec } from '../../../specs/d365foFileOpSpecs.js';

export const SERVICE_OP_SPECS = {
  'add-service-operation': {
    required: ['operationName'],
    optional: ['methodName'],
    note:
      'objectType="service". Adds one <AxServiceOperation> block to <ServiceOperations>. ' +
      'The create path takes the whole service as a unit, so a service that already exists and needs ' +
      'a new operation required create(overwrite=true, xmlContent=…) — hand-authored XML. ' +
      'operationName is the <Name> of the operation; methodName is the <Method> and defaults to ' +
      'operationName; the two differ in about a third of the shipped operations, so pass it when they do. ' +
      'Idempotent on operationName (case-insensitive); the same name with another methodName is refused.',
  },
  'remove-service-operation': {
    required: ['operationName'],
    optional: [],
    note:
      'objectType="service". Removes one <AxServiceOperation> block from <ServiceOperations>. ' +
      'Identified by operationName (case-insensitive match on <Name>). A name that is not listed ' +
      'comes back with the list that is there. Removing the last one collapses ' +
      '<ServiceOperations> to <ServiceOperations />.',
  },
} satisfies Record<string, D365FileOpSpec>;
