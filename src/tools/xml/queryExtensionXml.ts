/**
 * Query extensions (AxQuerySimpleExtension): the file `create` writes, and the joined
 * data source, field and range `modify` adds to one.
 *
 * The shape follows the 19 AxQuerySimpleExtension files of the 10.0.2645 packages and
 * 40 that Visual Studio wrote in a partner model:
 *
 *   - Root children Name, DataSources, Fields, OrderByFields, PropertyModifications,
 *     RangeModifications, Ranges, Relations, RootDataSources (all 40, and 13 of the 19;
 *     six older shipped files stop at Name, DataSources, Fields, Ranges). The five
 *     collections other than DataSources, Fields and Ranges are empty in every file.
 *   - What the extension adds to a data source of the BASE query is a wrapper at the
 *     root whose <Parent> names that data source: AxQueryExtensionEmbeddedDataSource
 *     (52) around a <DataSource>, AxQueryExtensionQueryDataSourceField (165) around a
 *     <QueryDataSourceField>, AxQueryExtensionQueryDataSourceRange (5) around a
 *     <QueryDataSourceRange>. Every one of the 222 <Parent> values names a data source
 *     of the base query, none one the same extension adds.
 *   - A data source the extension adds is an ordinary query data source: its own
 *     fields, ranges and joined data sources sit inside it (7 nested joins), never in
 *     a root wrapper.
 *   - <DerivedTable> on a field or range, where present (59), always names the table of
 *     the parent data source, so it is left out.
 *   - A relation is named Relation<extension suffix><n> ("RelationPayPredExtension1" in
 *     CustOpenInvoicesListPage.PayPredExtension).
 *
 * Edits work on LF text and splice: every byte they do not add stays as it was. The
 * caller writes the result through normalizeD365Xml (no BOM, CRLF, no final newline,
 * as all 59 files are).
 */

import { escapeXml } from '../../utils/xmlEscape.js';
import { appendTo, child, childText, directChildren, lineIndent, type ElementSpan } from './menuExtensionXml.js';

/** A data source of a query, base or extension, as far as these edits need it. */
export interface QueryDataSourceInfo {
  name: string;
  table: string;
  /** <DynamicFields>Yes</DynamicFields>: it selects every field of its table. */
  dynamicFields: boolean;
  /** <Field> of each field entry it lists. */
  fields: string[];
  /** <Name> of each field entry it lists. */
  fieldNames: string[];
  /** <Name> of each range it owns. */
  ranges: string[];
  /** A root data source of the query (a union query has several). */
  root: boolean;
}

/** A data source the extension itself adds, with the element that holds its collections. */
interface AddedDataSource extends QueryDataSourceInfo {
  parent: string;
  el: ElementSpan;
}

interface ExtensionLayout {
  name: string;
  dataSources: ElementSpan;
  fields: ElementSpan;
  ranges: ElementSpan;
  added: AddedDataSource[];
  /** Root <Fields> entries: fields added to base data sources. */
  fieldEntries: Array<{ parent: string; name: string; field: string }>;
  /** Root <Ranges> entries: ranges added to base data sources. */
  rangeEntries: Array<{ parent: string; name: string }>;
  relationNames: string[];
}

export type QueryExtensionEdit =
  | { kind: 'written'; xml: string; message: string }
  /** Already there: an idempotent no-op. */
  | { kind: 'present'; message: string }
  | { kind: 'refused'; message: string };

/** Is `field` a column of `table`? Answers true when it cannot tell. */
export type TableHasField = (table: string, field: string) => boolean;

const JOIN_MODES = ['InnerJoin', 'OuterJoin', 'ExistsJoin', 'NoExistsJoin'];

const same = (a: string | null | undefined, b: string | null | undefined) =>
  !!a && !!b && a.toLowerCase() === b.toLowerCase();

/** AOT names are identifiers; so is every data source, field and range name in the 59 files. */
function nonIdentifier(value: string): boolean {
  return !/^[A-Za-z_][A-Za-z0-9_]*$/.test(value);
}

