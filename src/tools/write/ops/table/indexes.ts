/**
 * Table index and map operations of d365fo_file modify: add-index, remove-index,
 * add-full-text-index, remove-full-text-index, add-table-mapping and remove-table-mapping.
 *
 * Moved unchanged from the operation switch in modifyD365File.ts, which still runs
 * the shared steps before and after every operation (see ../operation.ts).
 */

import * as fs from 'fs/promises';
import { z } from 'zod';
import { bridgeAddFullTextIndex, bridgeAddIndex, bridgeAddTableMapping, bridgeRemoveFullTextIndex, bridgeRemoveIndex, bridgeRemoveTableMapping } from '../../../../bridge/index.js';
import { coerceNoYesFlag, directXmlAddIndex, directXmlClearRemovedIndexRoles, directXmlModifyIndex, directXmlSetIndexFields, directXmlSetIndexValidTimeState, viaXmlFallback } from '../../directXmlWriters.js';
import { findIndexBlock, type IndexFieldSpec, readIndexFields } from '../../../../utils/tableIndexFieldsXml.js';
import { type IndexProperty, readIndexProperty } from '../../../xml/tableIndexProperties.js';
import type { ModifyBridgeResult, ModifyOperation } from '../operation.js';
import { hasTagsToWrite } from '../../tagsApply.js';
import { TABLE_OP_SPECS } from './specs.js';

/** One entry of add-index's indexFields (the Zod argument schema of d365fo_file modify). */
export const INDEX_FIELD_SCHEMA = z.object({
  fieldName: z.string(),
  direction: z.enum(['Asc', 'Desc']).optional(),
  // true / "Yes": a covering column (IncludedColumn=Yes), stored in the index, not part of its key.
  includedColumn: z.union([z.boolean(), z.string()]).optional(),
});

/**
 * Whether the table's XML already holds index `name` with this definition: 'same' (fields in order,
 * and AllowDuplicates / AlternateKey when the caller sent them), 'different', or 'absent'.
 *
 * With `included` (one IncludedColumn flag per entry of `fields`, passed when the caller set
 * includedColumn on any field) the key fields are compared in order and the included columns as
 * a set: 'included-differs' means the same key fields and flags but other included columns, which
 * add-index rewrites in place.
 */
export function existingIndexMatch(
  xml: string,
  name: string,
  fields: string[] | undefined,
  allowDuplicates: boolean | undefined,
  alternateKey: boolean | undefined,
  included?: boolean[],
): 'absent' | 'same' | 'included-differs' | 'different' {
  const block = findIndexBlock(xml, name)?.block;
  if (!block) return 'absent';
  const have = readIndexFields(block).map(f => ({ ...f, fieldName: f.fieldName.toLowerCase() }));
  const flag = (tag: string) => new RegExp(`<${tag}>\\s*Yes\\s*</${tag}>`, 'i').test(block);
  if (allowDuplicates !== undefined && allowDuplicates !== flag('AllowDuplicates')) return 'different';
  if (alternateKey !== undefined && alternateKey !== flag('AlternateKey')) return 'different';
  if (!fields) return 'same';
  const want = fields.map((f, i) => ({ fieldName: f.toLowerCase(), includedColumn: included?.[i] === true }));
  if (!included) {
    return want.map(f => f.fieldName).join('|') === have.map(f => f.fieldName).join('|') ? 'same' : 'different';
  }
  const keys = (l: typeof want) => l.filter(f => !f.includedColumn).map(f => f.fieldName).join('|');
  const inc = (l: typeof want) => l.filter(f => f.includedColumn).map(f => f.fieldName).sort().join('|');
  if (keys(want) !== keys(have)) return 'different';
  return inc(want) === inc(have) ? 'same' : 'included-differs';
}

/**
 * indexFields as [{fieldName, includedColumn}] (the flag only where the caller sent it). A bare
 * string is a field name: the bridge takes a flat string[] and normalizeModifyArgs reshapes only
 * when autoCorrect is on.
 */
export function indexFieldSpecs(raw: unknown): { fieldName: string; includedColumn: boolean | undefined }[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  return raw
    .map((f: any) => (typeof f === 'string'
      ? { fieldName: f, includedColumn: undefined }
      : { fieldName: f?.fieldName, includedColumn: coerceNoYesFlag(f?.includedColumn) }))
    .filter((f): f is { fieldName: string; includedColumn: boolean | undefined } => typeof f.fieldName === 'string' && f.fieldName !== '');
}

const INDEX_FLAG_PARAMS = ['indexAllowDuplicates', 'indexAlternateKey', 'indexEnabled', 'indexValidTimeStateKey'] as const;

