/**
 * Get Method Source Tool
 * Returns the full X++ source code of a method.
 *
 * PRIMARY: C# bridge (IMetadataProvider) — 100% reliable, always available on VM.
 * Then the object's XML off disk, then the body stored in the symbol index —
 * the last of which is the only one reachable from an Azure read-only
 * deployment, where there is neither a bridge nor a PackagesLocalDirectory.
 * SQLite "did you mean?" kept only on error path.
 */

import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import type { XppServerContext } from '../../types/context.js';
import type { XppMetadataParser } from '../../metadata/xmlParser.js';
import { tryBridgeMethodSource } from '../../bridge/bridgeAdapter.js';
import { canonicalSymbolName } from '../../utils/symbolLookup.js';
import { inheritedOwnerCandidates } from '../../utils/inheritanceChain.js';
import { readIndexedMethodSource, obsoleteWarning } from '../../utils/indexedMethodSource.js';
import { findIndexedFileAsync } from '../../utils/indexedFilePath.js';
import { findD365FileOnDisk } from '../../utils/objectFileLookup.js';

const GetMethodSourceArgsSchema = z.object({
  className: z.string().describe('Name of the class containing the method'),
  methodName: z.string().describe('Name of the method'),
});

/** Object types that can own methods. */
const OBJECT_TYPES = ['class', 'table', 'view', 'data-entity', 'map'] as const;
const OBJECT_TYPES_SQL = `(${OBJECT_TYPES.map(t => `'${t}'`).join(', ')})`;

export async function getMethodSourceTool(request: CallToolRequest, context: XppServerContext) {
  try {
    const args = GetMethodSourceArgsSchema.parse(request.params.arguments);
    const { methodName } = args;

    // Resolve the caller's casing to the canonical AOT name once, up front.
    // X++ treats AOT identifiers case-insensitively but the index stores the
    // canonical name, and every lookup below (bridge included) matches by exact
    // name — so a casing mismatch would otherwise miss all three layers and
    // report a false "not found" (#686, e.g. WhsrfControlData → WHSRFControlData,
    // whose own filename disagrees with its AOT name).
    const className = resolveClassName(context, args.className);

    // C# bridge (IMetadataProvider — live D365FO metadata, always available)
    const bridgeResult = await tryBridgeMethodSource(context.bridge, className, methodName);
    if (bridgeResult) return bridgeResult;

    // Fallback: parse XML file from disk (same pattern as classInfo.ts)
    const xml = await tryXmlMethodSource(context, className, methodName);
    if (xml.status === 'hit') return xml.result;

    // Fallback: the body stored in the symbol index. Both readers above need the
    // Windows VM — the bridge is a .NET Framework process and the XML path reads
    // PackagesLocalDirectory — so on an Azure read-only deployment neither can
    // ever answer, and this is the only layer that can.
    //
    // ONLY when the file could not be read. `not-declared` means the object's
    // own metadata was parsed and does not declare this member, which is a live
    // fact about the model; the index is a pipeline snapshot and can still hold
    // a method that was renamed or deleted since. Serving it there would beat a
    // correct "not found" with a stale body AND stamp it "metadata files
    // unavailable", which was not true. This ordering is specific to THIS
    // reader, where the files are authoritative when reachable — elsewhere the
    // index is deliberately consulted first for what it is good at (whole-object
    // listings, search, anything that must answer in milliseconds).
    if (xml.status !== 'not-declared') {
      const indexResult = tryIndexMethodSource(context, className, methodName);
      if (indexResult) return indexResult;
    }

    // Inherited methods: all three readers above see declared members only, so a
    // class that inherits the method rather than declaring it would report a
    // false "not found". Retry against the declaring ancestor.
    const inherited = await tryInheritedMethodSource(context, className, methodName);
    if (inherited) return inherited;

    // Nothing could resolve the body — try fuzzy name suggestions from SQLite
    let hint = '';
    try {
      const db = context.symbolIndex.getReadDb();
      const candidates = db.prepare(
        `SELECT name, signature FROM symbols
         WHERE type = 'method' AND parent_name = ? AND name LIKE ?
         ORDER BY name LIMIT 10`
      ).all(className, `%${methodName.replace(/^parm/i, '')}%`) as Array<{ name: string; signature: string | null }>;

      if (candidates.length > 0) {
        hint = '\n\n**Similar methods on this class:**\n' +
          candidates.map(c => `- \`${c.signature || c.name}\``).join('\n');
      } else if (/^parm/i.test(methodName)) {
        const parmMethods = db.prepare(
          `SELECT name, signature FROM symbols
           WHERE type = 'method' AND parent_name = ? AND name LIKE 'parm%'
           ORDER BY name LIMIT 15`
        ).all(className) as Array<{ name: string; signature: string | null }>;
        if (parmMethods.length > 0) {
          hint = '\n\n**Available parm* methods on this class:**\n' +
            parmMethods.map(c => `- \`${c.signature || c.name}\``).join('\n');
        }
      }
    } catch { /* DB not available */ }

    return {
      content: [{
        type: 'text',
        text: `❌ Method **${className}.${methodName}** not found — neither ${className} nor any class it extends declares it.${hint}\n\nUse \`get_object_info(objectType="class", name="${className}")\` to see all available methods.`,
      }],
      isError: true,
    };
  } catch (err) {
    return {
      content: [{ type: 'text', text: `❌ Error: ${err instanceof Error ? err.message : String(err)}` }],
      isError: true,
    };
  }
}

