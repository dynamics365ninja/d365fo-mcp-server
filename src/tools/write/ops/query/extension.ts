/**
 * add-data-source, add-query-field and add-query-range on a query-extension
 * (AxQuerySimpleExtension).
 *
 * The switch in modifyD365File.ts has arms of these names for forms, data entities and
 * queries; the dispatcher runs these instead for objectType="query-extension" (see
 * TYPED_MODIFY_OPERATIONS in ../registry.ts). No C# operation writes a query extension,
 * so each is a direct XML edit (tools/xml/queryExtensionXml.ts), checked against the
 * data sources of the base query and the field index.
 */

import * as fs from 'fs/promises';
import { withFileLock, writeFileAtomic } from '../../../../utils/atomicFileWrite.js';
import { normalizeD365Xml } from '../../../../utils/d365XmlNormalizer.js';
import { findBaseObjectXml } from '../../../../utils/baseObjectXml.js';
import { findAotFilesInAllPackages } from '../../../../utils/objectFileLookup.js';
import { D365FO_FILE_OP_SPECS } from '../../../specs/d365foFileOpSpecs.js';
import {
  addQueryExtensionDataSource, addQueryExtensionField, addQueryExtensionRange, queryDataSources,
  queryExtensionBaseName, type QueryDataSourceInfo, type QueryExtensionEdit, type TableHasField,
} from '../../../xml/queryExtensionXml.js';
import { viaXmlFallback } from '../../directXmlWriters.js';
import { indexedTableFieldStatus, SYSTEM_FIELDS } from '../../queryFieldOp.js';
import { tableFieldsOnDisk } from './tableFields.js';
import type { ModifyBridgeResult, ModifyOpContext, ModifyOperation } from '../operation.js';

type Edit = (xml: string, base: QueryDataSourceInfo[], hasField?: TableHasField) => QueryExtensionEdit;

/**
 * The base query's XML: findBaseObjectXml, else every package folder. With no index
 * (a write-only companion, or an index not built yet) findBaseObjectXml looks in the
 * configured model only, which never holds a shipped query such as CustTable.
 */
async function readBaseQueryXml(name: string, symbolIndex: unknown): Promise<string | null> {
  const found = await findBaseObjectXml('query', name, symbolIndex).catch(() => null);
  if (found) return found;
  const fileName = `${name.toLowerCase()}.xml`;
  const [file] = await findAotFilesInAllPackages('AxQuery', n => n.toLowerCase() === fileName).catch(() => []);
  return file ? fs.readFile(file, 'utf-8').catch(() => null) : null;
}

/**
 * The field check for the edits: the index, and for a table the index cannot judge
 * (it lists none of its columns, or there is no index) the table's XML on disk. The
 * edits are pure and synchronous, so a dry run with a recording check finds the tables
 * the index cannot judge; those are read once, before the real run.
 */
async function fieldChecker(ctx: ModifyOpContext, xml: string, base: QueryDataSourceInfo[], edits: Edit[]): Promise<TableHasField> {
  let db: any;
  try { db = (ctx.symbolIndex as any)?.getReadDb?.(); } catch { db = undefined; }
  const unjudged = new Set<string>();
  const indexed = (table: string, field: string) => {
    const status = db ? indexedTableFieldStatus(db, table, field) : SYSTEM_FIELDS.has(field.toLowerCase()) ? 'yes' : 'unknown';
    if (status === 'unknown') unjudged.add(table.toLowerCase());
    return status;
  };
  let dry = xml;
  for (const edit of edits) {
    const r = edit(dry, base, (table, field) => indexed(table, field) !== 'no');
    if (r.kind === 'refused') break;
    if (r.kind === 'written') dry = r.xml;
  }
  const onDisk = new Map<string, Set<string> | null>();
  for (const table of unjudged) onDisk.set(table, await tableFieldsOnDisk(table, ctx.symbolIndex));
  return (table, field) => {
    const status = indexed(table, field);
    if (status !== 'unknown') return status === 'yes';
    return onDisk.get(table.toLowerCase())?.has(field.toLowerCase()) ?? true;
  };
}

/**
 * Read the extension and its base query, run the edits in order on the text, and write
 * once. All or nothing: the first refusal writes nothing. Without the base query no
 * data source name can be checked, and a wrong <Parent> only fails at build, so an
 * unreadable base query refuses too.
 */
