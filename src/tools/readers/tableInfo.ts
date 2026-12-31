/**
 * X++ Table Information Tool
 * Get detailed information about an X++ table including fields, indexes, and relations.
 *
 * PRIMARY: C# bridge (IMetadataProvider) — 100% reliable, always available on VM.
 * FALLBACK: Only for newly created tables not yet indexed, uses disk scan.
 */

import * as path from 'path';
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import type { XppServerContext } from '../../types/context.js';
import { findOnDiskInWorkspace } from './diskFallback.js';
import { tryBridgeTable } from '../../bridge/bridgeAdapter.js';
import { bridgeUnavailableNote, indexedPathIsMissing, readIndexedXml } from '../../utils/indexedXmlLookup.js';
import { canonicalSymbolName } from '../../utils/symbolLookup.js';
import { indexedEdtStringSize, INDEXED_SIZE_CAVEAT } from './edtInfo.js';
import {
  pageFields, fieldsHeading, fieldsFooter, TABLE_FIELD_PAGE_SIZE, methodOffsetPastEndNote, methodRangeText,
} from '../../utils/payloadBudget.js';
import { binaryIsvNotice, isBinaryIsvPath } from '../../metadata/binaryModelImport.js';

const TableInfoArgsSchema = z.object({
  tableName: z.string().describe('Name of the X++ table'),
  methodOffset: z.number().optional().default(0).describe('Offset for paginating methods (use multiples of 25)'),
  fieldsOffset: z.number().optional().default(0).describe(`Offset for paginating fields (use multiples of ${TABLE_FIELD_PAGE_SIZE})`),
  fieldFilter: z.string().optional().describe('Case-insensitive substring on the field name — cheaper than paging when you already know what you are looking for'),
  // MEASURED (live harness, 2026-08-25): the default table response was 20,199
  // chars — fields, indexes, ALL 75 relations, and 25 methods WITH bodies — and
  // `compact:true` returned byte-identical 20,199 chars, because nothing on this
  // path ever read it. The class reader answers the same question in 1,241 chars
  // by being signature-only by default; that is the shape copied here.
  compact: z.boolean().optional().default(true).describe('true (default) = method signatures only; false = full method bodies + relations'),
  relations: z.boolean().optional().default(false).describe('true = list the table relations with their constraints (default: count only)'),
});

/**
 * What the non-bridge paths cannot honour, said out loud.
 *
 * `compact` and `relations` are read only by the bridge renderer. The DB and
 * disk fallbacks parse them, default them and drop them — so `relations:true`
 * came back with no relations and nothing explaining it, which reads as "this
 * table has none". Naming the gap costs one line and stops the wrong conclusion.
 */
function unhonouredOptionsNote(args: { compact: boolean; relations: boolean }, source: string): string {
  const dropped: string[] = [];
  if (args.relations) dropped.push('`relations:true`');
  if (args.compact === false) dropped.push('`compact:false` (full method bodies)');
  if (dropped.length === 0) return '';
  return (
    `\n> ℹ️ ${dropped.join(' and ')} ${dropped.length === 1 ? 'was' : 'were'} NOT applied: this ` +
    `answer came from the ${source}, and only live bridge metadata carries them. ` +
    `They are available once the C# bridge is connected.\n`
  );
}
/** Append a line to a tool result's first text block. */
function appendTextNote(result: any, note: string): any {
  const content = Array.isArray(result?.content) ? [...result.content] : [];
  const i = content.findIndex((c: any) => c?.type === 'text' && typeof c.text === 'string');
  if (i === -1) return result;
  content[i] = { ...content[i], text: content[i].text + note };
  return { ...result, content };
}

