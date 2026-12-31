/**
 * prepare_create — single-round context aggregator for NEW D365FO objects.
 *
 * Mirror of prepare_change for object creation: one call replaces the
 * search → validate_object_naming → suggest_edt → labels → patterns
 * sequence (4–6 agentic rounds) with a single parallel query bundle:
 *   - name collision check (exact + prefix variants) against the symbol index
 *   - naming validation incl. the prefix the write tool will actually apply
 *   - similar existing objects to copy patterns from
 *   - EDT suggestions for planned table fields (edt_metadata + symbols)
 *   - reusable existing labels matching the object name
 *   - mined property defaults from property_stats (what standard models set)
 *   - grounding token (object-bound, 30-min TTL)
 */

import { z } from 'zod';
import type { XppServerContext } from '../../types/context.js';
import { createProvenanceToken } from '../../utils/provenanceStore.js';
import { isAsGivenNamingMode } from '../../utils/modelClassifier.js';
import { getConfigManager } from '../../utils/configManager.js';
import { checkObjectNaming } from '../../utils/objectNamingRules.js';
import {
  COC_BASE_SYMBOL_TYPES, inferExtendedBase, normalizeObjectName, resolveFormattedExtensionName,
} from '../../utils/objectNaming.js';
import { renderPrepareOpSpec } from '../specs/opSpecs.js';
import { rankContext, renderRankedContext } from '../../workspace/contextRanker.js';
import { budgetRankedContext } from './prepareChange.js';
import { findExistingTests, renderTestFirst, testFirstOffer } from './testFirst.js';
import {
  canonicalSymbolName,
  lookupSymbolsNocase,
  type SymbolHit,
} from '../../utils/symbolLookup.js';
import { formatLabelReference, isLabelLikelyResolvable, labelFilePackage } from '../../utils/labelReference.js';
import { resolverModelVisibility } from '../../utils/workspaceModelVisibility.js';
import { OBJECT_INFO_TYPES } from '../readers/objectInfoTypes.js';
import { RESERVED_SYSTEM_FIELD_NAMES } from '../smart/generateSmartTable.js';

export const prepareCreateArgsSchema = z.object({
  goal: z.string().describe(
    'One-sentence description of what the new object is for. ' +
    'Example: "Parameter table for the Contoso import feature."',
  ),
  objectName: z.string().describe(
    'Proposed BASE name of the new object WITHOUT model prefix ' +
    '(the same value you would pass to d365fo_file(action="create")). Example: "ImportParameters".',
  ),
  objectType: z.enum([
    'class', 'table', 'form', 'enum', 'edt', 'query', 'view',
    'data-entity', 'report', 'menu-item-display', 'menu-item-action',
    'menu-item-output', 'menu', 'security-privilege', 'security-duty', 'security-role',
    'business-event', 'tile', 'kpi', 'map', 'service', 'service-group',
    'macro', 'configuration-key', 'security-policy', 'aggregate-measurement', 'license-code',
    // Extension artefacts. prepare(mode="change") is still the richer route for
    // extending an object — it reads the base and plans the change — but it is
    // not the ONLY thing an agent does with an extension, and the artefact is
    // created by d365fo_file(action="create"), which has published these types
    // all along. Omitting them here forced a caller who wanted an enum extension
    // to pick "enum", whose name rules then refused the only name an enum
    // extension can have (#983): two tools disagreeing about what exists.
    'table-extension', 'class-extension', 'form-extension', 'enum-extension', 'edt-extension',
  ]).describe(
    'Type of the new D365FO object. For a NEW artefact, including an extension of an ' +
    'existing object (Base.Suffix). To PLAN a change to an existing object — read its ' +
    'members, pick CoC vs event handler — prepare(mode="change") is richer: it auto-detects ' +
    'the base object\'s type and bundles its methods and existing extensions.'
  ),
  fieldsHint: z.array(z.string()).optional().describe(
    'For tables/views: planned field names (e.g. ["CustAccount", "ImportDate", "Qty"]). ' +
    'Each gets EDT suggestions from the index.',
  ),
});

/** A literal newline, kept as a constant so shell-authored patches cannot eat the escape. */
const NEWLINE = String.fromCharCode(10);

