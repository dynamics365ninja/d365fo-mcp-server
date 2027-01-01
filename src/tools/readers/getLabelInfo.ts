/**
 * Get Label Info Tool
 * Returns all language translations for a specific label ID.
 * Also lists all available label files (AxLabelFile IDs) for a model.
 */

import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import type { XppServerContext } from '../../types/context.js';
import { loadIndexedFileRoots, resolveIndexedFilePath } from '../../utils/indexedFilePath.js';
import { formatLabelReference } from '../../utils/labelReference.js';
import { getConfigManager } from '../../utils/configManager.js';
import { labelMissingOnDisk, missingLabelAdvice } from '../../utils/labelDiskCheck.js';
import { existsSync } from 'fs';

/** Label files described in full when nothing narrows the list. */
const MAX_FILES_IN_FULL = 40;

const GetLabelInfoArgsSchema = z.object({
  labelId: z
    .string()
    .optional()
    .describe(
      'Exact label ID to look up (e.g. MyFeature, BatchGroup). ' +
        'Omit to list available label files for the model instead.',
    ),
  labelFileId: z
    .string()
    .optional()
    .describe('Label file ID (e.g. ContosoExt, SYS, ApplicationPlatform)'),
  model: z.string().optional().describe('Model to filter by (e.g. ContosoExt)'),
});

/** Label files on disk without a single label: they have no row to list. */
async function emptyLabelFiles(symbolIndex: XppServerContext['symbolIndex'], model?: string, labelFileId?: string): Promise<string[]> {
  if (!model) return [];
  try {
    const paths = [...(symbolIndex.getIndexedFilePaths?.(model) ?? []), ...(symbolIndex.getAllLabelFilePaths?.() ?? [])];
    const roots = await loadIndexedFileRoots();
    return [...new Set(paths.map(p => resolveIndexedFilePath(p, { roots })))].filter(p => {
      const m = /[\\/]([^\\/]+)[\\/]AxLabelFile[\\/]LabelResources[\\/][^\\/]+[\\/]([^\\/.]+)\.[^\\/]*\.label\.txt$/i.exec(p);
      return m !== null && m[1].toLowerCase() === model.toLowerCase() &&
        (!labelFileId || m[2].toLowerCase() === labelFileId.toLowerCase()) && existsSync(p);
    });
  } catch {
    return [];
  }
}

