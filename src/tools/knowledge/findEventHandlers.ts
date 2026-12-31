/**
 * Find Event Handlers Tool
 * Locate static event handlers (SubscribesTo, DataEventHandler, Form*EventHandler,
 * Pre/PostHandlerFor) and delegate subscriptions
 * for a given D365FO class or table
 */

import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import { applyModelScope, isOutOfScope, modelScopeNote } from '../../utils/modelScope.js';
import { z } from 'zod';
import type { XppServerContext } from '../../types/context.js';
import { bridgeEventSubscriberCandidates, tryBridgeEventHandlers } from '../../bridge/index.js';
import { xrefSource } from '../../xref/xrefSource.js';
import { getXrefCoverage, withCoverageWarning } from '../../xref/xrefCoverage.js';
import { canonicalSymbolName, subscribesToFtsMatch } from '../../utils/symbolLookup.js';
import {
  TABLE_EVENTS, confirmXrefCandidates, describeHandlerKind, eventHandlersIndexed, eventKey, queryEventHandlers,
} from './eventHandlerRows.js';

/** Static handlers listed per call; the total is always reported when there are more. */
const STATIC_LIMIT = 100;
/** Delegate (+=) subscriptions listed per call. */
const DELEGATE_LIMIT = 50;

const FindEventHandlersArgsSchema = z.object({
  targetClass: z.string().optional().describe('Class whose events to find handlers for'),
  targetTable: z.string().optional().describe('Table whose events to find handlers for'),
  eventName: z.string().optional()
    .describe('Filter to a specific event name (e.g. onInserted, onValidatedWrite, onPostRun)'),
  handlerType: z.enum(['static', 'delegate', 'all']).optional().default('all')
    .describe('Filter by handler type (static=SubscribesTo delegates, delegate=delegate += syntax, all=both)'),
});

/**
 * Methods whose body matches `pattern`, narrowed to those that mention
 * `targetName` at all.
 *
 * The static-handler search above already goes through symbols_fts; the delegate
 * search did not, and it carried both halves of the same defect the EDT and
 * api-usage queries had. `source_snippet LIKE '%X%.on%'` cannot use an index, and
 * ORDER BY forces every match to be read and sorted before LIMIT 20 applies —
 * so the cost is paid over all 627 K method rows, each carrying source_snippet
 * in overflow pages. Measured on the 2 GB index (warm): 3.2 s and 2.3 s for the
 * two patterns, i.e. ~5.5 s of blocked event loop per call, since node:sqlite is
 * synchronous.
 *
 * The FTS pre-filter is also more accurate here, not just faster. LIKE matches
 * substrings, so `%SalesTable%.on%` reported SalesLine.setAddressFromSalesTable_BR
 * — a method that merely has the name inside a longer identifier and subscribes
 * to nothing. FTS matches tokens, so it drops exactly that row. Measured: 0–51 ms,
 * and every row it excluded for SalesTable/InventTable was such a false positive.
 *
 * Falls back to the unfiltered query when the index predates symbols_fts, which
 * is what the static branch does too.
 */
