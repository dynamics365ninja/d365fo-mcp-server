/**
 * System enums: enums X++ uses without an AxEnum file in any package, such as SelectionField or
 * FormViewOption.
 *
 * Their AxEnum files are embedded in one of the platform's DLLs, so the index takes them from there,
 * for the installed platform version. They get into the index in the same two ways as an object:
 *
 *   full build:  extract-metadata writes them to a JSON file, build-database loads that file
 *   incremental: the start-up pass compares the DLL with the one last read, and reads it again when
 *                it changed (a platform update) or was never read (an older index)
 *
 * Both store through `storeSystemEnums`. A server without the DLL (Azure) uses what the build stored,
 * and with nothing stored the built-in lists in knowledge/.
 */

import * as fs from 'fs';
import * as path from 'path';
import { enumValueNamesFromXml } from './enumValueXml.js';
import type { XppSymbolIndex } from './symbolIndex.js';
import { getKernelEnum } from '../knowledge/kernelEnums.js';
import { getFallbackSystemEnum } from '../knowledge/systemEnumFallback.js';

type Db = XppSymbolIndex['db'];
/** What a lookup needs, so that the readers' narrower database types fit too. */
interface ReadableDb {
  prepare(sql: string): { get(...params: unknown[]): unknown };
}

const DLL = 'Microsoft.Dynamics.AX.Metadata.dll';
const OPEN_TAG = '<AxEnum';
/** The X++ primitive type, which the platform describes as an enum. */
const NOT_ENUMS = new Set(['boolean']);
/** Part of the fingerprint: raise it when a release reads or stores the enums differently than the one before. */
const FORMAT = 1;
const SOURCE_META = 'system_enums_source';
/** Inside a Microsoft model's folder, so that the blob upload and download carry it along. */
const EXTRACTED_FILE = ['ApplicationPlatform', 'system-enums.json'];

export interface SystemEnum {
  name: string;
  values: string[];
}

export interface SystemEnumSet {
  /** Identifies the DLL the enums came from. */
  source: string;
  enums: SystemEnum[];
}

/** Size and date of the DLL, or null when it is not there. */
function sourceOf(packagesRoot: string): string | null {
  try {
    const stat = fs.statSync(path.join(packagesRoot, 'bin', DLL));
    return `v${FORMAT}|${DLL}:${stat.size}:${stat.mtimeMs}`;
  } catch {
    return null;
  }
}

/**
 * The AxEnum files embedded in the DLL. They are stored as plain text, so no .NET is needed to find them.
 *
 * All of them or an error: the stored enums switch the built-in list off, so with a part of them the
 * others would be reported as unknown.
 */
function readEnums(packagesRoot: string): SystemEnum[] {
  const dll = fs.readFileSync(path.join(packagesRoot, 'bin', DLL));
  const enums: SystemEnum[] = [];
  let found = 0;
  for (let start = dll.indexOf(OPEN_TAG); start >= 0; start = dll.indexOf(OPEN_TAG, start + OPEN_TAG.length)) {
    // Not AxEnumValue or AxEnumExtension.
    if (!/^[\s>]/.test(dll.toString('latin1', start + OPEN_TAG.length, start + OPEN_TAG.length + 1))) continue;
    found++;
    const e = parseEnum(dll.toString('utf8', start, Math.max(start, dll.indexOf('</AxEnum>', start))));
    if (!e) throw new Error(`cannot read AxEnum file ${found} in ${DLL}`);
    if (!NOT_ENUMS.has(e.name.toLowerCase())) enums.push(e);
  }
  if (enums.length === 0) throw new Error(`no AxEnum files in ${DLL}`);
  return enums;
}

