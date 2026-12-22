/**
 * What modify checks on the file itself once the operation has run: a property the
 * write dropped, a claimed value that is not there, and a file the bridge cut off.
 */

import * as fs from 'fs/promises';
import * as path from 'path';
import type { XppSymbolIndex } from '../../metadata/symbolIndex.js';
import { normalizeD365Xml } from '../../utils/d365XmlNormalizer.js';
import { writeFileAtomic } from '../../utils/atomicFileWrite.js';
import { entityLabelNote } from './entityLabelNote.js';
import { replacementKeyNote, setsTitleField, titleFieldNoteFor } from './titleFieldNote.js';
import { readForMatching } from './ops/fileText.js';
import { claimedMarkerFor, preserveDroppedProperties, renderClaimCheck, renderPreservationNote } from './preserveMetadataElements.js';

/**
 * Put back what the write dropped without being asked to, and check that what the
 * caller asked for survived. Both halves of the 2026-08-31
 * L4-headerlines-document-slice defect looked exactly like a successful write from
 * here: the note turns that silence into an answer, the restore keeps the value.
 */
export async function guardWrittenFile(
  filePath: string, preImage: string | null, operation: string, args: Record<string, unknown>, symbolIndex?: unknown,
): Promise<string> {
  if (!preImage) return '';
  let note = '';
  try {
    let postImage = await readForMatching(filePath);
    if (!postImage) return '';
    const preserved = preserveDroppedProperties(preImage, postImage, operation, args.propertyPath as string | undefined);
    if (preserved.restored.length > 0) {
      await writeFileAtomic(filePath, normalizeD365Xml(preserved.xml));
      console.error(`[modify_d365fo_file] 🔧 restored after '${operation}': ${preserved.restored.join(', ')}`);
      note = renderPreservationNote(preserved.restored);
      postImage = preserved.xml;
    }
    note += renderClaimCheck(claimedMarkerFor(operation, args), postImage);
    const batch = args.batchAdvice as { suppressTitleFieldNote?: boolean; setsReplacementKey?: boolean } | undefined;
    if (setsTitleField(operation, args.propertyPath) && !batch?.suppressTitleFieldNote) note += await titleFieldNoteFor(postImage, symbolIndex);
    if (operation === 'modify-property' && /^label$/i.test(String(args.propertyPath ?? '').trim())) {
      note += entityLabelNote(postImage, path.basename(filePath, '.xml'), symbolIndex as XppSymbolIndex | undefined);
    }
    if (!batch?.setsReplacementKey) note += replacementKeyNote(operation, args, postImage);
  } catch (e) {
    // Advisory. A guard that turns a good write into a reported failure is a
    // worse defect than the one it guards against.
    console.error(`[modify_d365fo_file] preservation guard skipped: ${e}`);
  }
  return note;
}

/** The target as it stood before the operation, byte for byte. */
export interface OriginalFile {
  path: string;
  bytes: Buffer;
  /** What restoreCutOffFile did, for a reply that comes later. */
  outcome?: 'restored' | 'failed';
}

export async function readOriginal(filePath: string): Promise<OriginalFile | null> {
  return fs.readFile(filePath).then(b => ({ path: filePath, bytes: Buffer.from(b) }), () => null);
}

/** The closing tag a complete metadata document ends with. */
const closingTag = (text: string): string | undefined => /<\/Ax\w+>\s*$/.exec(text)?.[0].trim();

/** Gone or unreadable is not cut off: a rename or an undo moves the file on purpose. */
async function isCutOff(filePath: string, end: string): Promise<boolean> {
  const now = await fs.readFile(filePath).then(b => b.toString('utf-8'), () => null);
  return now !== null && closingTag(now) !== end;
}

/**
 * Write the original back when the operation left the file cut off. The metadata API
 * serializes straight into the target, so a value it cannot serialize throws halfway
 * and leaves everything up to that element: a table lost its fields, indexes and
 * methods to one bad TableGroup. Never throws; the outcome is noted on `original`.
 */
export async function restoreCutOffFile(original: OriginalFile | null | undefined): Promise<void> {
  const end = original && closingTag(original.bytes.toString('utf-8'));
  if (!original || !end || !(await isCutOff(original.path, end))) return;
  // Another call may be writing this very file: half of that write looks the same until it is done.
  await new Promise(resolve => setTimeout(resolve, 250));
  if (!(await isCutOff(original.path, end))) return;
  try {
    await fs.writeFile(original.path, original.bytes);
    original.outcome = 'restored';
  } catch (e) {
    original.outcome = 'failed';
    console.error(`[modify_d365fo_file] could not restore ${original.path}: ${e}`);
  }
}

/** A reply to a call that cut the file off, opened with what became of the file; any other reply as it is. */
export function reportCutOff<R extends { content: any[]; isError?: boolean }>(
  original: OriginalFile | null | undefined, endedCutOff: boolean, result: R,
): R {
  const outcome = original?.outcome;
  // Restored before the XML fallback, which then did the write: a success needs no word of it.
  if (!outcome || (!endedCutOff && !result.isError)) return result;
  const lead = outcome === 'restored'
    ? '❌ The write failed halfway and left the file cut off. The original content was put back: nothing was changed.'
    : `❌ The write failed halfway and left ${original.path} cut off, and the original could not be put back. ` +
      'Restore it from git or from the copy named below before any other edit.';
  const first = result.content[0];
  const said = first?.type === 'text' ? first.text : '';
  return { ...result, content: [{ type: 'text', text: `${lead}\n\n${said}` }], isError: true };
}

/** The last look at the target before the reply goes out. */
export async function settleCutOff<R extends { content: any[]; isError?: boolean }>(
  original: OriginalFile | null | undefined, result: R,
): Promise<R> {
  const before = original?.outcome;
  if (original) original.outcome = undefined;
  await restoreCutOffFile(original);
  const endedCutOff = original?.outcome !== undefined;
  if (original && !endedCutOff) original.outcome = before;
  return reportCutOff(original, endedCutOff, result);
}
