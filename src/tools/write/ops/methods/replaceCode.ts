/**
 * The replace-code operation of d365fo_file modify, and the preflight that
 * refuses a replace-code that cannot mean what the caller intends.
 *
 * Moved unchanged from modifyD365File.ts, which still runs the shared steps
 * before and after every operation (see ../operation.ts).
 */

import { bridgeReplaceCode } from '../../../../bridge/index.js';
import { methodScopedLines } from '../../../../utils/methodSourceSpans.js';
import { readFileEol, withEol } from '../../../../utils/eolUtils.js';
import { renderOpSpec } from '../../../specs/d365foFileOpSpecs.js';
import { directXmlReplaceCode, viaXmlFallback } from '../../directXmlWriters.js';
import { readForMatching } from '../fileText.js';
import { describeBridgeFallbackReason, type ModifyBridgeResult, type ModifyOperation } from '../operation.js';
import { METHOD_OP_SPECS } from './specs.js';

/** 1-based line numbers at which `needle` occurs in `content`. */
function occurrenceLines(content: string, needle: string): number[] {
  const lines: number[] = [];
  let from = 0;
  for (;;) {
    const at = content.indexOf(needle, from);
    if (at === -1) return lines;
    lines.push(content.slice(0, at).split('\n').length);
    from = at + Math.max(needle.length, 1);
  }
}

/**
 * Refuse a replace-code that cannot mean what the caller intends.
 *
 * The bridge edits with .NET `String.Replace` (MetadataWriteService.ReplaceIn
 * Methods) — replace-ALL, no count, no echo. Two failure modes are decidable
 * from the file first: oldCode matching more than once, and an edit whose
 * newCode is already present and contains oldCode (oldCode="checkFailed",
 * newCode="this.checkFailed" over `this.checkFailed` yields
 * `this.this.checkFailed`).
 *
 * Returns null to proceed, `noop` when the file is already in the requested
 * state, `refuse` when the call is ambiguous.
 */
export interface ReplaceCodeVerdict {
  kind: 'noop' | 'refuse';
  message: string;
}

export function preflightReplaceCode(
  content: string,
  oldCode: string,
  newCode: string,
  methodName?: string,
): ReplaceCodeVerdict | null {
  const normOld = oldCode.replace(/\r\n/g, '\n');
  const normNew = newCode.replace(/\r\n/g, '\n');
  if (normOld.length === 0) return null;

  // Both the match count and the already-applied check look where the bridge acts: newCode
  // in ANOTHER method is not this edit being done, and must not turn it into a no-op.
  const inScope = (needle: string) => methodScopedLines(content, needle, methodName) ?? occurrenceLines(content, needle);
  const hits = inScope(normOld);
  const newHits = normNew.length > 0 ? inScope(normNew) : [];

  if (hits.length === 0) {
    // Not an error here — the bridge may still reach source this file-level view
    // cannot (form control overrides). But if the intended result is already
    // present, say THAT instead of letting "oldCode not found" imply the opposite.
    if (newHits.length > 0) {
      return {
        kind: 'noop',
        message:
          `Nothing to do — the file already contains newCode ` +
          `(line ${newHits[0]}), and oldCode is not present. ` +
          `This edit has already been applied; do not retry it.`,
      };
    }
    return null;
  }

  if (normNew.includes(normOld) && newHits.length > 0) {
    return {
      kind: 'noop',
      message:
        `Nothing to do — this edit is already applied, and repeating it would nest the text.\n` +
        `   oldCode  : ${JSON.stringify(normOld)}\n` +
        `   newCode  : ${JSON.stringify(normNew)}\n` +
        `newCode is already in the file at line ${newHits[0]}, and oldCode is a ` +
        `substring of it — so the ${hits.length} "match(es)" found ARE the newCode occurrence(s). ` +
        `Applying it would produce ${JSON.stringify(normNew.replace(normOld, normNew))}.\n` +
        `If you meant a different edit, pass a full-line oldCode with enough surrounding text to be unambiguous.`,
    };
  }

  if (hits.length > 1) {
    return {
      kind: 'refuse',
      message:
        `⛔ replace-code refused — oldCode matches ${hits.length} times (lines ${hits.join(', ')}).\n` +
        `The bridge replaces EVERY occurrence, so this would edit all ${hits.length} of them. ` +
        `Extend oldCode with surrounding lines until it identifies exactly one site` +
        (methodName ? ` inside ${methodName}.` : `, or scope the call with methodName="<method>".`),
    };
  }

  return null;
}