/**
 * Canonical (as-indexed) casing for a method owner, falling back to the name as
 * given when the index has no match or is unavailable — an unresolved name still
 * flows through to the normal "not found" path.
 *
 * Index-safe by construction: `canonicalSymbolName` probes exact case on
 * idx_name_type first and only falls back to FTS. Matching with
 * `name = ? COLLATE NOCASE` here instead would drop to a scan of every
 * class/table/view row (~86k rows, 4–8 s warm) and the parent_name hint query
 * below would cost ~48 s — past the MCP client timeout. See src/utils/symbolLookup.ts.
 */
function resolveClassName(context: XppServerContext, requested: string): string {
  try {
    return canonicalSymbolName(context.symbolIndex.getReadDb(), requested, OBJECT_TYPES) ?? requested;
  } catch {
    return requested; // DB not available — bridge/XML may still resolve it
  }
}

/**
 * Retry the bridge and XML readers against the ancestors of `className`, for a
 * method the class inherits rather than declares. Returns the declaring class's
 * source, annotated so the caller cannot mistake it for a declared member.
 */
async function tryInheritedMethodSource(
  context: XppServerContext,
  className: string,
  methodName: string,
): Promise<{ content: Array<{ type: 'text'; text: string }>; isError?: boolean } | null> {
  let rdb: any;
  try {
    rdb = context.symbolIndex.getReadDb();
  } catch {
    return null; // DB not available — no chain to walk
  }

  const bridgeUsable = Boolean(context.bridge?.isReady && context.bridge?.metadataAvailable);
  for (const ancestor of inheritedOwnerCandidates(rdb, className, methodName, bridgeUsable)) {
    const fromBridge = await tryBridgeMethodSource(context.bridge, ancestor, methodName);
    if (fromBridge) return annotateInherited(fromBridge as any, className, ancestor, methodName);

    const fromXml = await tryXmlMethodSource(context, ancestor, methodName);
    if (fromXml.status === 'hit') return annotateInherited(fromXml.result, className, ancestor, methodName);

    // Same reason as the declared-member path: on Azure the two above cannot
    // answer, so without this an inherited method stays unreadable there — and
    // the same gate, so a live ancestor file that does not declare the member
    // is not overruled by a stale row that says it does.
    if (fromXml.status === 'not-declared') continue;
    const fromIndex = tryIndexMethodSource(context, ancestor, methodName);
    if (fromIndex) return annotateInherited(fromIndex, className, ancestor, methodName);
  }
  return null;
}

/** Insert the "inherited from" note under the result's `## Class.method` heading. */
function annotateInherited(
  result: { content: Array<{ type: 'text'; text: string }>; isError?: boolean },
  requestedClass: string,
  declaringClass: string,
  methodName: string,
): { content: Array<{ type: 'text'; text: string }>; isError?: boolean } {
  const note =
    `\n> ℹ️ **Inherited method.** \`${requestedClass}\` does not declare \`${methodName}\` — ` +
    `it inherits it from \`${declaringClass}\`, whose source is shown below.\n` +
    `> For CoC both targets compile: \`ExtensionOf(classStr(${requestedClass}))\` scopes the wrapper to ` +
    `\`${requestedClass}\`, \`ExtensionOf(classStr(${declaringClass}))\` applies it to every subclass. ` +
    `Either way the signature must match \`${declaringClass}\`'s declaration.\n`;

  const [first, ...rest] = result.content;
  if (!first || typeof first.text !== 'string') return result;
  // The readers open with "## <Class>.<method>"; keep the note directly under it.
  const nl = first.text.indexOf('\n');
  const text = nl === -1
    ? `${first.text}\n${note}`
    : `${first.text.slice(0, nl + 1)}${note}${first.text.slice(nl + 1)}`;
  return { ...result, content: [{ ...first, text }, ...rest] };
}

/**
 * Try the symbol index for a method body.
 *
 * Synchronous by nature (node:sqlite) and a single indexed probe, so it costs
 * nothing worth guarding with a timeout the way the XML parse above is.
 * `className` has already been canonicalized by resolveClassName, which is what
 * keeps the owner lookup on an index (see indexedMethodSource.ts for the plan).
 */