/** Extension objectType → the type of the object it extends. */
const EXTENSION_BASE_TYPE: Record<string, string> = {
  'table-extension': 'table',
  'class-extension': 'class',
  'form-extension': 'form',
  'enum-extension': 'enum',
  'edt-extension': 'edt',
};

/**
 * What the caller needs to know about the object an extension EXTENDS.
 *
 * Publishing the extension objectTypes (#983) made the write reachable; it did
 * not make it grounded. Everything that decides whether an enum extension can
 * work at all lives on the BASE: it has to exist, it has to be extensible (a
 * sealed enum cannot be extended at all), and a member name already on it is a
 * build error, not a merge. `prepare(mode="change")` is built around reading the
 * base object; `prepare(mode="create")` was not, so the one call an agent makes
 * before writing an extension said nothing about the thing being extended.
 *
 * Asked of the BRIDGE first, and that is the point. The existence check in
 * `checkObjectNaming` reads the symbol index, while `search`, `get_object_info`
 * and the write path all prefer the metadata provider. On an instance indexed
 * with `extractMode: "custom"` the index deliberately holds only custom models,
 * so the index answer for a Microsoft base enum is "not found — ensure it's
 * indexed": false, and advice that re-indexing can never satisfy.
 */
async function describeExtensionBase(
  baseName: string,
  objectType: string,
  context: XppServerContext,
): Promise<{ exists: boolean | undefined; text: string }> {
  const baseType = EXTENSION_BASE_TYPE[objectType];
  if (!baseType || !baseName) return { exists: undefined, text: '' };

  const bridge = context.bridge;
  const bridgeUsable = Boolean(bridge?.isReady && bridge?.metadataAvailable);

  if (bridgeUsable && baseType === 'enum') {
    try {
      const info = await bridge!.readEnum(baseName);
      if (info) {
        const taken = info.values.map(v => v.name);
        const lines = [
          `\`${info.name}\`${info.model ? ` (${info.model})` : ''} — **Extensible: ${info.isExtensible ? 'Yes' : 'NO'}**`,
        ];
        if (!info.isExtensible) {
          lines.push(
            '🔴 A non-extensible enum CANNOT be extended — the write will not build. ' +
            'Add the member to the enum itself, or ask the owner to mark it extensible.',
          );
        }
        if (taken.length > 0) {
          lines.push(
            `Member names already taken (${taken.length}): ${taken.join(', ')} — ` +
            'reusing one is a build error, not a merge.',
          );
        }
        return { exists: true, text: lines.join(String.fromCharCode(10)) };
      }
      return {
        exists: false,
        text: `🔴 \`${baseName}\` does not exist as an enum (checked via the metadata provider) — ` +
          'an extension of a missing object cannot build.',
      };
    } catch {
      /* fall through to the generic probe */
    }
  }

  if (bridgeUsable) {
    try {
      const resolved = await bridge!.resolveObjectInfo(baseType, baseName);
      if (resolved) {
        return resolved.exists
          ? { exists: true, text: `\`${baseName}\`${resolved.model ? ` (${resolved.model})` : ''} — exists.` }
          : {
              exists: false,
              text: `🔴 \`${baseName}\` does not exist as a ${baseType} (checked via the metadata provider).`,
            };
      }
    } catch {
      /* fall through */
    }
  }

  // No bridge: the index is all there is, and it may be scoped to custom models.
  try {
    const hit = lookupSymbolsNocase(context.symbolIndex.getReadDb(), baseName, { types: [baseType], limit: 1 })[0];
    if (hit) return { exists: true, text: `\`${baseName}\` (${hit.model ?? '?'}) — found in the symbol index.` };
  } catch {
    /* index unavailable */
  }
  return {
    exists: undefined,
    text: `\`${baseName}\` — could not be verified (the C# bridge is not available and the symbol ` +
      'index has no matching ' + baseType + '; an index built with extractMode "custom" holds only custom models).',
  };
}

// Lookups below are all index-only, run in parallel.

