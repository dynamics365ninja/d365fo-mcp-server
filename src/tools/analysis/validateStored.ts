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
 *                       copy the index stored when the file is not on this machine. A
 *                       table and its form often share a name: `{ objectType, objectName }`
 *                       says which one, and a shared name without a type is not checked.
 *
 * Each object is checked with the codeType its root element implies. A class is checked
 * as X++: its declaration and method bodies are taken out of the XML, so the X++ rules see
 * code rather than markup.
 */

import fs from 'fs';
import path from 'path';
import { changedFilesSince, CHANGED_SINCE_PREFIX } from '../sdlc/bpChangedSince.js';
import { indexTypeForSpelling } from '../sdlc/bpElementTypes.js';
import { normalizeTargets, type RequestedTarget } from '../sdlc/requestedTargets.js';
import { readIndexedXml, readXmlFile, symbolTypesFor } from '../../utils/indexedXmlLookup.js';
import { lookupSymbolsNocase, type DbLike } from '../../utils/symbolLookup.js';

export type StoredCodeType = 'xpp' | 'xml-table' | 'xml-form' | 'xml-any' | 'xml-report';

export interface StoredTarget {
  /** How the object is named in the answer: its name, and where it was read from. */
  label: string;
  code: string;
  codeType: StoredCodeType;
}

/** Most objects one call checks. A change set larger than this is reported, not truncated silently. */
export const MAX_STORED_OBJECTS = 50;

/** Symbol types an AOT name without a type is looked up under, most common first. */
const LOOKUP_TYPES = [
  'class', 'table', 'form', 'view', 'query', 'map', 'edt', 'enum', 'report',
  'menu-item-display', 'menu-item-action', 'menu-item-output',
  'security-privilege', 'security-duty', 'security-role', 'security-policy',
  'data-entity', 'service', 'service-group', 'menu', 'macro', 'configuration-key', 'tile', 'kpi',
  'table-extension', 'form-extension', 'enum-extension', 'edt-extension', 'data-entity-extension',
  'view-extension', 'query-extension', 'menu-extension', 'menu-item-display-extension',
  'menu-item-action-extension', 'menu-item-output-extension', 'security-duty-extension', 'security-role-extension',
];

/** The given symbol types that have an object with this name, in the given order. */
function typesOfName(db: unknown, name: string, types: string[]): string[] {
  try {
    const hits = lookupSymbolsNocase(db as DbLike, name, { types, limit: 50 });
    return types.filter(type => hits.some(h => h.type === type));
  } catch {
    return []; // DB unavailable
  }
}

/** The one index type an AOT name means, or why there is none: unknown, another type, or shared. */
function typeOfEntry({ name, type }: RequestedTarget, db: unknown): { type: string } | { type?: undefined; problem: string } {
  const asked = type ? symbolTypesFor(indexTypeForSpelling(type) ?? type.toLowerCase()) : LOOKUP_TYPES;
  const found = db ? typesOfName(db, name, asked) : [];
  if (found.length === 1) return { type: found[0] };
  if (found.length > 1) {
    return {
      problem: `The name is ambiguous, the index has it as ${found.join(', ')}. ` +
        `Say which one, e.g. { "objectType": "${found[0]}", "objectName": "${name}" }.`,
    };
  }
  const others = db && type ? typesOfName(db, name, LOOKUP_TYPES) : [];
  return {
    problem: others.length > 0
      ? `The index has no ${type} with this name, it has it as ${others.join(', ')}.`
      : `Not found in the symbol index${type ? ` as ${type}` : ''}. Pass its file path instead.`,
  };
}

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
 * left out, `unchecked` counts what was asked for and not checked; `error` is set only when
 * nothing can be checked at all because of a bad entry.
 */
export async function resolveStoredTargets(
  entries: unknown[],
  opts: ResolveOptions,
): Promise<{ targets: StoredTarget[]; notes: string[]; unchecked: number; error?: string }> {
  const targets: StoredTarget[] = [];
  const notes = new Set<string>();
  const missed = new Set<string>();
  const seen = new Set<string>();
  let skipped = 0;
  const result = () => ({ targets, notes: [...notes], unchecked: missed.size + skipped });
  const miss = (note: string) => { missed.add(note); notes.add(note); };
  const add = (t: StoredTarget, key: string) => {
    const k = key.toLowerCase();
    if (seen.has(k)) return;
    seen.add(k);
    if (targets.length >= MAX_STORED_OBJECTS) { skipped++; return; }
    targets.push(t);
  };

  for (const raw of entries) {
    const [requested] = normalizeTargets({ objects: [raw] });
    if (!requested) {
      miss(`${JSON.stringify(raw)?.slice(0, 100)}: NOT CHECKED. An entry is a name, a file path, "git:<ref>" ` +
        `or { "objectType": "table", "objectName": "CustTable" }.`);
      continue;
    }
    const entry = requested.name;
    if (entry.toLowerCase().startsWith(CHANGED_SINCE_PREFIX)) {
      const ref = entry.slice(CHANGED_SINCE_PREFIX.length).trim();
      const found = await changedFilesSince(ref, opts.gitCandidates);
      if ('error' in found) return { ...result(), error: `Cannot check "${entry}": ${found.error}` };
      const files = found.files.filter(isAotFile);
      if (files.length === 0) notes.add(`No AOT object differs from ${ref}.`);
      for (const file of files) {
        const xml = await readXmlFile(file);
        if (xml === null) { miss(`${path.relative(found.repo, file)}: could not be read.`); continue; }
        add(targetFor(`${path.basename(file, '.xml')} (${path.relative(found.repo, file)})`, xml), path.resolve(file));
      }
      continue;
    }

    if (isPathLike(entry)) {
      const file = path.isAbsolute(entry) ? entry : path.resolve(opts.baseDir ?? process.cwd(), entry);
      // Only AOT files are read. Any other path would make validate_code a reader of every file
      // the server can open, and it is published in read-only (remote) mode too.
      if (!isAotFile(file)) { miss(`${entry}: not an AOT file (<Model>/Ax<Kind>/<Name>.xml), not read.`); continue; }
      const xml = fs.existsSync(file) ? await readXmlFile(file) : null;
      if (xml === null) { miss(`${entry}: no readable file there.`); continue; }
      add(targetFor(`${path.basename(file, '.xml')} (${entry})`, xml), path.resolve(file));
      continue;
    }

    const resolved = typeOfEntry(requested, opts.db);
    if (resolved.type === undefined) { miss(`${entry}: NOT CHECKED. ${resolved.problem}`); continue; }
    const { type } = resolved;
    const found = await readIndexedXml(opts.db, entry, [type]);
    if (!found) {
      miss(`${entry}: NOT CHECKED. The index has it as ${type}, but its XML could not be read. Pass its file path instead.`);
      continue;
    }
    const file = found.source === 'file' ? found.ref.localPath : null;
    add(targetFor(`${found.ref.name} (${file ?? `${type}, copy stored in the index`})`, found.xml),
      file ? path.resolve(file) : `${type}:${found.ref.name}`);
  }

  if (skipped > 0) {
    notes.add(`${skipped} more object(s) were not checked: one call checks at most ${MAX_STORED_OBJECTS}. ` +
      `Pass them in a second call.`);
  }
  return result();
}
