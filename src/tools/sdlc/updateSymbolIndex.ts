import fs from 'fs';
import path from 'path';
import { XppMetadataParser, buildClassExtensionRecord } from '../../metadata/xmlParser.js';
import { parseLabelFile } from '../../metadata/labelParser.js';
import type { XppServerContext } from '../../types/context.js';
import type { XppSymbol } from '../../metadata/types.js';
import { clearObjectRows, clearOrphanedRows, writeLabelUses, writeObjectRows } from '../../metadata/objectRows.js';
import { reportReferences } from '../../metadata/reportReferences.js';
import { bridgeRefreshProvider } from '../../bridge/index.js';
import { getLastRefreshStartedAt } from '../../bridge/debouncedRefresh.js';
import { assertReadRootAllowed } from '../../utils/pathContainment.js';
import { SIMPLE_OBJECT_KINDS, parseSimpleObjectXml, simpleKindForType } from '../../metadata/simpleObjectKinds.js';

// Tool registration (name, description, inputSchema) lives in
// src/server/toolSchemas/updateSymbolIndex.ts — the single source of truth for tool
// instructions. It is NOT in mcpServer.ts; that file only spreads the
// aggregated toolSchemas array into the ListTools response.

/** Map AOT folder names to symbol types */
const AOT_FOLDER_TYPE_MAP: Record<string, XppSymbol['type']> = {
  'axclass': 'class',
  'axtable': 'table',
  'axtableextension': 'table-extension',
  'axform': 'form',
  'axformextension': 'form-extension',
  'axenum': 'enum',
  'axenumextension': 'enum-extension',
  'axedt': 'edt',
  'axedtextension': 'edt-extension',
  'axquery': 'query',
  'axquerysimpleextension': 'query-extension',
  'axview': 'view',
  'axviewextension': 'view-extension',
  // Full builds store data entities as type 'view' — keep parity.
  'axdataentityview': 'view',
  'axdataentityviewextension': 'data-entity-extension',
  'axreport': 'report',
  'axmap': 'map',
  'axmapextension': 'map-extension',
  'axmenuextension': 'menu-extension',
  'axservice': 'service',
  'axservicegroup': 'service-group',
  'axconfigurationkey': 'configuration-key',
  'axlicensecode': 'license-code',
  'axsecuritypolicy': 'security-policy',
  'axmacrodictionary': 'macro',
  'axsecurityprivilege': 'security-privilege',
  'axsecurityduty': 'security-duty',
  'axsecuritydutyextension': 'security-duty-extension',
  'axsecurityrole': 'security-role',
  'axsecurityroleextension': 'security-role-extension',
  'axmenuitemaction': 'menu-item-action',
  'axmenuitemactionextension': 'menu-item-action-extension',
  'axmenuitemdisplay': 'menu-item-display',
  'axmenuitemdisplayextension': 'menu-item-display-extension',
  'axmenuitemoutput': 'menu-item-output',
  'axmenuitemoutputextension': 'menu-item-output-extension',
  // Menus, tiles, KPIs, resources, form parts, composite entities, workflow kinds: the same
  // types the full build gives them (simpleObjectKinds.ts), not ones derived from the folder.
  ...Object.fromEntries(SIMPLE_OBJECT_KINDS.map(k => [k.folder.toLowerCase(), k.type as XppSymbol['type']])),
};

/**
 * Extract model name from AOT file path.
 * Pattern: {packagesRoot}\{package}\{model}\Ax{Type}\{Name}.xml
 * or:      {packagesRoot}\{model}\{model}\Ax{Type}\{Name}.xml
 */
/** Any AOT element folder, mapped or not (AxMenu, AxWorkflowType, …). */
const AOT_FOLDER_PATTERN = /^ax[a-z]/i;

/**
 * The types that own an extension_metadata row, taken from the map above so a
 * new Ax*Extension folder cannot be added without one.
 *
 * class-extension is deliberately absent: the AOT has no AxClassExtension
 * artifact, so a class extension arrives as an AxClass file and is recognised by
 * its [ExtensionOf] attribute in the class branch instead.
 */
