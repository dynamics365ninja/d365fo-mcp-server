/**
 * Label export and import, as XLIFF 1.2 or CSV, for the translation round trip.
 *
 *   labels(action="list",   model, labelFileId, params={export:"xliff", targetLanguage:"de", outputPath})
 *   labels(action="list",   model, labelFileId, params={export:"csv", outputPath})
 *   labels(action="update", model, labelFileId, params={importFile:"C:\\...\\ContosoExt.de.xlf", dryRun:true})
 *
 * Export reads the label file from disk in every language (labelFileDisk.ts). XLIFF holds
 * one source language (en-US) and one target language, which is what translation tools
 * take; CSV holds one column per language, with a BOM so a spreadsheet opens it as UTF-8.
 *
 * Import changes only labels the label file already has: a unit or row whose id the file
 * does not define is reported and skipped, and an empty text never clears one. Each
 * changed text is written through the normal label update (createLabelTool, one bulk call
 * per language, restricted to that language), so encoding, line endings, sorting, the
 * index and the guards on read-only and standard models are the same as a manual update.
 * dryRun=true reports what would change and writes nothing.
 */
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import { promises as fs } from 'fs';
import * as path from 'path';
import type { XppServerContext } from '../../types/context.js';
import { normLang, readLabelFileOnDisk, type LabelFileOnDisk } from './labelFileDisk.js';
import { createLabelTool } from '../write/createLabel.js';
import { SERVER_MODE, type ServerMode } from '../../server/serverMode.js';

/** Inline answers above this go to a file instead (the `labels` response cap). */
const INLINE_LIMIT_CHARS = 9_000;
const BOM = '\uFEFF';

const xmlEscape = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const xmlUnescape = (s: string) =>
  s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, '&');

function langOnDisk(file: LabelFileOnDisk, lang: string): string | undefined {
  return file.files.find(f => normLang(f.language) === normLang(lang))?.language;
}

/** XLIFF 1.2: one trans-unit per label, source en-US (or `source`), target `target`. */
export function toXliff(file: LabelFileOnDisk, source: string, target: string, ids: string[]): string {
  const units = ids.map(id => {
    const row = file.rows.get(id)!;
    const src = row.byLang.get(normLang(source));
    const tgt = row.byLang.get(normLang(target));
    const comment = src?.comment ?? tgt?.comment;
    const state = tgt && tgt.text.trim() !== '' ? 'translated' : 'needs-translation';
    return [
      `      <trans-unit id="${xmlEscape(id)}" xml:space="preserve">`,
      `        <source>${xmlEscape(src?.text ?? '')}</source>`,
      `        <target state="${state}">${xmlEscape(tgt?.text ?? '')}</target>`,
      ...(comment ? [`        <note>${xmlEscape(comment)}</note>`] : []),
      '      </trans-unit>',
    ].join('\n');
  });
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<xliff version="1.2" xmlns="urn:oasis:names:tc:xliff:document:1.2">',
    `  <file datatype="plaintext" original="${xmlEscape(file.labelFileId)}" source-language="${xmlEscape(source)}" target-language="${xmlEscape(target)}">`,
    '    <body>',
    ...units,
    '    </body>',
    '  </file>',
    '</xliff>',
    '',
  ].join('\n');
}

export interface XliffUnit { id: string; target: string }

/** Read the target language and the trans-units (id, target text) of an XLIFF 1.2 or 2.0 file. */
export function parseXliff(text: string): { targetLanguage?: string; original?: string; units: XliffUnit[] } {
  const attr = (tag: string, name: string) => new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`).exec(tag)?.[1];
  const fileTag = /<file\b[^>]*>/.exec(text)?.[0] ?? '';
  const rootTag = /<xliff\b[^>]*>/.exec(text)?.[0] ?? '';
  const targetLanguage = attr(fileTag, 'target-language') ?? attr(rootTag, 'trgLang');
  const original = attr(fileTag, 'original');
  const units: XliffUnit[] = [];
  const unitRe = /<(trans-unit|unit)\b([^>]*)>([\s\S]*?)<\/\1>/g;
  for (const m of text.matchAll(unitRe)) {
    const id = attr(m[2], 'id');
    const target = /<target\b[^>]*>([\s\S]*?)<\/target>/.exec(m[3]);
    if (!id || !target) continue;
    units.push({ id: xmlUnescape(id), target: xmlUnescape(target[1]) });
  }
  return { targetLanguage, original, units };
}

const csvCell = (s: string) => (/[",\r\n]/.test(s) || s !== s.trim() ? `"${s.replace(/"/g, '""')}"` : s);

