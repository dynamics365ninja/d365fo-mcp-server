/**
 * labels(action="create", params={externalize}) — move the hard-coded strings of one
 * object into labels.
 *
 * Finds, in one AOT XML file of a custom model:
 *   - label properties holding raw text instead of a reference (<Label>, <HelpText>,
 *     <Caption>, <Text>, <Description>, <DeveloperDocumentation>, <ToolTip>),
 *   - double-quoted literals passed to info / warning / error / checkFailed in its X++
 *     (the BP001 shape; single-quoted strings are X++'s "not to be translated" spelling
 *     and are left alone).
 *
 * DRY RUN BY DEFAULT: without dryRun=false it only reports, per text, the label it would
 * reuse (an existing label of the model with exactly that text) or create, and writes
 * nothing. With dryRun=false each text goes through resolveOrCreateLabelRef, the same
 * reuse-or-create path d365fo_file uses for raw label text, and the file is rewritten
 * with the references in place (everything else byte for byte, BOM and line endings kept).
 */
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import { promises as fs } from 'fs';
import * as path from 'path';
import type { XppServerContext } from '../../types/context.js';
import type { XppSymbolIndex } from '../../metadata/symbolIndex.js';
import { deriveLabelIdFromText, formatLabelReference } from '../../utils/labelReference.js';
import { isCustomModel } from '../../utils/modelClassifier.js';
import { readOnlyWriteRefusal } from '../../utils/metadataRoots.js';
import { findD365FileViaIndex } from '../../utils/objectFileLookup.js';
import {
  findLabelByExactText, labelIdState, pickOriginalLabelFileId, resolveOrCreateLabelRef,
} from './createLabel.js';

/** Element names whose value is a label in AOT XML. */
const LABEL_PROPERTIES = ['Label', 'HelpText', 'Caption', 'Text', 'Description', 'DeveloperDocumentation', 'ToolTip'];
const MAX_TEXT = 250;

export interface RawText {
  kind: 'property' | 'code';
  /** The property name, or the called function for code. */
  where: string;
  /** The text as a label would carry it (XML entities decoded). */
  text: string;
  /** The exact substring of the file to replace. */
  raw: string;
  /** What replaces `raw`, given the reference. */
  replace: (ref: string) => string;
}

const xmlDecode = (s: string) =>
  s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

/** Code blocks (CDATA) masked, so a property scan never reads X++ and vice versa. */
function cdataRanges(xml: string): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (const m of xml.matchAll(/<!\[CDATA\[[\s\S]*?\]\]>/g)) out.push([m.index!, m.index! + m[0].length]);
  return out;
}

/** The raw texts of one AOT XML file. Exported for tests. */
export function findRawTexts(xml: string): RawText[] {
  const found: RawText[] = [];
  const code = cdataRanges(xml);
  const inCode = (i: number) => code.some(([a, b]) => i >= a && i < b);
  const prop = new RegExp(`<(${LABEL_PROPERTIES.join('|')})>([^<]+)</\\1>`, 'g');
  for (const m of xml.matchAll(prop)) {
    if (inCode(m.index!)) continue;
    const value = xmlDecode(m[2]).trim();
    // A reference, an empty value, or a text with no letter is not a hard-coded string. Nor is
    // an SSRS expression: a report's Caption or Label of "=Labels!@SYS7399" or
    // "=Fields!CompanyId.Value" (about 1,300 in the shipped AxReport files) is code.
    if (!value || value.startsWith('@') || value.startsWith('=') || !/\p{L}/u.test(value) || value.length > MAX_TEXT) continue;
    const tag = m[1];
    found.push({ kind: 'property', where: tag, text: value, raw: m[0], replace: ref => `<${tag}>${ref}</${tag}>` });
  }
  for (const [a, b] of code) {
    const block = xml.slice(a, b);
    for (const m of block.matchAll(/(?<![.\w:])(info|warning|error|checkFailed)\s*\(\s*"((?:[^"\\\r\n])+)"/gi)) {
      const value = m[2].trim();
      if (!value || value.startsWith('@') || !/\p{L}/u.test(value) || value.length > MAX_TEXT) continue;
      // "Total: " + amount is a fragment: its label would lose the space the code relies on.
      if (value !== m[2]) continue;
      // Commented-out code is not a message anyone sees.
      const lineStart = block.lastIndexOf('\n', m.index!) + 1;
      if (block.slice(lineStart, m.index!).includes('//')) continue;
      const literal = `"${m[2]}"`;
      const call = m[0];
      found.push({
        kind: 'code', where: `${m[1]}()`, text: value, raw: call,
        replace: ref => call.replace(literal, `"${ref}"`),
      });
    }
  }
  return found;
}

const reply = (text: string, isError = false) => ({ content: [{ type: 'text' as const, text }], ...(isError ? { isError: true } : {}) });