function delegateSearch(rdb: any, targetName: string, pattern: string): any[] {
  const SELECT = `SELECT name, parent_name, model, source_snippet FROM symbols
                   WHERE type = 'method'`;
  // One more than shown, so the caller can tell the list was cut.
  const TAIL = ` ORDER BY model, parent_name, name LIMIT ${DELEGATE_LIMIT + 1}`;

  const safe = targetName.replace(/["\(\)\\]/g, '').trim();
  if (safe) {
    try {
      return rdb.prepare(
        `${SELECT}
           AND id IN (SELECT rowid FROM symbols_fts WHERE symbols_fts MATCH ?)
           AND source_snippet LIKE ?${TAIL}`
      ).all(`{source_snippet} : "${safe}"`, pattern) as any[];
    } catch {
      // No FTS table (older index) — fall through.
    }
  }
  try {
    return rdb.prepare(`${SELECT} AND source_snippet LIKE ?${TAIL}`).all(pattern) as any[];
  } catch {
    return [];
  }
}

export async function findEventHandlersTool(request: CallToolRequest, context: XppServerContext) {
  try {
    const args = FindEventHandlersArgsSchema.parse(request.params.arguments);

    if (!args.targetClass && !args.targetTable) {
      return {
        content: [{ type: 'text', text: 'Provide at least one of: targetClass, targetTable' }],
        isError: true,
      };
    }

    const targetName = args.targetClass || args.targetTable!;

    const rdb = context.symbolIndex.getReadDb();
    const attributesIndexed = eventHandlersIndexed(rdb);

    // With the attribute index, the cross-reference database only supplies candidates:
    // its query matches any reference from a handler-looking class (960 "handlers" for
    // SalesLine), so each candidate is confirmed by its attribute below. Without it, the
    // xref answer is the best there is and is returned as before.
    let xrefCandidates: Awaited<ReturnType<typeof bridgeEventSubscriberCandidates>> = null;
    if (attributesIndexed) {
      if (args.handlerType !== 'delegate') {
        xrefCandidates = await bridgeEventSubscriberCandidates(xrefSource(context), targetName);
      }
    } else {
      const bridgeResult = await tryBridgeEventHandlers(
        xrefSource(context),
        targetName,
        args.eventName,
        args.handlerType,
      );
      if (bridgeResult) return withCoverageWarning(bridgeResult, await getXrefCoverage(xrefSource(context), rdb));
    }

    const isTable = !!args.targetTable;

    let output = `Event Handlers for: ${targetName} (${isTable ? 'table' : 'class'} events)\n`;
    if (args.eventName) output += `Filtering by event: ${args.eventName}\n`;
    output += '\n';

    // Static handlers from the event_handlers table: every attribute kind, parsed at
    // index time. An index built before that table existed falls back to the
    // SubscribesTo-only search below and says so.
    const notes: string[] = [];
    const attributeIndex = args.handlerType !== 'delegate' && attributesIndexed;
    let indexedStatic: ReturnType<typeof queryEventHandlers> = { rows: [], total: 0, hidden: 0, hiddenModels: [] };
    if (attributeIndex) {
      indexedStatic = queryEventHandlers(rdb, targetName, { event: args.eventName, limit: STATIC_LIMIT });
      if (indexedStatic.total > indexedStatic.rows.length) {
        notes.push(`Showing ${indexedStatic.rows.length} of ${indexedStatic.total} static handlers (custom models first). ` +
          'Pass method=<event> to narrow.');
      }
    } else if (args.handlerType !== 'delegate') {
      notes.push('This index predates event handler attribute indexing, so only [SubscribesTo] handlers are found. ' +
        'Rebuild the index to also find DataEventHandler, FormEventHandler, FormDataSourceEventHandler, ' +
        'FormDataFieldEventHandler, FormControlEventHandler, PreHandlerFor and PostHandlerFor handlers.');
    }

    // Static event handlers via extension_metadata.event_subscriptions (legacy index only)
    let metaHandlers: any[] = [];
    if (args.handlerType !== 'delegate' && !attributeIndex) {
      try {
        metaHandlers = rdb.prepare(
          `SELECT extension_name, model, event_subscriptions
           FROM extension_metadata
           WHERE (event_subscriptions LIKE ? OR event_subscriptions LIKE ?)
           ORDER BY model, extension_name`
        ).all(`%classStr(${targetName}%`, `%tableStr(${targetName}%`) as any[];
      } catch (e) {
        // extension_metadata table may not exist in older databases — non-fatal
        if (process.env.DEBUG_LOGGING === 'true') console.warn('[findEventHandlers] extension_metadata query failed:', e);
      }
    }

    // FTS5 search for SubscribesTo (legacy index only)
    let ftsHandlers: any[] = [];
    if (args.handlerType !== 'delegate' && !attributeIndex) {
      try {
        ftsHandlers = rdb.prepare(
          `SELECT s.name, s.parent_name, s.model, s.source_snippet
           FROM symbols_fts fts JOIN symbols s ON s.id = fts.rowid
           WHERE symbols_fts MATCH ?
           AND s.type = 'method'
           AND (s.source_snippet LIKE ? OR s.source_snippet LIKE ? OR s.source_snippet LIKE ?)
           ORDER BY s.model, s.parent_name, s.name
           LIMIT 51`
        ).all(
          subscribesToFtsMatch(targetName),
          `%SubscribesTo(classStr(${targetName}%`,
          `%SubscribesTo(tableStr(${targetName}%`,
          `%SubscribesTo(formStr(${targetName}%`
        ) as any[];
      } catch {
        // FTS5 query failed — fallback to LIKE
        ftsHandlers = rdb.prepare(
          `SELECT name, parent_name, model, source_snippet FROM symbols
           WHERE type = 'method'
           AND source_snippet LIKE '%SubscribesTo%'
           AND (source_snippet LIKE ? OR source_snippet LIKE ? OR source_snippet LIKE ?)
           ORDER BY model, parent_name, name
           LIMIT 51`
        ).all(
          `%SubscribesTo(classStr(${targetName}%`,
          `%SubscribesTo(tableStr(${targetName}%`,
          `%SubscribesTo(formStr(${targetName}%`
        ) as any[];
      }
    }

    if (ftsHandlers.length > 50) {
      ftsHandlers = ftsHandlers.slice(0, 50);
      notes.push('Showing the first 50 [SubscribesTo] handlers. There are more. Pass method=<event> to narrow.');
    }

    // Delegate subscription search (+= syntax)
    let delegateHandlers: any[] = [];
    if (args.handlerType !== 'static') {
      delegateHandlers = delegateSearch(rdb, targetName, `%${targetName}.on%+=% `);

      // Also: find methods with body referencing delegate attach
      const delegateHandlers2 = delegateSearch(rdb, targetName, `%${targetName}%.on%`);

      for (const h of delegateHandlers2) {
        if (!(delegateHandlers.some(d => d.name === h.name && d.parent_name === h.parent_name))) {
          delegateHandlers.push(h);
        }
      }
      if (delegateHandlers.length > DELEGATE_LIMIT) {
        delegateHandlers = delegateHandlers.slice(0, DELEGATE_LIMIT);
        notes.push(`Showing the first ${DELEGATE_LIMIT} delegate subscriptions. There are more. Pass method=<event> to narrow.`);
      }
    }

    interface HandlerEntry {
      handlerClass: string;
      handlerMethod: string;
      model: string;
      event?: string;
      type: 'static' | 'delegate';
      /** Attribute kind (and form member) for an indexed static handler. */
      kind?: string;
    }

    const byEvent = new Map<string, HandlerEntry[]>();

    // MODEL_SCOPE: handlers in custom models outside the scope are counted, not listed.
    const scopeHidden = { hidden: indexedStatic.hidden, hiddenModels: [...indexedStatic.hiddenModels] };
    const addHandler = (entry: HandlerEntry) => {
      if (isOutOfScope(entry.model)) {
        scopeHidden.hidden++;
        if (!scopeHidden.hiddenModels.includes(entry.model)) scopeHidden.hiddenModels.push(entry.model);
        return;
      }
      const key = entry.event || '(unknown event)';
      if (!byEvent.has(key)) byEvent.set(key, []);
      // Deduplicate
      const list = byEvent.get(key)!;
      if (!list.some(e => e.handlerClass === entry.handlerClass && e.handlerMethod === entry.handlerMethod)) {
        list.push(entry);
      }
    };

    for (const r of indexedStatic.rows) {
      addHandler({
        handlerClass: r.handler_class,
        handlerMethod: r.handler_method,
        model: r.model,
        event: r.event ?? undefined,
        type: 'static',
        kind: describeHandlerKind(r),
      });
    }

    // Parse FTS handlers
    for (const h of ftsHandlers) {
      // Extract event name from SubscribesTo attribute:
      // [SubscribesTo(tableStr(CustTable), delegateStr(CustTable, onInserted))]
      const delegateMatch = (h.source_snippet || '').match(/delegateStr\s*\([^,]+,\s*(\w+)\s*\)/i);
      const eventN = delegateMatch ? delegateMatch[1] : undefined;

      if (args.eventName && eventN && eventKey(eventN) !== eventKey(args.eventName)) continue;

      addHandler({
        handlerClass: h.parent_name || '(unknown)',
        handlerMethod: h.name,
        model: h.model,
        event: eventN,
        type: 'static',
      });
    }

    // Parse metadata handlers
    for (const row of metaHandlers) {
      let subs: string[] = [];
      try { subs = JSON.parse(row.event_subscriptions || '[]'); } catch { /**/ }
      for (const sub of subs) {
        if (sub.toLowerCase().includes(targetName.toLowerCase())) {
          const evMatch = sub.match(/delegateStr\s*\([^,]+,\s*(\w+)\s*\)/i);
          const eventN = evMatch ? evMatch[1] : undefined;
          if (args.eventName && eventN && eventKey(eventN) !== eventKey(args.eventName)) continue;
          addHandler({ handlerClass: row.extension_name, handlerMethod: sub, model: row.model, event: eventN, type: 'static' });
        }
      }
    }

    // Parse delegate handlers
    for (const h of delegateHandlers) {
      const delegateMatch = (h.source_snippet || '').match(new RegExp(`${targetName}\\.(\\w+)\\s*\\+\\s*=`));
      const eventN = delegateMatch ? delegateMatch[1] : undefined;
      if (args.eventName && eventN && eventKey(eventN) !== eventKey(args.eventName)) continue;
      addHandler({ handlerClass: h.parent_name || h.name, handlerMethod: h.name, model: h.model, event: eventN, type: 'delegate' });
    }

    if (byEvent.size === 0) {
      output += `No event handlers found for ${targetName}.\n`;
      if (!xrefCandidates) output += `\nNote: Handler detection reads the symbol index (no cross-reference database answered).`;
      if (!canonicalSymbolName(rdb, targetName, ['table', 'view', 'data-entity', 'class', 'form', 'map'])) {
        output += `\n⚠️ "${targetName}" is not in the symbol index: check the spelling, or index it if it is new. This is no proof that it has no handlers.\n`;
      }
      if (isTable) output += `\nEvents of a table (DataEventType): ${TABLE_EVENTS.join(', ')}\n`;
    } else {
      // Separate static vs delegate for output
      const staticByEvent: typeof byEvent = new Map();
      const delegateByEvent: typeof byEvent = new Map();

      for (const [event, handlers] of byEvent) {
        const statics = handlers.filter(h => h.type === 'static');
        const delegates = handlers.filter(h => h.type === 'delegate');
        if (statics.length > 0) staticByEvent.set(event, statics);
        if (delegates.length > 0) delegateByEvent.set(event, delegates);
      }

      if (staticByEvent.size > 0) {
        output += `Static Event Handlers:\n`;
        for (const [event, handlers] of staticByEvent) {
          output += `  [${event}]\n`;
          for (const h of handlers) {
            output += `    ${h.handlerClass}.${h.handlerMethod} [${h.model}]${h.kind ? ` (${h.kind})` : ''}\n`;
          }
        }
      }

      if (delegateByEvent.size > 0) {
        output += `\nDelegate Subscriptions:\n`;
        for (const [event, handlers] of delegateByEvent) {
          output += `  ${targetName}.${event} →\n`;
          for (const h of handlers) {
            output += `    ${h.handlerClass}.${h.handlerMethod} [${h.model}]\n`;
          }
        }
      }
    }

    if (xrefCandidates) {
      const c = confirmXrefCandidates(rdb, targetName, xrefCandidates.result.handlers, args.eventName);
      output += `\nCross-reference check (${xrefCandidates.source}): ${xrefCandidates.result.handlers.length} candidate(s), ` +
        `${c.confirmed} confirmed by attribute, ${c.dropped} plain reference(s) dropped.\n`;
      const unindexed = applyModelScope(c.unindexed, h => h.module);
      scopeHidden.hidden += unindexed.hidden;
      scopeHidden.hiddenModels = [...new Set([...scopeHidden.hiddenModels, ...unindexed.hiddenModels])];
      c.unindexed = unindexed.kept;
      if (c.unindexed.length > 0) {
        output += `Unconfirmed: these classes reference ${targetName} but are not in the symbol index, so their attribute cannot be read:\n`;
        for (const h of c.unindexed.slice(0, DELEGATE_LIMIT)) {
          output += `    ${h.className}${h.methodName ? `.${h.methodName}` : ''}${h.module ? ` [${h.module}]` : ''}\n`;
        }
        if (c.unindexed.length > DELEGATE_LIMIT) output += `    ... ${c.unindexed.length - DELEGATE_LIMIT} more\n`;
      }
      if (xrefCandidates.result.scanCapped) {
        notes.push(`The cross-reference scan stopped after ${xrefCandidates.result.scanned ?? '?'} references, so the candidate list may be incomplete.`);
      }
    }

    if (notes.length > 0) output += `\n${notes.map(n => `Note: ${n}`).join('\n')}\n`;

    output += modelScopeNote(scopeHidden);
    return { content: [{ type: 'text', text: output }] };
  } catch (error) {
    return {
      content: [
        {
          type: 'text',
          text: `Error finding event handlers: ${error instanceof Error ? error.message : 'Unknown error'}`,
        },
      ],
      isError: true,
    };
  }
}
