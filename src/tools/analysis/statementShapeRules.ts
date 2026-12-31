/**
 * Statements that do not compile, decided from the tokens of one method. Messages read
 * from xppc 7.0.8358.21; no file shipped with 10.0.50 has any of these shapes.
 *
 *   STM001  switch: a default that is not last or occurs twice, the same case twice
 *   STM002  break, continue, retry or an empty throw where there is nothing to act on
 *   STM003  a semicolon right after if (…), while (…) or for (…)
 *   STM004  throw with a text instead of an exception
 *   STM005  a catch after the finally of the same try
 *   SEL022  select with two firstonly hints; insert_recordset that lists a field twice or
 *           selects another number of fields; update_recordset that sets a system field
 *   VAR002  var with null as its value
 *   STR001  one character of a string read by index
 */
import { type XppMembers, type XppMethod, closingBracketOf, methodsWithOwner, splitTopLevel } from '../../utils/xppMembers.js';
import type { Report } from './memberShapeRules.js';

export interface CaseLabel { offset: number; text: string; isDefault: boolean }

/** The labels at the top level of a switch block, not those of a nested switch. */
export function caseLabels(masked: string, open: number, close: number): CaseLabel[] {
  const labels: CaseLabel[] = [];
  let depth = 0;
  for (let i = open + 1; i < close; i++) {
    const ch = masked[i];
    if (ch === '{' || ch === '(' || ch === '[') depth++;
    else if (ch === '}' || ch === ')' || ch === ']') depth--;
    else if (depth === 0 && /[cd]/i.test(ch) && !/[\w.:#]/.test(masked[i - 1])) {
      const word = /^(?:case\b|default\s*:(?!:))/i.exec(masked.slice(i, i + 40));
      if (!word) continue;
      if (/^d/i.test(word[0])) {
        labels.push({ offset: i, text: '', isDefault: true });
        i += word[0].length - 1;
        continue;
      }
      let end = i + 4;
      let inner = 0;
      for (; end < close; end++) {
        const c = masked[end];
        if (c === '(' || c === '[') inner++;
        else if (c === ')' || c === ']') inner--;
        else if (c === ':' && inner === 0) {
          if (masked[end + 1] === ':') { end++; continue; }
          break;
        }
      }
      labels.push({ offset: i, text: masked.slice(i + 4, end), isDefault: false });
      i = end;
    }
  }
  return labels;
}

function checkSwitches(masked: string, report: Report): void {
  for (const m of masked.matchAll(/\bswitch\s*(\()/gi)) {
    const close = closingBracketOf(masked, m.index + m[0].length - 1);
    const brace = close < 0 ? null : /^(?:\s|\/\/|\/\*|\*\/)*\{/.exec(masked.slice(close + 1));
    if (!brace) continue;
    const open = close + brace[0].length;
    const end = closingBracketOf(masked, open);
    // A macro in the block can hold labels.
    if (end < 0 || /#(?:if|endif|localmacro)/i.test(masked.slice(open, end))) continue;
    const labels = caseLabels(masked, open, end);
    const first = labels.findIndex(l => l.isDefault);
    if (first >= 0 && first < labels.length - 1) {
      const second = labels.slice(first + 1).find(l => l.isDefault);
      report('STM001', (second ?? labels[first]).offset, second
        ? 'A switch has one default part, and this is the second: merge them.'
        : 'default must be the last part of the switch ("A default part must be the last case item"): move it to the end.');
      continue;
    }
    const seen = new Set<string>();
    for (const label of labels) {
      const twice = splitTopLevel(label.text).find(item => {
        // Only a number decides. A string is blanked by the masker, and the compiler accepts
        // the same enum value twice (SysCompare ships it): the second one is just never reached.
        const value = item.replace(/\s+/g, '');
        if (!/^-?\d+$/.test(value)) return false;
        if (seen.has(value)) return true;
        seen.add(value);
        return false;
      });
      if (twice) {
        report('STM001', label.offset, `case ${twice} occurs twice in this switch: remove one of them.`);
        break;
      }
    }
  }
}

/** Keywords that open something a jump can act on. None of them before the jump means it cannot compile. */
const JUMPS: Array<{ jump: RegExp; needs: RegExp; fix: string }> = [
  { jump: /(?<![\w.:])continue\s*;/gi, needs: /\b(?:for|while|do)\b/i,
    fix: 'continue works only inside a loop; use return to leave the method.' },
  { jump: /(?<![\w.:])break\s*;/gi, needs: /\b(?:for|while|do|switch)\b/i,
    fix: 'break works only inside a loop or a switch; use return to leave the method.' },
  { jump: /(?<![\w.:])retry\s*;/gi, needs: /\bcatch\b/i,
    fix: 'retry works only inside a catch block, where it runs the try block again.' },
  { jump: /(?<![\w.:])throw\s*;/gi, needs: /\bcatch\b/i,
    fix: 'throw without an exception rethrows, so it works only inside a catch block. Elsewhere write throw error("@Label").' },
];

function checkJumps(method: XppMethod, report: Report): void {
  // A macro can hold the loop or the catch.
  if (/#\w/.test(method.body)) return;
  for (const { jump, needs, fix } of JUMPS) {
    for (const m of method.body.matchAll(jump)) {
      if (needs.test(method.body.slice(0, m.index))) break;
      report('STM002', method.bodyOffset + 1 + m.index, fix);
    }
  }
}

function checkEmptyStatement(masked: string, report: Report): void {
  for (const m of masked.matchAll(/(?<![\w.:#])(if|while|for)\s*(\()/gi)) {
    const close = closingBracketOf(masked, m.index + m[0].length - 1);
    if (close < 0 || !/^\s*;/.test(masked.slice(close + 1))) continue;
    // `SysComputedColumn::if(…);` with the name on a line of its own is a call.
    if (/(?:::|\.)\s*$/.test(masked.slice(0, m.index))) continue;
    // `do { … } while (…);` ends that way.
    if (/^while$/i.test(m[1]) && /\}\s*$/.test(masked.slice(0, m.index).replace(/\/\/|\/\*|\*\//g, '  '))) continue;
    report('STM003', m.index, `The ";" after ${m[1]} (…) is an empty statement, and the compiler rejects it: ` +
      'remove it, or write "{ }" when nothing should happen.');
  }
}

function checkThrownText(masked: string, report: Report): void {
  for (const m of masked.matchAll(/(?<![\w.:])throw\s+(@?["']|strFmt\s*\()/gi)) {
    report('STM004', m.index, 'X++ throws an exception, not a text: write throw error("@Label"), or throw error(strFmt("@Label", …)). ' +
      'error() writes the text to the Infolog and returns Exception::Error.');
  }
}

function checkStringIndex(method: XppMethod, report: Report): void {
  const names = new Set<string>();
  for (const p of method.params ?? []) if (/^str(?:\s+\d+)?$/i.test(p.type)) names.add(p.name.toLowerCase());
  for (const m of method.body.matchAll(/(?<![\w.])str(?:\s+\d+)?\s+([A-Za-z_]\w*)\s*(?=[;=])/gi)) names.add(m[1].toLowerCase());
  if (!names.size) return;
  for (const m of method.body.matchAll(/(?<![\w.])([A-Za-z_]\w*)\s*\[/g)) {
    if (!names.has(m[1].toLowerCase())) continue;
    report('STR001', method.bodyOffset + 1 + m.index, `${m[1]} is a str, and X++ has no index into a string: subStr(${m[1]}, <position>, 1) ` +
      'reads one character. Positions start at 1.');
    return;
  }
}

function checkCatchAfterFinally(masked: string, report: Report): void {
  for (const m of masked.matchAll(/(?<![\w.:])finally\s*(\{)/gi)) {
    const close = closingBracketOf(masked, m.index + m[0].length - 1);
    if (close < 0 || !/^\s*catch\b/i.test(masked.slice(close + 1, close + 200))) continue;
    report('STM005', m.index, 'finally is the last block of a try: move it behind every catch.');
  }
}

/** Words in front of the field list of a select that are not fields. */
const SELECT_HINTS = /^(?:(?:firstonly(?:10{0,3})?|firstfast|forupdate|forceliterals|forceplaceholders|forcenestedloop|forceselectorder|nofetch|optimisticlock|pessimisticlock|repeatableread|reverse|generateonly)\b\s*)+/i;

function checkSetBasedShapes(masked: string, report: Report): void {
  for (const m of masked.matchAll(/(?<![\w.:#])select\s+/gi)) {
    // Every joined table can have a firstonly of its own, so only the hints of one table count.
    const start = m.index + m[0].length;
    const hints = (SELECT_HINTS.exec(masked.slice(start, start + 300))?.[0] ?? '').match(/\bfirstonly(?:10{0,3})?\b/gi) ?? [];
    if (hints.length > 1) {
      report('SEL022', m.index, `A select takes one firstonly hint, and this one has ${hints.join(' and ')}: keep one.`);
    }
  }

  for (const m of masked.matchAll(/(?<![\w.:#])insert_recordset\s+\w+\s*\(([^()]*)\)\s*([^;]*)/gi)) {
    if (m[0].includes('#')) continue;
    const fields = splitTopLevel(m[1]).map(f => f.trim().toLowerCase()).filter(Boolean);
    const twice = fields.find((f, i) => fields.indexOf(f) !== i);
    if (twice) {
      report('SEL022', m.index, `insert_recordset lists the field ${twice} twice: remove one, and its value in the select.`);
      continue;
    }
    // With a join the selected fields are spread over several lists: only the simple form is counted.
    const list = /^select\s+([\s\S]*?)\bfrom\b/i.exec(m[2]);
    if (!list || /\bjoin\b/i.test(m[2])) continue;
    const selected = splitTopLevel(list[1].trim().replace(SELECT_HINTS, '')).filter(f => f.trim());
    if (/\b(?:crosscompany|validtimestate)\b/i.test(list[1]) || selected.length === fields.length) continue;
    report('SEL022', m.index, `insert_recordset fills ${fields.length} field(s), but the select returns ${selected.length}: ` +
      'the two lists need the same fields in the same order.');
  }

  for (const m of masked.matchAll(/(?<![\w.:#])update_recordset\s+\w+\s+setting\s+([^;]*)/gi)) {
    const system = /(?:^|,)\s*(RecId|DataAreaId)\s*=(?!=)/i.exec(m[1].split(/\b(?:where|join)\b/i, 1)[0]);
    if (system) report('SEL022', m.index, `update_recordset cannot set ${system[1]}: "System fields may not be inserted or updated".`);
  }
}

function checkVarNull(masked: string, report: Report): void {
  for (const m of masked.matchAll(/(?<![\w.:#])var\s+(\w+)\s*=\s*null\s*;/gi)) {
    report('VAR002', m.index, `null says nothing about the type of ${m[1]}: write the type instead of var.`);
  }
}

export function checkStatementShapes(masked: string, members: XppMembers, report: Report): void {
  checkSwitches(masked, report);
  checkEmptyStatement(masked, report);
  checkThrownText(masked, report);
  checkCatchAfterFinally(masked, report);
  checkSetBasedShapes(masked, report);
  checkVarNull(masked, report);
  for (const { method } of methodsWithOwner(members)) {
    checkJumps(method, report);
    checkStringIndex(method, report);
  }
}
