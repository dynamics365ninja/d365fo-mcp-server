/**
 * Accounts for every key of a create's `properties`: written, or named in the reply as not.
 *
 * The writers read the keys they know and said nothing about the rest, so a create
 * answered "Created" for a query's allowCrossCompany, a role's description, a map's
 * tableGroup and any misspelled name (H-051). Some types had a list of known keys, which
 * is a second copy of what the builder does. This asks the builder itself: it runs on a
 * record that notes which keys were read. A key nobody read cannot have shaped the file.
 * What another writer put there (the bridge, the tags, the BP defaults) is seen in the file.
 */

import { XmlTemplateGenerator } from '../xml/xmlTemplateGenerator.js';
import { rootScalarName } from '../xml/rootScalarWrite.js';
import { unappliedFormProperties } from '../xml/formXml.js';
import { scalarProperty } from '../xml/metamodelScalars.js';
import { scanXmlLeaves } from '../../utils/xmlScan.js';
import { escapeXml } from '../../utils/xmlEscape.js';
import { isOmittedDefault, rootElementOf } from './serializerOmittedDefaults.js';

type Rec = Record<string, unknown>;

/** What wrote the file: create's writers, the caller's own xmlContent, or the template alone (action="generate"). */
export type KeySource = 'create' | 'xmlContent' | 'generate';

/** Keys a step before the writers takes: they decide the name or the target, and never land as such. */
const CONSUMED_EARLIER: Record<string, readonly string[]> = {
  '*': ['modelname'],
  'class-extension': ['baseclass', 'baseobjecttype'],
  'data-entity': ['sourcecode'],
  // The SKILL.md text (or its path) goes to its own file; the element holds only the path it was written to.
  skill: ['instructions', 'instructionsfile'],
};

const CLASS_HEADER_KEYS = new Set(['extends', 'implements', 'isfinal', 'isabstract']);

/** Text properties stored as an element of the same name; metamodelScalars.ts lists no free text. */
const TEXT_ELEMENTS = new Set(['label', 'helptext', 'title', 'description', 'developerdocumentation', 'configurationkey', 'countryregioncodes', 'formref']);

const GRANT_KEYS = new Set(['accesslevel', 'objecttype']);

const isBlank = (v: unknown): boolean =>
  v === undefined || v === null || v === '' || (typeof v === 'object' && Object.keys(v).length === 0);

const escapeRe = (v: string): string => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** One entry of a list in `properties`, with the keys of it the builder read. */
interface EntryRead { list: string; entry: Rec; read: Set<string> }

const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);

/** `value`, with every entry of a list in it noting which of its keys are read. */
function watchEntries(value: unknown, list: string, entries: EntryRead[]): unknown {
  if (!Array.isArray(value)) return value;
  return value.map(entry => {
    if (!isRec(entry)) return entry;
    const seen: EntryRead = { list, entry, read: new Set() };
    entries.push(seen);
    const inner = new Map<string, unknown>();
    return new Proxy(entry, {
      get: (target, key) => {
        if (typeof key !== 'string') return Reflect.get(target, key);
        seen.read.add(key);
        if (!inner.has(key)) inner.set(key, watchEntries(target[key], `${list} '${entryName(entry)}': ${key}`, entries));
        return inner.get(key);
      },
    });
  });
}

const entryName = (entry: Rec): string =>
  String(entry.name ?? entry.field ?? entry.dataField ?? entry.elementName ?? entry.mapField ?? entry.method ?? entry.service ?? '');

/**
 * The keys of `properties` the template builder of `objectType` reads. All of them when it
 * cannot run: then only a property the file would have to show is reported.
 */
function keysRead(objectType: string, objectName: string, properties: Rec): { read: Set<string>; entries: EntryRead[] } {
  const read = new Set<string>();
  const entries: EntryRead[] = [];
  const note = (key: string | symbol): void => { if (typeof key === 'string') read.add(key); };
  // sourceCode is left out, in both places: a JSON one (table) or an entity's X++ is merged by
  // copying `properties`, which would read every key.
  const watched = new Proxy({ ...properties, sourceCode: undefined } as Rec, {
    get: (target, key) => {
      note(key);
      return typeof key === 'string' ? watchEntries(target[key], key, entries) : Reflect.get(target, key);
    },
    has: (target, key) => { note(key); return Reflect.has(target, key); },
  });
  try {
    XmlTemplateGenerator.generate(objectType, objectName, undefined, watched);
    return { read, entries };
  } catch {
    return { read: new Set(Object.keys(properties)), entries: [] };
  }
}

