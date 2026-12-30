/**
 * What a report uses and the cross-reference database does not record: the table fields and
 * table methods behind its data set fields, the enums it converts to a name or label and the
 * reports it opens. Labels in expressions are read here too, for label_uses (labelUses.ts).
 *
 * The database does record the data source as a whole (table, query, data provider class,
 * enum) and a caption or prompt that is only a label, so those are left out here.
 *
 * A design is either plain AxReport elements (`<Caption>`) or an RDL document stored as
 * escaped text (`&lt;Value&gt;`), so both forms of a tag are read.
 */

export interface ReportReference {
  kind: 'field' | 'method' | 'enum' | 'report';
  /** "CustTrans.AmountCur", "InventTable.itemName", "NoYes", "CustInvoice" */
  target: string;
  /** "DataSet.Field" for a data set field, else the element that holds it: Value, Hidden, … */
  place: string;
  /** Uses in the design. Null when several data sets have a field of this name. */
  uses: number | null;
}

const LABEL_IN_EXPRESSION = /Labels!(@(?:[A-Za-z]\w*:)?\w+)/gi;
const OPENING_TAG = /(?:&lt;|<)([A-Za-z][\w:.]*)(?:\s(?:(?!&gt;)[^<>])*)?(?:&gt;|>)/g;
/** Expressions are short; the element that holds one opens at most this far before it. */
const LOOK_BACK = 4000;

const DATA_SET = /<AxReportDataSet\b[^>]*>\s*<Name>([^<]*)<\/Name>([\s\S]*?)<\/AxReportDataSet>/g;
const DATA_SET_FIELD = /<AxReportDataSetField\b[^>]*>([\s\S]*?)<\/AxReportDataSetField>/g;
/**
 * "CustTrans.1.AmountCur", "Table.1.method()", "Table.1.Dimension[2]",
 * "Table.1.LedgerDimension.CostCenter", "Table.1.Status:NAME(NoYes)"
 */
const ALIAS = /^(\w+)\.\d+\.(\w+)(\(\))?(?:\[\d*\])?(?:\.[\w-]+)?(?::\w+\((\w*)\))?$/;
const FIELD_IN_DESIGN = /Fields!(\w+)/gi;

/** `<Drillthrough><ReportName>CustInvoice.Report</ReportName>` and the same in a Subreport. */
const OPENS_REPORT = /^(?:Drillthrough|Subreport)$/;
const OPENED_REPORT = /(?:&lt;|<)ReportName(?:&gt;|>)\s*(\w+)/g;

export function reportReferences(xml: string): ReportReference[] {
  return [...dataSetReferences(xml), ...openedReports(xml)];
}

function dataSetReferences(xml: string): ReportReference[] {
  const fields: Array<{ name: string; place: string; alias: RegExpExecArray }> = [];
  const dataSetsWith = new Map<string, number>();
  for (const [, dataSet, body] of xml.matchAll(DATA_SET)) {
    for (const [, field] of body.matchAll(DATA_SET_FIELD)) {
      const name = /<Name>([^<]*)<\/Name>/.exec(field)?.[1] ?? '';
      const key = name.toLowerCase();
      dataSetsWith.set(key, (dataSetsWith.get(key) ?? 0) + 1);
      const alias = ALIAS.exec(/<Alias>([^<]*)<\/Alias>/.exec(field)?.[1] ?? '');
      if (alias) fields.push({ name: key, place: `${dataSet}.${name}`, alias });
    }
  }

  const inDesign = new Map<string, number>();
  for (const [, name] of xml.matchAll(FIELD_IN_DESIGN)) {
    inDesign.set(name.toLowerCase(), (inDesign.get(name.toLowerCase()) ?? 0) + 1);
  }

  return fields.flatMap(({ name, place, alias }) => {
    const [, table, member, isMethod, enumName] = alias;
    const count = inDesign.get(name) ?? 0;
    // Fields!Name does not say which data set it means.
    const uses = count > 0 && dataSetsWith.get(name) !== 1 ? null : count;
    const found: ReportReference[] = [
      { kind: isMethod ? 'method' : 'field', target: `${table}.${member}`, place, uses },
    ];
    if (enumName) found.push({ kind: 'enum', target: enumName, place, uses });
    return found;
  });
}

/** The labels in the expressions of a report design, per element. */
export function reportLabelExpressions(xml: string): Array<{ target: string; place: string; uses: number }> {
  return counted(
    [...xml.matchAll(LABEL_IN_EXPRESSION)].map(match => {
      const before = xml.slice(Math.max(0, match.index - LOOK_BACK), match.index);
      const place = [...before.matchAll(OPENING_TAG)].at(-1)?.[1] ?? 'expression';
      return { target: match[1], place };
    }),
  );
}

function openedReports(xml: string): ReportReference[] {
  return counted(
    [...xml.matchAll(OPENED_REPORT)].map(match => {
      const before = xml.slice(Math.max(0, match.index - LOOK_BACK), match.index);
      const place = [...before.matchAll(OPENING_TAG)]
        .map(tag => tag[1])
        .filter(tag => OPENS_REPORT.test(tag))
        .at(-1);
      return { kind: 'report' as const, target: match[1], place: place ?? 'ReportName' };
    }),
  );
}

/** One reference per target and place, with the number of uses. */
function counted<T extends { target: string; place: string }>(uses: T[]): Array<T & { uses: number }> {
  const found = new Map<string, T & { uses: number }>();
  for (const use of uses) {
    const key = `${use.target.toLowerCase()} ${use.place}`;
    const known = found.get(key);
    if (known) known.uses++;
    else found.set(key, { ...use, uses: 1 });
  }
  return [...found.values()];
}
