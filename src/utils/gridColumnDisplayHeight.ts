/**
 * One-line grid rows: a String column whose EDT has a DisplayHeight above 1 renders multi-line, and one
 * such column makes every row of the grid tall. Shipped forms set DisplayHeight=1 and
 * DisplayHeightMode=Fixed on those columns; the scaffold and add-control do it for the developer.
 *
 * The height is read from the EDT's own XML (the same reader the EDT tools use, findBaseObjectXml),
 * following the Extends chain: the nearest EDT that states a DisplayHeight decides.
 */

import * as fs from 'fs/promises';
import { findBaseObjectXml, findBaseFormXml } from './baseObjectXml.js';
import { lookupSymbolNocase } from './symbolLookup.js';
import { withFileLock, writeFileAtomic } from './atomicFileWrite.js';
import { normalizeD365Xml } from './d365XmlNormalizer.js';
import { upsertFormControlProperty } from './formControlPropertyXml.js';
import { type XmlNode, parseNodes, firstChild, textValueOf } from './xmlNodeTree.js';

const MAX_EDT_HOPS = 8;

/** The EDT a table field is declared on, from the symbol index (its signature), or null. */
function fieldEdtName(db: any, table: string, field: string): string | null {
  try {
    const canonical = lookupSymbolNocase(db, table)?.name ?? table;
    const row = db.prepare(
      `SELECT signature FROM symbols WHERE type = 'field' AND parent_name = ? AND name = ? COLLATE NOCASE LIMIT 1`,
    ).get(canonical, field) as { signature: string | null } | undefined;
    const sig = row?.signature?.trim();
    return sig || null;
  } catch {
    return null;
  }
}

/** DisplayHeight of the EDT chain behind `table.field`, or undefined when nothing in it states one. */
export async function fieldDisplayHeight(
  symbolIndex: any,
  table: string,
  field: string,
): Promise<number | undefined> {
  const db = symbolIndex?.getReadDb?.();
  if (!db) return undefined;
  let edt = fieldEdtName(db, table, field);
  const seen = new Set<string>();
  for (let hop = 0; edt && hop < MAX_EDT_HOPS && !seen.has(edt.toLowerCase()); hop++) {
    seen.add(edt.toLowerCase());
    const xml = await findBaseObjectXml('edt', edt, symbolIndex).catch(() => null);
    if (!xml) return undefined;
    const height = xml.match(/<DisplayHeight>\s*(\d+)\s*<\/DisplayHeight>/)?.[1];
    if (height !== undefined) return Number(height);
    edt = xml.match(/<Extends>\s*([^<\s]+)\s*<\/Extends>/)?.[1] ?? null;
  }
  return undefined;
}

const CONTROL_ELEMENTS = new Set(['AxFormControl', 'FormControl']);
const ITYPE = /i:type="([^"]+)"/;

/** A control's i:type, e.g. "AxFormGridControl". */
const typeOf = (xml: string, n: XmlNode): string => ITYPE.exec(xml.slice(n.start, n.openEnd))?.[1] ?? '';
const nameOf = (xml: string, n: XmlNode): string => {
  const name = firstChild(n, 'Name');
  return name ? textValueOf(xml, name) : '';
};

/** Every control element of the document, each with the chain of controls around it (outermost first). */
function controlsWithAncestors(xml: string): Array<{ node: XmlNode; ancestors: XmlNode[] }> {
  const root = parseNodes(xml);
  const out: Array<{ node: XmlNode; ancestors: XmlNode[] }> = [];
  const walk = (n: XmlNode, ancestors: XmlNode[]): void => {
    const isControl = CONTROL_ELEMENTS.has(n.name);
    if (isControl) out.push({ node: n, ancestors });
    for (const c of n.children) walk(c, isControl ? [...ancestors, n] : ancestors);
  };
  if (root) walk(root, []);
  return out;
}

const isGrid = (xml: string, n: XmlNode): boolean => typeOf(xml, n) === 'AxFormGridControl';

/** True when the named control is a Grid or sits inside one, in this document. */
export function isInsideGrid(xml: string, controlName: string): boolean {
  const want = controlName.toLowerCase();
  return controlsWithAncestors(xml).some(
    ({ node, ancestors }) => nameOf(xml, node).toLowerCase() === want && [node, ...ancestors].some(a => isGrid(xml, a)),
  );
}

/** The data source and field a control is bound to, when it is a String control. */
function stringBinding(xml: string, n: XmlNode): { dataSource: string; dataField: string } | undefined {
  if (typeOf(xml, n) !== 'AxFormStringControl') return undefined;
  const ds = firstChild(n, 'DataSource');
  const field = firstChild(n, 'DataField');
  if (!ds || !field) return undefined;
  return { dataSource: textValueOf(xml, ds), dataField: textValueOf(xml, field) };
}

/** The table a form data source (of this document or its base form) is bound to; the name by default. */
function dataSourceTable(xml: string, dataSource: string): string {
  const m = new RegExp(`<AxFormDataSource\\b[^>]*>\\s*<Name>${dataSource.replace(/[^A-Za-z0-9_]/g, '')}</Name>\\s*<Table>([^<]+)</Table>`).exec(xml);
  return m?.[1] ?? dataSource;
}

/**
 * The <Parent> of the extension envelope (AxFormExtensionControl) whose FormControl is named `controlName`:
 * the envelope is <Name>, <FormControl>, <Parent>, so the parent comes AFTER the control it places.
 */