/** A class keeps these in its X++ header, the only place the platform reads them from. */
function inClassHeader(xml: string, key: string, value: unknown): boolean | undefined {
  const header = /<Declaration><!\[CDATA\[([\s\S]*?)\]\]>/.exec(xml)?.[1]
    .replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, ' ')
    .match(/[^;{}\]]*\b(?:class|interface)\s[^{]*/i)?.[0] ?? '';
  const wanted = /^(true|yes|1)$/i.test(String(value));
  switch (key) {
    case 'isfinal': return /\bfinal\b/i.test(header) === wanted;
    case 'isabstract': return /\babstract\b/i.test(header) === wanted;
    case 'extends': return new RegExp(`\\bextends\\s+${escapeRe(String(value).trim())}\\b`, 'i').test(header);
    case 'implements': {
      const list = /\bimplements\s+([\s\S]*)$/i.exec(header)?.[1].toLowerCase().split(',').map(i => i.trim()) ?? [];
      return (Array.isArray(value) ? value : String(value).split(',')).every(i => list.includes(String(i).trim().toLowerCase()));
    }
    default: return undefined;
  }
}

const spelling = (v: unknown): string => {
  const text = String(v).trim().toLowerCase();
  return text === 'true' ? 'yes' : text === 'false' ? 'no' : text;
};

/** Whether the finished file holds this key: a scalar with its value, a list or an object with content. */
function inFile(xml: string, root: string | null, key: string, value: unknown): boolean {
  const lower = (rootScalarName(root, key) ?? key).toLowerCase();
  const leaf = scanXmlLeaves(xml).find(l => l.depth === 1 && l.name.toLowerCase() === lower);
  const composite = typeof value === 'object' || lower === 'subscriberaccesslevel';
  if (leaf) return composite ? leaf.text.trim() !== '' : spelling(leaf.text) === spelling(escapeXml(value));
  const name = escapeRe(key);
  if (composite && new RegExp(`<${name}(?:\\s[^>]*[^/])?>\\s*<(?!/)`, 'i').test(xml)) return true;
  // "None" is stored as no element at all.
  if (lower === 'subscriberaccesslevel' && spelling(value) === 'none') return true;
  // An extension stores a change to its base as a name/value pair.
  if (root?.endsWith('Extension') && new RegExp(`<Name>${name}</Name>\\s*<Value>`, 'i').test(xml)) return true;
  return isOmittedDefault(root, key, String(value));
}

/**
 * The keys of `properties` that `xml` (the finished file) shows no effect of.
 * `asked` is what the caller passed: a key the server added is not reported. Under
 * xmlContent no builder ran, so only the file speaks.
 */
export function unwrittenCreateKeys(input: {
  objectType: string; objectName: string; properties: unknown; asked: unknown; xml: string; source?: KeySource;
}): string[] {
  const { objectType, objectName, source = 'create' } = input;
  if (!input.properties || typeof input.properties !== 'object' || Array.isArray(input.properties)) return [];
  const properties = input.properties as Rec;
  const asked = new Set(Object.keys((input.asked ?? {}) as Rec).map(k => k.toLowerCase()));
  const consumed = new Set([...CONSUMED_EARLIER['*'], ...(CONSUMED_EARLIER[objectType] ?? [])]);
  const xml = input.xml.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const given = Object.entries(properties).filter(([key, value]) =>
    !isBlank(value) && !consumed.has(key.toLowerCase()) && asked.has(key.toLowerCase())).map(([key]) => key);
  // A form's keys go through the pattern engine, which has its own account of them.
  if (objectType === 'form' && source !== 'xmlContent') {
    const unapplied = new Set(unappliedFormProperties(properties, xml));
    return given.filter(key => unapplied.has(key));
  }

  const read = source === 'xmlContent' ? new Set<string>() : keysRead(objectType, objectName, properties).read;
  const root = rootElementOf(xml);
  return given.filter(key => {
    const lower = key.toLowerCase();
    const value = properties[key];
    // The same name again, with or without the model's prefix, asks for nothing more.
    if (lower === 'name' && objectName.toLowerCase().includes(String(value).toLowerCase())) return false;
    // The base of an extension is the first half of its name, whatever key it was passed under.
    if (objectType.endsWith('-extension') && String(value).toLowerCase() === objectName.split('.')[0].toLowerCase()) return false;
    const header = root === 'AxClass' ? inClassHeader(xml, lower, value) : undefined;
    if (header !== undefined) return !header;
    // A grant with nothing to grant on.
    if (objectType === 'security-privilege' && GRANT_KEYS.has(lower)) return ['targetObject', 'dataEntity', 'entryPoints'].every(k => isBlank(properties[k]));
    if (inFile(xml, root, key, value)) return false;
    if (!read.has(key)) return true;
    // Read and yet not there: certain only for a property that is an element of its own name,
    // and not there at all (another value is the read-back's to report).
    const present = scanXmlLeaves(xml).some(l => l.depth === 1 && l.name.toLowerCase() === lower);
    // A query's label is its <Title>.
    const ownText = root !== 'AxClass' && TEXT_ELEMENTS.has(lower) && !(objectType === 'query' && lower === 'label');
    return !present && (scalarProperty(root, key) !== undefined || ownText);
  });
}

/** Two spellings of one thing: the second, with the same value, is not lost. */
const ENTRY_ALIASES = [
  ['edt', 'extendedDataType', 'fieldType'], ['type', 'baseType', 'fieldBaseType'], ['enumType', 'fieldEnumType'],
  ['name', 'fieldName'], ['elementName', 'element'], ['defaultAggregate', 'aggregateFunction'],
];

