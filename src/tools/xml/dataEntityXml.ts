/**
 * Shared builder for AxDataEntityView XML.
 *
 * createD365File.ts and generateD365Xml.ts each expose a mirrored
 * XmlTemplateGenerator class; both delegate here so the two cannot drift.
 *
 * properties.primaryTable          – REQUIRED for a functional entity: the root table.
 * properties.fields                – [{ name, dataField? }] one AxDataEntityViewMappedField
 *                                     + one query datasource field per entry, both sourced
 *                                     from primaryTable. dataField defaults to name.
 *                                     An entry with unmapped: true — { name, unmapped: true, edt?, type?,
 *                                     enumType?, stringSize?, label?, mandatory? } — is an UNMAPPED field: AxDataEntityViewUnmappedField<Type>,
 *                                     filled in code, not in the query, never the key. Without unmapped: true an
 *                                     entry is mapped, whatever other keys it carries.
 * properties.primaryKeyField       – field `name` to use as the entity key (default: fields[0].name).
 * properties.primaryKeyFields      – string[] for a composite/business key; wins over
 *                                     primaryKeyField. Each entry is an entity field name.
 * properties.primaryKey            – NAME of the AxDataEntityViewKey (default: "EntityKey").
 *                                     Alias: properties.entityKeyName. 5713/5899 shipped
 *                                     entities use EntityKey but named keys are legal
 *                                     (CustomerGroupKey, VendorGroupKey, …) and used to be
 *                                     silently discarded — see "Change tracking / key naming".
 * properties.entityCategory        – Master | Configuration | Transaction | Reference | Document |
 *                                     Parameters (default: Transaction). The metamodel member is
 *                                     `Parameters`, plural — this header used to say "Parameter",
 *                                     which the deserializer drops.
 * properties.isPublic              – default TRUE. Set false to emit a non-public entity:
 *                                     <IsPublic>, <PublicCollectionName> and <PublicEntityName>
 *                                     are then all omitted (shipped census: 1316/1329 entities
 *                                     without IsPublic also omit both public names; no shipped
 *                                     entity writes <IsPublic>No</IsPublic> — NoYes defaults
 *                                     are omitted by the platform serializer).
 * properties.allowRowVersionChangeTracking
 *                                  – opt IN to change tracking (dual-write / virtual entities).
 *                                     Emits <AllowRowVersionChangeTracking>Yes</…>. Alias:
 *                                     properties.changeTrackingEnabled — the legacy
 *                                     <ChangeTrackingEnabled> ELEMENT is deliberately never
 *                                     emitted: it is not on the MetaModel.AxDataEntityView type
 *                                     and the deserializer silently drops it (22 shipped files
 *                                     still carry it, all inert). NOTE the cross-object rule:
 *                                     the SOURCE TABLE must set AllowRowVersionChangeTracking=Yes
 *                                     too or the build fails with "Change tracking cannot be
 *                                     enabled since the Allow Row Version Change Tracking
 *                                     property is not set to Yes for the table".
 * properties.dataManagementEnabled – opt IN to data-management/DIXF staging. Off ⇒ both
 *                                     <DataManagementEnabled> and <DataManagementStagingTable>
 *                                     are omitted: 0 of 2662 shipped entities write the
 *                                     defaults (No / empty) and a bridge round-trip drops
 *                                     them. When true, properties.dataManagementStagingTable
 *                                     overrides the default `${entityName}Staging` name;
 *                                     Yes without a staging table fails the build.
 * properties.standardStructure     – opt IN to the five standard <FieldGroups> (implied by passing
 *                                     fieldGroups). <SourceCode> (class declaration + methods) and the
 *                                     empty <DeleteActions /> / <StateMachines /> are ALWAYS emitted:
 *                                     an entity without the declaration compiles and reads, but
 *                                     OData/DMF writes silently persist nothing.
 * properties.declaration           – X++ class declaration block for <SourceCode><Declaration>
 *                                     (default: `public class ${entityName} extends common {}`).
 * properties.methods               – [{ name, source }] → <SourceCode><Methods><Method>.
 *                                     Callers holding raw X++ should split it first
 *                                     (XmlTemplateGenerator.parseSourceForBridge) — this builder
 *                                     deliberately does no X++ parsing.
 * properties.fieldGroups           – [{ name, autoPopulate?, fields?: string[] }] overriding the
 *                                     five standard groups. Pass [] for <FieldGroups />.
 * properties.dynamicFields         – emit <DynamicFields>Yes</DynamicFields> on the root query
 *                                     data source (after <Name>, before <Table>).
 *
 * Without primaryTable + at least one field, this emits an inert skeleton
 * (no query) that can never function as a data entity. The skeleton branch is
 * kept — it is the byte-identical baseline the element-order tests pin — but the
 * two tool entry points that WRITE the result (create / generate) call
 * {@link assertDataEntityIsFunctional} first, so a caller can no longer be told
 * "✅ created" about an entity with <Fields /> and no ViewMetadata query.
 *
 * ELEMENT ORDER IS NOT NEGOTIABLE. The D365FO deserializer silently drops
 * mis-ordered or unknown elements, so a green build proves nothing. The order
 * below was derived empirically from ALL 5899 shipped AxDataEntityView files in
 * PackagesLocalDirectory (reference file:
 * ApplicationSuite/Foundation/AxDataEntityView/AssetConditionEntity.xml) and
 * every pairwise constraint in it holds in all 5899:
 *
 *   Name, SourceCode, Label, AllowRowVersionChangeTracking, DataManagementEnabled,
 *   DataManagementStagingTable, EntityCategory, IsPublic, PrimaryKey,
 *   PublicCollectionName, PublicEntityName, DeleteActions, FieldGroups, Fields,
 *   Keys, Mappings, Ranges, Relations, StateMachines, ViewMetadata
 *
 * (the platform serializer emits base-class properties alphabetically, then
 * AxDataEntityView properties alphabetically, then collections alphabetically —
 * hence AllowRowVersionChangeTracking before DataManagementEnabled, and
 * DeleteActions/FieldGroups before Fields.)
 *
 * DataManagementEnabled is OMITTED unless opted in (regression: this used to
 * hard-code "Yes" + DataManagementStagingTable=`${entityName}Staging`
 * unconditionally — every generated entity then failed its very next build with
 * "Table '<Name>Staging' does not exist", since this tool has no path that
 * creates a staging table; the first fix over-corrected to an explicit
 * No/empty pair that no shipped file writes). Enabling data-management for a
 * real staging scenario is an explicit opt-in via
 * properties.dataManagementEnabled. This builder still writes the reference
 * only. The create that writes the entity then creates the staging table
 * (write/stagingTableProvisioning.ts, xml/dataEntityStagingTableXml.ts).
 */
