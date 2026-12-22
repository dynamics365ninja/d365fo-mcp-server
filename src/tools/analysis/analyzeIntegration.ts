/**
 * analyze_code(mode="integration") — what a model exposes to other systems, and what would
 * keep it from working.
 *
 * Inventory, read from the model's own files on disk:
 *   • data entities: OData (IsPublic, PublicEntityName / PublicCollectionName), DMF
 *     (DataManagementEnabled, its staging table), the entity key, the category;
 *   • custom services: class, operations, and the service groups that deploy them;
 *   • business events: classes extending BusinessEventsBase.
 *
 * Readiness, per entity and service, with the rule that fails:
 *   OData  — a public entity needs PublicEntityName, PublicCollectionName and an entity key,
 *            and no two public entities of the model may share a name or a collection name;
 *   DMF    — a DMF-enabled entity needs a staging table, the staging table needs the
 *            DefinitionGroup and ExecutionId fields DMF writes, and the entity needs a key;
 *   keys   — every key field is a field of the entity;
 *   services — a service is reached only through a service group.
 * Microsoft Learn: "Data entities overview", "Data management package REST API", "Custom
 * service development".
 */

import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import { readdir, readFile } from 'fs/promises';
import path from 'path';
import type { XppServerContext } from '../../types/context.js';
import { getConfigManager } from '../../utils/configManager.js';
import { findAotFilesInAllPackages, findModelDescriptorPath } from '../../utils/objectFileLookup.js';

const NESTED = /<(SourceCode|FieldGroups|Fields|Keys|Relations|ViewMetadata|Mappings|Ranges|StateMachines|DeleteActions|Indexes|Operations|Services)>[\s\S]*?<\/\1>/g;

/** The object's own properties: root-level `<Tag>value</Tag>`, nested blocks cut out. */
export function rootProperties(xml: string): Map<string, string> {
  const flat = xml.replace(NESTED, '');
  const props = new Map<string, string>();
  for (const m of flat.matchAll(/<([A-Za-z]\w*)>([^<]*)<\/\1>/g)) {
    if (!props.has(m[1])) props.set(m[1], m[2].trim());
  }
  return props;
}

const block = (xml: string, tag: string) => new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(xml)?.[1] ?? '';
const SYSTEM_FIELDS = new Set([
  'dataareaid', 'recid', 'recversion', 'partition', 'createddatetime', 'modifieddatetime', 'createdby', 'modifiedby',
  'createdtransactionid', 'modifiedtransactionid',
]);
const yes = (v?: string) => /^yes$/i.test(v ?? '');

export interface EntityReadiness {
  name: string;
  odata: boolean;
  publicEntityName?: string;
  publicCollectionName?: string;
  dmf: boolean;
  stagingTable?: string;
  keyFields: string[];
  category?: string;
  readOnly: boolean;
  /** ❌ errors and ⚠️ warnings. */
  findings: string[];
}

/** Readiness of one entity from its XML. Staging and duplicate checks are added by the caller. */
export function readEntity(xml: string): EntityReadiness {
  const props = rootProperties(xml);
  // AxDataEntityViewField occurs only in the entity's own field list (field groups and keys
  // hold AxTableFieldGroupField / AxDataEntityViewKeyField), so the whole document is read.
  const fields = new Set([...xml.matchAll(/<AxDataEntityViewField\b[^>]*>\s*<Name>([^<]+)<\/Name>/g)]
    .map(m => m[1].trim().toLowerCase()));
  const keys = block(xml, 'Keys');
  const primaryKey = props.get('PrimaryKey');
  // The primary key when it is named, else the first key.
  const keyBlocks = [...keys.matchAll(/<AxDataEntityViewKey>([\s\S]*?)<\/AxDataEntityViewKey>/g)].map(m => m[1]);
  const primary = keyBlocks.find(k => primaryKey && new RegExp(`<Name>${primaryKey}</Name>`, 'i').test(k)) ?? keyBlocks[0] ?? '';
  const keyFields = [...primary.matchAll(/<DataField>([^<]+)<\/DataField>/g)].map(m => m[1].trim());

  const e: EntityReadiness = {
    name: props.get('Name') ?? '',
    odata: yes(props.get('IsPublic')),
    publicEntityName: props.get('PublicEntityName') || undefined,
    publicCollectionName: props.get('PublicCollectionName') || undefined,
    dmf: yes(props.get('DataManagementEnabled')),
    stagingTable: props.get('DataManagementStagingTable') || undefined,
    keyFields,
    category: props.get('EntityCategory') || undefined,
    readOnly: yes(props.get('IsReadOnly')),
    findings: [],
  };
  if (e.odata) {
    if (!e.publicEntityName) e.findings.push('❌ OData: public, but no PublicEntityName');
    if (!e.publicCollectionName) e.findings.push('❌ OData: public, but no PublicCollectionName');
  }
  if (e.dmf && !e.stagingTable) e.findings.push('❌ DMF: enabled, but no DataManagementStagingTable');
  if (e.odata && keyFields.length === 0) e.findings.push('⚠️ OData: no entity key, so no single record can be addressed');
  else if (e.dmf && keyFields.length === 0) e.findings.push('⚠️ DMF: no entity key, so an import cannot match existing records');
  // System fields (DataAreaId, RecId, ...) are in every entity without being listed.
  const missing = keyFields.filter(f => !fields.has(f.toLowerCase()) && !SYSTEM_FIELDS.has(f.toLowerCase()));
  if (missing.length > 0) e.findings.push(`❌ key field(s) not in the entity: ${missing.join(', ')}`);
  if (primaryKey && keyBlocks.length > 0 && !keyBlocks.some(k => new RegExp(`<Name>${primaryKey}</Name>`, 'i').test(k))) {
    // A warning, not an error: shipped Microsoft entities that compile and serve OData carry
    // such a PrimaryKey (PurchProductDescriptionVendorGroupEntity, SalesProductDescriptionCustomerGroupEntity).
    e.findings.push(`⚠️ PrimaryKey ${primaryKey} names none of the entity's keys`);
  }
  return e;
}

