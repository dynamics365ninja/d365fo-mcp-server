/**
 * The DataMethod of a form control, checked the way a full xppc build checks it.
 *
 * A display or edit method a table EXTENSION CLASS adds
 * (`[ExtensionOf(tableStr(CustTable))] final class ContosoCustTable_Extension`) is not a method of
 * the table: a control binds it as `<DataMethod>ContosoCustTable_Extension.contosoName</DataMethod>`.
 * Written bare (`<DataMethod>contosoName</DataMethod>`) the incremental build that recompiles only
 * the changed objects passes, and the pipeline's full build fails with "The data method
 * 'contosoName' was not found on the data source 'CustTable' or its base table/view." — after the
 * change has left the developer's machine.
 *
 * This module is the rule, over an offset tree of the form XML: it finds every control with a
 * DataMethod, works out the table of its data source, and asks a lookup (index-backed in
 * formDataMethodGate.ts, a fake in the tests) where the method lives. It can rewrite a bare name
 * to `<ExtensionClass>.<method>` in place, leaving every other byte of the file as it was.
 */
import { parseNodes, firstChild, textValueOf, type XmlNode } from '../../utils/xmlNodeTree.js';

export interface DataMethodLookup {
  /** The table (or view) a data source of this form — or of the base form of an extension — is bound to. */
  dataSourceTable(dataSource: string): Promise<string | undefined>;
  /** Whether the data source itself declares the method (a display method written on the form's data source). */
  dataSourceDeclares(dataSource: string, method: string): Promise<boolean>;
  /**
   * Whether the table, a table it extends, or a map it is mapped to declares the method.
   * undefined when the table is not known at all — no verdict is given then.
   */
  tableDeclares(table: string, method: string): Promise<boolean | undefined>;
  /** The classes `[ExtensionOf(tableStr(<table>))]` that declare the method. */
  extensionClassesDeclaring(table: string, method: string): Promise<string[]>;
  /** Whether the class is `[ExtensionOf(tableStr(<table>))]`; undefined when the class is unknown. */
  classExtendsTable(className: string, table: string): Promise<boolean | undefined>;
  /** Whether the class declares the method. */
  classDeclares(className: string, method: string): Promise<boolean>;
  /**
   * Whether the class is [ExtensionOf(formStr(<Form>))] or [ExtensionOf(formDataSourceStr(<Form>, …))] of
   * this form: shipped forms bind their methods as Class.method too (VendEditInvoicePSN_Extension.PSNVendorName).
   */
  classExtendsForm?(className: string): Promise<boolean>;
}

export type DataMethodVerdict =
  /** Bare, and on the table / data source: nothing to do. */
  | 'ok'
  /** Bare, but only an extension class declares it: rewrite to Class.method. */
  | 'qualify'
  /** Bare, and several extension classes declare it: the caller must choose. */
  | 'ambiguous'
  /** Declared nowhere (bare), or not declared by the class named. */
  | 'missing'
  /** Class.method where the class does not extend the data source's table. */
  | 'wrong-class';

export interface DataMethodFinding {
  control: string;
  dataSource: string;
  table: string;
  dataMethod: string;
  verdict: DataMethodVerdict;
  /** The value to write instead (qualify, or wrong-class with one class that fits). */
  suggestion?: string;
  /** The extension classes that declare the method. */
  classes?: string[];
  message: string;
  /** Offsets of the DataMethod element's text, for an in-place rewrite. */
  textStart: number;
  textEnd: number;
}

export const isDataMethodError = (f: DataMethodFinding) => f.verdict !== 'ok' && f.verdict !== 'qualify';

/** Elements a form control is written as: AxFormControl in a form, FormControl inside an extension's envelope. */
const CONTROL_ELEMENTS = new Set(['AxFormControl', 'FormControl']);

interface ControlRef { node: XmlNode; dataMethod: XmlNode; ancestors: XmlNode[] }

function collectControls(root: XmlNode): ControlRef[] {
  const out: ControlRef[] = [];
  const walk = (n: XmlNode, ancestors: XmlNode[]) => {
    if (CONTROL_ELEMENTS.has(n.name)) {
      const dm = firstChild(n, 'DataMethod');
      if (dm && !dm.selfClosing) out.push({ node: n, dataMethod: dm, ancestors });
    }
    const next = CONTROL_ELEMENTS.has(n.name) ? [...ancestors, n] : ancestors;
    for (const c of n.children) walk(c, next);
  };
  walk(root, []);
  return out;
}

/** The control's data source: its own, else the nearest container's (controls inherit it). */
function dataSourceOf(xml: string, ref: ControlRef): string | undefined {
  for (const n of [ref.node, ...[...ref.ancestors].reverse()]) {
    const ds = firstChild(n, 'DataSource');
    const value = ds ? textValueOf(xml, ds) : '';
    if (value) return value;
  }
  return undefined;
}

const eq = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/**
 * Display methods every record has from the kernel (xRecord), so no table in the index declares them.
 * A census of all 19,045 control DataMethods of the shipped forms and form extensions found these two
 * (161 controls, the HeaderTitle of the details patterns) and no other kernel method.
 */
const KERNEL_RECORD_METHODS = new Set(['titlefields', 'parenttitlefields']);

