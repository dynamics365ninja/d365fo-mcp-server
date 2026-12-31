/**
 * Per-tool response caps and the advice printed after a cut.
 *
 * Lives beside the dispatcher rather than inside it: `tests/utils/layering.test.ts`
 * pins `toolHandler.ts` under 500 lines on the rule that the dispatcher ROUTES
 * rather than implements, and deciding how much of a response survives — and
 * what to tell the caller about it — is a policy of its own, with its own
 * measurements to record.
 */

import { REPLY_BUDGET } from '../utils/replyList.js';
import { cutText, fitText } from '../utils/fitText.js';

/**
 * Per-tool response cap sizes. 'uncapped' = no truncation.
 *
 * The caps are a context-budget guard, not a quality target: a response cut
 * short of the thing the call existed to deliver costs an extra round trip,
 * and a round trip re-bills the whole cached context (~1.5 AIU floor here).
 * Cutting is therefore only cheaper than not cutting when what is lost is
 * genuinely optional.
 *
 * Measured over 1,400 real MCP calls from Copilot sessions on this VM:
 *   • prepare      — result size p50 4,966 / p90 5,011 chars against the 5,000
 *     default, i.e. essentially EVERY prepare was being cut, always in its last
 *     sections. Raised to 12,000; prepareChange/prepareCreate also moved the
 *     write contract and the grounding token ahead of the discovery sections so
 *     a cut can only ever cost discovery, never the deliverable.
 *   • get_knowledge — called 186 times against only 81 prepares, and its batch
 *     form (topics[]) 0 times, because a knowledge topic measures 8–12 KB and
 *     was halved by the same 5,000 default. Bounded at 16,000 (a number, not
 *     'uncapped', so a runaway topics[] batch cannot flood the context); the
 *     renderer in tools/knowledge/getKnowledge.ts spends its own smaller budget
 *     in whole topics first, so this cap is a backstop rather than the cutter.
 */
const TOOL_CAP_SIZES: Record<string, number | 'uncapped'> = {
  // Uncapped — XML generation, file writes, or long structured output
  generate_object:                  'uncapped',
  d365fo_file:                      'uncapped',
  get_object_info:                  'uncapped', // can return reports (RDL) and full class bodies
  get_method:                       'uncapped', // partial method source is useless
  build_d365fo_project:             'uncapped', // compiler errors can appear late in long logs
  // list pages itself (~10,000 chars, then reports the next offset); the old 5,000 default cut a page
  // mid-row with advice naming parameters labels does not have.
  labels:                           12000,
  // Lists in text only. Over the budget whole rows go, and the reply counts them (fitText).
  security_info:                    REPLY_BUDGET.text,
  extension_info:                   REPLY_BUDGET.text,
  analyze_code:                     REPLY_BUDGET.text,
  verify_d365fo_project:            REPLY_BUDGET.text,
  // Shares its room among objects[] itself; the code form is one list of findings.
  validate_code:                    REPLY_BUDGET.batch,
  // Both size their own lists (utils/replyList.ts), so these caps are safety nets: for a
  // search batch (queries[], types[]), and for xppbp output without a finding the parser reads.
  search:                           REPLY_BUDGET.batch,
  run_bp_check:                     REPLY_BUDGET.structured,
  // The 5,000 default cut CustTable's default limit-50 reply (~7,900 chars) after
  // ~34 rows, under a Total line that still counted 50. The xref reply sizes its
  // own rows to stay under this (findReferencesTool reads it through
  // getCapForTool), so the cap is a backstop for the fallback without xref. It is
  // sized on structuredContent, about twice the text for the same rows: a default
  // limit-50 reply with long names is ~14,200.
  find_references:                  16000,
  prepare:                          12000,
  get_knowledge:                    16000,
  // A pattern recipe is a code skeleton, and half a skeleton is not a smaller
  // answer — it is a wrong one. Measured live: the mobile-app `processguide-flow`
  // spec renders 9,328 chars and lost 4,406 of them to the 5,000 default, taking
  // the addActionControls half and the whole silent-step skeleton with it; the
  // agent then rebuilt both from Microsoft source, at several round trips each.
  // 12,000 clears the largest recipe in the catalog (next: app-step-identity
  // 3,853, report PrintMgmtFormLetter 3,051) and still bounds a runaway render.
  object_patterns:                  12000,
  // Default output is ~1 KB. The higher cap exists for diagnostics=true, whose
  // whole point is the full dump — truncating that at 5000 hid the stdio
  // handshake section behind the project table.
  get_workspace_info:               20000,
  // The counts and the failures come first and the raw SysTestConsole log last,
  // so a cut costs the tail of the log, not the result; the full per-method
  // results stay in the XML file the response names. A failing class's log runs
  // to tens of KB of stack traces, so the cap bounds it rather than lifting it,
  // set high enough that the summary is never what gets cut.
  run_systest_class:                12000,
  axdb_sql:                         'uncapped', // the handler bounds its own JSON (boundedSqlResult); a cut here would slice it into invalid JSON
  trace_d365fo:                     'uncapped', // bounded by boundedAnalysis, same reason
  tfvc:                             'uncapped', // the handler clips TF output and diffs inside its JSON; a cut here would break the JSON
  default:                          5000,
};