export async function getLabelInfoTool(request: CallToolRequest, context: XppServerContext) {
  try {
    const args = GetLabelInfoArgsSchema.parse(request.params.arguments);
    const { symbolIndex } = context;
    const { labelId, labelFileId, model } = args;

    // Mode A: no labelId → list available AxLabelFile IDs
    if (!labelId) {
      // When a specific labelFileId is requested, narrow the listing to it and
      // additionally surface the physical .label.txt path for each language so
      // the caller never has to shell out to locate the file on disk. The narrowing
      // is the query's job — doing it here meant every such call still grouped the
      // whole labels table first (see getLabelFileIds).
      const found = symbolIndex.getLabelFileIds(model, labelFileId);
      // Unfiltered, this is every label file installed: the own ones first, the rest by name only
      // as far as they fit, or the response cap cuts the list before it reaches them.
      let files = found;
      if (!model && !labelFileId && found.length > MAX_FILES_IN_FULL) {
        const ownModel = getConfigManager().getModelName()?.toLowerCase();
        const isOwn = (f: { model: string }) => f.model.toLowerCase() === ownModel;
        files = [...found.filter(isOwn), ...found.filter(f => !isOwn(f))].slice(0, MAX_FILES_IN_FULL);
      }

      if (files.length === 0) {
        const empty = await emptyLabelFiles(symbolIndex, model, labelFileId);
        if (empty.length > 0) {
          return { content: [{ type: 'text', text:
            `The label file exists but holds no labels yet:\n${empty.map(f => `  ${f}`).join('\n')}\n` +
            'Add labels to it with labels(action="create"); no new label file is needed.' }] };
        }
        return {
          content: [
            {
              type: 'text',
              text:
                `No label files found` +
                (labelFileId ? ` matching labelFileId "${labelFileId}"` : '') +
                (model ? ` for model "${model}"` : '') +
                `.\n` +
                `Make sure labels are indexed (run build-database with INCLUDE_LABELS=true).`,
            },
          ],
        };
      }

      const lines: string[] = [
        labelFileId
          ? `Label file "${labelFileId}"${model ? ` in model "${model}"` : ''}:`
          : `Available AxLabelFile IDs${model ? ` in model "${model}"` : ''}:`,
        '',
      ];
      for (const f of files) {
        lines.push(`  LabelFileId : ${f.labelFileId}`);
        lines.push(`  Model       : ${f.model}`);

        // Physical file paths per language (only when a specific file was asked for,
        // so the generic "list everything" view stays compact).
        if (labelFileId) {
          // Without `model` the query spans every model that has this label file id;
          // each listed file is judged by its own model's paths only.
          const paths = symbolIndex
            .getLabelFilePaths(f.labelFileId, model)
            .filter(p => p.model === f.model);
          // The index outlives the files: a language whose file was deleted (git clean,
          // branch switch) keeps its rows until the next build, and reporting it as one
          // of the file's languages invites a write that recreates it. Such rows are
          // dropped here, so search and every other reader stop seeing them too.
          //
          // Only when another file of the same label file IS on disk: that proves the
          // indexed paths are this machine's. With none present the index was built
          // elsewhere (a downloaded database, a build VM's drive) or the drive is not
          // mounted, and pruning would wipe the label file from the index.
          const present = new Map(paths.map(p => [p.filePath, existsSync(p.filePath)]));
          const live = new Set(paths.filter(p => present.get(p.filePath)).map(p => p.language));
          const pathsAreLocal = live.size > 0;
          const gone = pathsAreLocal ? paths.filter(p => !present.get(p.filePath)) : [];
          const stale = [...new Set(gone.map(p => p.language))].filter(l => !live.has(l));
          let pruned = gone.length > 0;
          for (const p of gone) {
            try {
              symbolIndex.removeLabelsByFile(p.filePath);
            } catch {
              pruned = false; // read-only index: report the rows, leave them
            }
          }
          const languages = f.languages.split(',').filter(l => !stale.includes(l));
          lines.push(`  Languages   : ${languages.join(',')}`);
          if (paths.length > 0 && !pathsAreLocal) {
            lines.push(
              `  On disk     : none of the indexed files exist on this machine — the index was built ` +
              `elsewhere or the drive is unavailable; languages are as indexed.`,
            );
          }
          if (stale.length > 0) {
            lines.push(
              `  Stale index : ${stale.join(',')} — the label file is no longer on disk; NOT a language of ` +
              `this label file. ` +
              (pruned ? 'Its rows were removed from the index.' : 'Re-run build-database to drop its rows.'),
            );
          }
          if (paths.length > 0) {
            lines.push(`  Files       :`);
            for (const p of paths) {
              lines.push(`    [${p.language.padEnd(6)}] ${p.filePath}${present.get(p.filePath) || !pathsAreLocal ? '' : '  (missing on disk)'}`);
            }
          } else {
            lines.push(
              `  Files       : (no physical path indexed — label rows may predate path tracking; ` +
              `re-run build-database with INCLUDE_LABELS=true to populate file paths)`,
            );
          }
        } else {
          lines.push(`  Languages   : ${f.languages}`);
        }
        lines.push('');
      }
      if (files.length < found.length) {
        lines.push(`${found.length - files.length} more label files are not listed. Pass model or labelFileId to see one.`, '');
      }
      lines.push(
        `💡 Use labels(action="search") to find a label by text, or labels(action="info") with labelId to see all translations.`,
      );
      return { content: [{ type: 'text', text: lines.join('\n') }] };
    }

    // Mode B: look up a specific label ID
    const rows = symbolIndex.getLabelById(labelId, labelFileId, model);

    if (rows.length === 0) {
      // #888: this used to read "Label … not found", a claim about the label —
      // and a session believed it and concluded a shipped label was absent from
      // the build. The lookup only ever proves that no KEY matched; say that,
      // and point at the one call that resolves an id without knowing its text.
      return {
        content: [
          {
            type: 'text',
            text:
              `No label matched the ID "${labelId}"` +
              (labelFileId ? ` in label file "${labelFileId}"` : '') +
              (model ? ` in model "${model}"` : '') +
              `. This says the key did not match — not that the label is absent from the build.\n\n` +
              `💡 labels(action="search", query="${labelId}") resolves a known ID in one call ` +
              `(no model/labelFileId needed) and shows the exact stored key.\n` +
              (labelFileId || model
                ? `   The labelFileId/model filters are optional here — drop them and retry.\n`
                : '') +
              `   IDs match case-sensitively except for the legacy @XXXnnnnn form.`,
          },
        ],
        isError: true,
      };
    }

    const first = rows[0];
    // #33/#41: never emit `@SYS:@SYS67433` — an id that already carries its label
    // file id is a complete reference, and xppbp rejects the doubled form.
    //
    // Formatted from the STORED id, not the caller's spelling (#888): the lookup
    // now accepts `GLS4170035`, `@GLS4170035` and `@GLS:GLS4170035` alike, and
    // only the stored one tells us whether the sigil belongs to the key.
    const ref = formatLabelReference(first.labelFileId, first.labelId);

    // An index row is not proof the label exists. Confirm against the .label.txt
    // before handing back a reference the caller will paste into XML — a stale row
    // otherwise surfaces as `Unknown label` at build time, several steps later.
    //
    // Every model, including Microsoft's: gating this on isCustomModel() looks
    // right and is not, because isStandardModel() is defined as "not custom" and
    // an unrecognised model therefore reads as Microsoft's. The shared core model
    // whose phantom label started all this is exactly such a model, so the gate
    // would have switched the check off in the one place it had to fire. What
    // makes the big files affordable is the read budget in labelMissingOnDisk:
    // the @SYS sweep that measured 17 s now gives up at 218 ms with no verdict.
    const labelRoots = await loadIndexedFileRoots();
    const indexedPaths = symbolIndex
      .getLabelFilePaths(first.labelFileId, first.model)
      .map(p => resolveIndexedFilePath(p.filePath, { roots: labelRoots }));
    //
    // The STORED id goes to the disk check, never the caller's (#888). The file
    // holds `@GLS4170035=Accountants`, so probing it with the bare `GLS4170035`
    // the lookup now accepts would report every label in the 27 legacy files as
    // "in the index but NOT on disk" — a false verdict on 61% of the rows.
    if (await labelMissingOnDisk(first.labelId, indexedPaths)) {
      return {
        content: [{
          type: 'text',
          text:
            `⚠️ Label "${ref}" is in the symbol index but NOT in its label file on disk — ` +
            `treat it as NOT existing.\n` +
            `Checked: ${indexedPaths.join(', ')}\n\n` +
            `The index is ahead of the file system (a rolled-back run, a rebuild outside this ` +
            `server, a checkout, an index of another version). Using this reference compiles to a best-practice error ` +
            `"Unknown label '${ref}'".\n\n` +
            missingLabelAdvice(first),
        }],
        isError: true,
      };
    }

    const lines: string[] = [
      `Label: ${ref}`,
      `Model: ${first.model}  |  LabelFile: ${first.labelFileId}`,
      '',
      'Translations:',
    ];

    // Group by language, sorted
    const sorted = [...rows].sort((a, b) => {
      // en-US first, then alphabetical
      if (a.language === 'en-US') return -1;
      if (b.language === 'en-US') return 1;
      return a.language.localeCompare(b.language);
    });

    for (const r of sorted) {
      lines.push(`  [${r.language.padEnd(6)}]  ${r.text}`);
    }

    // Comment from en-US (or first available)
    const enUS = rows.find(r => r.language === 'en-US') ?? rows[0];
    if (enUS.comment) {
      lines.push('');
      lines.push(`Comment: ${enUS.comment}`);
    }

    lines.push('');
    lines.push('Usage in X++:');
    lines.push(`  literalStr("${ref}")`);
    lines.push('');
    lines.push('Usage in metadata XML:');
    lines.push(`  <Label>${ref}</Label>`);
    lines.push(`  <HelpText>${ref}</HelpText>`);

    return { content: [{ type: 'text', text: lines.join('\n') }] };
  } catch (err: any) {
    return {
      content: [{ type: 'text', text: `Error getting label info: ${err.message}` }],
      isError: true,
    };
  }
}

// This handler has no schema of its own — it is reached through a unified
// tool. Tool registration (name, description, inputSchema) lives in
// src/server/toolSchemas/, one file per published tool, aggregated by
// toolSchemas/index.ts. It is NOT in mcpServer.ts; that file only spreads
// the aggregated array into the ListTools response.
