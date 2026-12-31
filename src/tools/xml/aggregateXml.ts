/**
 * The documents d365fo_file(action="create") writes for objectType "aggregate-dimension"
 * (AxAggregateDimension) and "aggregate-data-entity" (AxAggregateDataEntity), the two halves
 * of an analytical model next to aggregate-measurement.
 *
 * AxAggregateDimension, from the 269 shipped dimensions (QMSInventQualityOrderTable, Company):
 *   - root children Name, KeyErrorAction, Label, Table, Attributes, Hierarchies (Hierarchies is
 *     empty on 243 of 269 and written self-closing).
 *   - every dimension has exactly ONE attribute with Usage Key (269 of 269). It is the first
 *     attribute on 118, so a dimension without one gets its first attribute marked Key.
 *   - AxDimensionAttribute carries xmlns="" (1,710 of 1,710), members in the order Name, Label,
 *     NameField, OrderBy, Usage, KeyFields, and KeyFields holds one AxDimensionFieldReference
 *     per table field (a company-specific key leads with DataAreaId on 79 dimensions).
 *
 * AxAggregateDataEntity, from the 24 shipped aggregate data entities (BudgetActivityEntity):
 *   - root children Name, SourceCode, ConfigurationKey, DeveloperDocumentation, EntityCategory,
 *     IsPublic, IsReadOnly, PrimaryCompanyContext, PrimaryKey, PublicCollectionName,
 *     PublicEntityName, AggregateViewDataSource, FieldGroups, Fields, Keys, Relations.
 *   - the class declaration is `public class X extends common` (24 of 24).
 *   - AggregateViewDataSource names the measurement, MeasureGroups empty (24 of 24).
 *   - the five Auto field groups, empty, AutoIdentification with AutoPopulate Yes (24 of 24).
 *   - every field is an AxAggregateDataEntityMappedField (212 of 212) in the V2 namespace:
 *     Name, Label, then d3p1:Attribute, Dimension, ExtendedDataType, Measure, MeasureGroup.
 *     A measure field names Measure, a dimension field names Attribute (and Dimension when
 *     the attribute comes from a dimension rather than the measure group itself).
 *   - Keys: one AxAggregateDataEntityKey EntityKey, PrimaryKey EntityKey, on every public one.
 *
 * Measurement, measure group, measure, dimension, attribute and table names are written
 * VERBATIM: create does not read them, so a name that does not exist fails at build.
 */
import { escapeXml } from '../../utils/xmlEscape.js';
import { assertKnownEnumValue } from '../../utils/axEnumProperties.js';

const AOT_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const ENTITY_CATEGORIES = ['Parameter', 'Reference', 'Master', 'Document', 'Transaction'] as const;
/** Only the values the shipped metadata uses: an unknown enum value is dropped by the deserializer. */
const KEY_ERROR_ACTIONS = ['ConvertToUnknown'] as const;
const USAGES = ['Key', 'Parent'] as const;
const ORDER_BY = ['Name'] as const;

/** `properties` keys each create reads. `tags` is handled after the create (and refused there). */
const KNOWN_KEYS: Record<string, ReadonlySet<string>> = {
  'aggregate-dimension': new Set(['table', 'label', 'keyErrorAction', 'attributes', 'tags']),
  'aggregate-data-entity': new Set([
    'measurement', 'measureGroup', 'fields', 'keyFields', 'configurationKey', 'developerDocumentation',
    'entityCategory', 'isPublic', 'isReadOnly', 'primaryCompanyContext', 'publicCollectionName',
    'publicEntityName', 'tags',
  ]),
};

export function isAggregateObjectType(objectType: string): boolean {
  return objectType in KNOWN_KEYS;
}

/** `properties` keys the generator does not read; the create reply lists them. */
export function findIgnoredAggregateProperties(objectType: string, properties?: Record<string, any>): string[] {
  const known = KNOWN_KEYS[objectType];
  if (!known) return [];
  return Object.keys(properties ?? {}).filter(k => !known.has(k) && properties![k] !== undefined);
}

