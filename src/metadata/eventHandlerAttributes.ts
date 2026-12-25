/**
 * Event handler attributes on X++ methods.
 *
 * A static event handler is an ordinary class method marked with one of these
 * attributes. Only `SubscribesTo` used to be recognised, so the handlers written with
 * the form, data and pre/post attributes (the majority in most custom code) were
 * invisible without a cross-reference database and the answer read as "no handlers".
 *
 *   [SubscribesTo(tableStr(CustTable), delegateStr(CustTable, onInserted))]
 *   [DataEventHandler(tableStr(CustTable), DataEventType::Inserted)]
 *   [FormEventHandler(formStr(SalesTable), FormEventType::Initialized)]
 *   [FormDataSourceEventHandler(formDataSourceStr(SalesTable, SalesLine), FormDataSourceEventType::Written)]
 *   [FormDataFieldEventHandler(formDataFieldStr(SalesTable, SalesLine, ItemId), FormDataFieldEventType::Modified)]
 *   [FormControlEventHandler(formControlStr(SalesTable, LineStripNew), FormControlEventType::Clicked)]
 *   [PreHandlerFor(classStr(SalesFormLetter), methodStr(SalesFormLetter, run))]
 *   [PostHandlerFor(tableStr(SalesLine), tableMethodStr(SalesLine, insert))]
 *
 * The compiler accepts any casing and any whitespace (line breaks included) inside the
 * attribute, and several attributes can share one bracket or stack on one method.
 */

export const EVENT_HANDLER_ATTRIBUTES = [
  'SubscribesTo',
  'DataEventHandler',
  'FormEventHandler',
  'FormDataSourceEventHandler',
  'FormDataFieldEventHandler',
  'FormControlEventHandler',
  'PreHandlerFor',
  'PostHandlerFor',
] as const;

export type EventHandlerKind = typeof EVENT_HANDLER_ATTRIBUTES[number];

export interface EventHandlerAttribute {
  kind: EventHandlerKind;
  /** table, class, form, view, data-entity, map, query or unknown (from the xxxStr intrinsic). */
  targetKind: string;
  /** The object whose event is handled (CustTable, SalesTable, SalesFormLetter). */
  target: string;
  /** Data source, data source.field or control for the form attributes. */
  member?: string;
  /** Delegate, DataEventType / Form*EventType member, or the pre/post method name. */
  event?: string;
  /** The attribute as written, whitespace collapsed: `DataEventHandler(tableStr(CustTable), DataEventType::Inserted)`. */
  raw: string;
}

const KIND_BY_LOWER = new Map(EVENT_HANDLER_ATTRIBUTES.map(k => [k.toLowerCase(), k]));

const ATTRIBUTE_START = new RegExp(`\\b(${EVENT_HANDLER_ATTRIBUTES.join('|')})\\s*\\(`, 'gi');

/** Cheap pre-test so the indexer only parses the few methods that can carry one. */
export function mayHaveEventHandlerAttribute(source: string | undefined | null): boolean {
  return !!source && /subscribesto|eventhandler|handlerfor/i.test(source);
}

const TARGET_KIND: Record<string, string> = {
  tablestr: 'table',
  tablemethodstr: 'table',
  tablestaticmethodstr: 'table',
  classstr: 'class',
  methodstr: 'class',
  staticmethodstr: 'class',
  formstr: 'form',
  formdatasourcestr: 'form',
  formdatafieldstr: 'form',
  formcontrolstr: 'form',
  formmethodstr: 'form',
  viewstr: 'view',
  dataentityviewstr: 'data-entity',
  mapstr: 'map',
  querystr: 'query',
};

/** Split `a, b(c, d), e` at its top-level commas. */
function splitTopLevel(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    else if (ch === ',' && depth === 0) {
      parts.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(text.slice(start).trim());
  return parts.filter(p => p.length > 0);
}

/** `tableStr(CustTable)` → { fn: 'tablestr', args: ['CustTable'] }, else null. */
function intrinsic(text: string): { fn: string; args: string[] } | null {
  const m = /^(\w+)\s*\(([\s\S]*)\)$/.exec(text.trim());
  if (!m) return null;
  return { fn: m[1].toLowerCase(), args: splitTopLevel(m[2]).map(a => a.replace(/^['"]|['"]$/g, '')) };
}

/** The argument text of the call that opens at `open` (index of its '('), or null when unbalanced. */
function callArguments(source: string, open: number): string | null {
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    const ch = source[i];
    if (ch === '(') depth++;
    else if (ch === ')') {
      depth--;
      if (depth === 0) return source.slice(open + 1, i);
    }
  }
  return null;
}

/**
 * Every event handler attribute on a method. Reads only the part before the method
 * body, so a string or a comment inside the body cannot produce a false handler.
 */
export function parseEventHandlerAttributes(source: string | undefined | null): EventHandlerAttribute[] {
  if (!mayHaveEventHandlerAttribute(source)) return [];
  // Comments go first: a commented-out attribute does not count, and a brace in a doc
  // comment ({@link ...}) above the attribute is not the start of the body.
  const text = (source as string)
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/[^\n]*/g, ' ');
  const bodyStart = text.indexOf('{');
  const header = bodyStart === -1 ? text : text.slice(0, bodyStart);

  const found: EventHandlerAttribute[] = [];
  ATTRIBUTE_START.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = ATTRIBUTE_START.exec(header)) !== null) {
    // Attributes only live inside [ ... ]. Skip a match that is not in an open bracket.
    const before = header.slice(0, m.index);
    if (before.lastIndexOf('[') <= before.lastIndexOf(']')) continue;

    const kind = KIND_BY_LOWER.get(m[1].toLowerCase());
    const argText = callArguments(header, m.index + m[0].length - 1);
    if (!kind || argText === null) continue;

    const [first, second] = splitTopLevel(argText);
    const targetCall = first ? intrinsic(first) : null;
    if (!targetCall || targetCall.args.length === 0) continue;

    const attr: EventHandlerAttribute = {
      kind,
      targetKind: TARGET_KIND[targetCall.fn] ?? 'unknown',
      target: targetCall.args[0],
      raw: `${kind}(${argText.replace(/\s+/g, ' ').trim()})`,
    };
    if (targetCall.args.length > 1) attr.member = targetCall.args.slice(1).join('.');

    if (second) {
      const eventCall = intrinsic(second);
      if (eventCall && eventCall.args.length > 0) {
        // delegateStr(X, onInserted), methodStr(X, run), tableMethodStr(X, insert)
        attr.event = eventCall.args[eventCall.args.length - 1];
      } else {
        // DataEventType::Inserted, FormEventType::Initialized
        const enumValue = /::\s*(\w+)\s*$/.exec(second);
        attr.event = enumValue ? enumValue[1] : second;
      }
    }
    found.push(attr);
  }
  return found;
}