/** Exact + prefixed collision check. */
function checkCollisions(
  finalName: string,
  baseName: string,
  context: XppServerContext,
): string {
  try {
    const db = context.symbolIndex.getReadDb();
    // `name IN (?, ?) COLLATE NOCASE` silently compared case-SENSITIVELY (the
    // COLLATE binds to the IN expression, not the column), so differently-cased
    // collisions were missed. The nocase helper also stays on the indexes.
    const rows: SymbolHit[] = [];
    const seen = new Set<string>();
    for (const n of new Set([finalName, baseName])) {
      for (const r of lookupSymbolsNocase(db, n, { limit: 5 })) {
        const key = `${r.name} ${r.type} ${r.model ?? ''}`;
        if (!seen.has(key)) {
          seen.add(key);
          rows.push(r);
        }
      }
    }
    if (rows.length > 0) {
      return rows
        .map(r => `⚠️  "${r.name}" already exists as ${r.type} in model "${r.model}" — pick a different name or extend it instead.`)
        .join(NEWLINE);
    }
    return finalName === baseName
      ? `✅ No collision — "${finalName}" does not exist in the index.`
      : `✅ No collision — neither "${finalName}" nor "${baseName}" exists in the index.`;
  } catch {
    return '(collision check unavailable — index not ready)';
  }
}

/**
 * Naming validation incl. the prefix create_d365fo_file will apply.
 *
 * The CONVENTION rules come from utils/objectNamingRules.ts — the same ones
 * validate_object_naming runs. They used to be reimplemented here, weaker: this
 * function answered "✅ Naming looks valid" for a name that checker warns is
 * missing the model prefix, because it had no prefix rule, no underscore rule and
 * no type-specific conventions at all.
 *
 * The checks BELOW stay local on purpose. They guard the name the prefix step
 * COMPOSED (finalName), where an unrepresentable character can enter a name the
 * caller never typed (#892/#901); the shared rules see the name the caller wrote.
 */
async function validateNaming(
  baseName: string,
  finalName: string,
  objectType: string,
  modelName: string | undefined,
  context: XppServerContext,
  /**
   * Whether the object an extension EXTENDS exists, as answered by the metadata
   * provider. `undefined` leaves the shared rules to probe the symbol index, which
   * is the only option without a bridge — and is wrong on an index scoped to
   * custom models, where a Microsoft base reads as "not found — ensure it's
   * indexed" and no amount of re-indexing will change that.
   */
  baseObjectExists?: boolean,
  /** The base when the caller passed only its name; the rules then judge the composed name. */
  bareBase?: string,
): Promise<string> {
  const issues: string[] = [];
  if (finalName.length > 81) {
    issues.push(`❌ Final name "${finalName}" exceeds the 81-char AOT limit (${finalName.length}).`);
  }
  // An extension ELEMENT is named `Base.Suffix`, and the dot is mandatory, not a
  // typo. This check used to see only the undotted form, so every extension name
  // was refused with "Name may contain only letters, digits and underscores" on
  // the way to an operation d365fo_file supports perfectly well (#983). Only the
  // SUFFIX is the caller's to choose — the base names an object that already
  // exists — so both halves must be legal identifiers and nothing more is asked.
  const dotCount = (baseName.match(/\./g) ?? []).length;
  const identifier = /^[A-Za-z][A-Za-z0-9_]*$/;
  if (dotCount > 1 || !baseName.split('.').every((part) => identifier.test(part))) {
    issues.push(
      dotCount > 0
        ? '❌ An extension name is "Base.Suffix": one dot, and each half letters, digits and ' +
          'underscores only, not starting with a digit.'
        : '❌ Name may contain only letters, digits and underscores, and must not start with a digit.',
    );
  }
  // An extension name is derived from a base name the caller did not choose —
  // `{Base}{Prefix}_Extension` for a class, `Base.Suffix` for an element — and
  // the product ships camelCase classes, so the derived name legitimately starts
  // lowercase. Requiring PascalCase for those contradicts the extension rule
  // checkObjectNaming enforces below, leaving no name that satisfies both.
  // A configured name format that cannot name this extension is what create will
  // answer with: say it now, rather than predict a name create refuses to write.
  const formatted = resolveFormattedExtensionName(baseName, objectType);
  if (formatted.kind === 'ask' || formatted.kind === 'invalid') issues.push(`❌ ${formatted.message}`);
  const isExtensionForm = /_Extension$/.test(baseName) || baseName.includes('.');
  if (!/^[A-Z]/.test(baseName) && !isExtensionForm) {
    issues.push('❌ Name must start with an uppercase letter (PascalCase).');
  }
  // The charset check above sees the name the CALLER typed. The name that actually
  // gets written is finalName, which the prefix/model-name step composed — and that
  // step is where an unrepresentable character can enter a name the caller never
  // typed (#892). Extension forms legitimately carry one dot.
  if (!/^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)?$/.test(finalName)) {
    issues.push(
      `❌ Final name "${finalName}" is not a valid AOT name — letters, digits and underscores only ` +
        '(plus one dot for extension elements). Check the model name and prefix configuration.'
    );
  }
  // Convention rules, from the one place that has them. A failure here must not
  // fail the prepare: the checks above still stand without an index.
  let shared: Awaited<ReturnType<typeof checkObjectNaming>> | undefined;
  try {
    shared = await checkObjectNaming(context.symbolIndex.getReadDb(), {
      proposedName: bareBase ? finalName : baseName,
      ...(bareBase ? { baseObjectName: bareBase } : {}),
      objectType,
      modelName,
      baseObjectExists,
    });
  } catch {
    // index unavailable
  }
  for (const e of shared?.errors ?? []) issues.push(`❌ ${e}`);
  for (const w of shared?.warnings ?? []) issues.push(`⚠️  ${w}`);

  const lines = [
    `Base name   : ${baseName}`,
    `Final name  : ${finalName}${finalName !== baseName ? ' _(prefix auto-applied by d365fo_file(action="create"))_' : ''}`,
    `Model       : ${modelName ?? '(not configured — set modelName or .mcp.json)'}`,
  ];
  if (issues.length > 0) {
    lines.push(...issues);
    // One suggestion, not the validator's full list: prepare is already at its
    // response cap and the first is the corrected name.
    const fix = shared?.suggestions?.[0];
    if (fix) lines.push(`→ ${fix}`);
  } else {
    lines.push('✅ Naming looks valid.');
  }
  return lines.join('\n');
}