export const replaceCode: ModifyOperation = {
  name: 'replace-code',
  spec: METHOD_OP_SPECS['replace-code'],
  async run({ operation, objectType, objectName, actualFilePath, args, bridge, outcome }) {
    let bridgeResult: ModifyBridgeResult | null = null;
    /** File content captured before the write, to diff the reply against. */
    let replaceCodeBefore: string | undefined;
    // Auto-detect common mistake: agent sends sourceCode/methodCode instead of oldCode/newCode
    const hasOldNew = args.oldCode && args.newCode !== undefined;
    const sentSourceCode = args.sourceCode || (args as any).methodCode;

    if (!hasOldNew && sentSourceCode) {
      throw new Error(
        `⛔ replace-code requires 'oldCode' and 'newCode' — NOT 'sourceCode'/'methodCode'.\n\n` +
        `You sent sourceCode/methodCode but replace-code needs:\n` +
        `  • oldCode = the exact existing snippet to find\n` +
        `  • newCode = the replacement snippet\n\n` +
        `Example:\n` +
        `  d365fo_file(action="modify", objectType="form", objectName="MyForm",\n` +
        `    operation="replace-code",\n` +
        `    methodName="PostButton.clicked",\n` +
        `    oldCode="ttsbegin;",\n` +
        `    newCode="")\n\n` +
        `If you want to replace an entire existing method, pass the full old method source as oldCode and the full new method source as newCode so the edit stays in place. Use remove-method + add-method only when you intentionally want a remove/add operation.`
      );
    }

    if (hasOldNew) {
      // Decided before the bridge's replace-ALL semantics act on it.
      const beforeContent = await readForMatching(actualFilePath);
      if (beforeContent !== null) {
        replaceCodeBefore = beforeContent;
        const verdict = preflightReplaceCode(beforeContent, args.oldCode!, args.newCode!, args.methodName);
        if (verdict?.kind === 'refuse') throw new Error(verdict.message);
        if (verdict?.kind === 'noop') {
          // An already-correct file is a success; "oldCode not found" would
          // read as "the file is still wrong" and invite a retry. Nothing was
          // written, so a batch must count it as skipped, not applied.
          if (outcome) outcome.skipped = true;
          return {
            content: [{
              type: 'text',
              text:
                `✅ ${operation} on ${objectType} "${objectName}" — no change needed.\n\n` +
                `**File:** ${actualFilePath}\n${verdict.message}`,
            }],
          };
        }
      }

      // Try bridge first, in the file's own line endings: it matches with Contains.
      const eol = await readFileEol(actualFilePath);
      bridgeResult = await bridgeReplaceCode(
        bridge,
        objectType,
        objectName,
        args.methodName,
        withEol(args.oldCode!, eol),
        withEol(args.newCode!, eol),
      );

      // Fallback: if bridge returns null (unsupported type or not connected)
      // or success=false (SDK couldn't find the code — e.g. form control override),
      // do direct string replacement in the XML file.
      // This handles form control override methods which the SDK may not expose.
      if (!bridgeResult || !bridgeResult.success) {
        const xmlFallbackResult = await directXmlReplaceCode(
          actualFilePath, args.oldCode!, args.newCode!,
          describeBridgeFallbackReason(bridge, objectType, 'replace-code', bridgeResult),
          args.methodName,
        );
        if (xmlFallbackResult) {
          bridgeResult = viaXmlFallback(xmlFallbackResult);
        }
      }
    } else {
      throw new Error(
        `replace-code requires both 'oldCode' and 'newCode' parameters.\n` +
        `  oldCode: ${args.oldCode ? 'provided' : '⛔ MISSING'}\n` +
        `  newCode: ${args.newCode !== undefined ? 'provided' : '⛔ MISSING'}\n` +
        `Note: 'sourceCode' is NOT an alias for replace-code — you must use 'oldCode' and 'newCode'.\n\n` +
        renderOpSpec('replace-code')
      );
    }
    return { bridgeResult, replaceCodeBefore };
  },
};
