/**
 * Parameter specs of the method operations of d365fo_file modify.
 *
 * Kept apart from the operation code on purpose: d365foFileOpSpecs.ts splices
 * these into D365FO_FILE_OP_SPECS, and that table is read by get_knowledge and
 * prepare, which must not load the write path to answer. So this file has no
 * runtime imports (tests/utils/layering.test.ts holds it to that).
 */

import type { D365FileOpSpec } from '../../../specs/d365foFileOpSpecs.js';

export const METHOD_OP_SPECS = {
  'add-method': {
    required: ['methodName', 'sourceCode'],
    optional: ['methodModifiers', 'methodReturnType', 'methodParameters', 'tags', 'tagsMode'],
    note:
      'Adds OR updates in place when the method name exists (position preserved). methodName is derived ' +
      'from the source signature when omitted. sourceCode may carry several methods at once. ' +
      'Forms: methodName="DataSource.method", "DataSource.Field.method" or "Control.method" adds that override; ' +
      'one that exists already (LineDs.init, OkButton.clicked) has its source replaced in place.',
  },
  'remove-method': {
    required: ['methodName'],
    optional: [],
    note:
      'Forms: methodName="DataSource.method" or "Control.method" removes that data source or control method ' +
      '(the last override of a control also removes its holder; a data source keeps an empty <Methods />). ' +
      'A data source FIELD method ("DS.Field.method") is refused: change it with replace-code.',
  },
  'replace-code': {
    required: ['oldCode', 'newCode'],
    optional: ['methodName'],
    note:
      'Surgical oldCode→newCode replacement — NOT sourceCode/methodCode. Preferred for rewriting a known ' +
      'method. Form control overrides: methodName="ControlName.methodName".',
  },
  'add-display-method': {
    required: ['methodName', 'sourceCode'],
    optional: ['displayMethodReturnEdt', 'tags', 'tagsMode'],
    note:
      'Display method with [SysClientCacheDataMethodAttribute]. Pass methodName + displayMethodReturnEdt ' +
      'to auto-generate a stub INSTEAD of sourceCode, or methodName + sourceCode for a custom body.',
  },
  'add-table-method': {
    required: ['methodName', 'sourceCode'],
    optional: ['tableMethodType', 'tableKeyField', 'tags', 'tagsMode'],
    note:
      'Canonical find/exist/findByRecId/validateWrite/validateDelete/initValue boilerplate. Pass ' +
      'tableMethodType (+ tableKeyField for find/exist) to auto-generate INSTEAD of methodName+sourceCode.',
  },
} satisfies Record<string, D365FileOpSpec>;
