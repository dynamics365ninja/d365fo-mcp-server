/**
 * The statements of one X++ method body, read from masked source (see xppLexer.ts).
 *
 * It knows the blocks and what opens them, not the expressions inside: that is what the
 * rules about returns, unreachable code and variable scope need. A body it cannot read (a
 * macro where a statement starts, an unclosed bracket, a shape not listed here) gives null,
 * so a rule stays silent instead of guessing.
 */
import { type XppMethod, closingBracketOf, splitTopLevel } from './xppMembers.js';

export interface XppDeclarator { name: string; offset: number; value: string }

interface Base { offset: number; end: number }

export type XppStatement = Base & (
  | { kind: 'block'; body: XppStatement[] }
  | { kind: 'if'; then: XppStatement; otherwise?: XppStatement }
  /** while, while select, for, do. `head` holds what a `for (…)` declares. */
  | { kind: 'loop'; head?: XppStatement; body: XppStatement }
  | { kind: 'switch'; sections: Array<{ isDefault: boolean; body: XppStatement[] }> }
  | { kind: 'try'; body: XppStatement; catches: XppStatement[]; last?: XppStatement }
  /** using, changecompany, unchecked: the body runs once. */
  | { kind: 'wrapped'; head?: XppStatement; body: XppStatement }
  | { kind: 'jump'; word: 'return' | 'throw' | 'break' | 'continue' | 'retry' }
  | { kind: 'declaration'; type: string; isConst: boolean; names: XppDeclarator[] }
  | { kind: 'function'; name: string; params: string; body: XppStatement[] }
  | { kind: 'other'; text: string }
);

