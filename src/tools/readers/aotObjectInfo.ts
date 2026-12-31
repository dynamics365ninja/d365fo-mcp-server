/**
 * get_object_info readers for the kinds that had none: workflow categories, types,
 * approvals, tasks, automated tasks and providers (their own part is in
 * workflowProviders.ts), tiles, KPIs, service groups, business events, and query, view
 * and menu-item extensions.
 *
 * Each finds the object's XML through the index (the file, or the copy the index
 * build stored) and, when the index has no row, through the package folders, so a
 * kind the index does not hold yet still reads. The XML is rendered as an outline
 * (aotXmlSummary.ts). A business event is a class: its reader reads the
 * BusinessEvents attribute and the contract's data members instead.
 */

import fs from 'fs/promises';
import path from 'path';
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import type { XppServerContext } from '../../types/context.js';
import { findAotFilesInAllPackages } from '../../utils/objectFileLookup.js';
import { readIndexedXml } from '../../utils/indexedXmlLookup.js';
import { parseAxXml, renderAxXmlBody, childText, type AxXmlNode, type LabelResolver } from './aotXmlSummary.js';

export interface AxKind {
  /** The Ax* folder, which is also the XML root element. */
  folder: string;
  /** symbols.type rows of this kind, when the index holds them. */
  symbolTypes: string[];
  title: string;
}

/** What assigns a workflow step or sets its due date; each names the workflow types it is for. */
export const WORKFLOW_PROVIDER_KINDS: Array<AxKind & { label: string }> = [
  { folder: 'AxWorkflowParticipantAssignmentProvider', symbolTypes: ['workflow-participant-provider'], title: 'Workflow participant provider', label: 'Participant' },
  { folder: 'AxWorkflowHierarchyAssignmentProvider', symbolTypes: ['workflow-hierarchy-provider'], title: 'Workflow hierarchy provider', label: 'Hierarchy' },
  { folder: 'AxWorkflowQueueAssignmentProvider', symbolTypes: ['workflow-queue-provider'], title: 'Workflow queue provider', label: 'Queue' },
  { folder: 'AxWorkflowDueDateCalculationProvider', symbolTypes: ['workflow-due-date-provider'], title: 'Workflow due date provider', label: 'Due date' },
];

const WORKFLOW_KINDS: AxKind[] = [
  { folder: 'AxWorkflowTemplate', symbolTypes: ['workflow-type'], title: 'Workflow type' },
  { folder: 'AxWorkflowCategory', symbolTypes: ['workflow-category'], title: 'Workflow category' },
  { folder: 'AxWorkflowApproval', symbolTypes: ['workflow-approval'], title: 'Workflow approval' },
  { folder: 'AxWorkflowTask', symbolTypes: ['workflow-task'], title: 'Workflow task' },
  { folder: 'AxWorkflowAutomatedTask', symbolTypes: ['workflow-automated-task'], title: 'Workflow automated task' },
  ...WORKFLOW_PROVIDER_KINDS,
];

export const AX_OBJECT_KINDS: Readonly<Record<string, AxKind[]>> = {
  workflow: WORKFLOW_KINDS,
  tile: [{ folder: 'AxTile', symbolTypes: ['tile'], title: 'Tile' }],
  kpi: [{ folder: 'AxKPI', symbolTypes: ['kpi'], title: 'KPI' }],
  cue: [
    { folder: 'AxPartCue', symbolTypes: ['cue'], title: 'Cue' },
    { folder: 'AxPartCueGroup', symbolTypes: ['cue-group'], title: 'Cue group' },
  ],
  aggregate: [
    { folder: 'AxAggregateMeasurement', symbolTypes: ['aggregate-measurement'], title: 'Aggregate measurement' },
    { folder: 'AxAggregateDimension', symbolTypes: ['aggregate-dimension'], title: 'Aggregate dimension' },
    { folder: 'AxAggregateDataEntity', symbolTypes: ['aggregate-data-entity'], title: 'Aggregate data entity' },
  ],
  skill: [{ folder: 'AxSkill', symbolTypes: ['skill'], title: 'Business skill' }],
  'service-group': [{ folder: 'AxServiceGroup', symbolTypes: ['service-group'], title: 'Service group' }],
};