/** Similar existing objects worth copying patterns from. */
function findSimilarObjects(
  baseName: string,
  objectType: string,
  context: XppServerContext,
): string {
  try {
    const db = context.symbolIndex.getReadDb();

    // For an EXTENSION, the useful siblings are the other extensions of the same
    // base — not names that happen to share a token with the suffix (#995).
    //
    // The CamelCase heuristic below picks the LAST token of the proposed name,
    // which for `NumberSeqModule.ConDemoRent` is "Rent": a word out of the half
    // the caller just invented. It matched nothing, so prepare answered
    // "greenfield" while the index held 25 extensions of that exact enum —
    // including NumberSeqModule.RentalManagement, all but a worked example of the
    // thing being written. (The tokeniser does not know about the dot either, so
    // it emits "Module." as a token and gets both halves wrong.)
    //
    // Extension rows record their base in `parent_name`, which makes this exact
    // rather than a LIKE, and idx_type_parent serves it directly.
    const extensionBase = objectType.endsWith('-extension') && baseName.includes('.')
      ? baseName.slice(0, baseName.indexOf('.'))
      : '';
    if (extensionBase) {
      // BINARY, deliberately. `parent_name = ? COLLATE NOCASE` drops the planner
      // from `(type=? AND parent_name=?)` to `(type=?)` — it cannot use the
      // BINARY-collated idx_type_parent — and then walks every extension row of
      // that type. The module-level rule in symbolLookup.ts is the one to follow:
      // canonicalize the name ONCE through a nocase lookup, then stay binary.
      const canonicalBase =
        canonicalSymbolName(db, extensionBase, [EXTENSION_BASE_TYPE[objectType]]) ?? extensionBase;
      const siblings = db.prepare(
        `SELECT name, model FROM symbols INDEXED BY idx_type_parent
         WHERE type = ? AND parent_name = ?
         ORDER BY name LIMIT 6`,
      ).all(objectType, canonicalBase) as Array<{ name: string; model: string }>;
      if (siblings.length > 0) {
        return siblings.map(r => `  ${r.name} (${r.model})`).join(NEWLINE) +
          NEWLINE + `_How the platform's own models name their suffix on this base — evidence, not convention._`;
      }
      return `(no other ${objectType} of "${extensionBase}" in the index — this is the first)`;
    }

    // Split CamelCase into tokens and search for the most specific ones
    const tokens = baseName.split(/(?=[A-Z])/).filter(t => t.length >= 4);
    const isEvent = objectType === 'business-event';
    const needle = isEvent ? 'BusinessEvent' : tokens.length > 0 ? tokens[tokens.length - 1] : baseName;
    // INDEXED BY: this used to be load-bearing. Without it the planner picked
    // idx_symbols_parent_name for `parent_name IS NULL` and fetched every
    // top-level row — 4.6 min cold on a production DB, blocking the event loop
    // until the MCP client killed the server. That index no longer exists (see
    // the DROP in symbolIndex.ts), so the hazard it guarded against is gone; the
    // hint stays because it still states the intended plan outright, and
    // idx_type_name evaluates the pattern against the index so only name matches
    // ever touch the table (~10 ms).
    // GLOB heeds case, so a word matches where a word starts: `Live` is not in `DeliveryTerms`.
    const byWord = /^[A-Z]\w*$/.test(needle);
    const rows = db.prepare(
      `SELECT name, model FROM symbols INDEXED BY idx_type_name
       WHERE type = ? AND name ${byWord ? 'GLOB' : 'LIKE'} ? AND parent_name IS NULL
       ORDER BY LENGTH(name) LIMIT 5`,
    ).all(isEvent ? 'class' : objectType === 'data-entity' ? 'view' : objectType, isEvent ? '*[a-z]BusinessEvent' : byWord ? `*${needle}*` : `%${needle}%`) as Array<{ name: string; model: string }>;
    if (rows.length > 0) {
      return rows.map(r => `  ${r.name} (${r.model})`).join('\n') +
        readAdvice(objectType);
    }
  } catch {
    // ignore
  }
  return '(no object with a similar name in the index)';
}