function tryIndexMethodSource(
  context: XppServerContext,
  className: string,
  methodName: string,
): { content: Array<{ type: 'text'; text: string }>; isError?: boolean } | null {
  let db: any;
  try {
    db = context.symbolIndex.getReadDb();
  } catch {
    return null; // DB not available
  }

  const method = readIndexedMethodSource(db, className, methodName);
  if (!method) return null;

  // `method.name` is the AOT's own spelling — same reason as the XML path (#691).
  const text =
    `## ${className}.${method.name}\n\n` +
    `_Source: symbol index (bridge and metadata files unavailable)_\n` +
    obsoleteWarning(method.source) +
    `\n\`\`\`xpp\n${method.source}\n\`\`\``;
  return { content: [{ type: 'text', text }] };
}

/**
 * What the XML reader found, and — when it found nothing — whether that was an
 * answer or a failure.
 *
 * The two are not interchangeable. `not-declared` is the object's own metadata,
 * read just now, stating that it has no such member; `unreachable` is this
 * reader being unable to look. Collapsing both into `null` is what let a stale
 * indexed body answer a question the live file had already answered correctly.
 */
type XmlMethodLookup =
  | { status: 'hit'; result: MethodSourceResult }
  | { status: 'not-declared' }
  | { status: 'unreachable' };

type MethodSourceResult = { content: Array<{ type: 'text'; text: string }>; isError?: boolean };

/**
 * Try XML file parsing for method source.
 * Fallback when C# bridge is unavailable (Azure, Linux, bridge not running).
 * Mirrors the pattern from classInfo.ts: parse XML with timeout guard.
 */
async function tryXmlMethodSource(
  context: XppServerContext,
  className: string,
  methodName: string,
): Promise<XmlMethodLookup> {
  const { parser, symbolIndex } = context;
  if (!parser) return { status: 'unreachable' };

  // Locate the class file path from SQLite. `className` is already canonical
  // (resolveClassName), so this stays a BINARY probe on idx_name_type.
  let classRow: any;
  try {
    const rdb = symbolIndex.getReadDb();
    classRow = rdb.prepare(`
      SELECT file_path, model, type
      FROM symbols
      WHERE type IN ${OBJECT_TYPES_SQL} AND name = ?
      ORDER BY CASE type WHEN 'class' THEN 0 WHEN 'table' THEN 1 ELSE 2 END, model
      LIMIT 1
    `).get(className);
  } catch { /* DB not available */ }

  if (!classRow?.file_path) return { status: 'unreachable' };

  // An object that moved to another package since it was indexed is found by its model:
  // findD365FileOnDisk knows the Ax<Type> folder for every OBJECT_TYPES entry including map.
  const filePath = await findIndexedFileAsync(classRow.file_path)
    ?? await findD365FileOnDisk(classRow.type, className, classRow.model);
  if (!filePath) return { status: 'unreachable' };

  try {
    const parseResult = await Promise.race([
      parseByObjectType(parser, filePath, classRow.model, classRow.type),
      new Promise<{ success: false; error: string }>(resolve =>
        setTimeout(() => resolve({ success: false, error: 'timeout' }), 3000)
      ),
    ]);
    // No file, a parse error or the 3 s timeout — this reader could not look.
    if (!parseResult.success || !parseResult.data) return { status: 'unreachable' };

    const method = parseResult.data.methods.find(
      (m: any) => m.name.toLowerCase() === methodName.toLowerCase()
    );
    // The file WAS read: it genuinely does not declare this member. A body with
    // no source is the same statement — there is nothing here to show.
    if (!method?.source) return { status: 'not-declared' };

    // `method.name` is the AOT's own spelling; the find above is
    // case-insensitive, so echoing `methodName` would print the caller's casing
    // for a member that doesn't exist under it (#691). The bridge path already
    // renders the authoritative `ms.methodName`.
    const text =
      `## ${className}.${method.name}\n\n` +
      `_Source: XML file parsing (bridge unavailable)_\n` +
      obsoleteWarning(method.source) +
      `\n\`\`\`xpp\n${method.source}\n\`\`\``;
    return { status: 'hit', result: { content: [{ type: 'text', text }] } };
  } catch (e) {
    console.error(`[getMethodSource] XML parse for ${className}.${methodName} failed: ${e}`);
    return { status: 'unreachable' };
  }
}

/**
 * Dispatch to the correct parser based on object type.
 * Tables, views, and data-entities have different XML structures than classes.
 */
function parseByObjectType(
  parser: XppMetadataParser,
  filePath: string,
  modelName: string,
  objectType?: string,
): Promise<{ success: boolean; data?: any; error?: string }> {
  switch (objectType) {
    case 'table':       return parser.parseTableFile(filePath, modelName);
    case 'view':
    case 'data-entity': return parser.parseViewFile(filePath, modelName);
    case 'map':         return parser.parseMapFile(filePath);
    default:            return parser.parseClassFile(filePath, modelName);
  }
}
