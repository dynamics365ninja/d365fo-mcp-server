/**
 * The AxCompositeDataEntityView document d365fo_file(action="create",
 * objectType="composite-data-entity") writes: one root data entity and the entities
 * embedded under it, the shape a header/lines import or export (DMF) uses.
 *
 * Shape from the 66 composite entities shipped in PackagesLocalDirectory (BankJournalEntity,
 * DMFTestCompositeHeaderLineEntity):
 *   - root children in the order Name, SourceCode, ConfigurationKey, DeveloperDocumentation,
 *     FormRef, Label, (Tags,) EntityCategory, IsReadOnly, RootDataEntities. Tags is written
 *     after the create by tagsApply.ts, in its place.
 *   - SourceCode holds the class declaration with the [CompositeDataEntityView] attribute.
 *   - RootDataEntities holds exactly one AxDataEntityViewReferenceRoot (66 of 66): Name,
 *     DataEntity, EmbeddedDataEntities. Each AxDataEntityViewReferenceEmbedded adds Relation,
 *     the relation of the embedded entity to its parent, after EmbeddedDataEntities. An empty
 *     EmbeddedDataEntities is written self-closing.
 *
 * Entity and relation names are written VERBATIM: create does not read the entities, so a
 * name that does not exist fails at build. Name defaults to the entity name (as on most
 * shipped references).
 */
import { escapeXml } from '../../utils/xmlEscape.js';
import { assertKnownEnumValue } from '../../utils/axEnumProperties.js';

const ENTITY_CATEGORIES = ['Parameter', 'Reference', 'Master', 'Document', 'Transaction'] as const;
const AOT_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
/** Embedded entities nest; the deepest shipped tree is five levels below the root. */
const MAX_DEPTH = 10;

/** `properties` keys the composite create reads. `tags` is written after the create. */
const KNOWN_KEYS = new Set([
  'rootDataEntity', 'embedded', 'label', 'configurationKey', 'developerDocumentation', 'formRef',
  'entityCategory', 'isReadOnly', 'tags',
]);

/** `properties` keys the generator does not read; the create reply lists them. */
export function findIgnoredCompositeEntityProperties(properties?: Record<string, any>): string[] {
  return Object.keys(properties ?? {}).filter(k => !KNOWN_KEYS.has(k) && properties![k] !== undefined);
}

interface Ctx {
  composite: string;
  names: Set<string>;
}

function refuse(ctx: Ctx, why: string): never {
  throw new Error(`composite-data-entity '${ctx.composite}': ${why} — nothing was written.`);
}

function aotName(ctx: Ctx, value: unknown, what: string): string {
  const v = String(value ?? '').trim();
  if (!AOT_NAME.test(v)) refuse(ctx, `${what} "${v}" is not a valid AOT name`);
  return v;
}

/** Reference names must be unique across the whole tree: they name the nodes DMF maps. */
function claim(ctx: Ctx, name: string): void {
  if (ctx.names.has(name.toLowerCase())) refuse(ctx, `two data entity references are called '${name}'; give one its own name`);
  ctx.names.add(name.toLowerCase());
}