const NOT_A_TYPE = /^(?:return|throw|new|else|do|next|case|in|try|finally|select|while|if|for|switch|catch|using|changecompany|unchecked|delete_from|insert_recordset|update_recordset|ttsbegin|ttscommit|ttsabort|flush|print|pause|breakpoint|break|continue|retry|default|super|this|window|null|true|false|static|delegate|index|from|where|join|exists|notexists|outer|group|order|setting|var\s)$/i;
const DECLARATION = /^((?:const|static|readonly)\s+)*([A-Za-z_][\w.]*(?:<[\w.,<>\s[\]]*>)?(?:\s+\d+)?(?:\s*\[\s*\])?)\s+([A-Za-z_]\w*)\s*(?=$|[=,[])/i;
const FUNCTION = /^(?:static\s+)?([A-Za-z_][\w.]*)(?:\s+\d+)?\s+([A-Za-z_]\w*)\s*\(/i;

class Unreadable extends Error {}

class Reader {
  private i = 0;
  constructor(private readonly text: string) {}

  readAll(): XppStatement[] {
    const out = this.list(this.text.length);
    return out;
  }

  private skip(): void {
    while (this.i < this.text.length && /\s/.test(this.text[this.i])) this.i++;
  }

  private word(): string {
    return /^[A-Za-z_]\w*/.exec(this.text.slice(this.i, this.i + 40))?.[0].toLowerCase() ?? '';
  }

  /** Statements up to `end`, the offset of the closing brace. */
  private list(end: number): XppStatement[] {
    const out: XppStatement[] = [];
    for (;;) {
      this.skip();
      if (this.i >= end) return out;
      if (this.text[this.i] === ';') { this.i++; continue; }
      out.push(this.statement(end));
    }
  }

  private block(): XppStatement {
    const offset = this.i;
    const close = closingBracketOf(this.text, offset);
    if (close < 0) throw new Unreadable();
    this.i++;
    const body = this.list(close);
    this.i = close + 1;
    return { kind: 'block', offset, end: this.i, body };
  }

  /** The `(…)` at the cursor, without the brackets. */
  private parens(): { text: string; offset: number } {
    this.skip();
    if (this.text[this.i] !== '(') throw new Unreadable();
    const close = closingBracketOf(this.text, this.i);
    if (close < 0) throw new Unreadable();
    const inner = { text: this.text.slice(this.i + 1, close), offset: this.i + 1 };
    this.i = close + 1;
    return inner;
  }

  private nested(end: number): XppStatement {
    this.skip();
    if (this.i >= end) throw new Unreadable();
    if (this.text[this.i] === ';') return { kind: 'other', text: '', offset: this.i, end: ++this.i };
    return this.statement(end);
  }

  private statement(end: number): XppStatement {
    const offset = this.i;
    const ch = this.text[offset];
    if (ch === '{') return this.block();
    if (ch === '#') throw new Unreadable();
    const word = this.word();
    const done = <T extends object>(s: T): T & Base => ({ ...s, offset, end: this.i });
    switch (word) {
      case 'if': {
        this.i += 2;
        this.parens();
        const then = this.nested(end);
        const back = this.i;
        this.skip();
        if (this.word() !== 'else') { this.i = back; return done({ kind: 'if', then }); }
        this.i += 4;
        return done({ kind: 'if', then, otherwise: this.nested(end) });
      }
      case 'while': {
        this.i += 5;
        this.skip();
        if (this.text[this.i] === '(') this.parens();
        else {
          // `while select … { }`, or one statement without braces, which cannot be told apart
          // from the select; it is read as part of it.
          for (; this.i < end && !/[{;]/.test(this.text[this.i]); this.i++) {
            if (/[([]/.test(this.text[this.i])) this.parensOrIndex();
          }
          if (this.i >= end) throw new Unreadable();
        }
        return done({ kind: 'loop', body: this.nested(end) });
      }
      case 'for': {
        this.i += 3;
        const head = this.parens();
        return done({ kind: 'loop', head: this.declarationIn(head.text.split(';', 1)[0], head.offset), body: this.nested(end) });
      }
      case 'do': {
        this.i += 2;
        const body = this.nested(end);
        this.skip();
        if (this.word() !== 'while') throw new Unreadable();
        this.i += 5;
        this.parens();
        return done({ kind: 'loop', body });
      }
      case 'switch': {
        this.i += 6;
        this.parens();
        this.skip();
        return this.sections(offset);
      }
      case 'try': {
        this.i += 3;
        const body = this.nested(end);
        const catches: XppStatement[] = [];
        let last: XppStatement | undefined;
        for (;;) {
          const back = this.i;
          this.skip();
          const next = this.word();
          if (next === 'catch') {
            this.i += 5;
            this.skip();
            if (this.text[this.i] === '(') this.parens();
            catches.push(this.nested(end));
          } else if (next === 'finally') {
            this.i += 7;
            last = this.nested(end);
          } else { this.i = back; break; }
        }
        return done({ kind: 'try', body, catches, last });
      }
      case 'using':
      case 'changecompany':
      case 'unchecked': {
        this.i += word.length;
        const head = this.parens();
        return done({ kind: 'wrapped', head: this.declarationIn(head.text, head.offset), body: this.nested(end) });
      }
      case 'else': case 'catch': case 'finally': case 'case':
        throw new Unreadable();
      case 'return': case 'throw': case 'break': case 'continue': case 'retry': {
        this.simple(end);
        return done({ kind: 'jump', word });
      }
    }
    return this.simple(end);
  }

  private parensOrIndex(): void {
    const close = closingBracketOf(this.text, this.i);
    if (close < 0) throw new Unreadable();
    this.i = close;
  }

  private sections(offset: number): XppStatement {
    if (this.text[this.i] !== '{') throw new Unreadable();
    const close = closingBracketOf(this.text, this.i);
    if (close < 0) throw new Unreadable();
    this.i++;
    const sections: Array<{ isDefault: boolean; body: XppStatement[] }> = [];
    for (;;) {
      this.skip();
      if (this.i >= close) break;
      if (this.text[this.i] === ';') { this.i++; continue; }
      const word = this.word();
      if (word === 'case' || (word === 'default' && /^default\s*:(?!:)/i.test(this.text.slice(this.i, this.i + 60)))) {
        this.i += word.length;
        for (; this.i < close; this.i++) {
          const ch = this.text[this.i];
          if (ch === '(' || ch === '[') this.parensOrIndex();
          else if (ch === ':' && this.text[this.i + 1] === ':') this.i++;
          // `case a ? b : c` does not occur; a single colon ends the label.
          else if (ch === ':') break;
        }
        this.i++;
        sections.push({ isDefault: word === 'default', body: [] });
        continue;
      }
      if (!sections.length) throw new Unreadable();
      sections[sections.length - 1].body.push(this.statement(close));
    }
    this.i = close + 1;
    return { kind: 'switch', sections, offset, end: this.i };
  }

  /** Everything else ends at the `;`; a local function ends at its `}`. */
  private simple(end: number): XppStatement {
    const offset = this.i;
    for (; this.i < end; this.i++) {
      const ch = this.text[this.i];
      if (ch === '(' || ch === '[') this.parensOrIndex();
      else if (ch === ';') {
        const text = this.text.slice(offset, this.i);
        this.i++;
        return this.declarationIn(text, offset, this.i) ?? { kind: 'other', text, offset, end: this.i };
      } else if (ch === '{') {
        const header = FUNCTION.exec(this.text.slice(offset, this.i));
        if (!header || NOT_A_TYPE.test(header[1])) throw new Unreadable();
        const open = offset + header[0].length - 1;
        const params = this.text.slice(open + 1, closingBracketOf(this.text, open));
        const block = this.block() as XppStatement & { kind: 'block' };
        return { kind: 'function', name: header[2], params, body: block.body, offset, end: this.i };
      } else if (ch === '}' || ch === ')' || ch === ']') throw new Unreadable();
    }
    throw new Unreadable();
  }

  private declarationIn(text: string, offset: number, end = offset + text.length): (XppStatement & { kind: 'declaration' }) | undefined {
    const m = DECLARATION.exec(text);
    if (!m || NOT_A_TYPE.test(m[2].split(/\s/, 1)[0]) || NOT_A_TYPE.test(m[3])) return undefined;
    const names: XppDeclarator[] = [];
    // The lookahead keeps the match short: it ends in the name and the space after it.
    const at = m[0].trimEnd().length - m[3].length;
    let cursor = at;
    for (const item of splitTopLevel(text.slice(at))) {
      const part = /^([A-Za-z_]\w*)\s*(?:\[[^\]]*\]\s*)?(?:=([\s\S]*))?$/.exec(item);
      if (!part) return undefined;
      const found = text.indexOf(part[1], cursor);
      names.push({ name: part[1], offset: offset + found, value: (part[2] ?? '').trim() });
      cursor = found + item.length;
    }
    return { kind: 'declaration', type: m[2].trim(), isConst: /\bconst\b/i.test(m[0].slice(0, m[0].length - m[3].length)), names, offset, end };
  }
}

/** The statements of a masked method body, or null when it cannot be read. Offsets count from the start of `body`. */
export function readStatements(body: string): XppStatement[] | null {
  try {
    return new Reader(body).readAll();
  } catch (e) {
    if (e instanceof Unreadable) return null;
    throw e;
  }
}

const read = new WeakMap<XppMethod, XppStatement[] | null>();

/** readStatements for a method, read once for all rules that ask. */
export function statementsOf(method: XppMethod): XppStatement[] | null {
  let found = read.get(method);
  if (found === undefined) read.set(method, found = readStatements(method.body));
  return found;
}

/** All statements at any depth. */
export function* everyStatement(list: XppStatement[]): Generator<XppStatement> {
  for (const s of list) {
    yield s;
    yield* everyStatement(childStatements(s));
  }
}

/** The statements directly inside one, in source order. */
export function childStatements(s: XppStatement): XppStatement[] {
  switch (s.kind) {
    case 'block': return s.body;
    case 'if': return s.otherwise ? [s.then, s.otherwise] : [s.then];
    case 'loop': return s.head ? [s.head, s.body] : [s.body];
    case 'switch': return s.sections.flatMap(section => section.body);
    case 'try': return [s.body, ...s.catches, ...(s.last ? [s.last] : [])];
    case 'wrapped': return s.head ? [s.head, s.body] : [s.body];
    case 'function': return s.body;
    default: return [];
  }
}
