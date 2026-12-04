/**
 * Helpers for scaffolding a parent/child (header + lines) list form: read-only data sources, the parent's
 * default sort, and the check that the child table is related to the parent table.
 */

import type { MethodStub } from '../knowledge/formPatterns/methodStubs.js';
import { type XmlNode, parseNodes, firstChild, textValueOf, lineIndentOf } from './xmlNodeTree.js';

/**
 * Set AllowCreate / AllowDelete / AllowEdit to No on every data source of the form's top-level
 * <DataSources>. They sit after LinkType and before InsertIfEmpty (the platform's order, measured on
 * Microsoft standard forms); a data source that already carries one keeps it.
 */
export function applyReadOnlyDataSources(xml: string): string {
  const root = parseNodes(xml);
  const sources = root ? firstChild(root, 'DataSources') : undefined;
  if (!sources) return xml;
  const edits: Array<{ at: number; text: string }> = [];
  for (const ds of sources.children) {
    if (ds.name !== 'AxFormDataSource') continue;
    // Direct children only: an <AllowEdit> inside a field under <Fields> is not the data source's own.
    const missing = ['AllowCreate', 'AllowDelete', 'AllowEdit'].filter(p => !firstChild(ds, p));
    if (missing.length === 0) continue;
    const anchor = firstChild(ds, 'InsertIfEmpty') ?? firstChild(ds, 'DataSourceLinks');
    if (!anchor) continue;
    const indent = lineIndentOf(xml, anchor.start);
    const lineStart = xml.lastIndexOf('\n', anchor.start) + 1;
    edits.push({ at: lineStart, text: missing.map(p => `${indent}<${p}>No</${p}>\n`).join('') });
  }
  return applyInsertions(edits, xml);
}

function applyInsertions(edits: Array<{ at: number; text: string }>, xml: string): string {
  let out = xml;
  for (const e of [...edits].sort((a, b) => b.at - a.at)) out = out.slice(0, e.at) + e.text + out.slice(e.at);
  return out;
}

/**
 * Take the form-level `init` method (AxForm > SourceCode > Methods) out of the XML so the scaffold's own
 * can be written. Only that holder is searched, never a data source's or control's methods. 'custom'
 * means the existing init carries real code (no TODO marker): it is left alone and the caller warns.
 */
export function removeFormLevelInit(xml: string): { xml: string; existing: 'none' | 'stub' | 'custom' } {
  const root = parseNodes(xml);
  const methods = root && firstChild(firstChild(root, 'SourceCode') ?? ({ children: [] } as unknown as XmlNode), 'Methods');
  if (!methods) return { xml, existing: 'none' };
  const init = methods.children.find(m => m.name === 'Method' && textValueOf(xml, firstChild(m, 'Name') ?? m) === 'init');
  if (!init) return { xml, existing: 'none' };
  if (!/TODO/i.test(xml.slice(init.start, init.end))) return { xml, existing: 'custom' };
  let from = init.start;
  while (from > 0 && (xml[from - 1] === ' ' || xml[from - 1] === '\t')) from--;
  let to = init.end;
  if (xml[to] === '\r') to++;
  if (xml[to] === '\n') to++;
  return { xml: xml.slice(0, from) + xml.slice(to), existing: 'stub' };
}

/** System fields a sort may name, and the table property that must be Yes for the field to exist. */
const SYSTEM_FIELD_PROPERTY: Readonly<Record<string, string | null>> = {
  recid: null,
  createddatetime: 'CreatedDateTime',
  modifieddatetime: 'ModifiedDateTime',
  createdby: 'CreatedBy',
  modifiedby: 'ModifiedBy',
};

/**
 * Whether `field` is a system field of the table: true (it exists), false (a system field the table does
 * not carry, e.g. CreatedDateTime with the property off), or undefined (not a system field, or the table
 * XML is unavailable and nothing can be said).
 */
export function systemFieldExists(tableXml: string | null, field: string): boolean | undefined {
  const key = field.toLowerCase();
  if (!(key in SYSTEM_FIELD_PROPERTY)) return undefined;
  const property = SYSTEM_FIELD_PROPERTY[key];
  if (property === null) return true;
  if (!tableXml) return undefined;
  return new RegExp(`<${property}>\\s*Yes\\s*</${property}>`).test(tableXml);
}

/**
 * The form's own `init()` for a parent/child list: optionally a range on the parent from the record the
 * form was opened from (`callerRangeField` holds that record's RecId), and a sort on one field.
 */
export function parentFormInitStub(
  dsName: string,
  table: string,
  opts: { sortField?: string; descending?: boolean; callerRangeField?: string },
): MethodStub {
  const query = `${dsName}_ds.queryBuildDataSource()`;
  const lines: string[] = ['    public void init()', '    {', '        super();', ''];
  if (opts.callerRangeField) {
    lines.push(
      '        if (element.args() && element.args().record())',
      '        {',
      `            ${query}`,
      `                .addRange(fieldNum(${table}, ${opts.callerRangeField}))`,
      '                .value(queryValue(element.args().record().RecId));',
      '        }',
      '',
    );
  }
  if (opts.sortField) {
    lines.push(
      `        ${query}.addSortField(fieldNum(${table}, ${opts.sortField})${opts.descending ? ', SortOrder::Descending' : ''});`,
      '',
    );
  }
  lines.pop();
  lines.push('    }');
  return { name: 'init', source: lines.join('\n') };
}

/**
 * The AxTableRelation of `childTableXml` that points at `parentTable`, or undefined. The link
 * between the two form data sources is built from that relation: without one the child grid shows
 * every line, whichever header is selected.
 */
export function relationToParent(childTableXml: string, parentTable: string): string | undefined {
  const want = parentTable.toLowerCase();
  for (const m of childTableXml.matchAll(/<AxTableRelation\b[^>]*>([\s\S]*?)<\/AxTableRelation>/g)) {
    const related = m[1].match(/<RelatedTable>([^<]+)<\/RelatedTable>/)?.[1]?.trim();
    if (related && related.toLowerCase() === want) return m[1].match(/<Name>([^<]+)<\/Name>/)?.[1]?.trim() ?? related;
  }
  return undefined;
}
