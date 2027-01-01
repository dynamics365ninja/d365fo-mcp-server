/**
 * Run the offline X++ rules (COC*, BP*, SEL*, TTS001) on the source a write is
 * carrying, so they no longer depend on the caller thinking to call
 * validate_code. Pure string analysis over text we already hold.
 *
 * Advisory, not blocking: a rule that refuses a write has to be right every
 * time, one that annotates it only has to be useful.
 */

import { runRules, ruleContextFor, maskStringsAndComments, type ValidationViolation } from '../analysis/validateXpp.js';
import type { DbLike } from '../../utils/symbolLookup.js';
import { decodeXmlEntitiesFromXppSource } from '../../utils/xmlEscape.js';
import { readMembers } from '../../utils/xppMembers.js';
import { COMPLETE_CODE_RULES, introducedViolations } from './introducedViolations.js';

/**
 * Pull the `<Declaration>` out of an AOT class/table XML — never the methods:
 * a snippet is validated without the rest of the object.
 */
export function extractDeclaration(xml: string): string | null {
  const m = /<Declaration>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/Declaration>/.exec(xml);
  if (!m) return null;
  const decl = decodeXmlEntitiesFromXppSource(m[1]).trim();
  return decl.length > 0 ? decl : null;
}

/**
 * Wrap a bare snippet in its class header so COC004/COC005 can see the context
 * they gate on, and RET001 that a method without a body belongs to an interface.
 * The on-disk declaration has an empty `{}` body, so an equivalent header is
 * synthesised rather than prepended verbatim. `offset` is the number of lines
 * prepended; it is subtracted again before reporting.
 */
function withClassContext(snippet: string, declaration: string | null): { code: string; offset: number } {
  if (!declaration) return { code: snippet, offset: 0 };
  // Already a whole class (the create path passes one) — nothing to add.
  if (/\bclass\s+\w+/i.test(snippet)) return { code: snippet, offset: 0 };

  const [owner] = readMembers(maskStringsAndComments(declaration)).classes;
  if (owner?.kind === 'interface') return { code: `public interface ${owner.name}\n{\n${snippet}\n}`, offset: 2 };

  const extensionOf = /^\s*\[ExtensionOf\s*\([^\]]*\)\]/im.exec(declaration);
  const className = /\bclass\s+(\w+)/i.exec(declaration);
  if (!extensionOf || !className) return { code: snippet, offset: 0 };

  return {
    code: `${extensionOf[0].trim()}\nfinal class ${className[1]}\n{\n${snippet}\n}`,
    offset: 3,
  };
}

/** ttsbegin minus ttscommit and ttsabort, outside strings and comments. */
function ttsBalance(code: string): number {
  const masked = maskStringsAndComments(code);
  const count = (word: string) => (masked.match(new RegExp(`\\b${word}\\b`, 'gi')) ?? []).length;
  return count('ttsbegin') - count('ttscommit') - count('ttsabort');
}

