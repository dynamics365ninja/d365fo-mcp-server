/**
 * Syntax errors one can see without knowing a single name. The compiler reports them as
 * "';' expected" or "Invalid token", often a line after the mistake, and stops there.
 * Messages read from xppc 7.0.8358.21; the shapes are measured against every file shipped
 * with 10.0.50.
 *
 *   LEX001  a string that is not closed on its line; a bracket that is not closed before the
 *           end of the statement; a statement without its semicolon; a `$` outside a string;
 *           #if without #endif; a date literal with a day or month that does not exist, or
 *           written with "/"; `a ? b : c` as a statement; an index on a method result
 */
import { scanXpp } from '../../utils/xppLexer.js';
import type { Report } from './memberShapeRules.js';

/** Words that can follow a `)` on the next line and continue the statement or start the one it guards. */
const CONTINUES = /^(?:where|join|exists|notexists|outer|order|group|index|setting|from|else|as|is|like|in|select|while|for|if|do|switch|try|return|throw|break|continue|retry|using|changecompany|unchecked|next|and|or|by|asc|desc|mod|div|extends|implements|delete_from|insert_recordset|update_recordset|ttsbegin|ttscommit|ttsabort|flush|print|super|this|crosscompany|validtimestate|forupdate|public|private|protected|internal|static|final|abstract|class|interface|delegate|display|edit|server|client|void|const|var|hint|firstonly|sum|count|avg|minof|maxof)$/i;

function checkStrings(code: string, report: Report): boolean {
  for (const span of scanXpp(code).spans) {
    if (span.kind !== 'string' || span.verbatim) continue;
    const text = code.slice(span.start, span.end);
    const newline = text.indexOf('\n');
    if (newline < 0 && text.length > 1 && text.endsWith(span.quote ?? '')) continue;
    // A line that ends in a backslash continues the string.
    if (newline >= 0 && /\\\r?$/.test(text.slice(0, newline))) continue;
    report('LEX001', span.start, `This string is not closed on its line ("Unterminated string constant"): add the ${span.quote} at its end, ` +
      'or write a quote inside it with a backslash. A text over several lines is joined with +, or starts with @.');
    return true;
  }
  return false;
}

function checkBrackets(masked: string, report: Report): boolean {
  const open: Array<{ ch: string; at: number }> = [];
  for (let i = 0; i < masked.length; i++) {
    const ch = masked[i];
    if (ch === '(' || ch === '[') open.push({ ch, at: i });
    else if (ch === ')' || ch === ']') {
      const last = open.pop();
      if (!last || last.ch !== (ch === ')' ? '(' : '[')) {
        report('LEX001', i, `This "${ch}" closes nothing: remove it, or add the bracket it belongs to.`);
        return true;
      }
    } else if ((ch === ';' || ch === '{' || ch === '}') && open.length) {
      const { ch: which, at } = open[open.length - 1];
      if (ch === ';' && which === '(' && /\bfor\s*$/i.test(masked.slice(Math.max(0, at - 200), at))) continue;
      report('LEX001', at, `This "${which}" is not closed before the end of the statement ("'${which === '(' ? ')' : ']'}' expected").`);
      return true;
    }
  }
  return false;
}

