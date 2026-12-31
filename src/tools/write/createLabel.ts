/**
 * Create Label Tool
 * Adds a new label to an existing AxLabelFile in a custom model.
 *
 * For each language that has a .label.txt file in the model, the tool:
 *  1. Checks that the label ID does not already exist
 *  2. Inserts the label in alphabetical order
 *  3. Writes the updated file back to disk
 *  4. Updates the SQLite label index
 *
 * If the AxLabelFile does not exist yet (new label file), the tool also
 * creates the XML descriptor files and directory structure.
 */

import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import { writeFileAtomic } from '../../utils/atomicFileWrite.js';
import { z } from 'zod';
import type { XppServerContext } from '../../types/context.js';
import type { XppSymbolIndex } from '../../metadata/symbolIndex.js';
import { promises as fs } from 'fs';
import * as path from 'path';
import { getConfigManager } from '../../utils/configManager.js';
import { defaultPackagesRoot } from '../../utils/packagesRoot.js';
import { PackageResolver } from '../../utils/packageResolver.js';
import { readOnlyWriteRefusal } from '../../utils/metadataRoots.js';
import { crossModelWriteRefusal, standDownNotice } from '../../utils/crossModelWriteGuard.js';
import { resolveAnchorModel } from './writeAnchorGuard.js';
import { detectEol } from '../../utils/eolUtils.js';
import { isLabelLikelyResolvable, labelFilePackage } from '../../utils/labelReference.js';
import { resolverModelVisibility } from '../../utils/workspaceModelVisibility.js';
import {
  deriveLabelIdFromText, formatLabelReference, isValidLabelFileId, labelIdSpellings,
  parseLabelReference, suggestLabelFileId,
} from '../../utils/labelReference.js';
import { isExtensionLabelFile, isListedLabelLanguage, parseLabelLanguages } from '../../metadata/labelParser.js';
import { ProjectFileManager, ProjectFileFinder } from '../../workspace/projectFile.js';
import { resolveProjectForModel, describeProjectMismatch } from '../../workspace/workspaceModels.js';
import { recordWriteSideEffect } from '../../utils/writeSideEffects.js';
import { forgetCreatedArtifact, lookupCreatedArtifact, recordCreatedArtifact } from '../../workspace/createdArtifactLedger.js';

const UTF8_BOM = '\uFEFF';

// Input schema

const TranslationSchema = z.object({
  language: z.string().describe('Locale code (e.g. en-US, cs, de, sk)'),
  text: z.string().describe('Translated label text for this language'),
  comment: z.string().optional().describe('Optional developer comment for this language'),
});

/**
 * Exported so argument validation can be tested WITHOUT calling the tool: the
 * create branch writes real .label.txt files into a live model, so a test that
 * exercises it through createLabelTool leaves labels behind in the environment.
 */
export const CreateLabelArgsSchema = z.object({
  labelId: z
    .string()
    .regex(/^[A-Za-z][A-Za-z0-9_]*$/, 'Label ID must be alphanumeric (no spaces)')
    .describe(
      'Label identifier — must be unique within the label file. ' +
      '⛔ NEVER add a model/object prefix to label IDs. ' +
      'Label IDs describe the meaning of the text, NOT the owning object. ' +
      'Good examples: "CustomerName", "InvoiceDate", "ErrorAmountNegative". ' +
      'Bad examples (with prefix): "MyModelCustomerName", "ContosoExtInvoiceDate".',
    ),
  labelFileId: z
    .string()
    .regex(
      /^[A-Za-z][A-Za-z0-9_]*$/,
      'Label file ID must start with a letter and contain only letters, digits and underscores — ' +
      'it is the first half of an @LabelFileId:LabelId reference, so a hyphen or dot ends the ' +
      'identifier and makes every label in the file unreferenceable (BPErrorLabelIsText). ' +
      'If you passed the MODEL name and the model name itself contains a hyphen ("fm-mcp"), that is ' +
      'expected and there is nothing to fix in the model: pass a valid identifier instead ("fmmcp"), ' +
      'and the label file still lives in the model directory.',
    )
    .describe(
      'Label file ID to add the label to (e.g. ContosoExt). Must exist in the model, or be creatable ' +
      '(createLabelFileIfMissing=true, default). ⛔ For a NEW label file this ID is the MODEL name — ' +
      'never the bare EXTENSION_PREFIX (e.g. use "ContosoExt", not "Con"). The file lives inside the ' +
      'model directory regardless of prefix, so an ID that is not the model name will not resolve. ' +
      'When the model name itself is not a valid identifier (e.g. "fm-mcp"), the label file ID CANNOT ' +
      'equal it — pass a valid one ("fmmcp"); the file still lives in the model directory.',
    ),
  model: z
    .string()
    .describe('Model name that owns the label file (e.g. ContosoExt, ApplicationSuite)'),
  packageName: z
    .string()
    .optional()
    .describe('Package name for the model. Auto-resolved if omitted.'),
  translations: z
    .array(TranslationSchema)
    .min(1)
    .describe(
      'Label text for each language. At minimum provide en-US. ' +
        'Matches locales case-insensitively (it_IT reads as it-IT), then uses the nearest supplied parent ' +
        'locale (it for it-IT), or for a bare-language folder its one supplied regional translation ' +
        '(de-DE for de). Otherwise uses en-US, or the first supplied translation. Every fallback is ' +
        'reported, in bulk mode too.',
    ),
  languages: z
    .array(z.string())
    .optional()
    .describe(
      'Restrict which language .label.txt files are written/created. ' +
        'When provided, the label is created ONLY for these locales (e.g. ["en-US"] for an ' +
        'English-only customization), creating the folders if needed. ' +
        'When omitted or empty, the label is written to every language the label file already ' +
        'has (its own .label.txt or descriptor); a folder that only OTHER label files of the ' +
        'model use is not one of its languages. A supplied translation for a language the file ' +
        'lacks is added only when LABEL_LANGUAGES lists it (exact code: fi is not fi-FI), else ' +
        'it is reported as "Not written". A label file with no language yet starts with every ' +
        'LABEL_LANGUAGES language (untranslated ones get the fallback text). Pass `languages` ' +
        'only to add a language to a file on purpose.',
    ),
  description: z
    .string()
    .optional()
    .describe(
      'Label description written as the comment line in .label.txt. ' +
      'Defaults to the VS project name (from .rnrproj) when omitted, ' +
      'then falls back to labelFileId. Per-translation comment and defaultComment take priority over this.',
    ),
  defaultComment: z
    .string()
    .optional()
    .describe('Developer comment used for languages that have no explicit comment'),
  packagePath: z
    .string()
    .optional()
    .describe('Root packages path. Auto-detected from environment config if omitted.'),
  projectPath: z
    .string()
    .optional()
    .describe('Path to the .rnrproj project file. Auto-detected from .mcp.json if omitted.'),
  solutionPath: z
    .string()
    .optional()
    .describe('Path to the .sln solution directory. Used as fallback to find .rnrproj if projectPath is not set.'),
  addToProject: z
    .boolean()
    .optional()
    .default(true)
    .describe('Add label file XML descriptors to the VS project (.rnrproj) so builds detect them (default: true)'),
  createLabelFileIfMissing: z
    .boolean()
    .optional()
    .default(true)
    .describe(
      'If true (default) and the AxLabelFile does not exist yet, create it with the provided ' +
        'translations. A wrong-path guard still fails loudly when the model directory is not found, ' +
        'so this never produces a phantom label file. Set to false to fail fast instead of creating.',
    ),
  allowExtensionLabelFile: z
    .boolean()
    .optional()
    .default(false)
    .describe(
      'Escape hatch to allow writing into a label file EXTENSION (a labelFileId ' +
        'carrying the "_Extension" marker). Off by default: new labels belong in the ' +
        "model's own ORIGINAL label file, not in an extension. Only set true if you " +
        'genuinely intend to add labels to an extension label file.',
    ),
  updateIndex: z
    .boolean()
    .optional()
    .default(true)
    .describe('Update the MCP label index after writing files (default: true)'),
  sortLabels: z
    .boolean()
    .optional()
    .describe(
      'Sort labels alphabetically when writing .label.txt files. ' +
        'When false, new labels are appended at the end preserving existing file order. ' +
        'Defaults to the LABEL_SORT_ORDER env var ("alphabetical" = true, "append" = false), or true if not set.',
    ),
  overwriteExisting: z
    .boolean()
    .optional()
    .default(false)
    .describe(
      'Update mode (set automatically by labels(action="update")): overwrite the text of an ' +
        'existing label instead of skipping it — in the languages the call supplies a translation ' +
        'for (exact, parent or regional). A language that would only get the en-US/first-supplied ' +
        'fallback keeps its text, unless that text is a copy of the fallback source; an existing ' +
        'comment is kept unless comment/defaultComment/description is given. When the label is ' +
        'absent in a target language it is created (upsert). Off by default so create never ' +
        'clobbers existing text.',
    ),
  createIfMissing: z
    .boolean()
    .optional()
    .default(false)
    .describe(
      'Upsert-lite for action="create": create the label when it is absent, and when it already ' +
        'exists REUSE it (existing text untouched) and report the reference instead of an ' +
        '"already exists, nothing written" warning. Lets one call replace the mandated ' +
        'search-then-create pair. Never overwrites — that is action="update".',
    ),
});

// Helpers

type LabelEntry = { text: string; comment?: string };

/**
 * One label of a .label.txt file, with the lines it was read from: the lines between the
 * label above and this one (blank lines, a `# Section` line, a stray comment), its
 * `Id=Text` line and the ` ;comment` lines directly below it. A rewrite emits these lines
 * as they were unless the label itself changed, so the diff of adding one label is that
 * one line, and it lands in the group of the label above it.
 */
