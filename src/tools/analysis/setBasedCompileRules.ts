/**
 * Compile errors in set-based statements and select expressions that read like
 * valid X++. Each shape below was rejected by xppc 7.0.8358.21 (platform
 * 10.0.2919.42), and Microsoft's shipped code — which all compiles — has none of
 * them, so the rules are errors: reporting one saves a build round trip.
 *
 *   SEL013  delete_from with a join that is not exists join / notexists join
 *   SEL014  a literal in the field list of the select that feeds insert_recordset
 *   SEL015  a select expression ((select … ).Field) that joins another table
 *   SEL019  two lock hints on one buffer (forUpdate, optimisticLock, pessimisticLock, repeatableRead)
 *   SEL021  group by or order by in update_recordset
 *
 * One rule here compiles and is a warning of the best-practice checker instead:
 *   SEL020  update_recordset that sets a field from an aggregate of a joined buffer
 *
 * Kept in its own module, like entityXmlRules.ts, so the rules carry their own
 * helpers and validateXpp.ts only registers them.
 */
import { maskXpp } from '../../utils/xppLexer.js';
import type { ValidationViolation } from './validateXpp.js';
import { lineNumber } from '../../utils/lineNumber.js';

const LEARN_DATA = 'https://learn.microsoft.com/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-data/';

/**
 * The statement that starts at `start`, up to its terminating `;`. A macro
 * directive line ends it too: inside a #localmacro a fragment has no terminator.
 */
function statementFrom(masked: string, start: number): string {
  const end = masked.indexOf(';', start);
  const text = masked.slice(start, end < 0 ? masked.length : end);
  const macroAt = /^[ \t]*#/m.exec(text);
  return macroAt ? text.slice(0, macroAt.index) : text;
}

