/**
 * generate_object mode parameter specs — the single source of truth for
 * mode-specific parameters (names, types, descriptions).
 *
 * The wire schema only advertises the discriminators (`mode`, `pattern`,
 * `objectType`, `name`, `modelName`) plus a free-form `params` object; inlining
 * all six modes' parameters cost ~7.5 KB on EVERY request while any one call
 * needs exactly one mode (issue #825). The contract is fetched on demand via
 * get_knowledge(kind="op-spec", topic="<mode>") and repeated in the error a
 * call gets when a required parameter is missing.
 *
 * The dispatcher merges `{...args, ...args.params}` so flat calls keep working.
 *
 * tests/tools/generateObjectOpSpecs.test.ts guards mode coverage.
 */

/** Type + description for a single generate_object parameter, keyed by name. */
export const GENERATE_OBJECT_PARAM_SPECS: Record<string, { type: string; description: string }> = {
  // shared identity / placement
  name: {
    type: 'string',
    description:
      'REQUIRED. [pattern] element name (extensions: base element; form-datasource/control-extension: ' +
      'the FORM name). [scaffold] object name WITHOUT model prefix. [find-methods|relation-xpp|fields|' +
      'table-relation] the existing table name.',
  },
  modelName: {
    type: 'string',
    description: 'Model name from .mcp.json (auto-detected if omitted). NEVER use placeholders like "MyModel".',
  },
  projectPath: { type: 'string', description: '[scaffold] Path to .rnrproj file for model extraction.' },
  solutionPath: { type: 'string', description: '[scaffold] Path to solution directory (alternative to projectPath).' },
  // mode=pattern
  pattern: {
    type: 'string',
    description:
      'REQUIRED. CoC skeletons: class/table-extension, form-handler, form-datasource-extension ' +
      '(name=FormName, baseName=DataSourceName), form-control-extension (name=FormName, baseName=ControlName), ' +
      'map-extension. ssrs-report-full = Contract+DP+Controller; service-class-ais = CRUD service + contract. ' +
      'Extending a STANDARD report: report-dataset-extension (name=DP class, baseName=its temp table, ' +
      'optional datasetAccessor), report-custom-design (name=standard report, baseName=its controller, ' +
      'documentType, designName), report-menu-redirect (name=controller, baseName=your report, designName). ' +
      'Recipes with the metadata half: object_patterns(domain="report").\n' +
      'Also accepted but NOT in the published enum, because the byte budget is spent where the demand ' +
      'is: business-event, custom-service, custom-telemetry, feature-class, composite-entity, ' +
      'er-custom-function. Pass one by name if you want it (tests/tools/patternEnumParity.test.ts ' +
      'records why each stays unpublished).',
  },
  menuItemType: {
    type: 'string (display | action | output)',
    description: 'For the menu-item pattern: kind of menu item (display=form, action=class, output=report).',
  },
  baseName: {
    type: 'string',
    description:
      'event-handler: base class/table. form-datasource-extension: data source name (defaults to form name). ' +
      'form-control-extension: exact control name (find via get_object_info(objectType="form")).',
  },
  events: {
    type: 'string[]',
    description:
      'event-handler: the table events to handle, as DataEventType names them (Inserting, Inserted, ValidatingWrite, ' +
      'ModifiedField, …) — one method each. Default: Inserted and ValidatedWrite.',
  },
  className: {
    type: 'string',
    description:
      '[pattern] systest: the name of the test class (default <target>Test). CoC patterns under a configured extension class name format: the full class name (ending in ' +
      '_Extension) the user chose for a case no format covers (form data source/control, map …) — the reply asks for it.',
  },
  targetObject: {
    type: 'string',
    description: 'For the menu-item and security-privilege patterns: target form/class/report name.',
  },
  testMethods: {
    type: 'string[]',
    description:
      'systest: target methods to write a test for — one [SysTestMethod] each. ' +
      'Every generated test fails until its assertion is written, which is what makes the ' +
      'first run meaningful. Read the method names from get_object_info, or let ' +
      'prepare(mode="test", objectName="<target>") list them.',
  },
  attributes: {
    type: 'string[]',
    description:
      'systest: extra attributes, written exactly as in source ("SysTestGranularity(SysTestGranularity::Unit)", '
      + '"SysTestCheckInTest"). Placement is handled for you and is MEASURED, not chosen: across the 884 shipped '
      + 'test classes SysTestGranularity, SysTestCaseConfigurationKeyConstraint, SysTestCaseUseSingleInstance and '
      + 'SysTestCaseDataDependency sit on the CLASS, while SysTestCheckInTest sits on the METHODS beside '
      + 'SysTestMethod (1,616 of 1,622). The class block is emitted stacked inside ONE bracket pair, which is the '
      + 'shipped shape — separate stacked pairs on a member are a compile error. See '
      + 'get_knowledge(topic="systest-attributes") for what shipped tests actually carry, and for the list the '
      + 'catalogue advertises that no shipped test uses.',
  },
  arrange: {
    type: '"buffer" | "atl"',
    description:
      'systest: where the fixtures come from. "buffer" (default) declares the buffer and calls initValue(). '
      + '"atl" opens with AtlDataRootNode::construct() and, when ATL ships a node for the target table, the exact '
      + 'accessor path read from the AOT — including the .record() that turns the AtlEntity wrapper into a buffer, '
      + 'which is the step everyone forgets. Requires the ATL packages in the model Descriptor (ATLApplicationSuite, '
      + 'AtlFoundation, and AtlPersonnel / AtlCostAccounting for hcm / costAccounting); without them the failure is '
      + 'on data.invent(), not on the class. prepare(mode="test") reports whether the model has them.',
  },
  testTargetType: {
    type: '"class" | "table" | "coc" | "event-handler" | "service" | "report-dp"',
    description:
      'systest: what `name` denotes (default "class"). It decides the SHAPE of the test, and the ' +
      'shapes are not interchangeable — each observes the behaviour somewhere different. ' +
      '"table": a buffer with initValue(), assertFalse(buffer.validateWrite()) for the verdict and ' +
      'assertExpectedInfoLogMessage() for the reason (table rules report through the infolog, they ' +
      'do not throw), plus an ACCEPTING case beside the rejecting one. Use it for validateWrite / ' +
      'validateField / insert / update, INCLUDING the ones an [ExtensionOf] class wraps. ' +
      '"coc": a class-method wrapper, tested through the BASE class — naming the _Extension class ' +
      'proves nothing, because CoC is transparent and a wrapper is only observable through the ' +
      'method it wraps. "event-handler": performs the write and reads back what the handler ' +
      'changed, since a handler fires out of band and cannot return a value. "service": calls a ' +
      'SysOperation service directly with a hand-built contract (name the contract in `baseName`) — ' +
      'no controller, no dialog, no batch queue. "report-dp": a report data provider, driven through a ' +
      'contract and processReport() with the staged rows read back via the dataset getter — name the ' +
      'getter in `datasetAccessor`, it carries [SRSReportDataSetAttribute] and cannot be derived. ' +
      'prepare(mode="test") reports which kind the target is and emits this parameter for you.',
  },
  serviceMethod: {
    type: 'string',
    description: 'sysoperation: service method the Controller calls (default "process").',
  },
  datasetAccessor: {
    type: 'string',
    description:
      'report-dataset-extension: the data provider method returning the dataset buffer — the one ' +
      'carrying [SRSReportDataSetAttribute(tableStr(<TmpTable>))]. It CANNOT be derived from the table ' +
      'name (the platform ships "geAssetBarCodeTmp"), so read it with get_object_info. Given it, you get ' +
      'the bulk [PostHandlerFor] shape; omit it for the per-row [DataEventHandler], which needs no accessor.',
  },
  documentType: {
    type: 'string',
    description:
      'report-custom-design: the PrintMgmtDocumentType literal to override, e.g. "SalesOrderInvoice".',
  },
  designName: {
    type: 'string',
    description:
      'report-custom-design / report-menu-redirect: the DESIGN name inside the AxReport (commonly ' +
      '"Report", but read it off the report — ssrsReportStr checks it at compile time).',
  },
  // mode=scaffold
  objectType: { type: 'string (table | form | report)', description: 'REQUIRED. Kind of object to generate.' },
  label: { type: 'string', description: 'Optional label for the generated object.' },
  caption: {
    type: 'string',
    description: 'Optional caption/title (form: window title; report: human-readable report title). ' +
      'Pass a label ID ("@Module:LabelId") to also label the objects: for a report it becomes the ' +
      'Label of the tmp table and the output menu item. Prose titles the RDL header only — a Label ' +
      'property must hold a label ID, so anything else leaves those objects unlabelled rather than ' +
      'earning them a BPErrorLabelIsText.',
  },
  packagePath: { type: 'string', description: 'Base packages directory path.' },
  tableGroup: {
    type: 'string',
    description:
      'Business role (TableGroup enum): Main, Transaction, Parameter, Group, WorksheetHeader/WorksheetLine, ' +
      'Reference, Miscellaneous, Framework. ⛔ NEVER pass "TempDB"/"InMemory" here — that is tableType.',
  },
  tableType: {
    type: 'string',
    description: 'Storage type: Regular (default, omit), TempDB, InMemory. ⛔ NEVER pass as tableGroup.',
  },
  generateCommonFields: {
    type: 'boolean',
    description: 'Auto-generate common fields based on table group patterns.',
  },
  preview: { type: 'boolean', description: 'Return the XML without writing to disk.' },
  dataSource: { type: 'string', description: 'Table name for the primary datasource (the PARENT table of a parent/child form).' },
  linesTable: {
    type: 'string',
    description:
      '[scaffold:form, DetailsTransaction] The LINES table: it gets a second data source joined to the header ' +
      '(JoinSource, Delayed link) and its fields fill the lines grid. It must exist and carry a relation to ' +
      'dataSource. Omit it and the table with a relation to the header is used when exactly one has; with none or ' +
      'several the call is refused with the candidates, nothing is written.',
  },
  linesDataSource: {
    type: 'string',
    description: '[scaffold:form, DetailsTransaction] Lines data source name (defaults to the lines table name, which is what shipped forms use).',
  },
  childDataSource: {
    type: 'string',
    description:
      'Parent/child and header+lines forms: the CHILD table (alias linesTable). A second data source is created, ' +
      'joined to the parent (JoinSource, no LinkType, InsertIfEmpty No: the link comes from the child table\'s relation ' +
      'to the parent, as on shipped TaskParentChild forms), and the second grid is bound to it with one column per ' +
      'field. Both data sources list the fields their grid binds.',
  },
  childJoinField: {
    type: 'string',
    description: 'With childDataSource: the child field that points at the parent; checked against the child table.',
  },
  parentCaption: { type: 'string', description: 'With childDataSource: label id (@File:Id) for the parent tab page. Default: the parent table\'s label.' },
  childCaption: { type: 'string', description: 'With childDataSource: label id (@File:Id) for the child tab page. Default: the child table\'s label.' },
  readOnly: {
    type: 'boolean',
    description: 'AllowCreate / AllowEdit / AllowDelete = No on every data source (a read-only list).',
  },
  sortField: {
    type: 'string',
    description:
      'A field of the parent table (or CreatedDateTime / ModifiedDateTime / CreatedBy / ModifiedBy / RecId when the ' +
      'table has it): the form\'s init() sorts the list by it.',
  },
  sortDescending: { type: 'boolean', description: 'With sortField: sort descending.' },
  callerRangeField: {
    type: 'string',
    description:
      'A parent field holding the RecId of the record the form is opened from: init() adds a range on it when the ' +
      'form is opened from another form.',
  },
  formPattern: {
    type: 'string',
    description:
      'Form pattern: SimpleList, SimpleListDetails, DetailsMaster, DetailsTransaction, Dialog, DropDialog, ' +
      'TableOfContents, Lookup, ListPage, Workspace.',
  },
  cloneFrom: {
    type: 'string',
    description:
      'PREFERRED: clone a reference form\'s XML re-bound via tableMapping (methods stripped; fields missing ' +
      'on target tables dropped and reported).',
  },
  tableMapping: {
    type: 'object (string → string)',
    description: 'With cloneFrom: sourceTable → targetTable map, e.g. {"CustGroup": "MyRentalGroup"}.',
  },
  includeMethodStubs: {
    type: 'boolean',
    description: 'Inject pattern-appropriate lifecycle method stubs with TODO markers.',
  },
  generateControls: {
    type: 'boolean',
    description:
      'Default TRUE: the datasource fields are bound into the pattern\'s grid and detail groups. ' +
      'Pass false to get the pattern\'s containers EMPTY and place every field yourself via add-control.',
  },
  fields: {
    type: 'array of {name, edt?, enumType?, type?, dataType?, label?, mandatory?}',
    description:
      'Structured field specs; takes priority over fieldsHint. PREFER for enum-backed fields or an explicit ' +
      'EDT — a bare name cannot express either. edt = explicit EDT (omit to auto-resolve from the name); ' +
      'enumType = enum name (AxTableFieldEnum); type = base type (String/Integer/Int64/Real/Date/UtcDateTime/' +
      'Guid); dataType = [scaffold:report] .NET type, e.g. "System.Double".',
  },
  contractParams: {
    type: 'array of {name, type?, label?, mandatory?}',
    description: 'Dialog parameters for the Contract class. type = X++ EDT or primitive (e.g. "TransDate").',
  },
  additionalDatasets: {
    type: 'array of {name, fieldsHint?, fields?}',
    description:
      'Multi-dataset report: each entry adds a TempDB TmpTable + a get<Table>() DP method. name = suffix ' +
      '("Header" → <Report>HeaderTmp).',
  },
  generateController: { type: 'boolean', description: 'Generate the Controller class (default: true).' },
  aotQuery: {
    type: 'string',
    description: 'AOT query name — DP gains [SRSReportQueryAttribute] and a query-based processReport() via this.parmQuery().',
  },
  callerTableName: {
    type: 'string',
    description: 'Caller record table (e.g. "CustTable") — Controller pre-fills the contract from args.record() in prePromptModifyContract().',
  },
  preProcess: {
    type: 'boolean',
    description: 'DP extends SrsReportDataProviderPreProcessTempDB (long-running reports: data staged on the AOS before the render request; TempDB pairing, [SRSReportParameterAttribute] kept, no extra hook method — processReport() is the pre-processing step).',
  },
  controllerType: {
    type: 'string',
    description: '"simple" (default — SrsReportRunController) or "printMgmt" (SrsPrintMgmtController with the abstract runPrintMgmt() implemented and an initPrintMgmtReportRun() whose PrintMgmtReportRun::construct(hierarchy, node, documentType) placeholders you replace — there is no parmPrintMgmtDocType).',
  },
  uiBuilder: {
    type: 'boolean',
    description: 'Also emit a <Name>UIBuilder class (extends SrsReportDataContractUIBuilder) and bind it on the contract via [SysOperationContractProcessing] — for custom dialog lookups/events.',
  },
  designStyle: {
    type: 'string',
    description: 'RDL design pattern: "SimpleList" (default) or "GroupedWithTotals".',
  },
  copyFrom: { type: 'string', description: 'Copy structure from an existing object (forms: prefer cloneFrom).' },
  fieldsHint: {
    type: 'string',
    description:
      'Comma-separated field names; EDTs auto-suggested from the index. ⚠️ EDTs/enums created this session ' +
      'are not yet indexed — call update_symbol_index first, else those fields default to String255.',
  },
  // mode=find-methods
  keyFields: {
    type: 'array of string',
    description: 'Explicit key field names (order matters); overrides index detection.',
  },
  includeExists: { type: 'boolean', description: 'Emit exists() (default true).' },
  includeFindRecId: { type: 'boolean', description: 'Emit findRecId() (default true).' },
  // mode=relation-xpp
  relationName: { type: 'string', description: 'One relation to convert. Omit = all relations.' },
  style: { type: 'string (select | query | both)', description: 'select | query | both (default).' },
  // mode=fields
  fieldGroup: {
    type: 'string',
    description: 'Field-group name — emits an AxTableFieldGroup listing the new fields.',
  },
};