const isBlank = (v: unknown): boolean => v === undefined || v === null || String(v).trim() === '';
const yes = (v: unknown): boolean => v === true || /^(yes|true)$/i.test(String(v ?? ''));
const list = (v: unknown): unknown[] => (isBlank(v) && !Array.isArray(v) ? [] : Array.isArray(v) ? v : [v]);

function refuser(objectType: string, name: string) {
  return (why: string): never => {
    throw new Error(`${objectType} '${name}': ${why} — nothing was written.`);
  };
}

function nameChecker(refuse: (why: string) => never) {
  return (value: unknown, what: string): string => {
    const v = String(value ?? '').trim();
    if (!AOT_NAME.test(v)) refuse(`${what} "${v}" is not a valid AOT name`);
    return v;
  };
}

const opt = (indent: string, element: string, value: unknown): string =>
  isBlank(value) ? '' : `${indent}<${element}>${escapeXml(String(value).trim())}</${element}>\n`;

// ─── aggregate-dimension ────────────────────────────────────────────────────

export function buildAxAggregateDimensionXml(name: string, properties?: Record<string, any>): string {
  const refuse = refuser('aggregate-dimension', name);
  const aotName = nameChecker(refuse);
  const p = properties ?? {};
  if (isBlank(p.table)) refuse('properties.table is REQUIRED (the table or view the dimension reads)');
  const table = aotName(p.table, 'table');
  const keyErrorAction = isBlank(p.keyErrorAction)
    ? ''
    : assertKnownEnumValue(`aggregate-dimension '${name}': keyErrorAction`, p.keyErrorAction, KEY_ERROR_ACTIONS, '');

  const raw = list(p.attributes).map(a => (typeof a === 'string' ? { name: a } : (a ?? {})) as Record<string, unknown>);
  if (!raw.length) refuse('properties.attributes is REQUIRED: at least the key attribute, e.g. [{name, fields?, usage:"Key"}]');

  const seen = new Set<string>();
  const attrs = raw.map(a => {
    const attrName = aotName(a.name, 'attribute name');
    if (seen.has(attrName.toLowerCase())) refuse(`two attributes are called '${attrName}'`);
    seen.add(attrName.toLowerCase());
    const fieldsRaw = list(a.fields ?? a.field);
    const fields = (fieldsRaw.length ? fieldsRaw : [attrName]).map(f => aotName(f, `key field of '${attrName}'`));
    const usage = isBlank(a.usage) ? '' : assertKnownEnumValue(`attribute '${attrName}': usage`, a.usage, USAGES, '');
    return {
      name: attrName,
      label: a.label,
      nameField: isBlank(a.nameField) ? '' : aotName(a.nameField, `nameField of '${attrName}'`),
      orderBy: isBlank(a.orderBy) ? '' : assertKnownEnumValue(`attribute '${attrName}': orderBy`, a.orderBy, ORDER_BY, ''),
      usage,
      fields,
    };
  });
  const keys = attrs.filter(a => a.usage === 'Key');
  if (keys.length > 1) refuse(`only one attribute may have usage Key, found ${keys.map(k => k.name).join(', ')}`);
  if (!keys.length) attrs[0].usage = 'Key';

  const attrXml = attrs.map(a =>
    `\t\t<AxDimensionAttribute xmlns="">\n` +
    `\t\t\t<Name>${a.name}</Name>\n` +
    opt('\t\t\t', 'Label', a.label) +
    opt('\t\t\t', 'NameField', a.nameField) +
    opt('\t\t\t', 'OrderBy', a.orderBy) +
    opt('\t\t\t', 'Usage', a.usage) +
    `\t\t\t<KeyFields>\n` +
    a.fields.map(f =>
      `\t\t\t\t<AxDimensionFieldReference>\n\t\t\t\t\t<DimensionField>${f}</DimensionField>\n\t\t\t\t</AxDimensionFieldReference>\n`,
    ).join('') +
    `\t\t\t</KeyFields>\n` +
    `\t\t</AxDimensionAttribute>\n`,
  ).join('');

  return (
    `<?xml version="1.0" encoding="utf-8"?>\n` +
    `<AxAggregateDimension xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V2">\n` +
    `\t<Name>${name}</Name>\n` +
    (keyErrorAction ? `\t<KeyErrorAction>${keyErrorAction}</KeyErrorAction>\n` : '') +
    opt('\t', 'Label', p.label) +
    `\t<Table>${table}</Table>\n` +
    `\t<Attributes>\n${attrXml}\t</Attributes>\n` +
    `\t<Hierarchies />\n` +
    `</AxAggregateDimension>\n`
  );
}