export async function tableInfoTool(request: CallToolRequest, context: XppServerContext) {
  try {
    const args = TableInfoArgsSchema.parse(request.params.arguments);
    // Read-path priority: Bridge → DB (symbol index) → Disk (last resort).
    // 1. Bridge — live D365FO metadata, always up-to-date when available.
    const bridgeResult = await tryBridgeTable(
      context.bridge, args.tableName, args.methodOffset, args.fieldsOffset, args.fieldFilter,
      {
        compact: args.compact, relations: args.relations,
        readXml: async () => (await readIndexedXml(context.symbolIndex.getReadDb(), args.tableName, ['table']))?.xml ?? null,
      },
    );
    if (bridgeResult) {
      return bridgeResult;
    }

    // 2. DB index fallback — serves offline / write-only / build-agent scenarios.
    const { symbolIndex } = context;
    const dbResponse = await buildTableResponseFromDb(
      symbolIndex, args.tableName, args.methodOffset, args.fieldsOffset, args.fieldFilter,
      args.relations,
    );
    if (dbResponse) {
      // `relations:true` is honoured from table_relations, so only `compact` is left to name.
      const note = unhonouredOptionsNote({ ...args, relations: false }, 'symbol index');
      return note ? appendTextNote(dbResponse, note) : dbResponse;
    }

    // 3. Disk fallback — slowest, only when bridge AND DB have no record
    //    (e.g. a brand-new table not yet indexed).
    const diskPath = await findOnDiskInWorkspace('table', args.tableName);
    if (diskPath) {
      const model = path.basename(path.dirname(path.dirname(diskPath)));
      const diskInfo = await context.parser.parseTableFile(diskPath, model);
      if (diskInfo.success && diskInfo.data) {
        const table = diskInfo.data;
        let out = `# Table: ${table.name}\n\n`;
        out += `**Label:** ${table.label}\n`;
        out += `**Table Group:** ${table.tableGroup}\n`;
        out += `**Model:** ${model}\n`;
        out += `> ⚠️ _Not yet in bridge metadata — reading live file: ${diskPath}_\n\n`;
        const diskPage = pageFields(table.fields, args.fieldsOffset, args.fieldFilter);
        out += `## ${fieldsHeading(diskPage)}\n\n`;
        for (const field of diskPage.visible) {
          const required = field.mandatory ? ' **(required)**' : '';
          const label = field.label ? ` - ${field.label}` : '';
          const typeInfo = field.extendedDataType
            ? `EDT: ${field.extendedDataType} (base: ${field.type})`
            : `Type: ${field.type}`;
          out += `- **${field.name}**: ${typeInfo}${required}${label}\n`;
        }
        out += fieldsFooter(diskPage);
        return { content: [{ type: 'text', text: out }] };
      }
    }

    // 4. Nothing anywhere. Say WHY before saying "not found": a bridge that is
    //    still starting (cold-start race) or absent means the object may exist
    //    and simply wasn't reachable — telling the agent to go fix .mcp.json is
    //    a diagnostic dead end in both cases (issue #826).
    return {
      content: [{
        type: 'text',
        text: `Table "${args.tableName}" not found via bridge, symbol index, or on disk.` +
          bridgeUnavailableNote(context) +
          `\nIf this is a newly created table, ensure .mcp.json has the correct modelName/projectPath so the server can locate it.`,
      }],
      isError: true,
    };
  } catch (error) {
    return {
      content: [{
        type: 'text',
        text: `Error getting table info: ${error instanceof Error ? error.message : 'Unknown error'}`,
      }],
      isError: true,
    };
  }
}

/**
 * The length of an indexed field, rendered as a suffix, or '' when the index cannot say.
 *
 * A field row stores its EDT, not its length, so without the bridge "how long is
 * DirPartyTable.Name" used to come back as a bare type name and the length was a guess. The
 * length lives on the EDT chain in `edt_metadata`. A field typed with a primitive or an enum
 * finds no EDT row there and gets no suffix.
 */