/** How to read a similar object, with the type names the two tools accept. */
function readAdvice(objectType: string): string {
  const reader = objectType === 'configuration-key' ? 'config-key'
    : objectType.startsWith('menu-item-') ? 'menu-item' : objectType;
  const ways = [
    ...((OBJECT_INFO_TYPES as readonly string[]).includes(reader) ? [`get_object_info(objectType="${reader}", name=…)`] : []),
    ...(['table', 'form', 'report'].includes(objectType) ? ['copyFrom in generate_object(mode="scaffold")'] : []),
  ];
  return ways.length > 0 ? `\n_Use ${ways.join(' or ')} to reuse their structure._` : '';
}

/** EDT suggestions for planned table fields. */
function suggestEdtsForFields(
  fieldsHint: string[],
  context: XppServerContext,
): string {
  const lines: string[] = [];

  // Custom fields using reserved system field names fail compilation
  const reservedHits = fieldsHint.filter(f => RESERVED_SYSTEM_FIELD_NAMES.has(f.toLowerCase()));
  if (reservedHits.length > 0) {
    lines.push(
      `⛔ **Reserved system field names — do NOT use as custom fields:**`,
      ...reservedHits.map(f =>
        `  • \`${f}\` — reserved by the platform (auto-tracked). Rename to a non-reserved name (e.g. "NoteDateTime" instead of "CreatedDateTime").`
      ),
      `  The platform auto-provides: CreatedDateTime, ModifiedDateTime, CreatedBy, ModifiedBy, RecId, RecVersion, DataAreaId, Partition.`,
      ``,
    );
  }

  try {
    const db = context.symbolIndex.getReadDb();
    // INDEXED BY keeps the LIKE on the index (runs once per hinted field).
    const stmt = db.prepare(
      `SELECT name, signature FROM symbols INDEXED BY idx_type_name
       WHERE type = 'edt' AND name LIKE ? ORDER BY LENGTH(name) LIMIT 3`,
    );
    // What fields of exactly this name use is the best answer. A sample: names like Name have
    // thousands of rows, so an EDT with the name of the field goes first whatever the sample says.
    const byField = db.prepare(
      `SELECT f.signature AS name FROM
         (SELECT signature FROM symbols INDEXED BY idx_type_name WHERE type = 'field' AND name = ? LIMIT 200) f
       WHERE EXISTS (SELECT 1 FROM symbols INDEXED BY idx_type_name WHERE type = 'edt' AND name = f.signature)
       GROUP BY f.signature ORDER BY f.signature = ? DESC, COUNT(*) DESC LIMIT 2`,
    );
    for (const field of fieldsHint.slice(0, 10)) {
      if (RESERVED_SYSTEM_FIELD_NAMES.has(field.toLowerCase())) continue;
      const tokens = field.split(/(?=[A-Z])/).filter(t => t.length >= 3);
      const needle = tokens.length > 0 ? tokens[tokens.length - 1] : field;
      const rows = stmt.all(`%${needle}%`) as Array<{ name: string; signature: string | null }>;
      const used = (byField.all(field, field) as Array<{ name: string }>).map(r => r.name);
      const others = rows.filter(r => !used.includes(r.name));
      const offered = [
        ...used.map(name => `${name} (used by existing ${field} fields)`),
        ...others.map(r => r.name + (r.signature ? ` (extends ${r.signature})` : '')),
      ];
      lines.push(
        offered.length > 0
          ? `  ${field} → ${offered.join(', ')}`
          : `  ${field} → (no EDT match — search for one or base it on a primitive + label)`,
      );
    }
  } catch {
    return '(EDT lookup unavailable)';
  }
  return lines.join('\n');
}

