/**
 * Find References Tool
 * Find all usages of a symbol (method, class, field, table)
 * Critical for understanding impact before making changes
 */

import { answerNotes } from '../../utils/structuredOutput.js';
import { factsText, fitCount, listFacts } from '../../utils/replyList.js';
import { applyModelScope, modelScopeNote } from '../../utils/modelScope.js';
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import type { XppServerContext } from '../../types/context.js';
import { buildObjectTypeMismatchMessage, detectObjectTypeInDb } from '../../utils/metadataResolver.js';
import { tryBridgeReferences } from '../../bridge/bridgeAdapter.js';
import { METHOD_SOURCE_FTS_META, METHOD_SOURCE_FTS_TABLE } from '../../metadata/methodSourceFtsSetting.js';
import { coverageWarning, getXrefCoverage, type XrefCoverage } from '../../xref/xrefCoverage.js';
import { xrefAvailability, type BridgeReadinessSource } from '../../bridge/bridgeReadiness.js';
import { xrefSetupAdvice } from '../../config/xrefSetup.js';
import { SERVER_MODE, type ServerMode } from '../../server/serverMode.js';
import {
  isSqliteXref,
  xrefSource,
  xrefSourceLabel,
  xrefSqliteProblem,
  type XrefSource,
  type XrefSourceContext,
} from '../../xref/xrefSource.js';
import * as fs from 'fs';
import { findMenuItemPlacements, findMenuPlacements, renderPlacements } from '../readers/menuPlacement.js';
import { renderLabelDiskScan, scanLabelReferencesOnDisk } from './labelDiskReferences.js';
import {
  findIndexedLabelUses,
  indexedLabelUsesText,
  LABEL_TOTAL_CHARS,
  labelAnswerFromIndex,
  whyNotIndexed,
  withIndexedLabelUses,
  withoutRecorded,
} from './indexedLabelUses.js';
import { findReportUses, REPORT_TOTAL_CHARS, reportTarget, reportUsesText, withReportUses } from './reportUses.js';
import { getCapForTool } from '../responseCaps.js';
import { readIndexedMethodSources } from '../../utils/indexedMethodSource.js';
import { canonicalSymbolName } from '../../utils/symbolLookup.js';
import { resolveIndexedFilePath } from '../../utils/indexedFilePath.js';
import { findReferencesTool as findReferencesToolSchema } from '../../server/toolSchemas/findReferences.js';

// No maximum: a larger limit lists more where more rows exist (several declaring
// types, the index fallback), and refusing it would break calls that worked.
const LIMIT_RANGE = 'must be a whole number, 1 or more';

// Names go into headings of the reply: a line break in one could add a line that reads as
// the server's own note. Line breaks around a name are trimmed.
const singleLine = () => z.string().trim().regex(/^[^\r\n]*$/, 'must be a single line');

export const FindReferencesArgsSchema = z.object({
  // "name" is accepted as an alias for "targetName"
  targetName: singleLine().optional().describe('Name of the target. For a precise, type-scoped method where-used, qualify it as "Owner.method" (e.g. "SalesTable.initFromSalesQuotationTable") or pass an AOT path ("/Tables/SalesTable/Methods/initFromSalesQuotationTable"). A bare method name matches that name on every type. For a label, pass the label id ("@WAX2194" or "@LabelFile:LabelId").'),
  name: singleLine().optional().describe('Alias for targetName.'),
  targetType: z.enum(['method', 'class', 'table', 'field', 'enum', 'edt', 'form', 'query', 'view', 'data-entity', 'map', 'report', 'menu-item', 'menu', 'index', 'field-group', 'label', 'all']).optional().describe('Type of the target to search for. For an enum value pass "Enum::Value" (or "Enum.Value") with targetType "enum"; for a table index or field group, "Table.Name" with targetType "index" or "field-group"; for a form data source method, "Form.DataSource.method".'),
  ownerName: singleLine().optional().describe('Declaring table/class/form that owns the method, when targetName is just the bare method name. Used to scope the where-used to a single type (matches Visual Studio xref).'),
  scope: z.enum(['all', 'workspace', 'standard', 'custom']).optional().default('all').describe('Search scope'),
  // A negative limit removed the cap (SQLite reads LIMIT -1 as "no limit") and a
  // fractional one failed in SQLite, which the FTS fallback reported as no rows.
  limit: z.number().int(LIMIT_RANGE).min(1, LIMIT_RANGE).optional().default(50)
    .describe('Maximum results to return (1 or more)'),
  // Code and metadata references are counted apart in the xref DB, so either alone stays exact.
  referencedFrom: z.enum(['all', 'code', 'metadata']).optional().default('all')
    .describe('Keep only references from X++ code or from declarative metadata'),
  // Default OFF: code-context snippets roughly quadruple the token cost of this tool.
  includeContext: z.boolean().optional().default(false).describe('Include code context around reference (opt-in to reduce token usage)'),
}).refine(a => a.targetName || a.name, { message: "must have required property 'targetName'" });

/**
 * Map a symbol-index `type` value to its DYNAMICSXREFDB container segment.
 * Only types that can own methods/fields are listed — these are the containers
 * the xref path "/<Container>/<Owner>/<Methods|Fields>/<member>" is built from.
 * Enums are intentionally absent: their values are not methods or fields here.
 */
const TYPE_TO_XREF_CONTAINER: Record<string, string> = {
  table: 'Tables',
  class: 'Classes',
  form: 'Forms',
  query: 'Queries',
  view: 'Views',
  map: 'Maps',
  'data-entity': 'DataEntityViews',
};

/**
 * The xref container a `targetType` names. A bare name reaches the bridge as a
 * bare name, which it expands across EVERY container — so a where-used on the
 * table CustTable also counted the form, the menu item and the query named
 * CustTable (963 extra references on a live database). A targetType that names
 * a type scopes the lookup to it: "/Tables/CustTable", whose metadata twin the
 * bridge adds itself.
 */
const TARGET_TYPE_TO_XREF_CONTAINER: Record<string, string[]> = {
  table: ['Tables'],
  class: ['Classes'],
  enum: ['Enums'],
  edt: ['Edts'],
  form: ['Forms'],
  query: ['Queries'],
  view: ['Views'],
  // An entity is not a view to the xref DB: "/Views/<entity>" matches nothing.
  'data-entity': ['DataEntityViews'],
  map: ['Maps'],
  report: ['Reports'],
  // A menu item very often shares its name with the controller class or the report
  // it runs; without this there is no way to leave those out.
  'menu-item': ['MenuItemDisplays', 'MenuItemActions', 'MenuItemOutputs'],
  menu: ['Menus'],
};

/**
 * Detect and normalize a label where-used target. Labels live in the xref DB
 * under "/Labels/@<ref>", where <ref> is either the old concatenated form
 * ("@WAX2194") or the newer "@LabelFile:LabelId" form
 * ("@ApplicationPlatform:AbortButtonText"). Both forms are stored verbatim in
 * the xref Names table, so we match exactly and never convert between them.
 * Returns the "/Labels/@…" path, or null when the target isn't a label.
 */
