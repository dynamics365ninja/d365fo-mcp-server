/**
 * Index-backed lookup for the DataMethod rule (tools/xml/formDataMethods.ts), and the gate the
 * form writers, validate_code, object_patterns and the build run it through.
 *
 * Where the method lives comes from the symbol index (table/class methods, extension_metadata),
 * and the two things the index does not hold from the AOT XML: a table's <Extends> and
 * <Mappings>, and which kind of object a class's [ExtensionOf] names — extension_metadata keeps
 * only the base NAME, and a form and its table often share one (CustTable), so a formStr
 * extension of the form must not count as an extension of the table.
 */
import * as fs from 'node:fs/promises';
import { writeFileAtomic } from '../../utils/atomicFileWrite.js';
import { findBaseObjectXml } from '../../utils/baseObjectXml.js';
import { parseNodes, firstChild, textValueOf, type XmlNode } from '../../utils/xmlNodeTree.js';
import { lookupSymbolNocase, type SymbolHit } from '../../utils/symbolLookup.js';
import {
  applyDataMethodFixes, checkFormDataMethods, isDataMethodError, listFormDataMethods,
  type DataMethodFinding, type DataMethodLookup,
} from '../xml/formDataMethods.js';

interface Db { prepare(sql: string): { get(...a: unknown[]): unknown; all(...a: unknown[]): unknown[] } }
type SymbolIndexLike = { getReadDb?: () => Db } | undefined | null;

const lc = (s: string) => s.toLowerCase();

interface DataSourceInfo { table?: string; methods: Set<string> }

/** The data sources a form document declares: name → table and the methods written on the data source. */
function dataSourcesOf(xml: string | null | undefined): Map<string, DataSourceInfo> {
  const out = new Map<string, DataSourceInfo>();
  const root = xml ? parseNodes(xml) : null;
  if (!root) return out;
  const walk = (n: XmlNode) => {
    if (n.name === 'AxFormDataSource') {
      const name = firstChild(n, 'Name');
      const table = firstChild(n, 'Table');
      const methods = new Set<string>();
      for (const m of firstChild(n, 'Methods')?.children ?? []) {
        const mn = firstChild(m, 'Name');
        if (mn) methods.add(lc(textValueOf(xml!, mn)));
      }
      if (name) {
        const key = lc(textValueOf(xml!, name));
        const prev = out.get(key);
        for (const m of prev?.methods ?? []) methods.add(m);
        out.set(key, { ...(table ? { table: textValueOf(xml!, table) } : {}), methods });
      }
    } else if (n.name === 'DataSource' && firstChild(n, 'Methods')) {
      // The methods written on a form data source live in the form's source code, not in its
      // AxFormDataSource: <SourceCode><DataSources><DataSource><Name>…</Name><Methods>.
      const name = firstChild(n, 'Name');
      if (name) {
        const key = lc(textValueOf(xml!, name));
        const entry = out.get(key) ?? { methods: new Set<string>() };
        for (const m of firstChild(n, 'Methods')?.children ?? []) {
          const mn = firstChild(m, 'Name');
          if (mn) entry.methods.add(lc(textValueOf(xml!, mn)));
        }
        out.set(key, entry);
      }
      return;
    }
    for (const c of n.children) walk(c);
  };
  walk(root);
  return out;
}

/**
 * The form's own methods (<SourceCode><Methods>, directly under the root). xppc resolves a control
 * DataMethod against them too, even on a control bound to a data source (ProjUtil's editPeriod on
 * tmpProjUtil); the index does not hold form methods.
 */
function formMethodsOf(xml: string | null | undefined): Set<string> {
  const out = new Set<string>();
  const root = xml ? parseNodes(xml) : null;
  const methods = root ? firstChild(firstChild(root, 'SourceCode') ?? root, 'Methods') : undefined;
  for (const m of methods?.children ?? []) {
    const mn = firstChild(m, 'Name');
    if (mn) out.add(lc(textValueOf(xml!, mn)));
  }
  return out;
}

const EXTENSION_OF = /\[\s*ExtensionOf\s*\(\s*(\w+)\s*\(\s*([\w]+)\s*\)\s*\)\s*\]/i;
/** [ExtensionOf(formStr(<Form>))] or [ExtensionOf(formDataSourceStr(<Form>, <DataSource>))]: group 1 is the form. */
const FORM_EXTENSION_OF = /\[\s*ExtensionOf\s*\(\s*form(?:DataSource)?Str\s*\(\s*(\w+)\s*(?:,\s*\w+\s*)?\)\s*\)\s*\]/i;