/** Words that say what to do, not what the object is about. */
const NOT_A_SUBJECT = new Set((
  'the a an of for to and or with in on by from that this new create add build make table class form enum report query view map data ' +
  'entity field fields object which is are be it its as at into master list page simple extension base over under per all any each when where using use show get set').split(' '));

/**
 * Existing labels that could be reused for the new object. A name is made up and starts with a
 * prefix, so as a whole it matches next to nothing: its parts and the subject of the goal are
 * looked up as well, the longest first.
 */
function findReusableLabels(baseName: string, goal: string, context: XppServerContext): string {
  const words = baseName.replace(/^[^.]*\./, '').split(/(?=[A-Z][a-z])|_/).filter(Boolean);
  const subject = (goal.match(/[\p{L}\p{N}]+/gu) ?? []).filter(w => w.length > 2 && !NOT_A_SUBJECT.has(w.toLowerCase()));
  const queries = [words.join(' '), words.slice(1).join(' '), subject.slice(0, 2).join(' '), words.slice(-1).join(' '), ...subject.slice(0, 4)]
    .filter((q, i, all) => q.length > 2 && all.findIndex(o => o.toLowerCase() === q.toLowerCase()) === i);
  const found = new Map<string, string>();
  const visibility = resolverModelVisibility();
  const usable = (r: { labelFileId: string; model: string; filePath?: string }) =>
    !visibility || isLabelLikelyResolvable(r.labelFileId, r.model, visibility.model,
      visibility.visiblePackages.has((labelFilePackage(r.filePath) ?? '').toLowerCase()));
  try {
    for (const query of queries) {
      // More than shown: a label of a package the model does not reference is an xppbp error, and
      // a sentence that holds the word somewhere names something else.
      for (const r of context.symbolIndex.searchLabels(query, { language: 'en-US', limit: 12 }).filter(usable).filter(r => r.text.split(/\s+/).length <= query.split(' ').length + 3).slice(0, 3)) {
        // Not `@${labelFileId}:${labelId}` (#888): a legacy row's id already
        // carries its file id, so hand-building the reference re-created the
        // doubled `@GLS:@GLS4170035` that #33/#41 removed everywhere else —
        // xppbp answers BPErrorLabelIsText — and prepare offers these for reuse
        // immediately before a write.
        const ref = formatLabelReference(r.labelFileId, r.labelId);
        if (found.size < 5 && !found.has(ref)) found.set(ref, `  ${ref} = "${r.text}" (${r.model})`);
      }
      if (found.size >= 5) break;
    }
  } catch {
    if (found.size === 0) return '(the labels index could not be searched)';
  }
  return found.size > 0
    ? [...found.values()].join('\n') + '\n_Reuse instead of creating duplicates (search before you create a label)._'
    : `(no en-US label matches ${queries.map(q => `"${q}"`).join(', ') || 'the name'}; raw label text in the create is turned into a label)`;
}