/** Their entries are compared with the file by createNestedValues.ts, for both writers. */
const ENTRIES_CHECKED_ELSEWHERE = new Set(['table', 'table-extension', 'enum', 'enum-extension']);

/**
 * The keys inside list entries that no builder read, as `fields 'A', 'B': label`. Every type
 * here is written by the template alone, so what it did not read is not in the file.
 */
export function unreadEntryKeys(objectType: string, objectName: string, properties: unknown): string[] {
  if (ENTRIES_CHECKED_ELSEWHERE.has(objectType) || !isRec(properties)) return [];
  // Nothing to ask, and building a form again takes a third of a second.
  if (!Object.values(properties).some(v => Array.isArray(v) && v.some(isRec))) return [];
  const groups = new Map<string, { list: string; keys: string; names: string[] }>();
  // A list read twice is watched twice: a key read in either pass was read.
  const readOf = new Map<Rec, { list: string; read: Set<string> }>();
  for (const { list, entry, read } of keysRead(objectType, objectName, properties).entries) {
    const seen = readOf.get(entry);
    if (seen) for (const key of read) seen.read.add(key);
    else readOf.set(entry, { list, read: new Set(read) });
  }
  for (const [entry, { list, read }] of readOf) {
    const repeats = (key: string): boolean => ENTRY_ALIASES.some(names => names.includes(key) &&
      names.some(n => n !== key && read.has(n) && !isBlank(entry[n]) && spelling(entry[n]) === spelling(entry[key])));
    const keys = Object.keys(entry).filter(k => !read.has(k) && !isBlank(entry[k]) && !repeats(k)).join(', ');
    if (read.size === 0 || !keys) continue; // a list nobody read is reported as a whole
    const id = `${list}|${keys}`;
    const group = groups.get(id) ?? { list, keys, names: [] };
    group.names.push(`'${entryName(entry)}'`);
    groups.set(id, group);
  }
  return [...groups.values()].map(({ list, keys, names }) =>
    `${list} ${names.slice(0, 5).join(', ')}${names.length > 5 ? ` and ${names.length - 5} more` : ''}: ${keys}`);
}

/** The reply lines for them. */
export function unreadEntryKeysNote(lines: readonly string[]): string {
  return lines.length ? `\n⚠️ NOT written, the create does not read it:\n${lines.map(l => `   • ${l}`).join('\n')}` : '';
}

/** The keys other notes of the reply already report: their lists and "key=value" lines, not their prose. */
function keysReported(said: string): Set<string> {
  const keys = new Set<string>();
  for (const line of said.split('\n')) {
    const list = /(?:NOT (?:applied|written) — [^:]*|Not applied|Ignored unsupported form properties): ([\w, ]+)/.exec(line)?.[1];
    const named = list?.split(',') ?? [/^\s*(?:\u2022|\u26A0\uFE0F) (\w+)=/.exec(line)?.[1] ?? ''];
    for (const key of named) keys.add(key.trim().toLowerCase());
  }
  return keys;
}

/** The reply lines for them, without the ones `said` (the rest of the reply) already reports. */
export function unwrittenKeysNote(objectType: string, keys: readonly string[], said: string, source: KeySource = 'create'): string {
  const reported = keysReported(said);
  const left = keys.filter(k => !reported.has(k.toLowerCase()));
  if (left.length === 0) return '';
  if (source === 'xmlContent') {
    return `\n⚠️ Ignored properties: ${left.join(', ')}. xmlContent is written as given and \`properties\` does not change it. ` +
      'Put them in the XML.';
  }
  const isClass = /^class(-extension)?$/.test(objectType);
  const header = isClass ? left.filter(k => CLASS_HEADER_KEYS.has(k.toLowerCase())) : [];
  const grant = objectType === 'security-privilege' ? left.filter(k => GRANT_KEYS.has(k.toLowerCase())) : [];
  const rest = left.filter(k => !header.includes(k) && !grant.includes(k));
  let note = '';
  if (grant.length) {
    note += `\n⚠️ Nothing is granted: ${grant.join(' and ')} has no effect without targetObject or dataEntity. ` +
      'Pass one of them, or use operation="add-entry-point".';
  }
  if (header.length) {
    note += `\n⚠️ NOT in the class header: ${header.join(', ')}. ` +
      'The compiler reads extends, implements, final and abstract from the X++ in sourceCode only: declare them there.';
  }
  if (rest.length) {
    note += `\n⚠️ NOT in the file: ${rest.join(', ')}. ` + (source === 'generate'
      ? 'This XML is the template alone; action="create" also applies tags and BP defaults, and names what it cannot write.'
      : `The ${objectType} create does not write them. Check the spelling, then try action="modify": it sets some of them and refuses the rest.`);
  }
  if (rest.some(k => k.toLowerCase() === 'sourcecode')) note += ' Pass sourceCode beside `properties`, not inside it.';
  return note;
}
