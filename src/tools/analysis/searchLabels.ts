/**
 * Search Labels Tool
 * Full-text search across indexed AxLabelFile entries.
 * Returns matching labels with their ID, text, comment and model/language info.
 *
 * Typical use-cases:
 *  - Find existing labels before creating new ones
 *  - Discover the @ABC:MyLabel reference syntax to use in code or metadata
 *  - List all labels for a specific label file / model
 */

import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import type { XppServerContext } from '../../types/context.js';
import { getConfigManager } from '../../utils/configManager.js';
import {
  crossModelLabelWarning,
  formatLabelReference,
  isCoreLabelFile,
  isLabelLikelyResolvable,
  labelFilePackage,
  labelProvenanceWarning,
} from '../../utils/labelReference.js';
import { isWorkspaceModel } from '../../workspace/workspaceModels.js';
import { resolverModelVisibility } from '../../utils/workspaceModelVisibility.js';
import { normalizeLabelText } from '../../utils/labelText.js';
import { labelsMissingOnDisk, missingLabelAdvice } from '../../utils/labelDiskCheck.js';
import { loadIndexedFileRoots, resolveIndexedFilePath } from '../../utils/indexedFilePath.js';
import { recordLabelSearch, repeatSearchNotice, searchBudgetNotice } from '../../utils/labelSearchHistory.js';
import { createPhaseTimer } from '../../utils/phaseTimer.js';

/**
 * Emitted only when a label the current model can actually resolve was found.
 * `labels` reads it back to decide whether a batch of queries found anything
 * reusable, so keep the two in step.
 */
export const REUSABLE_MARKER = '💡 Use the label reference syntax in X++:';

/**
 * Opens the answer for a query that matched nothing. `labels` reads it back to
 * collapse those sections in a batch — a paragraph of identical advice repeated
 * once per phrasing was most of a 5 KB result — so keep the two in step.
 */
export const NO_HITS_MARKER = 'No labels found matching';

/**
 * What to do when nothing reusable came back.
 *
 * Rephrasing is the wrong next move and used to be the only one suggested: one
 * benchmark run spent 19 separate `action="search"` calls guessing English
 * wordings for the same message ("cannot be decreased", "rating cannot be
 * lowered", "%1 cannot be lower than %2"), and the answer was "create your own"
 * from the first call onwards. Every phrasing queries the same index, so say
 * that, and hand over the call that ends the loop.
 */
const CREATE_CALL_ADVICE =
  `      labels(action="create", createIfMissing=true, labelFileId="<your model's label file>",\n` +
  `             model="<your model>", labelId="<MeaningOfTheText>",\n` +
  `             translations=[{language:"en-US", text:"…"}])\n` +
  `   createIfMissing reuses the label when it already exists, so that call stands on its own:\n` +
  `   a search before a create is NEVER necessary. Several labels at once — one call, not one each:\n` +
  `      labels(action="create", createIfMissing=true, labelFileId=…, model=…,\n` +
  `             labels=[{labelId:"…", translations:[…]}, {labelId:"…", translations:[…]}])\n` +
  `   And for a label you only need in an object you are about to write, skip this entirely:\n` +
  `   d365fo_file create/modify resolve a raw-text label (or fieldLabel) themselves and report\n` +
  `   which @Ref they reused or created.\n` +
  `   Rephrasing does not help: every wording queries the same index. To try several at once,\n` +
  `   pass query as an array — labels(action="search", query=["…", "…", "…"]) — one call, not one each.\n`;

export const NO_REUSE_ADVICE =
  `➡️  Nothing reusable here — create your own label and move on:\n` + CREATE_CALL_ADVICE;

/**
 * Same call, for the branch where hits DID come back.
 *
 * NO_REUSE_ADVICE opens with "Nothing reusable here", which contradicts a verdict
 * that just reported a resolvable label. Callers resolve the contradiction by
 * searching again — the loop the verdict exists to end.
 */
export const SOME_REUSE_ADVICE =
  `➡️  If none of the hits above says what you need, create your own label and move on:\n` + CREATE_CALL_ADVICE;