/** Mined property defaults for the object type (tables only for now). */
function minedPropertyDefaults(objectType: string, context: XppServerContext): string {
  if (objectType !== 'table') return '';
  try {
    const idx = context.symbolIndex as unknown as {
      getPropertyPresenceRatio(n: string, p: string): { present: number; total: number; ratio: number };
      getPropertyValueDistribution(n: string, p: string, l?: number): Array<{ value: string; count: number }>;
    };
    if (typeof idx.getPropertyPresenceRatio !== 'function') return '';
    const lines: string[] = [];
    for (const prop of ['Label', 'TableGroup', 'PrimaryIndex', 'ClusteredIndex', 'AlternateKeyIndex']) {
      const r = idx.getPropertyPresenceRatio('AxTable', prop);
      if (r.total === 0) continue;
      if (prop === 'TableGroup' && r.present === 0) continue; // only its values are known
      lines.push(`  ${prop}: set by ${Math.round(r.ratio * 100)}% of standard tables${r.ratio >= 0.8 ? ' → REQUIRED' : ''}`);
    }
    const dist = idx.getPropertyValueDistribution('AxTable', 'TableGroup', 4);
    if (dist.length > 0) {
      const total = dist.reduce((s, d) => s + d.count, 0);
      lines.push(`  TableGroup values: ${dist.map(d => `${d.value} (${Math.round((d.count / total) * 100)}%)`).join(', ')}`);
    }
    if (lines.length > 0) {
      return lines.join('\n');
    }
  } catch {
    // ignore
  }
  return '(no mined statistics — run build-database to mine standard models)';
}