function envelopeParent(xml: string, controlName: string): string | undefined {
  const root = parseNodes(xml);
  if (!root) return undefined;
  const want = controlName.toLowerCase();
  let found: string | undefined;
  const walk = (n: XmlNode): void => {
    if (found !== undefined) return;
    if (n.name === 'AxFormExtensionControl') {
      const control = firstChild(n, 'FormControl');
      const name = control ? firstChild(control, 'Name') : undefined;
      const parent = firstChild(n, 'Parent');
      if (name && parent && textValueOf(xml, name).toLowerCase() === want) {
        found = textValueOf(xml, parent).trim() || undefined;
        return;
      }
    }
    n.children.forEach(walk);
  };
  walk(root);
  return found;
}

const FIX_NOTE =(names: string[]): string =>
  `a String column on an EDT with DisplayHeight above 1 renders multi-line and makes every grid row tall; ` +
  `DisplayHeight=1 and DisplayHeightMode=Fixed were set on ${names.join(', ')}.`;

/**
 * Scaffold: set DisplayHeight=1 / DisplayHeightMode=Fixed on every String column inside a grid whose EDT
 * states a DisplayHeight above 1. Returns the form XML and the names of the controls changed.
 */
export async function fitScaffoldGridColumns(
  xml: string,
  symbolIndex: any,
): Promise<{ xml: string; fixed: string[]; note: string }> {
  const targets: Array<{ name: string; table: string; field: string }> = [];
  for (const { node, ancestors } of controlsWithAncestors(xml)) {
    if (!ancestors.some(a => isGrid(xml, a))) continue;
    const binding = stringBinding(xml, node);
    if (binding) targets.push({ name: nameOf(xml, node), table: dataSourceTable(xml, binding.dataSource), field: binding.dataField });
  }
  let result = xml;
  const fixed: string[] = [];
  for (const t of targets) {
    const height = await fieldDisplayHeight(symbolIndex, t.table, t.field);
    if (!height || height <= 1) continue;
    const a = upsertFormControlProperty(result, t.name, 'DisplayHeight', '1');
    if (!a || !a.ok) continue;
    const b = upsertFormControlProperty(a.xml, t.name, 'DisplayHeightMode', 'Fixed');
    if (!b || !b.ok) continue;
    result = b.xml;
    fixed.push(t.name);
  }
  return { xml: result, fixed, note: fixed.length ? FIX_NOTE(fixed) : '' };
}

/**
 * add-control: after the control was written, do the same for it when its parent is (or is inside) a
 * Grid. The parent is looked up in the file written and, for an extension, in the base form.
 * Returns the sentence for the result text, or '' when nothing was changed.
 */
export async function fitAddedGridColumn(
  filePath: string,
  spec: { controlName: string; parentControl: string; controlType: string; dataSource?: string; dataField?: string; baseFormName: string },
  symbolIndex: any,
): Promise<string> {
  try {
    if (spec.controlType !== 'String' || !spec.dataSource || !spec.dataField) return '';
    const baseXml = await findBaseFormXml(spec.baseFormName, symbolIndex);
    const written = (await fs.readFile(filePath, 'utf-8')).replace(/^﻿/, '');
    // The data source name is not always the table's: resolve it in the written file, then the base form.
    let table = dataSourceTable(written, spec.dataSource);
    if (table === spec.dataSource && baseXml) table = dataSourceTable(baseXml, spec.dataSource);
    const height = await fieldDisplayHeight(symbolIndex, table, spec.dataField);
    if (!height || height <= 1) return '';
    // Follow the parent chain: an extension's own group can sit, through its envelope <Parent>, in a base grid.
    let inGrid = isInsideGrid(written, spec.controlName);
    let parent: string | undefined = spec.parentControl;
    for (let hop = 0; !inGrid && parent && hop < 8; hop++) {
      inGrid = isInsideGrid(written, parent) || (!!baseXml && isInsideGrid(baseXml, parent));
      if (inGrid) break;
      parent = envelopeParent(written, parent);
    }
    if (!inGrid) return '';
    return await withFileLock(filePath, async () => {
      const content = (await fs.readFile(filePath, 'utf-8')).replace(/^﻿/, '');
      const a = upsertFormControlProperty(content, spec.controlName, 'DisplayHeight', '1');
      if (!a || !a.ok) return '';
      const b = upsertFormControlProperty(a.xml, spec.controlName, 'DisplayHeightMode', 'Fixed');
      if (!b || !b.ok) return '';
      await writeFileAtomic(filePath, normalizeD365Xml(b.xml));
      return `\n\n> ℹ️ ${spec.controlName}: ${FIX_NOTE([spec.controlName])}`;
    });
  } catch {
    return '';
  }
}

/** {@link fitAddedGridColumn} for the arguments of an add-control call. */
export function fitAddedGridColumnFor(
  filePath: string,
  args: { controlName: string; parentControl: string; controlDataSource?: string; controlDataField?: string; baseFormName?: string },
  controlType: string,
  objectName: string,
  symbolIndex: any,
): Promise<string> {
  return fitAddedGridColumn(filePath, {
    controlName: args.controlName, parentControl: args.parentControl, controlType,
    dataSource: args.controlDataSource, dataField: args.controlDataField,
    baseFormName: args.baseFormName || objectName.split('.')[0],
  }, symbolIndex);
}