const EXTENSION_KINDS: Readonly<Record<string, AxKind[]>> = {
  'query-extension': [{ folder: 'AxQuerySimpleExtension', symbolTypes: ['query-extension'], title: 'Query extension' }],
  'view-extension': [{ folder: 'AxViewExtension', symbolTypes: ['view-extension'], title: 'View extension' }],
  'menu-item-extension': [
    { folder: 'AxMenuItemDisplayExtension', symbolTypes: ['menu-item-display-extension'], title: 'Display menu item extension' },
    { folder: 'AxMenuItemActionExtension', symbolTypes: ['menu-item-action-extension'], title: 'Action menu item extension' },
    { folder: 'AxMenuItemOutputExtension', symbolTypes: ['menu-item-output-extension'], title: 'Output menu item extension' },
  ],
};

export interface FoundAxXml {
  name: string;
  kind: AxKind;
  xml: string;
  /** Where the XML came from: a path, or the index's stored copy. */
  source: string;
  model: string;
}

/** Model folder of `<Package>/<Model>/<AxFolder>/<Name>.xml`. */
const modelOfPath = (file: string) => path.basename(path.dirname(path.dirname(file)));

/** The index database, or undefined on a host without one. */
export function indexDb(context: Pick<XppServerContext, 'symbolIndex'>): any {
  try { return context.symbolIndex.getReadDb(); } catch { return undefined; }
}

/** The XML of one named object of any of these kinds, or null. */
export async function findAxXml(
  context: Pick<XppServerContext, 'symbolIndex'>,
  name: string,
  kinds: readonly AxKind[],
  modelName?: string,
): Promise<FoundAxXml | null> {
  const db = indexDb(context);
  for (const kind of kinds) {
    if (!db) break;
    const found = await readIndexedXml(db, name, kind.symbolTypes, modelName).catch(() => null);
    if (found && (!modelName || found.ref.indexedModel.toLowerCase() === modelName.toLowerCase())) {
      return {
        name: found.ref.name, kind, xml: found.xml, model: found.ref.indexedModel || found.ref.model,
        source: found.source === 'stored' ? 'stored copy in the index' : (found.ref.localPath ?? found.ref.indexedPath ?? '—'),
      };
    }
  }
  const want = `${name.toLowerCase()}.xml`;
  for (const kind of kinds) {
    const files = await findAotFilesInAllPackages(kind.folder, f => f.toLowerCase() === want).catch(() => [] as string[]);
    const file = files.find(f => !modelName || modelOfPath(f).toLowerCase() === modelName.toLowerCase());
    if (!file) continue;
    const xml = await fs.readFile(file, 'utf-8').catch(() => null);
    if (xml !== null) return { name: path.basename(file, '.xml'), kind, xml, source: file, model: modelOfPath(file) };
  }
  return null;
}

/** en-US text for a label reference from the index, falling back to any language. */
export function labelResolverFor(context: Pick<XppServerContext, 'symbolIndex'>): LabelResolver {
  return (ref: string) => {
    try {
      const rows = (context.symbolIndex as any).getLabelById?.(ref) as Array<{ language: string; text: string }> | undefined;
      if (!rows?.length) return null;
      return (rows.find(r => r.language.toLowerCase() === 'en-us') ?? rows[0]).text;
    } catch {
      return null;
    }
  };
}

const text = (t: string, isError = false) => ({ content: [{ type: 'text', text: t }], ...(isError ? { isError: true } : {}) });

function argName(request: CallToolRequest): string {
  const a = (request.params.arguments ?? {}) as Record<string, unknown>;
  return String(a.name ?? a.objectName ?? '').trim();
}

function argModel(request: CallToolRequest): string | undefined {
  const m = ((request.params.arguments ?? {}) as Record<string, unknown>).modelName;
  return typeof m === 'string' && m ? m : undefined;
}

function renderFound(found: FoundAxXml, context: Pick<XppServerContext, 'symbolIndex'>): string {
  const root = parseAxXml(found.xml);
  const head = `# ${found.kind.title}: \`${found.name}\`\n\n**Model:** ${found.model}\n**Source:** ${found.source}`;
  if (!root) return `${head}\n\n(the XML has no root element)`;
  const body = renderAxXmlBody(root, { resolveLabel: labelResolverFor(context) });
  return `${head}\n\n${body || '(no properties set)'}`;
}

