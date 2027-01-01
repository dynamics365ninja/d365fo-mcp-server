/**
 * labels(action="list", audit=true): an audit of the label files of one model.
 *
 * Per label file, read from disk (labelFileDisk.ts):
 *   - translations missing per language (no non-empty text),
 *   - texts left equal to en-US in another language (often not translated yet),
 *   - en-US texts that are empty, and one text used by several label ids,
 *   - labels no file of the custom models refers to (unused),
 * and, over the files of the custom models, references to a label id of this model's
 * label files that the label file does not define (dangling).
 *
 * Read-only. The reference checks read the files the index holds for the custom models,
 * so a label used only from a standard model's file, or built at run time, counts as
 * unused; the answer says so.
 */
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import { promises as fs } from 'fs';
import type { XppServerContext } from '../../types/context.js';
import { loadIndexedFileRoots, resolveIndexedFilePath } from '../../utils/indexedFilePath.js';
import { labelFileIdsOfModel, normLang, readLabelFileOnDisk, type LabelFileOnDisk } from './labelFileDisk.js';

const DEFAULT_SAMPLE = 10;
const MAX_SAMPLE = 100;
const MAX_FILES = 25_000;
const READ_BATCH = 64;
/** Kept under the `labels` response cap (responseCaps.ts). */
const OUTPUT_BUDGET_CHARS = 10_000;

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();

