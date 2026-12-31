/**
 * Generate Smart Report Tool
 * AI-driven SSRS report generation using indexed metadata patterns.
 *
 * Generates up to 7+ D365FO objects in a single call:
 *   1. TmpTable(s) (AxTable, TableType=TempDB) — holds report rows; extras for additionalDatasets
 *   2. Contract class (DataContractAttribute) — dialog parameters, optional validate()
 *   3. DP class (SrsReportDataProviderBase/PreProcessTempDB) — fills TmpTable, query-based or manual
 *   4. Controller class (SrsReportRunController/SrsPrintMgmtController) — optional
 *   5. Output menu item (AxMenuItemOutput) — generated together with Controller
 *   6. Report (AxReport + RDL) — multi-dataset, page header, optional GroupedWithTotals tablix
 *
 * Architecture follows generate_smart_table / generate_smart_form patterns:
 *   - Exported Tool definition + async handler
 *   - Symbol index queries for EDT resolution, copyFrom, patterns
 *   - Dual-path output: Azure/Linux returns XML/source text; Windows writes + adds to project
 *
 * References:
 *   - "Microsoft Dynamics AX 2012 Reporting Cookbook" (chapters 2–4)
 *   - D365FO SSRS best practices: Contract–DP–Controller trio
 *   - XmlTemplateGenerator.generateAxReportXml() for AxReport XML skeleton
 */

import { Tool } from '@modelcontextprotocol/sdk/types.js';
import { XppSymbolIndex } from '../../metadata/symbolIndex.js';
import { SmartXmlBuilder, TableFieldSpec } from '../../utils/smartXmlBuilder.js';
import { XmlTemplateGenerator } from '../xml/xmlTemplateGenerator.js';
import {
  resolveBestEdt,
  suggestEdtFromFieldName as heuristicEdtFromFieldName,
  resolveEdtBaseType as sharedResolveEdtBaseType,
  heuristicEdtBaseType,
  bridgeEdtBaseType,
} from './generateSmartTable.js';
import type { BridgeClient } from '../../bridge/bridgeClient.js';
import { ProjectFileManager } from '../../workspace/projectFile.js';
import path from 'path';
import fs from 'fs';
import { getConfigManager } from '../../utils/configManager.js';
import { defaultPackagesRoot, describePackagesRootScan } from '../../utils/packagesRoot.js';
import { resolveObjectPrefix, applyObjectPrefix, getObjectSuffix, applyObjectSuffix } from '../../utils/modelClassifier.js';
import { extractModelFromProject, findProjectInSolution } from '../../utils/projectUtils.js';
import { normalizeD365Xml } from '../../utils/d365XmlNormalizer.js';
import { canonicalSymbolName, lookupSymbolNocase } from '../../utils/symbolLookup.js';
import { scaffoldWriteRefusalResult } from '../write/writeAnchorGuard.js';
import { upsertWrittenFileIntoIndex } from '../write/inlineIndexUpsert.js';
import { recordCreatedArtifact } from '../../workspace/createdArtifactLedger.js';
import { reconcileTableCreateProperties } from '../xml/createTablePropertyHonesty.js';
import { fieldEdtNames, resolveEdtRelations } from '../xml/edtRelationResolver.js';
import { applyMenuItemBpDefaults } from '../xml/menuItemBpDefaults.js';
import { menuItemKindOf } from '../../utils/bpCreateDefaults.js';

interface ReportFieldSpec {
  /** Field name on the TmpTable (e.g. "ItemId", "Amount") */
  name: string;
  /** EDT to use (auto-suggested from name when omitted) */
  edt?: string;
  /** .NET data type for RDL (auto-resolved from EDT when omitted) */
  dataType?: string;
  /** Label ref for column caption (e.g. "@SYS12345") */
  label?: string;
}

interface ContractParamSpec {
  /** Parameter name (becomes parm method on Contract class) */
  name: string;
  /** X++ type — EDT name or primitive (e.g. "CustAccount", "TransDate", "str") */
  type?: string;
  /** Label for dialog prompt */
  label?: string;
  /** Default value expression (X++ literal, e.g. `DateTimeUtil::getSystemDateTime()`) */
  defaultValue?: string;
  /** Whether this parameter is mandatory (generates validation in Contract) */
  mandatory?: boolean;
}

interface GenerateSmartReportArgs {
  /** Base report name (prefix applied automatically from model) */
  name: string;
  /** Human-readable caption / label for the report (used in RDL title + menu item) */
  caption?: string;
  /** Comma-separated field hints for the TmpTable (like fieldsHint in generate_smart_table) */
  fieldsHint?: string;
  /** Structured field specs (takes priority over fieldsHint when both provided) */
  fields?: ReportFieldSpec[];
  /** Contract class dialog parameters */
  contractParams?: ContractParamSpec[];
  /** Whether to generate a Controller class (default: true) */
  generateController?: boolean;
  /** RDL design style: SimpleList (default), GroupedWithTotals */
  designStyle?: string;
  /** Copy structure from an existing report (reads fields from its DP's TmpTable) */
  copyFrom?: string;
  /** AOT query name — when provided, DP uses query-based processReport() via this.parmQuery() */
  aotQuery?: string;
  /** Table name of the caller record (e.g. "CustTable") — generates parmArgs() pre-fill in Controller prePromptModifyContract() */
  callerTableName?: string;
  /**
   * When true, DP extends SrsReportDataProviderPreProcessTempDB instead of SrsReportDataProviderBase.
   * The TempDB variant is the one that pairs with the TempDB tmp table this scaffold always emits
   * (332 of the 370 shipped pre-processed DPs); SrsReportDataProviderPreProcess is the REGULAR-table
   * (createdTransactionId) variant. xppc accepts either base with either table type — the pairing is a
   * runtime contract, not a compile-time one (VM-verified 2026-08-30, L4-ssrs-report-preprocess).
   */
  preProcess?: boolean;
  /** Controller variant: "simple" (SrsReportRunController) or "printMgmt" (SrsPrintMgmtController) */
  controllerType?: 'simple' | 'printMgmt';
  /** When true, also emits a <Name>UIBuilder class bound on the Contract via [SysOperationContractProcessing] */
  uiBuilder?: boolean;
  /** Additional datasets — each generates an extra TmpTable (TempDB) and a get<Table>() method in the DP */
  additionalDatasets?: Array<{ name: string; fieldsHint?: string; fields?: ReportFieldSpec[] }>;
  /** Model name (auto-detected from projectPath) */
  modelName?: string;
  /** Path to .rnrproj file */
  projectPath?: string;
  /** Path to solution directory */
  solutionPath?: string;
  /** Base packages directory path */
  packagePath?: string;
}