/** What a staging table lacks of the fields DMF writes. */
export function stagingProblems(xml: string): string[] {
  const names = new Set([...xml.matchAll(/<AxTableField\b[^>]*>\s*<Name>([^<]+)<\/Name>/g)].map(m => m[1].trim().toLowerCase()));
  return ['DefinitionGroup', 'ExecutionId'].filter(f => !names.has(f.toLowerCase()));
}

/** Two public entities with one OData name, or one collection name: the second is not served. */
export function duplicatePublicNames(entities: EntityReadiness[]): Map<string, string> {
  const byName = new Map<string, string[]>();
  for (const e of entities.filter(x => x.odata)) {
    for (const n of [e.publicEntityName, e.publicCollectionName]) {
      if (!n) continue;
      byName.set(n.toLowerCase(), [...new Set([...(byName.get(n.toLowerCase()) ?? []), e.name])]);
    }
  }
  const out = new Map<string, string>();
  for (const [n, owners] of byName) if (owners.length > 1) for (const o of owners) out.set(o, n);
  return out;
}

export interface ServiceInfo { name: string; className?: string; operations: string[]; groups: string[] }

export function readService(xml: string): ServiceInfo {
  const props = rootProperties(xml);
  const operations = [...xml.matchAll(/<AxServiceOperation>\s*<Name>([^<]+)<\/Name>/g)].map(m => m[1].trim());
  return { name: props.get('Name') ?? '', className: props.get('Class') || undefined, operations, groups: [] };
}

/** Service group name and the services it lists. */
export function readServiceGroup(xml: string): { name: string; services: string[] } {
  const props = rootProperties(xml);
  const services = [...xml.matchAll(/<AxServiceGroupService>[\s\S]*?<Service>([^<]+)<\/Service>/g)].map(m => m[1].trim());
  return { name: props.get('Name') ?? '', services };
}

