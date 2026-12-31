/**
 * Field lists and clauses of select, update_recordset and delete_from that do not fit
 * together. Messages read from xppc 7.0.8358.21; the shapes are measured against every
 * file shipped with 10.0.50.
 *
 *   SEL023  two order by clauses with table names in them; an order by
 *           field that is neither grouped nor aggregated; update_recordset that sets a
 *           field from an exists join, from a field the join does not select, or from a
 *           call that takes a field of the joined table
 *   SEL024  (warning) the same field twice in a list, except in insert_recordset; a joined table used before its join;
 *           order by in delete_from; "? :" in update_recordset
 */
import { closingBracketOf, splitTopLevel } from '../../utils/xppMembers.js';
import type { Report } from './memberShapeRules.js';

const HINT = /^(?:firstonly(?:10{0,3})?|firstfast|forupdate|forceliterals|forceplaceholders|forcenestedloop|forceselectorder|nofetch|optimisticlock|pessimisticlock|repeatableread|reverse|generateonly)\b\s*/i;
const CLAUSE = /\b(?:order(?:\s+by)?|group(?:\s+by)?|where|(?:outer\s+|exists\s+|notexists\s+)?join|index(?:\s+hint)?|setting)\b/gi;

export interface Clause { word: string; text: string; offset: number }

/** The statement cut at its clauses. Brackets hide the words inside them. */
export function clausesOf(statement: string): Clause[] {
  let flat = statement;
  for (let i = 0; i < flat.length; i++) {
    if (flat[i] !== '(' && flat[i] !== '[') continue;
    const close = closingBracketOf(flat, i);
    if (close < 0) return [];
    flat = flat.slice(0, i + 1) + ' '.repeat(close - i - 1) + flat.slice(close);
    i = close;
  }
  const marks = [...flat.matchAll(CLAUSE)].filter(m => !/[.:]\s*$/.test(flat.slice(Math.max(0, m.index - 3), m.index)));
  const clauses: Clause[] = [{ word: '', text: statement.slice(0, marks[0]?.index ?? statement.length), offset: 0 }];
  marks.forEach((m, i) => {
    const from = m.index + m[0].length;
    clauses.push({ word: m[0].toLowerCase().replace(/\s+/g, ' ').replace(/^(order|group)$/, '$1 by'), text: statement.slice(from, marks[i + 1]?.index ?? statement.length), offset: m.index });
  });
  return clauses;
}

const bare = (item: string): string => item.trim().replace(/\s+(?:asc|desc)$/i, '').toLowerCase();

interface Source { table: string; fields: string[] | null; exists: boolean; offset: number }

/** `[hints] [fields from] table` at the start of a select or a join. */
export function sourceOf(text: string): { table: string; fields: string[] | null } | null {
  let rest = text.trim();
  while (HINT.test(rest)) rest = rest.replace(HINT, '');
  const m = /^(?:([\s\S]*?)\bfrom\s+)?([A-Za-z_]\w*)\s*$/i.exec(rest);
  if (!m) return null;
  const fields = m[1] === undefined ? null : splitTopLevel(m[1]).map(bare);
  return { table: m[2].toLowerCase(), fields: fields?.includes('*') ? null : fields };
}

const twice = (items: string[]): string | undefined => items.find((x, i) => x && items.indexOf(x) !== i);