/**
 * Blank CDATA and comments, offsets unchanged: a query's <SourceCode> holds X++, and
 * `a <b` in it must not read as a tag.
 */
function maskNonMarkup(xml: string): string {
  return xml.replace(/<!\[CDATA\[[\s\S]*?\]\]>|<!--[\s\S]*?-->/g, m => ' '.repeat(m.length));
}

function openSpan(match: RegExpExecArray, tag: string): ElementSpan {
  return { tag, open: match.index, openEnd: match.index + match[0].length, close: 0, end: 0, selfClosed: false };
}

function describe(xml: string, el: ElementSpan, root: boolean): QueryDataSourceInfo {
  const fields: string[] = [];
  const fieldNames: string[] = [];
  const fieldsEl = child(xml, el, 'Fields');
  if (fieldsEl && !fieldsEl.selfClosed) {
    for (const f of directChildren(xml, fieldsEl.openEnd)) {
      fields.push(childText(xml, f, 'Field') ?? '');
      fieldNames.push(childText(xml, f, 'Name') ?? '');
    }
  }
  const ranges: string[] = [];
  const rangesEl = child(xml, el, 'Ranges');
  if (rangesEl && !rangesEl.selfClosed) {
    for (const r of directChildren(xml, rangesEl.openEnd)) ranges.push(childText(xml, r, 'Name') ?? '');
  }
  return {
    name: childText(xml, el, 'Name') ?? '',
    table: childText(xml, el, 'Table') ?? '',
    dynamicFields: same(childText(xml, el, 'DynamicFields'), 'Yes'),
    fields,
    fieldNames,
    ranges,
    root,
  };
}

/** Every data source of an AxQuery, at any depth, in document order. */
export function queryDataSources(queryXml: string): QueryDataSourceInfo[] {
  const xml = maskNonMarkup(queryXml);
  const out: QueryDataSourceInfo[] = [];
  const re = /<(AxQuerySimpleRootDataSource|AxQuerySimpleEmbeddedDataSource|AxQuerySimpleDerivedDataSource)\b[^>]*>/g;
  for (let m = re.exec(xml); m; m = re.exec(xml)) {
    if (m[0].endsWith('/>')) continue;
    const info = describe(xml, openSpan(m, m[1]), m[1] === 'AxQuerySimpleRootDataSource');
    if (info.name) out.push(info);
  }
  return out;
}

/** The data sources an extension adds under `holder` (a <DataSource> or a nested one), depth first. */
function collectAdded(xml: string, holder: ElementSpan, parent: string, into: AddedDataSource[]): void {
  const info = describe(xml, holder, false);
  into.push({ ...info, parent, el: holder });
  const nested = child(xml, holder, 'DataSources');
  if (!nested || nested.selfClosed) return;
  for (const c of directChildren(xml, nested.openEnd)) {
    if (c.tag === 'AxQuerySimpleEmbeddedDataSource' && !c.selfClosed) collectAdded(xml, c, info.name, into);
  }
}