/**
 * The index parameters whose value cannot be written, checked before the first write: the index is
 * added first and its other properties stamped afterwards, so a value refused later would already
 * have left an index behind, and an unreadable flag would silently mean "default".
 */
export function indexParamRefusal(args: Record<string, unknown>): string | undefined {
  const problems: string[] = INDEX_FLAG_PARAMS
    .filter(p => args[p] !== undefined && coerceNoYesFlag(args[p]) === undefined)
    .map(p => `${p} must be true/false (or "Yes"/"No"), got "${args[p]}"`);
  const mode = args.indexValidTimeStateMode;
  if (mode !== undefined && mode !== 'Gap' && mode !== 'NoGap') {
    problems.push(`indexValidTimeStateMode must be "Gap" or "NoGap", got "${mode}"`);
  }
  for (const f of Array.isArray(args.indexFields) ? args.indexFields : []) {
    if (f?.includedColumn !== undefined && coerceNoYesFlag(f.includedColumn) === undefined) {
      problems.push(`includedColumn of '${f.fieldName}' must be true/false (or "Yes"/"No"), got "${f.includedColumn}"`);
    }
    if (f?.direction === 'Desc') {
      problems.push(`direction "Desc" on '${f.fieldName}' cannot be written: an AxTableIndexField has no sort direction, every index key is ascending. Sort with "order by … desc" in the select, or omit direction`);
    }
  }
  return problems.length ? `❌ ${problems.join('; ')}. Nothing was written.` : undefined;
}

/** Names the properties asked for that the existing index does not have: add-index never changes them. */
function unappliedNote(xml: string, args: Record<string, unknown>): string {
  const block = findIndexBlock(xml, String(args.indexName))?.block;
  if (!block) return '';
  const wanted: Array<[string, IndexProperty, string | undefined]> = [
    ...(Object.entries({
      indexAllowDuplicates: 'AllowDuplicates', indexAlternateKey: 'AlternateKey',
      indexEnabled: 'Enabled', indexValidTimeStateKey: 'ValidTimeStateKey',
    } as const).map(([param, property]): [string, IndexProperty, string | undefined] => {
      const flag = coerceNoYesFlag(args[param]);
      return [param, property, flag === undefined ? undefined : flag ? 'Yes' : 'No'];
    })),
    ['indexValidTimeStateMode', 'ValidTimeStateMode', args.indexValidTimeStateMode as string | undefined],
  ];
  const unapplied = wanted.filter(([, property, value]) => value !== undefined && readIndexProperty(block, property) !== value);
  return unapplied.length
    ? `\n⚠️ Not applied: ${unapplied.map(([param]) => param).join(', ')}. Set them on the existing index with operation="modify-index", which keeps its fields and the table's references to it.`
    : '';
}

