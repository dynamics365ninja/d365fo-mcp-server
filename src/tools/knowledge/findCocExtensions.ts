/**
 * Find CoC Extensions Tool
 * Locate Chain of Command (CoC) extensions and event handler subscriptions for a class or table
 */

import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import { applyModelScope, modelScopeNote } from '../../utils/modelScope.js';
import { z } from 'zod';
import type { XppServerContext } from '../../types/context.js';
import { getConfigManager } from '../../utils/configManager.js';
import { scanFsExtensions } from '../../utils/fsExtensionScanner.js';
import { tryBridgeCocExtensions } from '../../bridge/index.js';
import { xrefSource } from '../../xref/xrefSource.js';
import { getXrefCoverage, withCoverageWarning } from '../../xref/xrefCoverage.js';
import { canonicalSymbolName, subscribesToFtsMatch } from '../../utils/symbolLookup.js';
import { describeHandlerKind, eventHandlersIndexed, queryEventHandlers } from './eventHandlerRows.js';
import { compactNameList, customFirst } from '../../utils/customFirstList.js';
import { BINARY_ISV_LIST_FOOTNOTE, BINARY_ISV_NOTE, isBinaryIsvPath } from '../../metadata/binaryModelImport.js';

/**
 * Object kinds a class extension can be based on. [ExtensionOf] takes
 * classStr/tableStr/formStr/formDataSourceStr/formControlStr/
 * dataEntityViewStr/mapStr/viewStr — so the base is by no means always a class.
 */
const COC_BASE_TYPES = ['class', 'table', 'form', 'view', 'data-entity', 'map', 'query'] as const;

const FindCocExtensionsArgsSchema = z.object({
  className: z.string().describe('Base class or table name being extended'),
  methodName: z.string().optional().describe('Filter to a specific method name'),
  includeEventHandlers: z.boolean().optional().default(true)
    .describe('Also find static event subscriptions (SubscribesTo) for this class/table'),
});