function readExtension(xml: string): ExtensionLayout | null {
  const masked = maskNonMarkup(xml);
  const rootMatch = /<AxQuerySimpleExtension\b[^>]*>/.exec(masked);
  if (!rootMatch || rootMatch[0].endsWith('/>')) return null;
  const root = openSpan(rootMatch, 'AxQuerySimpleExtension');
  const top = new Map<string, ElementSpan>();
  for (const c of directChildren(masked, root.openEnd)) if (!top.has(c.tag)) top.set(c.tag, c);
  const dataSources = top.get('DataSources');
  const fields = top.get('Fields');
  const ranges = top.get('Ranges');
  if (!dataSources || !fields || !ranges) return null;

  const added: AddedDataSource[] = [];
  if (!dataSources.selfClosed) {
    for (const w of directChildren(masked, dataSources.openEnd)) {
      if (w.tag !== 'AxQueryExtensionEmbeddedDataSource' || w.selfClosed) continue;
      const ds = child(masked, w, 'DataSource');
      if (ds && !ds.selfClosed) collectAdded(masked, ds, childText(masked, w, 'Parent') ?? '', added);
    }
  }
  const fieldEntries: ExtensionLayout['fieldEntries'] = [];
  if (!fields.selfClosed) {
    for (const w of directChildren(masked, fields.openEnd)) {
      const f = w.selfClosed ? null : child(masked, w, 'QueryDataSourceField');
      if (!f) continue;
      fieldEntries.push({
        parent: childText(masked, w, 'Parent') ?? '',
        name: childText(masked, f, 'Name') ?? '',
        field: childText(masked, f, 'Field') ?? '',
      });
    }
  }
  const rangeEntries: ExtensionLayout['rangeEntries'] = [];
  if (!ranges.selfClosed) {
    for (const w of directChildren(masked, ranges.openEnd)) {
      const r = w.selfClosed ? null : child(masked, w, 'QueryDataSourceRange');
      if (r) rangeEntries.push({ parent: childText(masked, w, 'Parent') ?? '', name: childText(masked, r, 'Name') ?? '' });
    }
  }
  const relationNames = [...masked.matchAll(/<AxQuerySimpleDataSourceRelation>\s*<Name>([^<]*)<\/Name>/g)].map(m => m[1]);
  return {
    name: childText(masked, root, 'Name') ?? '',
    dataSources, fields, ranges, added, fieldEntries, rangeEntries, relationNames,
  };
}

const NOT_AN_EXTENSION =
  'the file is not an AxQuerySimpleExtension with <DataSources>, <Fields> and <Ranges> collections';

/** "Base.Suffix" → the base query's name. */
export function queryExtensionBaseName(extensionName: string): string {
  const dot = extensionName.indexOf('.');
  return dot > 0 ? extensionName.slice(0, dot) : '';
}

/** The data source names a refusal lists: the base query's, then the extension's own. */
function knownNames(base: QueryDataSourceInfo[] | null, ext: ExtensionLayout): string {
  const parts: string[] = [];
  if (base) parts.push(`base query: ${base.map(d => d.name).join(', ') || '(none)'}`);
  if (ext.added.length) parts.push(`added by this extension: ${ext.added.map(d => d.name).join(', ')}`);
  return parts.join('; ') || '(none known)';
}

/** Where a field or range goes: a data source the extension adds, or one of the base query. */
type Target =
  | { kind: 'added'; ds: AddedDataSource }
  | { kind: 'base'; ds: QueryDataSourceInfo | null }
  | { kind: 'unknown' };

function resolveTarget(name: string, base: QueryDataSourceInfo[] | null, ext: ExtensionLayout): Target {
  const added = ext.added.find(d => same(d.name, name));
  if (added) return { kind: 'added', ds: added };
  const inBase = base?.find(d => same(d.name, name));
  if (inBase) return { kind: 'base', ds: inBase };
  // The base query could not be read: the name cannot be checked, so trust it.
  return base ? { kind: 'unknown' } : { kind: 'base', ds: null };
}

/** The first free Relation<suffix><n>, as Visual Studio numbers them. */
function relationName(ext: ExtensionLayout): string {
  const suffix = ext.name.slice(ext.name.indexOf('.') + 1).replace(/[^A-Za-z0-9_]/g, '');
  let n = 1;
  while (ext.relationNames.some(r => same(r, `Relation${suffix}${n}`))) n++;
  return `Relation${suffix}${n}`;
}

/** The empty extension `create` writes: the nine root children, in the order Visual Studio writes them. */
export function queryExtensionTemplate(name: string): string {
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<AxQuerySimpleExtension xmlns:i="http://www.w3.org/2001/XMLSchema-instance">',
    `\t<Name>${escapeXml(name)}</Name>`,
    '\t<DataSources />',
    '\t<Fields />',
    '\t<OrderByFields />',
    '\t<PropertyModifications />',
    '\t<RangeModifications />',
    '\t<Ranges />',
    '\t<Relations />',
    '\t<RootDataSources />',
    '</AxQuerySimpleExtension>',
  ].join('\n');
}

