/**
 * What a replace-code broke: the offline X++ rules on the class header and the whole methods
 * the edit changed, less what they report on the same methods before it.
 *
 * The code of a replace-code is mostly a part of a method, and rules for fields, brackets
 * and return values read complete code. On the part alone they report errors the compiler
 * does not have.
 */

import { runRules, ruleContextFor, xppOfTableXml, type ValidationViolation } from '../analysis/validateXpp.js';
import type { DbLike } from '../../utils/symbolLookup.js';

/** Rules that need a whole method or class, for a part whose object before the edit is not known. */
export const COMPLETE_CODE_RULES: ReadonlySet<string> = new Set(['EXT002', 'LEX001', 'RET001']);

/**
 * Line numbers change with an edit above them, so a finding is known by its rule and its
 * text; SEL004 names lines in the text too. An old error on a line the edit rewrites counts
 * as new: it is in the code that was sent.
 */
const keyOf = (v: ValidationViolation): string => `${v.rule}\n${v.excerpt.replace(/\bline \d+/g, 'line')}`;

const METHOD_SOURCE = /(<Source>\s*<!\[CDATA\[)([\s\S]*?)(?=\]\]>)/g;

/**
 * The X++ of `xml` without the methods that `other` has unchanged, and the line of the file
 * each of its lines is on. Some rules take seconds on the largest objects, also when their
 * text is only blank lines, so those are left out too.
 */
function changedXpp(xml: string, other: string): { code: string; fileLines: number[] } {
  // Counted, not a set: the methods of two form controls can have the same source.
  const unchanged = new Map<string, number>();
  for (const [, , source] of other.matchAll(METHOD_SOURCE)) unchanged.set(source, (unchanged.get(source) ?? 0) + 1);
  // Keeps every line where the file has it.
  const xpp = xppOfTableXml(
    xml.replace(METHOD_SOURCE, (all, open: string, source: string) => {
      const left = unchanged.get(source) ?? 0;
      if (left === 0) return all;
      unchanged.set(source, left - 1);
      return open + source.replace(/[^\n]+/g, '');
    }),
  );
  const lines = xpp
    .split('\n')
    .map((text, i) => ({ text, no: i + 1 }))
    .filter(l => l.text.trim() !== '');
  return { code: lines.map(l => l.text).join('\n'), fileLines: lines.map(l => l.no) };
}

/**
 * The findings the edit introduced, with line numbers of the file, or null when the X++ of
 * the two versions does not differ (source that is not in CDATA sections).
 */
export function introducedViolations(
  beforeXml: string,
  afterXml: string,
  symbolIndex?: { getReadDb?: () => DbLike },
): ValidationViolation[] | null {
  const before = changedXpp(beforeXml, afterXml);
  const after = changedXpp(afterXml, beforeXml);
  if (before.code === after.code) return null;

  const check = (code: string) => runRules(code, 'xpp', undefined, ruleContextFor(code, symbolIndex));
  const found = check(after.code);
  if (found.length === 0) return found;

  const known = new Map<string, number>();
  for (const v of check(before.code)) known.set(keyOf(v), (known.get(keyOf(v)) ?? 0) + 1);
  const fileLine = (line: number) => after.fileLines[line - 1] ?? line;
  return found
    .filter(v => {
      const left = known.get(keyOf(v)) ?? 0;
      if (left > 0) known.set(keyOf(v), left - 1);
      return left === 0;
    })
    .map(v => ({
      ...v,
      line: v.line === undefined ? undefined : fileLine(v.line),
      excerpt:
        v.rule === 'SEL004'
          ? v.excerpt.replace(/\bline (\d+)/g, (_all, no) => `line ${fileLine(Number(no))}`)
          : v.excerpt,
    }));
}
