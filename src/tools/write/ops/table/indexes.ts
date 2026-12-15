/**
 * Table index and map operations of d365fo_file modify: add-index, remove-index,
 * add-full-text-index, remove-full-text-index, add-table-mapping and remove-table-mapping.
 *
 * Moved unchanged from the operation switch in modifyD365File.ts, which still runs
 * the shared steps before and after every operation (see ../operation.ts).
 */

import * as fs from 'fs/promises';
import { bridgeAddFullTextIndex, bridgeAddIndex, bridgeAddTableMapping, bridgeRemoveFullTextIndex, bridgeRemoveIndex, bridgeRemoveTableMapping } from '../../../../bridge/index.js';
import { coerceNoYesFlag, directXmlAddIndex, directXmlClearRemovedIndexRoles, directXmlModifyIndex, directXmlSetIndexValidTimeState, viaXmlFallback } from '../../directXmlWriters.js';
import type { ModifyBridgeResult, ModifyOperation } from '../operation.js';
import { hasTagsToWrite } from '../../tagsApply.js';
import { TABLE_OP_SPECS } from './specs.js';

/**
 * Whether the table's XML already holds index `name` with this definition: 'same' (fields in order,
 * and AllowDuplicates / AlternateKey when the caller sent them), 'different', or 'absent'.
 */
export function existingIndexMatch(
  xml: string,
  name: string,
  fields: string[] | undefined,
  allowDuplicates: boolean | undefined,
  alternateKey: boolean | undefined,
): 'absent' | 'same' | 'different' {
  const blocks = xml.match(/<AxTableIndex[\s>][\s\S]*?<\/AxTableIndex>/g) ?? [];
  const block = blocks.find(b => (/<Name>\s*([^<]*?)\s*<\/Name>/.exec(b)?.[1] ?? '').toLowerCase() === name.trim().toLowerCase());
  if (!block) return 'absent';
  const have = [...block.matchAll(/<DataField>\s*([^<]*?)\s*<\/DataField>/g)].map(m => m[1].toLowerCase());
  if (fields && fields.map(f => f.toLowerCase()).join('|') !== have.join('|')) return 'different';
  const flag = (tag: string) => new RegExp(`<${tag}>\\s*Yes\\s*</${tag}>`, 'i').test(block);
  if (allowDuplicates !== undefined && allowDuplicates !== flag('AllowDuplicates')) return 'different';
  if (alternateKey !== undefined && alternateKey !== flag('AlternateKey')) return 'different';
  return 'same';
}

export const addIndex: ModifyOperation = {
  name: 'add-index',
  spec: TABLE_OP_SPECS['add-index'],
  async run({ objectName, actualFilePath, args, bridge }) {
    let bridgeResult: ModifyBridgeResult | null = null;
    if ((args as any).indexName) {
      // indexFields is documented (Zod + MCP schema) as [{ fieldName, direction? }],
      // but the bridge's addIndex expects a flat string[] of field names. Map the
      // objects to their fieldName here — passing the objects straight through makes
      // the C# side deserialize [{fieldName:…}] into List<string>, which throws and
      // surfaces as a null bridge result (misreported as "could not resolve table").
      const indexFieldNames: string[] | undefined = Array.isArray((args as any).indexFields)
        ? (args as any).indexFields.map((f: any) => (typeof f === 'string' ? f : f?.fieldName)).filter(Boolean)
        : undefined;
      // indexAllowDuplicates / indexAlternateKey are booleans on the wire, but
      // the AxTable XML value is No/Yes — callers naturally pass the STRING and
      // used to get a bare "expected boolean" rejection (#27). Accept both.
      const allowDuplicates = coerceNoYesFlag((args as any).indexAllowDuplicates);
      const alternateKey = coerceNoYesFlag((args as any).indexAlternateKey);
      // The index already exists with this very definition and `tags` is given: retag it in place
      // (the bridge would skip the add by name alone, so the tags would never be written).
      if (hasTagsToWrite((args as any).tags)) {
        const xml = (await fs.readFile(actualFilePath, 'utf-8')).replace(/^﻿/, '');
        if (existingIndexMatch(xml, (args as any).indexName, indexFieldNames, allowDuplicates, alternateKey) === 'same') {
          return { bridgeResult: viaXmlFallback({ success: true, message: `index '${(args as any).indexName}' already exists with this definition; only its tags are updated, nothing else changes.` }) };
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
  async run({ objectName, actualFilePath, args }) {
    if (!(args as any).indexName) return { bridgeResult: { success: false, message: '❌ modify-index: indexName is required.' } };
    const allowDuplicates = coerceNoYesFlag((args as any).indexAllowDuplicates);
    const alternateKey = coerceNoYesFlag((args as any).indexAlternateKey);
    const result = await directXmlModifyIndex(
      actualFilePath,
      (args as any).indexName,
      allowDuplicates,
      alternateKey,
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
