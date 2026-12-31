/**
 * The members of an X++ class, read from masked source (see xppLexer.ts).
 *
 * Not a parser of statements: it knows where a class, a field and a method start and
 * end, which modifiers and attributes they carry, and what the parameters are. That is
 * enough for the rules that decide from a header, and it never guesses — a member it
 * cannot read is left out, so a rule stays silent instead of being wrong.
 *
 * It reads both layouts that occur: a pasted class with its methods inside the braces,
 * and the AOT layout, where the declaration is one block and every method follows as a
 * block of its own.
 */

export interface XppParameter {
  /** As written, without the default value: `str`, `CustTable`, `System.String`. */
  type: string;
  name: string;
  optional: boolean;
}

export interface XppMethod {
  /** Lower case, in source order. */
  modifiers: string[];
  returnType: string;
  name: string;
  /** Null when a parameter could not be read. */
  params: XppParameter[] | null;
  /** The attribute text in front of the header, masked. */
  attributes: string;
  attributesOffset: number;
  /** Offset of the first character of the header, after the attributes. */
  offset: number;
  /** Offset of the `{`, and the masked body without the outer braces. */
  bodyOffset: number;
  body: string;
}

export interface XppField {
  text: string;
  offset: number;
}

export interface XppClass {
  kind: 'class' | 'interface';
  modifiers: string[];
  name: string;
  /** The rest of the header after the name: `extends X implements Y`. */
  tail: string;
  attributes: string;
  attributesOffset: number;
  offset: number;
  /** The block has `#if` or a macro in it, so `fields` can hold what is never compiled, or both sides of an #if. */
  conditional: boolean;
  fields: XppField[];
  methods: XppMethod[];
}

export interface XppMembers {
  classes: XppClass[];
  /** Methods that stand in front of any class, as when only a method is pasted. */
  looseMethods: XppMethod[];
}

const MODIFIER = '(?:public|protected|private|internal|static|final|abstract|delegate|display|edit|server|client)';
const METHOD = new RegExp(
  `^((?:${MODIFIER}\\s+)*)([A-Za-z_][\\w.]*(?:\\s+\\d+)?(?:<[^()]*>)?(?:\\[\\])?)\\s+([A-Za-z_]\\w*)\\s*\\(([\\s\\S]*)\\)$`, 'i');
const CLASS = /^((?:(?:public|protected|private|internal|static|final|abstract)\s+)*)(class|interface)\s+([A-Za-z_]\w*)([\s\S]*)$/i;
const PARAMETER = /^((?:const\s+|byref\s+)?[A-Za-z_][\w.]*(?:<.*>)?(?:\s+\d+)?(?:\[[^\]]*\])?)\s+([A-Za-z_]\w*)\s*(?:\[[^\]]*\]\s*)?(=[\s\S]*)?$/;

/** Offset of the bracket that closes the one at `open`, or -1. */
export function closingBracketOf(masked: string, open: number): number {
  const openCh = masked[open];
  const closeCh = openCh === '(' ? ')' : openCh === '[' ? ']' : '}';
  let depth = 0;
  for (let i = open; i < masked.length; i++) {
    if (masked[i] === openCh) depth++;
    else if (masked[i] === closeCh && --depth === 0) return i;
  }
  return -1;
}

/** Items of a comma-separated list at bracket depth zero; an empty list has none. */
export function splitTopLevel(list: string): string[] {
  const items: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < list.length; i++) {
    const ch = list[i];
    if (ch === '(' || ch === '[' || ch === '{') depth++;
    else if (ch === ')' || ch === ']' || ch === '}') depth--;
    else if (ch === ',' && depth === 0) {
      items.push(list.slice(from, i).trim());
      from = i + 1;
    }
  }
  const last = list.slice(from).trim();
  if (last || items.length) items.push(last);
  return items;
}

/** The length of the attributes and macro lines a member starts with. */
function leadLength(header: string): { attributes: number; total: number; start: number } {
  let i = 0;
  let attributes = 0;
  let start = -1;
  for (;;) {
    while (i < header.length && /\s/.test(header[i])) i++;
    if (header[i] === '[') {
      const close = closingBracketOf(header, i);
      if (close < 0) break;
      if (start < 0) start = i;
      i = close + 1;
      attributes = i;
    } else if (header[i] === '#') {
      // `#ISOCountryRegionCodes` or `#define.X(5)`: a macro line has no terminator.
      while (i < header.length && header[i] !== '\n') i++;
      // `[DataMember] #ParmMethod(X)`: the attribute belongs to the method in the macro.
      attributes = 0;
      start = -1;
    } else break;
  }
  return { attributes, total: i, start: Math.max(start, 0) };
}