export interface QueryExtensionDataSourceSpec {
  name: string;
  table: string;
  /** The data source it joins; default the base query's single root data source. */
  parent?: string;
  joinMode?: string;
  /** Explicit relation: joinField on the parent, relatedField on the new table. */
  joinField?: string;
  relatedField?: string;
  /** A relation of the two tables, by name (<JoinRelationName>). */
  relationName?: string;
  /** <UseRelations>Yes</UseRelations>: the kernel finds the table relation. */
  useRelations?: boolean;
  /** false leaves <DynamicFields> out: select fields with add-query-field. Default true. */
  dynamicFields?: boolean;
}

/** Add a joined data source, under a data source of the base query or one this extension adds. */
export function addQueryExtensionDataSource(
  xml: string,
  spec: QueryExtensionDataSourceSpec,
  base: QueryDataSourceInfo[] | null,
  hasField?: TableHasField,
): QueryExtensionEdit {
  const ext = readExtension(xml);
  if (!ext) return { kind: 'refused', message: NOT_AN_EXTENSION };
  const bad = ([
    ['dataSourceName', spec.name], ['dataSourceTable', spec.table], ['joinSource', spec.parent],
    ['joinField', spec.joinField], ['relatedField', spec.relatedField], ['relationName', spec.relationName],
  ] as const).find(([, v]) => v !== undefined && nonIdentifier(v));
  if (bad) return { kind: 'refused', message: `${bad[0]} '${bad[1]}' is not a valid AOT name` };

  const explicit = !!(spec.joinField || spec.relatedField);
  if (explicit && !(spec.joinField && spec.relatedField)) {
    return { kind: 'refused', message: 'joinField and relatedField go together: the field on the parent data source and the field on the new table' };
  }
  const ways = [explicit, !!spec.relationName, spec.useRelations === true].filter(Boolean).length;
  if (ways === 0) {
    return {
      kind: 'refused',
      message:
        'a joined data source needs its join, or it is a cross join. Pass ONE of: joinField + relatedField ' +
        '(field on the parent data source, field on the new table), relationName (a relation of the two ' +
        'tables, written as <JoinRelationName>), or useRelations=true (the kernel picks the table relation)',
    };
  }
  if (ways > 1) {
    return { kind: 'refused', message: 'pass only one join: joinField + relatedField, relationName, or useRelations=true' };
  }
  const joinMode = spec.joinMode
    ? JOIN_MODES.find(m => same(m, spec.joinMode)) ??
      (/^exist(s)?join$/i.test(spec.joinMode) ? 'ExistsJoin' : /^notexist(s)?join$/i.test(spec.joinMode) ? 'NoExistsJoin' : undefined)
    : undefined;
  if (spec.joinMode && !joinMode) {
    return { kind: 'refused', message: `linkType '${spec.joinMode}' is not a query join mode (${JOIN_MODES.join(', ')})` };
  }

  // The parent: named, or the base query's only root data source.
  let parent = spec.parent;
  if (!parent) {
    if (!base) {
      return { kind: 'refused', message: 'the base query could not be read, so its root data source is unknown: pass joinSource' };
    }
    const roots = base.filter(d => d.root);
    if (roots.length !== 1) {
      return {
        kind: 'refused',
        message: `the base query has ${roots.length} root data sources (${roots.map(d => d.name).join(', ')}): pass joinSource`,
      };
    }
    parent = roots[0].name;
  }
  const target = resolveTarget(parent, base, ext);
  if (target.kind === 'unknown') {
    return { kind: 'refused', message: `joinSource '${parent}' is not a data source of the query (${knownNames(base, ext)})` };
  }
  const parentName = target.ds?.name ?? parent;

  const existing = ext.added.find(d => same(d.name, spec.name));
  if (existing) {
    return same(existing.table, spec.table) && same(existing.parent, parentName)
      ? { kind: 'present', message: `data source '${existing.name}' (${existing.table}) is already joined to '${existing.parent}' by this extension` }
      : { kind: 'refused', message: `this extension already adds a data source named '${existing.name}' (${existing.table}, joined to '${existing.parent}')` };
  }
  const inBase = base?.find(d => same(d.name, spec.name));
  if (inBase) {
    return { kind: 'refused', message: `the base query already has a data source named '${inBase.name}' (${inBase.table}); data source names are unique in a query` };
  }
  if (explicit && hasField) {
    if (target.ds?.table && !hasField(target.ds.table, spec.joinField!)) {
      return { kind: 'refused', message: `joinField '${spec.joinField}' is not a field of '${target.ds.table}' (data source '${parentName}')` };
    }
    if (!hasField(spec.table, spec.relatedField!)) {
      return { kind: 'refused', message: `relatedField '${spec.relatedField}' is not a field of '${spec.table}'` };
    }
  }

  const relName = relationName(ext);
  const body = (i: string): string[] => [
    `${i}<Name>${escapeXml(spec.name)}</Name>`,
    ...(spec.dynamicFields === false ? [] : [`${i}<DynamicFields>Yes</DynamicFields>`]),
    `${i}<Table>${escapeXml(spec.table)}</Table>`,
    `${i}<DataSources />`,
    `${i}<DerivedDataSources />`,
    `${i}<Fields />`,
    `${i}<Ranges />`,
    ...(joinMode && joinMode !== 'InnerJoin' ? [`${i}<JoinMode>${joinMode}</JoinMode>`] : []),
    ...(spec.useRelations
      ? [`${i}<UseRelations>Yes</UseRelations>`, `${i}<Relations />`]
      : [
          `${i}<Relations>`,
          `${i}\t<AxQuerySimpleDataSourceRelation>`,
          `${i}\t\t<Name>${relName}</Name>`,
          ...(explicit
            ? [
                `${i}\t\t<Field>${escapeXml(spec.joinField)}</Field>`,
                `${i}\t\t<JoinDataSource>${escapeXml(parentName)}</JoinDataSource>`,
                `${i}\t\t<RelatedField>${escapeXml(spec.relatedField)}</RelatedField>`,
              ]
            : [
                `${i}\t\t<JoinDataSource>${escapeXml(parentName)}</JoinDataSource>`,
                `${i}\t\t<JoinRelationName>${escapeXml(spec.relationName)}</JoinRelationName>`,
              ]),
          `${i}\t</AxQuerySimpleDataSourceRelation>`,
          `${i}</Relations>`,
        ]),
  ];

  let collection: ElementSpan | null;
  let lines: string[];
  if (target.kind === 'added') {
    collection = child(xml, target.ds.el, 'DataSources');
    if (!collection) return { kind: 'refused', message: `data source '${parentName}' has no <DataSources> collection` };
    const ind = `${lineIndent(xml, collection.open)}\t`;
    lines = [`${ind}<AxQuerySimpleEmbeddedDataSource>`, ...body(`${ind}\t`), `${ind}</AxQuerySimpleEmbeddedDataSource>`];
  } else {
    collection = ext.dataSources;
    const ind = `${lineIndent(xml, collection.open)}\t`;
    lines = [
      `${ind}<AxQueryExtensionEmbeddedDataSource>`,
      `${ind}\t<Parent>${escapeXml(parentName)}</Parent>`,
      `${ind}\t<DataSource>`,
      ...body(`${ind}\t\t`),
      `${ind}\t</DataSource>`,
      `${ind}</AxQueryExtensionEmbeddedDataSource>`,
    ];
  }
  const join = spec.useRelations ? 'the table relation (UseRelations)'
    : explicit ? `${parentName}.${spec.joinField} = ${spec.name}.${spec.relatedField}`
    : `relation '${spec.relationName}'`;
  return {
    kind: 'written',
    xml: appendTo(xml, collection, `${lines.join('\n')}\n`),
    message:
      `✅ Data source '${spec.name}' (${spec.table}) joined to '${parentName}' (${joinMode ?? 'InnerJoin'}, ${join}) ` +
      `in query extension '${ext.name}'. ` +
      (spec.dynamicFields === false
        ? `It selects no fields yet: add them with add-query-field (dataSource="${spec.name}").`
        : 'It selects all fields of its table (DynamicFields=Yes).'),
  };
}