export function createIndexDataMethodLookup(
  formXml: string,
  objectType: string,
  objectName: string,
  symbolIndex: SymbolIndexLike,
): DataMethodLookup {
  const db = symbolIndex?.getReadDb?.();
  const own = dataSourcesOf(formXml);
  let baseFormXml: Promise<string | null> | undefined;
  const baseXml = () => {
    if (objectType !== 'form-extension') return Promise.resolve(null);
    baseFormXml ??= findBaseObjectXml('form', objectName.split('.')[0], symbolIndex).catch(() => null);
    return baseFormXml;
  };
  let baseForm: Promise<Map<string, DataSourceInfo>> | undefined;
  const baseDataSources = () => (baseForm ??= baseXml().then(dataSourcesOf));
  let formMethods: Promise<Set<string>> | undefined;
  const formLevelMethods = () => (formMethods ??= baseXml().then(b => new Set([...formMethodsOf(formXml), ...formMethodsOf(b)])));
  const dataSource = async (ds: string) => own.get(lc(ds)) ?? (await baseDataSources()).get(lc(ds));

  const all = (sql: string, ...args: unknown[]) => { try { return (db?.prepare(sql).all(...args) ?? []) as any[]; } catch { return []; } };

  // Every probe stays on an index: `name = ? COLLATE NOCASE` (or parent_name, extends_class)
  // cannot use the BINARY indexes and scans the symbols table — ~70 ms per method probe, ~1 s per
  // extends_class probe, 86 s for the CustTable form, blocking the event loop (symbolLookup.ts).
  // So a name is canonicalized once through the index-safe lookup, and the follow-up probes
  // compare BINARY.
  const hitCache = new Map<string, SymbolHit | undefined>();
  const hit = (name: string, types: readonly string[]): SymbolHit | undefined => {
    const key = `${types.join(',')}|${lc(name)}`;
    if (!hitCache.has(key)) {
      let h: SymbolHit | undefined;
      try { h = db ? lookupSymbolNocase(db, name, types) : undefined; } catch { h = undefined; }
      hitCache.set(key, h);
    }
    return hitCache.get(key);
  };
  const CLASS_TYPES = ['class', 'class-extension'] as const;
  const TABLE_TYPES = ['table', 'view', 'map'] as const;

  /** The object's XML, read as the type the index holds it as — a class-extension is no 'class'. */
  const xmlCache = new Map<string, Promise<string | null>>();
  const objectXml = (name: string, types: readonly string[]) => {
    const h = hit(name, types);
    // Not in the index (created this session): one probe as the first type, which looks on disk.
    const type = h?.type ?? types[0];
    const key = `${type}|${lc(h?.name ?? name)}`;
    if (!xmlCache.has(key)) xmlCache.set(key, findBaseObjectXml(type, h?.name ?? name, symbolIndex).catch(() => null));
    return xmlCache.get(key)!;
  };

  const declaresMethod = (parent: string, types: readonly string[], method: string) => {
    const p = hit(parent, types)?.name;
    return !!p && all(`SELECT 1 FROM symbols WHERE parent_name = ? AND type = 'method' AND name = ? COLLATE NOCASE LIMIT 1`, p, method).length > 0;
  };

  /** Extension classes recorded against an object, by the object's canonical and given spelling. */
  const extensionClassesOf = (base: string, types: readonly string[]): string[] => {
    const names = new Set([base, hit(base, types)?.name].filter((n): n is string => !!n));
    const out = new Set<string>();
    for (const n of names) {
      for (const r of all(`SELECT extension_name AS name FROM extension_metadata WHERE base_object_name = ? AND extension_type = 'class-extension'`, n)) out.add(r.name);
      for (const r of all(`SELECT name FROM symbols WHERE extends_class = ? AND type IN ('class', 'class-extension')`, n)) out.add(r.name);
    }
    return [...out];
  };

  /** The table, the tables it extends, and the maps it is mapped to. */
  const tableFamily = async (table: string): Promise<string[]> => {
    const seen = new Set<string>();
    const queue = [table];
    while (queue.length && seen.size < 12) {
      const t = queue.shift()!;
      if (seen.has(lc(t))) continue;
      seen.add(lc(t));
      // Only a table has <Extends> and <Mappings>; a view or map would cost a disk probe for nothing.
      if (hit(t, TABLE_TYPES)?.type !== 'table') continue;
      const xml = await objectXml(t, ['table']);
      if (!xml) continue;
      const ext = xml.match(/<Extends>\s*([\w]+)\s*<\/Extends>/);
      if (ext) queue.push(ext[1]);
      for (const m of xml.matchAll(/<MappingTable>\s*([\w]+)\s*<\/MappingTable>/g)) queue.push(m[1]);
    }
    return [...seen];
  };

  const classExtendsTable = async (className: string, table: string): Promise<boolean | undefined> => {
    const xml = await objectXml(className, CLASS_TYPES);
    if (xml) {
      const m = xml.match(EXTENSION_OF);
      return !!m && lc(m[1]) === 'tablestr' && lc(m[2]) === lc(table);
    }
    const h = hit(className, CLASS_TYPES);
    if (!h) return undefined;
    return extensionClassesOf(table, TABLE_TYPES).some(c => lc(c) === lc(h.name));
  };

  const classDeclares = async (className: string, method: string): Promise<boolean> => {
    if (declaresMethod(className, CLASS_TYPES, method)) return true;
    const xml = await objectXml(className, CLASS_TYPES);
    return !!xml && new RegExp(`<Method>\\s*<Name>\\s*${method.replace(/\W/g, '')}\\s*</Name>`, 'i').test(xml);
  };

  const formName = () => {
    const form = objectType === 'form-extension' ? objectName.split('.')[0] : objectName;
    return hit(form, ['form'])?.name ?? form;
  };

  /** Whether the class is an extension of this form or of one of its data sources. */
  const classExtendsForm = async (className: string): Promise<boolean> => {
    const m = (await objectXml(className, CLASS_TYPES))?.match(FORM_EXTENSION_OF);
    return !!m && lc(m[1]) === lc(formName());
  };

  return {
    async dataSourceTable(ds) {
      const local = await dataSource(ds);
      if (local?.table) return local.table;
      const row = all(`SELECT table_name FROM form_datasources WHERE form_name = ? AND datasource_name = ? COLLATE NOCASE LIMIT 1`, formName(), ds)[0] as
        { table_name?: string } | undefined;
      return row?.table_name;
    },
    async dataSourceDeclares(ds, method) {
      if ((await dataSource(ds))?.methods.has(lc(method))) return true;
      // A method of the form itself, or of an extension class of the form or of one of its data
      // sources ([ExtensionOf(formStr(<Form>))] / formDataSourceStr(<Form>, <DataSource>)). No
      // shipped form proves xppc's rule for each of these, so none of them gets a verdict.
      if ((await formLevelMethods()).has(lc(method))) return true;
      for (const name of extensionClassesOf(formName(), ['form'])) {
        if ((await classExtendsForm(name)) && (await classDeclares(name, method))) return true;
      }
      return false;
    },
    classExtendsForm,
    async tableDeclares(table, method) {
      if (!hit(table, TABLE_TYPES)) return undefined;
      for (const t of await tableFamily(table)) if (declaresMethod(t, TABLE_TYPES, method)) return true;
      return false;
    },
    async extensionClassesDeclaring(table, method) {
      const candidates = new Set<string>(extensionClassesOf(table, TABLE_TYPES));
      const out: string[] = [];
      for (const c of [...candidates].sort()) {
        if ((await classDeclares(c, method)) && (await classExtendsTable(c, table))) out.push(c);
      }
      return out;
    },
    classExtendsTable,
    classDeclares,
  };
}

