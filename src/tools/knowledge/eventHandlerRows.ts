/**
 * Reads the event_handlers table (see symbolIndex.ts and eventHandlerAttributes.ts).
 *
 * Shared by extension_info(mode="events") and extension_info(mode="coc",
 * includeEventHandlers) so both list the same handlers in the same order: custom
 * models first, then by model, class and method. A capped list always says how many
 * rows there are in total.
 */

import { isCustomModel } from '../../utils/modelClassifier.js';

export interface EventHandlerRow {
  handler_class: string;
  handler_method: string;
  model: string;
  kind: string;
  target_kind: string | null;
  target: string;
  member: string | null;
  event: string | null;
  attribute: string | null;
}

/**
 * True when the index holds event handler rows. An index built before the table
 * existed gets the table on open but stays empty until it is rebuilt, and an empty
 * table must not be read as "no handlers anywhere".
 */
export function eventHandlersIndexed(rdb: any): boolean {
  try {
    return !!rdb.prepare('SELECT 1 AS x FROM event_handlers LIMIT 1').get();
  } catch {
    return false;
  }
}

/** `onInserted`, `Inserted` and `inserted` name the same event. */
export function eventKey(event: string | null | undefined): string {
  return (event ?? '').replace(/^on(?=[A-Z])/, '').toLowerCase();
}

export interface EventHandlerQuery {
  rows: EventHandlerRow[];
  total: number;
}

/**
 * Handlers whose attribute targets `target` (any object kind), optionally narrowed to
 * one event, custom models first, capped at `limit` with the full count in `total`.
 */
export function queryEventHandlers(
  rdb: any,
  target: string,
  opts: { event?: string; limit: number },
): EventHandlerQuery {
  let rows: EventHandlerRow[] = [];
  try {
    rows = rdb.prepare(
      `SELECT handler_class, handler_method, model, kind, target_kind, target, member, event, attribute
         FROM event_handlers
        WHERE target = ? COLLATE NOCASE
        ORDER BY model, handler_class, handler_method`,
    ).all(target) as EventHandlerRow[];
  } catch {
    return { rows: [], total: 0 };
  }
  if (opts.event) {
    const want = eventKey(opts.event);
    rows = rows.filter(r => eventKey(r.event) === want);
  }
  const custom = (r: EventHandlerRow) => (isCustomModel(r.model) ? 0 : 1);
  rows = rows
    .map((r, i) => ({ r, i }))
    .sort((a, b) => (custom(a.r) - custom(b.r)) || (a.i - b.i))
    .map(x => x.r);
  return { rows: rows.slice(0, opts.limit), total: rows.length };
}

/** `DataEventHandler, SalesLine.ItemId` style tag for one row. */
export function describeHandlerKind(r: EventHandlerRow): string {
  return r.member ? `${r.kind} on ${r.member}` : r.kind;
}
