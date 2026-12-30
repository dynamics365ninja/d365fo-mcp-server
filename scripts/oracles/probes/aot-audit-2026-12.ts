/**
 * Probe batch — facts behind the knowledge and rule fixes of the 2026-12-30 AOT audit.
 * Run: npm run oracle:probe -- --file scripts/oracles/probes/aot-audit-2026-12.ts
 */
import type { Probe } from '../xppcProbe.js';

const select = (id: string, hints: string, expect: Probe['expect']): Probe => ({
  id, question: `select ${hints}`, expect,
  body: `CustGroup g; select ${hints} g where g.CustGroup == '10';`,
});

const probes: Probe[] = [
  // ── Lock hints ────────────────────────────────────────────────────────────
  select('ForUpdateOptimistic', 'forupdate optimisticlock', 'fails'),
  select('ForUpdatePessimistic', 'forupdate pessimisticlock', 'fails'),
  select('ForUpdateRepeatable', 'forupdate repeatableread', 'fails'),
  select('PessimisticRepeatable', 'pessimisticlock repeatableread', 'fails'),
  select('PessimisticFirstonly', 'pessimisticlock firstonly', 'compiles'),
  // ── Abstract methods ──────────────────────────────────────────────────────
  { id: 'AbstractSemicolon', question: 'abstract method ended with ;', parseLevel: true, expect: 'fails',
    declaration: 'public abstract class ConProbeAbstractSemicolon',
    methods: ['    public abstract void process(int _i);'] },
  { id: 'AbstractBody', question: 'abstract method with an empty body', expect: 'compiles',
    declaration: 'public abstract class ConProbeAbstractBody',
    methods: ['    public abstract void process(int _i)\n    {\n    }'] },
  { id: 'AbstractInConcrete', question: 'abstract method in a class that is not abstract', expect: 'fails',
    methods: ['    public abstract void process(int _i)\n    {\n    }'] },
  { id: 'DelegateSemicolon', question: 'delegate ended with ;', parseLevel: true, expect: 'fails',
    methods: ['    delegate void moved(int _i);'] },
  // ── The feature class pattern: the CLR namespace also has a FeatureStateProvider ──
  { id: 'FeatureUsing', question: 'FeatureStateProvider with the FeatureExposure namespace imported', expect: 'fails',
    declaration: 'using Microsoft.Dynamics.ApplicationPlatform.FeatureExposure;\npublic class ConProbeFeatureUsing',
    methods: ['    public static boolean on(IFeatureMetadata _f)\n    {\n        return FeatureStateProvider::isFeatureEnabled(_f);\n    }'] },
  { id: 'FeatureQualified', question: 'the same call qualified with Dynamics.AX.Application', expect: 'compiles',
    declaration: 'using Microsoft.Dynamics.ApplicationPlatform.FeatureExposure;\npublic class ConProbeFeatureQualified',
    methods: ['    public static boolean on(IFeatureMetadata _f)\n    {\n        return Dynamics.AX.Application.FeatureStateProvider::isFeatureEnabled(_f);\n    }'] },
  // ── client / server modifiers on this compiler ────────────────────────────
  { id: 'ServerModifier', question: 'server on a method (a warning before 10.0.50)', expect: 'fails',
    methods: ['    public static server void run()\n    {\n    }'] },
  { id: 'TransientRetry', question: 'the shipped transient connection retry with throw;', expect: 'compiles',
    body: 'CustGroup g; try { select firstonly g; } catch (Exception::TransientSqlConnectionError) { if (SysTransientSqlConnectionErrorHandler::retryTransientSqlConnectionError()) { retry; } throw; }' },
  { id: 'MergeDimensions', question: 'the dimension facade calls the knowledge names', expect: 'compiles',
    body: 'DimensionDefault d = LedgerDimensionDefaultFacade::serviceMergeDefaultDimensions(1, 2); d = LedgerDimensionDefaultFacade::serviceReplaceAttributeValue(d, 2, 3); LedgerDimensionAccount l = LedgerDimensionFacade::serviceCreateLedgerDimension(1, d); str s = LedgerDimensionFacade::getDisplayValueForLedgerDimension(l); MainAccount m = LedgerDimensionFacade::getMainAccountFromLedgerDimension(l); d = LedgerDimensionFacade::getDefaultDimensionFromLedgerDimension(l); s = DimensionAttributeValueSetStorage::find(d).getDisplayValueByDimensionAttribute(3);' },
  // ── update_recordset with aggregates ───────────────────────────────────────
  { id: 'UpdateGroupBy', question: 'group by in update_recordset', expect: 'fails',
    body: 'CustTable c; CustTrans t; update_recordset c setting CreditMax = t.AmountMST join sum(AmountMST) from t group by AccountNum where t.AccountNum == c.AccountNum;' },
  { id: 'UpdateAggregateJoin', question: 'an aggregate of a join in a setting (BP finding only)', expect: 'compiles',
    body: 'CustTable c; CustTrans t; update_recordset c setting CreditMax = t.AmountMST join sum(AmountMST) from t where t.AccountNum == c.AccountNum;' },
  { id: 'UpdateAggregateInSetting', question: 'sum() written in the setting itself', expect: 'fails',
    body: 'CustTable c; CustTrans t; update_recordset c setting CreditMax = sum(t.AmountMST) join t where t.AccountNum == c.AccountNum;' },
  // ── OpenXML ───────────────────────────────────────────────────────────────
  { id: 'OpenXmlRead', question: 'read a sheet with the OpenXML SDK', expect: 'compiles',
    declaration: 'using DocumentFormat.OpenXml;\nusing DocumentFormat.OpenXml.Packaging;\nusing DocumentFormat.OpenXml.Spreadsheet;\npublic class ConProbeOpenXmlRead',
    methods: [`    public void readExcel(System.IO.Stream _stream)
    {
        using (SpreadsheetDocument doc = SpreadsheetDocument::Open(_stream, false))
        {
            System.Collections.IEnumerator parts = doc.WorkbookPart.WorksheetParts.GetEnumerator();
            if (!parts.MoveNext())
            {
                return;
            }
            WorksheetPart sheet = parts.get_Current() as WorksheetPart;
            OpenXmlReader reader = OpenXmlReader::Create(sheet);
            while (reader.Read())
            {
                if (reader.LocalName == 'c' && reader.IsStartElement)
                {
                    Cell cell = reader.LoadCurrentElement() as Cell;
                    str raw = cell.CellReference.Value;
                }
            }
        }
    }`] },
  { id: 'ExcelPackageRead', question: 'read a sheet with EPPlus', expect: 'compiles',
    declaration: 'using OfficeOpenXml;\npublic class ConProbeExcelPackageRead',
    methods: [`    public void readExcel(System.IO.Stream _stream)
    {
        using (ExcelPackage package = new ExcelPackage(_stream))
        {
            ExcelWorksheet sheet = package.get_Workbook().get_Worksheets().get_Item(1);
            int lastRow = sheet.get_Dimension().get_End().get_Row();
            for (int row = 2; row <= lastRow; row++)
            {
                str itemId = sheet.get_Cells().get_Item(row, 1).get_Text();
            }
        }
    }`] },
];

export default probes;