// ─── aggregate-data-entity ──────────────────────────────────────────────────

const AUTO_GROUPS =
  `\t<FieldGroups>\n` +
  ['AutoReport', 'AutoLookup', 'AutoIdentification', 'AutoSummary', 'AutoBrowse']
    .map(g =>
      `\t\t<AxTableFieldGroup>\n\t\t\t<Name>${g}</Name>\n` +
      (g === 'AutoIdentification' ? `\t\t\t<AutoPopulate>Yes</AutoPopulate>\n` : '') +
      `\t\t\t<Fields />\n\t\t</AxTableFieldGroup>\n`,
    ).join('') +
  `\t</FieldGroups>\n`;

export function buildAxAggregateDataEntityXml(name: string, properties?: Record<string, any>): string {
  const refuse = refuser('aggregate-data-entity', name);
  const aotName = nameChecker(refuse);
  const p = properties ?? {};
  if (isBlank(p.measurement)) refuse('properties.measurement is REQUIRED (the aggregate measurement the entity reads)');
  const measurement = aotName(p.measurement, 'measurement');
  const defaultGroup = isBlank(p.measureGroup) ? '' : aotName(p.measureGroup, 'measureGroup');

  const raw = list(p.fields).map(f => (f ?? {}) as Record<string, unknown>);
  if (!raw.length) refuse('properties.fields is REQUIRED: [{name, measure | attribute, edt, measureGroup?, dimension?, label?}]');
  const seen = new Set<string>();
  const fields = raw.map(f => {
    const fieldName = aotName(f.name, 'field name');
    if (seen.has(fieldName.toLowerCase())) refuse(`two fields are called '${fieldName}'`);
    seen.add(fieldName.toLowerCase());
    const hasMeasure = !isBlank(f.measure);
    const hasAttribute = !isBlank(f.attribute);
    if (hasMeasure === hasAttribute) {
      refuse(`field '${fieldName}' needs exactly one of measure (a measure of the group) or attribute (a dimension attribute)`);
    }
    if (hasMeasure && !isBlank(f.dimension)) refuse(`field '${fieldName}' is a measure, so it takes no dimension`);
    const group = isBlank(f.measureGroup) ? defaultGroup : aotName(f.measureGroup, `measureGroup of '${fieldName}'`);
    if (!group) refuse(`field '${fieldName}' needs measureGroup (or give properties.measureGroup for all fields)`);
    // xppc: "The Extended Data Type property of 'X' must not be empty".
    if (isBlank(f.edt ?? f.extendedDataType)) refuse(`field '${fieldName}' needs edt: the compiler rejects an aggregate field without one`);
    const d = '\t\t\t<d3p1:';
    return (
      `\t\t<AxAggregateDataEntityField xmlns:d3p1="Microsoft.Dynamics.AX.Metadata.V2"\n` +
      `\t\t\ti:type="d3p1:AxAggregateDataEntityMappedField">\n` +
      `\t\t\t<Name>${fieldName}</Name>\n` +
      opt('\t\t\t', 'Label', f.label) +
      (hasAttribute ? `${d}Attribute>${aotName(f.attribute, `attribute of '${fieldName}'`)}</d3p1:Attribute>\n` : '') +
      (isBlank(f.dimension) ? '' : `${d}Dimension>${aotName(f.dimension, `dimension of '${fieldName}'`)}</d3p1:Dimension>\n`) +
      `${d}ExtendedDataType>${aotName(f.edt ?? f.extendedDataType, `edt of '${fieldName}'`)}</d3p1:ExtendedDataType>\n` +
      (hasMeasure ? `${d}Measure>${aotName(f.measure, `measure of '${fieldName}'`)}</d3p1:Measure>\n` : '') +
      `${d}MeasureGroup>${group}</d3p1:MeasureGroup>\n` +
      `\t\t</AxAggregateDataEntityField>\n`
    );
  });

  const keyFields = list(p.keyFields).map(k => aotName(k, 'key field'));
  for (const k of keyFields) {
    if (!seen.has(k.toLowerCase())) refuse(`key field '${k}' is not one of the entity's fields`);
  }
  const isPublic = yes(p.isPublic);
  if (isPublic && !keyFields.length) refuse('a public entity (isPublic) needs keyFields: OData addresses each row by its key');
  if (isPublic && (isBlank(p.publicEntityName) || isBlank(p.publicCollectionName))) {
    refuse('a public entity (isPublic) needs publicEntityName and publicCollectionName');
  }
  const category = isBlank(p.entityCategory)
    ? ''
    : assertKnownEnumValue(`aggregate-data-entity '${name}': entityCategory`, p.entityCategory, ENTITY_CATEGORIES, '');
  // Aggregate data entities read a staged measurement: read-only unless the caller says otherwise.
  const readOnly = p.isReadOnly === undefined || p.isReadOnly === null || p.isReadOnly === '' ? true : yes(p.isReadOnly);

  const keysXml = keyFields.length
    ? `\t<Keys>\n\t\t<AxAggregateDataEntityKey>\n\t\t\t<Name>EntityKey</Name>\n\t\t\t<Fields>\n` +
      keyFields.map(k => `\t\t\t\t<AxDataEntityViewKeyField>\n\t\t\t\t\t<DataField>${k}</DataField>\n\t\t\t\t</AxDataEntityViewKeyField>\n`).join('') +
      `\t\t\t</Fields>\n\t\t</AxAggregateDataEntityKey>\n\t</Keys>\n`
    : `\t<Keys />\n`;

  return (
    `<?xml version="1.0" encoding="utf-8"?>\n` +
    `<AxAggregateDataEntity xmlns:i="http://www.w3.org/2001/XMLSchema-instance">\n` +
    `\t<Name>${name}</Name>\n` +
    `\t<SourceCode>\n\t\t<Declaration><![CDATA[\npublic class ${name} extends common\n{\n}\n]]></Declaration>\n` +
    `\t\t<Methods />\n\t</SourceCode>\n` +
    opt('\t', 'ConfigurationKey', p.configurationKey) +
    opt('\t', 'DeveloperDocumentation', p.developerDocumentation) +
    (category ? `\t<EntityCategory>${category}</EntityCategory>\n` : '') +
    (isPublic ? `\t<IsPublic>Yes</IsPublic>\n` : '') +
    (readOnly ? `\t<IsReadOnly>Yes</IsReadOnly>\n` : '') +
    (isBlank(p.primaryCompanyContext) ? '' : `\t<PrimaryCompanyContext>${aotName(p.primaryCompanyContext, 'primaryCompanyContext')}</PrimaryCompanyContext>\n`) +
    (keyFields.length ? `\t<PrimaryKey>EntityKey</PrimaryKey>\n` : '') +
    opt('\t', 'PublicCollectionName', p.publicCollectionName) +
    opt('\t', 'PublicEntityName', p.publicEntityName) +
    `\t<AggregateViewDataSource>\n\t\t<Name>DataSource</Name>\n\t\t<Measurement>${measurement}</Measurement>\n\t\t<MeasureGroups />\n\t</AggregateViewDataSource>\n` +
    AUTO_GROUPS +
    `\t<Fields>\n${fields.join('')}\t</Fields>\n` +
    keysXml +
    `\t<Relations />\n` +
    `</AxAggregateDataEntity>\n`
  );
}