/** Offset of the `)` that closes the `(` at `open`, or -1. */
function closingParen(masked: string, open: number): number {
  let depth = 0;
  for (let i = open; i < masked.length; i++) {
    if (masked[i] === '(') depth++;
    else if (masked[i] === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * SEL013 — `delete_from` with a plain (inner) or outer join.
 *
 * delete_from accepts `exists join` and `notexists join` only; xppc answers
 * "Only exists or notexists joins are allowed". Learn: inner joins aren't
 * supported on delete_from.
 */
export function checkDeleteFromJoin(code: string): ValidationViolation[] {
  const masked = maskXpp(code);
  if (!/\bdelete_from\b/i.test(masked)) return [];
  const violations: ValidationViolation[] = [];
  for (const m of masked.matchAll(/\bdelete_from\b/gi)) {
    const statement = statementFrom(masked, m.index ?? 0);
    // Only the FIRST join decides: joins after an exists/notexists join are nested
    // under it (`exists join a where … join b where …`), and Microsoft ships that
    // shape about 50 times.
    const j = /(\b[A-Za-z_]\w*\s+)?\bjoin\b/i.exec(statement);
    if (j) {
      const before = (j[1] ?? '').trim().toLowerCase();
      if (before === 'exists' || before === 'notexists') continue;
      const at = (m.index ?? 0) + (j.index ?? 0) + (j[1]?.length ?? 0);
      violations.push({
        rule: 'SEL013',
        severity: 'error',
        line: lineNumber(code, at),
        excerpt: code.slice(at, at + 4 + 40).split(/[\r\n;]/)[0].trim(),
        fix:
          'delete_from accepts only exists join and notexists join: xppc answers "Only exists or notexists ' +
          'joins are allowed". Rewrite the join as "exists join" (delete the rows that have a match) or ' +
          '"notexists join" (the rows that have none), or loop over the joined table and run one delete_from ' +
          `per row. See ${LEARN_DATA}xpp-delete.`,
      });
    }
  }
  return violations;
}

/** A numeric or string literal, as it reads in masked source (string content is blanked). */
const LITERAL_ITEM = /^(?:-?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?|@?"\s*"|@?'\s*')$/;

/** Items of a comma-separated list at bracket depth zero. */
function topLevelItems(list: string): string[] {
  const items: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < list.length; i++) {
    const ch = list[i];
    if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth--;
    else if (ch === ',' && depth === 0) {
      items.push(list.slice(from, i).trim());
      from = i + 1;
    }
  }
  items.push(list.slice(from).trim());
  return items;
}

/**
 * SEL014 — a number or string literal in the field list of the select that feeds
 * insert_recordset.
 *
 * The source of every inserted value must be a field or a local variable: Learn
 * says literals such as 128 or "this literal string" can't be used, and xppc
 * rejects the statement. Assigning the literal to a variable and selecting the
 * variable is the documented way. Only number and string literals are checked:
 * an enum value (Enum::Value) is left alone, the probe did not cover it.
 */
export function checkInsertRecordsetLiteral(code: string): ValidationViolation[] {
  const masked = maskXpp(code);
  if (!/\binsert_recordset\b/i.test(masked)) return [];
  const violations: ValidationViolation[] = [];
  for (const m of masked.matchAll(/\binsert_recordset\b/gi)) {
    const start = m.index ?? 0;
    const statement = statementFrom(masked, start);
    // Each select/join clause: the field list runs from the keyword (after its hints) to `from`.
    for (const c of statement.matchAll(/\b(?:select|join)\b([\s\S]*?)\bfrom\b/gi)) {
      let list = c[1];
      // Drop leading hints (firstonly, forceselectorder, …) — they end where the first item starts.
      list = list.replace(/^\s*(?:(?:firstonly\d*|firstfast|forceselectorder|forcenestedloop|forceplaceholders|forceliterals|crosscompany(?:\s*:\s*[A-Za-z_]\w*)?|repeatableread|nofetch|reverse|validtimestate\s*\([^)]*\))\s+)*/i, '');
      for (const item of topLevelItems(list)) {
        if (!LITERAL_ITEM.test(item)) continue;
        const at = start + (c.index ?? 0);
        violations.push({
          rule: 'SEL014',
          severity: 'error',
          line: lineNumber(code, at),
          excerpt: code.slice(at, at + c[0].length).replace(/\s+/g, ' ').trim().slice(0, 120),
          fix:
            `A number or string literal (${item.replace(/\s+/g, '')}) in this field list ` +
            'cannot be a source of data for insert_recordset, and xppc rejects the statement. Assign it to a ' +
            'local variable first and select the variable: "int one = 1; insert_recordset t (F1, F2) select ' +
            `Field, one from s;". See ${LEARN_DATA}xpp-insert.`,
        });
        break;
      }
    }
  }
  return violations;
}

/**
 * SEL015 — a select expression that joins another table.
 *
 * `(select sum(Qty) from InventTrans join InventDim where …).Qty` fails to
 * compile: the expression form selects from one table only. Use a select
 * statement into a declared buffer instead. (The other select-expression
 * mistake, naming a buffer variable instead of the table, is SEL010.)
 */
export function checkSelectExpressionJoin(code: string): ValidationViolation[] {
  const masked = maskXpp(code);
  if (!/\(\s*select\b/i.test(masked)) return [];
  const violations: ValidationViolation[] = [];
  for (const m of masked.matchAll(/\(\s*select\b/gi)) {
    const open = m.index ?? 0;
    const close = closingParen(masked, open);
    if (close < 0) continue;
    // Only an EXPRESSION: the closing parenthesis is followed by `.Field`.
    if (!/^\s*\.\s*[A-Za-z_]/.test(masked.slice(close + 1, close + 80))) continue;
    const inner = masked.slice(open + 1, close);
    // A nested `(select` belongs to its own match.
    if (/\(\s*select\b/i.test(inner)) continue;
    const join = /\b(?:(?:exists|notexists|outer)\s+)?join\b/i.exec(inner);
    if (!join) continue;
    violations.push({
      rule: 'SEL015',
      severity: 'error',
      line: lineNumber(code, open),
      excerpt: code.slice(open, close + 1).replace(/\s+/g, ' ').trim().slice(0, 120),
      fix:
        'A select expression reads one table: a join inside "(select … ).Field" does not compile. Declare ' +
        'the buffers and use a select statement with the join, then read the field from the buffer. ' +
        `See ${LEARN_DATA}xpp-select-expression.`,
    });
  }
  return violations;
}

const FIND_OPTION = '(?:firstonly\\d*|firstfast|forupdate|nofetch|reverse|generateonly|forceplaceholders|forceliterals|' +
  'forceselectorder|forcenestedloop|optimisticlock|pessimisticlock|repeatableread|crosscompany(?:\\s*:\\s*\\w+)?)';
const FIND_OPTIONS = new RegExp(`\\b(?:select|join)((?:\\s+${FIND_OPTION}\\b)+)`, 'gi');

/**
 * SEL019 — two lock hints on one buffer.
 *
 * xppc 7.0.7996.33 answers "The optimisticLock, pessimisticLock, repeatableRead, and forUpdate
 * hints are mutually exclusive" to every pair. The language reference does not say so, and
 * `select forupdate optimisticlock` reads like the careful version of `select forupdate`.
 */
export function checkExclusiveLockHints(code: string): ValidationViolation[] {
  const masked = maskXpp(code);
  const violations: ValidationViolation[] = [];
  for (const m of masked.matchAll(FIND_OPTIONS)) {
    const hints = m[1].match(/\b(?:forupdate|optimisticlock|pessimisticlock|repeatableread)\b/gi) ?? [];
    if (new Set(hints.map(h => h.toLowerCase())).size < 2) continue;
    violations.push({
      rule: 'SEL019',
      severity: 'error',
      line: lineNumber(code, m.index),
      excerpt: code.slice(m.index, m.index + m[0].length).replace(/\s+/g, ' '),
      fix: `Keep one of ${hints.join(', ')}: xppc answers that these hints are mutually exclusive. forUpdate alone ` +
        "follows the table's OccEnabled property; optimisticLock and pessimisticLock override it and select " +
        'for update too.',
    });
  }
  return violations;
}

const sameName = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** `sum(` … `maxof(` with the field it reads. */
const AGGREGATE = /\b(?:sum|avg|count|minof|maxof)\s*\(\s*([A-Za-z_]\w*)\s*\)/gi;

/**
 * SEL020 and SEL021 — aggregates in update_recordset.
 *
 * SEL021: xppc 7.0.8358.21 answers "Order by and group by clauses are not allowed in
 * update_recordset statements". None of the 7,309 shipped statements has one.
 *
 * SEL020: `join sum(Amount) from t` compiles, and 10 shipped classes set a field from
 * `t.Amount` that way. The best-practice checker of 10.0.50 rejects the pattern
 * (BPErrorAggregateFieldInUpdateRecordsetSetting), so it is a warning here.
 */
export function checkUpdateRecordsetAggregates(code: string): ValidationViolation[] {
  const masked = maskXpp(code);
  const violations: ValidationViolation[] = [];
  for (const m of masked.matchAll(/\bupdate_recordset\b/gi)) {
    const statement = statementFrom(masked, m.index);
    const report = (rule: string, severity: ValidationViolation['severity'], offset: number, length: number, fix: string) =>
      violations.push({
        rule,
        severity,
        line: lineNumber(code, m.index + offset),
        excerpt: code.slice(m.index + offset, m.index + offset + length).replace(/\s+/g, ' '),
        fix,
      });

    const ordered = /\b(?:group|order)\s+by\b/i.exec(statement);
    if (ordered) {
      report('SEL021', 'error', ordered.index, ordered[0].length,
        'update_recordset takes no group by and no order by: xppc answers "Order by and group by clauses are not ' +
        'allowed in update_recordset statements". Write the grouped rows into a TempDB table with insert_recordset ' +
        'first, then join that table in update_recordset.');
    }

    const settingAt = statement.search(/\bsetting\b/i);
    const joinAt = statement.search(/\bjoin\b/i);
    if (settingAt < 0 || joinAt < settingAt) continue;
    const setting = statement.slice(settingAt, joinAt);
    const fieldUses = [...setting.matchAll(/\b([A-Za-z_]\w*)\s*\.\s*([A-Za-z_]\w*)/g)];
    for (const join of statement.matchAll(/\bjoin\b((?:(?!\b(?:join|where|from)\b)[\s\S])*)\bfrom\s+([A-Za-z_]\w*)/gi)) {
      for (const [aggregate, field] of join[1].matchAll(AGGREGATE)) {
        const use = fieldUses.find(u => sameName(u[1], join[2]) && sameName(u[2], field));
        if (!use) continue;
        report('SEL020', 'warning', settingAt + use.index, use[0].length,
          `${use[0]} is ${aggregate.replace(/\s+/g, '')} from the joined buffer. An update_recordset setting cannot use ` +
          'an aggregate of a join (best-practice rule BPErrorAggregateFieldInUpdateRecordsetSetting, 10.0.50). Write ' +
          'the totals into a TempDB table with insert_recordset … group by, then join that table.');
      }
    }
  }
  return violations;
}