const EXTENSION_OBJECT_TYPES = new Set<string>(
  Object.values(AOT_FOLDER_TYPE_MAP).filter(t => t.endsWith('-extension')),
);

/** True for an AOT element folder segment — mapped types plus everything else Ax*. */
export function isAotFolder(segment: string): boolean {
  return segment.toLowerCase() in AOT_FOLDER_TYPE_MAP || AOT_FOLDER_PATTERN.test(segment);
}

/**
 * Index of the file's AOT element folder in `parts` (the path split on its
 * separators), or -1 when the file is in none.
 *
 * The folder is the file's own parent: `{model}\Ax{Type}\{Name}.xml`. A label text
 * file is the one exception, three levels below its folder:
 * `{model}\AxLabelFile\LabelResources\{locale}\{LabelFileId}.{locale}.label.txt`.
 *
 * Only these positions are looked at. Taking the first Ax* segment of the whole
 * path matched a folder ABOVE the model as soon as one was named like an AOT
 * folder (C:\Users\axel\…, D:\AxDev\…, a model named AxContosoTools), so the
 * file got that folder's type and its parent folder as its model.
 */
export function aotFolderIndex(parts: readonly string[]): number {
  const n = parts.length;
  if (n >= 2 && isAotFolder(parts[n - 2])) return n - 2;
  if (n >= 4 && isLabelTextFile(parts[n - 1]) && parts[n - 4].toLowerCase() === 'axlabelfile') return n - 4;
  return -1;
}