interface LabelBlock {
  id: string;
  entry: LabelEntry;
  leading: string[];
  labelLine: string;
  commentLines: string[];
}

/** A .label.txt file: the lines before its first label, its labels in file order, the lines after the last. */
interface LabelFileDoc {
  preamble: string[];
  blocks: LabelBlock[];
  epilogue: string[];
}

const isLabelCommentLine = (line: string) => line.startsWith(' ;') || line.startsWith('\t;');

/** The label ID a line declares, or null for a comment, `#`, blank or malformed line. */
function labelIdOfLine(line: string): string | null {
  if (isLabelCommentLine(line) || line.startsWith('#') || line.startsWith(';')) return null;
  const eqIdx = line.indexOf('=');
  if (eqIdx <= 0) return null;
  const labelId = line.substring(0, eqIdx).trim();
  return labelId && !/\s/.test(labelId) ? labelId : null;
}

/** Parse a .label.txt file into its preamble and label blocks, keeping every line. */
function parseLabelDoc(content: string): LabelFileDoc {
  const lines = content.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop(); // the final line ending
  const doc: LabelFileDoc = { preamble: [], blocks: [], epilogue: [] };
  let current: LabelBlock | null = null;
  let pending: string[] = []; // lines since the last label's comment run

  for (const line of lines) {
    const labelId = labelIdOfLine(line);
    if (labelId) {
      current = {
        id: labelId,
        entry: { text: line.substring(line.indexOf('=') + 1) },
        leading: pending,
        labelLine: line,
        commentLines: [],
      };
      pending = [];
      doc.blocks.push(current);
    } else if (!current) {
      doc.preamble.push(line);
    } else if (isLabelCommentLine(line) && pending.length === 0) {
      // The label's own comment: the run of comment lines directly below it.
      current.commentLines.push(line);
      const commentText = line.replace(/^[ \t];/, '').trim();
      current.entry.comment = current.entry.comment ? `${current.entry.comment} ${commentText}` : commentText;
    } else {
      pending.push(line);
    }
  }
  doc.epilogue = pending;
  return doc;
}

/** The labels of a parsed file: labelId → { text, comment }, the last one winning a duplicate. */
function labelMapOf(doc: LabelFileDoc): Map<string, LabelEntry> {
  return new Map(doc.blocks.map(b => [b.id, b.entry]));
}

/** Parse a .label.txt file into an ordered map: labelId → { text, comment } */
function parseLabelMap(content: string): Map<string, LabelEntry> {
  return labelMapOf(parseLabelDoc(content));
}

/** Case-insensitive ordinal comparison of two label IDs.
 *  Matches Visual Studio's ordering of .label.txt entries, where `_` (0x5F) sorts
 *  AFTER all letters. A locale-aware comparer (e.g. localeCompare) instead sorts `_`
 *  BEFORE letters, which shuffles `word_`-prefixed IDs on every write and produces
 *  spurious git diffs. Equivalent to .NET's StringComparer.OrdinalIgnoreCase. */
function compareLabelIdsOrdinalCI(a: string, b: string): number {
  const ua = a.toUpperCase();
  const ub = b.toUpperCase();
  return ua < ub ? -1 : ua > ub ? 1 : 0;
}

/** Render a label file back to .label.txt content with UTF-8 BOM.
 *  `map` is `labelMapOf(doc)` after the caller's changes. A label whose entry is still the
 *  one parsed is written with its original lines, a changed one gets a new `Id=Text` line
 *  (and comment lines when the comment changed), and a new one is added. Lines that are
 *  no label (blank, `#` and stray comment lines) are kept: the ones before the first label
 *  and after the last stay there, the others travel with the label below them.
 *  When `sort` is true (default), labels are sorted by label ID, stably.
 *  When `sort` is false, they keep file order and new labels are appended.
 *  `eol` should be the line ending detected from the existing file (defaults to CRLF for new files). */
function serializeLabelMap(
  doc: LabelFileDoc,
  map: Map<string, LabelEntry>,
  sort = true,
  eol: '\r\n' | '\n' = '\r\n',
): string {
  const lastBlockOf = new Map(doc.blocks.map(b => [b.id, b]));
  const blocks: LabelBlock[] = doc.blocks.map(b => {
    const now = map.get(b.id);
    // An earlier duplicate of an id, or a label nobody changed: as it was.
    if (!now || now === b.entry || lastBlockOf.get(b.id) !== b) return b;
    return {
      ...b,
      entry: now,
      labelLine: now.text === b.entry.text ? b.labelLine : `${b.id}=${now.text}`,
      commentLines: now.comment === b.entry.comment ? b.commentLines : now.comment ? [` ;${now.comment}`] : [],
    };
  });
  for (const [id, entry] of map) {
    if (lastBlockOf.has(id)) continue;
    blocks.push({
      id, entry, labelLine: `${id}=${entry.text}`,
      leading: [], commentLines: entry.comment ? [` ;${entry.comment}`] : [],
    });
  }
  if (sort) blocks.sort((a, b) => compareLabelIdsOrdinalCI(a.id, b.id));

  const lines = [...doc.preamble];
  for (const b of blocks) lines.push(...b.leading, b.labelLine, ...b.commentLines);
  lines.push(...doc.epilogue);
  // End with a newline, prepend UTF-8 BOM for D365FO compatibility
  return UTF8_BOM + lines.join(eol) + eol;
}

/**
 * The label languages create works with (LABEL_LANGUAGES), or null when it is unset
 * or `all` — null imposes no restriction. Unlike the indexer, an unset setting does
 * not fall back to the registry default: create keeps its unrestricted behaviour
 * for a server nobody configured.
 */
export function configuredLabelLanguages(
  raw: string | undefined = process.env.LABEL_LANGUAGES,
): string[] | null {
  return raw?.trim() ? parseLabelLanguages(raw) : null;
}

/** Write file with UTF-8 BOM signature */
async function writeFileWithBom(filePath: string, content: string): Promise<void> {
  // Ensure content starts with BOM
  const contentWithBom = content.startsWith(UTF8_BOM) ? content : UTF8_BOM + content;
  await writeFileAtomic(filePath, contentWithBom);
}

/** XML descriptor content for a new AxLabelFile locale.
 *  CRLF line endings, as Visual Studio writes them — an LF descriptor shows up
 *  as a line-ending diff the first time VS saves it. */
export function buildAxLabelFileXml(
  labelFileId: string,
  language: string,
  packageName: string,
  model: string,
): string {
  // D365FO requires <Language> for every locale except en-US (which is the implicit default).
  const languageElement = language !== 'en-US' ? `\t<Language>${language}</Language>\r\n` : '';
  return (
    `<?xml version="1.0" encoding="utf-8"?>\r\n` +
    `<AxLabelFile xmlns:i="http://www.w3.org/2001/XMLSchema-instance">\r\n` +
    `\t<Name>${labelFileId}_${language}</Name>\r\n` +
    `\t<LabelContentFileName>${labelFileId}.${language}.label.txt</LabelContentFileName>\r\n` +
    `\t<LabelFileId>${labelFileId}</LabelFileId>\r\n` +
    languageElement +
    `\t<RelativeUriInModelStore>${packageName}\\${model}\\AxLabelFile\\LabelResources\\${language}\\${labelFileId}.${language}.label.txt</RelativeUriInModelStore>\r\n` +
    `</AxLabelFile>`  // no trailing newline, as in VS-created descriptors
  );
}

/**
 * Normalize common parameter-name variants before validation.
 * Some MCP clients guess the schema and send `labelFile` instead of `labelFileId`,
 * or a scalar `value`/`text`/`label` instead of the `translations` array.
 * This keeps those calls working while the canonical names stay the source of truth.
 */
function normalizeCreateLabelArgs(raw: unknown): Record<string, unknown> {
  if (raw === null || typeof raw !== 'object') return {};
  const args: Record<string, unknown> = { ...(raw as Record<string, unknown>) };

  // labelFile / labelfile → labelFileId
  if (args.labelFileId === undefined) {
    const alias = args.labelFile ?? (args as any).labelfile ?? args.labelFileID;
    if (typeof alias === 'string') args.labelFileId = alias;
  }
  delete args.labelFile;
  delete (args as any).labelfile;
  delete args.labelFileID;

  // model defaults to labelFileId (they are typically identical)
  if (args.model === undefined && typeof args.labelFileId === 'string') {
    args.model = args.labelFileId;
  }

  // scalar value / text / label → translations: [{ language: 'en-US', text }]
  if (args.translations === undefined) {
    const scalar = args.value ?? args.text ?? args.label;
    if (typeof scalar === 'string') {
      const language = typeof args.language === 'string' ? args.language : 'en-US';
      args.translations = [{ language, text: scalar }];
    }
  }
  delete args.value;
  delete args.text;
  delete args.label;

  return args;
}

// Bulk fan-out

/**
 * Pull a `labels: [...]` array off the raw args, if present and non-empty.
 * Bulk callers pass shared fields (labelFileId, model, paths…) at the top level
 * and one entry per label ({ labelId, translations, … }). Returns null for the
 * ordinary single-label shape so the normal path runs unchanged.
 */
export function extractBulkLabels(raw: unknown): Array<Record<string, unknown>> | null {
  if (raw === null || typeof raw !== 'object') return null;
  const arr = (raw as Record<string, unknown>).labels;
  if (!Array.isArray(arr) || arr.length === 0) return null;
  return arr.filter((e): e is Record<string, unknown> => e !== null && typeof e === 'object');
}

/** The single-label create signature, injectable so the fan-out is testable. */
export type SingleLabelRunner = (
  request: CallToolRequest,
  context: XppServerContext,
) => Promise<any>;