export interface QueryExtensionFieldSpec {
  dataSource: string;
  fieldName: string;
  /** <Name> of the entry; default fieldName. */
  fieldAlias?: string;
}

/** Add a field to a data source of the base query (root wrapper) or to one the extension adds. */
export function addQueryExtensionField(
  xml: string,
  spec: QueryExtensionFieldSpec,
  base: QueryDataSourceInfo[] | null,
  hasField?: TableHasField,
): QueryExtensionEdit {
  const ext = readExtension(xml);
  if (!ext) return { kind: 'refused', message: NOT_AN_EXTENSION };
  const alias = spec.fieldAlias || spec.fieldName;
  const bad = ([['dataSource', spec.dataSource], ['fieldName', spec.fieldName], ['fieldAlias', alias]] as const)
    .find(([, v]) => nonIdentifier(v));
  if (bad) return { kind: 'refused', message: `${bad[0]} '${bad[1]}' is not a valid AOT name` };

  const target = resolveTarget(spec.dataSource, base, ext);
  if (target.kind === 'unknown') {
    return { kind: 'refused', message: `data source '${spec.dataSource}' is not in the query (${knownNames(base, ext)})` };
  }
  const ds = target.ds;
  const dsName = ds?.name ?? spec.dataSource;
  if (ds?.dynamicFields) {
    return { kind: 'present', message: `data source '${dsName}' selects every field already (DynamicFields=Yes): nothing to add` };
  }
  const listed = [
    ...(ds ? ds.fields.map((field, i) => ({ field, name: ds.fieldNames[i], where: target.kind === 'added' ? 'this extension' : 'the base query' })) : []),
    ...(target.kind === 'base'
      ? ext.fieldEntries.filter(e => same(e.parent, dsName)).map(e => ({ field: e.field, name: e.name, where: 'this extension' }))
      : []),
  ];
  const sameField = listed.find(e => same(e.field, spec.fieldName));
  if (sameField) {
    return { kind: 'present', message: `data source '${dsName}' already selects '${sameField.field}' (in ${sameField.where})` };
  }
  const sameName = listed.find(e => same(e.name, alias));
  if (sameName) {
    return {
      kind: 'refused',
      message: `data source '${dsName}' already has a field entry named '${sameName.name}' (field '${sameName.field}', in ${sameName.where}): pass another fieldAlias`,
    };
  }
  if (ds?.table && hasField && !hasField(ds.table, spec.fieldName)) {
    return { kind: 'refused', message: `'${spec.fieldName}' is not a field of '${ds.table}' (data source '${dsName}')` };
  }

  let collection: ElementSpan | null;
  let lines: string[];
  if (target.kind === 'added') {
    collection = child(xml, target.ds.el, 'Fields');
    if (!collection) return { kind: 'refused', message: `data source '${dsName}' has no <Fields> collection` };
    const ind = `${lineIndent(xml, collection.open)}\t`;
    lines = [
      `${ind}<AxQuerySimpleDataSourceField>`,
      `${ind}\t<Name>${escapeXml(alias)}</Name>`,
      `${ind}\t<Field>${escapeXml(spec.fieldName)}</Field>`,
      `${ind}</AxQuerySimpleDataSourceField>`,
    ];
  } else {
    collection = ext.fields;
    const ind = `${lineIndent(xml, collection.open)}\t`;
    lines = [
      `${ind}<AxQueryExtensionQueryDataSourceField>`,
      `${ind}\t<Parent>${escapeXml(dsName)}</Parent>`,
      `${ind}\t<QueryDataSourceField>`,
      `${ind}\t\t<Name>${escapeXml(alias)}</Name>`,
      `${ind}\t\t<Field>${escapeXml(spec.fieldName)}</Field>`,
      `${ind}\t</QueryDataSourceField>`,
      `${ind}</AxQueryExtensionQueryDataSourceField>`,
    ];
  }
  return {
    kind: 'written',
    xml: appendTo(xml, collection, `${lines.join('\n')}\n`),
    message: `✅ Field '${spec.fieldName}'${alias !== spec.fieldName ? ` (as '${alias}')` : ''} added to data source '${dsName}' in query extension '${ext.name}'.`,
  };
}