async function applyEdits(ctx: ModifyOpContext, edits: Edit[]): Promise<ModifyBridgeResult> {
  const { actualFilePath: filePath, operation } = ctx;
  return withFileLock(filePath, async () => {
    let xml = (await fs.readFile(filePath, 'utf-8')).replace(/^﻿/, '').replace(/\r\n/g, '\n');
    const baseName = queryExtensionBaseName(ctx.objectName);
    const baseXml = baseName ? await readBaseQueryXml(baseName, ctx.symbolIndex) : null;
    const base = baseXml ? queryDataSources(baseXml) : null;
    if (!base) {
      return {
        success: false,
        message: `❌ ${operation} on query extension '${ctx.objectName}': the base query ` +
          `'${baseName || '(none: objectName has no "<BaseQuery>." part)'}' was found neither in the index nor in ` +
          'any package folder, so no data source name can be checked. Check the name before the dot ' +
          '(it must be an existing AxQuery) — nothing was written.',
      };
    }
    const hasField = await fieldChecker(ctx, xml, base, edits);

    const messages: string[] = [];
    let changed = false;
    for (const edit of edits) {
      const r = edit(xml, base, hasField);
      if (r.kind === 'refused') {
        return { success: false, message: `❌ ${operation} on query extension '${ctx.objectName}': ${r.message} — nothing was written.` };
      }
      if (r.kind === 'present') {
        messages.push(`✅ ${r.message[0].toUpperCase()}${r.message.slice(1)} — skipped (idempotent).`);
        continue;
      }
      xml = r.xml;
      changed = true;
      messages.push(r.message);
    }
    if (changed) await writeFileAtomic(filePath, normalizeD365Xml(xml));
    return { success: true, message: `${messages.join('\n')}${changed ? ` File: ${filePath}` : ''}` };
  });
}

/** A parameter of the form/entity flavour of the operation that a query data source has no place for. */
function refuseParams(ctx: ModifyOpContext, names: string[]): ModifyBridgeResult | null {
  const given = names.filter(n => (ctx.args as any)[n] !== undefined);
  return given.length
    ? { success: false, message: `❌ ${ctx.operation} on a query-extension does not take ${given.join(', ')} — nothing was written.` }
    : null;
}

export const queryExtensionAddDataSource: ModifyOperation = {
  name: 'add-data-source',
  spec: D365FO_FILE_OP_SPECS['add-data-source'],
  async run(ctx) {
    const a = ctx.args as any;
    const refused = refuseParams(ctx, ['insertIfEmpty', 'dataSourceReadOnly']);
    if (refused) return { bridgeResult: refused };
    if (!a.dataSourceName || !a.dataSourceTable) return { bridgeResult: null };
    return {
      bridgeResult: viaXmlFallback(await applyEdits(ctx, [(xml, base, hasField) => addQueryExtensionDataSource(xml, {
        name: a.dataSourceName,
        table: a.dataSourceTable,
        parent: a.joinSource || undefined,
        joinMode: a.linkType || undefined,
        joinField: a.joinField || undefined,
        relatedField: a.relatedField || undefined,
        relationName: a.relationName || undefined,
        useRelations: a.useRelations === true || a.useRelations === 'true' || a.useRelations === 'Yes',
        dynamicFields: a.dynamicFields === false || a.dynamicFields === 'false' || a.dynamicFields === 'No' ? false : undefined,
      }, base, hasField)])),
    };
  },
};

export const queryExtensionAddQueryField: ModifyOperation = {
  name: 'add-query-field',
  spec: D365FO_FILE_OP_SPECS['add-query-field'],
  async run(ctx) {
    const a = ctx.args as any;
    const refused = refuseParams(ctx, ['tags']);
    if (refused) return { bridgeResult: refused };
    const names = [...(Array.isArray(a.dataSources) ? a.dataSources : []), a.dataSource, a.dataSourceName]
      .filter((n): n is string => typeof n === 'string' && n !== '')
      .filter((n, i, all) => all.indexOf(n) === i);
    if (names.length === 0 || !a.fieldName) return { bridgeResult: null };
    return {
      bridgeResult: viaXmlFallback(await applyEdits(ctx, names.map(dataSource => (xml, base, hasField) =>
        addQueryExtensionField(xml, { dataSource, fieldName: a.fieldName, fieldAlias: a.fieldAlias || undefined }, base, hasField)))),
    };
  },
};

export const queryExtensionAddQueryRange: ModifyOperation = {
  name: 'add-query-range',
  spec: D365FO_FILE_OP_SPECS['add-query-range'],
  async run(ctx) {
    const a = ctx.args as any;
    if (!a.dataSourceName || !a.rangeField) return { bridgeResult: null };
    return {
      bridgeResult: viaXmlFallback(await applyEdits(ctx, [(xml, base, hasField) => addQueryExtensionRange(xml, {
        dataSource: a.dataSourceName,
        field: a.rangeField,
        name: a.rangeName || undefined,
        value: typeof a.rangeValue === 'string' ? a.rangeValue : undefined,
      }, base, hasField)])),
    };
  },
};