/**
 * Create (or, with overwriteExisting, update) many labels in one call. Each entry is merged over the shared top-level
 * fields and routed through the single-label path (which keeps validation, file
 * creation and indexing identical), then results are aggregated into one report.
 * Continues past per-label failures so one bad entry doesn't abort the batch.
 */
export async function createLabelsBulk(
  entries: Array<Record<string, unknown>>,
  raw: Record<string, unknown>,
  context: XppServerContext,
  runSingle: SingleLabelRunner = createLabelTool,
): Promise<{ content: Array<{ type: 'text'; text: string }>; isError: boolean }> {
  // Shared fields = everything except the per-entry array and any top-level
  // labelId/translations (each entry owns those).
  const shared: Record<string, unknown> = { ...raw };
  delete shared.labels;
  delete shared.labelId;
  delete shared.translations;

  // labels(action="update") reaches this code with overwriteExisting forced true, so
  // the header and the counts name the action that ran instead of always "create".
  const isUpdate = (flag: unknown): boolean => flag === true || flag === 'true';
  const action = isUpdate(shared.overwriteExisting) ? 'update' : 'create';

  const lines: string[] = [];
  const counts = { created: 0, updated: 0, reused: 0, unchanged: 0 };
  let failed = 0;

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const mergedArgs = { ...shared, ...entry };
    const labelId = typeof entry.labelId === 'string' ? entry.labelId : `(entry ${i + 1})`;
    const subRequest: CallToolRequest = {
      method: 'tools/call',
      params: { name: 'create_label', arguments: mergedArgs },
    };
    // Recurses into the single-label path: mergedArgs carries no `labels` array,
    // so extractBulkLabels returns null and the normal handler runs.
    const res = await runSingle(subRequest, context);
    const full = res?.content?.[0]?.text ?? '(no output)';
    // The same id in other label files comes first in the reply, as a list: one line per label here.
    const clash = /^⚠️ Label ID "[^"]*" (already exists in \d+ other label file\(s\)):\n[\s\S]*?\n\n(?=\S)/.exec(full);
    const text = clash ? full.slice(clash[0].length) : full;
    if (res?.isError) {
      failed++;
      lines.push(`🔴 ${labelId}: ${text.split('\n')[0]}`);
    } else {
      // Count what the single-label reply says happened, not what was asked for: a
      // label that was already there is reused or left alone, not created or updated.
      // An update that had to create the label (upsert) still reads "updated" there.
      if (/already exists — reusing it/.test(text)) counts.reused++;
      else if (/left unchanged —|already exists in all languages/.test(text)) counts.unchanged++;
      else if (/" updated successfully/.test(text)) counts.updated++;
      else if (/" created successfully/.test(text)) counts.created++;
      else counts[isUpdate(mergedArgs.overwriteExisting) ? 'updated' : 'created']++;
      lines.push(`🟢 ${labelId}: ${text.split('\n')[0]}${clash ? ` (the id ${clash[1]})` : ''}`);
      // The summary keeps one line per label; a fallback is the part of the
      // detail that must not be dropped with the rest.
      lines.push(...text.split('\n').filter((l: string) => /^⚠ (Translation fallback|Kept existing text)/.test(l.trimStart())).map((l: string) => `    ${l.trim()}`));
    }
  }

  // The action's own verb is always stated, even at 0. The others only when they occurred.
  const main = action === 'update' ? 'updated' : 'created';
  const parts = (['created', 'updated', 'reused', 'unchanged'] as const)
    .filter(k => k === main || counts[k] > 0)
    .sort((a, b) => Number(b === main) - Number(a === main))
    .map(k => `${counts[k]} ${k}`);
  const header =
    `${failed === 0 ? '✅' : '⚠️'} labels(action="${action}", labels=[…]): ` +
    `${parts.join(', ')}, ${failed} failed (of ${entries.length}).`;
  return {
    content: [{ type: 'text', text: [header, '', ...lines].join('\n') }],
    isError: failed > 0,
  };
}

// Auto-resolution: raw label text → a label reference, without a round trip

/**
 * Where an auto-resolved label is allowed to land, and the path plumbing the
 * caller has already resolved (passing it saves createLabelTool re-deriving it).
 */
export interface AutoLabelTarget {
  model: string;
  /** Overrides the label file pick; normally left out so the model's ORIGINAL file wins. */
  labelFileId?: string;
  packagePath?: string;
  projectPath?: string;
  solutionPath?: string;
  addToProject?: boolean;
}

export interface AutoLabelRequest {
  /** The raw text as the caller wrote it. */
  text: string;
  /** What is being labelled, for the reported note — e.g. `field "Status"`. */
  what: string;
  /**
   * The enum an enum-typed field points at. Its own Label must NOT be reused:
   * xppbp reports BPErrorFieldLabelIsCopyOfEnumLabel, and the agent cannot see
   * that until a build runs.
   */
  enumType?: string;
}

export interface AutoLabelResult {
  /** The reference to write. Absent when nothing could be resolved — keep the raw text. */
  ref?: string;
  /** One line, in the shape the other auto-corrections report in. */
  note: string;
}

/** How many id spellings a resolve tries before giving up and leaving the text alone. */
const MAX_LABEL_ID_CANDIDATES = 5;

/**
 * The model's ORIGINAL label file — never an `…_Extension…` one.
 *
 * New labels belong in the model's own file; an extension label file extends
 * one owned by ANOTHER model, and labels added there end up wrongly prefixed
 * (the same rule createLabelTool enforces with a hard error below).
 * The file named after the model is the convention, so it wins; otherwise the
 * one original file the model already has; otherwise the model name, which
 * createLabelFileIfMissing then creates.
 *
 * A file whose id cannot appear in an `@FileId:LabelId` reference is skipped
 * rather than preferred: a model named `fm-mcp` ships a label file `fm-mcp`,
 * and picking it hands the caller a reference xppbp rejects. When only such
 * files exist the model name is returned unchanged, and the callers below
 * refuse on {@link isValidLabelFileId} instead of writing an unusable label.
 */
export function pickOriginalLabelFileId(model: string, symbolIndex?: XppSymbolIndex): string {
  try {
    const originals = (symbolIndex?.getLabelFileIds(model) ?? [])
      .filter(f => !isExtensionLabelFile(f.labelFileId));
    const named = originals.find(f => f.labelFileId.toLowerCase() === model.toLowerCase());
    if (named && isValidLabelFileId(named.labelFileId)) return named.labelFileId;
    const usable = originals.find(f => isValidLabelFileId(f.labelFileId));
    if (usable) return usable.labelFileId;
    if (named) return named.labelFileId;
    if (originals.length > 0) return originals[0].labelFileId;
  } catch {
    // Index unavailable or mid-rebuild — the model name is the right guess.
  }
  return model;
}

/**
 * An existing label whose text is EXACTLY this text, in this model.
 *
 * The FTS index is queried through the same searchLabels the `search` action
 * uses, then filtered to an exact (case-insensitive) text match: the index
 * matches wording, not meaning, so anything less than identical text is a
 * candidate for a human, not for an automatic rewrite of the caller's XML.
 */
export function findLabelByExactText(
  text: string,
  model: string,
  preferredFileId: string,
  excluded: Set<string>,
  symbolIndex: XppSymbolIndex,
): { labelFileId: string; labelId: string } | null {
  const wanted = text.trim().toLowerCase();
  let rows: Array<{ labelId: string; labelFileId: string; text: string }>;
  try {
    rows = symbolIndex.searchLabels(text, { language: 'en-US', model, limit: 200 });
  } catch {
    return null;
  }
  const hits = rows.filter(r =>
    String(r.text ?? '').trim().toLowerCase() === wanted &&
    !isExtensionLabelFile(r.labelFileId) &&
    !excluded.has(String(r.labelId).replace(/^@/, '').toLowerCase()));
  const preferred = hits.find(h => h.labelFileId.toLowerCase() === preferredFileId.toLowerCase());
  const chosen = preferred ?? hits[0];
  return chosen ? { labelFileId: chosen.labelFileId, labelId: chosen.labelId } : null;
}

/**
 * Is this id free for `text`, already carrying it, or taken by something else?
 *
 * The third case is the one that matters: createIfMissing reuses an id it finds,
 * so writing `@Model:Status` when `Status` already means "Statut" would point
 * the object at a different sentence than the caller wrote. That is the one
 * failure mode worse than the advisory this replaces, so a taken id is skipped
 * rather than reused.
 */
export function labelIdState(
  labelId: string,
  labelFileId: string,
  model: string,
  text: string,
  symbolIndex?: XppSymbolIndex,
): 'free' | 'same-text' | 'taken' {
  if (!symbolIndex) return 'free';
  let rows: Array<{ text: string; language: string }>;
  try {
    rows = symbolIndex.getLabelById(labelId, labelFileId, model);
  } catch {
    return 'free';
  }
  if (rows.length === 0) return 'free';
  const wanted = text.trim().toLowerCase();
  const enUs = rows.find(r => (r.language ?? '').toLowerCase() === 'en-us') ?? rows[0];
  return String(enUs.text ?? '').trim().toLowerCase() === wanted ? 'same-text' : 'taken';
}

/**
 * The label id an enum uses for its OWN Label, so a field pointing at that enum
 * can be given a different one (BPErrorFieldLabelIsCopyOfEnumLabel).
 *
 * Read from the enum's XML rather than the index: the index stores no Label for
 * enums, and one small file read is cheaper than the build that would otherwise
 * report the error. `known: false` means the enum could not be read at all —
 * the caller then declines to REUSE any existing label for the field, because
 * an unverifiable reuse is exactly how the enum's own id gets picked up.
 */