export const generateSmartReportTool: Tool = {
  name: 'generate_smart_report',
  description:
    `🎨 AI-driven SSRS report generation — creates up to 7 D365FO objects in one call.

Generates:
1. TmpTable(s) (TempDB) — report data rows; extra tables for each additionalDatasets entry
2. Contract class — dialog parameters with optional auto-generated validate()
3. DP class (SrsReportDataProviderBase or SrsReportDataProviderPreProcessTempDB) — with query-based or manual processReport()
4. Controller class (SrsReportRunController or SrsPrintMgmtController) — optional
5. Output menu item (AxMenuItemOutput) — generated together with Controller
6. AxReport XML + RDL — multi-dataset, page header (company/title/date), optional GroupedWithTotals tablix

Strategies:
- fieldsHint: comma-separated field names → auto-suggest EDTs (a field of that name already in the target model wins), build TmpTable + report fields
- fields: structured field specs with explicit EDTs and data types
- contractParams: dialog parameters → Contract class with parm methods + validate()
- copyFrom: copy field structure from existing report's TmpTable
- designStyle: "SimpleList" (default) or "GroupedWithTotals" (row group + SUM aggregates)
- aotQuery: query-based DP using this.parmQuery() instead of manual while-select
- callerTableName: pre-fill contract from args.record() in prePromptModifyContract()
- controllerType: "simple" (default) or "printMgmt" (SrsPrintMgmtController)
- preProcess: true → DP extends SrsReportDataProviderPreProcessTempDB (data staged on the AOS before the render request; processReport() IS that step — no extra hook method exists)
- uiBuilder: true → <Name>UIBuilder class bound via [SysOperationContractProcessing]
- additionalDatasets: extra TmpTables + DP getters for multi-dataset reports

Examples:
- generate_object(mode="scaffold", objectType="report", name="InventByZones", fieldsHint="ItemId, ItemName, Qty, Zone", caption="Inventory by Zones")
- generate_object(mode="scaffold", objectType="report", name="CustBalance", fieldsHint="CustAccount, Name, Balance", contractParams=[{name:"FromDate",type:"TransDate",mandatory:true},{name:"ToDate",type:"TransDate"}])
- generate_object(mode="scaffold", objectType="report", name="SalesReport", copyFrom="SalesInvoice", designStyle="GroupedWithTotals")
- generate_object(mode="scaffold", objectType="report", name="CustOpenItems", fieldsHint="CustAccount, Amount, DueDate", callerTableName="CustTable", aotQuery="CustOpenTrans")`,
  inputSchema: {
    type: 'object',
    properties: {
      name: {
        type: 'string',
        description: 'Base report name WITHOUT model prefix (e.g. "InventByZones"). Prefix is applied automatically from the model name.',
      },
      caption: {
        type: 'string',
        description: 'Human-readable caption/title for the report (e.g. "Inventory by Zones"). Titles the RDL page header. '
          + 'Pass a label ID ("@Module:LabelId") to also label the tmp table and the output menu item — a Label property '
          + 'must hold a label ID, so prose leaves them unlabelled instead of earning a BPErrorLabelIsText.',
      },
      fieldsHint: {
        type: 'string',
        description:
          'Comma-separated field names for the TmpTable (e.g. "ItemId, ItemName, Qty, Zone"). ' +
          'EDTs are auto-suggested from names. Use this for quick generation. ' +
          'For full control, use the `fields` array parameter instead.',
      },
      fields: {
        type: 'array',
        description: 'Structured field specs. Takes priority over fieldsHint.',
        items: {
          type: 'object',
          properties: {
            name: { type: 'string', description: 'Field name' },
            edt: { type: 'string', description: 'EDT name (auto-suggested when omitted)' },
            dataType: { type: 'string', description: '.NET data type for RDL (e.g. "System.String", "System.Double")' },
            label: { type: 'string', description: 'Label ref for column caption' },
          },
          required: ['name'],
        },
      },
      contractParams: {
        type: 'array',
        description: 'Dialog parameters for the Contract class.',
        items: {
          type: 'object',
          properties: {
            name: { type: 'string', description: 'Parameter name (becomes parm method)' },
            type: { type: 'string', description: 'X++ type — EDT or primitive (e.g. "TransDate", "CustAccount")' },
            label: { type: 'string', description: 'Dialog prompt label' },
            mandatory: { type: 'boolean', description: 'Whether parameter is required' },
          },
          required: ['name'],
        },
      },
      generateController: {
        type: 'boolean',
        description: 'Whether to generate a Controller class (default: true)',
      },
      designStyle: {
        type: 'string',
        description: 'RDL design pattern: "SimpleList" (default — flat detail tablix) or "GroupedWithTotals" (row group + sum aggregates)',
      },
      copyFrom: {
        type: 'string',
        description: 'Copy field structure from an existing report name (reads fields from its DP TmpTable)',
      },
      modelName: {
        type: 'string',
        description: 'Model name (auto-detected from projectPath)',
      },
      projectPath: {
        type: 'string',
        description: 'Path to .rnrproj file',
      },
      solutionPath: {
        type: 'string',
        description: 'Path to solution directory',
      },
      packagePath: {
        type: 'string',
        description: 'Base packages directory path',
      },
      aotQuery: {
        type: 'string',
        description: 'AOT query name. When provided, the DP uses a query-based processReport() with this.parmQuery() instead of a manual while-select placeholder.',
      },
      callerTableName: {
        type: 'string',
        description: 'Table name of the caller record (e.g. "CustTable"). Generates parmArgs() pre-fill in prePromptModifyContract() that reads args.record() and maps matching fields to contract params.',
      },
      preProcess: {
        type: 'boolean',
        description: 'When true, DP extends SrsReportDataProviderPreProcessTempDB instead of SrsReportDataProviderBase — a pre-processed report stages its data on the AOS before the SSRS render request, which is how a DP escapes the ~10-minute interactive timeout. The TempDB base matches the TempDB tmp table this scaffold emits; [SRSReportParameterAttribute] stays (every shipped pre-processed DP carries it) and there is no extra hook method — processReport() is the pre-processing step.',
      },
      controllerType: {
        type: 'string',
        description: '"simple" (default — SrsReportRunController) or "printMgmt" (SrsPrintMgmtController: the abstract runPrintMgmt() is implemented for you and initPrintMgmtReportRun() constructs the PrintMgmtReportRun — replace its hierarchy/node/document-type placeholders). Only relevant when generateController=true.',
      },
      uiBuilder: {
        type: 'boolean',
        description: 'When true, also generates <Name>UIBuilder (extends SrsReportDataContractUIBuilder) and binds it on the Contract via [SysOperationContractProcessing] — for custom dialog lookups/field events.',
      },
      additionalDatasets: {
        type: 'array',
        description: 'Extra datasets. Each entry generates an additional TmpTable (TempDB) and a corresponding get<Table>() method in the DP.',
        items: {
          type: 'object',
          properties: {
            name: { type: 'string', description: 'Dataset name suffix (e.g. "Header" → MyReportHeaderTmp)' },
            fieldsHint: { type: 'string', description: 'Comma-separated field names for this extra dataset' },
            fields: {
              type: 'array',
              items: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
            },
          },
          required: ['name'],
        },
      },
    },
    required: ['name'],
  },
};