/** A business event class: its name, or null when the class is not one. */
export function readBusinessEvent(xml: string): { name: string; attributed: boolean } | null {
  const decl = /<Declaration><!\[CDATA\[([\s\S]*?)\]\]><\/Declaration>/.exec(xml)?.[1] ?? '';
  const m = /\bclass\s+(\w+)\s+extends\s+BusinessEventsBase\b/i.exec(decl);
  // An abstract base of several events is not an event of its own.
  if (!m || /\babstract\b[^{]*\bclass\b/i.test(decl.slice(0, m.index + m[0].length))) return null;
  return { name: m[1], attributed: /\[\s*BusinessEvents\s*\(/i.test(decl) };
}

async function xmlFiles(dir: string): Promise<Array<{ name: string; xml: string }>> {
  let names: string[];
  try { names = await readdir(dir); } catch { return []; }
  const out: Array<{ name: string; xml: string }> = [];
  for (const n of names.filter(f => f.toLowerCase().endsWith('.xml')).sort()) {
    try { out.push({ name: n.slice(0, -4), xml: await readFile(path.join(dir, n), 'utf-8') }); } catch { /* unreadable */ }
  }
  return out;
}

export interface IntegrationInventory {
  model: string;
  entities: EntityReadiness[];
  services: ServiceInfo[];
  businessEvents: Array<{ name: string; attributed: boolean }>;
}

/**
 * The inventory of one model folder (`<package>/<model>`). `findStaging` returns the XML of
 * a staging table that is not in this model, or null.
 */
export async function inventoryModel(
  model: string,
  modelDir: string,
  findStaging: (name: string) => Promise<string | null> = async () => null,
): Promise<IntegrationInventory> {
  const entities = (await xmlFiles(path.join(modelDir, 'AxDataEntityView'))).map(f => readEntity(f.xml));
  const ownTables = new Map((await xmlFiles(path.join(modelDir, 'AxTable'))).map(t => [t.name.toLowerCase(), t.xml]));
  for (const e of entities) {
    if (!e.dmf || !e.stagingTable) continue;
    const xml = ownTables.get(e.stagingTable.toLowerCase()) ?? await findStaging(e.stagingTable);
    if (xml === null || xml === undefined) {
      e.findings.push(`⚠️ DMF: staging table ${e.stagingTable} not found on disk`);
      continue;
    }
    const lacks = stagingProblems(xml);
    if (lacks.length > 0) e.findings.push(`❌ DMF: staging table ${e.stagingTable} has no ${lacks.join(' or ')} field`);
  }
  const dup = duplicatePublicNames(entities);
  for (const e of entities) {
    const n = dup.get(e.name);
    if (n) e.findings.push(`❌ OData: name "${n}" is used by another public entity of this model`);
  }

  const services = (await xmlFiles(path.join(modelDir, 'AxService'))).map(f => readService(f.xml));
  const groups = (await xmlFiles(path.join(modelDir, 'AxServiceGroup'))).map(f => readServiceGroup(f.xml));
  for (const s of services) {
    s.groups = groups.filter(g => g.services.some(x => x.toLowerCase() === s.name.toLowerCase())).map(g => g.name);
  }
  const businessEvents = (await xmlFiles(path.join(modelDir, 'AxClass')))
    .map(f => readBusinessEvent(f.xml)).filter((b): b is { name: string; attributed: boolean } => !!b);
  return { model, entities, services, businessEvents };
}

export function renderInventory(inv: IntegrationInventory): string {
  const lines = [`## Integration inventory — ${inv.model}`];
  const errors = (fs: string[]) => fs.filter(f => f.startsWith('❌')).length;
  const odata = inv.entities.filter(e => e.odata).length;
  const dmf = inv.entities.filter(e => e.dmf).length;
  lines.push(
    `${inv.entities.length} data entit${inv.entities.length === 1 ? 'y' : 'ies'} (${odata} OData, ${dmf} DMF), ` +
    `${inv.services.length} service(s), ${inv.businessEvents.length} business event(s).`,
  );
  if (inv.entities.length > 0) {
    lines.push('', '### Data entities', '', '| Entity | OData | DMF | Key | Category | Findings |', '|---|---|---|---|---|---|');
    for (const e of inv.entities) {
      const od = e.odata ? `✅ /data/${e.publicCollectionName ?? '?'}` : '–';
      const dm = e.dmf ? `✅ ${e.stagingTable ?? '?'}` : '–';
      const ro = e.readOnly ? ' (read-only)' : '';
      lines.push(`| ${e.name}${ro} | ${od} | ${dm} | ${e.keyFields.join(', ') || '–'} | ${e.category ?? '–'} | ` +
        `${e.findings.length ? e.findings.join('; ') : (e.odata || e.dmf ? '✅' : 'internal only')} |`);
    }
  }
  if (inv.services.length > 0) {
    lines.push('', '### Services', '', '| Service | Class | Operations | Service groups |', '|---|---|---|---|');
    for (const s of inv.services) {
      lines.push(`| ${s.name} | ${s.className ?? '–'} | ${s.operations.join(', ') || '–'} | ` +
        `${s.groups.length ? s.groups.join(', ') : '⚠️ none of this model: not deployed unless a group elsewhere lists it'} |`);
    }
  }
  if (inv.businessEvents.length > 0) {
    lines.push('', '### Business events', '');
    for (const b of inv.businessEvents) {
      lines.push(`- ${b.name}${b.attributed ? '' : ' ⚠️ no [BusinessEvents(...)] attribute: not in the business event catalog'}`);
    }
  }
  const total = inv.entities.reduce((n, e) => n + errors(e.findings), 0);
  lines.push('', total === 0 ? '- ✅ No readiness error found.' : `- ❌ ${total} readiness error(s) above.`,
    '- Read from the model\'s files on disk. Security (a privilege granting the entity or operation) is checked by verify_d365fo_project.');
  return lines.join('\n');
}

export async function analyzeIntegrationTool(request: CallToolRequest, _context: XppServerContext) {
  const args = (request.params.arguments ?? {}) as Record<string, unknown>;
  const configManager = getConfigManager();
  await configManager.ensureLoaded();
  const requested = typeof args.modelName === 'string' && args.modelName.trim() ? args.modelName.trim() : undefined;
  const descriptor = await findModelDescriptorPath(requested);
  if (!descriptor) {
    return {
      content: [{ type: 'text', text: `❌ analyze_code(mode="integration"): model ${requested ? `"${requested}" ` : ''}not found on disk. Pass modelName.` }],
      isError: true,
    };
  }
  const modelDir = path.join(path.dirname(path.dirname(descriptor.filePath)), descriptor.model);
  const inv = await inventoryModel(descriptor.model, modelDir, async name => {
    const hits = await findAotFilesInAllPackages('AxTable', f => f.toLowerCase() === `${name.toLowerCase()}.xml`).catch(() => []);
    if (hits.length === 0) return null;
    try { return await readFile(hits[0], 'utf-8'); } catch { return null; }
  });
  return { content: [{ type: 'text', text: renderInventory(inv) }] };
}
