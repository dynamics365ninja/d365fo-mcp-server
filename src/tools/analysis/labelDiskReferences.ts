/**
 * Label where-used without the cross-reference database.
 *
 * find_references answers a label target from DYNAMICSXREFDB. Without it (no bridge, no
 * xref SQLite export) it used to stop with "requires the cross-reference database", even
 * for a label used only in the developer's own models. Those models are small and their
 * files are on disk: this module reads every file the index holds for the custom models
 * and looks for the label id as a whole token. Standard models are not read (hundreds of
 * thousands of files), so the answer says it is partial.
 */
import * as fs from 'fs/promises';
import path from 'path';
import { loadIndexedFileRoots, resolveIndexedFilePath } from '../../utils/indexedFilePath.js';

export interface LabelDiskHit {
  model: string;
  /** AOT folder of the file, e.g. AxTable, AxClass, AxFormExtension. */
  objectType: string;
  objectName: string;
  filePath: string;
  count: number;
  /** Where the id sits: the XML element ("Label", "HelpText") or a trimmed source line. */
  places: string[];
}

export interface LabelDiskScan {
  models: string[];
  filesRead: number;
  /** true when the file cap stopped the scan before every file was read. */
  truncated: boolean;
  hits: LabelDiskHit[];
}

/** Files read at most, so a very large custom model cannot stall the server. */
export const LABEL_DISK_SCAN_MAX_FILES = 25_000;
const READ_BATCH = 64;

/** "@File:Id", "@SYS123", "/Labels/@File:Id" or a bare id → the id as written in metadata ("@…"). */
export function normalizeLabelToken(target: string): string {
  let t = target.trim().replace(/^\/Labels\//i, '');
  if (!t.startsWith('@')) t = `@${t}`;
  return t;
}

/**
 * A regex matching the label id as a whole token: "@SYS123" must not match "@SYS1234",
 * and "@ContosoExt:Name" must not match "@ContosoExt:NameShort".
 */
export function labelTokenRegex(token: string): RegExp {
  const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`${escaped}(?![A-Za-z0-9_])`, 'gi');
}

function placeOf(line: string): string {
  const element = /^\s*<([A-Za-z_][\w.]*)[^>]*>[^<]*<\/\1>\s*$/.exec(line);
  if (element) return element[1];
  const text = line.trim();
  return text.length > 120 ? `${text.slice(0, 117)}...` : text;
}

/** Count and locate the token in one file's text. Exported for tests. */
export function findLabelInText(text: string, token: string): { count: number; places: string[] } {
  const re = labelTokenRegex(token);
  let count = 0;
  const places: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    re.lastIndex = 0;
    const n = line.match(re)?.length ?? 0;
    if (n === 0) continue;
    count += n;
    const place = placeOf(line);
    if (!places.includes(place) && places.length < 5) places.push(place);
  }
  return { count, places };
}

interface FileSource {
  getCustomModels?: () => string[];
  getModelFilePaths?: (model: string) => string[];
}

/**
 * Read the files of the given models (or, when none are given, of every custom model the
 * index knows) and return the objects that use the label.
 */
export async function scanLabelReferencesOnDisk(
  target: string,
  symbolIndex: FileSource | undefined,
  models?: string[],
  maxFiles = LABEL_DISK_SCAN_MAX_FILES,
  /** Packages folders to look in; those of this machine when omitted (tests pass their own). */
  packagesFolders?: readonly string[],
): Promise<LabelDiskScan> {
  const token = normalizeLabelToken(target);
  const roots = packagesFolders ?? await loadIndexedFileRoots();
  let modelList: string[] = models ?? [];
  if (!models) {
    try { modelList = symbolIndex?.getCustomModels?.() ?? []; } catch { modelList = []; }
  }
  const files: Array<{ model: string; file: string }> = [];
  const seen = new Set<string>();
  for (const model of modelList) {
    let paths: string[] = [];
    try { paths = symbolIndex?.getModelFilePaths?.(model) ?? []; } catch { paths = []; }
    for (const indexed of paths) {
      if (!indexed || !indexed.toLowerCase().endsWith('.xml')) continue;
      // The index stores custom-model files package-relative ("Package/Model/AxClass/X.xml"):
      // read against the process cwd, every one of them failed and the scan read nothing.
      const file = resolveIndexedFilePath(indexed, { roots });
      const key = file.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      files.push({ model, file });
    }
  }
  const truncated = files.length > maxFiles;
  const toRead = truncated ? files.slice(0, maxFiles) : files;
  const hits: LabelDiskHit[] = [];
  let filesRead = 0;
  for (let i = 0; i < toRead.length; i += READ_BATCH) {
    const batch = toRead.slice(i, i + READ_BATCH);
    const texts = await Promise.all(batch.map(f => fs.readFile(f.file, 'utf-8').catch(() => null)));
    texts.forEach((text, j) => {
      if (text === null) return;
      filesRead++;
      if (!text.toLowerCase().includes(token.toLowerCase())) return;
      const { count, places } = findLabelInText(text, token);
      if (count === 0) return;
      const { model, file } = batch[j];
      hits.push({
        model,
        objectType: path.basename(path.dirname(file)),
        objectName: path.basename(file, path.extname(file)),
        filePath: file,
        count,
        places,
      });
    });
  }
  hits.sort((a, b) => a.objectType.localeCompare(b.objectType) || a.objectName.localeCompare(b.objectName));
  return { models: modelList, filesRead, truncated, hits };
}

/** The markdown answer for a scan that read at least one file. */
export function renderLabelDiskScan(target: string, scan: LabelDiskScan, limit: number, why: string): string {
  const total = scan.hits.reduce((n, h) => n + h.count, 0);
  const lines = [
    `# References to label \`${target}\``,
    '',
    `**Total References Found:** ${total} in ${scan.hits.length} object(s)`,
    `_Source: the metadata files of the custom models on disk (no cross-reference database)_`,
    '',
    `> ⚠️ Partial answer: only the files of these models were read: ${scan.models.join(', ') || '(none)'}` +
      ` (${scan.filesRead} files${scan.truncated ? `, stopped at ${LABEL_DISK_SCAN_MAX_FILES}` : ''}).` +
      ` Standard models are not searched. ${why}`,
    '',
  ];
  if (scan.hits.length === 0) {
    lines.push('No custom-model file uses this label id. Check the id is written exactly as stored ' +
      '(`@SYS123` or `@LabelFile:LabelId`).');
    return `${lines.join('\n')}\n`;
  }
  const byType = new Map<string, LabelDiskHit[]>();
  for (const h of scan.hits) {
    const list = byType.get(h.objectType) ?? [];
    list.push(h);
    byType.set(h.objectType, list);
  }
  let shown = 0;
  for (const [type, hits] of byType) {
    if (shown >= limit) break;
    lines.push(`## ${type} (${hits.length})`);
    for (const h of hits) {
      if (shown >= limit) break;
      shown++;
      lines.push(`- \`${h.objectName}\` (${h.model}), ${h.count}x: ${h.places.map(p => `\`${p}\``).join(', ')}`);
    }
    lines.push('');
  }
  if (shown < scan.hits.length) lines.push(`_${scan.hits.length - shown} more object(s) not shown. Raise limit to see them._`);
  return `${lines.join('\n')}\n`;
}