import { buildAxDataEntityViewFieldXml } from './dataEntityViewExtensionXml.js';
import { escapeXml } from '../../utils/xmlEscape.js';
import { buildEntityUnmappedFieldXml, isUnmappedEntityFieldSpec } from './entityUnmappedField.js';


import { assertKnownEnumValue, ENTITY_CATEGORIES } from '../../utils/axEnumProperties.js';

/** The five field groups every shipped data entity carries (5810/5859). */
const STANDARD_FIELD_GROUPS: Array<{ name: string; autoPopulate?: boolean }> = [
  { name: 'AutoReport' },
  { name: 'AutoLookup' },
  { name: 'AutoIdentification', autoPopulate: true },
  { name: 'AutoSummary' },
  { name: 'AutoBrowse' },
];

/**
 * Refuse a data-entity create that cannot produce a working entity.
 *
 * `primaryTable` + at least one field are what generate the <Fields>, <Keys> and
 * the ViewMetadata query. Without them the builder emits a well-formed skeleton
 * that the tool reported as "✅ created" — an entity with no data source, no key
 * and no fields, which compiles, syncs, and returns nothing. Neither a build nor
 * BP flags it, so nothing downstream ever caught it.
 */
export function assertDataEntityIsFunctional(entityName: string, properties?: Record<string, any>): void {
  const primaryTable = properties?.primaryTable;
  const fields = properties?.fields;
  const missing: string[] = [];
  if (typeof primaryTable !== 'string' || !primaryTable.trim()) missing.push('primaryTable');
  if (!Array.isArray(fields) || fields.length === 0) missing.push('fields');
  if (missing.length === 0) return;
  throw new Error(
    `Data entity '${entityName}': missing ${missing.join(' and ')} — nothing was written. ` +
    `Both are required for a functional entity: primaryTable is the root data source and fields[] ` +
    `({name, dataField?}) become the mapped fields, the entity key and the ViewMetadata query. ` +
    `Without them the file builds and syncs clean but the entity has no query and returns no data.`,
  );
}