function extractModelFromPath(filePath: string): string | null {
  const parts = filePath.replace(/\//g, '\\').split('\\');
  // #34: this used to accept only folders present in AOT_FOLDER_TYPE_MAP, so an
  // AxMenu path yielded model="Unknown" purely because the type map had a hole.
  // Any Ax* element folder identifies the model, whether or not we can type it.
  const aotIdx = aotFolderIndex(parts);
  return aotIdx >= 1 ? parts[aotIdx - 1] : null; // the folder above the AOT folder = model name
}

/**
 * Symbol type for an AOT folder segment.
 *
 * #34: the old expression was `AOT_FOLDER_TYPE_MAP[folder] ?? 'class'`, which
 * turned every unmapped AOT folder into a CLASS — an AxMenu was indexed as
 * `type=class`, poisoning search and every type-scoped lookup. A folder we can
 * name but not map now yields its own derived type (`AxWorkflowType` →
 * `workflowtype`) instead of a confident lie; `class` remains the fallback only
 * when the path carries no AOT folder at all.
 */
export function classifyAotFolder(aotFolder: string): XppSymbol['type'] {
  const key = aotFolder.toLowerCase();
  const mapped = AOT_FOLDER_TYPE_MAP[key];
  if (mapped) return mapped;
  if (AOT_FOLDER_PATTERN.test(aotFolder)) {
    // Derived, deliberately outside the curated union — it is a truthful label
    // for a type this server does not model, and stays searchable.
    return key.replace(/^ax/, '') as XppSymbol['type'];
  }
  return 'class';
}

function isLabelTextFile(filePath: string): boolean {
  return filePath.toLowerCase().endsWith('.label.txt');
}

function normalizeLocale(locale: string): string {
  return locale
    .split('-')
    .map((part, idx) => (idx === 0 ? part.toLowerCase() : part.toUpperCase()))
    .join('-');
}

function parseLabelFileName(filePath: string): { labelFileId: string; language: string } | null {
  const parts = filePath.split(/[\\/]/);
  const baseName = parts[parts.length - 1] ?? '';
  const withoutSuffix = baseName.replace(/\.label\.txt$/i, '');
  const dotIdx = withoutSuffix.lastIndexOf('.');
  if (dotIdx < 0) return null;

  const labelFileId = withoutSuffix.substring(0, dotIdx);
  const language = withoutSuffix.substring(dotIdx + 1);
  if (!labelFileId || !language) return null;

  return {
    labelFileId,
    language: normalizeLocale(language),
  };
}

/**
 * Accept one path or many. Callers that just created a handful of objects used to
 * have to make one tool call per file, and each of those calls paid for its own
 * full DiskProvider rebuild — the batch form pays for one.
 */
function normalizeFilePaths(filePath: unknown): string[] {
  const raw = Array.isArray(filePath) ? filePath : [filePath];
  return raw
    .filter((p): p is string => typeof p === 'string')
    .map(p => p.trim())
    .filter(p => p.length > 0);
}

/**
 * Newest mtime across the batch; 0 when nothing exists on disk (pure deletions).
 * Used to decide whether the bridge provider is already new enough.
 */
function newestMtimeMs(filePaths: string[]): number {
  let newest = 0;
  for (const fp of filePaths) {
    try {
      const { mtimeMs } = fs.statSync(fp);
      if (mtimeMs > newest) newest = mtimeMs;
    } catch { /* deleted or unreadable — nothing to date */ }
  }
  return newest;
}

/**
 * Said out loud when the call was redundant (#830). The skip itself is old news;
 * saying nothing about it is what kept the agent making the call — four times in
 * one audited session, each as the only tool call in its turn.
 */
const REDUNDANT_CALL_NOTE =
  'ℹ️ This call was not needed. The bridge provider was already refreshed after these file(s) ' +
  'were written — `d365fo_file` create/modify refreshes it on its way out, so no rebuild was run. ' +
  'Only call `update_symbol_index` for files changed OUTSIDE this server.';

/**
 * Refresh the C# provider once for the whole batch — and only when it could
 * actually learn something.
 *
 * d365fo_file's create/modify paths already refresh the provider on their way
 * out, so the update_symbol_index call that conventionally follows them was
 * rebuilding a provider that had been rebuilt moments earlier and could not see
 * anything new. A refresh that STARTED after the newest file was written has, by
 * definition, already read every file in this batch.
 */
async function refreshBridgeForBatch(
  context: XppServerContext,
  filePaths: string[],
): Promise<{ note: string; redundant: boolean }> {
  const newest = newestMtimeMs(filePaths);
  if (newest > 0 && getLastRefreshStartedAt() > newest) {
    return { note: REDUNDANT_CALL_NOTE, redundant: true };
  }
  try {
    const result = await bridgeRefreshProvider(context.bridge);
    return {
      note: result
        ? `Bridge provider refreshed in ${result.elapsedMs}ms.`
        : 'Bridge provider not available (skipped).',
      redundant: false,
    };
  } catch (e: any) {
    return { note: `Bridge refresh skipped: ${e?.message ?? e}`, redundant: false };
  }
}

/**
 * update_symbol_index as a client calls it: every filePath must be under a configured
 * package root, because the file is read into the index and later reads answer from it.
 * The server's own callers use updateSymbolIndexTool with paths they have checked.
 */
export const updateSymbolIndexRequest = async (params: any, context: XppServerContext) => {
  for (const filePath of normalizeFilePaths(params?.filePath)) {
    const allowed = await assertReadRootAllowed(filePath);
    if (!allowed.ok) {
      return {
        content: [{
          type: 'text',
          text: `❌ update_symbol_index: filePath rejected, nothing was indexed.\n${allowed.reason}`,
        }],
        isError: true,
      };
    }
  }
  return updateSymbolIndexTool(params, context);
};

export const updateSymbolIndexTool = async (
  params: any, context: XppServerContext,
): Promise<{ content: Array<{ type: string; text: string }>; isError?: boolean }> => {
  const filePaths = normalizeFilePaths(params?.filePath);
  const model = typeof params?.model === 'string' ? params.model.trim() : '';

  if (model) {
    if (filePaths.length > 0) {
      return {
        content: [{ type: 'text', text: '❌ Pass `filePath` or `model`, not both: `model` already covers every file of it.' }],
        isError: true,
      };
    }
    // Loaded on demand: modelReindex builds on indexOneFile from this module.
    const { reindexModel } = await import('./modelReindex.js');
    return reindexModel(model, context);
  }

  // Refresh mode (no filePath): refreshes the bridge provider and drops workspace
  // caches, lighter than a full reindex. Per-object SQLite indexing still needs filePath.
  if (filePaths.length === 0) {
    return refreshOnly(context);
  }

  // A file just changed on disk — drop the workspace scan cache so the
  // context pipeline (recently-edited / active object) reflects it at once.
  context.workspaceScanner?.invalidate?.();

  // One refresh for the batch, before indexing, so a per-file failure cannot
  // leave the provider stale.
  const bridge = await refreshBridgeForBatch(context, filePaths);

  const results: Array<{ text: string; isError: boolean }> = [];
  for (const fp of filePaths) {
    results.push(await indexOneFile(fp, context));
  }

  // A redundant call leads with the note instead of burying it under a success
  // message the agent reads as "this call did something" (#830). The SQLite
  // reindex below still runs — it is milliseconds, and nothing else populates
  // the symbol DB — but the expensive DiskProvider rebuild was skipped.
  const lead = bridge.redundant ? `${bridge.note}\n\n` : '';
  const trail = bridge.redundant ? '' : bridge.note;

  // Single file keeps its original single-message shape; only a real batch gets
  // the roll-up, so existing callers and their assertions see no change.
  if (results.length === 1) {
    return {
      content: [{ type: 'text', text: `${lead}${results[0].text}${trail ? `\n\n${trail}` : ''}` }],
      ...(results[0].isError ? { isError: true } : {}),
    };
  }

  const failed = results.filter(r => r.isError).length;
  return {
    content: [{
      type: 'text',
      text:
        `${lead}Indexed ${results.length - failed}/${results.length} file(s) in one pass.` +
        `${trail ? ` ${trail}` : ''}\n\n` +
        results.map(r => r.text).join('\n\n'),
    }],
    ...(failed === results.length ? { isError: true } : {}),
  };
};

/** Bridge/cache refresh with no file to index. */
async function refreshOnly(context: XppServerContext) {
  context.workspaceScanner?.invalidate?.();
  let bridgeNote = 'Bridge provider not available (skipped).';
  try {
    const refreshResult = await bridgeRefreshProvider(context.bridge);
    if (refreshResult) {
      bridgeNote = `Bridge provider refreshed in ${refreshResult.elapsedMs}ms — newly created objects are now resolvable by bridge-backed operations.`;
    }
  } catch (e: any) {
    bridgeNote = `Bridge refresh skipped: ${e?.message ?? e}`;
  }
  // Note: deliberately no touchLastIndexed() here — nothing was reindexed in
  // SQLite, and bumping the timestamp would make get_workspace_info report a
  // possibly stale index as fresh (see src/utils/indexStaleness.ts).
  return {
    content: [{
      type: 'text',
      text:
        `🔄 **Bridge/cache refresh** (no filePath supplied).\n\n` +
        `${bridgeNote}\n` +
        `Workspace scan cache invalidated.\n\n` +
        `ℹ️ The SQLite symbol index itself was NOT reindexed. To fully index a specific new ` +
        `object into the searchable symbol DB (so scaffolding resolves its EDTs/enums and ` +
        `references work), call this tool again with \`filePath\` pointing at the created ` +
        `\`.xml\` (e.g. the new AxEnum/AxEdt/AxTable file).`,
    }],
  };
}

/**
 * Parse one AOT file into what writeObjectRows stores for its type. Null when the file does
 * not parse as that type. A type the parser has no reader for (enum, query, …) is indexed by name alone, as the full build does.
 */
async function parseObjectFile(
  type: XppSymbol['type'],
  filePath: string,
  model: string,
  xml: string | undefined,
): Promise<any | null> {
  const simpleKind = simpleKindForType(type);
  if (simpleKind) return xml ? parseSimpleObjectXml(xml, simpleKind) : null;

  // Not readable: nothing is known about it, which is not the same as nothing used.
  if (type === 'report') return xml ? { reportReferences: reportReferences(xml) } : {};

  const result = await readObjectFile(type, filePath, model);
  if (!result) return {}; // No reader: indexed by name alone.
  return result.success && result.data ? result.data : null;
}

/** The parser's result for the file, or null for a type it has no reader for. */
async function readObjectFile(
  type: XppSymbol['type'],
  filePath: string,
  model: string,
): Promise<{ success: boolean; data?: any } | null> {
  const parser = new XppMetadataParser();
  switch (type) {
    case 'class': return parser.parseClassFile(filePath, model);
    case 'table': return parser.parseTableFile(filePath, model);
    // Views and data entities: both folders are type 'view', see AOT_FOLDER_TYPE_MAP.
    case 'view': return parser.parseViewFile(filePath, model);
    case 'form': return parser.parseFormFile(filePath, model);
    case 'edt': return parser.parseEdtFile(filePath, model);
    case 'security-privilege': return parser.parseSecurityPrivilegeFile(filePath);
    case 'security-duty': return parser.parseSecurityDutyFile(filePath);
    case 'security-role': return parser.parseSecurityRoleFile(filePath);
    case 'security-policy': return parser.parseSecurityPolicyFile(filePath);
    case 'menu-item-display': return parser.parseMenuItemFile(filePath, 'display');
    case 'menu-item-action': return parser.parseMenuItemFile(filePath, 'action');
    case 'menu-item-output': return parser.parseMenuItemFile(filePath, 'output');
    case 'service': return parser.parseServiceFile(filePath);
    case 'service-group': return parser.parseServiceGroupFile(filePath);
    case 'map': return parser.parseMapFile(filePath);
    case 'configuration-key': return parser.parseConfigurationKeyFile(filePath);
    case 'license-code': return parser.parseLicenseCodeFile(filePath);
    case 'macro': return parser.parseMacroFile(filePath);
    default: return EXTENSION_OBJECT_TYPES.has(type) ? parser.parseExtensionFile(filePath, type) : null;
  }
}

/** The mtime this file was read at, for update_symbol_index(model) to compare against. */
function recordIndexed(filePath: string, model: string, symbolIndex: XppServerContext['symbolIndex']): void {
  try {
    symbolIndex.recordIndexedFile?.(filePath, fs.statSync(filePath).mtimeMs, model);
  } catch { /* vanished after indexing — the next pass sees it as deleted */ }
}

/**
 * Index (or clean up after) exactly ONE file. The bridge refresh is the caller's
 * job — it is per-batch, not per-file, which is what made a multi-object update
 * cost one full DiskProvider rebuild per object.
 *
 * Exported so the create/modify paths can do this in-process (see inlineIndexUpsert.ts)
 * instead of the agent spending a round trip on update_symbol_index.
 *
 * `storedPath`: the path the index has for this file, when a caller found the file through
 * it. Its rows are replaced too: removal by `filePath` does not find every other form.
 */
export async function indexOneFile(
  filePath: string,
  context: XppServerContext,
  storedPath: string = filePath,
): Promise<{ text: string; isError: boolean; skipped?: boolean }> {
  const ok = (text: string) => ({ text, isError: false });
  const err = (text: string) => ({ text, isError: true });
  const skip = (text: string) => ({ text, isError: false, skipped: true });
  try {
    const { symbolIndex } = context;
    const pathParts = filePath.split(/[\\/]/);
    const fileName = pathParts[pathParts.length - 1] ?? filePath;
    const objectName = fileName.replace(/\.[^.]+$/, '');
    const parts = filePath.replace(/\//g, '\\').split('\\');
    const aotIdx = aotFolderIndex(parts);
    const aotFolder = aotIdx >= 0 ? parts[aotIdx] : '';
    const objectType: XppSymbol['type'] = classifyAotFolder(aotFolder);

    // File deleted: clean up stale index entries
    if (!fs.existsSync(filePath)) {
      console.error(`[update_symbol_index] File deleted — cleaning up stale entries for "${objectName}"`);

      const deletedModel = extractModelFromPath(filePath) ?? 'Unknown';
      const { deletedCount, detailCount } = symbolIndex.db.transaction(() => {
        const removed = symbolIndex.removeSymbolsByFile(filePath);
        // Detail rows an earlier delete left behind.
        const orphaned = clearOrphanedRows(symbolIndex.db, objectType, objectName, deletedModel);
        return { deletedCount: removed.deletedCount, detailCount: (removed.detailCount ?? 0) + orphaned };
      }, { immediate: true })();

      // Label files live alongside the XML, in their own database.
      const labelCount = symbolIndex.removeLabelsByFile(filePath);

      // The bridge refresh that stops it seeing the deleted file is the caller's
      // per-batch one.
      symbolIndex.touchLastIndexed?.();
      symbolIndex.forgetIndexedFile?.(filePath);

      const parts_cleaned: string[] = [];
      if (deletedCount > 0) parts_cleaned.push(`${deletedCount} symbol(s)`);
      if (labelCount > 0) parts_cleaned.push(`${labelCount} label(s)`);
      if (detailCount > 0) {
        parts_cleaned.push(`${detailCount} ${EXTENSION_OBJECT_TYPES.has(objectType) ? 'extension record(s)' : 'detail row(s)'}`);
      }
      const summary = parts_cleaned.length > 0 ? parts_cleaned.join(' + ') : 'no stale entries found';

      return ok(`🗑️ File deleted — cleaned up ${summary} for **${objectName}** (${objectType}).`);
    }

    // File exists: re-index
    const model = extractModelFromPath(filePath) ?? 'Unknown';

    // A file in NO Ax* folder is not an AOT object and must not be indexed as
    // one. classifyAotFolder falls back to 'class' for an unrecognised folder,
    // which is a sane default for an unknown Ax* type and a lie for a file that
    // has no AOT folder at all: a model descriptor
    // (<Package>/Descriptor/<Model>.xml) was indexed as a CLASS named after the
    // model, in model "Unknown" — a phantom that `search` then returned as an
    // exact match, and that resolve_references would accept as a real type.
    //
    // Stale rows are still removed before returning, so this also CLEANS UP
    // whatever an earlier run of the old behaviour inserted for this path:
    // pointing update_symbol_index at such a file is what undoes the damage.
    // Label files are exempt — they legitimately live outside Ax* folders and
    // are handled by the branch below.
    if (!aotFolder && !isLabelTextFile(filePath)) {
      const { deletedCount } = symbolIndex.removeSymbolsByFile(filePath);
      if (deletedCount > 0) symbolIndex.touchLastIndexed?.();
      console.error(
        `[update_symbol_index] Not an AOT object file (no Ax* folder): ${filePath}` +
        (deletedCount > 0 ? ` — removed ${deletedCount} stale symbol(s)` : ''),
      );
      return skip(
        `ℹ️ **${path.basename(filePath)}** is not an AOT object file — it is in no Ax* folder, so it ` +
        `holds no symbol to index (a model descriptor, for example, is the package's manifest).` +
        (deletedCount > 0
          ? `\n\n🧹 Removed ${deletedCount} stale symbol(s) a previous run had indexed for it.`
          : ''),
      );
    }

    // Label files are indexed in labels DB (not symbols DB).
    if (isLabelTextFile(filePath)) {
      const parsedFileName = parseLabelFileName(filePath);
      if (!parsedFileName) {
        return err(
          `❌ Error updating label index: invalid label filename format for ${path.basename(filePath)} (expected {LabelFileId}.{locale}.label.txt).`
        );
      }

      const { labelFileId, language } = parsedFileName;
      const removedCount = symbolIndex.removeLabelsByFile(filePath);

      let insertedCount = 0;
      try {
        const content = fs.readFileSync(filePath, 'utf-8');
        const labels = parseLabelFile(content, labelFileId, model, language, filePath);
        if (labels.length > 0) {
          // keepTriggers: one label file is not a reason to re-tokenise every label in
          // the database (~105 s on the production DB, event loop blocked throughout).
          // removeLabelsByFile above already pruned the old FTS rows via labels_ad.
          symbolIndex.bulkAddLabels(labels.map(lbl => ({
            labelId: lbl.labelId,
            labelFileId: lbl.labelFileId,
            model: lbl.model,
            language: lbl.language,
            text: lbl.text,
            comment: lbl.comment,
            filePath: lbl.filePath,
          })), { skipFtsRebuild: true, keepTriggers: true });
          insertedCount = labels.length;
        }
      } catch (e: any) {
        return err(`❌ Error updating label index: ${e.message}`);
      }

      symbolIndex.touchLastIndexed?.();
      recordIndexed(filePath, model, symbolIndex);

      return ok(
        `✅ Label index updated for **${path.basename(filePath)}** (model: ${model}, language: ${language}).\n\n` +
        `Removed: ${removedCount} stale entr${removedCount === 1 ? 'y' : 'ies'}\n` +
        `Inserted: ${insertedCount} label${insertedCount !== 1 ? 's' : ''}`
      );
    }

    // Kept for object_source; the parsers read the file themselves.
    let sourceXml: string | undefined;
    try {
      sourceXml = fs.readFileSync(filePath, 'utf-8');
    } catch {
      sourceXml = undefined;
    }

    console.error(`[update_symbol_index] Re-indexing ${objectType} "${objectName}" (model: ${model})`);

    const parsed = await parseObjectFile(objectType, filePath, model, sourceXml);
    // Whether an Ax*Extension file got its extension_metadata row, or only the bare object
    // row. The reply says which: without it, the members it adds read as unknown.
    const isExtension = EXTENSION_OBJECT_TYPES.has(objectType);
    const data = isExtension && !parsed?.name ? null : parsed;
    const extensionMetadataWritten = isExtension ? data !== null : null;

    // One transaction: a reader sees the old rows or the new ones, never none, and a
    // failed write leaves the old ones.
    let deletedCount = 0;
    let insertedCount = 0;
    symbolIndex.db.transaction(() => {
      deletedCount = symbolIndex.removeSymbolsByFile(filePath).deletedCount;
      if (storedPath !== filePath) deletedCount += symbolIndex.removeSymbolsByFile(storedPath).deletedCount;
      const name: string = data?.name || objectName;
      const target = { type: objectType, name, model, filePath, xml: sourceXml };
      if (!data) {
        // Did not parse: the object exists, but nothing more can be said about it.
        symbolIndex.addSymbol({ name, type: objectType, filePath, model });
        clearObjectRows(symbolIndex.db, objectType, name, model);
        writeLabelUses(symbolIndex.db, objectType, name, model, sourceXml);
        symbolIndex.writeObjectSource?.(objectType, name, model, sourceXml);
        insertedCount = 1;
        return;
      }
      if (objectType === 'form') {
        symbolIndex.writeFormSymbols({ ...data, name }, model, filePath, sourceXml);
        insertedCount = 1;
        return;
      }
      // removeSymbolsByFile cleared them already, unless it did not find the old symbol by path.
      clearObjectRows(symbolIndex.db, objectType, name, model);
      insertedCount = writeObjectRows(symbolIndex, { ...target, data });
      // A class carrying [ExtensionOf(...)] is also an extension — the AOT has no
      // separate artifact for one.
      const extension = objectType === 'class' ? buildClassExtensionRecord(data, model) : null;
      if (extension) {
        insertedCount += writeObjectRows(symbolIndex, { ...target, type: 'class-extension', data: extension });
      }
    }, { immediate: true })();

    symbolIndex.touchLastIndexed?.();
    recordIndexed(filePath, model, symbolIndex);

    const extensionNote =
      extensionMetadataWritten === true
        ? `\nExtension record: written — the members it adds resolve now.`
        : extensionMetadataWritten === false
          ? `\n⚠️ Extension record: NOT written — ${path.basename(filePath)} did not parse as a ` +
            `${objectType}, so only a bare object row was indexed. Every field and method this ` +
            `extension adds will still read as unknown; check the file's root element and <Name>.`
          : '';

    return ok(
      `✅ Symbol index updated for **${objectName}** (${objectType}, model: ${model}).\n\n` +
      `Removed: ${deletedCount} stale entr${deletedCount === 1 ? 'y' : 'ies'}\n` +
      `Inserted: ${insertedCount} symbol${insertedCount !== 1 ? 's' : ''}` +
      extensionNote
    );
  } catch (error: any) {
    console.error('Error updating symbol index:', error);
    return err(`❌ Error updating symbol index (${path.basename(filePath)}): ${error.message}`);
  }
}
