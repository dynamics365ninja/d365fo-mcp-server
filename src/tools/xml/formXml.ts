/**
 * Shared builder for AxForm XML.
 *
 * createD365File.ts and generateD365Xml.ts each expose a mirrored
 * XmlTemplateGenerator class; both delegate here so the two cannot drift
 * (mirrors the securityPrivilegeXml.ts / queryViewXml.ts pattern).
 *
 * The generate mirror had drifted all the way to ignoring its input: its
 * parameter was literally named `_properties` and it returned a fixed empty
 * shell — no pattern, no data source, no controls, no caption. Since the
 * documented hybrid flow is generate → create(xmlContent), a caller who asked
 * for a SimpleList form over a table got an empty form on disk, and an empty
 * form builds clean.
 */

import { FormPatternTemplates } from '../../utils/formPatternTemplates.js';
import {
  getFieldControlMapFromDisk,
  listTableNames,
  resetTableXmlIndexCache,
  tableDeclaresFieldGroup,
  type FieldControlMap,
} from '../../utils/fieldControlTypes.js';
import { matchTablesToFormName, noTableReason } from '../../utils/formTableFromName.js';
import { expandPatternToXml } from '../../utils/formControlExpander.js';
import { chooseFormPattern, type FormPatternChoice } from '../../knowledge/formPatterns/choice.js';
import { maskXpp } from '../../utils/xppLexer.js';
import { XmlTemplateGenerator } from './xmlTemplateGenerator.js';

/**
 * Resolve a data source table's field→control types.
 *
 * The templates have accepted `fieldTypes` all along and `generate_object`
 * supplies it, but this builder — the one behind
 * `d365fo_file(action="create", objectType="form")` — never did, so EVERY grid
 * column came out as an AxFormStringControl. That is invisible for a string
 * field and a build error for any other: a date column fails the build with
 * "AxForm/…/DataField: Data type mismatch", naming the form rather than the
 * field type it actually disagrees with. Found by capturing
 * L3-form-event-handler-class on the VM.
 *
 * A caller-supplied map still wins, so the smart-form path is unaffected.
 */
function resolveFieldTypes(
  table: string | undefined,
  supplied: unknown,
): FieldControlMap | undefined {
  if (supplied instanceof Map) return supplied as FieldControlMap;
  if (!table) return undefined;
  const map = getFieldControlMapFromDisk(table);
  return map.size > 0 ? map : undefined;
}

/** Properties that describe a form's design. Only this builder writes one, not the C# bridge. */
const DESIGN_PROPERTIES = [
  'pattern', 'formTemplate', 'gridFields', 'sections', 'linesDataSource', 'linesDataSourceTable', 'dataGroup',
] as const;

export function describesFormDesign(properties?: Record<string, any>): boolean {
  return DESIGN_PROPERTIES.some(key => properties?.[key] != null && properties[key] !== '');
}

/** Everything a form create can read; any other property is reported as not applied. */
const CONSUMED_PROPERTIES: ReadonlySet<string> = new Set([
  ...DESIGN_PROPERTIES, 'sourceCode', 'caption', 'label', 'dataSource', 'dataSourceTable', 'table', 'fieldTypes', 'linesFieldTypes',
]);

/** Not every pattern has a place for these, so `xml` is asked whether they arrived. */
export function unappliedFormProperties(properties: Record<string, any> | undefined, xml: string): string[] {
  const absent = (list: unknown, written: (entry: any) => string) =>
    Array.isArray(list) && list.length > 0 && !list.some(entry => xml.includes(written(entry)));
  return Object.keys(properties ?? {}).filter(key =>
    !CONSUMED_PROPERTIES.has(key) ||
    (key === 'gridFields' && absent(properties![key], f => `<DataField>${f}</DataField>`)) ||
    (key === 'sections' && absent(properties![key], s => `<Name>${s?.name}`)));
}

/** The pattern a form create asks for, as `pattern` or the VS template name `formTemplate`. */
function createPattern(properties?: Record<string, any>): FormPatternChoice {
  return chooseFormPattern(String(properties?.pattern || properties?.formTemplate || 'SimpleList'));
}

/**
 * The properties of a form create, with `dataSource` filled in. Throws, before either
 * writer runs, for a pattern nothing can write, a missing lines table, or a pattern that
 * needs a table when none was given and no single one fits the form's name.
 */
export function withFormDataSource(
  formNames: readonly string[],
  properties?: Record<string, any>,
): { properties: Record<string, any> | undefined; tableFromName?: string } {
  const { spec, needsTable, needsLines } = createPattern(properties);
  if (needsLines && !(properties?.linesDataSource || properties?.linesDataSourceTable)) {
    throw new Error(`A ${spec.xmlName} form needs a lines table. Pass properties.linesDataSource.`);
  }
  if (properties?.dataSource) return { properties };
  const named = properties?.dataSourceTable || properties?.table;
  if (named) return { properties: { ...properties, dataSource: named } };
  if (!needsTable) return { properties };

  resetTableXmlIndexCache();
  const found = matchTablesToFormName(formNames, listTableNames());
  if (found.length !== 1) {
    throw new Error(
      `A ${spec.xmlName} form needs a table and no dataSource was given. ${noTableReason(formNames[0], found)} ` +
      'Pass properties.dataSource (a form with no table: properties.pattern "Dialog").',
    );
  }
  return { properties: { ...properties, dataSource: found[0] }, tableFromName: found[0] };
}