async function enumOwnLabelId(
  enumType: string,
  text: string,
  symbolIndex?: XppSymbolIndex,
): Promise<{ known: boolean; labelId?: string }> {
  try {
    // A kernel enum: no metadata file. A field called "No/Yes" is the only one that could copy it.
    if (enumType.toLowerCase() === 'noyes' && !/^\s*(no\W*yes|yes\W*no)\s*$/i.test(text)) return { known: true };
    const sym = symbolIndex?.getSymbolByName(enumType, 'enum');
    const filePath = sym?.filePath;
    if (!filePath || !/\.xml$/i.test(filePath)) return { known: false };
    const xml = await fs.readFile(filePath, 'utf-8');
    // The AxEnum's own <Label> precedes <EnumValues>, so the first match is it.
    const m = /<Label>([^<]+)<\/Label>/i.exec(xml);
    if (!m) return { known: true };            // read fine, the enum simply has no label
    return { known: true, labelId: parseLabelReference(m[1].trim()).labelId };
  } catch {
    return { known: false };
  }
}

/** A label is reused from the own model only; say when another one it can use has the same text. */
function sameTextElsewhere(text: string, ref: string, model: string, symbolIndex?: XppSymbolIndex): string {
  try {
    const visibility = resolverModelVisibility();
    const visible = visibility?.model.toLowerCase() === model.toLowerCase() ? visibility.visiblePackages : undefined;
    // Case counts: "lines" is no label for "Lines".
    const wanted = text.trim();
    const other = symbolIndex?.searchLabels(text, { language: 'en-US', limit: 50 })
      .find(r => r.text.trim() === wanted && formatLabelReference(r.labelFileId, r.labelId) !== ref
        && isLabelLikelyResolvable(r.labelFileId, r.model, model, visible?.has((labelFilePackage(r.filePath) ?? '').toLowerCase()) === true));
    return other ? ` ${formatLabelReference(other.labelFileId, other.labelId)} (${other.model}) has the same text: pass it as the label to use it instead.` : '';
  } catch {
    return '';
  }
}

/**
 * Raw label text → a `@File:Id` reference, reusing an existing label when one
 * already carries that exact text and creating one when none does.
 *
 * Why this exists: `labels` was the second most-called tool in a 1,515-call
 * corpus — 268 calls against 171 writes — and `labels → labels` was the single
 * most frequent consecutive pair (177 times). The shape was always the same:
 * search for a label, read it back, create it, then write the object, once per
 * label. Every one of those is a round trip that re-bills the whole cached
 * context, and all of it is derivable from the text the write already carries.
 *
 * Nothing is invented silently: the returned note names the id that was reused
 * or created, because a label reference the caller never chose and cannot see
 * would be worse than the BP advisory this replaces.
 */
export async function resolveOrCreateLabelRef(
  req: AutoLabelRequest,
  target: AutoLabelTarget,
  symbolIndex?: XppSymbolIndex,
): Promise<AutoLabelResult | null> {
  const text = (req.text ?? '').trim();
  if (!text || text.startsWith('@') || !target.model) return null;

  const base = deriveLabelIdFromText(text);
  if (!base) return null;

  const labelFileId = target.labelFileId ?? pickOriginalLabelFileId(target.model, symbolIndex);

  // No label file whose id can be referenced: auto-labelling here would hand
  // back `@fm-mcp:Something`, which reads as a working reference and is not one.
  // Falling through to null leaves the caller its raw text and the BP advisory
  // — worse copy, but honest, and the caller can still create a valid file.
  if (!isValidLabelFileId(labelFileId)) return null;

  // An enum field must not carry its enum's own label id.
  const excluded = new Set<string>();
  let enumCaveat = '';
  if (req.enumType) {
    const own = await enumOwnLabelId(req.enumType, text, symbolIndex);
    if (own.labelId) excluded.add(own.labelId.toLowerCase());
    if (!own.known) {
      enumCaveat =
        ` Could not read ${req.enumType}'s own Label to compare, so no existing label was reused` +
        ` — check the two ids differ (BPErrorFieldLabelIsCopyOfEnumLabel).`;
    }
  }

  // Reuse before create. Skipped entirely when an enum's own label could not be
  // read: an unverifiable reuse is the one that lands on the enum's id.
  if (symbolIndex && !enumCaveat) {
    const existing = findLabelByExactText(text, target.model, labelFileId, excluded, symbolIndex);
    if (existing) {
      return {
        ref: formatLabelReference(existing.labelFileId, existing.labelId),
        note:
          `${req.what}: "${text}" is raw text, not a label ID — reused the existing ` +
          `${formatLabelReference(existing.labelFileId, existing.labelId)}, which already carries ` +
          `exactly that text.`,
      };
    }
  }

  // Nothing carries the text: pick an id that is free (or already means the same
  // thing) and let createIfMissing do the rest.
  const candidates = [base, `${base}Field`, `${base}2`, `${base}3`, `${base}4`]
    .slice(0, MAX_LABEL_ID_CANDIDATES);
  let chosen: string | undefined;
  let alreadyThere = false;
  for (const candidate of candidates) {
    if (excluded.has(candidate.toLowerCase())) continue;
    const state = labelIdState(candidate, labelFileId, target.model, text, symbolIndex);
    if (state === 'taken') continue;
    chosen = candidate;
    alreadyThere = state === 'same-text';
    break;
  }
  if (!chosen) return null;

  const disambiguated = chosen !== base
    ? ` (id "${base}" was not free${excluded.size > 0 ? ` — it is ${req.enumType}'s own label` : ''})`
    : '';

  // createIfMissing, not a bare create: it is the existing "create when absent,
  // reuse when present, never overwrite" path, and re-implementing the
  // multi-language .label.txt write here would fork it.
  const result = await createLabelTool(
    {
      method: 'tools/call',
      params: {
        name: 'create_label',
        arguments: {
          labelId: chosen,
          labelFileId,
          model: target.model,
          translations: [{ language: 'en-US', text }],
          createIfMissing: true,
          ...(target.packagePath ? { packagePath: target.packagePath } : {}),
          ...(target.projectPath ? { projectPath: target.projectPath } : {}),
          ...(target.solutionPath ? { solutionPath: target.solutionPath } : {}),
          ...(target.addToProject !== undefined ? { addToProject: target.addToProject } : {}),
        },
      },
    },
    // The real index, not an empty stand-in: createLabelTool writes the new rows
    // into it (bulkAddLabels) so the very next lookup — including the reuse check
    // of the next label in this same write — sees the label that was just created.
    { symbolIndex } as unknown as XppServerContext,
  );

  if (result?.isError) {
    const why = String(result.content?.[0]?.text ?? '').split('\n')[0];
    return {
      note:
        `${req.what}: "${text}" is raw text, not a label ID, and creating ` +
        `@${labelFileId}:${chosen} failed — ${why} The raw text was written as passed; ` +
        `xppbp will report BPErrorLabelIsText until a label reference replaces it.`,
    };
  }

  // Whether it was created or reused comes from the create's OWN answer, not from
  // the index probe above: the index can be a moment behind the .label.txt (a
  // rolled-back run, a model rebuilt outside the server), and reporting "created"
  // for a label that was reused is exactly the kind of quiet inaccuracy that makes
  // an auto-correction untrustworthy.
  const reused = alreadyThere ||
    String(result?.content?.[0]?.text ?? '').includes('already exists — reusing it');

  const ref = `@${labelFileId}:${chosen}`;
  // A CREATED label is on disk from here on, whatever the operation that asked
  // for it does next. If that operation then fails, its "nothing was written"
  // is about itself; toolHandler appends this so the statement is not read as
  // covering the whole call. A REUSED label committed nothing.
  if (!reused) recordWriteSideEffect('label created', ref);
  return {
    ref,
    note:
      `${req.what}: "${text}" is raw text, not a label ID — ` +
      `${reused ? 'reused' : 'created'} ${ref}${disambiguated} and wrote that reference.` +
      (reused ? '' : sameTextElsewhere(text, ref, target.model, symbolIndex)) +
      enumCaveat,
  };
}

// Tool implementation

