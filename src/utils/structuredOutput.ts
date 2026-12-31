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
 * always adds `ok` and `summary`; the tool adds the rest on its main paths. Each tool sizes
 * its list itself (replyList.ts), because structuredContent is not cut by the response cap.
 *
 * The schemas name the fields a caller acts on. The tools return a few more (mode,
 * durationSec, kind, column, elementType, model, referenceType).
 */

import { listFacts } from './replyList.js';

const STR = { type: 'string' } as const;
const INT = { type: 'integer' } as const;
const BOOL = { type: 'boolean' } as const;

/** The facts of a list (replyList.ts). */
const listFields = {
  total: INT,
  totalIsLowerBound: BOOL,
  listed: INT,
  limit: INT,
  /** limit, size or source; absent when the list is complete. */
  limitedBy: STR,
  notes: { type: 'array', items: STR },
} as const;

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
      /** Green build: warnings that an earlier green build already had; `warnings` counts the others. */
      knownWarnings: INT,
      /** Of `diagnostics`: errors first, a repeated message once. */
      ...listFields,
      diagnostics: {
        type: 'array',
        items: {
          type: 'object',
          properties: { severity: STR, object: STR, member: STR, line: INT, message: STR },
        },
      },
      /** Per step asked for (xref, bpCheck, dbSync, deploy, restartAos), once the compile is green or its result was collected elsewhere: "ok" or an object (buildSteps.ts). */
      steps: { type: 'object' },
    },
  },
  run_bp_check: {
    type: 'object',
    properties: {
      ...common,
      model: STR,
      checked: INT,
      notChecked: INT,
      /** Objects in scope of kinds xppbp has no rules for; the text names them. */
      notCheckable: INT,
      newFindings: INT,
      knownFindings: INT,
      /** Of `findings`: the new ones, errors first, then the known ones with showKnown=true. */
      ...listFields,
      findings: {
        type: 'array',
        items: {
          type: 'object',
          /** `known`: only with showKnown=true, on a finding an earlier run already reported. */
          properties: { moniker: STR, path: STR, severity: STR, message: STR, known: BOOL },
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
      /** With a lower bound: the most references there can be, when that is known. */
      totalAtMost: INT,
      /** Reports that use the target, from the symbol index; not part of `total`. */
      reports: INT,
      /** Label uses only the symbol index has, when the database has others; not part of `total`. */
      unrecordedUses: INT,
      source: STR,
      listed: INT,
      limit: INT,
      limitedBy: STR,
      bySide: {
        type: 'array',
        items: { type: 'object', properties: { from: STR, total: INT, listed: INT } },
      },
      /** Rows returned per kind of reference (for a label: per type of object). */
      returnedByType: { type: 'object' },
      topCallers: {
        type: 'array',
        items: { type: 'object', properties: { caller: STR, count: INT } },
      },
      /** What the text says beyond the other fields, one entry per note or block. */
      notes: { type: 'array', items: STR },
      /** xref: one entry per caller, with `uses` (metadata: `referenceType`). Index scan: one per reference, with `file`. */
      references: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            from: STR, caller: STR, path: STR, model: STR, uses: { type: 'object' }, referenceType: STR, count: INT,
            file: STR, line: INT,
          },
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

interface ReferencesHeaderFacts {
  searched?: boolean;
  total?: number;
  totalIsLowerBound?: boolean;
  totalAtMost?: number;
  target?: string;
}

/**
 * The facts every find_references answer states in its header: whether the count is a
 * count ("**Total References Found:** N", "**Total:** N") or not a count of zero at all.
 * Read from the header because the tool has some twenty answers and they share it.
 */
export function referencesHeaderFacts(text: string): ReferencesHeaderFacts {
  const facts: ReferencesHeaderFacts = {};
  const target = /^# References to (?:label )?`([^`]+)`/m.exec(text);
  if (target) facts.target = target[1];
  if (/NOT a count of zero|were NOT searched/.test(text)) facts.searched = false;
  const total = /^\*\*Total(?: References Found)?:\*\* (at least )?(\d+)(\+)?(?:.*, at most (\d+)\))?/m.exec(text);
  if (total) {
    facts.total = Number(total[2]);
    if (total[1] || total[3]) facts.totalIsLowerBound = true;
    if (total[4]) facts.totalAtMost = Number(total[4]);
    if (facts.searched === undefined) facts.searched = true;
  }
  return facts;
}

/** A block of the text answer: a note (`> ` lines), a headed section, or a paragraph. */
interface AnswerBlock {
  /** The heading, without its marks. */
  title?: string;
  lines: string[];
}

/**
 * Split a markdown answer on its own structure: a run of `> ` lines is a block, a `# ` /
 * `## ` heading opens one, and a `---` rule or, outside a `## ` section, a blank line closes
 * it. Lines are kept as written, without the note marks. A code block is copied whole, so
 * X++ in it is never read as a heading or a note.
 */
function answerBlocks(text: string): AnswerBlock[] {
  const out: AnswerBlock[] = [];
  const src = text.split('\n');
  let open: AnswerBlock | null = null;
  let inSection = false;
  const add = (line: string) => {
    if (!open) out.push(open = { lines: [] });
    open.lines.push(line);
  };
  for (let i = 0; i < src.length; i++) {
    const line = src[i];
    if (line.startsWith('```')) {
      // A block the response cap cut has no end: its lines are then read one by one, so
      // the cut notice after them is still a note.
      const end = src.findIndex((l, k) => k > i && l.startsWith('```'));
      if (end > 0) {
        for (; i < end; i++) add(src[i]);
        add(src[end]);
        continue;
      }
    }
    const heading = /^(##?) (.*)$/.exec(line);
    if (heading) {
      inSection = heading[1] === '##';
      out.push(open = { title: heading[2], lines: [] });
    } else if (/^---\s*$/.test(line)) {
      inSection = false;
      open = null;
    } else if (/^>( |$)/.test(line)) {
      const note = [line.replace(/^> ?/, '')];
      while (i + 1 < src.length && /^>( |$)/.test(src[i + 1])) note.push(src[++i].replace(/^> ?/, ''));
      out.push({ lines: note });
      inSection = false;
      open = null;
    } else if (line.trim()) {
      add(line);
    } else if (!inSection) {
      open = null;
    }
  }
  return out;
}

/** The references an entry of `references` stands for: an xref entry can hold several. */
function referencesIn(entry: { uses?: Record<string, number[]>; count?: number }): number {
  return entry.uses ? Object.values(entry.uses).reduce((n, lines) => n + lines.length, 0) : entry.count ?? 1;
}

/**
 * The text answer as a list of notes, without what the fields of `sc` already say. With no
 * fields given, everything is kept.
 */
export function answerNotes(text: string, sc: Record<string, any> = {}): string[] {
  const rows = Array.isArray(sc.references) ? sc.references.reduce((n, r) => n + referencesIn(r), 0) : 0;
  const rowsAreData = rows > 0 && sc.listed === rows;
  const sectionIsData = (title = '') =>
    (title.startsWith('📍') && rowsAreData) || (/^(📊|🔝)/u.test(title) && sc.returnedByType !== undefined);
  const lineIsData = (line: string) =>
    (/^\*\*Total(?: References Found)?:\*\*/.test(line) && sc.total !== undefined) ||
    (line.startsWith('**Showing:**') && sc.listed !== undefined) ||
    // Another source than the bridge stays: its line can say how old the export is.
    (line.startsWith('_Source: C# bridge (DYNAMICSXREFDB)') && sc.source === 'xref');

  const notes: string[] = [];
  for (const { title, lines } of answerBlocks(text)) {
    if (sectionIsData(title)) continue;
    const cutAt = rowsAreData ? /^✂️ Response truncated at (\d+) chars/.exec(lines[0] ?? '')?.[1] : undefined;
    if (cutAt !== undefined) {
      notes.push(`✂️ The text of this reply was cut at ${cutAt} chars. \`references\` holds every row listed; ` +
        'what follows the rows in the text may be missing here.');
      continue;
    }
    const heading = title !== undefined && !(title.startsWith('References to ') && sc.target !== undefined) ? [title] : [];
    const note = [...heading, ...lines.filter(l => !lineIsData(l))].join('\n');
    if (note) notes.push(note);
  }
  return notes;
}

/**
 * Put the final text answer of find_references into structuredContent as `notes`. Some
 * clients (Claude Code among them) give the model structuredContent INSTEAD of the text when
 * a result has both, so everything the text says (the cut and sample notes, the advice, the
 * notes the handler appends) must be in the structured part as well: numbers and rows in
 * their own fields, the rest here. Run on the result as returned, after the cap and every
 * appended note. The notes come before the rows, where a reader meets them first.
 */
export function withNotes(toolName: string, result: any): any {
  if (toolName !== 'find_references' || !result?.structuredContent || typeof result.structuredContent !== 'object') {
    return result;
  }
  const text = result.content?.find((c: any) => c?.type === 'text')?.text;
  if (typeof text !== 'string') return result;
  const { references, ...facts } = result.structuredContent;
  const notes = answerNotes(text, result.structuredContent);
  return {
    ...result,
    structuredContent: { ...facts, ...(notes.length > 0 ? { notes } : {}), ...(references ? { references } : {}) },
  };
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
  const facts = { ...derived, ...own } as Record<string, unknown>;
  // What stopped the list of references; the text says how to get the rest, and `notes` repeats it.
  const { limitedBy } = toolName === 'find_references' && typeof facts.total === 'number' && typeof facts.listed === 'number'
    && typeof facts.limit === 'number'
    ? listFacts({ total: facts.total, listed: facts.listed, limit: facts.limit, totalIsLowerBound: facts.totalIsLowerBound === true })
    : {};
  return {
    ...result,
    structuredContent: {
      ok: result.isError !== true, summary: firstLine(result), ...derived, ...own, ...(limitedBy ? { limitedBy } : {}),
    },
  };
}

/** Characters the structuredContent of a result takes once it is complete. */
export function structuredSize(toolName: string, result: any): number {
  return JSON.stringify(withNotes(toolName, withStructuredContent(toolName, result)).structuredContent ?? null).length;
}