function embeddedXml(ctx: Ctx, raw: unknown, indent: string, depth: number): string {
  if (depth > MAX_DEPTH) refuse(ctx, `embedded entities nest deeper than ${MAX_DEPTH} levels`);
  const list: unknown[] = raw === undefined || raw === null ? [] : Array.isArray(raw) ? raw : [raw];
  if (!list.length) return `${indent}<EmbeddedDataEntities />\n`;
  const items = list.map(entry => {
    const e = (entry ?? {}) as Record<string, unknown>;
    const dataEntity = aotName(ctx, e.dataEntity, 'embedded dataEntity');
    const name = e.name === undefined || e.name === null || e.name === '' ? dataEntity : aotName(ctx, e.name, 'embedded name');
    if (e.relation === undefined || e.relation === null || String(e.relation).trim() === '') {
      refuse(ctx, `embedded entity '${name}' needs relation, the relation of ${dataEntity} to the entity it is embedded in`);
    }
    const relation = aotName(ctx, e.relation, `relation of '${name}'`);
    claim(ctx, name);
    const i = `${indent}\t\t`;
    return (
      `${indent}\t<AxDataEntityViewReferenceEmbedded>\n` +
      `${i}<Name>${name}</Name>\n` +
      `${i}<DataEntity>${dataEntity}</DataEntity>\n` +
      embeddedXml(ctx, e.embedded, i, depth + 1) +
      `${i}<Relation>${relation}</Relation>\n` +
      `${indent}\t</AxDataEntityViewReferenceEmbedded>\n`
    );
  });
  return `${indent}<EmbeddedDataEntities>\n${items.join('')}${indent}</EmbeddedDataEntities>\n`;
}

const opt = (element: string, value: unknown): string => {
  const v = value === undefined || value === null ? '' : String(value).trim();
  return v ? `\t<${element}>${escapeXml(v)}</${element}>\n` : '';
};

export function buildAxCompositeDataEntityXml(name: string, properties?: Record<string, any>): string {
  const ctx: Ctx = { composite: name, names: new Set() };
  const p = properties ?? {};
  const rootRaw = p.rootDataEntity;
  const root = (typeof rootRaw === 'string' ? { dataEntity: rootRaw } : (rootRaw ?? {})) as Record<string, unknown>;
  if (root.dataEntity === undefined || root.dataEntity === null || String(root.dataEntity).trim() === '') {
    refuse(ctx, 'properties.rootDataEntity is REQUIRED (the header entity, or {dataEntity, name?})');
  }
  const rootEntity = aotName(ctx, root.dataEntity, 'rootDataEntity');
  const rootName = root.name === undefined || root.name === null || root.name === '' ? rootEntity : aotName(ctx, root.name, 'rootDataEntity name');
  claim(ctx, rootName);
  // embedded may sit on the root object or beside it.
  const embedded = embeddedXml(ctx, root.embedded ?? p.embedded, '\t\t\t', 1);

  const category = p.entityCategory === undefined || p.entityCategory === null || p.entityCategory === ''
    ? ''
    : assertKnownEnumValue(`composite-data-entity '${name}': entityCategory`, p.entityCategory, ENTITY_CATEGORIES, '');
  const readOnly = p.isReadOnly === true || /^(yes|true)$/i.test(String(p.isReadOnly ?? ''));

  return (
    `<?xml version="1.0" encoding="utf-8"?>\n` +
    `<AxCompositeDataEntityView xmlns:i="http://www.w3.org/2001/XMLSchema-instance">\n` +
    `\t<Name>${name}</Name>\n` +
    `\t<SourceCode>\n\t\t<Declaration><![CDATA[\n[CompositeDataEntityView]\npublic class ${name}\n{\n}\n\n]]></Declaration>\n` +
    `\t\t<Methods />\n\t</SourceCode>\n` +
    opt('ConfigurationKey', p.configurationKey) +
    opt('DeveloperDocumentation', p.developerDocumentation) +
    opt('FormRef', p.formRef) +
    opt('Label', p.label) +
    (category ? `\t<EntityCategory>${category}</EntityCategory>\n` : '') +
    (readOnly ? `\t<IsReadOnly>Yes</IsReadOnly>\n` : '') +
    `\t<RootDataEntities>\n` +
    `\t\t<AxDataEntityViewReferenceRoot>\n` +
    `\t\t\t<Name>${rootName}</Name>\n` +
    `\t\t\t<DataEntity>${rootEntity}</DataEntity>\n` +
    embedded +
    `\t\t</AxDataEntityViewReferenceRoot>\n` +
    `\t</RootDataEntities>\n` +
    `</AxCompositeDataEntityView>\n`
  );
}