export async function createLabelTool(request: CallToolRequest, context: XppServerContext) {
  // Bulk shape: a `labels` array fans out to one single-label create per entry.
  const bulk = extractBulkLabels(request.params.arguments);
  if (bulk) {
    return createLabelsBulk(bulk, request.params.arguments as Record<string, unknown>, context);
  }
  try {
    const parsed = CreateLabelArgsSchema.safeParse(
      normalizeCreateLabelArgs(request.params.arguments),
    );
    if (!parsed.success) {
      const issues = parsed.error.issues
        .map(i => `${i.path.join('.') || '(root)'}: ${i.message}`)
        .join('; ');
      // Detect the common mistake of passing the label-file shape
      // (labelFileId + top-level `language`) instead of labelId + translations[].
      const raw = (request.params.arguments ?? {}) as Record<string, unknown>;
      // A rejected labelFileId is usually the model name copied verbatim, so
      // name the id that WOULD work rather than restating the rule.
      const badFileId =
        typeof raw.labelFileId === 'string' && !isValidLabelFileId(raw.labelFileId)
          ? `\n\n💡 "${raw.labelFileId}" cannot be referenced as \`@${raw.labelFileId}:YourLabel\`. ` +
            `Use labelFileId="${suggestLabelFileId(raw.labelFileId)}" (model stays "${raw.model ?? raw.labelFileId}") — ` +
            `the label file lives in the model directory either way.`
          : '';
      const wrongShape =
        (raw.language !== undefined || raw.labelFileId !== undefined) &&
        raw.labelId === undefined &&
        raw.translations === undefined &&
        raw.text === undefined && raw.value === undefined && raw.label === undefined;
      const shapeHint = wrongShape
        ? `\n\n⚠️ It looks like you passed \`language\`/\`labelFileId\` but no \`labelId\` or \`translations\`. ` +
          `\`language\` is NOT a top-level create param — put each language inside \`translations\`. ` +
          `\`labelFileId\` is the file that HOLDS the label; \`labelId\` is the label itself (both are required).`
        : '';
      return {
        content: [{
          type: 'text',
          text:
            `❌ labels(action="create"/"update"): invalid arguments — ${issues}.\n` +
            `Required: labelId, labelFileId, model, translations:[{language, text}]. Example:\n` +
            `  labels(action="create", labelId="EquipmentName", labelFileId="ContosoExt", model="ContosoExt", ` +
            `translations=[{language:"en-US", text:"Equipment name"}])` +
            badFileId +
            shapeHint,
        }],
        isError: true,
      };
    }
    const args = parsed.data;
    const {
      labelId,
      labelFileId,
      model,
      translations,
      description,
      defaultComment,
      packagePath,
      createLabelFileIfMissing,
      updateIndex,
    } = args;

    // New labels must go in the model's own original label file, not an extension
    // (…_Extension). Opt out explicitly with allowExtensionLabelFile=true.
    if (isExtensionLabelFile(labelFileId) && !args.allowExtensionLabelFile) {
      return {
        content: [
          {
            type: 'text',
            text:
              `❌ "${labelFileId}" is a label file EXTENSION, not an original label file.\n\n` +
              `New labels must be created in the model's own (original) label file — ` +
              `extensions (…_Extension…) only extend a base label file owned by another model, ` +
              `and adding new labels there leads to wrongly prefixed label IDs.\n\n` +
              `➡️  Use the model's original label file instead. List the candidates with:\n` +
              `      labels(action="info", model="${model}")\n` +
              `   then re-run with that original labelFileId, e.g.:\n` +
              `      labels(action="create", labelId="${labelId}", labelFileId="<OriginalLabelFileId>", model="${model}", ...)\n\n` +
              `If you really must add labels to this extension, pass allowExtensionLabelFile=true.\n` +
              `Nothing was written.`,
          },
        ],
        isError: true,
      };
    }

    // Resolve sortLabels: explicit param → LABEL_SORT_ORDER env → true (alphabetical)
    const envSortOrder = process.env.LABEL_SORT_ORDER?.toLowerCase();
    const shouldSort = args.sortLabels ?? (envSortOrder === 'append' ? false : true);

    // Description fallback: explicit description → VS project name → labelFileId
    // Model name is not useful here — it's typically identical to labelFileId.
    const configManager = getConfigManager();
    await configManager.ensureLoaded();
    let projectName: string | null = null;
    try {
      const projPath = args.projectPath || await configManager.getProjectPath() || null;
      if (projPath) {
        // Use split on both separators for cross-platform safety (path.basename
        // treats backslash as literal on POSIX, breaking Windows-style paths)
        const segments = projPath.split(/[\\/]/);
        const baseName = segments[segments.length - 1] || segments[segments.length - 2] || '';
        projectName = baseName.replace(/\.rnrproj$/i, '') || null;
      }
    } catch { /* non-fatal */ }
    const effectiveDescription = description ?? projectName ?? labelFileId;
    const { symbolIndex } = context;

    // 0. Cross-label-file collision check — warn when the same labelId exists in
    //    another label file (especially Microsoft's standard label files).
    const MICROSOFT_LABEL_FILES = new Set([
      'SYS', 'SYP', 'CAM', 'ACC', 'GLS', 'PRJ', 'PDS', 'PUR', 'BANK', 'TAX',
      'FMT', 'WHSMobile', 'RET', 'RETAIL', 'MCR', 'WMS', 'TMS', 'HRM', 'PSA',
      'PROD', 'KAN', 'PCL', 'PROD', 'PLMT', 'EWH',
    ]);
    let collisionWarning = '';
    try {
      // Both spellings (#888): the 27 legacy files store their keys with the
      // sigil, so a verbatim `label_id = ?` could never collide with SYS/GLS/
      // RET/… — the very files this Microsoft-collision guard is about.
      const spellings = labelIdSpellings(labelId);
      const existing = symbolIndex.labelsDb
        .prepare(
          `SELECT label_id, label_file_id, model, text FROM labels
           WHERE label_id IN (${spellings.map(() => '?').join(', ')})
             AND language = 'en-US' AND label_file_id != ?
           LIMIT 10`,
        )
        .all(...spellings, labelFileId) as Array<{ label_id: string; label_file_id: string; model: string; text: string }>;

      if (existing.length > 0) {
        const msCollisions = existing.filter(r => MICROSOFT_LABEL_FILES.has(r.label_file_id.toUpperCase()));
        const lines: string[] = [
          `⚠️ Label ID "${labelId}" already exists in ${existing.length} other label file(s):`,
        ];
        for (const r of existing) {
          const flag = MICROSOFT_LABEL_FILES.has(r.label_file_id.toUpperCase()) ? ' ← Microsoft standard' : '';
          // formatLabelReference, not `@file:id` — a legacy row's id already
          // carries its file id and the doubled form is what xppbp rejects.
          lines.push(
            `  ${formatLabelReference(r.label_file_id, r.label_id)}  [${r.model}]  "${r.text}"${flag}`,
          );
        }
        if (msCollisions.length > 0) {
          lines.push('');
          lines.push(
            '  ⛔ Collision with Microsoft standard label file detected! ' +
            'Consider reusing the existing label instead of creating a new one, ' +
            'or use a more specific ID to avoid naming conflicts.',
          );
        }
        collisionWarning = lines.join('\n') + '\n\n';
      }
    } catch { /* labelsDb may not have the label yet — not fatal */ }

    // 1. Resolve model directory
    // Package name can differ from model name in any environment (not just UDE).
    const envType = await configManager.getDevEnvironmentType();

    let resolvedPackagePath: string;
    let resolvedPackageName: string;

    if (args.packageName) {
      // Explicit packageName always wins, regardless of environment type
      resolvedPackageName = args.packageName;
      if (envType === 'ude') {
        const customPath = await configManager.getCustomPackagesPath();
        resolvedPackagePath = packagePath || customPath || configManager.getPackagePath() || defaultPackagesRoot();
      } else {
        resolvedPackagePath = packagePath || configManager.getPackagePath() || defaultPackagesRoot();
      }
    } else if (envType === 'ude') {
      // UDE mode: auto-resolve package name via descriptor scan
      const customPath = await configManager.getCustomPackagesPath();
      const msPath = await configManager.getMicrosoftPackagesPath();
      const roots = [customPath, msPath].filter(Boolean) as string[];

      resolvedPackagePath = packagePath || customPath || defaultPackagesRoot();

      const resolver = new PackageResolver(roots);
      const resolved = await resolver.resolve(model);
      resolvedPackageName = resolved?.packageName || model;
      if (resolved?.rootPath) resolvedPackagePath = resolved.rootPath;
    } else {
      // Traditional mode without explicit packageName: assume package == model
      resolvedPackagePath = packagePath || configManager.getPackagePath() || defaultPackagesRoot();
      resolvedPackageName = model;
    }

    const readOnlyRefusal = await readOnlyWriteRefusal(
      path.join(resolvedPackagePath, resolvedPackageName, model), model, args.packagePath);
    if (readOnlyRefusal) {
      return { content: [{ type: 'text', text: `⛔ Label not written: ${readOnlyRefusal}\nNothing was written.` }], isError: true };
    }

    // Cross-model guard: a label file belongs to exactly one model, so writing a
    // label into another model's file has the same consequences as editing that
    // model's objects — and labels are usually the first thing an agent adds when
    // it drifts into the wrong model. `model` is the model directory the write
    // resolves to, so this compares the real target, not the caller's intent.
    //
    // The anchor is resolved through resolveWriteAnchorModel(), not the sync
    // getter: in a workspace whose model comes only from the background .rnrproj
    // scan, the sync read can still be null here and a null anchor makes the
    // guard stand down.
    const crossModelCheck = {
      objectName: `@${args.labelFileId}:${args.labelId}`,
      objectType: 'label',
      owningModel: model,
      owningPackage: resolvedPackageName,
      activeModel: await resolveAnchorModel(configManager),
      toolSwitchedModel: configManager.getToolProjectSwitch()?.forcedModel ?? null,
      action: 'create' as const,
    };
    const crossModelLabelRefusal = crossModelWriteRefusal(crossModelCheck);
    if (crossModelLabelRefusal) {
      return {
        content: [{ type: 'text', text: crossModelLabelRefusal }],
        isError: true,
      };
    }
    // Not a refusal, but not necessarily this model either — see standDownNotice.
    const crossModelNotice = standDownNotice(crossModelCheck);

    const modelDir = path.join(resolvedPackagePath, resolvedPackageName, model);
    const axLabelDir = path.join(modelDir, 'AxLabelFile');
    const labelResourcesDir = path.join(axLabelDir, 'LabelResources');

    // Build a quick lookup: language → translation entry
    // `it_IT` is how agents spell `it-IT` often enough; no label folder uses `_`.
    const translationMap = new Map<string, { text: string; comment?: string }>();
    // The comment each translation STATES (its own, defaultComment or description). Update
    // keeps a label's existing comment where the call states none; effectiveDescription's
    // project-name/labelFileId default is for new labels only. Keyed like translationMap,
    // so a label's text and its comment always come from the same entry.
    const statedComments = new Map<string, string | undefined>();
    for (const tr of translations) {
      const language = tr.language.replace(/_/g, '-');
      translationMap.set(language, { text: tr.text, comment: tr.comment ?? defaultComment ?? effectiveDescription });
      statedComments.set(language, tr.comment ?? defaultComment ?? description);
    }
    // Case-insensitive view. The FIRST spelling of a locale keeps the key, so a
    // later case variant (`IT-it` after `it-IT`) cannot overwrite it.
    const translationsByLocale = new Map<string, { language: string; entry: { text: string; comment?: string } }>();
    for (const [language, entry] of translationMap) {
      const key = language.toLowerCase();
      if (!translationsByLocale.has(key)) translationsByLocale.set(key, { language, entry });
    }
    const resolveTranslation = (language: string) => {
      const exactSpelling = translationMap.get(language);
      if (exactSpelling) return { language, entry: exactSpelling, fallback: '' };
      const locale = language.toLowerCase();
      const exact = translationsByLocale.get(locale);
      if (exact) return { ...exact, fallback: '' };

      // Walk only the target's parent chain: zh-Hant-TW → zh-Hant → zh.
      // Never choose a sibling such as it-CH for it-IT. Strip dangling BCP-47
      // extension singletons along with their final subtag during truncation.
      const parts = locale.split('-');
      while (parts.length > 1) {
        parts.pop();
        if (parts[parts.length - 1].length === 1) parts.pop();
        const parent = translationsByLocale.get(parts.join('-'));
        if (parent) return { ...parent, fallback: 'parent locale' };
      }

      // The other direction, which is the common one: label folders are mostly
      // bare languages (Microsoft's `de`, `cs`, `it`) while agents supply a
      // region (`de-DE`). A bare target takes the supplied regional translation
      // of its language — but only when there is exactly one, so `de-AT` and
      // `de-CH` together never pick for `de`, and a sibling never lands in a
      // sibling (`de-AT` is not a bare target).
      if (!locale.includes('-')) {
        const regional = [...translationsByLocale].filter(([key]) => key.startsWith(`${locale}-`));
        if (regional.length === 1) return { ...regional[0][1], fallback: 'regional locale' };
      }

      const english = translationsByLocale.get('en-us');
      const source = english ?? { language: translations[0].language.replace(/_/g, '-'), entry: translations[0] };
      return {
        language: source.language,
        // Preserve the existing last-resort comment behavior: use the target's
        // default description rather than a comment specific to another locale.
        entry: { text: source.entry.text, comment: defaultComment ?? effectiveDescription },
        fallback: english ? 'en-US' : 'first supplied locale',
      };
    };

    // 2. Discover the language folders that already exist in the model.
    //    Only this file's own languages count (ownsLanguage below).
    // `en-US` and `en_US` are one folder: list it once, or it is written and then
    // reported as already existing.
    // The FIRST spelling is kept, as in translationsByLocale (a Map built from pairs keeps the last).
    const requestedLanguages: string[] = [];
    for (const l of (args.languages ?? []).map(l => l.trim().replace(/_/g, '-')).filter(Boolean)) {
      if (!requestedLanguages.some(r => r.toLowerCase() === l.toLowerCase())) requestedLanguages.push(l);
    }

    // LabelResources/ holds the folders of EVERY label file in the model, so a folder is
    // not a language of THIS file: a sibling's `ja` folder made create add
    // `<File>.ja.label.txt` and `<File>_ja.xml` to a file that never had Japanese.
    // A language is the file's own when its .label.txt or its descriptor exists.
    // All folders still decide the on-disk casing (`en-us` vs `en-US`) of a new language.
    let modelFolders: string[] = [];
    try {
      modelFolders = await fs.readdir(labelResourcesDir);
    } catch {
      // LabelResources dir does not exist yet
    }
    const folderCasing = new Map(modelFolders.map(l => [l.toLowerCase(), l]));
    const onDisk = (lang: string) => folderCasing.get(lang.toLowerCase()) ?? lang;
    const ownsLanguage = async (lang: string) => {
      for (const p of [
        path.join(labelResourcesDir, lang, `${labelFileId}.${lang}.label.txt`),
        path.join(axLabelDir, `${labelFileId}_${lang}.xml`),
      ]) {
        try { await fs.access(p); return true; } catch { /* try the next */ }
      }
      return false;
    };
    const discoveredLanguages: string[] = [];
    for (const lang of modelFolders) if (await ownsLanguage(lang)) discoveredLanguages.push(lang);

    // LABEL_LANGUAGES, without an explicit `languages` scope:
    // - a supplied translation adds a language the file lacks only when the setting
    //   lists it — a caller translating into every language it has seen somewhere
    //   must not grow the file;
    // - a label file with no language of its own yet starts with EVERY configured
    //   language, the untranslated ones carrying the fallback text, so a first label
    //   supplied in English alone does not leave the file English-only for good;
    // - when none of the supplied languages is configured, the supplied ones are
    //   used as they are: filling configured languages with another language's text,
    //   or writing nothing, is never the intent.
    const configuredLanguages = configuredLabelLanguages();
    const suppliedLanguages = [...translationMap.keys()];
    const anySuppliedConfigured = !!configuredLanguages &&
      suppliedLanguages.some(l => isListedLabelLanguage(configuredLanguages, l));
    const mayAddLanguage = (lang: string) =>
      !configuredLanguages ||
      isListedLabelLanguage(configuredLanguages, lang) ||
      (discoveredLanguages.length === 0 && !anySuppliedConfigured);
    const seedLanguages = configuredLanguages && discoveredLanguages.length === 0 && anySuppliedConfigured
      ? configuredLanguages
      : [];
    const notConfigured: string[] = [];
    const skipNotConfigured = (lang: string) => {
      if (!notConfigured.some(l => l.toLowerCase() === lang.toLowerCase())) notConfigured.push(lang);
    };

    // Files this call created (not merely rewrote), for undo: recorded in the
    // created-artifact ledger at once, and again with their .rnrproj entry once
    // step 5b has added it, so undo removes the project entry along with the file.
    const createdLabelFiles: Array<{ filePath: string; language: string; include: string }> = [];
    const recordNewLabelFile = (filePath: string, language: string, include: string) => {
      createdLabelFiles.push({ filePath, language, include });
      recordCreatedArtifact({ filePath });
    };
    // Only a missing file is a new one: an unreadable existing file (locked by VS,
    // no permission) must never be recorded, or undo would delete it.
    const isMissing = (err: unknown) => (err as NodeJS.ErrnoException)?.code === 'ENOENT';

    // Helper: create directory structure + XML descriptor for a single new language
    const createLangDirectory = async (lang: string): Promise<void> => {
      const langDir = path.join(labelResourcesDir, lang);
      await fs.mkdir(langDir, { recursive: true });

      // Create the empty .label.txt with UTF-8 BOM (will be populated in step 4)
      const txtPath = path.join(langDir, `${labelFileId}.${lang}.label.txt`);
      try { await fs.access(txtPath); } catch (err) {
        if (!isMissing(err)) throw err;
        await writeFileWithBom(txtPath, '');
        if (isMissing(err)) recordNewLabelFile(txtPath, lang, `${labelFileId}.${lang}.label.txt`);
      }

      // Create XML descriptor
      const xmlPath = path.join(axLabelDir, `${labelFileId}_${lang}.xml`);
      try { await fs.access(xmlPath); } catch (err) {
        if (!isMissing(err)) throw err;
        await fs.writeFile(xmlPath, buildAxLabelFileXml(labelFileId, lang, resolvedPackageName, model), 'utf-8');
        recordNewLabelFile(xmlPath, lang, `AxLabelFile\\${labelFileId}_${lang}`);
      }
    };

    // 3. Determine the target language set and create any missing folders.
    //    A label file with no language of its own is a NEW label file, whatever folders
    //    other label files of the model have, and createLabelFileIfMissing=false refuses
    //    it regardless of which mode we're in: a mistyped labelFileId must not quietly
    //    become a new file. `labelFileMissing` (no folder at all) only picks the seeding
    //    path and the model-directory check below.
    const labelFileMissing = modelFolders.length === 0;
    if (discoveredLanguages.length === 0 && !createLabelFileIfMissing) {
      return {
        content: [
          {
            type: 'text',
            text:
              `AxLabelFile "${labelFileId}" not found in model "${model}" ` +
              `(expected path: ${labelResourcesDir}).\n\n` +
              `Set createLabelFileIfMissing=true to create the label file from scratch, ` +
              `or use d365fo_file(action="create") to scaffold the label file first.`,
          },
        ],
        isError: true,
      };
    }

    // Guard against silently scaffolding a brand-new label file at the WRONG path.
    // When the label file is missing AND we're about to create it, verify the model
    // directory actually exists at the resolved location. If it doesn't, the package
    // path/name almost certainly points to the default PackagesLocalDirectory while the
    // model's metadata lives somewhere else (e.g. a repo checkout) — creating the file
    // here would "succeed" but write to a location D365FO never reads. Fail loudly with
    // guidance instead of producing a phantom label file.
    if (labelFileMissing && createLabelFileIfMissing) {
      let modelDirExists = false;
      try {
        await fs.access(modelDir);
        modelDirExists = true;
      } catch { /* missing */ }
      if (!modelDirExists) {
        return {
          content: [
            {
              type: 'text',
              text:
                `❌ Cannot create label file "${labelFileId}" — the model directory does not exist at the resolved path:\n` +
                `    ${modelDir}\n\n` +
                `Resolved package: "${resolvedPackageName}"  |  packages root: "${resolvedPackagePath}"\n\n` +
                `This usually means the model's metadata lives somewhere other than the default ` +
                `PackagesLocalDirectory (e.g. a repo checkout). Re-run with the correct location, for example:\n` +
                `  labels(action="create", labelId="${labelId}", labelFileId="${labelFileId}", model="${model}",\n` +
                `         packageName="<ActualPackageFolder>", packagePath="<root that contains it>", createLabelFileIfMissing=true)\n\n` +
                `Nothing was written.`,
            },
          ],
          isError: true,
        };
      }
    }

    let existingLanguages: string[];

    if (requestedLanguages.length > 0) {
      // Explicit scope: write ONLY to the requested locales, creating folders as needed.
      // Prevents the label from leaking into locales owned by sibling label files.
      //
      // Use a case-insensitive map from lowercase → actual on-disk name so that
      // callers passing BCP-47 standard casing (en-US) match Linux-unzipped
      // directories stored in lowercase (en-us). Without this, the write path
      // would build LabelResources/en-US/... next to an existing en-us/ folder,
      // creating a duplicate locale tree on case-sensitive filesystems.
      const discoveredMap = new Map(discoveredLanguages.map(l => [l.toLowerCase(), l]));
      for (const lang of requestedLanguages) {
        if (!discoveredMap.has(lang.toLowerCase())) {
          await createLangDirectory(onDisk(lang));
          discoveredMap.set(lang.toLowerCase(), onDisk(lang));
        }
      }
      // Resolve each requested locale to its actual on-disk name; fall back to the
      // caller-provided value for newly-created folders (not yet on disk).
      existingLanguages = requestedLanguages.map(l => discoveredMap.get(l.toLowerCase()) ?? l);
    } else if (labelFileMissing) {
      // No explicit scope and nothing exists yet — seed the folders from the translations.
      existingLanguages = [];
      const seeded = new Set<string>();
      for (const [lang] of translationMap) {
        // `it-IT` and `IT-it` are one locale: one folder, one descriptor.
        if (seeded.has(lang.toLowerCase())) continue;
        seeded.add(lang.toLowerCase());
        if (!mayAddLanguage(lang)) {
          skipNotConfigured(lang);
          continue;
        }
        await createLangDirectory(onDisk(lang));
        existingLanguages.push(onDisk(lang));
      }
      for (const lang of seedLanguages) {
        if (seeded.has(lang.toLowerCase())) continue;
        seeded.add(lang.toLowerCase());
        await createLangDirectory(onDisk(lang));
        existingLanguages.push(onDisk(lang));
      }
    } else {
      // No explicit scope — default behavior: write to every language the label file
      // already has, plus supplied translations for languages LABEL_LANGUAGES allows.
      existingLanguages = [...discoveredLanguages];
      const existingSet = new Set(existingLanguages.map(l => l.toLowerCase()));
      // A supplied regional translation that already fills an existing bare folder
      // (`de-DE` → `de`) is not a request for a new `de-DE` locale: creating one
      // would add a folder and a descriptor nobody asked for.
      const consumedByRegional = new Set(
        existingLanguages
          .map(resolveTranslation)
          .filter(r => r.fallback === 'regional locale')
          .map(r => r.language.toLowerCase()),
      );
      for (const [lang] of translationMap) {
        const key = lang.toLowerCase();
        if (existingSet.has(key) || consumedByRegional.has(key)) continue;
        if (!mayAddLanguage(lang)) {
          skipNotConfigured(lang);
          continue;
        }
        await createLangDirectory(onDisk(lang));
        existingLanguages.push(onDisk(lang));
        existingSet.add(key);
      }
      // A label file that has no language yet (other label files of the model do).
      for (const lang of seedLanguages) {
        if (existingSet.has(lang.toLowerCase())) continue;
        await createLangDirectory(onDisk(lang));
        existingLanguages.push(onDisk(lang));
        existingSet.add(lang.toLowerCase());
      }
    }

    // On update, a folder that would only get the last-resort fallback keeps its own text —
    // unless that text is en-US's current text, i.e. a copy an earlier create seeded (only
    // en-US supplied); a copy follows the update. Only en-US is a copy source: with en-US
    // not supplied the fallback is the first supplied locale, and en-US itself would then
    // be the folder judged a "copy" whenever the two texts agree (Status, Name, Filter…),
    // overwriting the primary language with a translation.
    const lastResortSource = translationsByLocale.get('en-us')?.language;
    let lastResortSourceText: string | undefined;
    if (args.overwriteExisting && lastResortSource) {
      // Every folder on disk, not only the targeted ones: a `languages` scope that leaves
      // en-US out must still recognise a copy of it.
      const sourceFolder = [...existingLanguages, ...discoveredLanguages]
        .find(l => l.toLowerCase() === lastResortSource.toLowerCase());
      if (sourceFolder) {
        try {
          const sourceContent = await fs.readFile(path.join(labelResourcesDir, sourceFolder, `${labelFileId}.${sourceFolder}.label.txt`), 'utf-8');
          lastResortSourceText = parseLabelMap(sourceContent).get(labelId)?.text;
        } catch {
          // No source file yet: nothing counts as a copy of it.
        }
      }
    }
    const keptExisting: string[] = [];

    // 4. Process each existing language
    const written: string[] = [];
    const writtenDetails: string[] = [];
    const translationWarnings: string[] = [];
    // Last-resort fallbacks, grouped by source: on a model with seven locales and
    // only en-US supplied that is the documented default, worth one line, not six.
    const lastResortGroups = new Map<string, { kind: string; targets: string[] }>();
    const skipped: string[] = [];
    type LabelEntry = Parameters<XppSymbolIndex['bulkAddLabels']>[0][number];
    const indexEntries: LabelEntry[] = [];

    for (const lang of existingLanguages) {
      const langDir = path.join(labelResourcesDir, lang);
      const txtPath = path.join(langDir, `${labelFileId}.${lang}.label.txt`);

      // Read existing content (may not exist for newly-created langs)
      let content = '';
      let txtIsNew = false;
      try {
        content = await fs.readFile(txtPath, 'utf-8');
      } catch (err) {
        // Only a missing file starts empty. One that exists but cannot be read (locked,
        // no permission) would otherwise be replaced by a file holding just this label.
        if (!isMissing(err)) throw err;
        txtIsNew = true;
      }

      // Preserve the existing file's line endings so VCS diffs only show the new label.
      const eol = detectEol(content);
      const labelDoc = parseLabelDoc(content);
      const labelMap = labelMapOf(labelDoc);

      // Duplicate check — create skips an existing label, update overwrites it.
      if (labelMap.has(labelId) && !args.overwriteExisting) {
        skipped.push(`${lang} (already exists: "${labelMap.get(labelId)!.text}")`);
        continue;
      }

      // Determine text for this language
      const resolved = resolveTranslation(lang);
      let { entry } = resolved;
      const lastResort = resolved.fallback === 'en-US' || resolved.fallback === 'first supplied locale';
      const current = labelMap.get(labelId);
      if (current && args.overwriteExisting) {
        // Update changes what the call states, nothing else (#1105): an existing translation
        // is not replaced by a fallback, and an existing comment by a default.
        if (lastResort && current.text !== lastResortSourceText) {
          keptExisting.push(`${lang} ("${current.text}")`);
          continue;
        }
        const stated = lastResort ? (defaultComment ?? description) : statedComments.get(resolved.language);
        entry = { text: entry.text, comment: stated ?? current.comment };
      }
      labelMap.set(labelId, entry);

      // Ensure the directory exists
      await fs.mkdir(langDir, { recursive: true });

      // Write updated file with UTF-8 BOM, preserving the original EOL style
      const newContent = serializeLabelMap(labelDoc, labelMap, shouldSort, eol);
      await writeFileWithBom(txtPath, newContent);
      if (txtIsNew) recordNewLabelFile(txtPath, lang, `${labelFileId}.${lang}.label.txt`);
      else if (lookupCreatedArtifact(txtPath) && !createdLabelFiles.some(f => f.filePath === txtPath)) {
        // An earlier call of this session created the file; this call added to it. Undo
        // deletes whole files, which would now take this label and every later one with
        // it, so the language's files leave the ledger and undo refuses them instead.
        forgetCreatedArtifact(txtPath);
        forgetCreatedArtifact(path.join(axLabelDir, `${labelFileId}_${lang}.xml`));
      }
      written.push(lang);
      writtenDetails.push(`  ✔ ${lang}  → ${entry.text}`);
      if (lastResort) {
        const group = lastResortGroups.get(resolved.language) ?? { kind: resolved.fallback, targets: [] };
        group.targets.push(lang);
        lastResortGroups.set(resolved.language, group);
      } else if (resolved.fallback) {
        translationWarnings.push(
          `  ⚠ Translation fallback (${resolved.fallback}): ${resolved.language} → ${lang}; wrote "${entry.text}".`,
        );
      }

      // Prepare index update
      if (updateIndex) {
        indexEntries.push({
          labelId,
          labelFileId,
          model,
          language: lang,
          text: entry.text,
          comment: entry.comment,
          filePath: txtPath,
        });
      }

      // Ensure XML descriptor exists for this language
      const xmlPath = path.join(axLabelDir, `${labelFileId}_${lang}.xml`);
      try {
        await fs.access(xmlPath);
      } catch (err) {
        if (!isMissing(err)) throw err;
        await fs.writeFile(xmlPath, buildAxLabelFileXml(labelFileId, lang, resolvedPackageName, model), 'utf-8');
        recordNewLabelFile(xmlPath, lang, `AxLabelFile\\${labelFileId}_${lang}`);
      }
    }

    // 5. Update SQLite index. The FTS rows come from the labels_ai/labels_ad triggers,
    // one per inserted row. The debounced full rebuild this replaced re-tokenised EVERY
    // label in the database for the handful written here — on the production DB that is
    // ~105 s of a blocked event loop (better-sqlite3 is synchronous, so no other tool
    // call is answered meanwhile) per create_label call.
    if (updateIndex && indexEntries.length > 0) {
      symbolIndex.bulkAddLabels(indexEntries, { skipFtsRebuild: true, keepTriggers: true });
    }

    // 5b. Add label file descriptors to VS project (.rnrproj) so builds detect them
    const addedToProject: string[] = [];
    let projectWarning = '';
    let projectAlreadyOk = false;
    if (args.addToProject && (written.length > 0 || existingLanguages.length > 0)) {
      // Resolve projectPath with the same fallback chain as create_d365fo_file:
      // 1. Explicit arg  2. configManager  3. solutionPath + ProjectFileFinder scan
      let projectPath = args.projectPath || await configManager.getProjectPath() || null;

      if (!projectPath) {
        const solutionPath = args.solutionPath || await configManager.getSolutionPath() || null;
        if (solutionPath) {
          console.error(`[create_label] projectPath not found, scanning solution: ${solutionPath}`);
          projectPath = await ProjectFileFinder.findProjectInSolution(solutionPath, model);
        }
      }

      // A project path that is not a .rnrproj file (auto-detection can resolve to the
      // solution folder) is searched for the model's project instead of being read as a file.
      if (projectPath && !/\.rnrproj$/i.test(projectPath)) {
        const dir = projectPath;
        const isDir = await fs.stat(dir).then(st => st.isDirectory(), () => false);
        projectPath = isDir ? await ProjectFileFinder.findProjectInSolution(dir, model) : null;
        if (!projectPath) console.error(`[create_label] no .rnrproj for model ${model} under ${dir}`);
      }

      // The label file belongs to `model`; the active project may build another
      // one of this workspace's models. Its descriptors go to that model's own
      // project, never to a project of another model (#1332).
      let otherModelNote = '';
      if (projectPath) {
        const routed = await resolveProjectForModel(model, projectPath, configManager);
        if (routed.mismatch) {
          projectPath = routed.projectPath ?? null;
          if (!projectPath) otherModelNote = `\n⚠️ Label file descriptors ${describeProjectMismatch(model, routed)}.\n`;
        }
      }

      if (projectPath) {
        const pfm = new ProjectFileManager({ withinSolutionRoots: true });
        // Collect all languages that have an XML descriptor
        const allLangs = [...new Set([...written, ...existingLanguages])];
        console.error(`[create_label] Adding label to project: ${projectPath} | labelFileId=${labelFileId} | langs=${allLangs.join(',')}`);
        try {
          const added = await pfm.addLabelToProject(projectPath, labelFileId, allLangs);
          addedToProject.push(...added);
          // A language whose descriptor entry this call added had both its entries
          // (descriptor and .label.txt) added here: undo may remove them with the file.
          const addedKeys = new Set(added.map(n => n.toLowerCase()));
          for (const f of createdLabelFiles) {
            if (!addedKeys.has(`${labelFileId}_${f.language}`.toLowerCase())) continue;
            recordCreatedArtifact({ filePath: f.filePath, projectPath, projectInclude: f.include });
          }
          if (added.length === 0) {
            projectAlreadyOk = true;
            console.error(`[create_label] All label entries already in project — no write needed`);
          } else {
            console.error(`[create_label] Added ${added.length} descriptor(s) to project`);
          }
        } catch (projErr: any) {
          const errMsg = projErr instanceof Error ? projErr.message : String(projErr);
          const isLocked = errMsg.includes('EBUSY') || errMsg.includes('EPERM') || errMsg.includes('EACCES');
          console.error(`[create_label] Failed to add label entries to project: ${errMsg}`);
          projectWarning =
            `\n⚠️ Label created but failed to add to VS project:\n${errMsg}\n` +
            (isLocked
              ? 'This usually means Visual Studio has the .rnrproj file locked.\n' +
                'Close Visual Studio (or unload the project), re-run the tool, then reopen.\n'
              : `Verify that projectPath exists: ${projectPath}\n`);
        }
      } else if (otherModelNote) {
        projectWarning = otherModelNote;
      } else {
        console.error('[create_label] projectPath is null — label descriptors will NOT be added to .rnrproj.');
        projectWarning =
          '\n⚠️ Could not add label descriptors to VS project — projectPath not resolved.\n' +
          'Add projectPath to .mcp.json, pass it as a tool argument, or set solutionPath.\n' +
          'Example: { "servers": { "context": { "projectPath": "K:\\\\VSProjects\\\\MyModel\\\\MyModel.rnrproj" } } }\n';
      }
    }

    // 6. Build result summary
    // Said in BOTH replies below: a translation dropped because LABEL_LANGUAGES does not
    // list its language is news even when every other language already had the label.
    const notConfiguredLine = notConfigured.length > 0
      ? `  ⚠ Not written: ${notConfigured.join(', ')} — not a language of label file "${labelFileId}" and not in ` +
        `LABEL_LANGUAGES. Pass languages=[…] to add a language to this label file on purpose.`
      : '';
    if (written.length === 0 && skipped.length > 0) {
      // createIfMissing turns "it was already there" from a warning the caller has to
      // interpret into the answer it actually wanted: the reference to use. Without it
      // the contract mandates labels(action="search") before every create — a whole
      // extra round trip, and every round trip re-bills the cached context — purely to
      // learn something this call already knows.
      //
      // Existing text is left ALONE rather than updated. action="update" already exists
      // for a deliberate overwrite (it forces overwriteExisting), and a label is
      // referenced from arbitrarily many objects, so replacing its text with whatever
      // this caller happened to pass silently changes every one of those references —
      // and .label.txt has no undo outside git.
      const skipLines = args.createIfMissing
        ? [
            `✅ Label "@${labelFileId}:${labelId}" already exists — reusing it (createIfMissing).\n` +
            skipped.map(s => `  - ${s}`).join('\n') +
            `\n\nLocation: ${labelResourcesDir}` +
            `\nPackage : ${resolvedPackageName} @ ${resolvedPackagePath}` +
            '\n\nExisting text was NOT changed. To change it: ' +
            `labels(action="update", labelId="${labelId}", labelFileId="${labelFileId}", model="${model}", translations=[…]).`,
          ]
        : [
            `⚠️ Label "${labelId}" already exists in all languages:\n` +
            skipped.map(s => `  - ${s}`).join('\n') +
            `\n\nLocation: ${labelResourcesDir}` +
            `\nPackage : ${resolvedPackageName} @ ${resolvedPackagePath}` +
            '\n\nNo label text changes were made.',
          ];
      if (addedToProject.length > 0) {
        skipLines.push('\nAdded to VS project:');
        skipLines.push(...addedToProject.map(n => `  ✔ ${n}`));
      } else if (projectAlreadyOk) {
        skipLines.push('\n✅ Label file entries already in VS project.');
      }
      if (notConfiguredLine) skipLines.push(notConfiguredLine);
      if (projectWarning) skipLines.push(projectWarning);
      // Near the top would be better, but this branch's first line is the whole
      // verdict; keeping the notice adjacent to the location it names reads fine.
      if (crossModelNotice) skipLines.push(crossModelNotice.trim());
      if (args.createIfMissing) {
        // The reuse path has to hand back what a create hands back, or the caller
        // still needs a second call to learn how to reference the label.
        skipLines.push('', 'Use in X++:', `  literalStr("@${labelFileId}:${labelId}")`);
        skipLines.push('', 'Use in metadata XML:', `  <Label>@${labelFileId}:${labelId}</Label>`);
      }
      return {
        content: [{ type: 'text', text: skipLines.join('\n') }],
      };
    }

    const ref = `@${labelFileId}:${labelId}`;
    const lines: string[] = [
      ...(collisionWarning ? [collisionWarning] : []),
      written.length === 0 && keptExisting.length > 0
        ? `ℹ️ Label "${ref}" left unchanged — no supplied translation applies to the targeted languages.`
        : `✅ Label "${ref}" ${args.overwriteExisting ? 'updated' : 'created'} successfully!`,
      // Immediately under the verdict, not at the end: a write into another model
      // is the first thing the reader needs to know, and the tail of this reply is
      // reference syntax nobody scrolls to.
      ...(crossModelNotice ? [crossModelNotice.trim()] : []),
      '',
      `Label ID   : ${labelId}`,
      `Label File : ${labelFileId}  (model: ${model})`,
      `Package    : ${resolvedPackageName} @ ${resolvedPackagePath}`,
      `Location   : ${labelResourcesDir}`,
      '',
      'Written to languages:',
      ...writtenDetails,
      ...translationWarnings,
      ...(notConfiguredLine ? [notConfiguredLine] : []),
      ...[...lastResortGroups].map(([source, g]) =>
        `  ⚠ Translation fallback (${g.kind}): ${source} text written to ${g.targets.join(', ')} — no translation supplied for ${g.targets.length === 1 ? 'it' : 'them'}.`),
      ...(keptExisting.length > 0
        ? [`  ⚠ Kept existing text in ${keptExisting.join(', ')} — no translation supplied for ${keptExisting.length === 1 ? 'it; pass one to change it' : 'them; pass theirs to change them'}.`]
        : []),
    ];
    if (skipped.length > 0) {
      lines.push('');
      lines.push('Skipped (already existed):');
      lines.push(...skipped.map(s => `  ⚠ ${s}`));
    }
    if (addedToProject.length > 0) {
      lines.push('');
      lines.push('Added to VS project:');
      lines.push(...addedToProject.map(n => `  ✔ ${n}`));
    } else if (projectAlreadyOk) {
      lines.push('');
      lines.push('✅ Label file entries already in VS project.');
    }
    if (projectWarning) {
      lines.push(projectWarning);
    }
    lines.push('');
    lines.push('Use in X++:');
    lines.push(`  literalStr("${ref}")`);
    lines.push('');
    lines.push('Use in metadata XML:');
    lines.push(`  <Label>${ref}</Label>`);
    lines.push(`  <HelpText>${ref}</HelpText>`);

    return { content: [{ type: 'text', text: lines.join('\n') }] };
  } catch (err: any) {
    return {
      content: [{ type: 'text', text: `Error creating label: ${err.message}` }],
      isError: true,
    };
  }
}

// This handler has no schema of its own — it is reached through a unified
// tool. Tool registration (name, description, inputSchema) lives in
// src/server/toolSchemas/, one file per published tool, aggregated by
// toolSchemas/index.ts. It is NOT in mcpServer.ts; that file only spreads
// the aggregated array into the ListTools response.