export function resolveLabelTarget(targetName: string, targetType?: string): string | null {
  const t = targetName.trim();
  if (/^\/Labels\//i.test(t)) return t;                          // already an xref label path
  if (t.startsWith('@')) return `/Labels/${t}`;                  // "@WAX2194" / "@ApplicationPlatform:Foo"
  if (targetType === 'label') return `/Labels/@${t}`;            // bare id + explicit targetType
  return null;
}

function isEnumName(db: any, name: string): boolean {
  return detectObjectTypeInDb(db, name).some(t => t.type === 'enum');
}

/**
 * Resolve which xref containers an owner name exists as (Tables/Classes/…).
 * Usually one; returns several only when a name collides across object types.
 */

function resolveXrefContainers(db: any, ownerName: string): string[] {
  const types = detectObjectTypeInDb(db, ownerName);
  const containers = new Set<string>();
  for (const { type } of types) {
    const container = TYPE_TO_XREF_CONTAINER[type];
    if (container) containers.add(container);
    // The index records a data entity as a 'view' (the kind is in its signature),
    // but the xref DB keeps entities under DataEntityViews. Only the path that
    // exists matches, so query both.
    if (type === 'view') containers.add('DataEntityViews');
  }
  return [...containers];
}

/**
 * [ExtensionOf] classes of `ownerName` that declare `memberName`.
 *
 * A method added to a table or class by an extension class is stored in
 * DYNAMICSXREFDB under the EXTENSION class — "/Classes/<Ext>/Methods/<m>" — and
 * only there: "/Tables/<Owner>/Methods/<m>" does not exist. So "Owner.m" has to
 * look there too, or a method every caller reaches as Owner.m reports 0. The
 * index already records each class extension, its base and its methods.
 */
function extensionClassesDeclaring(db: any, ownerName: string, memberName: string): string[] {
  let rows: Array<{ extension_name?: string; added_methods?: string | null }> = [];
  try {
    rows = db.prepare(
      `SELECT extension_name, added_methods FROM extension_metadata
       WHERE base_object_name = ? AND extension_type = 'class-extension'`,
    ).all(ownerName);
  } catch {
    return []; // extension_metadata not built
  }
  const wanted = memberName.toLowerCase();
  const out = new Set<string>();
  for (const row of rows) {
    if (!row?.extension_name || !row.added_methods) continue;
    let methods: unknown;
    try { methods = JSON.parse(row.added_methods); } catch { continue; }
    if (Array.isArray(methods) && methods.some(m => typeof m === 'string' && m.toLowerCase() === wanted)) {
      out.add(row.extension_name);
    }
  }
  return [...out];
}

/** Past this many declaring types a bare method name stays a bare-name lookup. */
const MAX_DECLARING_TYPES = 25;

/**
 * Every type that declares a method called `methodName`, as xref paths — or
 * null when there are none or too many to query one by one.
 *
 * A bare method name reached the bridge as a bare name, which it expands to
 * TYPE paths ("/Tables/<name>", …): for a method that matches nothing, and the
 * caller fell back to the name-based search. Resolving the declaring types from
 * the index queries the paths the calls are actually recorded under, extension
 * classes included (their methods are indexed with the extension as parent).
 */
function declaringMethodPaths(db: any, methodName: string): string[] | null {
  let rows: Array<{ parent_name?: string }> = [];
  try {
    rows = db.prepare(
      `SELECT DISTINCT parent_name FROM symbols
       WHERE type = 'method' AND name = ? AND parent_name IS NOT NULL
       LIMIT ${MAX_DECLARING_TYPES + 1}`,
    ).all(methodName);
  } catch {
    return null;
  }
  const parents = rows.map(r => r?.parent_name).filter((p): p is string => !!p);
  if (parents.length === 0 || parents.length > MAX_DECLARING_TYPES) return null;
  const paths = parents.flatMap(parent =>
    resolveXrefContainers(db, parent).map(c => `/${c}/${parent}/Methods/${methodName}`));
  return paths.length > 0 ? paths : null;
}

/**
 * Authoritative "no references" result for a member-scoped lookup that cleanly
 * returned nothing from the xref bridge. Does NOT fall back to the name-only FTS
 * scan — that would pool callers of every same-named member across all types.
 */
function buildScopedEmptyResult(
  displayName: string,
  bridgeTargets: string[],
  source: string,
): { content: Array<{ type: 'text'; text: string }> } {
  let out = `# References to \`${displayName}\`\n\n`;
  out += `**Total References Found:** 0\n`;
  out += `_Source: ${source} — scoped to the declaring type_\n\n`;
  out += `No callers found for this specific member.\n\n`;
  out += `Resolved xref path(s):\n`;
  for (const t of bridgeTargets) out += `- \`${t}\`\n`;
  out += `\n**If you expected results:** verify the owner type and method name, `;
  out += `or pass an explicit AOT path as \`targetName\` (e.g. \`/Classes/MyClass/Methods/myMethod\`).\n`;
  return { content: [{ type: 'text', text: out }] };
}

/**
 * buildScopedEmptyResult's write-only counterpart for "Owner.method". A method an
 * [ExtensionOf] class adds is recorded under that class only, and without the index
 * those classes are unknown, so the zero covers the owner itself, not the method.
 * Seen on a VM: 0 here, 12 callers on the extension class's path. The headline says
 * so, because a reader who stops at "Total References Found: 0" takes it as final.
 */
function buildOwnerOnlyEmptyResult(
  displayName: string,
  owner: string,
  memberName: string,
  bridgeTargets: string[],
  source: string,
): { content: Array<{ type: 'text'; text: string }> } {
  let out = `# References to \`${displayName}\`\n\n`;
  out += `**Result:** 0 on \`${owner}\` itself — methods added by [ExtensionOf] classes were NOT searched\n`;
  out += `_Source: ${source} — the owner only; this write-only server has no symbol index ` +
    `to find the extension classes_\n\n`;
  out += `Nothing references \`${memberName}\` as a member of \`${owner}\`. A method that an [ExtensionOf] class ` +
    `adds is recorded under that class only, so its callers are not counted here.\n\n`;
  out += `Resolved xref path(s):\n`;
  for (const t of bridgeTargets) out += `- \`${t}\`\n`;
  out += `\n**What to do:**\n`;
  out += `- If an extension class adds the method, pass its path: \`/Classes/<ExtensionClass>/Methods/${memberName}\`\n`;
  out += `- Or call \`find_references\` on the shared (read-only) server: it searches its symbol index by name\n`;
  return { content: [{ type: 'text', text: out }] };
}

/**
 * targetTypes the name-based fallback can actually search for. The tool schema
 * advertises five more (edt, form, query, view, report) that have no branch in
 * the scan below, so asking for one ran NO query at all and reported
 * "Total References Found: 0" — a confident zero that meant "never searched".
 * Those are answered by describeUnsearchableType() instead.
 */
const FALLBACK_SEARCHABLE_TYPES = new Set(['method', 'class', 'table', 'field', 'enum', 'all']);

/**
 * Why the xref bridge did not answer, as a clause for the "_Source:_" line.
 * Every fallback used to be labelled "xref bridge unavailable", including the
 * common case where the bridge was up and healthy and simply had no rows for the
 * target — which reads as an outage and sends the reader off diagnosing one that
 * isn't happening. That mislabel cost a real investigation: an EDT where-used
 * returned this text while the bridge was serving 161 label references fine.
 *
 * 'unavailable' is two faults with different fixes, and it used to say "in this
 * server mode" for both. A running bridge without a cross-reference database is
 * the usual one on a traditional VM, where no XPP config names DYNAMICSXREFDB —
 * a setting, not a mode. A bridge still starting is a third, and needs no fix at
 * all: calling it "not connected" is the conflation behind issue #826.
 */
/** What to do when the configured xref SQLite file was refused. The file's path is left to the log. */
const SQLITE_UNUSABLE_ADVICE =
  'Ask the server\'s operator to check the cross-reference file (D365FO_XREF_SQLITE_PATH): ' +
  'the server log and `doctor` name the file and say why it was refused';

/** Where to look when a query on the xref SQLite file failed. The error itself is in the server log. */
const SQLITE_ERROR_ADVICE =
  'The error is in the server log. Re-run once: the file is reopened on the next call. If it fails ' +
  'again, ask the server\'s operator to check the cross-reference file (D365FO_XREF_SQLITE_PATH)';

function bridgeFallbackReason(
  status: 'empty' | 'error' | 'unavailable',
  context: BridgeReadinessSource & Pick<XrefSourceContext, 'xrefSqlite'>,
  source?: XrefSource,
): string {
  switch (status) {
    case 'empty': return 'the cross-reference database returned no rows for this target';
    case 'error': return isSqliteXref(source)
      ? 'the query on the xref SQLite file (D365FO_XREF_SQLITE_PATH) failed'
      : 'the cross-reference query failed';
    case 'unavailable': {
      const availability = xrefAvailability(context);
      // A configured export that could not be used is the fault to report, unless the
      // bridge is merely starting (then it may still answer).
      const sqliteProblem = availability === 'starting' ? null : xrefSqliteProblem(context);
      if (sqliteProblem) {
        return `the C# bridge has no cross-reference database and the xref SQLite file ` +
          `(D365FO_XREF_SQLITE_PATH) could not be used — ${sqliteProblem}`;
      }
      switch (availability) {
        case 'starting':
          return 'the C# bridge is still starting (a cold-start race, not a configuration problem)';
        case 'not-connected':
          return 'the C# bridge is not connected, and only it reads the cross-reference database';
        default:
          return 'the C# bridge runs without a cross-reference database: none is configured, ' +
            'or the configured one could not be reached';
      }
    }
  }
}

/**
 * What to do about a missing cross-reference database, or '' when there is no
 * specific advice. A line of its own rather than part of bridgeFallbackReason,
 * whose clause is reused mid-sentence. Without the setting names the reader learns
 * that something is not configured, and not what to configure.
 */
function bridgeFallbackAdvice(
  status: 'empty' | 'error' | 'unavailable',
  context: BridgeReadinessSource & Pick<XrefSourceContext, 'xrefSqlite'>,
): string {
  if (status !== 'unavailable') return '';
  const availability = xrefAvailability(context);
  // The reader cannot fix the server's file; whoever runs the server can, and the
  // log and doctor tell them which file it is.
  if (availability !== 'starting' && xrefSqliteProblem(context)) return SQLITE_UNUSABLE_ADVICE;
  switch (availability) {
    case 'starting': return 'Retry the identical call in a few seconds, once the C# bridge has started.';
    case 'no-xref': return `To get exact cross-references: ${xrefSetupAdvice()}`;
    default: return '';
  }
}

/** What a zero for a menu covers: the lookup asks for "/Menus/<name>" only, which X++ code is recorded under. */
const MENU_LOOKUP_SCOPE =
  'For a menu this lookup covers X++ code only (`menuStr`); the menus that include it are read from the menu files.';

/**
 * Answer for a targetType the name-based fallback cannot serve. Returning the
 * scan's empty result here would be a lie by omission: the scan reads only X++
 * method bodies (and only each method's first ten indexed lines), while an EDT,
 * form, query, view or report is referenced mostly from declarative metadata —
 * table fields, control properties, dataset bindings — that the text index does
 * not contain. So there is no number to report, only that fact.
 *
 * Unless the bridge answered. See the 'empty' branch.
 */
function describeUnsearchableType(
  targetName: string,
  targetType: string,
  status: 'empty' | 'error' | 'unavailable',
  context: BridgeReadinessSource & Pick<XrefSourceContext, 'xrefSqlite'>,
  source: string,
  xref: XrefSource | undefined,
): { content: Array<{ type: 'text'; text: string }> } {
  // 'empty' is a real zero, not a missing answer. tryBridgeReferences returns it
  // only when every candidate query ran and none of them errored — anything else
  // is 'error' — so the count is as authoritative as a non-zero one, and the label
  // path above already reports its own 'empty' that way.
  //
  // It is authoritative for these five types specifically BECAUSE of the container
  // fix in this change: a bare name now expands to /Edts/, /Forms/, /Queries/,
  // /Views/ and /Reports/ — and to the metadata shape of each (EdtString/, Form/,
  // QuerySimple/, View/, Report/ …, where table fields, data sources and control
  // bindings are recorded) — so the query reaches the rows that exist instead of
  // matching nothing by construction. Calling that "inconclusive" would put back
  // the defect this function was written to remove, one layer down — and the text
  // did worse than hedge, telling the reader to "re-run once the xref bridge is
  // available" at the moment the bridge had finished answering them.
  if (status === 'empty') {
    let out = `# References to \`${targetName}\`\n\n`;
    out += `**Target Type:** ${targetType}\n`;
    out += `**Total References Found:** 0\n`;
    out += `_Source: ${source}_\n\n`;
    out += `The cross-reference database was queried and matched no rows. `;
    if (targetType === 'menu') {
      out += `${MENU_LOOKUP_SCOPE}\n\n`;
    } else {
      out += `For a \`${targetType}\` `;
      out += `the usages live in declarative metadata (table fields, form control properties, dataset `;
      out += `bindings) that only the xref DB records, as of the last build with cross-references. `;
      if (targetType === 'menu-item') out += `The privileges that grant it: \`security_info(mode="coverage", objectName="${targetName}")\`.`;
      out += `\n\n`;
    }
    out += `Before concluding it is unused, confirm the name is written exactly as stored — a `;
    out += `misspelling is indistinguishable from a genuine miss. Check it with \`search\`/\`get_object_info\`.\n`;
    return { content: [{ type: 'text', text: out }] };
  }

  // 'error'/'unavailable': no query ran, so there is no number — only that fact.
  // The explicit AOT path is worth suggesting only here. On 'empty' it would be
  // noise: the bare name already expanded to that same path and a strict subset
  // of what was just queried, so re-running it cannot change the answer.
  const suggestion = targetName.startsWith('/') ? null : ({
    edt: `/Edts/${targetName}`, report: `/Reports/${targetName}`,
    form: `/Forms/${targetName}`, query: `/Queries/${targetName}`, view: `/Views/${targetName}`,
    'data-entity': `/DataEntityViews/${targetName}`, map: `/Maps/${targetName}`, menu: `/Menus/${targetName}`,
  } as Record<string, string>)[targetType];

  let out = `# References to \`${targetName}\`\n\n`;
  out += `**Target Type:** ${targetType}\n`;
  out += `**Result:** inconclusive — this is NOT a count of zero\n\n`;
  out += `A \`${targetType}\` where-used needs the cross-reference database (DYNAMICSXREFDB), `;
  out += `and ${bridgeFallbackReason(status, context, xref)}.\n\n`;
  out += `The name-based index fallback cannot stand in for it here: it scans only X++ method `;
  out += `bodies, and only the first ten lines of each, whereas a ${targetType} is referenced `;
  out += `mostly from declarative metadata that is not in the text index at all. Running it would `;
  out += `have produced a number with no relationship to the real answer.\n\n`;
  out += `**What to do:**\n`;
  // Each cause gets its own fix. This used to be one "re-run once the xref bridge is
  // available … set bridge.xrefDbName" for all of them, which told a failed query
  // that the bridge it had just used was missing, and a disconnected bridge to set
  // a database name that was not the problem.
  const advice = bridgeFallbackAdvice(status, context) || (status === 'error'
    ? (isSqliteXref(xref) ? SQLITE_ERROR_ADVICE : 'Check the bridge log for why the cross-reference query failed, then re-run')
    : 'Ensure the C# bridge exe is built and D365FO metadata is accessible ' +
      '(`.mcp.json` → `context.packagePath`), then re-run');
  out += `- ${advice}\n`;
  if (suggestion) {
    out += `- Or pass the explicit AOT path as \`targetName\`: \`${suggestion}\`\n`;
  }
  out += `- Confirm the name with \`search\`/\`get_object_info\` — a misspelling is indistinguishable from a miss\n`;
  return { content: [{ type: 'text', text: out }] };
}

/**
 * The write-only companion's answer wherever full mode would run the name-based
 * index scan. In the hybrid deployment the shared read-only server holds the
 * symbol index and the local companion holds the C# bridge, so the companion's
 * index is an empty in-memory stub: the scan would search nothing and report a
 * zero that means "never searched". The shared server can run that scan, so
 * point there instead.
 */
function companionPointer(
  targetName: string,
  status: 'empty' | 'error' | 'unavailable',
  reason: string,
  extra: string[] = [],
): { content: Array<{ type: 'text'; text: string }>; isError: boolean } {
  let out = `# References to \`${targetName}\`\n\n`;
  out += status === 'empty'
    ? `**Result:** no cross-references on this machine — this is NOT proof that it is unused\n\n`
    : `**Result:** not answered here — this is NOT a count of zero\n\n`;
  out += `This server runs in write-only mode, the local companion of a hybrid setup. It answers ` +
    `\`find_references\` only from this machine's cross-reference database (DYNAMICSXREFDB, through the ` +
    `C# bridge) and has no symbol index for a name-based search. Here, ${reason}.\n\n`;
  out += `**What to do:**\n`;
  out += `- Call \`find_references\` with the same arguments on the shared (read-only) server: it searches its symbol index by name\n`;
  for (const line of extra) out += `- ${line}\n`;
  return { content: [{ type: 'text', text: out }], isError: status === 'error' };
}

interface Reference {
  file: string;
  model: string;
  line?: number;
  context: string;
  referenceType: 'call' | 'extends' | 'implements' | 'field-access' | 'instantiation' | 'type-reference';
  caller?: string;
}

/**
 * An argument the tool does not take, refused with the ones it publishes.
 *
 * FindReferencesArgsSchema is a plain z.object(), which strips unknown keys:
 * `offset` (there is no paging) returned the first rows again as if it had
 * worked, and a misspelt `limt` was dropped the same way. Accepted are the
 * keys the arguments schema parses (also its unpublished aliases); the reply
 * lists the published ones.
 */
function refuseUnknownArguments(args: unknown) {
  if (!args || typeof args !== 'object') return null;
  const accepted = Object.keys(FindReferencesArgsSchema.shape);
  const unknown = Object.keys(args).filter(k => !accepted.includes(k));
  if (unknown.length === 0) return null;
  const names = unknown.map(k => `\`${k}\``).join(', ');
  const published = Object.keys(findReferencesToolSchema.inputSchema.properties).join(', ');
  const text = `find_references does not take ${names}: nothing was looked up. Its parameters: ${published}.`;
  return { content: [{ type: 'text', text }], isError: true };
}

/**
 * A menu item's where-used from the xref DB leaves out the menus that hold it (a
 * menu extension's element names the item in <MenuItemName>, and where-used came
 * back 0 although one did), so a menu-item lookup also reports its placements,
 * read from the AxMenu / AxMenuExtension files.
 */
/** Whether a query of the index scan stopped before its last row, so that the count is a lower bound. */
interface ScanState { cut: boolean }

/** Room of an index-scan answer for all but its rows: its notes, the summaries and the forms. */
const SCAN_NOTES_CHARS = 4_000;

/** Forms listed beside the references to a table; the answer gives their total. */
const SCAN_FORM_ROWS = 20;

/** `"limit":1000,"limitedBy":"source",` in structuredContent, which the sized answer does not have yet. */
const LIMIT_FACTS_CHARS = 40;

export async function findReferencesTool(
  request: CallToolRequest,
  context: XppServerContext,
  mode: ServerMode = SERVER_MODE,
) {
  const refused = refuseUnknownArguments(request.params.arguments);
  if (refused) return refused;
  const placements = await menuPlacementsText(request, context);
  // The xref reply is sized to the reply cap, less room for the placements, so
  // the cap cuts neither.
  const cap = getCapForTool('find_references');
  // The room is taken as `notes`, the larger form of the placements.
  const placementsSize = noteSize(placements?.text);
  const inReports = reportUsesOf(request, context);
  const reportsSize = inReports ? noteSize(reportUsesText(inReports.found, inReports.limit)) + REPORT_TOTAL_CHARS : 0;
  const budget = cap === 'uncapped' ? Number.POSITIVE_INFINITY : cap - placementsSize - reportsSize - LIMIT_FACTS_CHARS;
  const reply: any = await findReferencesCore(request, context, mode, budget);
  const limit = FindReferencesArgsSchema.safeParse(request.params.arguments).data?.limit;
  if (limit !== undefined && reply?.structuredContent?.listed !== undefined) reply.structuredContent.limit = limit;
  const result: any = inReports ? withReportUses(reply, inReports.found, inReports.limit) : reply;
  if (!placements) return result;
  const first = result?.content?.[0];
  if (first?.type === 'text' && !(result.isError && placements.count === 0)) {
    first.text = `${first.text}${placements.text}`;
  }
  return result;
}

/** The reports that use the target. Null for a target or question that reports are no part of. */
function reportUsesOf(request: CallToolRequest, context: XppServerContext) {
  const parsed = FindReferencesArgsSchema.safeParse(request.params.arguments);
  // A report is declarative metadata: not part of a code-only answer.
  if (!parsed.success || parsed.data.referencedFrom === 'code') return null;
  const { targetName, name, targetType, ownerName, limit } = parsed.data;
  const target = reportTarget((targetName ?? name)!, targetType, ownerName);
  const db = target && context.symbolIndex?.getReadDb?.();
  if (!db) return null;
  return { found: findReportUses(db, target), limit };
}

/**
 * The menu placements a menu-item or menu lookup appends, read before the lookup so the
 * xref reply can be sized around them. Null when none are appended.
 */
async function menuPlacementsText(
  request: CallToolRequest,
  context: XppServerContext,
): Promise<{ text: string; count: number } | null> {
  const parsed = FindReferencesArgsSchema.safeParse(request.params.arguments);
  // Menu placements are declarative metadata: not part of a code-only answer.
  if (!parsed.success || parsed.data.referencedFrom === 'code') return null;
  const { targetType } = parsed.data;
  if (targetType !== 'menu-item' && targetType !== 'menu') return null;
  const target = (parsed.data.targetName ?? parsed.data.name)!.trim();
  if (!target || target.startsWith('/')) return null;
  try {
    const found = await (targetType === 'menu' ? findMenuPlacements : findMenuItemPlacements)(target, context.symbolIndex);
    // The xref DB lists a menu item's menus only as of the last build with cross-references, and for
    // a menu it is not asked for them: do not leave its count standing alone.
    const note = '\n> ℹ️ The placements below are read from the AxMenu / AxMenuExtension files' +
      `${targetType === 'menu' ? ' and are not part of the count above' : '; the count above can include the same ones'}.\n`;
    return { text: `${note}\n${renderPlacements(target, found).join('\n')}\n`, count: found.placements.length };
  } catch {
    return null; /* the placement scan is an addition, never the reason a where-used fails */
  }
}

async function findReferencesCore(
  request: CallToolRequest,
  context: XppServerContext,
  mode: ServerMode,
  budget = Number.POSITIVE_INFINITY,
) {
  try {
    const args = FindReferencesArgsSchema.parse(request.params.arguments);
    const { symbolIndex } = context;
    const { targetType, scope, limit, includeContext, ownerName, referencedFrom } = args;
    const targetName = (args.targetName ?? args.name)!; // accept "name" alias
    // The bridge when it has DYNAMICSXREFDB, else the SQLite export, else none (xrefSource.ts).
    const xref = xrefSource(context);
    const sourceLabel = xrefSourceLabel(xref);

    // LABEL where-used — route to the xref bridge with a "/Labels/@…" path.
    // Every referencing object type (tables, forms, EDTs, enums, reports, menu
    // items, security objects, views, maps, …) comes back — most label uses are
    // declarative metadata (captions, field/EDT labels), not X++ code.
    const labelPath = resolveLabelTarget(targetName, targetType);
    if (labelPath) {
      const gap = coverageGapText(await getXrefCoverage(xref, symbolIndex?.getReadDb?.()), null, targetName, limit, false);
      // Neither a total nor a 0 of the database stands without the uses it does not record.
      const indexDb = symbolIndex?.getReadDb?.();
      const indexed = findIndexedLabelUses(indexDb, targetName);
      const notIndexed = indexed ? '' : whyNotIndexed(indexDb);
      let more = indexed;
      const outcome = await tryBridgeReferences(xref, labelPath, limit, targetName, 'label', referencedFrom, (references, complete) => {
        more = indexed && withoutRecorded(indexed, references, complete);
        return budget - noteSize(gap) - noteSize(more ? indexedLabelUsesText(more, referencedFrom, limit) : notIndexed) - LABEL_TOTAL_CHARS;
      });
      if (outcome.status === 'ok') return appendText(more ? withIndexedLabelUses(outcome.result, more, referencedFrom, limit) : outcome.result, notIndexed + gap);
      if (outcome.status === 'empty') {
        if (indexed) {
          return labelAnswerFromIndex(targetName, indexed, {
            from: referencedFrom, limit, budget, source: `symbol index (${sourceLabel} has none)`, note: gap });
        }
        return { content: [{ type: 'text', text:
          `# References to label \`${targetName}\`\n\n**Total References Found:** 0\n` +
          `_Source: ${sourceLabel}_\n\n` +
          `No references found. Verify the label id is written exactly as stored — ` +
          `\`@WAX2194\` (old format) or \`@LabelFile:LabelId\` (new format, e.g. \`@ApplicationPlatform:AbortButtonText\`). ` +
          `Use labels(action="search") to find the exact id from label text.\n${notIndexed}${gap}` }] };
      }
      // error / unavailable — the index has the uses in properties too, which the name-only
      // FTS scan below cannot see.
      const why = outcome.status === 'unavailable'
        ? `Here, ${bridgeFallbackReason('unavailable', context)}.`
        : isSqliteXref(xref)
          ? `The query on the xref SQLite file failed. ${SQLITE_ERROR_ADVICE}.`
          : 'The cross-reference query failed — check the bridge log.';
      const advice = bridgeFallbackAdvice(outcome.status, context);
      if (indexed) {
        return labelAnswerFromIndex(targetName, indexed, {
          from: referencedFrom, limit, budget, source: 'symbol index (no answer from a cross-reference database)',
          note: `\n> ${why}\n${advice ? `\n${advice}\n` : ''}` });
      }
      // An index from before label_uses. The developer's own models are small and on disk:
      // read them for the id rather than answer nothing. Standard models stay unsearched,
      // and the answer says so.
      if (scope !== 'standard') {
        const scan = await scanLabelReferencesOnDisk(targetName, symbolIndex as any).catch(() => null);
        if (scan && scan.filesRead > 0) {
          return { content: [{ type: 'text', text:
            renderLabelDiskScan(targetName, scan, limit, why) + (advice ? `\n${advice}\n` : '') }] };
        }
      }
      return { content: [{ type: 'text', text:
        `# References to label \`${targetName}\`\n\n` +
        `⚠️ Label where-used requires the cross-reference database (DYNAMICSXREFDB), available when ` +
        `the server runs in full mode with a UDE/local xref DB configured, or from an xref SQLite ` +
        `export (D365FO_XREF_SQLITE_PATH). ${why}\n\n` +
        `${notIndexed.trim()}\n` +
        (advice ? `\n${advice}\n` : '') }], isError: outcome.status === 'error' };
    }

    // Target shape: AOT path ("/Tables/SalesTable/Methods/initFromSalesQuotationTable"),
    // owner-qualified ("SalesTable.initFromSalesQuotationTable"), or bare name.
    // Strip trailing parens; "Enum::Value" is the X++ spelling of an enum value's Owner.member.
    const cleanTargetName = targetName.replace(/\(.*$/, '').trim().replace('::', '.');
    const isAotPath = cleanTargetName.startsWith('/');

    let owner: string | null = ownerName?.trim() || null;
    let memberName = cleanTargetName;
    if (!isAotPath && cleanTargetName.includes('.')) {
      const dot = cleanTargetName.lastIndexOf('.');
      owner = owner ?? (cleanTargetName.slice(0, dot).trim() || null);
      memberName = cleanTargetName.slice(dot + 1).trim();
    }

    // An index or field group is a member of its table. Sent as a bare name, the bridge
    // expands it to "/Tables/<name>", "/Classes/<name>", … and matches nothing, which the
    // unsearchable-type answer then reported as an authoritative zero.
    if ((targetType === 'index' || targetType === 'field-group') && !owner && !isAotPath) {
      const what = targetType === 'index' ? 'a table index' : 'a field group';
      return { content: [{ type: 'text', text:
        `# References to \`${cleanTargetName}\`\n\n` +
        `**Target Type:** ${targetType}\n` +
        `**Result:** not searched — this is NOT a count of zero\n\n` +
        `${what[0].toUpperCase()}${what.slice(1)} is looked up under its table. Pass \`Table.${cleanTargetName}\` ` +
        `as targetName (e.g. \`CustTable.AccountIdx\`) or set \`ownerName\`.\n` }] };
    }

    // parentObjectName powers the cross-type ("you used a form name as a class") hint,
    // which is only for a name looked up AS a class. The owner of a member is not one:
    // a field's owner is a table, and a method's may be a table, form or view as well.
    let parentObjectName: string | null = null;
    if (targetType === 'class') {
      parentObjectName = owner ?? memberName;
    } else if (targetType === 'method' && !owner) {
      parentObjectName = memberName;
    }

    const wantsMethod = !targetType || targetType === 'method' || targetType === 'all';
    // AOT child segments to scope an "Owner.member" target to. Default covers both
    // Methods and Fields since we don't know which the member is.
    const memberSegments: string[] = [];
    if (wantsMethod) memberSegments.push('Methods');
    if (!targetType || targetType === 'field' || targetType === 'all') memberSegments.push('Fields');

    // The DYNAMICSXREFDB bridge only scopes a member to its declaring type when given
    // a member-qualified path — a bare member name matches nothing there. When an owner
    // is known, resolve its container type and build "/<Container>/<Owner>/<Methods|Fields>/<member>".
    let bridgeTargets: string[] = [cleanTargetName];
    let memberScoped = false;
    // The enum of an "Enum::Value" target, for the name-based fallback below.
    let enumValueOwner: string | null = null;
    // Write-only mode has no index to find the [ExtensionOf] classes that add a
    // method to the owner, so a zero for "Owner.method" may miss those callers.
    let extensionMethodsUnresolved = false;
    const typeContainers = targetType ? TARGET_TYPE_TO_XREF_CONTAINER[targetType] : undefined;
    if (isAotPath) {
      memberScoped = /\/(Methods|Fields|EnumValues|TableIndexs|TableFieldGroups)\//.test(cleanTargetName);
    } else if (owner && targetType === 'enum') {
      // "Enum.Value": an enum's members are its values, "/Enums/<E>/EnumValues/<v>".
      bridgeTargets = [`/Enums/${owner}/EnumValues/${memberName}`];
      memberScoped = true;
      enumValueOwner = owner;
    } else if (owner && (targetType === 'index' || targetType === 'field-group')) {
      // Only when asked for: an index or field group very often has the name of a field of
      // the same table (1,751 tables have such a field group on a live database, 886 such an
      // index), so an untyped "Table.Name" must stay the field. X++ spells the segments
      // "TableIndexs" and "TableFieldGroups".
      const db = symbolIndex.getReadDb();
      const segment = targetType === 'index' ? 'TableIndexs' : 'TableFieldGroups';
      const allowed = targetType === 'index' ? ['Tables', 'Maps'] : ['Tables', 'Views', 'DataEntityViews', 'Maps'];
      const containers = resolveXrefContainers(db, owner).filter(c => allowed.includes(c));
      bridgeTargets = (containers.length > 0 ? containers : ['Tables'])
        .map(c => `/${c}/${owner}/${segment}/${memberName}`);
      memberScoped = true;
    } else if (owner && wantsMethod && /^[^.]+\.[^.]+$/.test(owner)) {
      // "Form.DataSource.method": the data source's own method, stored under the data
      // source by its name (not its table's).
      const [form, dataSource] = owner.split('.');
      bridgeTargets = [`/Forms/${form}/DataSources/${dataSource}/Methods/${memberName}`];
      memberScoped = true;
    } else if (owner && memberSegments.length > 0) {
      const db = symbolIndex.getReadDb();
      const paths = resolveXrefContainers(db, owner)
        .flatMap(c => memberSegments.map(seg => `/${c}/${owner}/${seg}/${memberName}`));
      // Untyped "Owner.member" on an enum can only be one of its values.
      if (targetType !== 'method' && targetType !== 'field' && isEnumName(db, owner)) {
        paths.push(`/Enums/${owner}/EnumValues/${memberName}`);
        enumValueOwner = owner;
      }
      // Owner not indexed — hand the qualified name to the bridge to resolve across container types.
      bridgeTargets = paths.length > 0 ? paths : [`${owner}.${memberName}`];
      // A method an [ExtensionOf] class adds to the owner lives under that class.
      if (wantsMethod) {
        for (const ext of extensionClassesDeclaring(db, owner, memberName)) {
          bridgeTargets.push(`/Classes/${ext}/Methods/${memberName}`);
        }
        extensionMethodsUnresolved = mode === 'write-only';
      }
      memberScoped = true;
    } else if (typeContainers && !cleanTargetName.includes('/')) {
      bridgeTargets = typeContainers.map(c => `/${c}/${cleanTargetName}`);
    } else if (wantsMethod && targetType !== 'all') {
      // Only the index knows which types declare a bare method name; the bridge would
      // read it as a type name and match nothing.
      if (mode === 'write-only' && targetType === 'method') {
        return companionPointer(targetName, 'unavailable',
          'a bare method name needs the symbol index to find the types that declare it', [
            `Or pass \`Owner.${memberName}\` (or set \`ownerName\`), or an AOT path, to query the cross-reference database here`,
          ]);
      }
      // A bare method name, when it is not also a type name (then it stays a type
      // lookup): query the types that declare it, extension classes included.
      const db = symbolIndex.getReadDb();
      // Any object type counts, not only the ones that own members: an EDT or enum
      // named like some method must stay a type lookup.
      const isTypeName = targetType !== 'method' && detectObjectTypeInDb(db, memberName).length > 0;
      const paths = isTypeName ? null : declaringMethodPaths(db, memberName);
      if (paths) {
        bridgeTargets = paths;
        memberScoped = true;
      }
    }

    // Try C# bridge first (DYNAMICSXREFDB — live cross-references)
    // A database without some custom models gets a note on every answer it gives, a zero
    // above all. Its room comes out of the budget, so the reply cap does not cut it.
    const gap = coverageGapText(
      await getXrefCoverage(xref, symbolIndex.getReadDb()), symbolIndex.getReadDb(), memberName, limit, referencedFrom !== 'metadata');
    const bridgeOutcome = await tryBridgeReferences(
      xref, bridgeTargets, limit, targetName, 'default', referencedFrom, budget - noteSize(gap));
    if (bridgeOutcome.status === 'ok') return appendText(bridgeOutcome.result, gap);

    // For a member-scoped lookup, the bridge is authoritative only on a clean 'empty'.
    // On 'error'/'unavailable' fall through to the FTS heuristic instead of reporting
    // a confident "0 references" we can't stand behind.
    if (memberScoped && bridgeOutcome.status === 'empty') {
      return appendText(extensionMethodsUnresolved && owner
        ? buildOwnerOnlyEmptyResult(targetName, owner, memberName, bridgeTargets, sourceLabel)
        : buildScopedEmptyResult(targetName, bridgeTargets, sourceLabel), gap);
    }

    // Declarative metadata references are only in the xref DB: the scan below reads
    // X++ source, so it would answer "0" for a question it cannot see into.
    if (referencedFrom === 'metadata') {
      const status = bridgeOutcome.status;
      // 'empty': the xref database WAS queried and had no rows for the resolved path(s).
      // "Nothing was looked up" would be false; it is a zero, as far as those paths go.
      if (status === 'empty') {
        let out = `# References to \`${targetName}\`\n\n**Total:** 0 reference(s) found\n` +
          `_Source: ${sourceLabel} — declarative metadata references_\n\n` +
          (targetType === 'menu'
            ? `The cross-reference database was queried and matched no rows. ${MENU_LOOKUP_SCOPE} `
            : `The cross-reference database has no references to this target, from metadata or from X++ code. `) +
          `Resolved xref path(s):\n`;
        for (const t of bridgeTargets) out += `- \`${t}\`\n`;
        out += `\nIf you expected results, check the name and \`targetType\`. The cross-references are only as ` +
          `current as this machine's last Visual Studio build with cross-references.\n`;
        return { content: [{ type: 'text', text: out + gap }] };
      }
      const advice = bridgeFallbackAdvice(status, context);
      return { content: [{ type: 'text', text:
        `# References to \`${targetName}\`\n\n` +
        `⚠️ References from declarative metadata (form data sources, relations, EDTs, data entity ` +
        `mappings, menu items, …) are recorded only in the cross-reference database (DYNAMICSXREFDB, ` +
        `or an xref SQLite export), and ${bridgeFallbackReason(status, context, xref)}. ` +
        `Nothing was looked up, so this is NOT a count of zero.\n` +
        (advice ? `\n${advice}\n` : '') }], isError: status === 'error' };
    }

    // The scan below has no branch for edt/form/query/view/report, so for those a
    // "0" would mean "not searched" rather than "not found". Say that outright
    // instead of running a scan that structurally cannot see their usages.
    if (targetType && !FALLBACK_SEARCHABLE_TYPES.has(targetType)) {
      return appendText(
        describeUnsearchableType(targetName, targetType, bridgeOutcome.status, context, sourceLabel, xref),
        bridgeOutcome.status === 'empty' ? gap : '');
    }

    // Write-only mode: the scan below would run over an empty index.
    if (mode === 'write-only') {
      const status = bridgeOutcome.status;
      const extra: string[] = [];
      const advice = bridgeFallbackAdvice(status, context);
      if (advice) extra.push(advice);
      if (status === 'error') {
        extra.push(isSqliteXref(xref) ? SQLITE_ERROR_ADVICE : 'Check the bridge log for why the cross-reference query failed');
      }
      if (status === 'empty' && !memberScoped && !isAotPath) {
        extra.push(`If \`${memberName}\` is a method, pass \`Owner.${memberName}\` (or set \`ownerName\`): ` +
          `a bare name is looked up here as a type`);
      }
      if (status === 'empty') {
        extra.push('This machine\'s cross-references are only as current as its last Visual Studio build ' +
          'with cross-references');
      }
      return companionPointer(targetName, status, bridgeFallbackReason(status, context, xref), extra);
    }

    // FTS fallback (xref bridge unavailable) — name-based heuristic, cannot scope
    // a method to its declaring type; match on the bare member name.
    const ftsName = isAotPath
      ? (cleanTargetName.split('/').pop() || cleanTargetName)
      : memberName;
    const references: Reference[] = [];
    let totalReferences = 0;
    // The queries stop at a number of rows. One more than `limit` tells a full list from a cut one.
    const scan: ScanState = { cut: false };
    const scanRows = limit + 1;

    // 1. Search for method calls
    if (!targetType || targetType === 'method' || targetType === 'all') {
      const methodRefs = findMethodReferences(symbolIndex, ftsName, scope, scanRows, scan);
      references.push(...methodRefs);
    }

    // 2. Search for class references (extends, implements, instantiations)
    if (!targetType || targetType === 'class' || targetType === 'all') {
      const classRefs = findClassReferences(symbolIndex, ftsName, scope, scanRows, scan);
      references.push(...classRefs);
    }

    // 3. Search for table references (select statements, table buffers)
    if (!targetType || targetType === 'table' || targetType === 'all') {
      const tableRefs = findTableReferences(symbolIndex, ftsName, scope, scanRows, scan);
      references.push(...tableRefs);
    }

    // 4. Search for field references
    if (!targetType || targetType === 'field' || targetType === 'all') {
      const fieldRefs = findFieldReferences(symbolIndex, ftsName, scope, scanRows, scan);
      references.push(...fieldRefs);
    }

    // 5. Search for enum references
    if (!targetType || targetType === 'enum' || targetType === 'all') {
      // An enum value is written "Enum::Value" in code: search the enum, keep that value.
      const enumRefs = enumValueOwner
        ? findEnumReferences(symbolIndex, enumValueOwner, scope, scanRows, scan, memberName)
        : findEnumReferences(symbolIndex, ftsName, scope, scanRows, scan);
      references.push(...enumRefs);
    }

    // 6. The previews cannot show a call site past line 10 of its caller, and
    // intra-type calls are where that bites hardest. Recover them from the
    // declaring type's own source — one indexed lookup and up to three files.
    const intraTypeRefs = wantsMethod
      ? scanDeclaringTypeSource(symbolIndex, ftsName, limit, owner).filter(
          // Same call site already reported from the index. The two paths cut
          // different windows around it (±1 line here, ±2 there), so equal
          // contexts never matched and every call both found was listed twice.
          // Compared by the call line, not the whole window: a call on the first
          // line of a method body takes its leading line from the FILE here but
          // has none in the indexed body, so the window is not a substring there.
          r => {
            const callLine = r.context.split('\n').find(l => callOf(ftsName).test(l))?.trim();
            return !references.some(
              existing => existing.file === r.file && (existing.context.includes(r.context) || (!!callLine && existing.context.includes(callLine))),
            );
          },
        )
      : [];
    references.push(...intraTypeRefs);

    // MODEL_SCOPE: references in custom models outside the scope are counted, not listed.
    const scopedRefs = applyModelScope(references, r => r.model);
    references.splice(0, references.length, ...scopedRefs.kept);

    totalReferences = references.length;
    // The text and the JSON list the same rows, as many as fit beside the rest of the answer (#1569).
    const asData = (r: Reference) => ({
      file: r.file,
      model: r.model,
      ...(r.line ? { line: r.line } : {}),
      ...(r.caller ? { caller: r.caller } : {}),
      referenceType: r.referenceType,
      ...(includeContext && r.context ? { context: r.context } : {}),
    });
    const wantedReferences = references.slice(0, limit);
    // The markdown of a row in the text is about as long as its field names in the JSON.
    const rowSizes = wantedReferences.map(r => JSON.stringify(asData(r)).length + 5);
    const limitedReferences = wantedReferences.slice(0, fitCount(wantedReferences.length, budget - SCAN_NOTES_CHARS,
      n => rowSizes.slice(0, n).reduce((a, b) => a + b, 0)));
    const atLeast = scan.cut && totalReferences > 0;
    const scanFacts = listFacts({
      total: totalReferences, listed: limitedReferences.length, limit, totalIsLowerBound: atLeast,
      advice: {
        limit: 'Raise `limit`, or narrow the target (`Owner.member`, `targetType`).',
        source: 'The scan stopped at a number of methods that depends on `limit`: raise it to read more of them.',
        size: 'A higher `limit` lists no more rows. Narrow the target (`Owner.member`, `targetType`)' +
          `${includeContext ? ', or pass `includeContext=false`' : ''}.`,
      },
    });
    const summary = generateReferenceSummary(limitedReferences);

    let output = `# References to \`${targetName}\`\n\n`;
    output += `**Total References Found:** ${atLeast ? 'at least ' : ''}${totalReferences}\n`;
    output += `**Showing:** ${limitedReferences.length} results\n`;
    if (scanFacts.limitedBy) output += `> ✂️ ${factsText(scanFacts).replace(/\n/g, '\n> ')}\n`;
    if (targetType) {
      output += `**Target Type:** ${targetType}\n`;
    }
    output += `**Scope:** ${scope}\n`;
    const fullSource = methodSourceFtsReady(symbolIndex.getReadDb());
    output += `_Source: name-based index scan — ${bridgeFallbackReason(bridgeOutcome.status, context, xref)}; heuristic, not scoped to a declaring type.` +
      `${fullSource ? ' Searched the complete method source (index.methodSourceFts).' : ''}_\n`;
    const advice = bridgeFallbackAdvice(bridgeOutcome.status, context);
    if (advice) output += `> ℹ️ ${advice}\n`;
    if (intraTypeRefs.length > 0) {
      output += `_${intraTypeRefs.length} of these came from reading the declaring type's source directly — ` +
        `the index only previews a method's first 10 lines, so calls below that are invisible to the scan above._\n`;
    }
    if (wantsMethod && !isAotPath) {
      // The note used to print only when no owner was given, so a caller who DID
      // scope the lookup got an unscoped answer that looked scoped — the worse of
      // the two cases, and the one silently ignoring the parameter it accepted.
      output += owner
        ? `> ⚠️ \`ownerName\` could NOT be honoured: this fallback matches the bare method name, ` +
          `so a same-named method on an unrelated type is counted as a hit. Only the xref bridge ` +
          `can scope a member to its declaring type.\n`
        : `> ℹ️ This counts every method named \`${ftsName}\` regardless of owner. For a type-scoped where-used, pass \`ownerName\` or qualify as \`Owner.${ftsName}\`.\n`;
    }
    // A table is referenced from metadata as much as from code, and this scan
    // sees only code — the same reason an EDT gets "inconclusive" above. A table
    // still has code references worth counting, so say what the number leaves out.
    const tableTarget = targetType === 'table' ||
      (!targetType && !isAotPath && resolveXrefContainers(symbolIndex.getReadDb(), ftsName).includes('Tables'));
    // form_datasources records which base forms bind this table, so the fallback can list
    // them; form extensions are not indexed.
    // Form data sources are metadata: left out of a code-only answer.
    const formsUsingTable = tableTarget && referencedFrom !== 'code'
      ? findFormsUsingTable(symbolIndex.getReadDb(), ftsName, Math.min(limit, SCAN_FORM_ROWS))
      : null;
    if (tableTarget && referencedFrom !== 'code') {
      output += `> ⚠️ For a table this counts X++ code only. Its declarative references — ` +
        `relations, data entity mappings, fields bound on forms — are recorded only in the cross-reference ` +
        `database, and ${bridgeFallbackReason(bridgeOutcome.status, context, xref)}.` +
        (formsUsingTable?.indexed
          ? ` Its form data sources are listed below from the index (base forms only: form extensions, ` +
            `views and maps are not covered).`
          : ` Its form data sources are not available from this index.`) +
        `\n`;
    }
    output += modelScopeNote(scopedRefs);
    output += `\n`;
    if (formsUsingTable) output += renderFormsUsingTable(ftsName, formsUsingTable);

    // Detect when the caller used a form/table/view name as if it were a class
    const typeMismatchSection = parentObjectName
      ? buildObjectTypeMismatchMessage(symbolIndex.getReadDb(), parentObjectName)
      : '';

    if (limitedReferences.length === 0) {
      // A zero from this path is NOT evidence of anything. The xref bridge is
      // down, so the answer comes from a name scan over whatever source the index
      // extracted — and if the target's own source was never extracted, the scan
      // had nothing to match in the first place. Reported live on the VM: an
      // agent read `Total References Found: 0 … Symbol might be unused` for a
      // method with two real call sites, and acted on it.
      output += `${formsUsingTable && formsUsingTable.total > 0 ? 'No X++ code references found' : 'No references found'} for \`${targetName}\` — **this is not evidence that it is unused.**\n\n`;
      if (fullSource) {
        output += `⚠️ Because ${bridgeFallbackReason(bridgeOutcome.status, context, xref)}, call sites were matched by name ` +
          `against the complete source of every indexed method (index.methodSourceFts). Code that is not in the ` +
          `index (an unindexed model, form extensions) and references made only from metadata cannot be seen.\n\n`;
      } else {
        output += `⚠️ Because ${bridgeFallbackReason(bridgeOutcome.status, context, xref)}, call sites are matched against each method's indexed ` +
          `\`source_snippet\`, which holds only its FIRST TEN LINES. A call on line 11 or later of its ` +
          `caller cannot be seen from here, and long methods are exactly where calls hide. The declaring ` +
          `type's own source was read directly and had none either, which is the strongest statement ` +
          `this run can make. Turn on \`index.methodSourceFts\` (METHOD_SOURCE_FTS=true) and rebuild the index ` +
          `to search whole methods.\n\n`;
      }
      output += `**Before treating this as "unused":**\n`;
      output += `- Re-run once the xref bridge (DYNAMICSXREFDB) is available; it is the only authoritative where-used\n`;
      if (!fullSource) {
        output += `- Read the callers you suspect — a caller in another type is still invisible past its tenth line\n`;
      }
      output += `- Confirm the name and spelling with \`search\`/\`get_object_info\` — a wrong name also returns zero here\n`;
      if (typeMismatchSection) {
        output += `\n${typeMismatchSection}`;
      }
    } else {
      const byType = groupByReferenceType(limitedReferences);

      output += `## 📊 Summary by Type\n\n`;
      for (const [type, refs] of Object.entries(byType)) {
        output += `- **${type}**: ${refs.length} reference(s)\n`;
      }
      output += `\n`;

      // Show top callers
      if (summary.topCallers.length > 0) {
        output += `## 🔝 Top Callers\n\n`;
        for (const caller of summary.topCallers.slice(0, 10)) {
          output += `- **${caller.caller}** (${caller.count} call(s))\n`;
        }
        output += `\n`;
      }

      output += `## 📍 All References\n\n`;
      for (const ref of limitedReferences) {
        output += `### ${ref.referenceType} in \`${ref.file}\`\n\n`;
        output += `**Model:** ${ref.model}\n`;
        if (ref.caller) {
          output += `**Caller:** ${ref.caller}\n`;
        }
        if (includeContext && ref.context) {
          output += `\n**Context:**\n\`\`\`xpp\n${ref.context}\n\`\`\`\n`;
        }
        output += `\n`;
      }

      // Show even when references were found — they might be fuzzy-match false positives
      if (typeMismatchSection) {
        output += `\n---\n\n${typeMismatchSection}`;
      }
    }

    const finalResult = {
      content: [
        {
          type: 'text',
          text: output,
        },
      ],
      structuredContent: {
        source: 'index-scan',
        listed: limitedReferences.length,
        ...(limitedReferences.length > 0 ? {
          returnedByType: Object.fromEntries(
            Object.entries(groupByReferenceType(limitedReferences)).map(([type, refs]) => [type, refs.length])),
        } : {}),
        references: limitedReferences.map(asData),
      },
    };

    return finalResult;
  } catch (error) {
    // A schema issue is the caller's to fix: name the argument, not zod's JSON.
    const message = error instanceof z.ZodError
      ? error.issues.map(i => `${i.path.length ? `\`${i.path.join('.')}\` ` : ''}${i.message}`).join('; ')
      : error instanceof Error ? error.message : 'Unknown error';
    return {
      content: [
        {
          type: 'text',
          text: `Error finding references: ${message}`,
        },
      ],
      isError: true,
    };
  }
}

/**
 * A cross-reference answer from a database that holds nothing for some custom models
 * (xrefCoverage.ts) gets a warning and the symbol index's matches in exactly those
 * models. Custom models are small, so their method bodies are read in full (`source`),
 * not just the ten-line preview.
 */
export function withCoverageGap<T extends { content: Array<{ type: string; text?: string }> }>(
  result: T,
  coverage: XrefCoverage | null,
  rdb: any,
  name: string,
  limit: number,
): T {
  return appendText(result, coverageGapText(coverage, rdb, name, limit));
}

/** Matches of the symbol index listed for the missing models, whatever `limit` says. */
const GAP_ROWS = 50;

/** The text withCoverageGap appends, '' when no model is missing. `withMatches` off: the warning alone. */
function coverageGapText(coverage: XrefCoverage | null, rdb: any, name: string, limit: number, withMatches = true): string {
  if (!coverage || coverage.missing.length === 0) return '';
  let extra = `\n${coverageWarning(coverage)}`;
  if (!withMatches) return extra;
  const hits = indexMatchesInModels(rdb, name, coverage.missing, Math.min(limit, GAP_ROWS));
  if (hits.rows.length > 0) {
    extra += `\n## From the symbol index: ${coverage.missing.join(', ')}\n\n` +
      `_Name match in the full method source of the models the cross-reference database leaves out. ` +
      `Heuristic: not scoped to a declaring type._\n\n`;
    for (const r of hits.rows) extra += `- ${r.parent_name}.${r.name} [${r.model}]\n`;
    if (hits.total > hits.rows.length) extra += `- … ${hits.total - hits.rows.length} more\n`;
  } else {
    extra += `\nThe symbol index has no method in ${coverage.missing.join(', ')} that mentions \`${name}\`.\n`;
  }
  return extra;
}

/** `result` with `text` after its first text block. */
function appendText<T extends { content: Array<{ type: string; text?: string }> }>(result: T, text: string): T {
  if (!text || !result.content?.[0]?.text) return result;
  const [first, ...rest] = result.content;
  return { ...result, content: [{ ...first, text: `${first.text}${text}` }, ...rest] };
}

/** The characters `text` takes in a reply, as `notes` of structuredContent: its larger form. */
const noteSize = (text: string | undefined): number => (text ? JSON.stringify(answerNotes(text)).length : 0);

/** Methods in `models` whose full source names `name` as a whole word. */
function indexMatchesInModels(
  rdb: any,
  name: string,
  models: string[],
  limit: number,
): { rows: Array<{ name: string; parent_name: string; model: string }>; total: number } {
  if (!name || models.length === 0) return { rows: [], total: 0 };
  try {
    const rows = rdb.prepare(
      `SELECT name, parent_name, model, source, source_snippet FROM symbols
        WHERE type IN ('method', 'form-method') AND model IN (${models.map(() => '?').join(', ')})
          AND COALESCE(source, source_snippet) LIKE ? ESCAPE '\\'
        ORDER BY model, parent_name, name`,
    ).all(...models, `%${name.replace(/[%_\\]/g, c => `\\${c}`)}%`) as any[];
    const word = new RegExp(`\\b${escapeRegExp(name)}\\b`, 'i');
    const matched = rows.filter(r => word.test(bodyOf(r)));
    return { rows: matched.slice(0, limit), total: matched.length };
  } catch {
    return { rows: [], total: 0 };
  }
}

/**
 * Run an FTS5 search on source_snippet (and optionally extra columns) for method symbols.
 * Dramatically faster than `source_snippet LIKE '%term%'` — uses the pre-built FTS index.
 * FTS5 tokenizes on non-word characters (., :, (, ), etc.) so the bare symbol name matches
 * all surrounding call patterns (.name(, ::name(, new name(, etc.).
 * Falls back to an empty array when the FTS query fails (e.g. single-char or reserved word).
 */
function ftsMethodSearch(db: any, term: string, limit: number, scan: ScanState, extraColumns?: string): any[] {
  // Strip chars that would break FTS5 query syntax
  const safe = term.replace(/["\(\)\\]/g, '').trim();
  if (!safe) return [];
  const cols = extraColumns ? `{source_snippet ${extraColumns}}` : '{source_snippet}';
  const ftsQuery = `${cols} : "${safe}"`;
  // With index.methodSourceFts the complete method body is searched as well, so a
  // call on line 11 or later of its caller is found.
  const fullSource = methodSourceFtsReady(db);
  // Let FTS drive the join. Two OR-ed IN lists can make SQLite walk every method
  // by type for a rare name, and even one IN list collects every hit before LIMIT.
  // Both FTS cursors yield ordered rowids, so SQLite can merge the UNION as it
  // goes, counting a method found in both its preview and body only once.
  const hits = fullSource
    ? `SELECT rowid AS id FROM symbols_fts WHERE symbols_fts MATCH ?
       UNION
       SELECT rowid AS id FROM ${METHOD_SOURCE_FTS_TABLE} WHERE ${METHOD_SOURCE_FTS_TABLE} MATCH ?
       ORDER BY id`
    : 'SELECT rowid AS id FROM symbols_fts WHERE symbols_fts MATCH ?';
  try {
    const stmt = db.prepare(`
      SELECT s.name, s.parent_name, s.file_path, s.model, s.source_snippet, s.source
      FROM (${hits}) hits CROSS JOIN symbols s ON s.id = hits.id
      WHERE s.type IN ('method', 'form-method')
      LIMIT ?
    `);
    const rows = (fullSource ? stmt.all(ftsQuery, `"${safe}"`, limit) : stmt.all(ftsQuery, limit)) as any[];
    if (rows.length >= limit) scan.cut = true;
    return rows;
  } catch {
    return [];
  }
}

/**
 * True when the index has a filled full-source FTS table (index.methodSourceFts): the
 * table exists and a build recorded filling it. An empty table must not be searched,
 * or its silence would read as "no caller".
 */
export function methodSourceFtsReady(db: any): boolean {
  try {
    const built = db.prepare('SELECT value FROM _index_meta WHERE key = ?').get(METHOD_SOURCE_FTS_META);
    if (!built) return false;
    return !!db.prepare(`SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = ?`).get(METHOD_SOURCE_FTS_TABLE);
  } catch {
    return false;
  }
}

/**
 * The text a matched row's context is extracted from: the whole indexed body,
 * falling back to the ten-line preview.
 *
 * The FTS index covers `source_snippet`, not `source`, so what this can and
 * cannot FIND is unchanged — a caller whose first ten lines never mention the
 * name is still invisible, and fixing that means indexing `source` into
 * symbols_fts, which is a schema change and a re-index, not this.
 *
 * What it changes is what happens AFTER a match. The extractors were handed the
 * same ten lines FTS matched on, so a method that mentions the name in its
 * preview (a declaration, a comment, an early call) but makes the call being
 * reported further down yielded no context and was silently dropped from the
 * results — a row FTS had correctly matched, discarded at the rendering step.
 */
function bodyOf(row: { source?: string | null; source_snippet?: string | null }): string {
  return row.source || row.source_snippet || '';
}

/**
 * The blind spot this fallback cannot see out of, and the one read that covers
 * the commonest case.
 *
 * `source_snippet` is the method's FIRST TEN LINES — a preview, by construction
 * (xmlParser.ts, enhancedParser.ts: "First 10 lines for preview"). The FTS
 * fallback matches against those previews, so a call site on line 11 or later of
 * ANY caller is structurally invisible to it. Measured on the VM:
 * `find_references(buildAdjustIn)` returned `Total References Found: 0 … Symbol
 * might be unused` while `WHSWorkExecuteDisplayAdjustIn.displayForm` — hundreds
 * of lines long — calls it twice; the single "hit" the tool did report on a
 * sibling method was that method's own declaration, which of course sits in its
 * own first ten lines.
 *
 * Intra-type calls are both the commonest miss and the cheapest to recover: the
 * declaring type is one indexed lookup away and its source is ONE file. This
 * reads that file and returns the real call sites, rather than telling the
 * caller to go and do it by hand.
 */
function scanDeclaringTypeSource(
  symbolIndex: any,
  methodName: string,
  limit: number,
  ownerName?: string | null,
): Reference[] {
  const found: Reference[] = [];
  if (!methodName) return found;
  try {
    const db = symbolIndex?.getReadDb?.();
    if (!db) return found;
    // Declaring types for this member — indexed by name, never a scan. Bounded:
    // a name shared by many types is exactly the unscoped case, and reading
    // every one of their files would cost more than the answer is worth.
    //
    // With an owner, only the owner is read. Without this, "find, owned by
    // ContosoTable" read the first three of the thousands of types declaring
    // `find` (never ContosoTable, as often as not) and listed THEIR calls.
    // parent_name is compared BINARY, on idx_parent_type_name, so the owner is
    // canonicalised to its indexed spelling first.
    let owner: string | undefined;
    if (ownerName?.trim()) {
      try { owner = canonicalSymbolName(db, ownerName.trim()); } catch { /* not resolvable: use as given */ }
      owner ??= ownerName.trim();
    }
    const owners = (owner
      ? db.prepare(
        `SELECT DISTINCT parent_name, file_path FROM symbols
         WHERE name = ? AND type = 'method' AND parent_name = ? AND file_path IS NOT NULL
         LIMIT 3`,
      ).all(methodName, owner)
      : db.prepare(
        `SELECT DISTINCT parent_name, file_path FROM symbols
         WHERE name = ? AND type = 'method' AND parent_name IS NOT NULL AND file_path IS NOT NULL
         LIMIT 3`,
      ).all(methodName)) as Array<{ parent_name: string; file_path: string }>;

    for (const owner of owners) {
      let source: string | undefined;
      // "Reachable but deliberately not read" is not the same as "cannot be
      // read": falling through to the index for an 8 MB owner would spend the
      // very cost this guard exists to refuse, just on a different source.
      let refusedByGuard = false;
      try {
        const file = resolveIndexedFilePath(owner.file_path);
        const stat = fs.statSync(file);
        // An AOT class file is source; anything enormous is not worth the read.
        if (stat.isFile() && stat.size <= 8_000_000) {
          source = fs.readFileSync(file, 'utf-8');
        } else {
          refusedByGuard = true;
        }
      } catch { /* not reachable from here — try the index below */ }
      if (refusedByGuard) continue;

      // The file is a Windows-VM path, so on Azure the read above can never
      // succeed and this recovery returned nothing at all. The same bodies are
      // in the index — each scanned on its own, NOT concatenated: the rows come
      // back in no particular order, so a call on a body's first line would take
      // its leading context line from the closing brace of an unrelated method
      // and show the agent source that does not exist anywhere.
      let texts: string[];
      if (source !== undefined) {
        texts = [source];
      } else {
        const bodies = readIndexedMethodSources(db, owner.parent_name);
        if (bodies.size === 0) continue;
        texts = [...bodies.values()].map(m => m.source);
      }

      const call = callOf(methodName);
      const qualifiedCall = new RegExp(`::\\s*${escapeRegExp(methodName)}\\s*\\(`, 'i');
      for (const text of texts) {
        if (found.length >= limit) break;
        const lines = text.split('\n');
        for (let i = 0; i < lines.length && found.length < limit; i++) {
          // `this.m(` and `Type::m(` are calls; `m(` alone would match the
          // declaration and every same-named member in the file.
          if (!/\bthis\s*\.\s*\w+\s*\(/.test(lines[i]) && !qualifiedCall.test(lines[i])) continue;
          if (!call.test(lines[i])) continue;
          found.push({
            file: owner.file_path,
            model: '',
            context: lines.slice(Math.max(0, i - 1), Math.min(lines.length, i + 2)).join('\n').trim(),
            referenceType: 'call',
            caller: owner.parent_name,
          });
        }
      }
    }
  } catch {
    // Best-effort recovery — it must never turn a degraded answer into no answer.
  }
  return found;
}

function findMethodReferences(symbolIndex: any, methodName: string, _scope: string, limit: number, scan: ScanState): Reference[] {
  const references: Reference[] = [];
  const rdb = symbolIndex.getReadDb();

  const rows = ftsMethodSearch(rdb, methodName, limit * 3, scan, 'signature');

  for (const row of rows) {
    // Match on the preview, render from the whole body. FTS can only find a
    // method whose FIRST TEN LINES mention the name, but once it has, the call
    // being reported is often further down — and extracting context from the
    // preview then returned nothing, dropping a row FTS had correctly matched.
    // In the method's own body the first "name(" is its declaration, not a call.
    const isDeclaringMethod = typeof row.name === 'string' && row.name.toLowerCase() === methodName.toLowerCase();
    const context = extractMethodCallContext(bodyOf(row), methodName, isDeclaringMethod);
    if (context) {
      references.push({
        file: row.file_path,
        model: row.model,
        context: context,
        referenceType: 'call',
        caller: row.parent_name ? `${row.parent_name}.${row.name}` : row.name,
      });
    }
  }

  return references;
}

/**
 * "Which classes implement this interface", for the name-based fallback.
 *
 * `LIKE '%X%'` cannot seek, and LIMIT only ends the scan once enough rows matched —
 * so for a class, which nothing implements, the plain form reads every class row
 * on every call. The partial index idx_symbols_implements holds only the rows that
 * implement anything, and `implements_interfaces IS NOT NULL` (which changes no
 * result: NULL never matches LIKE) is the term that makes it usable.
 *
 * INDEXED BY rather than left to the planner: with `type = 'class'` in the query
 * it prefers the idx_type_name seek, which is exactly the walk over every class
 * row this exists to avoid.
 *
 * Exported so the plan can be pinned by a test.
 */
export const CLASS_IMPLEMENTS_SQL = `
    SELECT name, file_path, model, implements_interfaces
    FROM symbols INDEXED BY idx_symbols_implements
    WHERE type = 'class'
      AND implements_interfaces IS NOT NULL
      AND implements_interfaces LIKE ?
    LIMIT ?
  `;

/**
 * The same lookup for a database that does not have the index yet. It is built in
 * the background on an existing database, and INDEXED BY fails to prepare until
 * it lands — so this is the statement the server ran before, and as fast.
 */
export const CLASS_IMPLEMENTS_SQL_NO_INDEX = `
    SELECT name, file_path, model, implements_interfaces
    FROM symbols
    WHERE type = 'class'
      AND implements_interfaces LIKE ?
    LIMIT ?
  `;

function prepareClassImplements(rdb: any): any {
  try {
    return rdb.prepare(CLASS_IMPLEMENTS_SQL);
  } catch {
    return rdb.prepare(CLASS_IMPLEMENTS_SQL_NO_INDEX);
  }
}

/**
 * Every spelling under which classes declare `className` as their base.
 *
 * X++ names are case-insensitive and extends_class keeps each subclass's own
 * spelling: the standard application has `extends RunBaseBatch` 988 times, and
 * `RunBasebatch` and `RunbaseBatch` 7 more. `extends_class = ? COLLATE NOCASE`
 * on the symbols table scans it (12 s cold on a full index). Read from the
 * partial idx_extends_class alone, a covering scan of the rows that extend
 * anything, it takes milliseconds. The exact spellings it returns are then
 * matched BINARY, on that index.
 */
function extendsSpellings(rdb: any, className: string): string[] {
  try {
    const rows = rdb.prepare(
      `SELECT DISTINCT extends_class AS spelling FROM symbols INDEXED BY idx_extends_class
       WHERE extends_class IS NOT NULL AND extends_class = ? COLLATE NOCASE`,
    ).all(className) as Array<{ spelling: string }>;
    if (rows.length > 0) return rows.map(r => r.spelling);
  } catch { /* index missing: the exact spelling below still answers */ }
  return [className];
}

/** True when a comma-separated implements list names `interfaceName`, ignoring case. */
function implementsListNames(list: string, interfaceName: string): boolean {
  const wanted = interfaceName.toLowerCase();
  return list.split(',').some(entry => entry.trim().toLowerCase() === wanted);
}

/** Find class references (extends, implements, instantiations) */
function findClassReferences(symbolIndex: any, className: string, _scope: string, limit: number, scan: ScanState): Reference[] {
  const references: Reference[] = [];
  const rdb = symbolIndex.getReadDb();

  // 1. Find classes that extend this class, under any spelling of its name
  const spellings = extendsSpellings(rdb, className);
  const extendsStmt = rdb.prepare(`
    SELECT name, file_path, model, extends_class
    FROM symbols
    WHERE type = 'class'
      AND extends_class IN (${spellings.map(() => '?').join(', ')})
    LIMIT ?
  `);

  const extendRows = extendsStmt.all(...spellings, limit);
  if (extendRows.length >= limit) scan.cut = true;
  for (const row of extendRows) {
    references.push({
      file: row.file_path,
      model: row.model,
      context: `class ${row.name} extends ${className}`,
      referenceType: 'extends',
      caller: row.name,
    });
  }

  // 2. Find classes that implement this interface
  const implementsStmt = prepareClassImplements(rdb);

  // LIKE finds every list that CONTAINS the name, any case: "ContosoIPriced" is also
  // in "ContosoIPricedAudit". The rows are filtered to whole names here, so the
  // SQL limit (-1: none) must not cut the candidates before that; the loop stops
  // at `limit` matches instead. The candidates are only classes that implement
  // something AND contain the name, a few hundred rows of four short columns.
  let implemented = 0;
  for (const row of implementsStmt.all(`%${className}%`, -1)) {
    if (implemented >= limit) {
      scan.cut = true;
      break;
    }
    if (row.implements_interfaces && implementsListNames(row.implements_interfaces, className)) {
      implemented++;
      references.push({
        file: row.file_path,
        model: row.model,
        context: `class ${row.name} implements ${className}`,
        referenceType: 'implements',
        caller: row.name,
      });
    }
  }

  // 3. Find instantiations (new ClassName())
  // FTS5: search for className in source_snippet; extractInstantiationContext filters for 'new ClassName('
  const instRows = ftsMethodSearch(rdb, className, limit, scan);
  for (const row of instRows) {
    const context = extractInstantiationContext(bodyOf(row), className);
    if (context) {
      references.push({
        file: row.file_path,
        model: row.model,
        context: context,
        referenceType: 'instantiation',
        caller: row.parent_name ? `${row.parent_name}.${row.name}` : row.name,
      });
    }
  }

  // 4. Find general type references (classStr(), variable declarations, static calls)
  // FTS5: a single indexed lookup replaces three LIKE full-table scans
  // Same rows as step 3 — the search is identical, only the filter differs.
  const typeRefRows = instRows;
  const existingCallers = new Set(references.map(r => r.caller));
  for (const row of typeRefRows) {
    const caller = row.parent_name ? `${row.parent_name}.${row.name}` : row.name;
    if (existingCallers.has(caller)) continue; // skip duplicates
    const context = extractTableReferenceContext(bodyOf(row), className);
    if (context) {
      references.push({
        file: row.file_path,
        model: row.model,
        context: context,
        referenceType: 'type-reference',
        caller,
      });
      existingCallers.add(caller);
    }
  }

  return references;
}

function findTableReferences(symbolIndex: any, tableName: string, _scope: string, limit: number, scan: ScanState): Reference[] {
  const references: Reference[] = [];
  const rdb = symbolIndex.getReadDb();

  const rows = ftsMethodSearch(rdb, tableName, limit, scan);

  for (const row of rows) {
    const context = extractTableReferenceContext(bodyOf(row), tableName);
    if (context) {
      references.push({
        file: row.file_path,
        model: row.model,
        context: context,
        referenceType: 'type-reference',
        caller: row.parent_name ? `${row.parent_name}.${row.name}` : row.name,
      });
    }
  }

  return references;
}

function findFieldReferences(symbolIndex: any, fieldName: string, _scope: string, limit: number, scan: ScanState): Reference[] {
  const references: Reference[] = [];
  const rdb = symbolIndex.getReadDb();

  const rows = ftsMethodSearch(rdb, fieldName, limit, scan);

  for (const row of rows) {
    const context = extractFieldAccessContext(bodyOf(row), fieldName);
    if (context) {
      references.push({
        file: row.file_path,
        model: row.model,
        context: context,
        referenceType: 'field-access',
        caller: row.parent_name ? `${row.parent_name}.${row.name}` : row.name,
      });
    }
  }

  return references;
}

function findEnumReferences(symbolIndex: any, enumName: string, _scope: string, limit: number, scan: ScanState, value?: string): Reference[] {
  const references: Reference[] = [];
  const rdb = symbolIndex.getReadDb();

  const rows = ftsMethodSearch(rdb, enumName, limit, scan);

  for (const row of rows) {
    const context = extractEnumReferenceContext(bodyOf(row), enumName, value);
    if (context) {
      references.push({
        file: row.file_path,
        model: row.model,
        context: context,
        referenceType: 'type-reference',
        caller: row.parent_name ? `${row.parent_name}.${row.name}` : row.name,
      });
    }
  }

  return references;
}

/** A symbol name as a literal regex fragment. */
function escapeRegExp(name: string): string {
  return name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * "name(" the way X++ may write it: identifiers are case-insensitive and a
 * space may stand before the parenthesis, so "validatewrite()" and
 * "validateWrite ()" call validateWrite just as much. An exact
 * includes("validateWrite(") dropped them — after the case-insensitive FTS
 * lookup had already matched the method — and it also matched the tail of a
 * longer name ("myValidateWrite(").
 */
function callOf(name: string): RegExp {
  return new RegExp(`(?<![\\w$])${escapeRegExp(name)}\\s*\\(`, 'i');
}

/** Leading words that make a "name(" line a statement, not a declaration. */
const STATEMENT_START = /^\s*(?:return|if|while|for|switch|case|throw|else|print|info|warning|error|next|super)\b/i;

/**
 * Whether a line declares `methodName` — "public static void name(", "display Name name(" —
 * rather than calling it. Only the declaring method's own body is checked, so a
 * same-named call elsewhere is never dropped by this.
 */
function isMethodDeclarationLine(line: string, methodName: string): boolean {
  const declaration = new RegExp(`^\\s*(?:[A-Za-z_][\\w.<>\\[\\]]*\\s+)+${escapeRegExp(methodName)}\\s*\\(`, 'i');
  // No "=" test: an assignment ("real t = calcTotal(") cannot match the anchored
  // type-and-modifier prefix anyway, while a default parameter value
  // ("void foo(int _x = 5)") is still a declaration.
  return declaration.test(line) && !STATEMENT_START.test(line);
}

function extractMethodCallContext(source: string, methodName: string, skipDeclaration = false): string | null {
  if (!source) return null;

  const call = callOf(methodName);
  const lines = source.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (call.test(lines[i])) {
      // The declaration counted as a call of the method to itself.
      if (skipDeclaration && isMethodDeclarationLine(lines[i], methodName)) continue;
      // Return 2 lines before and after
      const start = Math.max(0, i - 2);
      const end = Math.min(lines.length, i + 3);
      return lines.slice(start, end).join('\n').trim();
    }
  }

  return null;
}

function extractInstantiationContext(source: string, className: string): string | null {
  if (!source) return null;

  const pattern = new RegExp(`\\bnew\\s+${escapeRegExp(className)}\\s*\\(`, 'i');
  const lines = source.split('\n');

  for (let i = 0; i < lines.length; i++) {
    if (pattern.test(lines[i])) {
      const start = Math.max(0, i - 1);
      const end = Math.min(lines.length, i + 2);
      return lines.slice(start, end).join('\n').trim();
    }
  }

  return null;
}

interface FormsUsingTable {
  /** False when form_datasources is empty or unreadable — then a zero says nothing. */
  indexed: boolean;
  /** Distinct (form, model) pairs, not datasource rows: one form can bind a table twice. */
  total: number;
  rows: Array<{ form_name: string; model: string; datasources: string }>;
}

/**
 * Forms with a datasource on `tableName`, from the index's form_datasources.
 *
 * Any failure — an old database, a stub DB — reads as "not indexed", never as a confident
 * zero.
 */
function findFormsUsingTable(db: any, tableName: string, limit: number): FormsUsingTable {
  const none: FormsUsingTable = { indexed: false, total: 0, rows: [] };
  try {
    const probe = db.prepare('SELECT EXISTS(SELECT 1 FROM form_datasources) AS indexed').get() as { indexed?: number } | undefined;
    if (!probe?.indexed) return none;
    const rows = db.prepare(
      `SELECT form_name, model, group_concat(datasource_name) AS datasources
         FROM form_datasources
        WHERE table_name = ?
        GROUP BY form_name, model
        ORDER BY form_name
        LIMIT ?`,
    ).all(tableName, limit) as FormsUsingTable['rows'];
    const count = db.prepare(
      `SELECT COUNT(*) AS n FROM (
         SELECT 1 FROM form_datasources WHERE table_name = ? GROUP BY form_name, model)`,
    ).get(tableName) as { n?: number } | undefined;
    return { indexed: true, total: count?.n ?? rows.length, rows };
  } catch {
    return none;
  }
}

function renderFormsUsingTable(tableName: string, forms: FormsUsingTable): string {
  let out = `## 🧾 Forms using \`${tableName}\` as a datasource\n\n`;
  if (!forms.indexed) {
    out += `No form datasources indexed — this index holds none, so forms cannot be listed from it.\n\n`;
    return out;
  }
  if (forms.total === 0) {
    out += `No base forms use this table as a datasource (form extensions are not indexed).\n\n`;
    return out;
  }
  out += `**Forms:** ${forms.total}\n\n`;
  for (const f of forms.rows) {
    out += `- \`${f.form_name}\` (${f.model}) — datasource${f.datasources.includes(',') ? 's' : ''}: ${f.datasources.split(',').join(', ')}\n`;
  }
  if (forms.total > forms.rows.length) {
    out += `- … and ${forms.total - forms.rows.length} more\n`;
  }
  out += `\n`;
  return out;
}

function extractTableReferenceContext(source: string, tableName: string): string | null {
  if (!source) return null;

  const lines = source.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].includes(tableName)) {
      const start = Math.max(0, i - 1);
      const end = Math.min(lines.length, i + 2);
      return lines.slice(start, end).join('\n').trim();
    }
  }

  return null;
}

function extractFieldAccessContext(source: string, fieldName: string): string | null {
  if (!source) return null;

  const lines = source.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].includes('.' + fieldName)) {
      const start = Math.max(0, i - 1);
      const end = Math.min(lines.length, i + 2);
      return lines.slice(start, end).join('\n').trim();
    }
  }

  return null;
}