/**
 * Marks an answer that found nothing usable without having established that nothing exists:
 * a filtered or capped search, or a model whose references are not known. `labels` reads it
 * back so a batch does not turn it into "create your own"; keep the two in step.
 */
export const NOT_CONCLUSIVE_MARKER = 'ℹ️ Not a "no such label" answer:';

/**
 * Marks a listed row whose label the index has and the .label.txt does not.
 */
export const STALE_MARKER = '👻';

/** Row identity for the stale set — the same three columns the index is keyed by. */
function rowKey(r: { labelId: string; labelFileId: string; model: string }): string {
  return `${r.labelId}\u0000${r.labelFileId}\u0000${r.model}`;
}

/**
 * Which of these rows are phantoms — in the symbol index, absent from disk.
 *
 * `labels(action="info")` has confirmed a single id against its .label.txt since
 * the 2026-08-07 demo; `action="search"` never did, and search is the call an
 * agent makes BEFORE it reuses a label. Benchmark run d79f62a3 (2026-08-17) took
 * all three labels it needed from one search — the enum's, the field's and the
 * error message's — all reported as resolvable [ContosoFinanceSK] hits, none of them
 * on disk. `xppc` does not check labels, so the first build passed; the run paid
 * a second build, a second BP check and ~12 AIU to find out.
 *
 * Core label files (SYS, ApplicationSuite, …) are skipped: this server never
 * writes them, so their rows cannot be phantoms, and proving it would read ~10 MB
 * per language file on every search.
 */
async function findStaleRows(
  rows: Array<{ labelId: string; labelFileId: string; model: string }>,
  symbolIndex: XppServerContext['symbolIndex'],
): Promise<Set<string>> {
  const stale = new Set<string>();
  const groups = new Map<string, { labelFileId: string; model: string; ids: string[] }>();

  for (const r of rows) {
    if (isCoreLabelFile(r.labelFileId)) continue;
    const key = `${r.labelFileId}\u0000${r.model}`;
    const group = groups.get(key) ?? { labelFileId: r.labelFileId, model: r.model, ids: [] };
    if (!group.ids.includes(r.labelId)) group.ids.push(r.labelId);
    groups.set(key, group);
  }

  const roots = groups.size > 0 ? await loadIndexedFileRoots() : [];
  for (const group of groups.values()) {
    let paths: string[];
    try {
      paths = symbolIndex.getLabelFilePaths(group.labelFileId, group.model).map(p => resolveIndexedFilePath(p.filePath, { roots }));
    } catch {
      continue; // No indexed path — no verdict, which is the silent answer.
    }
    if (paths.length === 0) continue;
    // The STORED id goes to the disk check, never a reformatted reference: the
    // 27 legacy files hold `@GLS4170035=…`, so probing them with the bare id
    // would report most of the corpus as missing.
    const verdicts = await labelsMissingOnDisk(group.ids, paths);
    for (const [labelId, missing] of verdicts) {
      if (missing === true) stale.add(rowKey({ labelId, labelFileId: group.labelFileId, model: group.model }));
    }
  }

  return stale;
}

/** What to do about the phantoms, once per result set rather than once per row. */
function staleRowsWarning(
  rows: Array<{ labelId: string; labelFileId: string; model: string }>,
): string {
  return `${STALE_MARKER} ${rows.length} result(s) marked ${STALE_MARKER} are in the symbol index but NOT in ` +
    `their label file on disk — treat them as NOT existing. The index is ahead of the file system ` +
    `(a rolled-back run, a rebuild outside this server, a checkout, an index of another version). Referencing one compiles clean ` +
    `and then fails the best-practice check with "Unknown label". For the first one:
      ${missingLabelAdvice(rows[0])}`;
}