export interface DataMethodGateResult {
  /** The XML to write: bare names that only an extension class declares rewritten to Class.method. */
  xml: string;
  /** Findings that must stop the write (new in this write). */
  blocking: DataMethodFinding[];
  /** Everything found, for the caller's report. */
  findings: DataMethodFinding[];
  /** One block of text for the reply: what was rewritten, and errors the write did not introduce. */
  note: string;
}

/**
 * Check a form or form-extension document before it is written. `before` is the file as it was:
 * an error it already had is reported, not blocking — the write did not introduce it.
 */
export async function gateFormDataMethods(
  xml: string,
  objectType: string,
  objectName: string,
  symbolIndex: SymbolIndexLike,
  before?: string | null,
): Promise<DataMethodGateResult> {
  const none = { xml, blocking: [], findings: [], note: '' };
  if ((objectType !== 'form' && objectType !== 'form-extension') || !symbolIndex?.getReadDb) return none;
  let findings: DataMethodFinding[];
  try {
    findings = await checkFormDataMethods(xml, createIndexDataMethodLookup(xml, objectType, objectName, symbolIndex));
  } catch {
    return none;
  }
  if (!findings.length) return none;
  const existed = new Set(before ? listFormDataMethods(before).map(d => `${lc(d.control)}|${lc(d.dataMethod)}`) : []);
  const errors = findings.filter(isDataMethodError);
  const blocking = errors.filter(f => !existed.has(`${lc(f.control)}|${lc(f.dataMethod)}`));
  const preexisting = errors.filter(f => !blocking.includes(f));
  const fixed = findings.filter(f => f.verdict === 'qualify');
  const lines = [
    ...fixed.map(f => `🔧 ${f.message}`),
    ...preexisting.map(f => `⚠️ Already in the file before this change: ${f.message}${f.suggestion ? ` Fix: '${f.suggestion}'.` : ''}`),
  ];
  return { xml: applyDataMethodFixes(xml, findings), blocking, findings, note: lines.length ? `\n${lines.join('\n')}` : '' };
}