/** Tools whose reply is a list: whole rows go. The others (a log, a recipe, a topic) lose their end. */
const LIST_TOOLS = new Set(['security_info', 'extension_info', 'analyze_code', 'verify_d365fo_project', 'validate_code']);

/** The character cap applied to a tool's text reply, for a tool that sizes its own reply to fit. */
export function getCapForTool(toolName: string): number | 'uncapped' {
  return TOOL_CAP_SIZES[toolName] ?? TOOL_CAP_SIZES['default'];
}

/**
 * What to say after a cut, per tool.
 *
 * The reader advice below used to be printed for EVERY tool. Verified live: a
 * truncated `prepare` told the agent to page with `fieldsOffset` — a parameter
 * prepare does not have — so the agent's next move was a call that could not
 * help it. Advice naming knobs the tool does not accept is worse than no
 * advice, because it is followed.
 */
const TRUNCATION_ADVICE: Record<string, string> = {
  default:
    'This tool has no paging, and the same call returns the same cut. Ask for less: one object per call, or a narrower target.',
  validate_code:
    'validate_code has no paging. The findings follow the code you sent, so validate one object or class per call.',
  get_object_info:
    'Read this object in a call of its own, or page it with the options of its type.',
  analyze_code:
    'analyze_code has no paging. Narrow it: `classPattern` or a lower `limit` for patterns, a nearer `changedSince` for impact.',
  verify_d365fo_project:
    'verify_d365fo_project has no paging. Objects with a problem are listed first; pass fewer `objects` for the others.',
  run_bp_check:
    'Ask for less: pass fewer `objects[]` per call, and leave out showKnown=true.',
  get_workspace_info:
    'Call it without diagnostics=true or changes=true: the default reply has the configuration and fits.',
  // prepare has no paging knobs at all — it is narrowed by being more specific.
  prepare:
    'prepare has no paging parameters. Narrow it instead: pass `operation` (comma-separated for several) ' +
    'to get only the write contracts you need, and `objectType`/`methodName` so the discovery sections stay small. ' +
    'The write contract and the grounding token are at the TOP of this response — they were not cut.',
  get_knowledge:
    'Ask for fewer topics per call (`topics[]`, max 10) or one `topic` at a time, and keep format="concise" (the default).',
  // search has no paging knobs either, and it hits this cap far more often now
  // that untyped queries are answered from the index — index rows carry more per
  // hit than bridge rows do.
  search:
    'search has no paging parameters. Narrow it instead: pass `type` to scope to one object kind ' +
    '(also far faster), lower `limit`, or make the query more specific. `queries[]` runs several ' +
    'narrow searches in one call rather than one broad one.',
  // object_patterns pages by asking for ONE recipe, not by offset.
  object_patterns:
    'Ask for one thing at a time: pass `pattern` to get a single recipe instead of the domain index, ' +
    'and `domain` to stay in one toolkit. For form work, `action="spec"` with one pattern is the narrow call.',
  labels:
    'Ask for less: labels(action="list") pages with maxResults and params={offset}; search takes maxResults and a narrower query.',
  find_references:
    'find_references has no paging. Ask for less: lower `limit`, pass `referencedFrom` ("code" or "metadata") ' +
    'for one side only, or narrow the target (`Owner.member`, `targetType`).',
  security_info:
    'Narrow it: one artifact per call (mode="artifact", name, artifactType), ' +
    'includeChain=false to skip the hierarchy walk, or mode="coverage" with a single objectName.',
  extension_info:
    'Narrow it: pass `method` to filter to one method/event, `objectType` to skip auto-detection, ' +
    'and one `target` per call.',
  run_systest_class:
    'run_systest_class has no paging parameters, and re-running it returns the same cut. The counts and the ' +
    'failed tests come FIRST, so what was cut is the end: the passing tests and the raw SysTestConsole log. ' +
    'For the complete per-method results, read the "Result file:" XML named above.',
};

/** How to ask a tool for less. It names only parameters the tool has. */
export function adviceForTool(toolName: string): string {
  return TRUNCATION_ADVICE[toolName] ?? TRUNCATION_ADVICE['default'];
}

export function capToolResponse(toolName: string, result: any): any {
  const cap = getCapForTool(toolName);
  const advice = adviceForTool(toolName);
  if (cap === 'uncapped' || !result?.content) return result;
  const content = result.content.map((item: any) => {
    if (item.type !== 'text' || typeof item.text !== 'string') return item;
    if (item.text.length <= (cap as number)) return item;
    return { ...item, text: (LIST_TOOLS.has(toolName) ? fitText : cutText)(item.text, cap as number, advice) };
  });
  return { ...result, content };
}

