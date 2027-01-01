/**
 * Read one label file, every language, straight from disk.
 *
 * The index is asked only where the label file lives; the .label.txt files of every
 * language next to it are then parsed with parseLabelFile, the indexer's own parser.
 * A language left out of LABEL_LANGUAGES, or a label written by hand since the last
 * index refresh, is therefore seen. Shared by labels audit, export and import.
 */
import { promises as fs } from 'fs';
import * as path from 'path';
import { findIndexedFileAsync, loadIndexedFileRoots } from '../../utils/indexedFilePath.js';
import { parseLabelFile } from '../../metadata/labelParser.js';

export interface LabelEntry { text: string; comment?: string }
export interface LabelRow { labelId: string; byLang: Map<string, LabelEntry> }

export interface LabelFileOnDisk {
  labelFileId: string;
  model: string;
  /** The AxLabelFile\LabelResources folder. */
  resourcesDir: string;
  /** Language as the folder spells it, and its .label.txt. en-US first. */
  files: Array<{ language: string; file: string }>;
  /** Label id → texts per language (normalised key, see normLang), in file order. */
  rows: Map<string, LabelRow>;
}

/** Language key: lower case, "_" as "-". */
export const normLang = (lang: string) => lang.toLowerCase().replace(/_/g, '-');

interface LabelPathSource {
  getLabelFilePaths(labelFileId: string, model?: string): Array<{ language: string; filePath: string; model: string }>;
  getLabelFileIds(model?: string, labelFileId?: string): Array<{ labelFileId: string; model: string; languages: string }>;
}

/**
 * The LabelResources folder on this machine of a label file, from its indexed paths: one
 * per language, and any of them can be gone.
 */
export async function labelResourcesDir(paths: ReadonlyArray<{ filePath: string }>): Promise<string> {
  const roots = await loadIndexedFileRoots();
  let file: string | null = null;
  for (const p of paths) if ((file = await findIndexedFileAsync(p.filePath, roots))) break;
  return path.dirname(path.dirname(file ?? paths[0].filePath));
}

/** The label files of a model the index knows, by id. */
export function labelFileIdsOfModel(symbolIndex: LabelPathSource, model: string): string[] {
  const ids = symbolIndex.getLabelFileIds(model).map(f => f.labelFileId);
  return [...new Set(ids)].sort((a, b) => a.localeCompare(b));
}

/**
 * Read a label file of a model from disk. Returns a message instead when the index does
 * not know the file or no .label.txt is on disk.
 */
export async function readLabelFileOnDisk(
  symbolIndex: LabelPathSource,
  model: string,
  labelFileIdIn: string,
): Promise<LabelFileOnDisk | { error: string }> {
  let labelFileId = labelFileIdIn;
  let paths = symbolIndex.getLabelFilePaths(labelFileId, model);
  if (paths.length === 0) {
    // The path lookup is case-sensitive; getLabelFileIds falls back to NOCASE.
    const canonical = symbolIndex.getLabelFileIds(model, labelFileId)[0];
    if (canonical && canonical.labelFileId !== labelFileId) {
      labelFileId = canonical.labelFileId;
      paths = symbolIndex.getLabelFilePaths(labelFileId, model);
    }
  }
  if (paths.length === 0) {
    return { error: `label file "${labelFileIdIn}" of model "${model}" is not in the index. ` +
      `labels(action="info", model="${model}") lists the label files of the model.` };
  }
  const resourcesDir = await labelResourcesDir(paths);
  const wantedName = (lang: string) => `${labelFileId}.${lang}.label.txt`.toLowerCase();
  const files: Array<{ language: string; file: string }> = [];
  let langDirs: string[] = [];
  try { langDirs = await fs.readdir(resourcesDir); } catch { /* index built elsewhere */ }
  for (const dir of langDirs) {
    let names: string[];
    try { names = await fs.readdir(path.join(resourcesDir, dir)); } catch { continue; }
    const hit = names.find(n => n.toLowerCase() === wantedName(dir));
    if (hit) files.push({ language: dir, file: path.join(resourcesDir, dir, hit) });
  }
  if (files.length === 0) {
    return { error: `no .label.txt of "${labelFileId}" found on disk next to the indexed path ` +
      `${paths[0].filePath}: the index was built on another machine or the files were removed.` };
  }
  const rank = (l: string) => (normLang(l) === 'en-us' ? 0 : 1);
  files.sort((a, b) => rank(a.language) - rank(b.language) || a.language.localeCompare(b.language));
  const rows = new Map<string, LabelRow>();
  for (const f of files) {
    let content: string;
    try { content = await fs.readFile(f.file, 'utf-8'); } catch { continue; }
    for (const l of parseLabelFile(content, labelFileId, model, f.language, f.file)) {
      let row = rows.get(l.labelId);
      if (!row) rows.set(l.labelId, row = { labelId: l.labelId, byLang: new Map() });
      row.byLang.set(normLang(f.language), { text: l.text, comment: l.comment });
    }
  }
  return { labelFileId, model, resourcesDir, files, rows };
}