function parameters(list: string): XppParameter[] | null {
  const out: XppParameter[] = [];
  for (const item of splitTopLevel(list)) {
    // An attribute on a parameter is legal and does not matter here.
    const m = PARAMETER.exec(item.replace(/^\s*\[[^\]]*\]\s*/, ''));
    if (!m) return null;
    out.push({ type: m[1].trim(), name: m[2], optional: m[3] !== undefined });
  }
  return out;
}

export function readMembers(masked: string): XppMembers {
  const result: XppMembers = { classes: [], looseMethods: [] };
  // The masker keeps the comment markers; a header is easier to read without them.
  const text = masked.replace(/\/\/|\/\*|\*\//g, '  ');

  const scan = (from: number, to: number, inside: XppClass | undefined): void => {
    let start = from;
    let parens = 0;
    for (let i = from; i < to; i++) {
      const ch = text[i];
      if (ch === '(' || ch === '[') parens++;
      else if (ch === ')' || ch === ']') parens--;
      else if (ch === ';' && parens <= 0) {
        if (inside) {
          const lead = leadLength(text.slice(start, i));
          const field = text.slice(start + lead.total, i).trim();
          if (field) inside.fields.push({ text: field, offset: start + lead.total });
        }
        start = i + 1;
      } else if (ch === '{') {
        const close = closingBracketOf(text, i);
        const end = close < 0 ? to : close;
        const raw = text.slice(start, i);
        const lead = leadLength(raw);
        const header = raw.slice(lead.total).trimEnd();
        const offset = start + lead.total;
        const attributes = raw.slice(lead.start, lead.attributes);
        const attributesOffset = start + lead.start;
        const cls = CLASS.exec(header);
        const method = cls ? null : METHOD.exec(header);
        if (cls) {
          const found: XppClass = {
            kind: cls[2].toLowerCase() as XppClass['kind'],
            modifiers: cls[1].toLowerCase().split(/\s+/).filter(Boolean),
            name: cls[3], tail: cls[4], attributes, attributesOffset, offset,
            conditional: /#(?:if|ifnot|localmacro)\b/i.test(text.slice(i + 1, end)), fields: [], methods: [],
          };
          result.classes.push(found);
          scan(i + 1, end, found);
        } else if (method) {
          // Without a return type the last modifier is read as one: it is not known then.
          const typeIsModifier = new RegExp(`^${MODIFIER}$`, 'i').test(method[2]);
          const owner = inside ?? result.classes[result.classes.length - 1];
          (owner?.methods ?? result.looseMethods).push({
            modifiers: `${method[1]} ${typeIsModifier ? method[2] : ''}`.toLowerCase().split(/\s+/).filter(Boolean),
            returnType: typeIsModifier ? '' : method[2],
            name: method[3],
            params: parameters(method[4]),
            attributes, attributesOffset, offset,
            bodyOffset: i,
            body: text.slice(i + 1, end),
          });
        }
        i = end;
        start = end + 1;
        parens = 0;
      }
    }
  };
  scan(0, text.length, undefined);
  return result;
}

/** Every method of the source with the class it belongs to. */
export function methodsWithOwner(members: XppMembers): Array<{ method: XppMethod; owner?: XppClass }> {
  return [
    ...members.looseMethods.map(method => ({ method })),
    ...members.classes.flatMap(owner => owner.methods.map(method => ({ method, owner }))),
  ];
}

const NOT_A_TYPE = /^(?:return|throw|new|else|do|next|case|in|try|finally|select|while|if|for|switch|catch|using|changecompany|unchecked)$/i;

/**
 * The body with its local functions blanked, same length. A `return` in a local
 * function belongs to that function.
 */
export function withoutLocalFunctions(body: string): string {
  let out = body;
  for (const m of body.matchAll(/([A-Za-z_][\w.]*)(?:\s+\d+)?\s+([A-Za-z_]\w*)\s*(\()/g)) {
    if (NOT_A_TYPE.test(m[1]) || NOT_A_TYPE.test(m[2])) continue;
    const close = closingBracketOf(body, m.index + m[0].length - 1);
    if (close < 0) continue;
    const brace = /^\s*\{/.exec(body.slice(close + 1));
    if (!brace) continue;
    const open = close + brace[0].length;
    const end = closingBracketOf(body, open);
    if (end < 0) continue;
    out = out.slice(0, m.index) + body.slice(m.index, end + 1).replace(/[^\n]/g, ' ') + out.slice(end + 1);
  }
  return out;
}