export async function handleGenerateSmartReport(
  args: GenerateSmartReportArgs,
  symbolIndex: XppSymbolIndex,
  bridge?: BridgeClient
): Promise<any> {
  const {
    name,
    caption,
    fieldsHint,
    fields: structuredFields,
    contractParams = [],
    generateController = true,
    designStyle = 'SimpleList',
    copyFrom,
    aotQuery,
    callerTableName,
    preProcess = false,
    controllerType = 'simple',
    uiBuilder = false,
    additionalDatasets = [],
    modelName,
    projectPath,
    solutionPath,
    packagePath: argPackagePath,
  } = args;

  const log = (msg: string) => console.error(`[generateSmartReport] ${msg}`);
  log(`Generating report: ${name}, fields=${fieldsHint ?? '(structured)'}, copyFrom=${copyFrom ?? 'none'}, contractParams=${contractParams.length}`);

  const configManager = getConfigManager();
  await configManager.ensureLoaded();

  const resolvedPackagePath = argPackagePath || configManager.getPackagePath();
  if (!resolvedPackagePath && process.platform === 'win32') {
    throw new Error(
      '❌ Cannot determine PackagesLocalDirectory path.\n\n' +
      `${describePackagesRootScan()}\n\n` +
      'Add "packagePath" to your .mcp.json or pass packagePath to this tool call.'
    );
  }
  const pkgPath = resolvedPackagePath || defaultPackagesRoot();

  let resolvedProjectPath = projectPath;
  let resolvedSolutionPath = solutionPath;
  if (!resolvedProjectPath && !resolvedSolutionPath) {
    resolvedProjectPath = (await configManager.getProjectPath()) || undefined;
    resolvedSolutionPath = (await configManager.getSolutionPath()) || undefined;
  }

  let resolvedModel = modelName;
  if (resolvedProjectPath) {
    const extracted = extractModelFromProject(resolvedProjectPath);
    if (extracted) resolvedModel = extracted;
  } else if (resolvedSolutionPath) {
    const proj = findProjectInSolution(resolvedSolutionPath);
    if (proj) {
      const extracted = extractModelFromProject(proj);
      if (extracted) resolvedModel = extracted;
    }
  }

  const isNonWindows = process.platform !== 'win32';

  if (!resolvedModel) {
    const configModel = configManager.getModelName();
    const autoModel = configModel ? null : (await configManager.getAutoDetectedModelName());
    resolvedModel = configModel || autoModel || process.env.D365FO_MODEL_NAME || modelName || undefined;
    if (!resolvedModel && !isNonWindows) {
      throw new Error(
        'Could not resolve model name. Provide modelName, projectPath, or solutionPath, ' +
        'or configure projectPath/solutionPath in .mcp.json or set D365FO_MODEL_NAME env var.'
      );
    }
  }

  log(`Model: ${resolvedModel ?? '(none)'}`);

  // Apply prefix
  const objectPrefix = resolvedModel ? resolveObjectPrefix(resolvedModel) : '';
  let finalName = objectPrefix ? applyObjectPrefix(name, objectPrefix, resolvedModel ?? undefined) : name;
  const objectSuffix = getObjectSuffix();
  finalName = applyObjectSuffix(finalName, objectSuffix);
  if (finalName !== name) log(`Applied naming: ${name} → ${finalName}`);

  // See generateSmartTable: the resolved model follows the ACTIVE project, the
  // write anchor does not. A report scaffold writes several objects at once, so
  // this is checked before any of them exists.
  const anchorRefusal = await scaffoldWriteRefusalResult({
    objectName: finalName,
    objectType: 'report',
    targetModel: resolvedModel,
    packagePath: pkgPath,
  });
  if (anchorRefusal) return anchorRefusal;

  // Derived object names
  const tmpTableName = `${finalName}Tmp`;
  const contractClassName = `${finalName}Contract`;
  const dpClassName = `${finalName}DP`;
  const controllerClassName = `${finalName}Controller`;
  const uiBuilderClassName = `${finalName}UIBuilder`;
  const reportCaption = caption || finalName;
  // A doc comment names the report, not the id of its label.
  const docCaption = reportCaption.startsWith('@') ? finalName : reportCaption;

  // A Label property holds a label ID or nothing: prose there is a
  // BPErrorLabelIsText, and shipped metadata omits the Label freely (39 of 200
  // sampled TempDB tables, 3 of 400 AxMenuItemOutput). The caption still titles
  // the RDL and the doc comments; `labelAdvisory` tells the caller what is missing.
  const labelRef: string | undefined = reportCaption.startsWith('@') ? reportCaption : undefined;
  const labelAdvisory: string | undefined = labelRef ? undefined :
    `⚠️ No label written: the caption ${caption ? 'is prose, not a label ID' : 'was not given'}, so the tmp `
    + `table and the output menu item carry no Label — a raw-text one fails xppbp BPErrorLabelIsText. `
    + `Find or create one with labels(action="search"/"create"), then re-run with caption="@Model:LabelId".`;

  const rdb = symbolIndex.getReadDb();

  // ONE resolved primitive per EDT, shared by every consumer: the AxTableField i:type
  // (resolveFieldType) and the dataset/RDL type (resolveRdlDataType). They used to be
  // derived independently and could disagree — an Int32 i:type over an Int64 EDT is a
  // hard "Data type mismatch" build error, while the RDL stayed System.String.
  const edtPrimitiveCache = new Map<string, string | undefined>();
  const primitiveOf = async (edt: string | undefined): Promise<string | undefined> => {
    if (!edt) return undefined;
    if (!edtPrimitiveCache.has(edt)) {
      edtPrimitiveCache.set(edt, await resolveEdtPrimitive(edt, rdb, bridge));
    }
    return edtPrimitiveCache.get(edt);
  };
  /** Cache read for the later sync passes — every EDT has been through primitiveOf by then. */
  const primitiveOfSync = (edt: string | undefined): string | undefined =>
    edt ? edtPrimitiveCache.get(edt) : undefined;

  const reportFields: ReportFieldSpec[] = [];

  // Strategy 1: copyFrom — read fields from existing report's TmpTable
  if (copyFrom) {
    log(`Copying field structure from: ${copyFrom}`);
    try {
      const db = symbolIndex.getReadDb();
      const dpSearch = db.prepare(
        `SELECT name FROM symbols WHERE type = 'class' AND name LIKE ? LIMIT 1`
      ).get(`${copyFrom}%DP`) as { name: string } | undefined;

      let srcTmpTable: string | undefined;
      if (dpSearch) {
        const tmpSearch = db.prepare(
          `SELECT name FROM symbols WHERE type = 'table' AND name LIKE ? LIMIT 1`
        ).get(`${copyFrom}%Tmp`) as { name: string } | undefined;
        srcTmpTable = tmpSearch?.name;
      }

      if (!srcTmpTable) {
        // Fallback: direct naming convention <ReportName>Tmp. Case-insensitive —
        // copyFrom is caller-supplied, so the derived name may not match the
        // canonical casing (#686).
        srcTmpTable = lookupSymbolNocase(db, `${copyFrom}Tmp`, ['table'])?.name;
      }

      if (srcTmpTable) {
        const dbFields = db.prepare(
          `SELECT name, signature FROM symbols WHERE type = 'field' AND parent_name = ? ORDER BY name`
        ).all(srcTmpTable) as Array<{ name: string; signature: string }>;

        for (const f of dbFields) {
          if (['RecId', 'RecVersion', 'DataAreaId', 'Partition', 'TableId'].includes(f.name)) continue;
          reportFields.push({
            name: f.name,
            edt: f.signature || undefined,
            dataType: resolveRdlDataType(await primitiveOf(f.signature || undefined)),
          });
        }
        log(`Copied ${reportFields.length} fields from ${srcTmpTable}`);
      } else {
        log(`⚠ Could not find TmpTable for "${copyFrom}" — falling back to fieldsHint`);
      }
    } catch (err) {
      log(`⚠ copyFrom failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // Strategy 2: structuredFields (explicit specs from the caller)
  if (structuredFields && structuredFields.length > 0 && reportFields.length === 0) {
    for (const f of structuredFields) {
      const edt = f.edt || suggestEdtFromFieldName(f.name, rdb, resolvedModel);
      reportFields.push({
        ...f,
        edt,
        dataType: f.dataType || resolveRdlDataType(await primitiveOf(edt)),
      });
    }
    log(`Using ${reportFields.length} structured fields`);
  }

  // Strategy 3: fieldsHint — parse comma-separated names, suggest EDTs
  if (fieldsHint && reportFields.length === 0) {
    const hints = fieldsHint.split(',').map(s => s.trim()).filter(Boolean);
    for (const h of hints) {
      const edt = suggestEdtFromFieldName(h, rdb, resolvedModel);
      reportFields.push({
        name: h,
        edt,
        dataType: resolveRdlDataType(await primitiveOf(edt)),
      });
    }
    log(`Parsed ${reportFields.length} fields from fieldsHint`);
  }

  // Fallback: no fields at all
  if (reportFields.length === 0) {
    return {
      content: [{
        type: 'text',
        text: [
          `❌ **CANNOT GENERATE REPORT — no fields provided!**`,
          ``,
          `Pass one of:`,
          `- \`fieldsHint="ItemId, Name, Qty, Amount"\` — comma-separated field names`,
          `- \`fields=[{name:"ItemId", edt:"ItemId"}, ...]\` — structured specs`,
          `- \`copyFrom="ExistingReport"\` — copy from another report's TmpTable`,
          ``,
          `⛔ No XML has been generated. Call \`generate_object(mode="scaffold", objectType="report")\` again with fields.`,
        ].join('\n'),
      }],
      isError: true,
    };
  }

  // Resolve additional datasets
  type ResolvedExtraDataset = {
    name: string;
    tmpTableName: string;
    fields: ReportFieldSpec[];
    tableFields: TableFieldSpec[];
  };
  const resolvedExtraDatasets: ResolvedExtraDataset[] = [];
  for (const ds of additionalDatasets as Array<{ name: string; fieldsHint?: string; fields?: ReportFieldSpec[] }>) {
    const cap = ds.name.charAt(0).toUpperCase() + ds.name.slice(1);
    const dsTmpName = `${finalName}${cap}Tmp`;
    const dsFields: ReportFieldSpec[] = [];
    if (ds.fields && ds.fields.length > 0) {
      for (const f of ds.fields) {
        const edt = f.edt || suggestEdtFromFieldName(f.name, rdb, resolvedModel);
        dsFields.push({
          ...f,
          edt,
          dataType: f.dataType || resolveRdlDataType(await primitiveOf(edt)),
        });
      }
    } else if (ds.fieldsHint) {
      const hints = ds.fieldsHint.split(',').map((s: string) => s.trim()).filter(Boolean);
      for (const h of hints) {
        const edt = suggestEdtFromFieldName(h, rdb, resolvedModel);
        dsFields.push({ name: h, edt, dataType: resolveRdlDataType(await primitiveOf(edt)) });
      }
    }
    resolvedExtraDatasets.push({
      name: ds.name,
      tmpTableName: dsTmpName,
      fields: dsFields,
      tableFields: dsFields.map((f: ReportFieldSpec) => ({
        name: f.name,
        edt: f.edt,
        type: resolveFieldType(primitiveOfSync(f.edt)),
      })),
    });
  }

  const generatedObjects: Array<{
    objectType: string;
    objectName: string;
    aotFolder: string;
    content: string;
  }> = [];

  // 1. TmpTable (AxTable with TableType=TempDB)
  const tableFields: TableFieldSpec[] = reportFields.map(f => ({
    name: f.name,
    edt: f.edt,
    type: resolveFieldType(primitiveOfSync(f.edt)),
  }));

  const builder = new SmartXmlBuilder(symbolIndex);
  const tmpTableXml = builder.buildTableXml({
    name: tmpTableName,
    label: labelRef,
    tableGroup: 'Main',
    tableType: 'TempDB',
    fields: tableFields,
    // No index: the table is a bag of rows with no natural key. A unique one on the first field
    // allowed one row per group, at run time; one on RecId is BPErrorTableNaturalKeyWithRecordID.
    // 430 of the 798 shipped TempDB *Tmp tables have none.
  });

  generatedObjects.push({
    objectType: 'table',
    objectName: tmpTableName,
    aotFolder: 'AxTable',
    content: tmpTableXml,
  });
  log(`Generated TmpTable: ${tmpTableName} (${tableFields.length} fields)`);

  // Additional TmpTables for multi-dataset reports
  for (const ds of resolvedExtraDatasets) {
    if (ds.tableFields.length === 0) {
      log(`⚠ Skipping extra dataset "${ds.name}" — no fields resolved`);
      continue;
    }
    const dsTblXml = builder.buildTableXml({
      name: ds.tmpTableName,
      label: labelRef,
      tableGroup: 'Main',
      tableType: 'TempDB',
      fields: ds.tableFields,
    });
    generatedObjects.push({
      objectType: 'table',
      objectName: ds.tmpTableName,
      aotFolder: 'AxTable',
      content: dsTblXml,
    });
    log(`Generated extra TmpTable: ${ds.tmpTableName} (${ds.tableFields.length} fields)`);
  }

  // 2. Contract class
  const contractParms = contractParams.map(p => ({
    ...p,
    type: p.type || 'str',
  }));

  // Members start lower case, so `CustGroupId` of that type is not `CustGroupId CustGroupId`.
  const memberOf = (name: string): string => name.charAt(0).toLowerCase() + name.slice(1);
  const contractMemberDecls = contractParms
    .map(p => `    ${p.type} ${memberOf(p.name)};`)
    .join('\n');

  const contractParmMethods = contractParms.map(p => {
    const methodName = `parm${p.name.charAt(0).toUpperCase()}${p.name.slice(1)}`;
    const labelAttr = p.label ? `,\n        SysOperationLabelAttribute('${p.label}')` : '';
    // No SysOperationMandatoryAttribute — it doesn't exist in D365FO. Mandatory
    // enforcement is done in validate() via checkFailed(), not a per-parameter attribute.
    const member = memberOf(p.name);
    const defaultExpr = p.defaultValue ? p.defaultValue : member;
    return [
      `    /// <summary>`,
      `    /// Gets or sets the ${p.name} parameter.`,
      `    /// </summary>`,
      `    /// <param name="_${member}">The ${p.name} value.</param>`,
      `    /// <returns>The current ${p.name} value.</returns>`,
      `    [DataMemberAttribute('${p.name}')${labelAttr}]`,
      `    public ${p.type} ${methodName}(${p.type} _${member} = ${defaultExpr})`,
      `    {`,
      `        ${member} = _${member};`,
      `        return ${member};`,
      `    }`,
    ].join('\n');
  }).join('\n\n');

  // Build validate() when there are mandatory params or a from/to date range
  const mandatoryContractParams = contractParms.filter(p => p.mandatory);
  const fromDateParam = contractParms.find(p => {
    const n = p.name.toLowerCase();
    return n === 'fromdate' || n === 'validfrom' || n === 'datefrom';
  });
  const toDateParam = contractParms.find(p => {
    const n = p.name.toLowerCase();
    return n === 'todate' || n === 'validto' || n === 'dateto';
  });
  const needsValidate = mandatoryContractParams.length > 0 || (fromDateParam && toDateParam);

  const mandatoryChecks = mandatoryContractParams.map(p => [
    `        if (!${memberOf(p.name)})`,
    `        {`,
    `            ret = checkFailed(strFmt("@SYS110217", "${p.name}"));`,
    `        }`,
  ].join('\n')).join('\n');

  const dateRangeCheck = (fromDateParam && toDateParam) ? [
    `        if (${memberOf(fromDateParam.name)} && ${memberOf(toDateParam.name)} && ${memberOf(fromDateParam.name)} > ${memberOf(toDateParam.name)})`,
    `        {`,
    `            ret = checkFailed("@SYS120590");`,
    `        }`,
  ].join('\n') : '';

  const validateMethod = needsValidate ? [
    `    /// <summary>`,
    `    /// Validates the contract parameters before the report runs.`,
    `    /// </summary>`,
    `    /// <returns>true if all parameters are valid; otherwise false.</returns>`,
    `    public boolean validate()`,
    `    {`,
    `        boolean ret = true;`,
    ...(mandatoryChecks ? [mandatoryChecks] : []),
    ...(dateRangeCheck ? [dateRangeCheck] : []),
    `        return ret;`,
    `    }`,
  ].join('\n') : '';

  // With a UI builder the contract binds it via SysOperationContractProcessing.
  const contractClassAttr = uiBuilder
    ? `[\n    DataContractAttribute,\n    SysOperationContractProcessing(classStr(${uiBuilderClassName}))\n]`
    : `[DataContractAttribute]`;

  const contractSourceCode = [
    `/// <summary>`,
    `/// Data contract for the ${docCaption} report.`,
    `/// Defines dialog parameters shown to the user before report execution.`,
    `/// </summary>`,
    contractClassAttr,
    // The framework calls validate() only through this interface.
    `public class ${contractClassName}${needsValidate ? ' implements SysOperationValidatable' : ''}`,
    `{`,
    contractMemberDecls || '    // No dialog parameters',
    `}`,
    ``,
    ...(contractParmMethods ? [contractParmMethods] : []),
    ...(validateMethod ? ['', validateMethod] : []),
  ].join('\n');

  const contractXml = XmlTemplateGenerator.generateAxClassXml(
    contractClassName,
    contractSourceCode
  );

  generatedObjects.push({
    objectType: 'class',
    objectName: contractClassName,
    aotFolder: 'AxClass',
    content: contractXml,
  });
  log(`Generated Contract: ${contractClassName} (${contractParms.length} params)`);

  // 2b. UI builder class (optional) — custom dialog behaviour for the contract
  if (uiBuilder) {
    const exampleParm = contractParms[0]
      ? `parm${contractParms[0].name.charAt(0).toUpperCase()}${contractParms[0].name.slice(1)}`
      : 'parmMyParameter';
    const uiBuilderSourceCode = [
      `/// <summary>`,
      `/// UI builder for the ${docCaption} report dialog.`,
      `/// Customizes dialog fields (lookups, dependent fields, events).`,
      `/// </summary>`,
      `public class ${uiBuilderClassName} extends SrsReportDataContractUIBuilder`,
      `{`,
      `}`,
      ``,
      `    /// <summary>`,
      `    /// Builds the dialog and customizes its fields.`,
      `    /// </summary>`,
      `    public void build()`,
      `    {`,
      `        super();`,
      ``,
      `        // TODO: customize dialog fields, e.g.:`,
      `        // ${contractClassName} contract = this.dataContractObject() as ${contractClassName};`,
      `        // DialogField df = this.bindInfo().getDialogField(contract, methodStr(${contractClassName}, ${exampleParm}));`,
      `        // df.registerOverrideMethod(methodStr(FormStringControl, lookup), methodStr(${uiBuilderClassName}, myParameterLookup), this);`,
      `    }`,
    ].join('\n');

    const uiBuilderXml = XmlTemplateGenerator.generateAxClassXml(
      uiBuilderClassName,
      uiBuilderSourceCode
    );

    generatedObjects.push({
      objectType: 'class',
      objectName: uiBuilderClassName,
      aotFolder: 'AxClass',
      content: uiBuilderXml,
    });
    log(`Generated UI builder: ${uiBuilderClassName}`);
  }

  // ──────────────────────────────────────────────────────────────────────────
  // 3. DP class (Data Provider)
  // ──────────────────────────────────────────────────────────────────────────
  const tmpTableVarName = tmpTableName.charAt(0).toLowerCase() + tmpTableName.slice(1);
  const contractVarName = 'contract';

  // Determine base class
  // PreProcessTempDB, not PreProcess: the tmp table above is TempDB, and that is the base
  // the shipped code pairs it with (332 of 370 pre-processed DPs). Phase F built both
  // pairings on the VM — xppc accepts either, so the compiler is no guard here.
  const dpBaseClass = preProcess ? 'SrsReportDataProviderPreProcessTempDB' : 'SrsReportDataProviderBase';

  // Class-level attributes
  // [SRSReportParameterAttribute] on EVERY variant: a pre-processed DP still binds its
  // contract this way (AssetCardDP, AgreementFollowUpDP, AgreementConfirmationDP …) —
  // dropping it "because the controller passes the contract" left parmDataContract() empty.
  // aotQuery: add [SRSReportQueryAttribute]
  const dpAttrLines: string[] = [];
  dpAttrLines.push(`    SRSReportParameterAttribute(classStr(${contractClassName}))`);
  if (aotQuery)   dpAttrLines.push(`    SRSReportQueryAttribute(queryStr(${aotQuery}))`);
  const dpClassAttr = dpAttrLines.length > 0
    ? `[\n${dpAttrLines.join(',\n')}\n]`
    : '';

  // X++ ignores case: a local `CustGroup` hides the table of that name in the query to be written.
  const localNameOf = (name: string, type?: string): string =>
    (lookupSymbolNocase(rdb, name, ['table']) ? `${name.charAt(0).toLowerCase()}${name.slice(1)}Filter`
      : name.toLowerCase() === type?.toLowerCase() ? memberOf(name) : name);

  // Contract parameter fetch, identical for the pre-processed variant. A comment, because a
  // variable that the query to be written does not use yet is a BPLocalVariableNotUsed.
  const contractFetchLines = (contractParms.length > 0)
    ? [
        `        // TODO: read the parameters and use them in the query:`,
        `        //   ${contractClassName} ${contractVarName} = this.parmDataContract() as ${contractClassName};`,
        ...contractParms.map(p => {
          const methodName = `parm${p.name.charAt(0).toUpperCase()}${p.name.slice(1)}`;
          return `        //   ${p.type} ${localNameOf(p.name, p.type)} = ${contractVarName}.${methodName}();`;
        }),
        ``,
      ]
    : [`        // No contract parameters`];
  const contractFetch = contractFetchLines.join('\n');

  // processReport body — query-based vs manual skeleton
  // For aotQuery: try to resolve the first datasource table so we can generate
  // tableNum()-based, type-safe code instead of the generic Common/getNo(1) fallback.
  const querySourceTable = aotQuery
    ? resolveAotQueryFirstTable(aotQuery, rdb)
    : undefined;
  if (querySourceTable) log(`Resolved aotQuery "${aotQuery}" first datasource: ${querySourceTable}`);

  let processReportBody: string;
  if (aotQuery) {
    // tableNum() validates the table exists at X++ compile time — much safer than getNo(1)
    const tableDecl = querySourceTable
      ? `${querySourceTable} sourceRecord = queryRun.get(tableNum(${querySourceTable}));`
      : `Common sourceRecord = queryRun.getNo(1); // TODO: replace Common with the actual table type`;
    const queryAssignments = reportFields.map(f =>
      `            ${tmpTableVarName}.${f.name} = sourceRecord.${f.name}; // TODO: map from ${querySourceTable ?? 'query result'}`
    ).join('\n');
    processReportBody = [
      contractFetch,
      ``,
      `        // Query-based data retrieval \u2014 driven by AOT query "${aotQuery}"`,
      `        QueryRun queryRun = new QueryRun(this.parmQuery());`,
      `        while (queryRun.next())`,
      `        {`,
      `            ${tableDecl}`,
      `            ${tmpTableVarName}.clear();`,
      queryAssignments,
      `            ${tmpTableVarName}.insert();`,
      `        }`,
    ].join('\n');
  } else {
    const fieldComments = reportFields.map(f =>
      `        //       ${tmpTableVarName}.${f.name} = ''; // TODO: populate from data source`
    ).join('\n');
    processReportBody = [
      contractFetch,
      ``,
      `        // TODO: Replace with actual query / business logic`,
      `        // Example pattern:`,
      `        //   while select sourceTable`,
      `        //       where sourceTable.Field == paramValue`,
      `        //   {`,
      `        //       ${tmpTableVarName}.clear();`,
      fieldComments,
      `        //       ${tmpTableVarName}.insert();`,
      `        //   }`,
    ].join('\n');
  }

  // No preProcess() stub: the framework has no such hook. SrsReportDataProviderPreProcessInterface
  // declares only cleanUp/initialize/parm* members, and the only "preProcess" method on a DP class
  // in the whole AOT was the one this scaffold used to invent. processReport() runs on the AOS
  // before the render request — it IS the pre-processing step (Phase F, 2026-08-30).
  const preProcessMethodLines: string[] = [];

  // Additional member variable declarations for extra datasets
  const extraDpMembers = resolvedExtraDatasets
    .map(ds => `    ${ds.tmpTableName} ${ds.tmpTableName.charAt(0).toLowerCase() + ds.tmpTableName.slice(1)};`)
    .join('\n');

  // Additional get<Table>() methods for extra datasets
  const extraDpGetters = resolvedExtraDatasets.map(ds => {
    const varN = ds.tmpTableName.charAt(0).toLowerCase() + ds.tmpTableName.slice(1);
    return [
      ``,
      `    /// <summary>`,
      `    /// Returns the <c>${ds.tmpTableName}</c> buffer for the "${ds.name}" dataset.`,
      `    /// </summary>`,
      `    /// <returns>The <c>${ds.tmpTableName}</c> table buffer.</returns>`,
      `    [SRSReportDataSetAttribute(tableStr(${ds.tmpTableName}))]`,
      `    public ${ds.tmpTableName} get${ds.tmpTableName}()`,
      `    {`,
      `        select ${varN};`,
      `        return ${varN};`,
      `    }`,
    ].join('\n');
  }).join('\n');

  const dpSourceCode = [
    `/// <summary>`,
    `/// Data provider for the ${docCaption} report.`,
    `/// Extends <c>${dpBaseClass}</c> and populates the <c>${tmpTableName}</c> temporary table.`,
    `/// </summary>`,
    dpClassAttr,
    `public class ${dpClassName} extends ${dpBaseClass}`,
    `{`,
    `    ${tmpTableName} ${tmpTableVarName};`,
    ...(extraDpMembers ? [extraDpMembers] : []),
    `}`,
    ``,
    `    /// <summary>`,
    `    /// Returns the temporary table buffer used by the report dataset.`,
    `    /// </summary>`,
    `    /// <returns>The <c>${tmpTableName}</c> table buffer.</returns>`,
    `    [SRSReportDataSetAttribute(tableStr(${tmpTableName}))]`,
    `    public ${tmpTableName} get${tmpTableName}()`,
    `    {`,
    `        select ${tmpTableVarName};`,
    `        return ${tmpTableVarName};`,
    `    }`,
    ...(extraDpGetters ? [extraDpGetters] : []),
    ...preProcessMethodLines,
    ``,
    `    /// <summary>`,
    `    /// Main data processing method. Populates the <c>${tmpTableName}</c> temporary table`,
    `    /// with report data based on the contract parameters.`,
    `    /// </summary>`,
    `    public void processReport()`,
    `    {`,
    processReportBody,
    `    }`,
  ].join('\n');

  const dpXml = XmlTemplateGenerator.generateAxClassXml(dpClassName, dpSourceCode);

  generatedObjects.push({
    objectType: 'class',
    objectName: dpClassName,
    aotFolder: 'AxClass',
    content: dpXml,
  });
  log(`Generated DP: ${dpClassName}`);

  // ──────────────────────────────────────────────────────────────────────────
  // 4. Controller class (optional)
  // ──────────────────────────────────────────────────────────────────────────
  if (generateController) {
    const isPrintMgmt = controllerType === 'printMgmt';
    const ctrlBaseClass = isPrintMgmt ? 'SrsPrintMgmtController' : 'SrsReportRunController';

    // Build main() — differs between simple and printMgmt.
    // printMgmt: SrsPrintMgmtController has NO parmPrintMgmtDocType (the earlier scaffold
    // invented it — xppc: "does not contain a definition for method 'parmPrintMgmtDocType'");
    // the document type is fixed in initPrintMgmtReportRun() below, the way every shipped
    // direct subclass does it (BankPaymAdviceCustController, CustAccountStatementController_FR,
    // TMSLoadTenderController …). Phase F, L3-print-mgmt-doctype-extension, 2026-08-30.
    const mainMethod = isPrintMgmt ? [
      `    /// <summary>`,
      `    /// Entry point. Creates a print-management controller and starts the report.`,
      `    /// </summary>`,
      `    /// <param name="_args">The <c>Args</c> object from the menu item caller.</param>`,
      `    public static void main(Args _args)`,
      `    {`,
      `        ${controllerClassName} controller = new ${controllerClassName}();`,
      `        controller.parmArgs(_args);`,
      `        controller.parmReportName(ssrsReportStr(${finalName}, Report));`,
      `        controller.startOperation();`,
      `    }`,
    ].join('\n') : [
      `    /// <summary>`,
      `    /// Entry point for the report. Creates the controller and starts execution.`,
      `    /// </summary>`,
      `    /// <param name="_args">The <c>Args</c> object from the menu item caller.</param>`,
      `    public static void main(Args _args)`,
      `    {`,
      `        ${controllerClassName} controller = new ${controllerClassName}();`,
      `        controller.parmReportName(ssrsReportStr(${finalName}, Report));`,
      `        controller.parmArgs(_args);`,
      `        controller.startOperation();`,
      `    }`,
    ].join('\n');

    // Build prePromptModifyContract() — with optional parmArgs() pre-fill (Improvement 2)
    let prePromptBody: string;
    if (callerTableName && contractParms.length > 0) {
      // Try to match contract params to caller table fields by name heuristics
      const callerVarName = callerTableName.charAt(0).toLowerCase() + callerTableName.slice(1);
      const prefillLines = contractParms.flatMap(p => {
        // Heuristic: param name matches a field pattern on the caller table
        // e.g. CustAccount → callerRecord.AccountNum  (common D365FO convention)
        const fieldGuess = p.name.charAt(0).toUpperCase() + p.name.slice(1); // CustAccount → CustAccount
        const methodName = `parm${p.name.charAt(0).toUpperCase()}${p.name.slice(1)}`;
        return [
          `        if (${callerVarName}.${fieldGuess} != ${p.type === 'TransDate' ? 'dateNull()' : (p.type === 'str' || !p.type) ? '""' : '0'})`,
          `            ${contractVarName}.${methodName}(${callerVarName}.${fieldGuess});`,
        ];
      });
      prePromptBody = [
        `        ${contractClassName} ${contractVarName} = this.parmReportContract().parmRdpContract() as ${contractClassName};`,
        `        ${callerTableName} ${callerVarName} = this.parmArgs().record() as ${callerTableName};`,
        `        if (${callerVarName})`,
        `        {`,
        ...prefillLines.map(l => `    ${l}`),
        `        }`,
      ].join('\n');
    } else {
      // Nothing to pre-fill without a caller record, so the contract fetch stays in
      // the example — a declared-but-never-read local is a BPLocalVariableNotUsed.
      const [first] = contractParms;
      const example = first
        ? `parm${first.name.charAt(0).toUpperCase()}${first.name.slice(1)}(${/^(?:Trans)?Date$/i.test(first.type ?? '') ? 'DateTimeUtil::getToday(DateTimeUtil::getUserPreferredTimeZone())' : '/* default value */'})`
        : 'parmMyParameter(/* default value */)';
      prePromptBody = [
        `        // TODO: set default parameter values here. Fetch the contract where you read it:`,
        `        // Example:`,
        `        //     ${contractClassName} ${contractVarName} = this.parmReportContract().parmRdpContract() as ${contractClassName};`,
        `        //     ${contractVarName}.${example};`,
      ].join('\n');
    }

    const prePromptMethod = [
      `    /// <summary>`,
      `    /// Modifies the contract before the dialog is shown to the user.`,
      `    /// Override to set default parameter values or pre-fill from the caller record.`,
      `    /// </summary>`,
      `    protected void prePromptModifyContract()`,
      `    {`,
      prePromptBody,
      `    }`,
    ].join('\n');

    // SrsPrintMgmtController is abstract on runPrintMgmt() — a subclass that does not
    // implement it does not compile. initPrintMgmtReportRun() is where the shipped
    // subclasses construct the PrintMgmtReportRun for their hierarchy/node/document type
    // and hand the controller to it before super(); runPrintMgmt() loads the settings
    // for the record being printed and outputs. The placeholders are the ones to replace.
    const printMgmtMethods = isPrintMgmt ? [
      ``,
      `    /// <summary>`,
      `    /// Creates the print-management run for this document type and hands it the controller.`,
      `    /// </summary>`,
      `    protected void initPrintMgmtReportRun()`,
      `    {`,
      `        // TODO: replace the hierarchy, node and document type with the ones this document belongs to`,
      `        printMgmtReportRun = PrintMgmtReportRun::construct(`,
      `            PrintMgmtHierarchyType::Sales,`,
      `            PrintMgmtNodeType::SalesTable,`,
      `            PrintMgmtDocumentType::SalesOrderConfirmation);`,
      `        printMgmtReportRun.parmReportRunController(this);`,
      ``,
      `        super();`,
      `    }`,
      ``,
      `    /// <summary>`,
      `    /// Loads the print-management settings for the record being printed and outputs the report.`,
      `    /// </summary>`,
      `    protected void runPrintMgmt()`,
      `    {`,
      `        // TODO: pass the query buffer, the referenced buffer and the language the settings are resolved for`,
      `        printMgmtReportRun.load(this.parmArgs().record(), this.parmArgs().record(), Global::currentUserLanguage());`,
      ``,
      `        this.outputReports();`,
      `    }`,
    ].join('\n') : '';

    const controllerSourceCode = [
      `/// <summary>`,
      `/// Controller for the ${docCaption} report.`,
      `/// Extends <c>${ctrlBaseClass}</c> to provide menu item integration`,
      `/// and pre-prompt contract initialization.`,
      `/// </summary>`,
      `public class ${controllerClassName} extends ${ctrlBaseClass}`,
      `{`,
      `}`,
      ``,
      mainMethod,
      ``,
      prePromptMethod,
      printMgmtMethods,
    ].join('\n');

    const controllerXml = XmlTemplateGenerator.generateAxClassXml(
      controllerClassName,
      controllerSourceCode
    );

    generatedObjects.push({
      objectType: 'class',
      objectName: controllerClassName,
      aotFolder: 'AxClass',
      content: controllerXml,
    });
    log(`Generated Controller: ${controllerClassName} (${controllerType}, callerTable=${callerTableName ?? 'none'})`);

    // ── 5. Output menu item (AxMenuItemOutput) ─────────────────────────────
    const menuItemXml = XmlTemplateGenerator.generateAxMenuItemXml(
      'menu-item-output',
      finalName,
      {
        targetObject: controllerClassName,
        objectType: 'Class',
        label: labelRef ?? null,
      }
    );
    generatedObjects.push({
      objectType: 'menu-item-output',
      objectName: finalName,
      aotFolder: 'AxMenuItemOutput',
      content: menuItemXml,
    });
    log(`Generated output menu item: ${finalName} → ${controllerClassName}`);
  }

  // ──────────────────────────────────────────────────────────────────────────
  // 6. AxReport XML + RDL (multi-dataset, page header, optional grouped tablix)
  // ──────────────────────────────────────────────────────────────────────────
  // The column header is the label of the field: the caller's, else the one of its EDT.
  const headerOf = (f: ReportFieldSpec): string | undefined => {
    if (f.label) return f.label;
    let edt = f.edt;
    for (let depth = 0; edt && depth < 10; depth++) {
      const row = rdb.prepare('SELECT label, extends FROM edt_metadata WHERE edt_name = ? LIMIT 1')
        .get(edt) as { label?: string; extends?: string } | undefined;
      if (row?.label?.startsWith('@')) return row.label;
      edt = row?.extends;
    }
    return undefined;
  };
  const reportFieldDefs = reportFields.map(f => ({
    name: f.name,
    alias: `${tmpTableName}.1.${f.name}`,
    dataType: f.dataType || 'System.String',
    caption: headerOf(f),
  }));

  const reportContractParams = contractParms.map(p => ({
    name: p.name,
    dataType: contractParamToRdlType(p.type || 'str'),
    label: p.label,
  }));

  // Build report properties — multi-dataset when additionalDatasets present (Improvement 9)
  const reportProps: Record<string, any> = {
    designName: 'Report',
    caption: reportCaption,
    contractParams: reportContractParams,
  };

  if (resolvedExtraDatasets.length > 0) {
    reportProps.datasets = [
      {
        name: tmpTableName,
        dpClassName,
        tmpTableName,
        fields: reportFieldDefs,
        contractParams: reportContractParams,
        ...(aotQuery ? { aotQuery } : {}),
      },
      ...resolvedExtraDatasets.map(ds => ({
        name: ds.tmpTableName,
        dpClassName,
        tmpTableName: ds.tmpTableName,
        fields: ds.fields.map(f => ({
          name: f.name,
          alias: `${ds.tmpTableName}.1.${f.name}`,
          dataType: f.dataType || 'System.String',
          caption: headerOf(f),
        })),
      })),
    ];
  } else {
    reportProps.dpClassName = dpClassName;
    reportProps.tmpTableName = tmpTableName;
    reportProps.datasetName = tmpTableName;
    reportProps.fields = reportFieldDefs;
    if (aotQuery) reportProps.aotQuery = aotQuery;
  }

  let reportXml = XmlTemplateGenerator.generateAxReportXml(finalName, reportProps);

  // Improvement 7: inject RDL page header (always on — company name, title, execution time)
  reportXml = injectRdlPageHeader(reportXml, reportCaption);

  // Improvement 1: replace standard tablix with grouped design when requested
  if (designStyle === 'GroupedWithTotals') {
    reportXml = injectGroupedTablix(reportXml, reportFields, tmpTableName);
    log(`Applied GroupedWithTotals RDL design`);
  }

  generatedObjects.push({
    objectType: 'report',
    objectName: finalName,
    aotFolder: 'AxReport',
    content: reportXml,
  });
  log(`Generated Report: ${finalName} (${reportFieldDefs.length} fields, ${reportContractParams.length} contract params, ${resolvedExtraDatasets.length} extra datasets)`);

  // ── BP defaults ────────────────────────────────────────────────────────────
  // The same defaults d365fo_file(create) writes: OperationalDomain Local and No
  // Access on the TempDB tables, key fields, field groups and EDT relations on
  // them (xppbp checks TempDB tables too), and OperationalDomain plus Read on
  // the output menu item. See bpCreateDefaults.ts and tableBpDefaults.ts.
  {
    let db: unknown;
    try { db = symbolIndex.getReadDb(); } catch { db = undefined; }
    for (const obj of generatedObjects) {
      if (obj.aotFolder === 'AxTable') {
        const edtRelations = await resolveEdtRelations(fieldEdtNames(obj.content), db);
        obj.content = reconcileTableCreateProperties(obj.content, undefined, { edtRelations, dropWriterDeleteActions: true }).xml;
      } else if (menuItemKindOf(obj.aotFolder)) {
        obj.content = applyMenuItemBpDefaults(obj.content).xml;
      }
    }
  }

  // ── Output ─────────────────────────────────────────────────────────────────
  const objectSummary = generatedObjects.map(o => `   - ${o.objectType}: **${o.objectName}**`).join('\n');

  if (isNonWindows) {
    // Azure/Linux: return all XML/source blocks as text
    log(`Non-Windows — returning ${generatedObjects.length} object XMLs as text`);

    const createCalls = generatedObjects.map(o => {
      return [
        `\`\`\``,
        `d365fo_file(action="create", `,
        `  objectType=${JSON.stringify(o.objectType)},`,
        `  objectName=${JSON.stringify(o.objectName)},`,
        `  xmlContent="<XML block #${generatedObjects.indexOf(o) + 1} below>",`,
        `  addToProject=true`,
        `)`,
        `\`\`\``,
      ].join('\n');
    }).join('\n');

    const xmlBlocks = generatedObjects.map((o, i) => {
      return [
        `### ${i + 1}. ${o.objectType}: ${o.objectName}`,
        `\`\`\`xml`,
        o.content,
        `\`\`\``,
      ].join('\n');
    }).join('\n\n');

    return {
      content: [{
        type: 'text',
        text: [
          `✅ SSRS Report generated: **${finalName}** (${generatedObjects.length} objects)`,
          resolvedModel ? `   Model: ${resolvedModel}` : `   ℹ️ No model resolved — no prefix applied.`,
          objectSummary,
          ...(labelAdvisory ? ['', labelAdvisory] : []),
          ``,
          `ℹ️ MCP server is running on Azure/Linux — file writing is handled by the local Windows companion.`,
          ``,
          `**✅ MANDATORY NEXT STEPS — call \`d365fo_file(action="create")\` for EACH object below, in this order:**`,
          ``,
          createCalls,
          ``,
          `⛔ NEVER use \`create_file\`, PowerShell scripts, or any built-in file tool.`,
          `⛔ NEVER skip any of the ${generatedObjects.length} create calls — all objects are required for the report to build.`,
          ``,
          `---`,
          ``,
          xmlBlocks,
        ].join('\n'),
      }],
    };
  }

  // Windows: write all objects to disk
  if (!resolvedModel) {
    return {
      content: [{
        type: 'text',
        text:
          `❌ Cannot write report files: model name could not be resolved.\n\n` +
          `Add \`projectPath\` to .mcp.json so the tool can extract the model name from your .rnrproj.`,
      }],
      isError: true,
    };
  }

  const effectiveProjectPath = resolvedProjectPath ||
    (await configManager.getProjectPath()) ||
    undefined;

  const results: string[] = [];
  for (const obj of generatedObjects) {
    const targetPath = path.join(pkgPath, resolvedModel!, resolvedModel!, obj.aotFolder, `${obj.objectName}.xml`);
    const normalizedPath = targetPath.replace(/\//g, '\\');
    // normalizedPath is for the reply and the .rnrproj; the disk is reached through
    // the native path. Same string on Windows; elsewhere a backslash is a file-name
    // character, and writing to normalizedPath made one file in the working directory.
    const diskPath = targetPath;

    const dir = path.dirname(diskPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    // Guard: refuse to overwrite existing table files (would destroy existing methods, fields, etc.)
    if (obj.objectType === 'table' && fs.existsSync(diskPath)) {
      results.push(`⚠️ ${obj.objectType}: ${normalizedPath} — SKIPPED (file already exists, would destroy existing content). Use \`d365fo_file(action="modify")\` to modify existing tables.`);
      log(`Skipped existing table: ${normalizedPath}`);
      continue;
    }

    // Only a file this call brings into being may later be deleted by undo.
    const existedBefore = fs.existsSync(diskPath);
    fs.writeFileSync(diskPath, normalizeD365Xml(obj.content), 'utf-8');
    // Same reason as the other generators: an object the index never hears
    // about is missing from the untyped `search` that now answers from it.
    await upsertWrittenFileIntoIndex(diskPath, { symbolIndex });

    let projectMsg = '';
    let addedToProject: string | undefined;
    if (effectiveProjectPath) {
      try {
        const projectManager = new ProjectFileManager({ withinSolutionRoots: true });
        const wasAdded = await projectManager.addToProject(
          effectiveProjectPath,
          obj.objectType as any,
          obj.objectName,
          normalizedPath
        );
        if (wasAdded) addedToProject = effectiveProjectPath;
        projectMsg = wasAdded ? ' ✅ added to project' : ' (already in project)';
      } catch (e) {
        projectMsg = ` ⚠️ project add failed: ${e instanceof Error ? e.message : String(e)}`;
      }
    }
    if (!existedBefore) {
      recordCreatedArtifact({ filePath: normalizedPath, objectType: obj.objectType, objectName: obj.objectName, projectPath: addedToProject });
    }

    results.push(`📁 ${obj.objectType}: ${normalizedPath}${projectMsg}`);
    log(`Created: ${normalizedPath}`);
  }

  return {
    content: [{
      type: 'text',
      text: [
        `✅ SSRS Report **${finalName}** created directly on Windows VM (${generatedObjects.length} objects):`,
        ``,
        `📦 Model: ${resolvedModel}`,
        results.join('\n'),
        ...(labelAdvisory ? ['', labelAdvisory] : []),
        ``,
        `⛔ DO NOT call \`d365fo_file(action="create")\` — all files are already written to disk.`,
        `⛔ DO NOT call \`generate\` again.`,
        ``,
        `⚠️ processReport() in the data provider is a stub (TODO): until it fills the table, and applies the contract's parameters, the report is empty.`,
        ...(generatedObjects.some(o => o.content.includes('// TODO: set default parameter values here'))
          ? ['ℹ️ prePromptModifyContract() in the controller is an optional stub (TODO): remove it if no parameter needs a default.'] : []),
        ``,
        `Next steps:`,
        `1. If the objects are in a Visual Studio project, reload it (close/reopen solution)`,
        `2. Open the AxReport in Report Designer and fine-tune the RDL design`,
        `3. Build the project to compile all objects`,
        `4. Deploy to the report server (right-click report → Deploy)`,
      ].join('\n'),
    }],
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

// ── Improvement 7: RDL page header injection ──────────────────────────────────
/**
 * Injects an RDL <PageHeader> with company name, report title, and execution time
 * into every ReportSection inside the AxReport XML (CDATA-embedded RDL).
 * The header is placed before the closing </ReportSection> tag.
 */
export function injectRdlPageHeader(axReportXml: string, caption: string): string {
  // A label id is only resolved inside =Labels!@Id; a bare @Id renders literally.
  const titleValue = /^@[A-Za-z_]\w*(?::[A-Za-z_]\w*)?$/.test(caption)
    ? `=Labels!${caption}`
    : caption.replace(/[<>&"]/g, c => c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '&' ? '&amp;' : '&quot;');
  const pageHeaderXml = [
    `      <PageHeader>`,
    `        <PrintOnFirstPage>true</PrintOnFirstPage>`,
    `        <PrintOnLastPage>true</PrintOnLastPage>`,
    `        <Height>0.5in</Height>`,
    `        <ReportItems>`,
    `          <Textbox Name="CompanyName">`,
    `            <CanGrow>true</CanGrow>`,
    `            <Value>=Parameters!AX_CompanyName.Value</Value>`,
    `            <Style><FontWeight>Bold</FontWeight><FontSize>10pt</FontSize></Style>`,
    `            <Top>0in</Top><Left>0in</Left><Width>4in</Width><Height>0.25in</Height>`,
    `          </Textbox>`,
    `          <Textbox Name="ReportTitle">`,
    `            <CanGrow>true</CanGrow>`,
    `            <Value>${titleValue}</Value>`,
    `            <Style><FontSize>9pt</FontSize></Style>`,
    `            <Top>0.25in</Top><Left>0in</Left><Width>4in</Width><Height>0.25in</Height>`,
    `          </Textbox>`,
    `          <Textbox Name="ExecutionTime">`,
    `            <CanGrow>true</CanGrow>`,
    `            <Value>=Globals!ExecutionTime</Value>`,
    `            <Style><TextAlign>Right</TextAlign><FontSize>8pt</FontSize></Style>`,
    `            <Top>0in</Top><Left>4in</Left><Width>3in</Width><Height>0.25in</Height>`,
    `          </Textbox>`,
    `        </ReportItems>`,
    `      </PageHeader>`,
  ].join('\n');
  // Inject before <Body> (correct per RDL 2016 schema: PageHeader must precede Body)
  return axReportXml.replace(/(<ReportSection>)(\n\s*)(<Body>)/g, `$1$2${pageHeaderXml}$2$3`);
}

// ── Improvement 1: GroupedWithTotals tablix injection ────────────────────────
/**
 * Replaces the auto-generated flat detail tablix in the RDL with a grouped tablix.
 * Groups on the first non-numeric field; adds SUM() subtotals for numeric fields,
 * and a grand-total footer row at the bottom.
 */
function injectGroupedTablix(
  axReportXml: string,
  fields: ReportFieldSpec[],
  datasetName: string
): string {
  if (fields.length === 0) return axReportXml;

  // Classify fields
  const numericTypes = new Set(['System.Double', 'System.Int32', 'System.Int64']);
  const groupField = fields.find(f => !numericTypes.has(f.dataType ?? '')) ?? fields[0];
  const numericFields = fields.filter(f => numericTypes.has(f.dataType ?? ''));

  const n = fields.length;
  const colW = +Math.min(1.5, 7 / n).toFixed(2);
  const totalW = +(colW * n).toFixed(2);
  const rowGrp = `Group_${groupField.name}`;
  const detailGrp = `Details_${datasetName}`;

  const cols = fields.map(() =>
    `            <TablixColumn><Width>${colW}in</Width></TablixColumn>`).join('\n');

  // Header row (bold grey)
  const hCells = fields.map(f => [
    `            <TablixCell><CellContents>`,
    `              <Textbox Name="Hdr_${f.name}">`,
    `                <CanGrow>true</CanGrow><Value>${f.name}</Value>`,
    `                <Style><FontWeight>Bold</FontWeight><BackgroundColor>LightGrey</BackgroundColor>`,
    `                  <Border><Style>Solid</Style></Border>`,
    `                  <PaddingLeft>2pt</PaddingLeft><PaddingRight>2pt</PaddingRight>`,
    `                  <PaddingTop>2pt</PaddingTop><PaddingBottom>2pt</PaddingBottom>`,
    `                </Style></Textbox>`,
    `            </CellContents></TablixCell>`,
  ].join('\n')).join('\n');

  // Group header row (field value + subtotals for numerics, light blue)
  const grpCells = fields.map(f => {
    const isGrp = f.name === groupField.name;
    const isNum = numericFields.some(nf => nf.name === f.name);
    const val = isGrp ? `=Fields!${f.name}.Value` : isNum ? `=Sum(Fields!${f.name}.Value)` : ``;
    return [
      `            <TablixCell><CellContents>`,
      `              <Textbox Name="Grp_${f.name}">`,
      `                <CanGrow>true</CanGrow><Value>${val}</Value>`,
      `                <Style><FontWeight>Bold</FontWeight><BackgroundColor>AliceBlue</BackgroundColor>`,
      `                  <Border><Style>Solid</Style></Border>`,
      `                  <PaddingLeft>2pt</PaddingLeft><PaddingRight>2pt</PaddingRight>`,
      `                  <PaddingTop>2pt</PaddingTop><PaddingBottom>2pt</PaddingBottom>`,
      `                </Style></Textbox>`,
      `            </CellContents></TablixCell>`,
    ].join('\n');
  }).join('\n');

  // Detail row
  const dCells = fields.map(f => [
    `            <TablixCell><CellContents>`,
    `              <Textbox Name="Det_${f.name}">`,
    `                <CanGrow>true</CanGrow><Value>=Fields!${f.name}.Value</Value>`,
    `                <Style><Border><Style>Solid</Style></Border>`,
    `                  <PaddingLeft>2pt</PaddingLeft><PaddingRight>2pt</PaddingRight>`,
    `                  <PaddingTop>2pt</PaddingTop><PaddingBottom>2pt</PaddingBottom>`,
    `                </Style></Textbox>`,
    `            </CellContents></TablixCell>`,
  ].join('\n')).join('\n');

  // Grand total footer row (yellow)
  const totCells = fields.map(f => {
    const isNum = numericFields.some(nf => nf.name === f.name);
    const val = isNum ? `=Sum(Fields!${f.name}.Value)` : (f.name === groupField.name ? `"Total"` : `""`);
    return [
      `            <TablixCell><CellContents>`,
      `              <Textbox Name="Tot_${f.name}">`,
      `                <CanGrow>true</CanGrow><Value>${val}</Value>`,
      `                <Style><FontWeight>Bold</FontWeight><BackgroundColor>LightYellow</BackgroundColor>`,
      `                  <Border><Style>Solid</Style></Border>`,
      `                  <PaddingLeft>2pt</PaddingLeft><PaddingRight>2pt</PaddingRight>`,
      `                  <PaddingTop>2pt</PaddingTop><PaddingBottom>2pt</PaddingBottom>`,
      `                </Style></Textbox>`,
      `            </CellContents></TablixCell>`,
    ].join('\n');
  }).join('\n');

  const cMembers = fields.map(() => `          <TablixMember />`).join('\n');

  const groupedTablix = [
    `        <Tablix Name="Tablix_${datasetName}">`,
    `          <TablixBody>`,
    `            <TablixColumns>`,
    cols,
    `            </TablixColumns>`,
    `            <TablixRows>`,
    `              <TablixRow><Height>0.25in</Height><TablixCells>`,
    hCells,
    `              </TablixCells></TablixRow>`,
    `              <TablixRow><Height>0.25in</Height><TablixCells>`,
    grpCells,
    `              </TablixCells></TablixRow>`,
    `              <TablixRow><Height>0.25in</Height><TablixCells>`,
    dCells,
    `              </TablixCells></TablixRow>`,
    `              <TablixRow><Height>0.25in</Height><TablixCells>`,
    totCells,
    `              </TablixCells></TablixRow>`,
    `            </TablixRows>`,
    `          </TablixBody>`,
    `          <TablixColumnHierarchy><TablixMembers>`,
    cMembers,
    `          </TablixMembers></TablixColumnHierarchy>`,
    `          <TablixRowHierarchy><TablixMembers>`,
    `            <TablixMember>`,
    `              <KeepWithGroup>After</KeepWithGroup>`,
    `              <RepeatOnNewPage>true</RepeatOnNewPage>`,
    `            </TablixMember>`,
    `            <TablixMember>`,
    `              <Group Name="${rowGrp}">`,
    `                <DataGroupName>${rowGrp}</DataGroupName>`,
    `                <GroupExpressions>`,
    `                  <GroupExpression>=Fields!${groupField.name}.Value</GroupExpression>`,
    `                </GroupExpressions>`,
    `              </Group>`,
    `              <TablixMembers>`,
    `                <TablixMember><Group Name="${detailGrp}"><DataGroupName>${detailGrp}</DataGroupName></Group></TablixMember>`,
    `              </TablixMembers>`,
    `            </TablixMember>`,
    `            <TablixMember>`,
    `              <Group Name="Total_${datasetName}"><DataGroupName>Total_${datasetName}</DataGroupName></Group>`,
    `            </TablixMember>`,
    `          </TablixMembers></TablixRowHierarchy>`,
    `          <DataSetName>${datasetName}</DataSetName>`,
    `          <Top>0.5in</Top><Left>0.5in</Left>`,
    `          <Height>1in</Height><Width>${totalW}in</Width>`,
    `          <Style><Border><Style>Solid</Style></Border></Style>`,
    `        </Tablix>`,
  ].join('\n');

  // Replace the existing flat tablix for this dataset
  const tablixRe = new RegExp(
    `        <Tablix Name="Tablix_${datasetName}">[\\s\\S]*?        </Tablix>`,
    'g'
  );
  const replaced = axReportXml.replace(tablixRe, groupedTablix);
  // If nothing matched (e.g. no fields were generated), return unchanged
  return replaced;
}

/**
 * Resolve the EDT for a report field name.
 *
 * Regression: this used to be a private hardcoded keyword ladder ending in
 * `return 'String255'` that never touched the DB — despite a doc comment claiming
 * it was "shared with generateSmartTable" and a tool schema that documents
 * `fieldsHint` identically for scaffold:table and scaffold:report ("EDTs
 * auto-suggested from the index"). Only the table side actually hit the index.
 * Effect: `prepare(mode="create")` resolved NoteId→Num, Subject→smmSubject,
 * LineCount→Counter while the report writer emitted String255 for all three; a
 * count then became a string, its AxReportDataSetField/DataType became
 * System.String (no SSRS numeric formatting or aggregation) and the DP had to
 * wrap the aggregate in int642Str().
 * Evidence: eval/corpus/runs/2026-07-28T04__L4-ssrs-report-multidataset__39adafe.json
 *
 * Now genuinely shared: resolveBestEdt does edt_metadata exact → canonical →
 * fuzzy-with-confidence and falls back to generateSmartTable's heuristic ladder,
 * which is a superset of the one deleted here. Without a DB (Azure/Linux) the
 * heuristic is used directly, so the two paths agree in both cases.
 */
function suggestEdtFromFieldName(fieldName: string, db?: any, model?: string): string {
  if (db) {
    try {
      return resolveBestEdt(fieldName, db, { model });
    } catch {
      /* DB unusable — fall through to the shared heuristic */
    }
  }
  return heuristicEdtFromFieldName(fieldName);
}

/**
 * Resolve .NET data type for RDL from an EDT name by checking edt_metadata.
 */
function resolveRdlDataType(baseType: string | undefined): string {
  switch (baseType) {
    case 'Real':        return 'System.Double';
    case 'Integer':     return 'System.Int32';
    case 'Int64':       return 'System.Int64';
    case 'Date':        return 'System.DateTime';
    case 'UtcDateTime': return 'System.DateTime';
    case 'DateTime':    return 'System.DateTime';
    case 'Guid':
    case 'GUID':        return 'System.String';
    case 'Container':   return 'System.Byte[]';
    case 'Enum':        return 'System.Int32';
    default:            return 'System.String';
  }
}

/**
 * Resolve an EDT's primitive base type — bridge first, then index, then name heuristic.
 *
 * Regression this replaces: a private duplicate of resolveEdtBaseType lived here whose
 * doc comment claimed it was "same as generateSmartTable". It was not. The shared copy
 * returns `undefined` for a ROOT EDT with no string_size — the index stores extends=null
 * for AxEdtInt64/Date/Real/String alike, so its primitive is genuinely unknowable from
 * SQL — while this copy collapsed exactly that case to 'String'.
 *
 * The damage was silent and only a full build caught it: resolveFieldType() mapped the
 * bogus 'String' to `undefined`, SmartXmlBuilder.getAxTableFieldType() then fell through
 * to its EDT-NAME heuristic (`includes('count')` → AxTableFieldInt, Int32), and the field
 * was emitted with an Int32 i:type over `PurchLineCount`, which extends the Int64 root EDT
 * NumberOfRecords:
 *   Metadata Error: AxTable/…/Fields/LineCount/ExtendedDataType: Data type mismatch.
 * The resolved EDT and the i:type were computed independently and never reconciled.
 * Evidence: eval/corpus/runs/2026-07-28T06__L4-ssrs-report-multidataset__b3d7856.json
 *
 * Same chain as generateSmartTable's field pass, and for the same reason: only the live
 * IMetadataProvider can read a root EDT's primitive off the AxEdt itself. Always returns
 * a concrete type so callers never leave SmartXmlBuilder guessing from the name.
 */
async function resolveEdtPrimitive(
  edtName: string | undefined,
  db: any,
  bridge?: BridgeClient
): Promise<string | undefined> {
  if (!edtName) return undefined;
  return (await bridgeEdtBaseType(bridge, edtName))
      ?? sharedResolveEdtBaseType(edtName, db)
      ?? heuristicEdtBaseType(edtName);
}

/**
 * Resolve AxTableField type from EDT (for SmartXmlBuilder).
 */
function resolveFieldType(base: string | undefined): string | undefined {
  // SmartXmlBuilder uses these type strings to pick AxTableFieldXxx
  switch (base) {
    case 'Real':        return 'Real';
    case 'Integer':     return 'Integer';
    case 'Int64':       return 'Int64';
    case 'Date':        return 'Date';
    case 'UtcDateTime': return 'UtcDateTime';
    case 'DateTime':    return 'UtcDateTime';
    case 'Enum':        return 'Enum';
    case 'Container':   return 'Container';
    case 'Guid':
    case 'GUID':        return 'Guid';
    default:            return undefined; // String is default
  }
}

/**
 * Resolve the first datasource table name for an AOT query from the symbol index.
 * When found the caller can generate `tableNum(TableName)` — a compile-time-validated
 * table reference — instead of the generic `getNo(1)` / `Common` pattern.
 * Returns undefined when the query is not in the index (non-Windows, or unknown query).
 */
function resolveAotQueryFirstTable(requestedQueryName: string, db: any): string | undefined {
  try {
    // Resolve the caller's casing to the canonical AOT name once (#686), so the
    // parent-scoped probe below stays BINARY and on-index.
    const queryName = canonicalSymbolName(db, requestedQueryName, ['query']) ?? requestedQueryName;

    // Strategy 1: explicit query_datasource symbols (parent_name = query name)
    const ds = db.prepare(
      `SELECT name FROM symbols
       WHERE type IN ('query_datasource','querydatasource','QueryDataSource')
         AND parent_name = ?
       ORDER BY rowid
       LIMIT 1`
    ).get(queryName) as { name: string } | undefined;
    if (ds?.name) return ds.name;

    // Strategy 2: query symbol's signature may contain comma-separated table names
    const q = db.prepare(
      `SELECT signature FROM symbols
       WHERE type IN ('query','Query')
         AND name = ?
       LIMIT 1`
    ).get(queryName) as { signature: string | null } | undefined;
    if (q?.signature) {
      const first = q.signature.split(/[,;|]/)[0].trim();
      if (first) return first;
    }

    return undefined;
  } catch {
    return undefined;
  }
}

/**
 * Map X++ contract param types to RDL .NET types.
 */
function contractParamToRdlType(xppType: string): string {
  const t = xppType.toLowerCase();
  if (t === 'real' || t === 'amountmst' || t === 'qty' || t === 'percent') return 'System.Double';
  if (t === 'int' || t === 'integer') return 'System.Int32';
  if (t === 'int64' || t === 'recid' || t === 'refrecid') return 'System.Int64';
  if (t.includes('date')) return 'System.DateTime';
  return 'System.String';
}
