/**
 * add-data-source on a form extension whose base form takes its data sources
 * from an AOT query (<DataSourceQuery>, which every list page has).
 *
 * The form's data sources then mirror the query's, and each one must have a
 * QueryBuildDataSource of the same name and table in that query. A data source
 * added to the form extension builds, and the form fails the moment it opens:
 *
 *   "The required QueryBuildDataSource was not found in the associated query of
 *    FormDataSource '<name>'. …"
 *
 * Measured on the 10.0.2645 packages: 602 of 9,458 forms set DataSourceQuery,
 * 74 form extensions extend one of them, and not one of those adds a form data
 * source. Microsoft adds the data source to a query extension instead
 * (CustOpenInvoicesListPage.PayPredExtension: an AxQueryExtensionEmbeddedDataSource
 * under Parent=CustTransOpen) and the form extension's controls bind to it by
 * name, with an empty <DataSources />.
 *
 * Checked before anything is written — the single modify, and the whole
 * operations[] of a modify or of a create, so that neither an extension nor the
 * operations ahead of the refused one are left behind.
 */

import * as fs from 'fs/promises';
import { findBaseFormXml } from '../../utils/baseObjectXml.js';
import { findAotFilesInAllPackages } from '../../utils/objectFileLookup.js';

export interface DataSourceQueryVerdict {
  /** The complete refusal to return: nothing may be written. */
  refusal?: string;
  /** The check could not run; the write goes ahead with this note. */
  warning?: string;
}

/** What the check reads from one add-data-source call. */
export interface DataSourceQueryCheckArgs {
  objectName?: unknown;
  baseFormName?: unknown;
  dataSourceName?: unknown;
  joinSource?: unknown;
}

/** The <DataSourceQuery> of an AxForm, or null when it has none (or an empty one). */
export function formDataSourceQuery(formXml: string): string | null {
  // X++ in the form's methods is CDATA and may spell anything.
  const markup = formXml.replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '');
  const m = /<DataSourceQuery>\s*([^<]*?)\s*<\/DataSourceQuery>/.exec(markup);
  return m && m[1] ? m[1] : null;
}

/**
 * The base form's XML: findBaseFormXml, else every package folder. With no index (a
 * write-only companion, or an index not built yet) findBaseFormXml looks in the
 * configured model only, and the forms this check is about are Microsoft's
 * (ApplicationSuite\Foundation\AxForm\EcoResProductListPage.xml). The same fallback as
 * referenceGroupControl.ts and the query-extension operations.
 */
export async function readBaseFormXml(name: string, symbolIndex: unknown): Promise<string | null> {
  const found = await findBaseFormXml(name, symbolIndex).catch(() => null);
  if (found) return found;
  const fileName = `${name.toLowerCase()}.xml`;
  const [file] = await findAotFilesInAllPackages('AxForm', n => n.toLowerCase() === fileName).catch(() => []);
  return file ? fs.readFile(file, 'utf-8').catch(() => null) : null;
}

/** The base form a form extension's add-data-source would end up on, as add-control resolves it. */
function baseFormOf(args: DataSourceQueryCheckArgs): string {
  const explicit = typeof args.baseFormName === 'string' ? args.baseFormName.trim() : '';
  if (explicit) return explicit;
  return typeof args.objectName === 'string' ? args.objectName.split('.')[0].trim() : '';
}

function renderRefusal(baseForm: string, query: string, args: DataSourceQueryCheckArgs): string {
  const name = typeof args.dataSourceName === 'string' && args.dataSourceName ? args.dataSourceName : '<name>';
  const parent = typeof args.joinSource === 'string' && args.joinSource
    ? `"${args.joinSource}"`
    : 'the query data source it joins to';
  return (
    `⛔ add-data-source blocked — base form "${baseForm}" takes its data sources from query "${query}" ` +
    `(<DataSourceQuery>). A data source added to the form extension builds, but the form fails when it ` +
    `opens: "The required QueryBuildDataSource was not found in the associated query of FormDataSource ` +
    `'${name}'".\n\n` +
    `Add it to the query instead: in a query extension "${query}.<Suffix>" (AxQuerySimpleExtension), as an ` +
    `AxQueryExtensionEmbeddedDataSource under DataSources with Parent = ${parent} (the form's data sources ` +
    `carry the query's names), and its JoinMode, relations and Enabled set there. The form picks it up from ` +
    `the query: controls in the form extension bind to it by name (DataSource="${name}"), no form data ` +
    `source needed. Form code (e.g. a CoC of the form's or a data source's init) can still change its ` +
    `links or enable or disable it at runtime.\n\n` +
    `Nothing was written.`
  );
}