/** One AxEnum file without its closing tag, or null when a name or a value is missing. */
function parseEnum(xml: string): SystemEnum | null {
  const [head, ...blocks] = xml.split(/<AxEnumValue\b/);
  const name = /<Name>\s*([^<\s]+)\s*<\/Name>/.exec(head)?.[1];
  const values = enumValueNamesFromXml(xml);
  // A second file inside this one: the first has no closing tag.
  const closed = !/<AxEnum[\s>]/.test(xml.slice(OPEN_TAG.length));
  return name && closed && values.length > 0 && values.length === blocks.length ? { name, values } : null;
}

/** The first root that holds the DLL, and the fingerprint of that DLL. */
function findSource(packagesRoots: string[]): { root: string; source: string } | null {
  for (const root of packagesRoots) {
    const source = sourceOf(root);
    if (source) return { root, source };
  }
  return null;
}

/** Replace the stored enums. The one place that writes them. */
export function storeSystemEnums(db: Db, set: SystemEnumSet): void {
  db.transaction(() => {
    db.prepare('DELETE FROM system_enums').run();
    const insert = db.prepare('INSERT OR REPLACE INTO system_enums (name, value_names) VALUES (?, ?)');
    for (const e of set.enums) insert.run(e.name, JSON.stringify(e.values));
    db.prepare('INSERT OR REPLACE INTO _index_meta (key, value) VALUES (?, ?)').run(SOURCE_META, set.source);
  })();
}

/** Incremental: read the DLL when it is not the one last read. Returns the number of enums stored, or null. */
export function refreshSystemEnums(db: Db, packagesRoots: string[]): number | null {
  const found = findSource(packagesRoots);
  if (!found) return null;
  const stored = db.prepare('SELECT value FROM _index_meta WHERE key = ?').get(SOURCE_META) as
    | { value: string }
    | undefined;
  if (stored?.value === found.source) return null;
  const enums = readEnums(found.root);
  storeSystemEnums(db, { source: found.source, enums });
  return enums.length;
}

/** Where a full build keeps the enums between its two halves. The orphan sweep must leave this file alone. */
export function extractedSystemEnumsFile(metadataPath: string): string {
  return path.join(metadataPath, ...EXTRACTED_FILE);
}

/** Full build, first half: write the enums next to the extracted metadata. Returns their number, or null. */
export function extractSystemEnums(packagesRoots: string[], metadataPath: string): number | null {
  const found = findSource(packagesRoots);
  if (!found) return null;
  const set: SystemEnumSet = { source: found.source, enums: readEnums(found.root) };
  const file = extractedSystemEnumsFile(metadataPath);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(set, null, 2));
  return set.enums.length;
}

/** Full build, second half: load what `extractSystemEnums` wrote. Null when there is no such file. */
export function loadExtractedSystemEnums(db: Db, metadataPath: string): number | null {
  const file = extractedSystemEnumsFile(metadataPath);
  if (!fs.existsSync(file)) return null;
  const set = JSON.parse(fs.readFileSync(file, 'utf-8')) as SystemEnumSet;
  storeSystemEnums(db, set);
  return set.enums.length;
}

export interface FoundSystemEnum extends SystemEnum {
  /** The values are those of the installed platform version. False: from a built-in list, so one may be missing. */
  installed: boolean;
}

/**
 * The system enum of this name (any case), or null. The index answers when it holds the platform's
 * enums; without them the built-in lists do.
 */
export function findSystemEnum(db: ReadableDb, name: string): FoundSystemEnum | null {
  let hasEnums = false;
  try {
    const row = db.prepare('SELECT name, value_names FROM system_enums WHERE name = ?').get(name.trim()) as
      | { name: string; value_names: string }
      | undefined;
    if (row) return { name: row.name, values: JSON.parse(row.value_names) as string[], installed: true };
    hasEnums = db.prepare('SELECT 1 FROM system_enums LIMIT 1').get() !== undefined;
  } catch {
    // No such table: an older index that this server could not upgrade.
  }
  const builtIn = (hasEnums ? undefined : getFallbackSystemEnum(name)) ?? getKernelEnum(name);
  return builtIn ? { name: builtIn.name, values: builtIn.values ?? [], installed: false } : null;
}