/** Check every control DataMethod of a form or form-extension document. Unparseable XML gives no findings. */
export async function checkFormDataMethods(xml: string, lookup: DataMethodLookup): Promise<DataMethodFinding[]> {
  const root = parseNodes(xml);
  if (!root) return [];
  const findings: DataMethodFinding[] = [];
  for (const ref of collectControls(root)) {
    const dataMethod = textValueOf(xml, ref.dataMethod);
    // A static display method (Table::method) or a form-level method (no data source) is not bound to a table.
    if (!dataMethod || dataMethod.includes('::')) continue;
    const dataSource = dataSourceOf(xml, ref);
    if (!dataSource) continue;
    const nameNode = firstChild(ref.node, 'Name');
    const control = nameNode ? textValueOf(xml, nameNode) : '(unnamed control)';
    const table = await lookup.dataSourceTable(dataSource);
    if (!table) continue;
    const base = { control, dataSource, table, dataMethod, textStart: ref.dataMethod.openEnd, textEnd: ref.dataMethod.closeStart };
    const finding = await judge(base, lookup);
    if (finding) findings.push(finding);
  }
  return findings;
}

type Base = Omit<DataMethodFinding, 'verdict' | 'message'>;

async function judge(base: Base, lookup: DataMethodLookup): Promise<DataMethodFinding | undefined> {
  const { control, dataSource, table, dataMethod } = base;
  const where = `control '${control}' (data source '${dataSource}', table ${table})`;
  const dot = dataMethod.lastIndexOf('.');
  if (dot > 0) {
    const className = dataMethod.slice(0, dot);
    const method = dataMethod.slice(dot + 1);
    // Table.method is the table's own method spelled out.
    if (eq(className, table)) {
      return (await lookup.tableDeclares(table, method)) === false
        ? { ...base, verdict: 'missing', message: `DataMethod '${dataMethod}' on ${where}: ${table} declares no method '${method}'.` }
        : undefined;
    }
    const extendsTable = await lookup.classExtendsTable(className, table);
    // A class the index does not know (not yet indexed, or another model's): no verdict.
    if (extendsTable === undefined) return undefined;
    if (!extendsTable && (await lookup.classExtendsForm?.(className))) {
      return (await lookup.classDeclares(className, method))
        ? undefined
        : { ...base, verdict: 'missing', message: `DataMethod '${dataMethod}' on ${where}: ${className} declares no method '${method}'.` };
    }
    if (!extendsTable) {
      const classes = await lookup.extensionClassesDeclaring(table, method);
      const onTable = await lookup.tableDeclares(table, method);
      const suggestion = onTable ? method : classes.length === 1 ? `${classes[0]}.${method}` : undefined;
      return {
        ...base, verdict: 'wrong-class', ...(suggestion ? { suggestion } : {}), ...(classes.length ? { classes } : {}),
        message: `DataMethod '${dataMethod}' on ${where}: ${className} is not [ExtensionOf(tableStr(${table}))], ` +
          `so xppc will not find the method on the data source.` +
          (suggestion ? ` Use '${suggestion}'.` : classes.length > 1 ? ` These extension classes of ${table} declare '${method}': ${classes.join(', ')}.` : ''),
      };
    }
    if (!(await lookup.classDeclares(className, method))) {
      return { ...base, verdict: 'missing', message: `DataMethod '${dataMethod}' on ${where}: ${className} declares no method '${method}'.` };
    }
    return undefined;
  }

  if (KERNEL_RECORD_METHODS.has(dataMethod.toLowerCase())) return undefined;
  if (await lookup.dataSourceDeclares(dataSource, dataMethod)) return undefined;
  const onTable = await lookup.tableDeclares(table, dataMethod);
  if (onTable === undefined || onTable) return undefined;
  const classes = await lookup.extensionClassesDeclaring(table, dataMethod);
  if (classes.length === 1) {
    const suggestion = `${classes[0]}.${dataMethod}`;
    return {
      ...base, verdict: 'qualify', suggestion, classes,
      message: `DataMethod '${dataMethod}' on ${where} is declared by the table extension class ${classes[0]}, not by ${table}: ` +
        `written as '${suggestion}', the form xppc requires (a bare name passes an incremental build and fails the pipeline's full build).`,
    };
  }
  if (classes.length > 1) {
    return {
      ...base, verdict: 'ambiguous', classes,
      message: `DataMethod '${dataMethod}' on ${where}: several extension classes of ${table} declare it (${classes.join(', ')}). ` +
        `Write <ExtensionClass>.${dataMethod} with the one meant.`,
    };
  }
  return {
    ...base, verdict: 'missing',
    message: `DataMethod '${dataMethod}' on ${where}: no display/edit method '${dataMethod}' on ${table}, its base tables or maps, ` +
      `or any [ExtensionOf(tableStr(${table}))] class. xppc fails with "The data method '${dataMethod}' was not found on the data source".`,
  };
}

/** Every control DataMethod of the document, without judging it. */
export function listFormDataMethods(xml: string): Array<{ control: string; dataMethod: string }> {
  const root = parseNodes(xml);
  if (!root) return [];
  return collectControls(root).map(ref => {
    const nameNode = firstChild(ref.node, 'Name');
    return { control: nameNode ? textValueOf(xml, nameNode) : '(unnamed control)', dataMethod: textValueOf(xml, ref.dataMethod) };
  });
}

/** Rewrite every 'qualify' finding in place. Offsets come from the same XML, so findings must be from it. */
export function applyDataMethodFixes(xml: string, findings: DataMethodFinding[]): string {
  let out = xml;
  for (const f of [...findings].filter(f => f.verdict === 'qualify' && f.suggestion).sort((a, b) => b.textStart - a.textStart)) {
    out = out.slice(0, f.textStart) + f.suggestion + out.slice(f.textEnd);
  }
  return out;
}