const SearchLabelsArgsSchema = z.object({
  query: z
    .string()
    .describe(
      'Search text — searches label ID, label text and comments (e.g. "customer name", "MyFeature", "batch")',
    ),
  language: z
    .string()
    .optional()
    .default('en-US')
    .describe('Language/locale to search in (default: en-US). Examples: cs, de, sk, en-US'),
  model: z
    .string()
    .optional()
    .describe('Restrict results to a specific model (e.g. ContosoExt, ApplicationPlatform)'),
  labelFileId: z
    .string()
    .optional()
    .describe(
      'Restrict results to ONE label file ID (e.g. ContosoExt, SYS). Omitting it searches every label ' +
      'file at once — the default, and almost always what you want. Running the same query once per ' +
      'label file buys nothing but round trips.',
    ),
  maxResults: z
    .number()
    .optional()
    .describe('Maximum number of labels to list (default 10). Truncated sets report how many more matched.'),
  limit: z.number().optional().describe('Legacy alias of maxResults.'),
  verbose: z
    .boolean()
    .optional()
    .default(false)
    .describe('One line per label by default; true restores the multi-line text/comment/model block.'),
});

/** Labels listed per search unless the caller raises it — a broad phrase query matches dozens (#832). */
const DEFAULT_MAX_RESULTS = 10;

/**
 * How many rows to pull from the index beyond the display cap so the footer can
 * state an exact "and N more". Bounded on purpose — an exact count is not worth
 * scanning the whole label index, so past this the footer says "N+ more".
 */
const OVERFETCH_CAP = 200;

/**
 * Best-effort current model: a `model` filter naming a model of this workspace → configured
 * model → env → the filter. Any other filter comes last: it names whose labels to list, so
 * searching model="Foundation" must not make Foundation's labels the caller's own. Never throws.
 */
function resolveCurrentModel(filter?: string): string | undefined {
  if (filter && isWorkspaceModel(filter)) return filter;
  try {
    const configured = getConfigManager().getModelName();
    if (configured) return configured;
  } catch { /* config not loaded — fall through */ }
  return process.env.D365FO_MODEL_NAME || filter || undefined;
}