export async function externalizeLabelsTool(request: CallToolRequest, context: XppServerContext) {
  const args = (request.params.arguments ?? {}) as Record<string, unknown>;
  const target = String(args.externalize ?? '').trim();
  const symbolIndex = context.symbolIndex as XppSymbolIndex;
  let filePath = '';
  if (path.isAbsolute(target) && /\.xml$/i.test(target)) {
    filePath = target;
  } else if (target && typeof args.objectType === 'string') {
    const hit = await findD365FileViaIndex(symbolIndex, args.objectType, target).catch(() => null);
    filePath = hit?.filePath ?? '';
  }
  if (!filePath) {
    return reply('❌ labels externalize: pass externalize = the absolute path of the object\'s AOT XML file, ' +
      'or the object name with objectType (e.g. externalize="ContosoRentTable", objectType="table").', true);
  }
  let xml: string;
  try { xml = await fs.readFile(filePath, 'utf-8'); } catch (e) {
    return reply(`❌ labels externalize: cannot read ${filePath}: ${e instanceof Error ? e.message : e}`, true);
  }
  // <root>\<Package>\<Model>\Ax<Type>\<Name>.xml
  const modelDir = path.dirname(path.dirname(filePath));
  const model = path.basename(modelDir);
  const packagePath = path.dirname(path.dirname(modelDir));
  if (!isCustomModel(model)) {
    return reply(`❌ labels externalize: ${path.basename(filePath)} is in model "${model}", which is not a custom model. ` +
      'Only objects of your own models are changed.', true);
  }
  const labelFileId = typeof args.labelFileId === 'string' && args.labelFileId.trim()
    ? args.labelFileId.trim() : pickOriginalLabelFileId(model, symbolIndex);

  const texts = findRawTexts(xml);
  const objectName = path.basename(filePath, '.xml');
  const head = `# Hard-coded strings in ${objectName} (${path.basename(path.dirname(filePath))}, model ${model})`;
  if (texts.length === 0) return reply(`${head}\n\nNone found: every label property holds a reference, and no info/warning/error/checkFailed has a raw double-quoted text.`);

  const distinct = [...new Set(texts.map(t => t.text))];
  const dryRun = !(args.dryRun === false || args.dryRun === 'false');
  const lines = [head, ''];

  if (dryRun) {
    const planned = new Set<string>();
    lines.push(`${texts.length} occurrence(s), ${distinct.length} distinct text(s). Label file: ${labelFileId}.`, '');
    for (const text of distinct) {
      const where = texts.filter(t => t.text === text).map(t => t.where).join(', ');
      const existing = findLabelByExactText(text, model, labelFileId, new Set(), symbolIndex);
      let plan: string;
      if (existing) {
        plan = `reuse ${formatLabelReference(existing.labelFileId, existing.labelId)}`;
      } else {
        const base = deriveLabelIdFromText(text);
        // The candidates resolveOrCreateLabelRef tries, in its order.
        const id = [base, `${base}Field`, `${base}2`, `${base}3`, `${base}4`]
          .find(c => c && !planned.has(c.toLowerCase()) && labelIdState(c, labelFileId, model, text, symbolIndex) !== 'taken');
        if (id) planned.add(id.toLowerCase());
        plan = id ? `create @${labelFileId}:${id}` : 'no free id: left as it is';
      }
      lines.push(`- "${text}" (${where}) → ${plan}`);
    }
    lines.push('', 'Dry run: nothing written. Run again with dryRun=false to create the labels and write the references.');
    return reply(lines.join('\n'));
  }

  const refusal = await readOnlyWriteRefusal(filePath, model).catch(() => null);
  if (refusal) return reply(`❌ ${refusal}`, true);

  const refs = new Map<string, string>();
  const notes: string[] = [];
  for (const text of distinct) {
    const res = await resolveOrCreateLabelRef(
      { text, what: `"${text.length > 40 ? `${text.slice(0, 37)}...` : text}"` },
      { model, labelFileId, packagePath, addToProject: false },
      symbolIndex,
    );
    if (res?.ref) refs.set(text, res.ref);
    if (res?.note) notes.push(`- ${res.note}`);
    else if (!res) notes.push(`- "${text}": no label id could be derived, left as it is.`);
  }
  let updated = xml;
  let replaced = 0;
  for (const t of texts) {
    const ref = refs.get(t.text);
    if (!ref) continue;
    const at = updated.indexOf(t.raw);
    if (at < 0) continue;
    updated = updated.slice(0, at) + t.replace(ref) + updated.slice(at + t.raw.length);
    replaced++;
  }
  if (replaced > 0) await fs.writeFile(filePath, updated, 'utf-8');
  lines.push(`Replaced ${replaced} of ${texts.length} occurrence(s) in ${filePath}.`, '', ...notes);
  if (replaced > 0) lines.push('', 'Build the model to compile the new labels.');
  return reply(lines.join('\n'), replaced === 0 && refs.size === 0);
}