export async function prepareCreateTool(request: any, context: XppServerContext): Promise<any> {
  const raw = request?.params?.arguments ?? request;
  const parsed = prepareCreateArgsSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      isError: true,
      content: [{ type: 'text', text: `❌ Invalid parameters: ${parsed.error.message}` }],
    };
  }

  const { goal, objectName, objectType, fieldsHint } = parsed.data;
  const modelName = getConfigManager().getModelName() ?? undefined;
  // Predict the name through the SAME helper d365fo_file(action="create") writes with.
  // Re-deriving it here from applyObjectPrefix(name, prefix) — without modelName — dropped
  // the separator for models whose inferred prefix carries one: prepare promised
  // "ConSKQualityTier" and create wrote "ConSK_QualityTier". The caller then took
  // prepare at its word, hand-fed a leading "_" to compensate, and got "ConSK__QualityTier"
  // on disk, which cost a create + undo + re-create. It also made the collision check probe
  // a name that never gets written, so a real collision read as "No collision".
  // A {Base}{Token}{Feature}_Extension class: create reads the base from [ExtensionOf];
  // there is no source yet, so the index stands in for it (see inferExtendedBase).
  const extendedBase = inferExtendedBase(objectName, modelName, n => {
    try {
      return lookupSymbolsNocase(context.symbolIndex.getReadDb(), n, { types: COC_BASE_SYMBOL_TYPES, limit: 1 }).length > 0;
    } catch {
      return false;
    }
  });
  const finalName = normalizeObjectName(objectName, objectType, modelName, undefined, { extendedBase });

  // For an extension type, the BASE object decides whether the write can work at
  // all — so it is resolved FIRST and its verdict feeds the naming check, which
  // would otherwise answer from the symbol index alone (#983 follow-up).
  // `Base` alone names the base too: create adds the suffix. A class name does not say where
  // its base ends.
  const bareBase = !objectName.includes('.') && objectType !== 'class-extension' && finalName.includes('.') &&
    EXTENSION_BASE_TYPE[objectType] !== undefined;
  const baseObjectName = bareBase ? objectName : objectName.includes('.') ? objectName.slice(0, objectName.indexOf('.')) : '';
  const base = await describeExtensionBase(baseObjectName, objectType, context);

  // Naming is the one asynchronous check (the shared rules await model detection),
  // so it is started first and collected below — the rest still run in one tick.
  const namingPromise = validateNaming(objectName, finalName, objectType, modelName, context, base.exists, bareBase ? baseObjectName : undefined);

  // All lookups are synchronous index queries — run them in one tick.
  const [collisions, naming, similar, edts, labels, propertyDefaults] = [
    checkCollisions(finalName, bareBase ? finalName : objectName, context),
    await namingPromise,
    findSimilarObjects(objectName, objectType, context),
    fieldsHint && fieldsHint.length > 0 ? suggestEdtsForFields(fieldsHint, context) : '',
    findReusableLabels(objectName, goal, context),
    minedPropertyDefaults(objectType, context),
  ];

  const token = createProvenanceToken({
    goal,
    objectName,
    objectType,
    proposedName: finalName,
  });

  // SECTION ORDER IS LOAD-BEARING — same measurement as prepare(change): with a
  // p90 response of 5,011 chars against a 5,000-char cap, whatever sits last is
  // what gets cut. The write contract and the grounding token are the deliverable,
  // so they lead; discovery follows; the ranked-context block is last and budgeted.
  const lines: string[] = [
    `# prepare(mode="create") — ${objectType} \`${finalName}\``,
    '',
    `**Goal:** ${goal}`,
    '',
  ];

  // The write contract for this objectType, so the flow does not spend a round
  // trip on get_knowledge(kind="op-spec") right after this call.
  lines.push(...renderPrepareOpSpec({ mode: 'create', objectType }));

  lines.push(`**Grounding token:** \`${token}\``);
  lines.push('');
  // Was: "generate the object, run validate_code(mode='references') +
  // validate_code(mode='syntax') on the result, then d365fo_file(action='create')"
  // — three round trips where one does. The write path already runs the
  // syntax/BP lint inline (src/tools/write/inlineXppValidation.ts) and resolves
  // references inline when GROUNDING_ENFORCE=true, so both validate_code calls
  // re-ran checks the write was going to run anyway, and each re-bills the whole
  // cached context.
  lines.push(
    `Next: call \`d365fo_file(action="create", objectType="${objectType}", objectName="${objectName}", groundingToken=...)\` ` +
    (isAsGivenNamingMode()
      ? '— the name is written exactly as given (naming.prefixSource=as-given), so pass the full name your instruction file prescribes. '
      : objectName.includes('.') && finalName === objectName
      ? '— the name is written as given; only the suffix after the dot is yours to choose. '
      : objectName.includes('.')
      ? `— it is written as "${finalName}". `
      : '— pass the BASE name, the prefix is applied for you. ') +
    'Syntax/BP linting and (under GROUNDING_ENFORCE=true) ' +
    'reference resolution run INSIDE that call, so no separate validate_code round trip is needed; ' +
    'use `validate_code(mode="both")` only as an optional pre-check on hand-written X++. ' +
    'The token is bound to this object and expires in 30 minutes.',
  );
  lines.push('');
  lines.push('---');
  lines.push('');

  lines.push('### Collision check _(symbol index)_', collisions, '');
  lines.push('### Naming', naming, '');
  if (base.text) {
    lines.push('### Base object _(the thing this extends)_', base.text, '');
  }
  lines.push('### Similar existing objects _(copy patterns from these)_', similar, '');
  if (edts) {
    lines.push('### EDT suggestions for planned fields _(edt index)_', edts, '');
  }
  lines.push('### Reusable labels _(labels index)_', labels, '');
  if (propertyDefaults) {
    lines.push('### Property defaults _(mined from standard models)_', propertyDefaults, '');
  }

  // The red-first offer, for a NEW object that will carry behaviour. On the create
  // path there is no `operation` to read, so the signal is the goal: "calculate
  // the discount" is a rule and gets the offer, "a table for service notes" is a
  // shape and does not.
  try {
    const offer = testFirstOffer({ objectType, goal });
    if (offer) lines.push(...renderTestFirst(offer, objectName, findExistingTests(context, objectName)));
  } catch {
    // Additive — omit on failure.
  }

  // Surface existing code relevant to the goal; best-effort, omit on failure,
  // and deliberately last — see the section-order note above.
  try {
    const ranked = rankContext(context, {
      intent: `${goal} ${objectName} ${(fieldsHint ?? []).join(' ')}`,
      activeObject: { name: objectName, type: objectType },
    });
    lines.push(...budgetRankedContext(renderRankedContext(ranked)), '');
  } catch {
    // Additive — omit on failure.
  }

  return {
    content: [{ type: 'text', text: lines.join('\n') }],
  };
}

// This handler has no schema of its own — it is reached through a unified
// tool. Tool registration (name, description, inputSchema) lives in
// src/server/toolSchemas/, one file per published tool, aggregated by
// toolSchemas/index.ts. It is NOT in mcpServer.ts; that file only spreads
// the aggregated array into the ListTools response.
