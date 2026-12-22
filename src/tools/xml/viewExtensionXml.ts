/**
 * The AxViewExtension document d365fo_file(action="create", objectType="view-extension") writes.
 *
 * Shape from the 17 view extensions shipped in PackagesLocalDirectory: the root holds
 * Name and then the same eight collections in every file, alphabetically and written
 * self-closing when empty (DataSources, FieldGroupExtensions, FieldGroups,
 * FieldModifications, Fields, Mappings, PropertyModifications, Ranges). A field the
 * extension adds is an <AxViewField> of type AxViewFieldBound on a data source of the
 * base view, its members in the order Name, Label, Aggregation, DataField, DataSource
 * (CustAgingLegalEntityView.CredMan).
 *
 * create does not read the base view: data source names are written as given, and a
 * name the base view does not have fails at build. The name is "<BaseView>.<Suffix>".
 */
import { escapeXml } from '../../utils/xmlEscape.js';
import { assertKnownEnumValue } from '../../utils/axEnumProperties.js';

/** The Aggregation enum of a view field (None is the default and not written). */
const VIEW_FIELD_AGGREGATIONS = ['None', 'Sum', 'Avg', 'Count', 'Max', 'Min'] as const;

const AOT_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

export interface ViewExtensionFieldSpec {
  name: string;
  dataSource: string;
  /** The field on the data source; default the name. */
  dataField?: string;
  label?: string;
  aggregation?: string;
}

/** `properties` keys the view-extension create reads. `tags` is written after the create. */
const KNOWN_KEYS = new Set(['fields', 'tags']);

/** `properties` keys the generator does not read; the create reply lists them. */
export function findIgnoredViewExtensionProperties(properties?: Record<string, any>): string[] {
  return Object.keys(properties ?? {}).filter(k => !KNOWN_KEYS.has(k) && properties![k] !== undefined);
}

function fieldXml(viewExtension: string, raw: unknown, seen: Set<string>): string {
  const f = (raw ?? {}) as Record<string, unknown>;
  const refuse = (why: string): never => {
    throw new Error(`view-extension '${viewExtension}': ${why} — nothing was written.`);
  };
  const name = String(f.name ?? '').trim();
  const dataSource = String(f.dataSource ?? '').trim();
  const dataField = String(f.dataField ?? '').trim() || name;
  if (!name || !dataSource) refuse('every fields entry needs name and dataSource (a data source of the base view)');
  for (const v of [name, dataSource, dataField]) if (!AOT_NAME.test(v)) refuse(`"${v}" is not a valid AOT name`);
  if (seen.has(name.toLowerCase())) refuse(`two fields are called '${name}'`);
  seen.add(name.toLowerCase());
  const aggregation = assertKnownEnumValue(
    `view-extension '${viewExtension}': fields[${name}].aggregation`, f.aggregation, VIEW_FIELD_AGGREGATIONS, 'None',
  );
  const label = String(f.label ?? '').trim();
  return (
    `\t\t<AxViewField xmlns=""\n\t\t\ti:type="AxViewFieldBound">\n` +
    `\t\t\t<Name>${name}</Name>\n` +
    (label ? `\t\t\t<Label>${escapeXml(label)}</Label>\n` : '') +
    (aggregation !== 'None' ? `\t\t\t<Aggregation>${aggregation}</Aggregation>\n` : '') +
    `\t\t\t<DataField>${dataField}</DataField>\n` +
    `\t\t\t<DataSource>${dataSource}</DataSource>\n` +
    `\t\t</AxViewField>\n`
  );
}

export function buildAxViewExtensionXml(name: string, properties?: Record<string, any>): string {
  const raw = properties?.fields;
  const entries: unknown[] = raw === undefined || raw === null ? [] : Array.isArray(raw) ? raw : [raw];
  const seen = new Set<string>();
  const fields = entries.map(e => fieldXml(name, e, seen)).join('');
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<AxViewExtension xmlns:i="http://www.w3.org/2001/XMLSchema-instance">',
    `\t<Name>${escapeXml(name)}</Name>`,
    '\t<DataSources />',
    '\t<FieldGroupExtensions />',
    '\t<FieldGroups />',
    '\t<FieldModifications />',
    fields ? `\t<Fields>\n${fields}\t</Fields>` : '\t<Fields />',
    '\t<Mappings />',
    '\t<PropertyModifications />',
    '\t<Ranges />',
    '</AxViewExtension>',
    '',
  ].join('\n');
}
