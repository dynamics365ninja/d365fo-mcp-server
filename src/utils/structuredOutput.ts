/**
 * MCP structured output (`structuredContent` on the result) for the three tools whose
 * answer a client or agent most often acts on by number: build_d365fo_project,
 * run_bp_check and find_references.
 *
 * The text stays the answer an agent reads. The structured part carries the facts a
 * program would otherwise scrape out of that text: did it pass, how many errors, which
 * findings, how many references and whether that count was searched at all.
 *
 * The schemas below are NOT published as the tools' `outputSchema`: MCP allows
 * structuredContent without one, and publishing them would add ~1,300 characters to every
 * session's tool list while the text an agent reads stays the same. They document the
 * shape, pick the tools withStructuredContent applies to, and are what the tests check
 * results against. Every result of these tools passes through withStructuredContent, which
 * always adds `ok` and `summary`; the tool adds the rest on its main paths. Lists are bounded
 * here: structuredContent is not cut by the response cap that bounds the text.
 *
 * The schemas name the fields a caller acts on. The tools return a few more (mode,
 * durationSec, kind, column, elementType, model, referenceType).
 */

const STR = { type: 'string' } as const;
const INT = { type: 'integer' } as const;
const BOOL = { type: 'boolean' } as const;

/** Most items a structured list carries. The text says how many there are in all. */
export const STRUCTURED_LIST_CAP = 100;

const common = {
  ok: BOOL,
  summary: STR,
};

export const OUTPUT_SCHEMAS: Readonly<Record<string, Record<string, unknown>>> = {
  build_d365fo_project: {
    type: 'object',
    properties: {
      ...common,
      status: STR,
      model: STR,
      errors: INT,
      warnings: INT,
      diagnostics: {
        type: 'array',
        items: {
          type: 'object',
          properties: { severity: STR, object: STR, member: STR, line: INT, message: STR },
        },
      },
    },
  },
  run_bp_check: {
    type: 'object',
    properties: {
      ...common,
      model: STR,
      checked: INT,
      notChecked: INT,
      newFindings: INT,
      knownFindings: INT,
      findings: {
        type: 'array',
        items: {
          type: 'object',
          properties: { moniker: STR, path: STR, severity: STR, message: STR },
        },
      },
    },
  },
  find_references: {
    type: 'object',
    properties: {
      ...common,
      target: STR,
      searched: BOOL,
      total: INT,
      totalIsLowerBound: BOOL,
      source: STR,
      references: {
        type: 'array',
        items: {
          type: 'object',
          properties: { caller: STR, path: STR, file: STR, line: INT },
        },
      },
    },
  },
};

/** The first non-empty line of the text, without markdown heading marks. */
function firstLine(result: any): string {
  const text = result?.content?.find((c: any) => c?.type === 'text')?.text;
  if (typeof text !== 'string') return '';
  const line = text.split(/\r?\n/).find((l: string) => l.trim().length > 0) ?? '';
  return line.replace(/^#+\s*/, '').trim().slice(0, 300);
}

/**
 * The facts every find_references answer states in its header: whether the count is a
 * count ("**Total References Found:** N", "**Total:** N") or not a count of zero at all.
 * Read from the header because the tool has some twenty answers and they share it.
 */
export function referencesHeaderFacts(text: string): { searched?: boolean; total?: number; totalIsLowerBound?: boolean; target?: string } {
  const facts: { searched?: boolean; total?: number; totalIsLowerBound?: boolean; target?: string } = {};
  const target = /^# References to (?:label )?`([^`]+)`/m.exec(text);
  if (target) facts.target = target[1];
  if (/NOT a count of zero|were NOT searched/.test(text)) facts.searched = false;
  const total = /^\*\*Total(?: References Found)?:\*\* (\d+)(\+)?/m.exec(text);
  if (total) {
    facts.total = Number(total[1]);
    if (total[2]) facts.totalIsLowerBound = true;
    if (facts.searched === undefined) facts.searched = true;
  }
  return facts;
}

/**
 * Add `ok` and `summary` to a result of a tool with an output schema, keeping whatever
 * structuredContent the tool set. Results of other tools pass through unchanged.
 */
export function withStructuredContent(toolName: string, result: any): any {
  if (!OUTPUT_SCHEMAS[toolName] || !result || typeof result !== 'object') return result;
  const own = result.structuredContent && typeof result.structuredContent === 'object' ? result.structuredContent : {};
  const derived = toolName === 'find_references'
    ? referencesHeaderFacts(result?.content?.find((c: any) => c?.type === 'text')?.text ?? '')
    : {};
  return {
    ...result,
    structuredContent: { ok: result.isError !== true, summary: firstLine(result), ...derived, ...own },
  };
}
