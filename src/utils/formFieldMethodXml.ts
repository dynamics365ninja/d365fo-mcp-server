/**
 * Methods of a form data source FIELD ("CustTable.CreditMax.modified", "Line.ItemId.validate").
 *
 * They live under the data source's holder in <SourceCode>, one <Field> per field that has any:
 *
 *   <SourceCode>
 *     <DataSources xmlns="">
 *       <DataSource>
 *         <Name>CustTable</Name>
 *         <Methods> … </Methods>                 (or <Methods />)
 *         <Fields>                               (or <Fields />)
 *           <Field>
 *             <DataField>CreditMax</DataField>
 *             <Methods>
 *               <Method><Name>modified</Name><Source><![CDATA[ … ]]></Source></Method>
 *             </Methods>
 *           </Field>
 *         </Fields>
 *       </DataSource>
 *     </DataSources>
 *   </SourceCode>
 *
 * The shape is the one of the shipped forms (ApplicationSuite CustTable has 40-odd of them).
 * Everything here is pure and offset-preserving, LF line endings, like the other form writers.
 */

import { type XmlNode, parseNodes, firstChild, textValueOf, lineIndentOf } from './xmlNodeTree.js';

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** "DS.Field.method" split in three, or undefined for any other shape. */
export function fieldMethodParts(qualifiedName: string): { ds: string; field: string; method: string } | undefined {
  const parts = qualifiedName.split('.').map(p => p.trim());
  if (parts.length !== 3 || parts.some(p => !IDENTIFIER.test(p))) return undefined;
  return { ds: parts[0], field: parts[1], method: parts[2] };
}

const eq = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const childText = (xml: string, n: XmlNode, name: string): string => {
  const c = firstChild(n, name);
  return c ? textValueOf(xml, c) : '';
};
const open = (n: XmlNode | undefined): n is XmlNode => !!n && !n.selfClosing;

/** The holders of a field method that exists: the data source's, its <Fields>, the field's, its <Methods> and the <Method>. */
export interface LocatedFieldMethod {
  dsHolder: XmlNode;
  fields: XmlNode;
  fieldHolder: XmlNode;
  methods: XmlNode;
  method: XmlNode;
  /** Names as the file spells them. */
  ds: string;
  field: string;
  methodName: string;
}

/** The data source holder named `ds` in <SourceCode><DataSources>, if any. */
export function sourceDataSourceHolder(xml: string, root: XmlNode, ds: string): XmlNode | undefined {
  const sourceCode = firstChild(root, 'SourceCode');
  const collection = sourceCode && firstChild(sourceCode, 'DataSources');
  return collection?.children.find(h => h.name === 'DataSource' && eq(childText(xml, h, 'Name'), ds));
}

/** Find `DS.Field.method` in an AxForm; undefined when any part of it is not there. */
export function locateFieldMethod(xml: string, root: XmlNode, qualifiedName: string): LocatedFieldMethod | undefined {
  const parts = fieldMethodParts(qualifiedName);
  if (!parts) return undefined;
  const dsHolder = sourceDataSourceHolder(xml, root, parts.ds);
  const fields = dsHolder && firstChild(dsHolder, 'Fields');
  if (!open(fields)) return undefined;
  const fieldHolder = fields.children.find(f => f.name === 'Field' && eq(childText(xml, f, 'DataField'), parts.field));
  const methods = fieldHolder && firstChild(fieldHolder, 'Methods');
  if (!open(methods)) return undefined;
  const method = methods.children.find(m => m.name === 'Method' && eq(childText(xml, m, 'Name'), parts.method));
  if (!method) return undefined;
  return {
    dsHolder: dsHolder!, fields, fieldHolder: fieldHolder!, methods, method,
    ds: childText(xml, dsHolder!, 'Name'),
    field: childText(xml, fieldHolder!, 'DataField'),
    methodName: childText(xml, method, 'Name'),
  };
}