export async function searchLabelsTool(request: CallToolRequest, context: XppServerContext) {
  try {
    const args = SearchLabelsArgsSchema.parse(request.params.arguments);
    const { symbolIndex } = context;
    const { query, language, model, labelFileId, verbose } = args;

    const requested = args.maxResults ?? args.limit;
    const maxResults = requested !== undefined && requested > 0 ? Math.floor(requested) : DEFAULT_MAX_RESULTS;
    // Over-fetch so the truncation footer can quantify what it hid.
    const probeLimit = Math.max(maxResults + 1, OVERFETCH_CAP);

    // Phase-timed through the same helper every slow write uses, so a `labels`
    // call that costs seconds says WHERE they went instead of only that it did.
    // Silent below SLOW_CALL_LOG_MS (10 s by default); set SLOW_CALL_LOG_MS=0 to
    // re-measure every call, which is what the 2026-08-25 audit needed and did
    // not have: a 5.6 s mean over 268 real calls that no aggregate could attribute.
    const timer = createPhaseTimer();
    let results = await timer.time('label index query (FTS5)', async () =>
      symbolIndex.searchLabels(query, { language, model, labelFileId, limit: probeLimit }));

    // Why finding nothing usable does not mean nothing exists, or '' when it does.
    const filter = [labelFileId ? `label file "${labelFileId}"` : '', model ? `model "${model}"` : ''].filter(Boolean).join(' in ');
    const filterNote = filter ? `only ${filter} was searched — without that filter every label file is searched at once` : '';

    if (results.length === 0) {
      // Named before the advice: a caller that has already tried five wordings
      // needs to hear that it has, not the same paragraph a sixth time.
      const repeatNotice = `${searchBudgetNotice()}${repeatSearchNotice([query])}`;
      recordLabelSearch(query, true);
      return {
        content: [
          {
            type: 'text',
            text:
              `${NO_HITS_MARKER} "${query}"` +
              (language !== 'en-US' ? ` in language "${language}"` : '') +
              (filter ? ` in ${filter}` : '') +
              '.\n\n' +
              (repeatNotice ? `${repeatNotice}\n` : '') +
              (filterNote ? `${NOT_CONCLUSIVE_MARKER} ${filterNote}.\n${SOME_REUSE_ADVICE}` : NO_REUSE_ADVICE) +
              `💡 To search a different language use the language parameter (e.g. "cs", "de", "sk").` +
              timer.render(),
          },
        ],
      };
    }

    recordLabelSearch(query, false);

    // Normalise column names (DB returns snake_case)
    const normalise = (r: any) => ({
      labelId: r.label_id ?? r.labelId,
      labelFileId: r.label_file_id ?? r.labelFileId,
      model: r.model,
      language: r.language,
      text: r.text,
      comment: r.comment ?? null,
      filePath: r.file_path ?? r.filePath,
    });

    const currentModel = await timer.time('resolve current model', async () => resolveCurrentModel(args.model));

    // Usable = a core label file, the caller's own model, or a package its descriptor references.
    const visibility = resolverModelVisibility();
    const isUsable = (r: ReturnType<typeof normalise>): boolean => {
      const pkg = labelFilePackage(r.filePath);
      return isLabelLikelyResolvable(r.labelFileId, r.model, currentModel,
        pkg !== null && visibility?.visiblePackages.has(pkg.toLowerCase()) === true);
    };

    const atProbeCap = results.length >= probeLimit;
    // "Nothing here is usable" must hold for every match, not for the rows that fit the probe.
    if (atProbeCap && !model && !labelFileId && !results.some(r => isUsable(normalise(r)))) {
      results = results.concat(await timer.time('label index query (SYS and own model)', async () => [
        ...symbolIndex.searchLabels(query, { language, labelFileId: 'SYS', limit: maxResults }),
        ...(currentModel && currentModel.toLowerCase() !== 'applicationplatform' ? symbolIndex.searchLabels(query, { language, model: currentModel, limit: maxResults }) : []),
      ]));
    }

    // Usable labels first, exact texts before partial ones, otherwise the index order: the
    // display cap must not hide a SYS label behind rows this model cannot reference.
    const wanted = normalizeLabelText(query);
    const ranked = results.map(normalise)
      .map(r => ({ r, usable: isUsable(r), exact: normalizeLabelText(r.text ?? '') === wanted }))
      .sort((a, b) => Number(b.usable) - Number(a.usable) || Number(b.exact) - Number(a.exact));

    // The index was queried past the display cap; only the first maxResults are rendered.
    const hidden = Math.max(0, results.length - maxResults);
    const total = `${results.length}${atProbeCap ? '+' : ''}`;
    const scope = `[language: ${language}${model ? `, model: ${model}` : ''}]`;

    // The stop rides on the branch that FOUND something too. A hit means the
    // model can resolve that label, not that it says what the caller needs, so
    // this branch is the one a rephrasing loop actually lives on — it used to be
    // the only one carrying no count at all.
    const budgetStop = searchBudgetNotice();

    const lines: string[] = [
      ...(budgetStop ? [budgetStop] : []),
      hidden > 0
        ? `Found ${total} label(s) matching "${query}" ${scope} — showing first ${maxResults}:`
        : `Found ${results.length} label(s) matching "${query}" ${scope}:`,
      '',
    ];

    const normalised = ranked.slice(0, maxResults).map(e => e.r);

    // Confirm the rows against disk before recommending any of them — an index
    // row is not proof the label exists. Timed like every other phase so a slow
    // check names itself instead of hiding in the total.
    const stale = await timer.time('label disk check', () => findStaleRows(normalised, symbolIndex));
    const staleRows = normalised.filter(r => stale.has(rowKey(r)));
    const usableStale = staleRows.some(isUsable);

    // Owners of the flagged rows, in result order — named once below instead of
    // repeating the same sentence on every line (#832).
    const flaggedModels: string[] = [];
    let flaggedCount = 0;

    for (const r of normalised) {
      // X++ label reference syntax — never double-prefix an id that already
      // carries its label file id (#33/#41: `@SYS:@SYS67433` is rejected by xppbp).
      const ref = formatLabelReference(r.labelFileId, r.labelId);
      const resolvable = isUsable(r);
      if (!resolvable) {
        flaggedCount++;
        if (!flaggedModels.includes(r.model)) flaggedModels.push(r.model);
      }

      const isStale = stale.has(rowKey(r));

      if (verbose) {
        lines.push(`  ${ref}${isStale ? `   ${STALE_MARKER} NOT on disk` : ''}` +
          `${resolvable ? '' : `   ${labelProvenanceWarning(r.model)}`}`);
        lines.push(`  Text    : ${r.text}`);
        if (r.comment) lines.push(`  Comment : ${r.comment}`);
        lines.push(`  Model   : ${r.model}  |  LabelFile: ${r.labelFileId}`);
        lines.push('');
      } else {
        // One line per label: @File:Id — "Text" [owner], with ⚠️ marking the rows
        // the hoisted ownership warning below is about.
        const text = (r.text ?? '').replace(/\s+/g, ' ').trim();
        lines.push(`  ${ref} — "${text}" [${r.model}]${resolvable ? '' : ' ⚠️'}${isStale ? ` ${STALE_MARKER}` : ''}`);
      }
    }

    if (hidden > 0) {
      if (!verbose) lines.push('');
      lines.push(`… and ${hidden}${atProbeCap ? '+' : ''} more — narrow the query or raise maxResults`);
      lines.push('');
    } else if (!verbose) {
      lines.push('');
    }

    // Once per result set, not once per label (#832).
    if (flaggedCount > 0 && !verbose) lines.push(crossModelLabelWarning(
      flaggedModels, flaggedCount, visibility?.model));
    if (staleRows.length > 0) lines.push(staleRowsWarning(staleRows));

    // Only ever *recommend* a label the model can actually resolve — suggesting an
    // unreferenced one is what produced BPErrorUnknownLabel in the sweep (#33/#41).
    // …and never a phantom: a row the .label.txt does not declare is not reusable,
    // whatever the index says about it.
    const recommended = normalised.find(
      r => isUsable(r) && !stale.has(rowKey(r)),
    );
    if (recommended) {
      const ref = formatLabelReference(recommended.labelFileId, recommended.labelId);
      lines.push(`${REUSABLE_MARKER}  literalStr("${ref}")`);
      lines.push(`💡 Or in metadata XML:  <Label>${ref}</Label>`);
    } else {
      const open = [
        filterNote,
        atProbeCap && !filter ? `only the ${results.length} best matches were judged` : '',
        visibility || usableStale ? '' : 'the package references of your model are not known here, so a label marked ⚠️ may resolve',
        usableStale && hidden > 0 ? 'matches beyond the listed ones were not confirmed on disk' : '',
      ].filter(Boolean).join('; ');
      // Two different reasons for "nothing to recommend", and they take different
      // next steps: a label owned elsewhere needs a package reference, a phantom
      // needs creating. Saying the first about the second sent a caller looking
      // for a reference problem that was not there.
      lines.push(
        usableStale
          ? `⚠️ Every ${hidden > 0 ? 'listed ' : ''}hit your model could have used is ${STALE_MARKER} — indexed but not on disk. ` +
            `Nothing here is reusable as-is; create the label (see above) and move on.`
          : `⚠️ None of these labels is in a core label file (SYS/…)${visibility ? ', in' : ' or in'} your own model` +
            `${visibility ? ' or in a package it references' : ''}, so none is recommended as-is.`,
      );
      if (open) lines.push(`${NOT_CONCLUSIVE_MARKER} ${open}.`);
      lines.push('');
      lines.push((open ? SOME_REUSE_ADVICE : NO_REUSE_ADVICE).trimEnd());
    }

    lines.push(timer.render());

    return {
      content: [{ type: 'text', text: lines.join('\n') }],
    };
  } catch (err: any) {
    return {
      content: [{ type: 'text', text: `Error searching labels: ${err.message}` }],
      isError: true,
    };
  }
}

// This handler has no schema of its own — it is reached through a unified
// tool. Tool registration (name, description, inputSchema) lives in
// src/server/toolSchemas/, one file per published tool, aggregated by
// toolSchemas/index.ts. It is NOT in mcpServer.ts; that file only spreads
// the aggregated array into the ListTools response.