/** AxForm / AxFormExtension and its <Name>, read from the document itself. */
export function formDocumentIdentity(xml: string): { objectType: 'form' | 'form-extension'; objectName: string } | null {
  const root = parseNodes(xml);
  if (!root || (root.name !== 'AxForm' && root.name !== 'AxFormExtension')) return null;
  const name = firstChild(root, 'Name');
  if (!name) return null;
  return { objectType: root.name === 'AxForm' ? 'form' : 'form-extension', objectName: textValueOf(xml, name) };
}

/**
 * Every DataMethod finding of a form document, for the validators and the build. A bare name an
 * extension class declares is an error here too: in a file not written by this server nothing
 * rewrites it, and the pipeline's full build rejects it.
 */
export async function findFormDataMethodErrors(xml: string, symbolIndex: SymbolIndexLike): Promise<DataMethodFinding[]> {
  const id = formDocumentIdentity(xml);
  if (!id || !symbolIndex?.getReadDb) return [];
  try {
    const findings = await checkFormDataMethods(xml, createIndexDataMethodLookup(xml, id.objectType, id.objectName, symbolIndex));
    return findings.filter(f => f.verdict !== 'ok');
  } catch {
    return [];
  }
}

/** One finding as a validator line: the problem and the value to write. */
export const describeDataMethodFinding = (f: DataMethodFinding) =>
  f.verdict === 'qualify'
    ? `DataMethod '${f.dataMethod}' on control '${f.control}' (data source '${f.dataSource}'): ${f.table} does not declare it; ` +
      `the table extension class ${f.classes?.[0]} does. Write '${f.suggestion}' — a bare name passes an incremental build ` +
      `and fails the pipeline's full build ("The data method '${f.dataMethod}' was not found on the data source").`
    : f.message;

/** A finding in the shape of a form pattern violation (object_patterns validate, the build's form check). */
export const dataMethodViolation = (f: DataMethodFinding) => ({
  rule: 'FDM001',
  severity: 'error' as const,
  path: `Controls/${f.control}/DataMethod`,
  excerpt: describeDataMethodFinding(f),
  fix: f.suggestion
    ? `Set DataMethod to '${f.suggestion}'.`
    : 'Bind the control to a display/edit method that exists — <ExtensionClass>.<method> for one a table extension class declares.',
});

/**
 * After a modify of a form or form-extension: the DataMethods the operation wrote, checked against
 * the file as it was. A blocking finding puts the file back as it was and returns the refusal; a
 * bare name only an extension class declares is rewritten in the file. `note` is for the reply.
 */
export async function recheckWrittenForm(
  filePath: string,
  before: string,
  objectType: string,
  objectName: string,
  symbolIndex: SymbolIndexLike,
  what: string,
): Promise<{ error?: string; note: string }> {
  let after: string;
  try { after = await fs.readFile(filePath, 'utf-8'); } catch { return { note: '' }; }
  if (after === before) return { note: '' };
  const dm = await gateFormDataMethods(after, objectType, objectName, symbolIndex, before);
  if (dm.blocking.length > 0) {
    await writeFileAtomic(filePath, before);
    return { error: describeBlockingDataMethods(dm.blocking, what).replace('Nothing was written.', 'The file was put back as it was.'), note: '' };
  }
  if (dm.xml !== after) await writeFileAtomic(filePath, dm.xml);
  return { note: dm.note.trim() };
}

/** The refusal text for blocking findings. */
export function describeBlockingDataMethods(blocking: DataMethodFinding[], what: string): string {
  return `❌ ${what}: ${blocking.length} control DataMethod(s) a full xppc build rejects. Nothing was written.\n` +
    blocking.map(f => `  • ${f.message}`).join('\n') +
    '\nA display/edit method a table extension class adds is bound as <ExtensionClass>.<method>, never by its bare name. ' +
    'Fix the DataMethod (or create the method first) and write again.';
}