/** The CDATA body of a field method, for replace-code scoping; [] when it is not in the file. */
export function fieldMethodSourceSpans(xml: string, qualifiedName: string): Array<{ start: number; end: number }> {
  const root = parseNodes(xml);
  if (!root || root.name !== 'AxForm') return [];
  const found = locateFieldMethod(xml, root, qualifiedName);
  const source = found && firstChild(found.method, 'Source');
  if (!open(source)) return [];
  const cdata = xml.indexOf('<![CDATA[', source.openEnd);
  const close = cdata === -1 ? -1 : xml.indexOf(']]>', cdata);
  return cdata === -1 || close === -1 || close > source.closeStart ? [] : [{ start: cdata + '<![CDATA['.length, end: close }];
}

export type AddFieldMethodOutcome =
  | { kind: 'not-applicable' }
  /** The method is there already: the caller updates it in place. */
  | { kind: 'exists' }
  | { kind: 'refused'; reason: string }
  | { kind: 'added'; xml: string; ds: string; field: string; methodName: string };

/** `<Method>` as the designer writes it (the same rendering the control-override writer uses). */
function renderMethod(methodName: string, source: string, indent: string, unit: string): string {
  return (
    `${indent}<Method>\n${indent}${unit}<Name>${methodName}</Name>\n${indent}${unit}<Source><![CDATA[\n` +
    `${source.replace(/\s+$/, '')}\n\n]]></Source>\n${indent}</Method>`
  );
}

/** Insert `block` (whole lines) as the last child of the open element `parent`. */
function appendChild(xml: string, parent: XmlNode, block: string, parentIndent: string): string {
  let at = parent.closeStart;
  while (at > parent.openEnd && /\s/.test(xml[at - 1])) at--;
  const tail = at === parent.openEnd ? `\n${parentIndent}` : '';
  return `${xml.slice(0, at)}\n${block}${tail}${xml.slice(at === parent.openEnd ? parent.closeStart : at)}`;
}

/** Replace the self-closing `node` (`<X />`) with `<X>\n{block}\n{indent}</X>`. */
function expandSelfClosing(xml: string, node: XmlNode, block: string, indent: string): string {
  const openTag = xml.slice(node.start, node.end).replace(/\s*\/>$/, '>');
  return `${xml.slice(0, node.start)}${openTag}\n${block}\n${indent}</${node.name}>${xml.slice(node.end)}`;
}

/**
 * Add the NEW field method `DS.Field.method` with `source` to an AxForm.
 *
 * The data source must be one of the form's (<DataSources><AxFormDataSource>). When that data source
 * lists its fields (<Fields><AxFormDataSourceField>), the field must be among them, since a field
 * method binds to one of those. Holders that are missing are created in the shipped order: the
 * <DataSources xmlns=""> collection after the form's <Methods xmlns="">, a data source holder with
 * <Name>, <Methods /> and <Fields>, a field holder with <DataField> and <Methods>.
 */