/** CSV: labelId, comment (en-US), then one column per language. */
export function toCsv(file: LabelFileOnDisk, languages: string[], ids: string[]): string {
  const lines = [['labelId', 'comment', ...languages].map(csvCell).join(',')];
  for (const id of ids) {
    const row = file.rows.get(id)!;
    const comment = row.byLang.get('en-us')?.comment ?? [...row.byLang.values()].find(e => e.comment)?.comment ?? '';
    lines.push([id, comment, ...languages.map(l => row.byLang.get(normLang(l))?.text ?? '')].map(csvCell).join(','));
  }
  return `${BOM}${lines.join('\r\n')}\r\n`;
}

/** RFC 4180 CSV (quoted cells, doubled quotes, CRLF or LF), comma or semicolon separated. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, '');
  const firstLine = src.split(/\r?\n/, 1)[0] ?? '';
  const sep = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === sep) { row.push(cell); cell = ''; } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some(x => x !== '')) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some(x => x !== '')) rows.push(row);
  return rows;
}

const text = (t: string, isError = false) => ({ content: [{ type: 'text' as const, text: t }], ...(isError ? { isError: true } : {}) });

async function readFile(context: XppServerContext, args: Record<string, unknown>, verb: string) {
  const model = typeof args.model === 'string' ? args.model.trim() : '';
  const labelFileId = typeof args.labelFileId === 'string' ? args.labelFileId.trim() : '';
  if (!model || !labelFileId) return { error: `labels ${verb} needs model and labelFileId.` };
  return readLabelFileOnDisk(context.symbolIndex as any, model, labelFileId);
}

export async function exportLabelsTool(
  request: CallToolRequest,
  context: XppServerContext,
  mode: ServerMode = SERVER_MODE,
) {
  const args = (request.params.arguments ?? {}) as Record<string, unknown>;
  const format = String(args.export).trim().toLowerCase();
  if (format !== 'xliff' && format !== 'csv') {
    return text(`❌ labels export: export must be "xliff" or "csv" (got "${args.export}").`, true);
  }
  const file = await readFile(context, args, 'export');
  if ('error' in file) return text(`❌ ${file.error}`, true);

  let ids = [...file.rows.keys()];
  const missing = typeof args.missingLanguage === 'string' && args.missingLanguage.trim() ? normLang(args.missingLanguage) : undefined;
  const prefix = typeof args.idPrefix === 'string' ? args.idPrefix.toLowerCase() : '';
  if (prefix) ids = ids.filter(id => id.toLowerCase().startsWith(prefix));
  if (missing) ids = ids.filter(id => (file.rows.get(id)!.byLang.get(missing)?.text ?? '').trim() === '');

  let body: string;
  let what: string;
  if (format === 'xliff') {
    const target = typeof args.targetLanguage === 'string' ? args.targetLanguage.trim() : (missing ?? '');
    if (!target) {
      return text(`❌ labels export as XLIFF needs targetLanguage (languages on disk: ${file.files.map(f => f.language).join(', ')}).`, true);
    }
    const source = typeof args.sourceLanguage === 'string' && args.sourceLanguage.trim() ? args.sourceLanguage.trim() : 'en-US';
    if (!langOnDisk(file, source)) return text(`❌ labels export: the label file has no ${source} file to use as source.`, true);
    body = toXliff(file, langOnDisk(file, source)!, langOnDisk(file, target) ?? target, ids);
    what = `XLIFF 1.2, ${source} → ${target}`;
  } else {
    const wanted = Array.isArray(args.languages) ? args.languages.map(String) : undefined;
    const languages = wanted
      ? wanted.map(l => langOnDisk(file, l) ?? l)
      : file.files.map(f => f.language);
    body = toCsv(file, languages, ids);
    what = `CSV, columns labelId, comment, ${languages.join(', ')}`;
  }
  const summary = `${ids.length} of ${file.rows.size} label(s) of ${file.labelFileId} [${file.model}] (${what})`;
  const outputPath = typeof args.outputPath === 'string' ? args.outputPath.trim() : '';
  if (outputPath) {
    // `labels` is published on the shared server too, where the path would be the server's own disk.
    if (mode === 'read-only') {
      return text('❌ labels export: this server is read-only and writes no files. Leave out outputPath to get ' +
        'the export inline (narrow it with idPrefix / missingLanguage), or export on the local server.', true);
    }
    if (!path.isAbsolute(outputPath)) return text('❌ labels export: outputPath must be an absolute path.', true);
    await fs.mkdir(path.dirname(outputPath), { recursive: true });
    await fs.writeFile(outputPath, body, 'utf-8');
    return text(`✅ Exported ${summary} to ${outputPath}.\n` +
      `Import the translated file with labels(action="update", model="${file.model}", labelFileId="${file.labelFileId}", ` +
      `params={importFile:"${outputPath.replace(/\\/g, '\\\\')}", dryRun:true}).`);
  }
  if (body.length > INLINE_LIMIT_CHARS) {
    return text(`❌ labels export: ${summary} is ${body.length} characters, too long to return inline. ` +
      'Pass outputPath (an absolute file path), or narrow it with idPrefix / missingLanguage.', true);
  }
  return text(`Exported ${summary}:\n\n\`\`\`${format === 'xliff' ? 'xml' : 'csv'}\n${body.replace(/^\uFEFF/, '')}\`\`\`\n`);
}

interface Change { labelId: string; language: string; from: string; to: string }

export async function importLabelsTool(
  request: CallToolRequest,
  context: XppServerContext,
  write: typeof createLabelTool = createLabelTool,
) {
  const args = (request.params.arguments ?? {}) as Record<string, unknown>;
  const importFile = String(args.importFile ?? '').trim();
  if (!path.isAbsolute(importFile)) return text('❌ labels import: importFile must be an absolute path to a .xlf/.xliff or .csv file.', true);
  let content: string;
  try { content = await fs.readFile(importFile, 'utf-8'); } catch (e) {
    return text(`❌ labels import: cannot read ${importFile}: ${e instanceof Error ? e.message : e}`, true);
  }
  const file = await readFile(context, args, 'import');
  if ('error' in file) return text(`❌ ${file.error}`, true);
  const isCsv = /\.csv$/i.test(importFile) || (args.format === 'csv');

  // language → (labelId → text)
  const incoming = new Map<string, Map<string, string>>();
  const unknownIds = new Set<string>();
  const lineBreaks = new Set<string>();
  const put = (lang: string, id: string, value: string) => {
    if (!file.rows.has(id)) { unknownIds.add(id); return; }
    if (value.trim() === '') return; // an empty cell or target never clears a translation
    // A .label.txt holds one label per line: a real line break (a multi-line CSV cell, a
    // wrapped XLIFF target) would end the label there and turn the rest into a broken line.
    // D365FO writes a line break inside a label as the two characters \n.
    if (/[\r\n]/.test(value)) { lineBreaks.add(`${id} [${lang}]`); return; }
    const m = incoming.get(lang) ?? new Map<string, string>();
    m.set(id, value);
    incoming.set(lang, m);
  };
  if (isCsv) {
    const rows = parseCsv(content);
    const header = rows[0]?.map(h => h.trim()) ?? [];
    const idCol = header.findIndex(h => /^label ?id$/i.test(h));
    if (idCol < 0) return text('❌ labels import: the CSV has no "labelId" column in its first row.', true);
    const wanted = Array.isArray(args.languages) ? new Set(args.languages.map(l => normLang(String(l)))) : undefined;
    const langCols = header.map((h, i) => ({ h, i }))
      .filter(c => c.i !== idCol && !/^(comment|description)$/i.test(c.h) && c.h !== '')
      .filter(c => !wanted || wanted.has(normLang(c.h)));
    for (const r of rows.slice(1)) {
      const id = (r[idCol] ?? '').trim();
      if (!id) continue;
      for (const c of langCols) put(langOnDisk(file, c.h) ?? c.h, id, r[c.i] ?? '');
    }
  } else {
    const x = parseXliff(content);
    const target = (typeof args.targetLanguage === 'string' && args.targetLanguage.trim()) || x.targetLanguage;
    if (!target) return text('❌ labels import: the XLIFF names no target-language; pass targetLanguage.', true);
    if (x.original && x.original.toLowerCase() !== file.labelFileId.toLowerCase()) {
      return text(`❌ labels import: the XLIFF was exported from label file "${x.original}", not "${file.labelFileId}".`, true);
    }
    for (const u of x.units) put(langOnDisk(file, target) ?? target, u.id, u.target);
  }

  const changes: Change[] = [];
  let unchanged = 0;
  for (const [lang, m] of incoming) {
    for (const [id, to] of m) {
      const from = file.rows.get(id)!.byLang.get(normLang(lang))?.text ?? '';
      if (from === to) unchanged++;
      else changes.push({ labelId: id, language: lang, from, to });
    }
  }
  const newLanguages = [...incoming.keys()].filter(l => !langOnDisk(file, l));
  const lines = [
    `# Label import: ${path.basename(importFile)} → ${file.labelFileId} [${file.model}]`,
    '',
    `${changes.length} text(s) to change, ${unchanged} already equal` +
      (unknownIds.size ? `, ${unknownIds.size} id(s) not in the label file skipped (${[...unknownIds].slice(0, 10).join(', ')}${unknownIds.size > 10 ? ', …' : ''})` : '') + '.',
  ];
  if (lineBreaks.size) {
    lines.push(`⚠️ ${lineBreaks.size} text(s) with a line break skipped (${[...lineBreaks].slice(0, 10).join(', ')}` +
      `${lineBreaks.size > 10 ? ', …' : ''}): a label is one line; write a line break as \\n.`);
  }
  if (newLanguages.length) {
    lines.push(`⚠️ No .label.txt yet for ${newLanguages.join(', ')}: those texts are skipped. Add the language first ` +
      '(labels(action="create") with languages=[…]).');
  }
  const doable = changes.filter(c => !newLanguages.includes(c.language));
  for (const c of doable.slice(0, 30)) lines.push(`- ${c.labelId} [${c.language}]: "${c.from}" → "${c.to}"`);
  if (doable.length > 30) lines.push(`- … ${doable.length - 30} more`);

  const dryRun = args.dryRun === true || args.dryRun === 'true';
  if (dryRun || doable.length === 0) {
    lines.push('', dryRun ? 'Dry run: nothing written. Run again without dryRun to write.' : 'Nothing to write.');
    return text(lines.join('\n'));
  }

  // Write where the files were read: <packagePath>\<package>\<model>\AxLabelFile\LabelResources.
  const modelDir = path.dirname(path.dirname(file.resourcesDir));
  const packageDir = path.dirname(modelDir);
  let failed = false;
  for (const lang of new Set(doable.map(c => c.language))) {
    const entries = doable.filter(c => c.language === lang)
      .map(c => ({ labelId: c.labelId, translations: [{ language: lang, text: c.to }] }));
    const res = await write({
      method: 'tools/call',
      params: { name: 'create_label', arguments: {
        model: file.model, labelFileId: file.labelFileId, labels: entries, overwriteExisting: true, languages: [lang],
        packageName: path.basename(packageDir), packagePath: path.dirname(packageDir), addToProject: false,
      } },
    } as CallToolRequest, context);
    const reply = res?.content?.[0]?.text ?? '';
    failed ||= res?.isError === true;
    lines.push('', `## ${lang}`, reply.split('\n').slice(0, 40).join('\n'));
  }
  return text(lines.join('\n'), failed);
}