export async function findCocExtensionsTool(request: CallToolRequest, context: XppServerContext) {
  try {
    const args = FindCocExtensionsArgsSchema.parse(request.params.arguments);
    const rdb = context.symbolIndex.getReadDb();
    const methodName = args.methodName;

    // Canonicalize the caller's name once, up front: `symbols.extends_class` below and the
    // bridge's IMetadataProvider match the exact AOT name, so a mis-cased name must be
    // resolved before either is consulted, not after.
    const canonical = canonicalSymbolName(rdb, args.className, COC_BASE_TYPES);
    const className = canonical ?? args.className;

    // Bridge fast-path (DYNAMICSXREFDB): returns method-level CoC detail (wrappedMethods per
    // extension class), so it can be used even when a methodName filter is specified.
    // The xref data does not know which classes are compiled-only; the index does.
    const bridgeResult = await tryBridgeCocExtensions(
      xrefSource(context), className, methodName, names => binaryIsvClassNames(rdb, names),
    );
    if (bridgeResult) return withCoverageWarning(bridgeResult, await getXrefCoverage(xrefSource(context), rdb));

    let output = `CoC Extensions of: ${className}\n`;
    if (methodName) output += `Filtering by method: ${methodName}\n`;
    output += '\n';

    // 1. Query extension_metadata table for class-extension records
    let extensionRows: any[] = [];
    try {
      extensionRows = rdb.prepare(
        `SELECT extension_name, model, base_object_name, coc_methods, added_methods, event_subscriptions
         FROM extension_metadata
         WHERE base_object_name = ? AND extension_type = 'class-extension'
         ORDER BY model, extension_name`
      ).all(className) as any[];
    } catch {
      // extension_metadata table may not exist yet
    }

    // 2. Fallback: query symbols by extends_class column.
    //
    // Matched on the base object only — never on a `${className}%_Extension`
    // name prefix. The prefix is not just unreliable but actively wrong:
    // `Route%_Extension` also matches every RouteInventProd_* and RouteOpr_*
    // extension, which extend *different* objects, so the tool reported them
    // as CoC on Route. (Harmless while no class-extension row existed at all;
    // live the moment #693 populated them.)
    const symbolExtensions = rdb.prepare(
      `SELECT name, model, file_path FROM symbols
       WHERE type = 'class-extension' AND extends_class = ?
       ORDER BY model, name`
    ).all(className) as any[];

    // Merge: deduplicate by extension_name
    const seen = new Set<string>();
    const allExtensions: Array<{
      name: string; model: string; cocMethods: string[]; addedMethods: string[]; eventSubs: string[];
    }> = [];

    for (const row of extensionRows) {
      if (!seen.has(row.extension_name)) {
        seen.add(row.extension_name);
        let cocMethods: string[] = [];
        let addedMethods: string[] = [];
        let eventSubs: string[] = [];
        try { cocMethods = JSON.parse(row.coc_methods || '[]'); } catch { /**/ }
        try { addedMethods = JSON.parse(row.added_methods || '[]'); } catch { /**/ }
        try { eventSubs = JSON.parse(row.event_subscriptions || '[]'); } catch { /**/ }
        allExtensions.push({ name: row.extension_name, model: row.model, cocMethods, addedMethods, eventSubs });
      }
    }

    for (const row of symbolExtensions) {
      if (!seen.has(row.name)) {
        seen.add(row.name);
        allExtensions.push({ name: row.name, model: row.model, cocMethods: [], addedMethods: [], eventSubs: [] });
      }
    }

    // MODEL_SCOPE: extensions in custom models outside the scope are counted, not listed.
    const scopedExtensions = applyModelScope(allExtensions, e => e.model);
    // Filter by methodName if provided
    const filtered = methodName
      ? scopedExtensions.kept.filter(e =>
          e.cocMethods.some(m => m.toLowerCase() === methodName.toLowerCase()) ||
          e.addedMethods.some(m => m.toLowerCase() === methodName.toLowerCase()) ||
          e.cocMethods.length === 0 // include unknown ones too
        )
      : scopedExtensions.kept;

    if (filtered.length === 0) {
      output += `No class extensions found for: ${className}\n`;

      // Filesystem fallback: class extensions live in AxClass/ as `ClassName_Extension.xml`
      // (or `ClassName_ModelExtension.xml`). Scan the filesystem directly when the DB index is stale.
      if (process.platform === 'win32') {
        const configManager = getConfigManager();
        const packagePath = configManager.getPackagePath();
        if (packagePath) {
          output += `Scanning filesystem for unindexed class extensions (${packagePath})…\n`;
          try {
            // Wrap filesystem scan in a 5-second timeout to prevent blocking the MCP response
            const FS_SCAN_TIMEOUT_MS = 5000;
            const scanPromise = scanFsExtensions(className, 'class-extension', packagePath);
            const timeoutPromise = new Promise<never>((_, reject) =>
              setTimeout(() => reject(new Error('filesystem scan timeout')), FS_SCAN_TIMEOUT_MS)
            );
            const fsExts = await Promise.race([scanPromise, timeoutPromise]);
            // Unlike the DB rows above, an empty cocMethods here is not "unknown": the scanner
            // has just tested every method body for `next`, so a class whose list is empty and
            // which defines no method of that name wraps nothing. It used to be counted as a
            // wrapper anyway; it is now listed after the wrappers, under its own count.
            const wraps = (e: (typeof fsExts)[number]) =>
              e.cocMethods.some(m => m.toLowerCase() === methodName?.toLowerCase()) ||
              e.addedMethods.some(m => m.toLowerCase() === methodName?.toLowerCase());
            const filtered2 = methodName ? fsExts.filter(wraps) : fsExts;
            const others2 = methodName ? fsExts.filter(e => !wraps(e)) : [];

            if (filtered2.length > 0 || others2.length > 0) {
              output += `\nFound ${filtered2.length} class extension(s) on disk (not yet in index)${methodName ? ` wrapping "${methodName}"` : ''}:\n\n`;
              const listed = [...filtered2, ...others2];
              for (let i = 0; i < listed.length; i++) {
                const ext = listed[i];
                if (i === filtered2.length) {
                  output += `\nOther class extensions of ${className} on disk (no wrap of "${methodName}" found): ${others2.length}\n\n`;
                }
                output += `[${i + 1}] ${ext.name} (${ext.model})\n`;
                output += `    File: ${ext.filePath}\n`;

                if (ext.cocMethods.length > 0) {
                  const displayMethods = methodName && i < filtered2.length
                    ? ext.cocMethods.filter(m => m.toLowerCase() === methodName.toLowerCase())
                    : ext.cocMethods;
                  if (displayMethods.length > 0) {
                    output += `    Wraps methods: ${displayMethods.join(', ')}\n`;
                    output += `    Uses 'next' keyword: ✓\n`;
                  }
                }

                const newMethods = ext.addedMethods.filter(m =>
                  !ext.cocMethods.some(c => c.toLowerCase() === m.toLowerCase())
                );
                if (newMethods.length > 0) {
                  output += `    Added methods: ${newMethods.slice(0, 5).join(', ')}${newMethods.length > 5 ? ` (+${newMethods.length - 5} more)` : ''}\n`;
                }
              }
              output += `\n⚠️ Data sourced from disk — run extract-metadata + build-database to persist to index.\n`;
            } else {
              output += `No class extension files found on disk for "${className}" either.\n`;
            }
          } catch (scanErr) {
            const msg = scanErr instanceof Error ? scanErr.message : String(scanErr);
            if (msg.includes('timeout')) {
              output += `⏱️ Filesystem scan timed out (>5s) — index may cover too many packages.\n` +
                `Run extract-metadata + build-database to update the symbol index.\n`;
            }
            /* other errors are non-fatal */
          }
        }
      } else {
        output += `Tip: Run extract-metadata and build-database to index class extensions.\n`;
      }
    } else {
      // Custom models first, and every name in one compact line before the details:
      // the reply is capped (extension_info, 6,000 chars) and the custom extensions are
      // usually what the question is about.
      const ordered = customFirst(filtered, e => e.name, e => e.model);
      output += `Found ${ordered.length} extension class(es):\n`;
      output += compactNameList(ordered, e => e.name, e => e.model);
      const binaryIsv = binaryIsvClassNames(rdb, ordered.map(e => e.name));
      for (let i = 0; i < ordered.length; i++) {
        const ext = ordered[i];
        const binary = binaryIsv.has(ext.name.toLowerCase()) ? `, ${BINARY_ISV_NOTE}` : '';
        output += `[${i + 1}] ${ext.name} (${ext.model}${binary})\n`;

        if (ext.cocMethods.length > 0) {
          const displayMethods = methodName
            ? ext.cocMethods.filter(m => m.toLowerCase() === methodName.toLowerCase())
            : ext.cocMethods;
          if (displayMethods.length > 0) {
            output += `    Wraps methods: ${displayMethods.join(', ')}\n`;
            output += `    Uses 'next' keyword: ✓\n`;
          }
        }

        if (ext.addedMethods.length > 0) {
          const newMethods = ext.addedMethods.filter(m =>
            !ext.cocMethods.some(c => c.toLowerCase() === m.toLowerCase())
          );
          if (newMethods.length > 0) {
            output += `    Added methods: ${newMethods.slice(0, 5).join(', ')}${newMethods.length > 5 ? ` (+${newMethods.length - 5} more)` : ''}\n`;
          }
        }

        if (ext.eventSubs.length > 0) {
          output += `    Event subscriptions: ${ext.eventSubs.slice(0, 3).join(', ')}${ext.eventSubs.length > 3 ? '...' : ''}\n`;
        }
      }
      if (binaryIsv.size > 0) output += `\n${BINARY_ISV_LIST_FOOTNOTE}\n`;
    }

    // 3. Event handlers via extension_metadata.event_subscriptions
    if (args.includeEventHandlers) {
      output += '\n';

      const handlerSeen = new Set<string>();
      const allHandlers: Array<{ className: string; method: string; model: string; event?: string; kind?: string }> = [];
      let handlerTotal = 0;
      const HANDLER_LIMIT = 50;
      let legacyNote = '';

      if (eventHandlersIndexed(rdb)) {
        // Every attribute kind, parsed at index time (eventHandlerRows.ts).
        const q = queryEventHandlers(rdb, className, { limit: HANDLER_LIMIT });
        scopedExtensions.hidden += q.hidden;
        scopedExtensions.hiddenModels = [...new Set([...scopedExtensions.hiddenModels, ...q.hiddenModels])];
        handlerTotal = q.total;
        for (const r of q.rows) {
          allHandlers.push({
            className: r.handler_class, method: r.handler_method, model: r.model,
            event: r.event ?? undefined, kind: describeHandlerKind(r),
          });
        }
      } else {
        // Look for SubscribesTo references in extension_metadata
        let eventHandlerRows: any[] = [];
        try {
          eventHandlerRows = rdb.prepare(
            `SELECT extension_name, model, event_subscriptions FROM extension_metadata
             WHERE (event_subscriptions LIKE ? OR event_subscriptions LIKE ?)
             ORDER BY model, extension_name`
          ).all(`%classStr(${className}%`, `%tableStr(${className}%`) as any[];
        } catch { /**/ }

        // FTS5 search for SubscribesTo patterns (replaces LIKE full-table scan)
        let ftsHandlers: any[] = [];
        try {
          ftsHandlers = rdb.prepare(
            `SELECT s.name, s.parent_name, s.model, s.source_snippet
             FROM symbols_fts fts JOIN symbols s ON s.id = fts.rowid
             WHERE symbols_fts MATCH ?
             AND s.type = 'method'
             AND (s.source_snippet LIKE ? OR s.source_snippet LIKE ?)
             ORDER BY s.model, s.parent_name, s.name
             LIMIT 20`
          ).all(subscribesToFtsMatch(className), `%classStr(${className}%`, `%tableStr(${className}%`) as any[];
        } catch {
          // FTS5 fallback — use LIKE on source_snippet
          ftsHandlers = rdb.prepare(
            `SELECT s.name, s.parent_name, s.model, s.source_snippet FROM symbols s
             WHERE s.type = 'method'
             AND s.source_snippet LIKE '%SubscribesTo%'
             AND (s.source_snippet LIKE ? OR s.source_snippet LIKE ?)
             ORDER BY s.model, s.parent_name, s.name
             LIMIT 20`
          ).all(`%classStr(${className}%`, `%tableStr(${className}%`) as any[];
        }


        for (const row of ftsHandlers) {
          const key = `${row.parent_name}.${row.name}`;
          if (!handlerSeen.has(key)) {
            handlerSeen.add(key);
            // Try to extract event name from SubscribesTo attribute
            let event: string | undefined;
            const match = (row.source_snippet || '').match(/delegateStr\([^,]+,\s*(\w+)\)/);
            if (match) event = match[1];
            allHandlers.push({ className: row.parent_name, method: row.name, model: row.model, event });
          }
        }

        for (const row of eventHandlerRows) {
          let subs: string[] = [];
          try { subs = JSON.parse(row.event_subscriptions || '[]'); } catch { /**/ }
          for (const sub of subs) {
            if (sub.includes(className)) {
              const key = `${row.extension_name}:${sub}`;
              if (!handlerSeen.has(key)) {
                handlerSeen.add(key);
                allHandlers.push({ className: row.extension_name, method: sub, model: row.model });
              }
            }
          }
        }
        handlerTotal = allHandlers.length;
        legacyNote = 'This index predates event handler attribute indexing, so only [SubscribesTo] handlers are listed' +
          (ftsHandlers.length >= 20 ? ' (first 20 only)' : '') + '. Rebuild the index to see every attribute kind.';
      }

      const scopedHandlers = applyModelScope(allHandlers, h => h.model);
      allHandlers.splice(0, allHandlers.length, ...scopedHandlers.kept);
      handlerTotal -= scopedHandlers.hidden;
      scopedExtensions.hidden += scopedHandlers.hidden;
      for (const m of scopedHandlers.hiddenModels) {
        if (!scopedExtensions.hiddenModels.includes(m)) scopedExtensions.hiddenModels.push(m);
      }
      if (allHandlers.length > 0) {
        output += `Event Handlers subscribing to ${className} events (${handlerTotal}):\n`;
        for (const h of allHandlers) {
          output += `  ${h.className}.${h.method} [${h.model}]`;
          if (h.event) output += ` — event: ${className}.${h.event}`;
          if (h.kind) output += ` (${h.kind})`;
          output += '\n';
        }
        if (handlerTotal > allHandlers.length) {
          output += `  Showing ${allHandlers.length} of ${handlerTotal} (custom models first). ` +
            `Use extension_info(mode="events", target="${className}", method=<event>) to narrow.\n`;
        }
      } else {
        output += `Event Handlers subscribing to ${className} events: none found\n`;
      }
      if (legacyNote) output += `  Note: ${legacyNote}\n`;
    }

    output += modelScopeNote(scopedExtensions);
    return { content: [{ type: 'text', text: output }] };
  } catch (error) {
    return {
      content: [
        {
          type: 'text',
          text: `Error finding CoC extensions: ${error instanceof Error ? error.message : 'Unknown error'}`,
        },
      ],
      isError: true,
    };
  }
}

/**
 * The extension classes among `names` that belong to a binary ISV model, lower-cased: those
 * whose class row has a binary-isv:// path. Neither extension_metadata nor the xref data says
 * so. An equality probe per name on idx_name_type, in chunks well under SQLite's
 * bound-parameter limit. Empty when the index cannot be read.
 */
function binaryIsvClassNames(db: any, names: string[]): Set<string> {
  const found = new Set<string>();
  const unique = [...new Set(names)];
  try {
    for (let i = 0; i < unique.length; i += 500) {
      const chunk = unique.slice(i, i + 500);
      const rows = db.prepare(
        `SELECT name, file_path FROM symbols
         WHERE name IN (${chunk.map(() => '?').join(', ')}) AND type IN ('class', 'class-extension')
           AND file_path LIKE 'binary-isv://%'`,
      ).all(...chunk) as Array<{ name: string; file_path: string | null }>;
      for (const r of rows) if (isBinaryIsvPath(r.file_path)) found.add(r.name.toLowerCase());
    }
  } catch {
    // No symbols table: nothing can be marked, and nothing should fail over it.
  }
  return found;
}