/**
 * Decide one add-data-source on a form extension. Only call it for that
 * operation and objectType; anything else is not this check's business.
 */
export async function checkFormExtensionDataSourceQuery(
  args: DataSourceQueryCheckArgs,
  symbolIndex: unknown,
): Promise<DataSourceQueryVerdict> {
  const baseForm = baseFormOf(args);
  const xml = baseForm ? await readBaseFormXml(baseForm, symbolIndex) : null;
  if (!xml) {
    return {
      warning:
        `\n\n> ⚠️ The base form${baseForm ? ` "${baseForm}"` : ''} could not be read, so whether it takes its ` +
        `data sources from a query (<DataSourceQuery>, as list pages do) was not checked. If it does, this ` +
        `data source belongs in a query extension instead and the form fails when it opens — pass ` +
        `baseFormName if the extension's name does not start with the form's.`,
    };
  }
  const query = formDataSourceQuery(xml);
  return query ? { refusal: renderRefusal(baseForm, query, args) } : {};
}

/**
 * The check for one modify call (flat arguments, `params` already merged), or {}
 * when it does not apply: only add-data-source on a form extension is checked.
 * Without objectName the extension's name comes from filePath, as modify derives it.
 */
export async function dataSourceQueryVerdictFor(
  args: Record<string, unknown>,
  symbolIndex: unknown,
): Promise<DataSourceQueryVerdict> {
  if (args.operation !== 'add-data-source' || args.objectType !== 'form-extension') return {};
  const fromPath = typeof args.filePath === 'string'
    ? (args.filePath.split(/[\\/]/).pop() ?? '').replace(/\.xml$/i, '')
    : '';
  return checkFormExtensionDataSourceQuery({ ...args, objectName: args.objectName || fromPath }, symbolIndex);
}

/** A parameter of an operations[] entry: flat, nested in `params`, or shared by the call. */
function entryValue(entry: Record<string, unknown>, shared: Record<string, unknown>, name: string): unknown {
  const params = entry.params && typeof entry.params === 'object' && !Array.isArray(entry.params)
    ? (entry.params as Record<string, unknown>)
    : {};
  return params[name] ?? entry[name] ?? shared[name];
}

/**
 * The same check over a whole operations[] (a modify's, or a create's before the
 * create runs): the refusal for the first add-data-source on a form extension
 * that it applies to, or null. Warnings are left to the single operation, which
 * runs the check again and reports them with its result.
 */
export async function dataSourceQueryRefusalForOperations(
  operations: unknown,
  shared: Record<string, unknown>,
  symbolIndex: unknown,
  calledAs: 'modify' | 'create',
): Promise<string | null> {
  if (!Array.isArray(operations)) return null;
  for (let i = 0; i < operations.length; i++) {
    const entry = operations[i];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const e = entry as Record<string, unknown>;
    if (entryValue(e, shared, 'operation') !== 'add-data-source') continue;
    if (entryValue(e, shared, 'objectType') !== 'form-extension') continue;
    const verdict = await checkFormExtensionDataSourceQuery({
      objectName: entryValue(e, shared, 'objectName'),
      baseFormName: entryValue(e, shared, 'baseFormName'),
      dataSourceName: entryValue(e, shared, 'dataSourceName'),
      joinSource: entryValue(e, shared, 'joinSource'),
    }, symbolIndex);
    if (verdict.refusal) {
      const scope = calledAs === 'create'
        ? 'The extension was not created and no operation was run'
        : 'No operation of this call was run';
      return (
        `operations[${i}]: ${verdict.refusal.replace(/\n\nNothing was written\.$/, '')}\n\n` +
        `${scope} — nothing was written. Send the call again without this entry.`
      );
    }
  }
  return null;
}