function indexedFieldSize(db: any, edtName: string): string {
  const size = indexedEdtStringSize(db, edtName);
  if (!size) return '';
  const shown = size.value === '-1' ? '-1 (memo, unlimited)' : size.value;
  const from = size.declaredBy.toLowerCase() === edtName.toLowerCase() ? '' : `, inherited from ${size.declaredBy}`;
  return ` (String Size ${shown}${from})`;
}

/**
 * Indexes and relations from the symbol index, in the bridge renderer's spirit: every
 * index with unique / primary / clustered marked, relations as a count (default) or a
 * list with their constraints (`relations:true`). Rows come from `table_indexes` and
 * `table_relations`; a database built before `table_indexes` existed has no rows for the
 * table and says so instead of reading as "no indexes".
 */
function indexedIndexesAndRelations(rdb: any, tableName: string, listRelations: boolean): string {
  let out = '';
  try {
    const idx = rdb.prepare(
      `SELECT index_name, fields, is_unique, is_primary, is_clustered FROM table_indexes
       WHERE table_name = ? ORDER BY id`,
    ).all(tableName) as Array<{ index_name: string; fields: string | null; is_unique: number; is_primary: number; is_clustered: number }>;
    if (idx.length > 0) {
      out += `\n## Indexes (${idx.length})\n\n`;
      for (const i of idx) {
        let fields: string[] = [];
        try { fields = JSON.parse(i.fields || '[]'); } catch { /* keep empty */ }
        const marks = [i.is_unique ? 'unique' : '', i.is_primary ? 'primary' : '', i.is_clustered ? 'clustered' : '']
          .filter(Boolean).join(', ');
        out += `- **${i.index_name}** (${fields.join(', ')})${marks ? ` [${marks}]` : ''}\n`;
      }
    } else {
      out += `\n> ℹ️ No indexes stored for this table. Either it has none, or the index was built ` +
        `before indexes were stored; re-index to get them.\n`;
    }
  } catch { /* no table_indexes in an older database */ }
  try {
    const rels = rdb.prepare(
      `SELECT relation_name, target_table, constraint_fields FROM table_relations
       WHERE source_table = ? ORDER BY id`,
    ).all(tableName) as Array<{ relation_name: string; target_table: string; constraint_fields: string | null }>;
    if (!listRelations) {
      out += `\n**Relations:** ${rels.length}${rels.length > 0 ? ' (pass relations:true to list them)' : ''}\n`;
    } else if (rels.length === 0) {
      out += `\n## Relations (0)\n`;
    } else {
      out += `\n## Relations (${rels.length})\n\n`;
      for (const r of rels) {
        let cons: Array<{ field: string; relatedField: string }> = [];
        try { cons = JSON.parse(r.constraint_fields || '[]'); } catch { /* keep empty */ }
        const text = cons.map(c => `${c.field} = ${r.target_table}.${c.relatedField}`).join(', ');
        out += `- **${r.relation_name}** -> ${r.target_table}${text ? `: ${text}` : ''}\n`;
      }
    }
  } catch { /* table_relations unreadable: stay silent as before */ }
  return out;
}

/**
 * Serve table info entirely from the pre-indexed symbol database.
 * Returns null when the table is not present in the index; caller then falls through
 * to disk parsing.
 *
 * Regression (eval/corpus/runs/2026-07-06T17__L1-form-dialog__cb1b73d.json): the DB
 * index is a cache — it is not invalidated when an object is deleted/rolled back on
 * the VM outside a symbol-index rebuild. A prior run's rolled-back table kept
 * resolving here as if it still existed ("Served from symbol index"), and
 * generate_object(scaffold) trusted that phantom hit to bind a new form's
 * datasource, producing a form that references a table with no file on disk —
 * 4 build errors ("Table '<Name>' does not exist"). Guard against a stale row with
 * the shared rule (indexedPathIsMissing) before trusting the hit;
 * a stale entry is treated the same as "not found" so the caller's disk-scan
 * fallback (or the final not-found error, which now hints at re-indexing) applies.
 */