/** The declaration with the [Form] attribute xppc requires of a form class. */
function withFormAttribute(declaration: string): string {
  const header = maskXpp(declaration).split('{')[0];
  if (/\[[^\]]*\bForm\b/.test(header)) return declaration;
  const open = header.indexOf('[');
  if (open !== -1) return `${declaration.slice(0, open + 1)}Form, ${declaration.slice(open + 1)}`;
  const at = header.search(/^[ \t]*(?:\w+[ \t]+)*class\b/m);
  return `${declaration.slice(0, at)}[Form]\n${declaration.slice(at)}`;
}

/**
 * A form's `sourceCode` as the <Method> elements of its class. Throws when it cannot be
 * written whole: it has to start with the class declaration, which the methods follow.
 */
export function formSourceMethods(formName: string, sourceCode: string): string {
  const { declaration, methods } = XmlTemplateGenerator.parseSourceForBridge(sourceCode, formName);
  const header = maskXpp(declaration).split('{')[0];
  if (!/\bclass\s+\w+/.test(header)) {
    throw new Error(
      `A form's sourceCode is its class followed by the methods: "[Form] public class ${formName} ` +
      'extends FormRun { } public void init() { super(); }".',
    );
  }
  const element = (name: string, source: string) =>
    '\t\t\t<Method>\n' +
    `\t\t\t\t<Name>${name}</Name>\n` +
    `\t\t\t\t<Source><![CDATA[\n${source.replace(/]]>/g, ']]]]><![CDATA[>')}\n]]></Source>\n` +
    '\t\t\t</Method>\n';
  return element('classDeclaration', `${withFormAttribute(declaration.trim())}\n`) +
    methods.map(m => element(m.name, m.source ?? '')).join('');
}

/** The generated form with its empty class replaced by the caller's. */
function withFormSource(xml: string, formName: string, sourceCode: string): string {
  const generated = /[\t ]*<Method>\s*<Name>classDeclaration<\/Name>[\s\S]*?<\/Method>\r?\n/;
  if (!generated.test(xml)) throw new Error(`The generated ${formName} has no class to put the sourceCode into.`);
  const methods = formSourceMethods(formName, sourceCode);
  return xml.replace(generated, () => methods);
}

/**
 * Build an AxForm from a design pattern.
 *
 * The pattern comes from `properties.pattern` (the design pattern) or
 * `properties.formTemplate` (the VS template name); both are fuzzy strings
 * resolved against the pattern catalog. When neither is given we default to
 * SimpleList — the most common shape for a new setup table.
 */
export function buildAxFormXml(formName: string, properties?: Record<string, any>, sourceCode?: string): string {
  const xml = buildFormDesignXml(formName, properties);
  const source: unknown = sourceCode ?? properties?.sourceCode;
  return typeof source === 'string' && source.trim() ? withFormSource(xml, formName, source) : xml;
}

function buildFormDesignXml(formName: string, properties?: Record<string, any>): string {
  const choice = createPattern(properties);

  const source = withFormDataSource([formName], properties).properties;
  const dsTable: string | undefined = source?.dataSourceTable || source?.dataSource || undefined;
  const linesDsTable: string | undefined = properties?.linesDataSourceTable || properties?.linesDataSource;

  // A table written moments ago in this same call is on disk but in no cached
  // listing, so the listing is rebuilt once here — before BOTH lookups below
  // read it, not inside one of them.
  //
  // Measured on this VM (214 packages): ~400 ms to rebuild, ~0–5 ms per lookup
  // afterwards. That is paid once per form create, an operation whose next step
  // is a multi-second compile, and it buys the correct control type for every
  // column plus a `<DataGroup>` that is not dangling — both of which otherwise
  // cost a whole build to discover.
  resetTableXmlIndexCache();

  // The grid binds to a field group through <DataGroup>, exactly as shipped
  // forms do (CustGroup and VendGroup both bind Overview). It is a build error
  // when the table does not declare that group — "Field group 'Overview' does
  // not exist" — and an INCREMENTAL build passes it silently, which is how
  // three captured goldens ended up carrying a dangling one.
  //
  // Only POSITIVE evidence changes anything: `false` here means the table was
  // read and does not declare the group. A table that cannot be read leaves the
  // historical default in place rather than quietly dropping the binding.
  const requestedGroup = typeof properties?.dataGroup === 'string' && properties.dataGroup.trim()
    ? String(properties.dataGroup).trim()
    : 'Overview';
  const declares = dsTable ? tableDeclaresFieldGroup(dsTable, requestedGroup) : undefined;
  const gridDataGroup: string | false | undefined =
    declares === false ? false : (requestedGroup === 'Overview' ? undefined : requestedGroup);

  const options = {
    formName,
    dsName: properties?.dataSource || (properties?.dataSourceTable ? undefined : source?.dataSource),
    dsTable,
    caption: properties?.caption || properties?.label,
    gridFields: Array.isArray(properties?.gridFields) ? properties.gridFields : undefined,
    linesDsName: properties?.linesDataSource || linesDsTable,
    linesDsTable,
    sections: Array.isArray(properties?.sections) ? properties.sections : undefined,
    fieldTypes: resolveFieldTypes(dsTable, properties?.fieldTypes),
    linesFieldTypes: resolveFieldTypes(linesDsTable, properties?.linesFieldTypes),
    gridDataGroup,
  };
  if (choice.template) return FormPatternTemplates.build(choice.template, options);
  // The expander takes the data source name as given; a template defaults it itself.
  return expandPatternToXml(choice.spec, { ...options, dsName: options.dsName ?? dsTable });
}