export const addIndex: ModifyOperation = {
  name: 'add-index',
  spec: TABLE_OP_SPECS['add-index'],
  refuse: indexParamRefusal,
  async run({ objectName, actualFilePath, args, bridge }) {
    let bridgeResult: ModifyBridgeResult | null = null;
    if ((args as any).indexName) {
      // indexFields is documented (Zod + MCP schema) as [{ fieldName, direction? }],
      // but the bridge's addIndex expects a flat string[] of field names. Map the
      // objects to their fieldName here — passing the objects straight through makes
      // the C# side deserialize [{fieldName:…}] into List<string>, which throws and
      // surfaces as a null bridge result (misreported as "could not resolve table").
      const specs = indexFieldSpecs((args as any).indexFields);
      const indexFieldNames: string[] | undefined = specs?.map(f => f.fieldName);
      // IncludedColumn flags only when the caller set one: without any, the field list is compared
      // and written exactly as before (an index's existing included columns are not touched).
      const included = specs?.some(f => f.includedColumn !== undefined) ? specs.map(f => f.includedColumn === true) : undefined;
      const withFlags = (): IndexFieldSpec[] => (specs ?? []).map((f, i) => ({ fieldName: f.fieldName, includedColumn: included?.[i] === true }));
      if (included?.every(Boolean)) {
        return { bridgeResult: { success: false, message: `❌ Index '${(args as any).indexName}' would have only included columns. An index needs at least one key field (includedColumn omitted or false); included columns are stored alongside the keys, not sorted on. Nothing was written.` } };
      }
      // indexAllowDuplicates / indexAlternateKey are booleans on the wire, but
      // the AxTable XML value is No/Yes — callers naturally pass the STRING and
      // used to get a bare "expected boolean" rejection (#27). Accept both.
      const allowDuplicates = coerceNoYesFlag((args as any).indexAllowDuplicates);
      const alternateKey = coerceNoYesFlag((args as any).indexAlternateKey);
      if (hasTagsToWrite((args as any).tags) || included) {
        const xml = (await fs.readFile(actualFilePath, 'utf-8')).replace(/^﻿/, '');
        const match = existingIndexMatch(xml, (args as any).indexName, indexFieldNames, allowDuplicates, alternateKey, included);
        // The index already exists with this very definition and `tags` is given: retag it in place
        // (the bridge would skip the add by name alone, so the tags would never be written).
        if (match === 'same' && hasTagsToWrite((args as any).tags)) {
          return { bridgeResult: viaXmlFallback({ success: true, message: `index '${(args as any).indexName}' already exists with this definition; only its tags are updated, nothing else changes.${unappliedNote(xml, args as any)}` }) };
        }
        // Same key fields, other included columns: rewrite its <Fields> in place. remove-index +
        // add-index would clear the table's PrimaryIndex / ClusteredIndex / ReplacementKey
        // references to it and move it to the end of <Indexes>.
        if (match === 'included-differs') {
          const r = await directXmlSetIndexFields(actualFilePath, (args as any).indexName, withFlags());
          if (!r) return { bridgeResult: null };
          return {
            bridgeResult: r.success
              ? viaXmlFallback({ success: true, message: `${r.message} Updated in place: its other properties, its position and the table's index references are unchanged.${unappliedNote(xml, args as any)}` })
              : { success: false, message: `❌ ${r.message} Nothing was written.` },
          };
        }
      }
      bridgeResult = await bridgeAddIndex(
        bridge,
        objectName,
        (args as any).indexName,
        indexFieldNames,
        allowDuplicates,
        alternateKey,
      );
      // Fallback: the bridge's AddIndex resolves the table via
      // _provider.Tables.Read, whose metadata roots are fixed at startup, so a
      // table CREATED THIS SESSION reports "Table '<name>' not found" — even
      // after update_symbol_index and even when an explicit filePath was
      // supplied (see corpus L2-error-handling-infolog / L3-workflow-document-
      // submit). Rather than push the agent into the forbidden whole-file
      // overwrite (which also drops allowDuplicates/alternateKey — #35), write
      // the index straight into the on-disk XML.
      if (!bridgeResult || !bridgeResult.success) {
        const xmlFallbackResult = await directXmlAddIndex(
          actualFilePath,
          (args as any).indexName,
          indexFieldNames,
          allowDuplicates,
          alternateKey,
        );
        if (xmlFallbackResult) bridgeResult = viaXmlFallback(xmlFallbackResult);
      }
      // IncludedColumn is unknown to the bridge's AddIndex (and to the fallback's element shape):
      // stamp it onto the index just written. Key fields first, then the included columns.
      if (bridgeResult?.success && !bridgeResult.skipped && included?.some(Boolean)) {
        const incResult = await directXmlSetIndexFields(actualFilePath, (args as any).indexName, withFlags());
        if (incResult) {
          bridgeResult = incResult.success
            ? { ...bridgeResult, message: `${bridgeResult.message}\n${incResult.message}` }
            : { success: false, message: `${bridgeResult.message}\n❌ ${incResult.message}` };
        }
      }
      // The add is skipped by name, so a property beyond the fields never reaches the index.
      if (bridgeResult?.success && bridgeResult.skipped) {
        bridgeResult = { ...bridgeResult, message: bridgeResult.message + unappliedNote(await fs.readFile(actualFilePath, 'utf-8'), args as any) };
      }
      if (bridgeResult?.success && !bridgeResult.skipped && coerceNoYesFlag((args as any).indexEnabled) === false) {
        const off = await directXmlModifyIndex(actualFilePath, (args as any).indexName, undefined, undefined, { enabled: false });
        bridgeResult = off?.success
          ? { ...bridgeResult, message: `${bridgeResult.message}\n${off.message}` }
          : { success: false, message: `${bridgeResult.message}\n❌ The index was added, but Enabled=No was not written: ${off?.message ?? 'the file is not a table'}` };
      }
      // Valid-time-state key/mode live outside what the bridge's AddIndex knows —
      // stamp them into the on-disk XML once the index exists (either path, not a skip).
      if (bridgeResult?.success && !bridgeResult.skipped) {
        const vtsResult = await directXmlSetIndexValidTimeState(
          actualFilePath,
          (args as any).indexName,
          coerceNoYesFlag((args as any).indexValidTimeStateKey),
          (args as any).indexValidTimeStateMode,
        );
        if (vtsResult) {
          bridgeResult = vtsResult.success
            ? { ...bridgeResult, message: `${bridgeResult.message}\n${vtsResult.message}` }
            : { success: false, message: `${bridgeResult.message}\n❌ ${vtsResult.message}` };
        }
      }
    }
    return { bridgeResult };
  },
};