export interface GenerateObjectModeSpec {
  /** Params whose absence makes the call a guaranteed error. */
  required: string[];
  /** Params the mode understands beyond the required ones. */
  optional: string[];
  /** Mode-level guidance that used to live in the published schema. */
  note?: string;
}

/**
 * Per-mode parameter specs. `scaffold` splits by objectType because the three
 * scaffolds share almost nothing — `scaffold:form` is the spec a form call needs.
 */
export const GENERATE_OBJECT_MODE_SPECS: Record<string, GenerateObjectModeSpec> = {
  pattern: {
    required: ['name', 'pattern'],
    optional: [
      'menuItemType', 'baseName', 'targetObject', 'serviceMethod', 'testMethods', 'testTargetType',
      'modelName', 'datasetAccessor', 'documentType', 'designName', 'className', 'events', 'arrange', 'attributes',
    ],
    note:
      'Text only, no write. Call analyze_code(mode="patterns") first, then generate_object(mode="pattern"), ' +
      'then d365fo_file(action="create") to write the result.',
  },
  scaffold: {
    required: ['name', 'objectType'],
    optional: ['modelName', 'projectPath', 'solutionPath', 'copyFrom'],
    note:
      'objectType selects the scaffold; ask for the one you need — topic="scaffold:table", ' +
      '"scaffold:form" or "scaffold:report".',
  },
  'scaffold:table': {
    required: ['name'],
    optional: [
      'label', 'tableGroup', 'tableType', 'generateCommonFields', 'preview',
      'fields', 'fieldsHint', 'copyFrom', 'modelName', 'projectPath', 'solutionPath',
    ],
    note:
      'fields[{name,edt?,type?,enumType?,enumValues?,stringSize?,label?}]: an EDT or enum a field names that does not ' +
      'exist is created first, and a field with only a primitive type gets an EDT named after it (or the existing ' +
      'one of that name and base type). Listed in the reply. autoCorrect=false skips this.',
  },
  'scaffold:form': {
    required: ['name'],
    optional: [
      'caption', 'dataSource', 'linesTable', 'linesDataSource', 'childDataSource', 'childJoinField', 'parentCaption', 'childCaption', 'readOnly',
      'sortField', 'sortDescending', 'callerRangeField', 'formPattern', 'cloneFrom', 'tableMapping',
      'includeMethodStubs', 'generateControls', 'label', 'copyFrom',
      'modelName', 'projectPath', 'solutionPath',
    ],
    note:
      'cloneFrom + tableMapping is the highest-fidelity route — it re-binds a real reference form. For two NEW tables ' +
      '(where the clone check refuses because the field names differ) use formPattern="TaskParentChild" with ' +
      'dataSource=<parent table> and childDataSource=<child table> (add readOnly=true for a read-only list): both data ' +
      'sources, a grid per table with one column per field, system fields skipped. A child table with no relation to ' +
      'the parent is reported.',
  },
  'scaffold:report': {
    required: ['name'],
    optional: [
      'caption', 'packagePath', 'fields', 'fieldsHint', 'contractParams', 'additionalDatasets',
      'generateController', 'designStyle', 'copyFrom', 'modelName', 'projectPath', 'solutionPath',
      'aotQuery', 'callerTableName', 'preProcess', 'controllerType', 'uiBuilder',
    ],
    note: 'Pattern recipes (roster + when-to-use): object_patterns(domain="report").',
  },
  'find-methods': {
    required: ['name'],
    optional: ['keyFields', 'includeExists', 'includeFindRecId'],
    note: 'name = the existing table; keys come from its primary/unique index unless keyFields is given.',
  },
  'relation-xpp': {
    required: ['name'],
    optional: ['relationName', 'style'],
    note: 'name = the existing table. Inverse of mode="table-relation".',
  },
  fields: {
    required: ['name'],
    optional: ['fields', 'fieldsHint', 'fieldGroup'],
    note: 'Emits AxTableField XML with auto-resolved EDTs. Pass fields[] OR fieldsHint.',
  },
  'table-relation': {
    required: ['name'],
    optional: ['fields'],
    note: 'name = the existing table. fields omitted = scan every EDT-referencing field.',
  },
};