async function buildTableResponseFromDb(
  symbolIndex: any,
  tableName: string,
  methodOffset: number,
  fieldsOffset = 0,
  fieldFilter?: string,
  listRelations = false,
): Promise<{ content: { type: 'text'; text: string }[] } | null> {
  let tableSym = symbolIndex.getSymbolByName?.(tableName, 'table');
  const rdb = symbolIndex.getReadDb();
  if (!tableSym) {
    // `custtable` must find CustTable — the lookup above is BINARY.
    const canonical = canonicalSymbolName(rdb, tableName, ['table']);
    if (canonical && canonical !== tableName) tableSym = symbolIndex.getSymbolByName?.(canonical, 'table');
  }
  if (!tableSym) return null;
  // Only a file deleted from THIS machine makes the row stale. A path that simply
  // is not here (the shipped index records build-agent paths) is not evidence of
  // anything — rejecting it made every standard table "not found" without the bridge.
  // Same rule as every other index reader and search's stale-row marking.
  if (tableSym.filePath && await indexedPathIsMissing(tableSym.filePath)) {
    console.error(
      `[tableInfo] Stale symbol-index entry for table '${tableSym.name}' — indexed file ` +
      `'${tableSym.filePath}' no longer exists on disk (likely rolled back/deleted since ` +
      `the index was built). Treating as not-found; run update_symbol_index to refresh.`,
    );
    return null;
  }

  const fields = rdb.prepare(
    `SELECT name, signature FROM symbols WHERE parent_name = ? AND type = 'field' ORDER BY name`
  ).all(tableSym.name) as Array<{ name: string; signature: string | null }>;
  const methods = rdb.prepare(
    `SELECT name, signature FROM symbols WHERE parent_name = ? AND type = 'method' ORDER BY name`
  ).all(tableSym.name) as Array<{ name: string; signature: string | null }>;

  const METHOD_PAGE = 25;
  const totalMethods = methods.length;
  const paged = methods.slice(methodOffset, methodOffset + METHOD_PAGE);
  const hasMore = methodOffset + METHOD_PAGE < totalMethods;

  let out = `# Table: ${tableSym.name}\n`;
  if (tableSym.model) out += `**Model:** ${tableSym.model}\n`;
  // The class reader says this; a table of the same model said nothing, so its field list
  // read like any other table's and its missing method bodies like a gap in the index.
  if (isBinaryIsvPath(tableSym.filePath)) {
    out += `\n${binaryIsvNotice('no AxTable XML, X++ source or method bodies exist').trimEnd()}\n`;
  }
  const fieldPage = pageFields(fields, fieldsOffset, fieldFilter);
  out += `\n## ${fieldsHeading(fieldPage)}\n\n`;
  let sizesShown = false;
  for (const f of fieldPage.visible) {
    const size = f.signature ? indexedFieldSize(rdb, f.signature) : '';
    if (size) sizesShown = true;
    out += `- **${f.name}**${f.signature ? `: ${f.signature}${size}` : ''}\n`;
  }
  out += fieldsFooter(fieldPage);
  if (sizesShown) out += `\n> ℹ️ ${INDEXED_SIZE_CAVEAT}\n`;
  out += indexedIndexesAndRelations(rdb, tableSym.name, listRelations);
  out += `\n## Methods (${totalMethods} total${totalMethods > METHOD_PAGE ? methodRangeText(methodOffset, totalMethods, METHOD_PAGE) : ''})\n\n`;
  out += methodOffsetPastEndNote(methodOffset, totalMethods, METHOD_PAGE);
  for (const m of paged) {
    out += `- \`${m.signature || m.name}\`\n`;
  }
  if (hasMore) {
    out += `\n> ⚠️ ${totalMethods - methodOffset - METHOD_PAGE} more methods. Call again with methodOffset=${methodOffset + METHOD_PAGE}.`;
  }
  out += `\n\n> ℹ️ Served from symbol index (bridge unavailable).`;
  return { content: [{ type: 'text', text: out }] };
}