export const removeIndex: ModifyOperation = {
  name: 'remove-index',
  spec: TABLE_OP_SPECS['remove-index'],
  async run({ objectName, actualFilePath, args, bridge }) {
    let bridgeResult: ModifyBridgeResult | null = null;
    if ((args as any).indexName) {
      bridgeResult = await bridgeRemoveIndex(
        bridge,
        objectName,
        (args as any).indexName,
      );
      if (bridgeResult?.success && !bridgeResult.skipped) {
        const roles = await directXmlClearRemovedIndexRoles(actualFilePath, (args as any).indexName);
        if (roles) bridgeResult = { ...bridgeResult, message: `${bridgeResult.message}
${roles.message}` };
      }
    }
    return { bridgeResult };
  },
};

export const modifyIndex: ModifyOperation = {
  name: 'modify-index',
  spec: TABLE_OP_SPECS['modify-index'],
  refuse: indexParamRefusal,
  async run({ objectName, actualFilePath, args }) {
    if (!(args as any).indexName) return { bridgeResult: { success: false, message: '❌ modify-index: indexName is required.' } };
    const allowDuplicates = coerceNoYesFlag((args as any).indexAllowDuplicates);
    const alternateKey = coerceNoYesFlag((args as any).indexAlternateKey);
    const result = await directXmlModifyIndex(
      actualFilePath,
      (args as any).indexName,
      allowDuplicates,
      alternateKey,
      {
        enabled: coerceNoYesFlag((args as any).indexEnabled),
        validTimeStateKey: coerceNoYesFlag((args as any).indexValidTimeStateKey),
        validTimeStateMode: (args as any).indexValidTimeStateMode,
      },
    );
    if (!result) {
      return {
        bridgeResult: {
          success: false,
          message: `❌ modify-index: '${objectName}' is not a table or table-extension — nothing was written.`,
        },
      };
    }
    return { bridgeResult: viaXmlFallback(result) };
  },
};

export const addFullTextIndex: ModifyOperation = {
  name: 'add-full-text-index',
  spec: TABLE_OP_SPECS['add-full-text-index'],
  async run({ objectName, args, bridge }) {
    let bridgeResult: ModifyBridgeResult | null = null;
    if ((args as any).indexName) {
      // indexFields carries the same [{fieldName}] shape add-index documents.
      const fullTextFields: string[] | undefined = Array.isArray((args as any).indexFields)
        ? (args as any).indexFields.map((f: any) => (typeof f === 'string' ? f : f?.fieldName)).filter(Boolean)
        : undefined;
      bridgeResult = await bridgeAddFullTextIndex(
        bridge,
        objectName,
        (args as any).indexName,
        fullTextFields,
      );
    }
    return { bridgeResult };
  },
};

export const removeFullTextIndex: ModifyOperation = {
  name: 'remove-full-text-index',
  spec: TABLE_OP_SPECS['remove-full-text-index'],
  async run({ objectName, args, bridge }) {
    let bridgeResult: ModifyBridgeResult | null = null;
    if ((args as any).indexName) {
      bridgeResult = await bridgeRemoveFullTextIndex(
        bridge,
        objectName,
        (args as any).indexName,
      );
    }
    return { bridgeResult };
  },
};

export const addTableMapping: ModifyOperation = {
  name: 'add-table-mapping',
  spec: TABLE_OP_SPECS['add-table-mapping'],
  async run({ objectName, args, bridge }) {
    let bridgeResult: ModifyBridgeResult | null = null;
    if ((args as any).mapName) {
      bridgeResult = await bridgeAddTableMapping(
        bridge,
        objectName,
        (args as any).mapName,
        (args as any).mappingTable,
        (args as any).mappingConnections,
      );
    }
    return { bridgeResult };
  },
};

export const removeTableMapping: ModifyOperation = {
  name: 'remove-table-mapping',
  spec: TABLE_OP_SPECS['remove-table-mapping'],
  async run({ objectName, args, bridge }) {
    let bridgeResult: ModifyBridgeResult | null = null;
    if ((args as any).mapName) {
      bridgeResult = await bridgeRemoveTableMapping(
        bridge,
        objectName,
        (args as any).mapName,
      );
    }
    return { bridgeResult };
  },
};