/** NoYes-ish inputs: true / "Yes" / "true" / 1 all mean Yes. */
export function isYes(value: unknown): boolean {
  if (value === true) return true;
  if (typeof value === 'number') return value === 1;
  if (typeof value === 'string') {
    const v = value.trim().toLowerCase();
    return v === 'yes' || v === 'true' || v === '1';
  }
  return false;
}

/** Every `properties` key buildAxDataEntityXml reads. Anything else is dropped. */
const KNOWN_ENTITY_PROPERTIES: ReadonlySet<string> = new Set([
  'label', 'publicEntityName', 'publicCollectionName', 'entityCategory', 'primaryTable', 'fields',
  'allowRowVersionChangeTracking', 'changeTrackingEnabled', 'isPublic', 'declaration', 'methods',
  'fieldGroups', 'standardStructure', 'dataManagementEnabled', 'dataManagementStagingTable',
  'primaryKey', 'entityKeyName', 'primaryKeyField', 'primaryKeyFields', 'dynamicFields',
  'isReadOnly', 'tags', 'configurationKey', 'primaryCompanyContext', 'surrogateKey',
  // Read one level up, where XmlTemplateGenerator splits it into declaration + methods.
  'sourceCode',
]);

/**
 * `properties` keys the generator does not read. A create used to answer ✅ for a
 * `properties.someTypo` that changed nothing; the caller lists them in the reply.
 */
export function findIgnoredEntityProperties(properties?: Record<string, any>): string[] {
  return Object.keys(properties ?? {}).filter(k => !KNOWN_ENTITY_PROPERTIES.has(k) && properties![k] !== undefined);
}

/**
 * The warning for an entity with dataManagementEnabled=true whose staging table
 * was NOT created with it: the entity holds the REFERENCE only, so the next full
 * build fails with a missing-table error. Empty when data management is off.
 * The create normally creates the table (write/stagingTableProvisioning.ts) and
 * says so instead. This is what it answers when it could not, or was told not to.
 */
export function stagingTableNote(entityName: string, properties?: Record<string, any>): string {
  if (!isYes(properties?.dataManagementEnabled)) return '';
  const staging = properties?.dataManagementStagingTable || `${entityName}Staging`;
  return (
    `\n⚠️ dataManagementEnabled=true wrote <DataManagementStagingTable>${staging}</DataManagementStagingTable>, ` +
    `but this create does NOT create that table — the build fails ("table '${staging}' does not exist") ` +
    `until it exists. Create it as its own table: TableGroup=Staging, SaveDataPerCompany=No, ` +
    `DeveloperDocumentation=@DMF:StagingDeveloperDocumentation, the DMF fields DefinitionGroup / ` +
    `ExecutionId / IsSelected (DMFIsSelected) / TransferStatus (DMFTransferStatus), one field per ` +
    `entity field with the same EDT/enum type, an alternate-key index StagingIdx on ` +
    `DefinitionGroup, ExecutionId and the entity's key fields, and a DataEntity relation back to '${entityName}'. ` +
    `Or omit dataManagementEnabled and enable it later.`
  );
}

function buildFieldGroupsXml(
  groups: Array<{ name: string; autoPopulate?: boolean; fields?: string[] }>,
): string {
  if (groups.length === 0) return '\t<FieldGroups />\n';
  const body = groups
    .map(g => {
      const autoPopulate = isYes(g.autoPopulate) ? '\n\t\t\t<AutoPopulate>Yes</AutoPopulate>' : '';
      const fields =
        Array.isArray(g.fields) && g.fields.length > 0
          ? '\n\t\t\t<Fields>\n' +
            g.fields
              .map(f => `\t\t\t\t<AxTableFieldGroupField>\n\t\t\t\t\t<DataField>${f}</DataField>\n\t\t\t\t</AxTableFieldGroupField>`)
              .join('\n') +
            '\n\t\t\t</Fields>'
          : '\n\t\t\t<Fields />';
      return `\t\t<AxTableFieldGroup>\n\t\t\t<Name>${g.name}</Name>${autoPopulate}${fields}\n\t\t</AxTableFieldGroup>`;
    })
    .join('\n');
  return `\t<FieldGroups>\n${body}\n\t</FieldGroups>\n`;
}

