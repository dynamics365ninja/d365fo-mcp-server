/**
 * Reads the event_handlers table (see symbolIndex.ts and eventHandlerAttributes.ts).
 *
 * Shared by extension_info(mode="events") and extension_info(mode="coc",
 * includeEventHandlers) so both list the same handlers in the same order: custom
 * models first, then by model, class and method. A capped list always says how many
 * rows there are in total.
 */

import { isCustomModel } from '../../utils/modelClassifier.js';
import { applyModelScope } from '../../utils/modelScope.js';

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

/**
 * The events of a table, as DataEventType names them. The enum has more: those of data entities
 * (`MappingEntityToDataSource`, …) and the `…Lite` ones.
 */
export const TABLE_EVENTS = [
  'Inserting', 'Inserted', 'Updating', 'Updated', 'Deleting', 'Deleted',
  'ValidatingWrite', 'ValidatedWrite', 'ValidatingDelete', 'ValidatedDelete',
  'ValidatingField', 'ValidatedField', 'ValidatingFieldValue', 'ValidatedFieldValue',
  'ModifyingField', 'ModifiedField', 'ModifyingFieldValue', 'ModifiedFieldValue',
  'InitializingRecord', 'InitializedRecord', 'DefaultingField', 'DefaultedField', 'DefaultingRow', 'DefaultedRow',
] as const;

/** `onInserted`, `Inserted` and `inserted` name the same event. */
export function eventKey(event: string | null | undefined): string {
  return (event ?? '').replace(/^on(?=[A-Z])/, '').toLowerCase();
}

export interface EventHandlerQuery {
  rows: EventHandlerRow[];
  total: number;
  /** Rows MODEL_SCOPE left out, and their models. Not in `total`. */
  hidden: number;
  hiddenModels: string[];
}

/**
 * Handlers whose attribute targets `target` (any object kind), optionally narrowed to
 * one event, custom models first, capped at `limit` with the full count in `total`.
 */
export function queryEventHandlers(
  rdb: any,
  target: string,
  opts: { event?: string; limit: number; everyModel?: boolean },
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
    return { rows: [], total: 0, hidden: 0, hiddenModels: [] };
  }
  if (opts.event) {
    const want = eventKey(opts.event);
    rows = rows.filter(r => eventKey(r.event) === want);
  }
  // Before the limit, so rows out of scope take no place of the ones listed.
  const scoped = opts.everyModel ? { kept: rows, hidden: 0, hiddenModels: [] } : applyModelScope(rows, r => r.model);
  rows = scoped.kept;
  const custom = (r: EventHandlerRow) => (isCustomModel(r.model) ? 0 : 1);
  rows = rows
    .map((r, i) => ({ r, i }))
    .sort((a, b) => (custom(a.r) - custom(b.r)) || (a.i - b.i))
    .map(x => x.r);
  return { rows: rows.slice(0, opts.limit), total: rows.length, hidden: scoped.hidden, hiddenModels: scoped.hiddenModels };
}

/** `DataEventHandler, SalesLine.ItemId` style tag for one row. */
export function describeHandlerKind(r: EventHandlerRow): string {
  return r.member ? `${r.kind} on ${r.member}` : r.kind;
}

export interface XrefCandidate {
  className: string;
  methodName?: string;
  module?: string;
  eventName?: string;
}

export interface XrefConfirmation {
  /** Candidates that carry an event handler attribute for the target. */
  confirmed: number;
  /** Candidates in an indexed class with no such attribute: plain references. */
  dropped: number;
  /** Candidates whose class the symbol index does not hold, so their attribute cannot be read. */
  unindexed: XrefCandidate[];
}

/**
 * Sort cross-reference candidates into confirmed handlers, plain references and
 * candidates the index cannot judge. The xref query only knows that a handler-looking
 * class references the target. The attribute in event_handlers says whether it handles
 * one of its events.
 */
export function confirmXrefCandidates(
  rdb: any,
  target: string,
  candidates: XrefCandidate[],
  event?: string,
): XrefConfirmation {
  const handlerKeys = new Set(
    // Every model: a handler out of scope is still a handler, not a plain reference.
    queryEventHandlers(rdb, target, { limit: Number.MAX_SAFE_INTEGER, everyModel: true }).rows
      .map(r => `${r.handler_class}.${r.handler_method}`.toLowerCase()),
  );
  const indexedClasses = new Set<string>();
  const names = [...new Set(candidates.map(c => c.className))];
  try {
    for (let i = 0; i < names.length; i += 500) {
      const chunk = names.slice(i, i + 500);
      const rows = rdb.prepare(
        `SELECT name FROM symbols WHERE type = 'class' AND name IN (${chunk.map(() => '?').join(', ')})`,
      ).all(...chunk) as Array<{ name: string }>;
      for (const r of rows) indexedClasses.add(r.name.toLowerCase());
    }
  } catch {
    // No symbols table: nothing is indexed, every candidate stays unconfirmed.
  }

  const out: XrefConfirmation = { confirmed: 0, dropped: 0, unindexed: [] };
  const want = event ? eventKey(event) : undefined;
  for (const c of candidates) {
    if (handlerKeys.has(`${c.className}.${c.methodName ?? ''}`.toLowerCase())) out.confirmed++;
    else if (indexedClasses.has(c.className.toLowerCase())) out.dropped++;
    else if (!want || !c.eventName || eventKey(c.eventName) === want) out.unindexed.push(c);
  }
  return out;
}
