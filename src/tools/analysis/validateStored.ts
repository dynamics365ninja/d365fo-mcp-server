/**
 * `validate_code` objects: [...] — run the validator over objects that are already on
 * disk instead of pasted text.
 *
 * An entry is one of:
 *   - "git:<ref>"       every AOT file that differs from the ref (working tree against the
 *                       merge base, untracked files included), the same diff run_bp_check
 *                       and verify_d365fo_project use;
 *   - a file path       an AOT XML file (absolute, or relative to the workspace);
 *   - an AOT name       looked up in the symbol index and read from its file, or from the
 *                       copy the index stored when the file is not on this machine.
 *
 * Each object is checked with the codeType its root element implies. A class is checked
 * as X++: its declaration and method bodies are taken out of the XML, so the X++ rules see
 * code rather than markup.
 */

import fs from 'fs';
import path from 'path';
import { changedFilesSince, CHANGED_SINCE_PREFIX } from '../sdlc/bpChangedSince.js';
import { readIndexedXml, readXmlFile } from '../../utils/indexedXmlLookup.js';

export type StoredCodeType = 'xpp' | 'xml-table' | 'xml-form' | 'xml-any' | 'xml-report';

export interface StoredTarget {
  /** How the object is named in the answer: its name, and where it was read from. */
  label: string;
  code: string;
  codeType: StoredCodeType;
}

/** Most objects one call checks. A change set larger than this is reported, not truncated silently. */
export const MAX_STORED_OBJECTS = 50;

/** Symbol types an AOT name is looked up under, most common first. */
const LOOKUP_TYPES = [
  'class', 'table', 'form', 'view', 'query', 'map', 'edt', 'enum', 'report',
  'menu-item-display', 'menu-item-action', 'menu-item-output',
  'security-privilege', 'security-duty', 'security-role',
];

const isPathLike = (entry: string) => /[\\/]/.test(entry) || /\.xml$/i.test(entry);

/** The root element name of an AOT XML document, or ''. */
function rootElement(xml: string): string {
  const m = /<(Ax[A-Za-z]+)[\s>]/.exec(xml.replace(/^\uFEFF?\s*<\?xml[^>]*\?>/, ''));
  return m?.[1] ?? '';
}

/** The X++ of a class: its declaration and method sources, in file order. */
export function classSource(xml: string): string {
  const parts: string[] = [];
  const re = /<(Declaration|Source)>\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*<\/\1>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) parts.push(m[2].trim());
  return parts.join('\n\n');
}

/** What to check, and as which codeType, for one AOT document. */
export function targetFor(label: string, xml: string): StoredTarget {
  const root = rootElement(xml);
  switch (root) {
    case 'AxClass':
      return { label, code: classSource(xml), codeType: 'xpp' };
    case 'AxTable':
    case 'AxTableExtension':
      return { label, code: xml, codeType: 'xml-table' };
    case 'AxForm':
    case 'AxFormExtension':
      return { label, code: xml, codeType: 'xml-form' };
    case 'AxReport':
      return { label, code: xml, codeType: 'xml-report' };
    default:
      return { label, code: xml, codeType: 'xml-any' };
  }
}

/** An AOT file of a model folder: `.../Ax<Kind>/<Name>.xml`. */
function isAotFile(file: string): boolean {
  const parts = file.split(/[\\/]+/);
  return /\.xml$/i.test(parts.at(-1) ?? '') && /^Ax[A-Za-z]+$/.test(parts.at(-2) ?? '');
}

export interface ResolveOptions {
  /** The symbol index database, for AOT names. */
  db?: unknown;
  /** Directories to look for a git work tree in, first match wins. */
  gitCandidates: Array<string | null | undefined>;
  /** Directory a relative file path is read against. */
  baseDir?: string;
}

/**
 * The objects the entries name, read and typed. `notes` says what could not be read or was
 * left out; `error` is set only when nothing can be checked at all because of a bad entry.
 */
export async function resolveStoredTargets(
  entries: string[],
  opts: ResolveOptions,
): Promise<{ targets: StoredTarget[]; notes: string[]; error?: string }> {
  const targets: StoredTarget[] = [];
  const notes: string[] = [];
  const seen = new Set<string>();
  let skipped = 0;
  const add = (t: StoredTarget, key: string) => {
    const k = key.toLowerCase();
    if (seen.has(k)) return;
    seen.add(k);
    if (targets.length >= MAX_STORED_OBJECTS) { skipped++; return; }
    targets.push(t);
  };

  for (const raw of entries) {
    const entry = String(raw ?? '').trim();
    if (!entry) continue;

    if (entry.toLowerCase().startsWith(CHANGED_SINCE_PREFIX)) {
      const ref = entry.slice(CHANGED_SINCE_PREFIX.length).trim();
      const found = await changedFilesSince(ref, opts.gitCandidates);
      if ('error' in found) return { targets, notes, error: `Cannot check "${entry}": ${found.error}` };
      const files = found.files.filter(isAotFile);
      if (files.length === 0) notes.push(`No AOT object differs from ${ref}.`);
      for (const file of files) {
        const xml = await readXmlFile(file);
        if (xml === null) { notes.push(`${path.relative(found.repo, file)}: could not be read.`); continue; }
        add(targetFor(`${path.basename(file, '.xml')} (${path.relative(found.repo, file)})`, xml), file);
      }
      continue;
    }

    if (isPathLike(entry)) {
      const file = path.isAbsolute(entry) ? entry : path.resolve(opts.baseDir ?? process.cwd(), entry);
      // Only AOT files are read. Any other path would make validate_code a reader of every file
      // the server can open, and it is published in read-only (remote) mode too.
      if (!isAotFile(file)) { notes.push(`${entry}: not an AOT file (<Model>/Ax<Kind>/<Name>.xml), not read.`); continue; }
      const xml = fs.existsSync(file) ? await readXmlFile(file) : null;
      if (xml === null) { notes.push(`${entry}: no readable file there.`); continue; }
      add(targetFor(`${path.basename(file, '.xml')} (${entry})`, xml), file);
      continue;
    }

    const found = opts.db ? await readIndexedXml(opts.db, entry, LOOKUP_TYPES) : null;
    if (!found) {
      notes.push(`${entry}: not found in the symbol index. Pass its file path instead.`);
      continue;
    }
    const where = found.source === 'stored' ? 'copy stored in the index' : (found.ref.localPath ?? 'index');
    add(targetFor(`${found.ref.name} (${where})`, found.xml), `${found.ref.name}`);
  }

  if (skipped > 0) {
    notes.push(`${skipped} more object(s) were not checked: one call checks at most ${MAX_STORED_OBJECTS}. ` +
      `Pass them in a second call.`);
  }
  return { targets, notes };
}