function buildSourceCodeXml(
  entityName: string,
  declaration: string | undefined,
  methods: Array<{ name: string; source?: string }> | undefined,
): string {
  const decl = (declaration && declaration.trim())
    ? declaration.replace(/\s+$/, '')
    : `public class ${entityName} extends common\n{\n}`;
  const methodsXml =
    methods && methods.length > 0
      ? '\t\t<Methods>\n' +
        methods
          .map(
            m =>
              `\t\t\t<Method>\n\t\t\t\t<Name>${m.name}</Name>\n\t\t\t\t<Source><![CDATA[\n${(m.source ?? '').replace(/\s+$/, '')}\n\n]]></Source>\n\t\t\t</Method>`,
          )
          .join('\n') +
        '\n\t\t</Methods>\n'
      : '\t\t<Methods />\n';
  return `\t<SourceCode>\n\t\t<Declaration><![CDATA[\n${decl}\n]]></Declaration>\n${methodsXml}\t</SourceCode>\n`;
}

/** `PublicEntityName=…` for each OData name the writer chose because the caller gave none. */
export function unaskedPublicNames(xml: string, properties?: Record<string, any>): string[] {
  return (['publicEntityName', 'publicCollectionName'] as const).flatMap(key => {
    const element = key[0].toUpperCase() + key.slice(1);
    const at = xml.indexOf(`<${element}>`);
    return properties?.[key] || at < 0 ? [] : [`${element}=${xml.slice(at + element.length + 2, xml.indexOf('<', at + 1))}`];
  });
}

/** The collection name of 80% of the shipped public entities: the entity name in the plural. */
function pluralName(name: string): string {
  if (/[^aeiou]y$/i.test(name)) return `${name.slice(0, -1)}ies`;
  return /(?:s|x|z|ch|sh)$/i.test(name) ? `${name}es` : `${name}s`;
}