/** Required params for a mode ([] for unknown modes). */
export function getGenerateObjectRequiredParams(mode: string): string[] {
  return GENERATE_OBJECT_MODE_SPECS[mode]?.required ?? [];
}

function renderParamLine(name: string, marker: string): string {
  const spec = GENERATE_OBJECT_PARAM_SPECS[name];
  if (!spec) return `  ${marker} ${name}`;
  return `  ${marker} ${name} (${spec.type}): ${spec.description}`;
}

/**
 * Full parameter spec for one generate_object mode — names, types, descriptions.
 * Used by the op-spec lookup and by the missing-parameter error, so a failed
 * call carries everything needed to retry correctly.
 */
export function renderGenerateObjectSpec(mode: string): string {
  const spec = GENERATE_OBJECT_MODE_SPECS[mode];
  if (!spec) {
    return (
      `Unknown generate_object mode '${mode}'. Valid topics: ` +
      `${Object.keys(GENERATE_OBJECT_MODE_SPECS).join(', ')}.`
    );
  }
  const lines = [
    `Parameter spec for generate_object(mode="${mode.split(':')[0]}") — pass anything beyond ` +
    `mode/name/pattern/objectType/modelName NESTED inside \`params\` ` +
    `(strict MCP clients drop undeclared top-level keys). ` +
    `Re-fetch: get_knowledge(kind="op-spec", topic="${mode}").`,
    ...spec.required.map(p => renderParamLine(p, 'REQUIRED')),
    ...spec.optional.map(p => renderParamLine(p, 'optional')),
  ];
  if (spec.note) lines.push(`Note: ${spec.note}`);
  return lines.join('\n');
}