function checkQuery(statement: string, before: string, at: number, report: Report): void {
  const clauses = clausesOf(statement);
  if (!clauses.length) return;
  const head = clauses[0].text.replace(/^\s*(?:while\s+)?select\b/i, '');
  // crosscompany and validtimestate bring brackets and containers of their own.
  const main = /\b(?:crosscompany|validtimestate)\b/i.test(head) ? null : sourceOf(head);
  const joins: Source[] = [];
  for (const c of clauses) {
    if (!/join$/.test(c.word)) continue;
    const source = sourceOf(c.text);
    if (source) joins.push({ ...source, exists: /exists/.test(c.word), offset: c.offset });
  }

  for (const source of [main, ...joins]) {
    // insert_recordset fills its fields by position, so a value can be needed twice.
    const field = source?.fields && !/\binsert_recordset\b[^;]*$/i.test(before) ? twice(source.fields) : undefined;
    if (field) report('SEL024', at, `The select lists ${field} twice: remove one.`, 'warning');
  }
  const qualified = new Map<string, number>();
  for (const c of clauses) {
    if (c.word !== 'order by' && c.word !== 'group by') continue;
    const items = splitTopLevel(c.text).map(bare);
    const field = twice(items);
    if (field) report('SEL024', at + c.offset, `${c.word} lists ${field} twice: remove one.`, 'warning');
    if (c.word === 'order by' && items.some(x => x.includes('.'))) qualified.set(c.word, (qualified.get(c.word) ?? 0) + 1);
    if ((qualified.get(c.word) ?? 0) > 1) {
      report('SEL023', at + c.offset, `With table names in it, a statement has one "${c.word}" clause: put all fields into the first ` +
        'one, or write each clause behind its own table without the table names.');
      return;
    }
  }

  for (const join of joins) {
    const early = clauses.find(c => c.word === 'where' && c.offset < join.offset
      && [...c.text.matchAll(/(?<![\w.])([A-Za-z_]\w*)\s*\./g)].some(m => m[1].toLowerCase() === join.table));
    if (early && main?.table !== join.table) {
      report('SEL024', at + early.offset, `This where uses ${join.table} before its join: move the condition behind "join ${join.table}".`, 'warning');
    }
  }

  const group = clauses.find(c => c.word === 'group by');
  const order = clauses.find(c => c.word === 'order by');
  if (group && order && !joins.length && main) {
    const grouped = new Set(splitTopLevel(group.text).map(bare));
    const free = splitTopLevel(order.text).map(bare).find(x => /^\w+$/.test(x) && !grouped.has(x) && !(main.fields ?? []).some(f => f.includes(`(${x})`)));
    if (free) report('SEL023', at + order.offset, `order by ${free} needs the field in group by, or inside sum, count, minof or maxof: the grouped row has no other field.`);
  }
}

function checkUpdate(statement: string, at: number, report: Report): void {
  const clauses = clausesOf(statement);
  const setting = clauses.find(c => c.word === 'setting');
  if (!setting) return;
  if (/\?/.test(setting.text)) {
    report('SEL024', at + setting.offset, 'update_recordset does not support "? :" in setting: run one update per case, or compute the value before.', 'warning');
  }
  for (const c of clauses) {
    if (!/join$/.test(c.word)) continue;
    const source = sourceOf(c.text);
    if (!source) continue;
    for (const item of splitTopLevel(setting.text)) {
      const value = item.slice(item.indexOf('=') + 1);
      for (const m of value.matchAll(/(?<![\w.])([A-Za-z_]\w*)\s*\.\s*([A-Za-z_]\w*)(?!\s*\()/g)) {
        if (m[1].toLowerCase() !== source.table) continue;
        const field = m[2].toLowerCase();
        const inCall = /[A-Za-z_]\w*\s*\([^()]*$/.test(value.slice(0, m.index));
        const problem = /exists/.test(c.word)
          ? `${c.word} only tests that a row exists, so ${m[0]} has no value there: use join.`
          : source.fields && !source.fields.some(f => f === field || f.endsWith(`(${field})`))
            ? `The join selects ${source.fields.join(', ')}, not ${m[2]}: add ${m[2]} to its field list.`
            : inCall ? `A call in setting cannot take a field of the joined table (${m[0]}): set it from the field itself, or use while select.` : '';
        if (!problem) continue;
        report('SEL023', at + setting.offset, problem);
        return;
      }
    }
  }
}

export function checkSelectLists(masked: string, report: Report): void {
  const text = masked.replace(/\/\/|\/\*|\*\//g, '  ');
  for (const m of text.matchAll(/(?<![\w.:#])(select|update_recordset|delete_from)\b/gi)) {
    let end = m.index;
    for (; end < text.length && !/[;{}]/.test(text[end]); end++) {
      if (text[end] !== '(' && text[end] !== '[') { if (text[end] === ')') break; continue; }
      const close = closingBracketOf(text, end);
      if (close < 0) return;
      end = close;
    }
    const statement = text.slice(m.index, end);
    if (statement.includes('#')) continue;
    const word = m[1].toLowerCase();
    if (word === 'select') checkQuery(statement, text.slice(Math.max(0, m.index - 2000), m.index), m.index, report);
    else if (word === 'update_recordset') checkUpdate(statement, m.index, report);
    else {
      const order = clausesOf(statement).find(c => c.word === 'order by');
      if (order) report('SEL024', m.index + order.offset, 'delete_from has no order by: remove it. The order of a delete does not matter.', 'warning');
    }
  }
}