function extractEnumReferenceContext(source: string, enumName: string, value?: string): string | null {
  if (!source) return null;

  // With a value, only "Enum::Value" itself — not "Enum::ValueOther" or another value.
  const escapeRe = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const valueRef = value ? new RegExp(`\\b${escapeRe(enumName)}::${escapeRe(value)}\\b`, 'i') : null;
  const lines = source.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (valueRef ? valueRef.test(lines[i]) : lines[i].includes(enumName + '::')) {
      const start = Math.max(0, i - 1);
      const end = Math.min(lines.length, i + 2);
      return lines.slice(start, end).join('\n').trim();
    }
  }

  return null;
}

function generateReferenceSummary(references: Reference[]): {
  topCallers: Array<{ caller: string; count: number }>;
} {
  const callerCounts = new Map<string, number>();

  for (const ref of references) {
    if (ref.caller) {
      callerCounts.set(ref.caller, (callerCounts.get(ref.caller) || 0) + 1);
    }
  }

  const topCallers = Array.from(callerCounts.entries())
    .map(([caller, count]) => ({ caller, count }))
    .sort((a, b) => b.count - a.count);

  return { topCallers };
}

function groupByReferenceType(references: Reference[]): Record<string, Reference[]> {
  const groups: Record<string, Reference[]> = {};

  for (const ref of references) {
    if (!groups[ref.referenceType]) {
      groups[ref.referenceType] = [];
    }
    groups[ref.referenceType].push(ref);
  }

  return groups;
}

// Tool registration (name, description, inputSchema) lives in
// src/server/toolSchemas/findReferences.ts — the single source of truth for tool
// instructions. It is NOT in mcpServer.ts; that file only spreads the
// aggregated toolSchemas array into the ListTools response.
