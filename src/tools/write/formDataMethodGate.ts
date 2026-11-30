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
      if (name) out.set(lc(textValueOf(xml!, name)), { ...(table ? { table: textValueOf(xml!, table) } : {}), methods });
    }
    for (const c of n.children) walk(c);
  };
  walk(root);
  return out;
}

const EXTENSION_OF = /\[\s*ExtensionOf\s*\(\s*(\w+)\s*\(\s*([\w]+)\s*\)\s*\)\s*\]/i;

export function createIndexDataMethodLookup(
  formXml: string,
  objectType: string,
  objectName: string,
  symbolIndex: SymbolIndexLike,
): DataMethodLookup {
  const db = symbolIndex?.getReadDb?.();
  const own = dataSourcesOf(formXml);
  let baseForm: Promise<Map<string, DataSourceInfo>> | undefined;
  const baseDataSources = () => {
    if (objectType !== 'form-extension') return Promise.resolve(new Map<string, DataSourceInfo>());
    baseForm ??= findBaseObjectXml('form', objectName.split('.')[0], symbolIndex).then(dataSourcesOf).catch(() => new Map());
    return baseForm;
  };
  const dataSource = async (ds: string) => own.get(lc(ds)) ?? (await baseDataSources()).get(lc(ds));

  const xmlCache = new Map<string, Promise<string | null>>();
  const objectXml = (type: string, name: string) => {
    const key = `${type}|${lc(name)}`;
    if (!xmlCache.has(key)) xmlCache.set(key, findBaseObjectXml(type, name, symbolIndex).catch(() => null));
    return xmlCache.get(key)!;
  };
  const one = (sql: string, ...args: unknown[]) => { try { return db?.prepare(sql).get(...args); } catch { return undefined; } };
  const all = (sql: string, ...args: unknown[]) => { try { return (db?.prepare(sql).all(...args) ?? []) as any[]; } catch { return []; } };

  const declaresMethod = (parent: string, method: string) =>
    !!one(`SELECT 1 FROM symbols WHERE parent_name = ? COLLATE NOCASE AND type = 'method' AND name = ? COLLATE NOCASE LIMIT 1`, parent, method);

  /** The table, the tables it extends, and the maps it is mapped to. */
  const tableFamily = async (table: string): Promise<string[]> => {
    const seen = new Set<string>();
    const queue = [table];
    while (queue.length && seen.size < 12) {
      const t = queue.shift()!;
      if (seen.has(lc(t))) continue;
      seen.add(lc(t));
      const xml = await objectXml('table', t);
      if (!xml) continue;
      const ext = xml.match(/<Extends>\s*([\w]+)\s*<\/Extends>/);
      if (ext) queue.push(ext[1]);
      for (const m of xml.matchAll(/<MappingTable>\s*([\w]+)\s*<\/MappingTable>/g)) queue.push(m[1]);
    }
    return [...seen];
  };

  const classExtendsTable = async (className: string, table: string): Promise<boolean | undefined> => {
    const xml = (await objectXml('class', className)) ?? (await objectXml('class-extension', className));
    if (xml) {
      const m = xml.match(EXTENSION_OF);
      return !!m && lc(m[1]) === 'tablestr' && lc(m[2]) === lc(table);
    }
    const known = one(`SELECT 1 FROM symbols WHERE name = ? COLLATE NOCASE AND type IN ('class', 'class-extension') LIMIT 1`, className);
    if (!known) return undefined;
    return !!one(`SELECT 1 FROM extension_metadata WHERE extension_name = ? COLLATE NOCASE AND base_object_name = ? COLLATE NOCASE
                  AND extension_type = 'class-extension' LIMIT 1`, className, table);
  };

  const classDeclares = async (className: string, method: string): Promise<boolean> => {
    if (declaresMethod(className, method)) return true;
    const xml = (await objectXml('class', className)) ?? (await objectXml('class-extension', className));
    return !!xml && new RegExp(`<Method>\\s*<Name>\\s*${method.replace(/\W/g, '')}\\s*</Name>`, 'i').test(xml);
  };

  return {
    async dataSourceTable(ds) {
      const local = await dataSource(ds);
      if (local?.table) return local.table;
      const form = objectType === 'form-extension' ? objectName.split('.')[0] : objectName;
      const row = one(`SELECT table_name FROM form_datasources WHERE form_name = ? COLLATE NOCASE AND datasource_name = ? COLLATE NOCASE LIMIT 1`, form, ds) as
        { table_name?: string } | undefined;
      return row?.table_name;
    },
    async dataSourceDeclares(ds, method) {
      if ((await dataSource(ds))?.methods.has(lc(method))) return true;
      // A data source extension class, [ExtensionOf(formDataSourceStr(<Form>, <DataSource>))].
      const form = objectType === 'form-extension' ? objectName.split('.')[0] : objectName;
      for (const r of all(`SELECT extension_name AS name FROM extension_metadata WHERE base_object_name = ? COLLATE NOCASE AND extension_type = 'class-extension'`, form)) {
        if (!(await classDeclares(r.name, method))) continue;
        const xml = (await objectXml('class', r.name)) ?? (await objectXml('class-extension', r.name));
        const m = xml?.match(/\[\s*ExtensionOf\s*\(\s*formDataSourceStr\s*\(\s*(\w+)\s*,\s*(\w+)\s*\)\s*\)\s*\]/i);
        if (m && lc(m[1]) === lc(form) && lc(m[2]) === lc(ds)) return true;
      }
      return false;
    },
    async tableDeclares(table, method) {
      const known = one(`SELECT 1 FROM symbols WHERE name = ? COLLATE NOCASE AND type IN ('table', 'view', 'map') LIMIT 1`, table);
      if (!known) return undefined;
      for (const t of await tableFamily(table)) if (declaresMethod(t, method)) return true;
      return false;
    },
    async extensionClassesDeclaring(table, method) {
      const candidates = new Set<string>();
      for (const r of all(`SELECT extension_name AS name FROM extension_metadata WHERE base_object_name = ? COLLATE NOCASE AND extension_type = 'class-extension'`, table)) candidates.add(r.name);
      for (const r of all(`SELECT name FROM symbols WHERE type IN ('class', 'class-extension') AND extends_class = ? COLLATE NOCASE`, table)) candidates.add(r.name);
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