export interface QueryExtensionRangeSpec {
  dataSource: string;
  field: string;
  /** <Name>; default the field. */
  name?: string;
  /** Omitted or '': an open range the user fills in (no <Value>). */
  value?: string;
}

/** Add a range to a data source of the base query (root wrapper) or to one the extension adds. */
export function addQueryExtensionRange(
  xml: string,
  spec: QueryExtensionRangeSpec,
  base: QueryDataSourceInfo[] | null,
  hasField?: TableHasField,
): QueryExtensionEdit {
  const ext = readExtension(xml);
  if (!ext) return { kind: 'refused', message: NOT_AN_EXTENSION };
  const name = spec.name || spec.field;
  const bad = ([['dataSourceName', spec.dataSource], ['rangeField', spec.field], ['rangeName', name]] as const)
    .find(([, v]) => nonIdentifier(v));
  if (bad) return { kind: 'refused', message: `${bad[0]} '${bad[1]}' is not a valid AOT name` };

  const target = resolveTarget(spec.dataSource, base, ext);
  if (target.kind === 'unknown') {
    return { kind: 'refused', message: `data source '${spec.dataSource}' is not in the query (${knownNames(base, ext)})` };
  }
  const ds = target.ds;
  const dsName = ds?.name ?? spec.dataSource;
  if (target.kind === 'added' ? ds!.ranges.some(r => same(r, name)) : ext.rangeEntries.some(r => same(r.parent, dsName) && same(r.name, name))) {
    return { kind: 'present', message: `range '${name}' is already on data source '${dsName}' in this extension` };
  }
  if (target.kind === 'base' && ds?.ranges.some(r => same(r, name))) {
    return { kind: 'refused', message: `data source '${dsName}' of the base query already has a range named '${name}': pass another rangeName` };
  }
  if (ds?.table && hasField && !hasField(ds.table, spec.field)) {
    return { kind: 'refused', message: `'${spec.field}' is not a field of '${ds.table}' (data source '${dsName}')` };
  }

  const value = spec.value ?? '';
  const inner = (i: string) => [
    `${i}<Name>${escapeXml(name)}</Name>`,
    `${i}<Field>${escapeXml(spec.field)}</Field>`,
    ...(value !== '' ? [`${i}<Value>${escapeXml(value)}</Value>`] : []),
  ];
  let collection: ElementSpan | null;
  let lines: string[];
  if (target.kind === 'added') {
    collection = child(xml, target.ds.el, 'Ranges');
    if (!collection) return { kind: 'refused', message: `data source '${dsName}' has no <Ranges> collection` };
    const ind = `${lineIndent(xml, collection.open)}\t`;
    lines = [`${ind}<AxQuerySimpleDataSourceRange>`, ...inner(`${ind}\t`), `${ind}</AxQuerySimpleDataSourceRange>`];
  } else {
    collection = ext.ranges;
    const ind = `${lineIndent(xml, collection.open)}\t`;
    lines = [
      `${ind}<AxQueryExtensionQueryDataSourceRange>`,
      `${ind}\t<Parent>${escapeXml(dsName)}</Parent>`,
      `${ind}\t<QueryDataSourceRange>`,
      ...inner(`${ind}\t\t`),
      `${ind}\t</QueryDataSourceRange>`,
      `${ind}</AxQueryExtensionQueryDataSourceRange>`,
    ];
  }
  return {
    kind: 'written',
    xml: appendTo(xml, collection, `${lines.join('\n')}\n`),
    message:
      `✅ Range '${name}' on ${dsName}.${spec.field} ` +
      (value !== '' ? `= '${value}'` : '(no value: the user fills it in)') +
      ` added to query extension '${ext.name}'.`,
  };
}