/** Text a reader adds below the outline of the object it found; '' for none. */
type ExtraSection = (found: FoundAxXml, context: XppServerContext) => Promise<string>;

/** Reader for a kind that is one object per name: workflow kinds, tile, KPI, service group. */
export function makeAxObjectInfoTool(objectType: keyof typeof AX_OBJECT_KINDS, extraSection?: ExtraSection) {
  const kinds = AX_OBJECT_KINDS[objectType];
  return async function axObjectInfoTool(request: CallToolRequest, context: XppServerContext) {
    const name = argName(request);
    if (!name) return text(`❌ get_object_info(objectType="${objectType}"): name is required.`, true);
    try {
      const found = await findAxXml(context, name, kinds, argModel(request));
      if (!found) {
        return text(`${kinds.map(k => k.title).join(' / ')} "${name}" not found in the index or the package folders (${kinds.map(k => k.folder).join(', ')}).`, true);
      }
      const extra = await extraSection?.(found, context);
      return text(renderFound(found, context) + (extra ? `\n\n${extra}` : ''));
    } catch (error) {
      return text(`❌ Error reading ${objectType} "${name}": ${error instanceof Error ? error.message : String(error)}`, true);
    }
  };
}

/** Names of every extension of a base object, from the index and the package folders. */
async function listExtensions(
  context: Pick<XppServerContext, 'symbolIndex'>,
  base: string,
  kinds: readonly AxKind[],
): Promise<Array<{ name: string; kind: AxKind }>> {
  const out = new Map<string, { name: string; kind: AxKind }>();
  const prefix = `${base.toLowerCase()}.`;
  for (const kind of kinds) {
    try {
      const db = context.symbolIndex.getReadDb();
      const rows = db.prepare(
        `SELECT name FROM symbols WHERE type IN (${kind.symbolTypes.map(() => '?').join(',')})
           AND parent_name IS NULL AND (name LIKE ? OR extends_class = ?) ORDER BY name LIMIT 200`,
      ).all(...kind.symbolTypes, `${base}.%`, base) as Array<{ name: string }>;
      for (const r of rows) if (!out.has(r.name.toLowerCase())) out.set(r.name.toLowerCase(), { name: r.name, kind });
    } catch { /* no index: the folders below still answer */ }
    const files = await findAotFilesInAllPackages(kind.folder,
      f => f.toLowerCase().startsWith(prefix) && f.toLowerCase().endsWith('.xml')).catch(() => [] as string[]);
    for (const f of files) {
      const n = path.basename(f, '.xml');
      if (!out.has(n.toLowerCase())) out.set(n.toLowerCase(), { name: n, kind });
    }
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Reader for query, view and menu-item extensions. A full extension name
 * (`Base.Suffix`) shows that one extension, a base name every extension of it,
 * each with only what it adds or changes.
 */
export function makeAxExtensionInfoTool(objectType: keyof typeof EXTENSION_KINDS) {
  const kinds = EXTENSION_KINDS[objectType];
  return async function axExtensionInfoTool(request: CallToolRequest, context: XppServerContext) {
    const name = argName(request);
    if (!name) return text(`❌ get_object_info(objectType="${objectType}"): name is required.`, true);
    try {
      const modelName = argModel(request);
      if (name.includes('.')) {
        const found = await findAxXml(context, name, kinds, modelName);
        if (found) return text(renderFound(found, context));
      }
      const base = name.split('.')[0];
      const all = await listExtensions(context, base, kinds);
      if (all.length === 0) {
        return text(`No ${objectType} of "${base}" found in the index or the package folders (${kinds.map(k => k.folder).join(', ')}).`, true);
      }
      const shown = all.slice(0, 10);
      const parts: string[] = [`# Extensions of \`${base}\` (${all.length})`];
      for (const ext of shown) {
        const found = await findAxXml(context, ext.name, [ext.kind], modelName);
        if (!found) { parts.push(`## \`${ext.name}\`\n(indexed, but its XML could not be read here)`); continue; }
        const root = parseAxXml(found.xml);
        const body = root ? renderAxXmlBody(root, { resolveLabel: labelResolverFor(context), maxItems: 25 }) : '';
        parts.push(`## \`${found.name}\` (${found.kind.title.toLowerCase()}, model ${found.model})\n${body.replace(/^## /gm, '### ') || '(changes nothing)'}`);
      }
      if (all.length > shown.length) {
        parts.push(`… ${all.length - shown.length} more: ${all.slice(shown.length).map(e => e.name).join(', ')}. Pass a full extension name to read one.`);
      }
      return text(parts.join('\n\n'));
    } catch (error) {
      return text(`❌ Error reading ${objectType} "${name}": ${error instanceof Error ? error.message : String(error)}`, true);
    }
  };
}

export const queryExtensionInfoTool = makeAxExtensionInfoTool('query-extension');
export const viewExtensionInfoTool = makeAxExtensionInfoTool('view-extension');
export const menuItemExtensionInfoTool = makeAxExtensionInfoTool('menu-item-extension');
export const tileInfoTool = makeAxObjectInfoTool('tile');
export const kpiInfoTool = makeAxObjectInfoTool('kpi');
export const cueInfoTool = makeAxObjectInfoTool('cue');
export const aggregateInfoTool = makeAxObjectInfoTool('aggregate');
export const skillInfoTool = makeAxObjectInfoTool('skill');
export const serviceGroupInfoTool = makeAxObjectInfoTool('service-group');

// ---------------------------------------------------------------------------
// Business events
// ---------------------------------------------------------------------------

const CLASS_KIND: AxKind = { folder: 'AxClass', symbolTypes: ['class'], title: 'Class' };

/** Arguments of the first `[BusinessEvents(...)]` attribute, split at top-level commas. */
export function businessEventsAttributeArgs(declaration: string): string[] | null {
  const m = /\[\s*BusinessEvents\s*\(/i.exec(declaration);
  if (!m) return null;
  const args: string[] = [];
  let depth = 1;
  let cur = '';
  let quote: string | null = null;
  for (let i = m.index + m[0].length; i < declaration.length; i++) {
    const ch = declaration[i];
    if (quote) {
      cur += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
    if (ch === '(') depth++;
    if (ch === ')') {
      depth--;
      if (depth === 0) { args.push(cur.trim()); return args; }
    }
    if (ch === ',' && depth === 1) { args.push(cur.trim()); cur = ''; continue; }
    cur += ch;
  }
  return null;
}

/** The class a declaration extends, or undefined. */
export function extendsOf(declaration: string): string | undefined {
  return /\bclass\s+\w+\s+extends\s+(\w+)/i.exec(declaration)?.[1];
}

export interface ContractMember { member: string; method: string; type: string; label?: string }

/** `[DataMember('Name')]` methods of a contract class, with their BusinessEventsDataMember label. */
export function contractMembers(classRoot: AxXmlNode): ContractMember[] {
  const methods = classRoot.children.find(c => c.tag === 'SourceCode')?.children.find(c => c.tag === 'Methods')?.children ?? [];
  const out: ContractMember[] = [];
  for (const method of methods) {
    const src = childText(method, 'Source') ?? '';
    const m = /\[([^\]]*\bDataMember\s*\([^\]]*)\]\s*(?:(?:public|protected|internal|private|final|static)\s+)*([\w.[\]]+)\s+(\w+)\s*\(/i.exec(src);
    if (!m) continue;
    const name = /\bDataMember\s*\(\s*(['"])([^'"]*)\1/i.exec(m[1])?.[2];
    const label = /\bBusinessEventsDataMember\s*\(\s*(['"])([^'"]*)\1/i.exec(m[1])?.[2];
    out.push({ member: name || m[3], type: m[2], method: m[3], ...(label ? { label } : {}) });
  }
  return out;
}

const unquote = (s: string) => s.replace(/^(['"])(.*)\1$/, '$2');
const stripStr = (s: string) => /^\w+Str\s*\(\s*(\w+)\s*\)$/i.exec(s)?.[1] ?? unquote(s);

function declarationOf(root: AxXmlNode): string {
  return root.children.find(c => c.tag === 'SourceCode')?.children.find(c => c.tag === 'Declaration')?.text ?? '';
}

/** Ancestors of a class from the index (extends_class), up to ten levels. */
function ancestors(context: Pick<XppServerContext, 'symbolIndex'>, start: string | undefined): string[] {
  const chain: string[] = [];
  try {
    const db = context.symbolIndex.getReadDb();
    const stmt = db.prepare(`SELECT extends_class FROM symbols WHERE type = 'class' AND name = ? AND parent_name IS NULL LIMIT 1`);
    let cur = start;
    while (cur && chain.length < 10 && !chain.includes(cur)) {
      chain.push(cur);
      if (cur.toLowerCase() === 'businesseventsbase') break;
      cur = (stmt.get(cur) as { extends_class?: string } | undefined)?.extends_class || undefined;
    }
  } catch {
    if (start) chain.push(start);
  }
  return chain;
}

export async function businessEventInfoTool(request: CallToolRequest, context: XppServerContext) {
  const name = argName(request);
  if (!name) return text('❌ get_object_info(objectType="business-event"): name is required.', true);
  try {
    const found = await findAxXml(context, name, [CLASS_KIND], argModel(request));
    if (!found) return text(`Business event class "${name}" not found in the index or the package folders. List them: search(query="${name}", types=["business-event"]) or search for classes extending BusinessEventsBase.`, true);
    const root = parseAxXml(found.xml);
    const decl = root ? declarationOf(root) : '';
    const attr = businessEventsAttributeArgs(decl);
    const chain = ancestors(context, extendsOf(decl));
    const isEvent = chain.some(c => c.toLowerCase() === 'businesseventsbase');
    if (!attr && !isEvent) {
      return text(`Class "${found.name}" is not a business event: it has no [BusinessEvents] attribute and does not extend BusinessEventsBase${chain.length ? ` (extends ${chain.join(' → ')})` : ''}. Read it with objectType="class".`, true);
    }
    const resolve = labelResolverFor(context);
    const labelLine = (title: string, raw?: string) => {
      if (!raw) return null;
      const v = unquote(raw).replace(/^literalStr\s*\(\s*(['"])(.*)\1\s*\)$/i, '$2');
      const ref = v.startsWith('@') ? v : /^\w+:\w+$/.test(v) ? `@${v}` : null;
      const t = ref ? resolve(ref) : null;
      return `- ${title}: ${v}${t ? ` ("${t}")` : ''}`;
    };
    const contract = attr?.[0] ? stripStr(attr[0]) : undefined;
    const lines: string[] = [
      `# Business event: \`${found.name}\``, '',
      `**Model:** ${found.model}`, `**Source:** ${found.source}`, '',
      `- Extends: ${chain.length ? chain.join(' → ') : '—'}`,
      `- Contract: ${contract ? `\`${contract}\`` : '— (no [BusinessEvents] attribute)'}`,
    ];
    for (const l of [labelLine('Name', attr?.[1]), labelLine('Description', attr?.[2])]) if (l) lines.push(l);
    if (attr?.[3]) lines.push(`- Module: ${attr[3]}`);
    const methods = root?.children.find(c => c.tag === 'SourceCode')?.children.find(c => c.tag === 'Methods')?.children ?? [];
    const methodNames = methods.map(m => childText(m, 'Name')).filter((n): n is string => !!n);
    lines.push(`- buildContract: ${methodNames.some(n => n.toLowerCase() === 'buildcontract') ? 'implemented' : 'not found in this class (inherited or missing)'}`);
    const creators = methodNames.filter(n => /^(new|construct)\w+/i.test(n) && n.toLowerCase() !== 'new');
    if (creators.length) lines.push(`- Created by: ${creators.map(n => `${n}()`).join(', ')}`);

    if (contract) {
      const c = await findAxXml(context, contract, [CLASS_KIND]);
      const croot = c ? parseAxXml(c.xml) : null;
      if (!croot) {
        lines.push('', `## Payload`, `Contract class \`${contract}\` not found.`);
      } else {
        const members = contractMembers(croot);
        lines.push('', `## Payload: ${members.length} data member(s) of \`${contract}\` (model ${c!.model})`);
        lines.push(...members.map(m => {
          const t = m.label ? resolve(m.label) : null;
          return `- \`${m.member}\`: ${m.type} (${m.method})${m.label ? ` — ${m.label}${t ? ` ("${t}")` : ''}` : ''}`;
        }));
        if (members.length === 0) lines.push('(no [DataMember] methods)');
      }
    }
    return text(lines.join('\n'));
  } catch (error) {
    return text(`❌ Error reading business event "${name}": ${error instanceof Error ? error.message : String(error)}`, true);
  }
}