export function buildAxDataEntityXml(entityName: string, properties?: Record<string, any>): string {
  const label = properties?.label || entityName;
  const publicEntityName = properties?.publicEntityName || entityName.replace(/(?<=.)Entity$/i, '');
  const publicCollectionName = properties?.publicCollectionName || pluralName(publicEntityName);
  // EntityCategory is a metamodel enum: "Masters"/"Parameter"/"master " were written
  // verbatim and dropped on deserialization, leaving the category at its default.
  const entityCategory = assertKnownEnumValue(
    `Data entity '${entityName}': entityCategory`, properties?.entityCategory, ENTITY_CATEGORIES, 'Transaction');
  const primaryTable: string | undefined = properties?.primaryTable;
  let fields: Array<{ name: string; dataField?: string; [k: string]: any }> | undefined =
    Array.isArray(properties?.fields) ? properties.fields : undefined;

  // ── Opt-in additions. Every one of these must be absent from the output when
  //    the caller passes none of them, so existing callers stay byte-identical.
  const changeTracking = isYes(
    properties?.allowRowVersionChangeTracking ?? properties?.changeTrackingEnabled,
  );
  const changeTrackingXml = changeTracking
    ? '\t<AllowRowVersionChangeTracking>Yes</AllowRowVersionChangeTracking>\n'
    : '';

  // isPublic defaults to true (the historical hard-coded <IsPublic>Yes</IsPublic>).
  // Only an explicit false turns the entity non-public, and then the two public
  // names go with it — see the census in the header.
  const isPublic = properties?.isPublic === undefined ? true : isYes(properties.isPublic);
  const isPublicXml = isPublic ? '\t<IsPublic>Yes</IsPublic>\n' : '';
  const publicNamesXml = isPublic
    ? `\t<PublicCollectionName>${publicCollectionName}</PublicCollectionName>\n` +
      `\t<PublicEntityName>${publicEntityName}</PublicEntityName>\n`
    : '';

  const declaration: string | undefined =
    typeof properties?.declaration === 'string' ? properties.declaration : undefined;
  const methods: Array<{ name: string; source?: string }> | undefined =
    Array.isArray(properties?.methods) ? properties.methods : undefined;
  const fieldGroups: Array<{ name: string; autoPopulate?: boolean; fields?: string[] }> | undefined =
    Array.isArray(properties?.fieldGroups) ? properties.fieldGroups : undefined;
  const standardStructure =
    properties?.standardStructure === true ||
    declaration !== undefined ||
    methods !== undefined ||
    fieldGroups !== undefined;

  // The class declaration is always emitted: without <SourceCode><Declaration> the entity builds and reads,
  // but OData/DMF writes silently do nothing (insert fails with "Write returned RecId 0").
  const sourceCodeXml = buildSourceCodeXml(entityName, declaration, methods);
  const deleteActionsXml = '\t<DeleteActions />\n';
  const fieldGroupsXml = standardStructure
    ? buildFieldGroupsXml(fieldGroups ?? STANDARD_FIELD_GROUPS)
    : '';
  const stateMachinesXml = '\t<StateMachines />\n';

  // Omitted unless opted in — same NoYes-default rule as IsPublic above.
  const dataManagementXml = isYes(properties?.dataManagementEnabled)
    ? `\t<DataManagementEnabled>Yes</DataManagementEnabled>\n` +
      `\t<DataManagementStagingTable>${properties?.dataManagementStagingTable || `${entityName}Staging`}</DataManagementStagingTable>\n`
    : '';

  // Opt-in properties, absent unless passed; positions follow ENTITY_TOP_LEVEL_ORDER (dataEntityViewEdit.ts).
  const optText = (v: unknown): string | undefined =>
    typeof v === 'string' && v.trim() ? escapeXml(v.trim()) : undefined;
  const configKey = optText(properties?.configurationKey);
  const configKeyXml = configKey ? `\t<ConfigurationKey>${configKey}</ConfigurationKey>\n` : '';
  const tags = optText(properties?.tags);
  const tagsXml = tags ? `\t<Tags>${tags}</Tags>\n` : '';
  const readOnlyXml = isYes(properties?.isReadOnly) ? '\t<IsReadOnly>Yes</IsReadOnly>\n' : '';
  const companyContext = optText(properties?.primaryCompanyContext);
  const companyContextXml = companyContext
    ? `\t<PrimaryCompanyContext>${companyContext}</PrimaryCompanyContext>\n` : '';

  if (!primaryTable || !fields || fields.length === 0) {
    return `<?xml version="1.0" encoding="utf-8"?>
<AxDataEntityView xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
\t<Name>${entityName}</Name>
${sourceCodeXml}${configKeyXml}\t<Label>${escapeXml(label)}</Label>
${tagsXml}${changeTrackingXml}${dataManagementXml}\t<EntityCategory>${entityCategory}</EntityCategory>
${isPublicXml}${readOnlyXml}${companyContextXml}${publicNamesXml}${deleteActionsXml}${fieldGroupsXml}\t<Fields />
\t<Keys />
\t<Mappings />
\t<Ranges />
\t<Relations />
${stateMachinesXml}\t<ViewMetadata />
</AxDataEntityView>
`;
  }

  // Entity key: NAME is caller-controllable (used to be hard-coded to "EntityKey"
  // in both <PrimaryKey> and <AxDataEntityViewKey><Name>), and the key may span
  // several fields for a composite business key.
  const keyName: string = properties?.primaryKey || properties?.entityKeyName || 'EntityKey';
  // surrogateKey: a SourceKey field (the shipped name) bound to the table's RecId is the sole key. Wins over primaryKeyField(s).
  const surrogate = isYes(properties?.surrogateKey);
  if (surrogate && !fields.some(f => f.name === 'SourceKey')) {
    fields = [...fields, { name: 'SourceKey', dataField: 'RecId' }];
  }
  const isUnmapped = (f: { name: string }) => isUnmappedEntityFieldSpec(f);
  const mixed = fields.find(f => isUnmapped(f) && f.dataField);
  if (mixed) throw new Error(`Data entity '${entityName}': field '${mixed.name}' has both unmapped:true and dataField — nothing was written.`);
  const mappedFields = fields.filter(f => !isUnmapped(f));
  if (mappedFields.length === 0) {
    throw new Error(
      `Data entity '${entityName}': every field is unmapped — nothing was written. The entity needs at least one ` +
      `mapped field ({name, dataField?}) from primaryTable for its query and key.`);
  }
  const keyFields: string[] = surrogate
    ? ['SourceKey']
    : Array.isArray(properties?.primaryKeyFields) && properties.primaryKeyFields.length > 0
      ? properties.primaryKeyFields.map((f: any) => String(f))
      : [properties?.primaryKeyField || mappedFields[0].name];
  const unmappedKey = keyFields.find(k => fields!.some(f => f.name === k && isUnmapped(f)));
  if (unmappedKey) {
    throw new Error(`Data entity '${entityName}': key field '${unmappedKey}' is an unmapped field — an entity key needs a mapped field. Nothing was written.`);
  }

  const entityFieldsXml = fields.map(f => {
    if (isUnmapped(f)) {
      const built = buildEntityUnmappedFieldXml({
        name: f.name, edt: f.edt ?? f.fieldType, baseType: f.type ?? f.baseType ?? f.fieldBaseType,
        enumType: f.enumType ?? f.fieldEnumType, stringSize: f.stringSize, label: f.label,
        helpText: f.helpText, mandatory: f.mandatory, computedFieldMethod: undefined,
      });
      if (!built.ok) throw new Error(`Data entity '${entityName}': unmapped field '${f.name}': ${built.message}. Nothing was written.`);
      return built.xml;
    }
    if (f.dataSource && String(f.dataSource).toLowerCase() !== primaryTable.toLowerCase()) {
      throw new Error(
        `Data entity '${entityName}': field '${f.name}' names dataSource '${f.dataSource}', but a new entity has only ` +
        `${primaryTable}. Create it without the field, then use modify add-data-source and add-field. Nothing was written.`);
    }
    return buildAxDataEntityViewFieldXml(f, primaryTable);
  }).join('\n');

  const keyFieldsXml = keyFields.map(f => `\t\t\t\t<AxDataEntityViewKeyField>
\t\t\t\t\t<DataField>${f}</DataField>
\t\t\t\t</AxDataEntityViewKeyField>`).join('\n');

  const querySourceFieldsXml = mappedFields.map(f => `\t\t\t\t\t<AxQuerySimpleDataSourceField>
\t\t\t\t\t\t<Name>${f.dataField || f.name}</Name>
\t\t\t\t\t\t<Field>${f.dataField || f.name}</Field>
\t\t\t\t\t</AxQuerySimpleDataSourceField>`).join('\n');

  // On the root query data source DynamicFields sits between <Name> and <Table>.
  const dynamicFieldsXml = isYes(properties?.dynamicFields)
    ? '\t\t\t\t<DynamicFields>Yes</DynamicFields>\n'
    : '';

  return `<?xml version="1.0" encoding="utf-8"?>
<AxDataEntityView xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
\t<Name>${entityName}</Name>
${sourceCodeXml}${configKeyXml}\t<Label>${escapeXml(label)}</Label>
${tagsXml}${changeTrackingXml}${dataManagementXml}\t<EntityCategory>${entityCategory}</EntityCategory>
${isPublicXml}${readOnlyXml}${companyContextXml}\t<PrimaryKey>${keyName}</PrimaryKey>
${publicNamesXml}${deleteActionsXml}${fieldGroupsXml}\t<Fields>
${entityFieldsXml}
\t</Fields>
\t<Keys>
\t\t<AxDataEntityViewKey>
\t\t\t<Name>${keyName}</Name>
\t\t\t<Fields>
${keyFieldsXml}
\t\t\t</Fields>
\t\t</AxDataEntityViewKey>
\t</Keys>
\t<Mappings />
\t<Ranges />
\t<Relations />
${stateMachinesXml}\t<ViewMetadata>
\t\t<Name>Metadata</Name>
\t\t<SourceCode>
\t\t\t<Methods>
\t\t\t\t<Method>
\t\t\t\t\t<Name>classDeclaration</Name>
\t\t\t\t\t<Source><![CDATA[
[Query]
public class Metadata extends QueryRun
{
}
]]></Source>
\t\t\t\t</Method>
\t\t\t</Methods>
\t\t</SourceCode>
\t\t<DataSources>
\t\t\t<AxQuerySimpleRootDataSource>
\t\t\t\t<Name>${primaryTable}</Name>
${dynamicFieldsXml}\t\t\t\t<Table>${primaryTable}</Table>
\t\t\t\t<DataSources />
\t\t\t\t<DerivedDataSources />
\t\t\t\t<Fields>
${querySourceFieldsXml}
\t\t\t\t</Fields>
\t\t\t\t<Ranges />
\t\t\t\t<GroupBy />
\t\t\t\t<Having />
\t\t\t\t<OrderBy />
\t\t\t</AxQuerySimpleRootDataSource>
\t\t</DataSources>
\t</ViewMetadata>
</AxDataEntityView>
`;
}