/** True for text that is a JSON document rather than X++. */
function isJson(source: string): boolean {
  if (!/^\s*[[{]/.test(source)) return false;
  try {
    const parsed = JSON.parse(source);
    return typeof parsed === 'object' && parsed !== null;
  } catch {
    return false;
  }
}

/** Violations rendered as the note that rides along with a write's reply; `linesOf` says what their lines count. */
function render(violations: ValidationViolation[], linesOf: 'the code you sent' | 'the file'): string {
  if (violations.length === 0) return '';

  const errors = violations.filter(v => v.severity === 'error');
  const warnings = violations.filter(v => v.severity === 'warning');

  const lines: string[] = [''];
  lines.push(
    errors.length > 0
      ? `❌ X++ validation of the source just written — ${errors.length} error(s)` +
        (warnings.length > 0 ? `, ${warnings.length} warning(s)` : '') +
        '. The file IS on disk; these will fail the build.'
      : `⚠️ X++ validation of the source just written — ${warnings.length} warning(s).`,
  );
  for (const v of violations) {
    const icon = v.severity === 'error' ? '🔴' : '🟡';
    const where = v.line ? ` (line ${v.line} of ${linesOf})` : '';
    lines.push(`${icon} [${v.rule}]${where} \`${v.excerpt}\``);
    lines.push(`   ${v.fix}`);
  }
  if (errors.length > 0) {
    lines.push(
      '➡️  Fix these with d365fo_file(action="modify") BEFORE build_d365fo_project — ' +
      'a full build costs minutes and will only tell you the same thing.',
    );
  }
  return `\n${lines.join('\n')}`;
}

/**
 * Validate the X++ a write is carrying.
 *
 * @param suppliedSource  the caller's own text (sourceCode / methodCode / newCode).
 *                        Nothing else is reported on — never the rest of the file, except
 *                        what a replace-code broke there (see beforeXml).
 * @param declarationXml  raw XML of the target object, when the write has one on
 *                        disk; used to recover the enclosing class header, and with
 *                        beforeXml as the object after the edit.
 * @param replacedCode    for replace-code, the oldCode that suppliedSource replaced.
 *                        TTS001 counts ttsbegin/ttscommit in the text it is given,
 *                        and a replace-code newCode is a fragment of a method: adding
 *                        a line after "ttsbegin;" warned "ttsbegin × 1, ttscommit × 0"
 *                        on a balanced method. A fragment can only unbalance the
 *                        method by changing the balance, so TTS001 stays only then.
 * @param symbolIndex   the symbol index, when the caller has one: COC004 asks it whether
 *                        a wrapped method is [Replaceable], as validate_code does. Without
 *                        it a wrapper of a Replaceable method is reported as a build error.
 * @param beforeXml     for replace-code, the object as it was before the edit. With it the
 *                        whole methods the edit changed are checked, and only what it
 *                        introduced is reported. Without it the fragment is checked
 *                        alone, without the rules that need complete code.
 * @returns a markdown note to append to the write's reply, or '' when clean.
 */
export function validateWrittenXpp(
  suppliedSource: string | undefined,
  declarationXml?: string | null,
  replacedCode?: string,
  symbolIndex?: { getReadDb?: () => DbLike },
  beforeXml?: string | null,
): string {
  if (!suppliedSource || suppliedSource.trim().length === 0) return '';
  // XML as "X++" is reported upstream by assertCleanXppSource.
  if (/^\s*</.test(suppliedSource)) return '';
  // A table create passes field definitions as JSON here. Sniffed by parsing:
  // a bare `[` test would exempt every `[ExtensionOf(...)]` class.
  if (isJson(suppliedSource)) return '';

  if (replacedCode !== undefined && beforeXml && declarationXml) {
    try {
      const introduced = introducedViolations(beforeXml, declarationXml, symbolIndex);
      if (introduced) return render(introduced, 'the file');
    } catch {
      return ''; // as below: a lint never fails a write
    }
  }

  const declaration = declarationXml ? extractDeclaration(declarationXml) : null;
  const { code, offset } = withClassContext(suppliedSource, declaration);

  let violations: ValidationViolation[];
  try {
    violations = runRules(code, 'xpp', undefined, ruleContextFor(code, symbolIndex));
  } catch {
    // A lint must never be the reason a successful write reports failure.
    return '';
  }

  const keepTts = replacedCode === undefined || ttsBalance(suppliedSource) !== ttsBalance(replacedCode);
  const rebased = violations
    .filter(v => v.rule !== 'TTS001' || keepTts)
    .filter(v => replacedCode === undefined || !COMPLETE_CODE_RULES.has(v.rule))
    // TTS001 reports a region at the line that opens it. With a synthetic header
    // that is the class line, but the region is the caller's snippet: keep it on
    // line 1 instead of dropping it, which silenced TTS001 on every extension class.
    .map(v => (v.line === undefined ? v : { ...v, line: v.rule === 'TTS001' ? Math.max(1, v.line - offset) : v.line - offset }))
    // Any other violation inside the synthetic header is the header's, not the caller's.
    .filter(v => v.line === undefined || v.line > 0);

  return render(rebased, 'the code you sent');
}