export function addFormDataSourceFieldMethod(xml: string, qualifiedName: string, source: string): AddFieldMethodOutcome {
  const parts = fieldMethodParts(qualifiedName);
  const root = parseNodes(xml);
  if (!parts || !root || root.name !== 'AxForm') return { kind: 'not-applicable' };
  if (locateFieldMethod(xml, root, qualifiedName)) return { kind: 'exists' };
  if (source.includes(']]>')) {
    return { kind: 'refused', reason: `method source contains ']]>', which cannot be stored inside a CDATA section.` };
  }

  // ── The data source and its field, in the form's design ───────────────────
  const designSources = (firstChild(root, 'DataSources')?.children ?? []).filter(n => /^AxForm\w*DataSource\w*$/.test(n.name));
  const designDs = designSources.find(n => eq(childText(xml, n, 'Name'), parts.ds));
  if (!designDs) {
    const names = designSources.map(n => childText(xml, n, 'Name')).filter(Boolean);
    return {
      kind: 'refused',
      reason: `the form has no data source '${parts.ds}'` + (names.length ? ` (it has: ${names.join(', ')}).` : ' (it has none).'),
    };
  }
  const ds = childText(xml, designDs, 'Name');
  const listed = (firstChild(designDs, 'Fields')?.children ?? []).filter(n => n.name === 'AxFormDataSourceField');
  const listedNames = listed.map(n => childText(xml, n, 'DataField')).filter(Boolean);
  const listedMatch = listedNames.find(n => eq(n, parts.field));
  if (listedNames.length > 0 && !listedMatch) {
    const close = listedNames.filter(n => n.toLowerCase().includes(parts.field.toLowerCase()) || parts.field.toLowerCase().includes(n.toLowerCase()));
    return {
      kind: 'refused',
      reason:
        `data source '${ds}' lists no field '${parts.field}'` +
        (close.length ? `. Close: ${close.slice(0, 5).join(', ')}.` : `. Its fields: ${listedNames.slice(0, 20).join(', ')}${listedNames.length > 20 ? ', …' : ''}.`),
    };
  }
  const field = listedMatch ?? parts.field;

  const sourceCode = firstChild(root, 'SourceCode');
  if (!open(sourceCode)) {
    return { kind: 'refused', reason: 'the form has no <SourceCode> block to hold a field method.' };
  }
  // <SourceCode> is one level deep, so its indentation is the file's indent unit.
  const unit = lineIndentOf(xml, sourceCode.start) || '\t';
  const at = (depth: number): string => unit.repeat(depth);
  const methodAt = (depth: number) => renderMethod(parts.method, source, at(depth), unit);
  const fieldBlock = (depth: number) =>
    `${at(depth)}<Field>\n${at(depth + 1)}<DataField>${field}</DataField>\n${at(depth + 1)}<Methods>\n` +
    `${methodAt(depth + 2)}\n${at(depth + 1)}</Methods>\n${at(depth)}</Field>`;
  const added = (updated: string): AddFieldMethodOutcome => ({ kind: 'added', xml: updated, ds, field, methodName: parts.method });

  const dsHolder = sourceDataSourceHolder(xml, root, ds);
  if (dsHolder) {
    if (dsHolder.selfClosing) {
      return { kind: 'refused', reason: `the <DataSource> holder of '${ds}' in <SourceCode> is empty — nothing was written.` };
    }
    const fields = firstChild(dsHolder, 'Fields');
    if (!fields) {
      return added(appendChild(xml, dsHolder, `${at(4)}<Fields>\n${fieldBlock(5)}\n${at(4)}</Fields>`, at(3)));
    }
    if (fields.selfClosing) return added(expandSelfClosing(xml, fields, fieldBlock(5), at(4)));
    const fieldHolder = fields.children.find(f => f.name === 'Field' && eq(childText(xml, f, 'DataField'), field));
    if (!fieldHolder) return added(appendChild(xml, fields, fieldBlock(5), at(4)));
    if (fieldHolder.selfClosing) {
      return { kind: 'refused', reason: `the <Field> holder of '${ds}.${field}' is empty — nothing was written.` };
    }
    const methods = firstChild(fieldHolder, 'Methods');
    if (!methods) return added(appendChild(xml, fieldHolder, `${at(6)}<Methods>\n${methodAt(7)}\n${at(6)}</Methods>`, at(5)));
    if (methods.selfClosing) return added(expandSelfClosing(xml, methods, methodAt(7), at(6)));
    return added(appendChild(xml, methods, methodAt(7), at(6)));
  }

  const holder =
    `${at(3)}<DataSource>\n${at(4)}<Name>${ds}</Name>\n${at(4)}<Methods />\n${at(4)}<Fields>\n` +
    `${fieldBlock(5)}\n${at(4)}</Fields>\n${at(3)}</DataSource>`;
  const collection = firstChild(sourceCode, 'DataSources');
  if (collection && !collection.selfClosing) return added(appendChild(xml, collection, holder, at(2)));
  if (collection) return added(expandSelfClosing(xml, collection, holder, at(2)));
  // No <DataSources xmlns=""> yet: directly after the form's <Methods xmlns="">, where shipped forms keep it.
  const block = `${at(2)}<DataSources xmlns="">\n${holder}\n${at(2)}</DataSources>`;
  const formMethods = firstChild(sourceCode, 'Methods');
  return added(
    formMethods
      ? `${xml.slice(0, formMethods.end)}\n${block}${xml.slice(formMethods.end)}`
      : appendChild(xml, sourceCode, block, at(1)),
  );
}