/** "@File:Id" and legacy "@FILE123" references found in a text: lower-case "file:id" → the id as written. */
export function collectLabelRefs(text: string, into: Map<string, string>): void {
  const add = (file: string, id: string) => {
    const key = `${file}:${id}`.toLowerCase();
    if (!into.has(key)) into.set(key, id);
  };
  for (const m of text.matchAll(/@([A-Za-z0-9_]+):([A-Za-z0-9_]+)/g)) add(m[1], m[2]);
  // [BusinessEvents] takes its label ids without the sigil.
  if (/\bBusinessEvents(?:Attribute)?\s*\(/.test(text)) {
    for (const m of text.matchAll(/["']([A-Za-z][A-Za-z0-9_]*):([A-Za-z0-9_]+)["']/g)) add(m[1], m[2]);
  }
  // A legacy label file (SYS, PDS, …) keeps the whole reference as its id: the line in
  // SYS.en-US.label.txt reads "@SYS1=…", so "@SYS1" is keyed as "sys:@sys1" to match it.
  for (const m of text.matchAll(/@([A-Za-z]+)(\d+)(?![A-Za-z0-9_:])/g)) add(m[1], `@${m[1]}${m[2]}`);
}

interface RefSource {
  getCustomModels?: () => string[];
  getModelFilePaths?: (model: string) => string[];
}

/** Every label reference in the files of the custom models. */
async function scanCustomModelRefs(symbolIndex: RefSource): Promise<{ refs: Map<string, string>; models: string[]; filesRead: number; truncated: boolean }> {
  const refs = new Map<string, string>();
  let models: string[] = [];
  try { models = symbolIndex.getCustomModels?.() ?? []; } catch { models = []; }
  const files: string[] = [];
  const seen = new Set<string>();
  const roots = await loadIndexedFileRoots();
  for (const model of models) {
    let paths: string[] = [];
    try { paths = symbolIndex.getModelFilePaths?.(model) ?? []; } catch { paths = []; }
    for (const p of paths) {
      if (!p.toLowerCase().endsWith('.xml')) continue;
      const file = resolveIndexedFilePath(p, { roots });
      const key = file.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      files.push(file);
    }
  }
  const truncated = files.length > MAX_FILES;
  let filesRead = 0;
  const toRead = files.slice(0, MAX_FILES);
  for (let i = 0; i < toRead.length; i += READ_BATCH) {
    const texts = await Promise.all(toRead.slice(i, i + READ_BATCH).map(f => fs.readFile(f, 'utf-8').catch(() => null)));
    for (const t of texts) {
      if (t === null) continue;
      filesRead++;
      collectLabelRefs(t, refs);
    }
  }
  return { refs, models, filesRead, truncated };
}

export interface LabelFileAudit {
  labelFileId: string;
  labels: number;
  languages: string[];
  missing: Array<{ language: string; ids: string[] }>;
  sameAsEnUs: Array<{ language: string; ids: string[] }>;
  emptyEnUs: string[];
  duplicateTexts: Array<{ text: string; ids: string[] }>;
  unused: string[];
}

/** The findings for one label file; refs = null skips the unused check. */
export function auditLabelFile(file: LabelFileOnDisk, refs: Map<string, string> | null): LabelFileAudit {
  const rows = [...file.rows.values()];
  const languages = file.files.map(f => f.language);
  const missing = languages.map(language => ({
    language,
    ids: rows.filter(r => (r.byLang.get(normLang(language))?.text ?? '').trim() === '').map(r => r.labelId),
  })).filter(m => m.ids.length > 0);
  const hasEnUs = languages.some(l => normLang(l) === 'en-us');
  const sameAsEnUs = !hasEnUs ? [] : languages.filter(l => !normLang(l).startsWith('en')).map(language => ({
    language,
    ids: rows.filter(r => {
      const en = (r.byLang.get('en-us')?.text ?? '').trim();
      const other = (r.byLang.get(normLang(language))?.text ?? '').trim();
      // A text without letters ("%1 - %2") reads the same in every language.
      return en !== '' && other === en && /\p{L}/u.test(en);
    }).map(r => r.labelId),
  })).filter(m => m.ids.length > 0);
  const emptyEnUs = hasEnUs ? rows.filter(r => r.byLang.has('en-us') && r.byLang.get('en-us')!.text.trim() === '').map(r => r.labelId) : [];
  const byText = new Map<string, string[]>();
  for (const r of rows) {
    const text = oneLine(r.byLang.get('en-us')?.text ?? '');
    if (!text) continue;
    const key = text.toLowerCase();
    byText.set(key, [...(byText.get(key) ?? []), r.labelId]);
  }
  const duplicateTexts = [...byText.entries()]
    .filter(([, ids]) => ids.length > 1)
    .map(([, ids]) => ({ text: oneLine(file.rows.get(ids[0])!.byLang.get('en-us')!.text), ids }))
    .sort((a, b) => b.ids.length - a.ids.length || a.text.localeCompare(b.text));
  const fileKey = file.labelFileId.toLowerCase();
  const unused = refs ? rows.filter(r => !refs.has(`${fileKey}:${r.labelId.toLowerCase()}`)).map(r => r.labelId) : [];
  return { labelFileId: file.labelFileId, labels: rows.length, languages, missing, sameAsEnUs, emptyEnUs, duplicateTexts, unused };
}

/** References to a label id of these label files that none of them defines. */
export function danglingRefs(files: LabelFileOnDisk[], refs: Map<string, string>): string[] {
  const out: string[] = [];
  for (const f of files) {
    const prefix = `${f.labelFileId.toLowerCase()}:`;
    const defined = new Set([...f.rows.keys()].map(k => k.toLowerCase()));
    for (const [ref, id] of refs) {
      if (ref.startsWith(prefix) && !defined.has(ref.slice(prefix.length))) out.push(id.startsWith('@') ? id : `@${f.labelFileId}:${id}`);
    }
  }
  return out.sort();
}

export async function auditLabelsTool(request: CallToolRequest, context: XppServerContext) {
  const args = (request.params.arguments ?? {}) as Record<string, unknown>;
  const model = typeof args.model === 'string' ? args.model.trim() : '';
  if (!model) {
    return { content: [{ type: 'text', text: '❌ labels audit needs model, e.g. labels(action="list", model="ContosoExt", params={audit:true}).' }], isError: true };
  }
  const requested = Number(args.maxResults ?? args.limit);
  const sample = Number.isFinite(requested) && requested > 0 ? Math.min(MAX_SAMPLE, Math.floor(requested)) : DEFAULT_SAMPLE;
  const checkReferences = args.references !== false;
  const ids = typeof args.labelFileId === 'string' && args.labelFileId.trim()
    ? [args.labelFileId.trim()]
    : labelFileIdsOfModel(context.symbolIndex as any, model);
  if (ids.length === 0) {
    return { content: [{ type: 'text', text: `❌ labels audit: the index holds no label file of model "${model}". ` +
      'labels(action="info") lists the label files of every model.' }], isError: true };
  }

  const files: LabelFileOnDisk[] = [];
  const errors: string[] = [];
  for (const id of ids) {
    const read = await readLabelFileOnDisk(context.symbolIndex as any, model, id);
    if ('error' in read) errors.push(read.error);
    else files.push(read);
  }
  const scan = checkReferences ? await scanCustomModelRefs(context.symbolIndex as RefSource) : null;
  const refs = scan && scan.filesRead > 0 ? scan.refs : null;

  const list = (xs: string[]) => `${xs.slice(0, sample).join(', ')}${xs.length > sample ? `, … ${xs.length - sample} more` : ''}`;
  const lines: string[] = [`# Label audit: model ${model}`, ''];
  let issues = 0;
  for (const f of files) {
    const a = auditLabelFile(f, refs);
    lines.push(`## ${a.labelFileId}: ${a.labels} label(s), languages ${a.languages.join(', ')}`);
    const before = lines.length;
    for (const m of a.missing) lines.push(`- Missing ${m.language} translation: ${m.ids.length} (${list(m.ids)})`);
    for (const m of a.sameAsEnUs) lines.push(`- ${m.language} text equal to en-US: ${m.ids.length} (${list(m.ids)})`);
    if (a.emptyEnUs.length) lines.push(`- Empty en-US text: ${a.emptyEnUs.length} (${list(a.emptyEnUs)})`);
    if (a.duplicateTexts.length) {
      lines.push(`- Same en-US text under several ids: ${a.duplicateTexts.length} group(s)`);
      for (const d of a.duplicateTexts.slice(0, sample)) lines.push(`  - "${d.text}": ${d.ids.join(', ')}`);
    }
    if (refs && a.unused.length) lines.push(`- Not referenced from any custom-model file: ${a.unused.length} (${list(a.unused)})`);
    issues += lines.length - before;
    if (lines.length === before) lines.push('- No findings.');
    lines.push('');
  }
  if (refs) {
    const dangling = danglingRefs(files, refs);
    if (dangling.length) {
      lines.push(`## References to labels these files do not define: ${dangling.length}`, list(dangling), '');
      issues++;
    }
  }
  for (const e of errors) lines.push(`⚠️ ${e}`);
  if (scan) {
    lines.push(refs
      ? `_References: ${scan.filesRead} file(s) of the custom models (${scan.models.join(', ')})${scan.truncated ? `, stopped at ${MAX_FILES}` : ''}. ` +
        'A label used only from a standard model, or whose id is built at run time, shows as not referenced._'
      : '_References not checked: the index holds no file of a custom model._');
  }
  if (issues === 0 && errors.length === 0) lines.push('', 'No findings in any label file.');
  let text = lines.join('\n');
  if (text.length > OUTPUT_BUDGET_CHARS) {
    text = `${text.slice(0, OUTPUT_BUDGET_CHARS)}\n… (audit shortened: pass labelFileId or a smaller maxResults)`;
  }
  return { content: [{ type: 'text', text }], ...(files.length === 0 ? { isError: true } : {}) };
}