function checkMissingSemicolon(masked: string, report: Report): void {
  const text = masked.replace(/\/\/|\/\*|\*\//g, '  ');
  // `foo(â€¦)` or a value at the end of a line, and a new statement `name.x(`, `name(`, `Name::x(` or `x = ` on the next.
  for (const m of text.matchAll(/([\w'"\])])[ \t]*\r?\n\s*([A-Za-z_]\w*)\s*(?:\.\s*\w+\s*\(|::\s*\w+\s*\(|\(|=(?!=))/g)) {
    const at = m.index;
    if (CONTINUES.test(m[2])) continue;
    const before = text.slice(Math.max(0, text.lastIndexOf('\n', at) + 1), at + 1).trim();
    if (!STATEMENT.test(before) || /\b(?:new|as|is|in|like|mod|div|and|or)$/i.test(before)) continue;
    if (/^(?:else|do|try|finally|catch|case|default|if|for|while|switch|using|select|return|throw|delete_from|insert_recordset|update_recordset|#|\[)/i.test(before)) continue;
    // The statement must have started on this line: the line before it ended one.
    const previous = text.slice(0, text.lastIndexOf('\n', at)).trimEnd();
    if (previous && !/[;{}]$/.test(previous)) continue;
    report('LEX001', at, 'The statement on this line has no ";" at its end ("\';\' expected").');
    return;
  }
}

/** A whole call or assignment on one line, brackets balanced. */
const STATEMENT = /^(?:[A-Za-z_]\w*(?:(?:\.|::)\w+)*\s*\([^{};]*\)|(?:[A-Za-z_][\w.]*\s+)?[A-Za-z_][\w.]*\s*=(?!=)[^{};]*[\w'")\]])$/;

function checkTokens(masked: string, report: Report): void {
  const dollar = /(?<![\w#$])\$(?!\w*["'{])|\w\s+\$\s+\w/.exec(masked);
  if (dollar) report('LEX001', dollar.index, 'X++ has no "$" outside a string ("Invalid token \'$\'"): remove it.');

  const opens = [...masked.matchAll(/#if(?:not)?\b/gi)];
  const closes = masked.match(/#endif\b/gi)?.length ?? 0;
  if (opens.length > closes) {
    report('LEX001', opens[opens.length - 1].index, `There are ${opens.length} #if and ${closes} #endif: every #if needs its #endif.`);
  }

  for (const m of masked.matchAll(/(?<![\w\\.'"])(\d{1,2})\\(\d{1,2})\\(\d{1,4})(?![\w\\])/g)) {
    const [day, month] = [Number(m[1]), Number(m[2])];
    if (month >= 1 && month <= 12 && day >= 1 && day <= new Date(2024, month, 0).getDate()) continue;
    report('LEX001', m.index, `${m[0]} is no date: a date literal is day\\month\\year, such as 31\\12\\2026.`);
  }
  for (const m of masked.matchAll(/(?<![\w.])date\s+\w+\s*=\s*(\d{1,2}\s*[/-]\s*\d{1,2}\s*[/-]\s*\d{4})\s*;/gi)) {
    report('LEX001', m.index, `${m[1]} is a calculation, not a date: write day\\month\\year with backslashes, such as 31\\12\\2026.`);
  }

  for (const m of masked.matchAll(/\?/g)) {
    const start = Math.max(masked.lastIndexOf(';', m.index), masked.lastIndexOf('{', m.index), masked.lastIndexOf('}', m.index));
    if (start < 0 || !/^\s*(?:[A-Za-z_][\w.]*(?:\([^()]*\))?|\([^()]*\))\s*$/.test(masked.slice(start + 1, m.index))) continue;
    if (/^\s*(?:return|throw|case)\b/i.test(masked.slice(start + 1, m.index))) continue;
    report('LEX001', start + 1 + masked.slice(start + 1).search(/\S/), '"? :" gives a value and cannot stand as a statement: write if (…) { … } else { … }.');
  }

  for (const m of masked.matchAll(/\)[ \t]*(?:\+\+|--)[ \t]*[;)]/g)) {
    report('LEX001', m.index, 'The result of a call is no variable, so ++ and -- cannot change it: assign it to a variable first.');
  }

  for (const m of masked.matchAll(/\)[ \t]*\[/g)) {
    const open = openingBracketOf(masked, m.index);
    const name = open < 0 ? null : /([A-Za-z_]\w*)\s*$/.exec(masked.slice(Math.max(0, open - 100), open));
    if (!name || /^(?:if|while|for|switch|catch|in|return|case|using)$/i.test(name[1])) continue;
    report('LEX001', open - name[0].length, `The result of ${name[1]}() cannot be indexed: assign it to a variable first. A container is read with conPeek(), a character with subStr().`);
  }
}

/** Offset of the `(` that the `)` at `close` belongs to, or -1. */
function openingBracketOf(masked: string, close: number): number {
  let depth = 0;
  for (let i = close; i >= 0; i--) {
    if (masked[i] === ')') depth++;
    else if (masked[i] === '(' && --depth === 0) return i;
  }
  return -1;
}

export function checkTokenShapes(code: string, masked: string, report: Report): void {
  // One of these makes everything after it unreadable, so only the first counts.
  if (checkStrings(code, report)) return;
  checkTokens(masked.replace(/\/\/|\/\*|\*\//g, '  '), report);
  // Code in a macro or in "#if" may be cut off on purpose.
  if (/^[ \t]*#(?:localmacro|define|if|ifnot)\b/im.test(masked)) return;
  if (checkBrackets(masked.replace(/\/\/|\/\*|\*\//g, '  '), report)) return;
  checkMissingSemicolon(masked, report);
}
