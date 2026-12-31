/**
 * d365fo_file modify-operation parameter specs — the single source of truth
 * for op-specific parameters (names, types, descriptions).
 *
 * The wire schema only advertises a free-form `params` object (see
 * src/server/toolSchemas/d365foFile.ts); when a modify call misses a required
 * parameter, the error returns the COMPLETE spec for that operation via
 * renderOpSpec(). The dispatcher merges `{...args, ...args.params}` so flat
 * calls keep working.
 *
 * tests/utils/toolInventory.test.ts guards that every advertised modify param
 * has an entry here; tests/tools/d365foFileOpSpecs.test.ts guards op coverage.
 */

// Specs of the operations that moved to the registry (write/ops/), spliced in below in place.
import { TABLE_OP_SPECS } from '../write/ops/table/specs.js';
import { METHOD_OP_SPECS } from '../write/ops/methods/specs.js';
import { ENUM_OP_SPECS } from '../write/ops/enum/specs.js';
import { SECURITY_OP_SPECS } from '../write/ops/security/specs.js';
import { FORM_OP_SPECS } from '../write/ops/form/specs.js';
import { SERVICE_OP_SPECS } from '../write/ops/service/specs.js';
import { MENU_OP_SPECS } from '../write/ops/menu/specs.js';
import { isWorkflowProviderType } from '../xml/workflowProviderXml.js';

/** Type + description for a single op parameter, keyed by parameter name. */
export const D365FO_FILE_PARAM_SPECS: Record<string, { type: string; description: string }> = {
  // methods
  methodName: {
    type: 'string',
    description:
      'Method name. add-method/add-display-method: derived from the source signature when omitted; ' +
      'remove-method: required. replace-code: optional scope — for form control overrides use ' +
      '"ControlName.methodName" (e.g. "PostButton.clicked"). add-service-operation: the method of the ' +
      'service class to call, operationName when omitted.',
  },
  methodCode: {
    type: 'string',
    description:
      'Alias of sourceCode — full X++ method source incl. modifiers/attributes. A bare body gets its ' +
      'signature assembled from methodModifiers/methodReturnType/methodName/methodParameters.',
  },
  sourceCode: {
    type: 'string',
    description:
      'Full X++ method source incl. modifiers/attributes (top-level core param; alias: methodCode). ' +
      'add-method may carry several methods — they are split and added one <Method> at a time.',
  },
  methodModifiers: { type: 'string', description: 'e.g. "public static"' },
  methodReturnType: { type: 'string', description: 'e.g. "void", "str", "boolean"' },
  methodParameters: { type: 'string', description: 'e.g. "str _param1, int _param2"' },
  oldCode: {
    type: 'string',
    description:
      'Exact existing X++ snippet to find (whitespace-trimmed match); methodName scopes the search to ' +
      'that method\'s Source block.',
  },
  newCode: {
    type: 'string',
    description: 'Replacement for the first occurrence of oldCode; pass "" to delete the snippet.',
  },
  // table delete actions
  deleteActionName: {
    type: 'string',
    description: 'Delete action name — conventionally the related table name.',
  },
  deleteActionTable: {
    type: 'string',
    description: 'Related table the delete action applies to (defaults to deleteActionName).',
  },
  deleteActionType: {
    type: 'string (None | Restricted | Cascade | CascadeRestricted)',
    description: 'Delete action to take on the related table. Defaults to Restricted.',
  },
  deleteActionRelation: {
    type: 'string',
    description:
      'The RELATION linking the two tables, by name. Do not assume which side declares it: in ' +
      'shipped metadata it is usually the relation on the RELATED table pointing back at this one ' +
      '(DMFDataSource\u2019s delete action on DMFPublishedEntity names the relation declared on ' +
      'DMFPublishedEntity), but the reverse ships too (AxKPITable names a relation on itself). ' +
      'Read the related table with get_object_info(options:{relations:true}) and use the name you ' +
      'find. Optional \u2014 without it xppbp reports BPUpgradeMetadataDeleteAction ("has no ' +
      'explicit relation set"). A relation named here must NOT carry its own OnDelete: xppc fails ' +
      'the table ("The delete action is specified in both the DeleAction node, and the OnDelete ' +
      'property of the relation") for Restricted, Cascade and CascadeRestricted alike, and the ' +
      'create default is Restricted. The call is refused with the fix when it finds one; a ' +
      'relation created with onDelete:"None" (or cleared with add-relation relationOnDelete:"None") ' +
      'is accepted.',
  },
  // tags
  tags: {
    type: 'string | string[]',
    description:
      'Tag label (any text: ticket key, project, feature) written as <Tags> on the element an add-* adds or ' +
      'modify-field / modify-enum-value edits. "A, B" or ["A","B"]. Omitted: D365FO_DEFAULT_TAG applies to an ' +
      'add, never over an existing tag; "" = none (on a modify: removes). Object: modify-property propertyPath="Tags".',
  },
  tagsMode: {
    type: 'string (replace | add | remove)',
    description: 'With an explicit tags: replace (default), add to, or remove from the existing tags.',
  },
  // table fields
  fieldName: { type: 'string', description: 'Field name.' },
  fieldNewName: {
    type: 'string',
    description: 'New field name (index DataField refs and TitleField1/2 are fixed automatically).',
  },
  fieldType: {
    type: 'string',
    description:
      'EDT name for the field (e.g. "InventQty", "WHSZoneId", "TransDate"). For modify-field: new EDT to set.',
  },
  fieldBaseType: {
    type: 'string (String | Integer | Real | Date | DateTime | Int64 | GUID | Enum | Container)',
    description:
      'Base type selecting the XML element for add-field (e.g. edt "InventQty" + "Real" → AxTableFieldReal). ' +
      'Auto-resolved from the symbol index when omitted — pass explicitly when the EDT is not indexed yet.',
  },
  fieldMandatory: { type: 'boolean', description: 'Mark the field Mandatory=Yes.' },
  fieldLabel: {
    type: 'string',
    description:
      'Field label. On an ENUM field it must be a different label ID than the enum\'s own label — ' +
      'BPErrorFieldLabelIsCopyOfEnumLabel rejects the copy. Same visible text is fine, so create both ' +
      'IDs in the one labels(action="create", labels=[…]) batch that creates the enum labels.',
  },
  fieldHelpText: { type: 'string', description: 'Field help text.' },
  fieldGroupPrompt: {
    type: 'string',
    description:
      'Field GroupPrompt: the caption the field shows inside a field group (outside one, the Label is used). ' +
      'Label id ("@File:Id") or raw text, which becomes a label like fieldLabel. Table and table-extension ' +
      'fields only; on modify-field an empty string removes it.',
  },
  fieldEnumType: {
    type: 'string',
    description:
      'Enum name for an enum-typed field. On add-field this is all an enum field needs — ' +
      'it writes AxTableFieldEnum + EnumType, no EDT.',
  },
  fieldStringSize: { type: 'string', description: 'String size to set on a string-typed field (on add-field: of the EDT created for it).' },
  fieldEnumValues: {
    type: 'array of string | {name,label?}',
    description: 'add-field: the values of the enum created when fieldEnumType does not exist yet. Each gets a label.',
  },
  autoCorrect: {
    type: 'boolean (default true)',
    description:
      'Apply a correction the server has already fully determined — one valid reading only — and report ' +
      'it as a "Note:" line in the result, instead of failing the call. false = strict: every such case ' +
      'errors again (deterministic callers, eval harness).',
  },
  fieldAllowEdit: {
    type: 'boolean',
    description: 'modify-field: false writes <AllowEdit>No</AllowEdit> (e.g. staging key fields).',
  },
  fieldAllowEditOnCreate: {
    type: 'boolean',
    description: 'modify-field: false writes <AllowEditOnCreate>No</AllowEditOnCreate> (e.g. staging key fields that must not be editable on create).',
  },
  fieldIgnoreEdtRelation: {
    type: 'boolean',
    description: 'modify-field: true writes <IgnoreEDTRelation>Yes</IgnoreEDTRelation> (EDT with a relation).',
  },
  computedFieldMethod: {
    type: 'string',
    description: 'modify-field on a data-entity: static method name; the mapped field becomes a computed field using it.',
  },
  dataField: {
    type: 'string',
    description:
      'add-field on a data-entity(-extension) or a view: source table field name for the mapped/bound field ' +
      '(e.g. "MyField"). Entities: required alongside dataSource. Views: defaults to fieldName. Used ' +
      'instead of fieldType/fieldBaseType — neither a mapped field nor a view field has an EDT of its own.',
  },
  unmapped: {
    type: 'boolean',
    description:
      'add-field on a data-entity(-extension): add an UNMAPPED field (AxDataEntityViewUnmappedField<Type>; own type via ' +
      'fieldType / fieldBaseType / fieldEnumType, no dataField/dataSource, filled in code). Required: a bare fieldType does not ' +
      'select it. The staging table needs the same field.',
  },
  dataSource: {
    type: 'string',
    description:
      'add-field on a data-entity(-extension) or a view: the data source the field reads from — a data ' +
      'source NAME of the entity or view, not necessarily its table (e.g. "MyTable"). Required. ' +
      'add-part: the form data source the part follows (optional).',
  },
  fields: {
    type: 'array of { name, edt?, type?, mandatory?, label? }',
    description:
      'Full replacement field list (atomic — replaces ALL fields; for corrupted field names). ' +
      'Always pass type = the base type (String/Real/Integer/Date/DateTime/Int64/GUID/Enum) alongside edt ' +
      'so the correct XML element is used, e.g. { name: "TransQty", edt: "InventQty", type: "Real" }.',
  },
  // properties
  propertyPath: {
    type: 'string',
    description:
      'Property name to set. Supported names by objectType:\n' +
      '    table: TableGroup, TitleField1/2, TableType (TempDB/InMemory/RegularTable), CacheLookup, ' +
      'ClusteredIndex, PrimaryIndex, ReplacementKey, SaveDataPerCompany, Label, Extends, SystemTable, FormRef (a display menu item).\n' +
      '    table-extension (stored as <AxPropertyModification>): the table names above plus ' +
      'ModifiedDateTime, CreatedDateTime, ModifiedBy, CreatedBy (Yes/No), CountryRegionCodes ("CZ,SK").\n' +
      '    edt: Extends, StringSize, Label, HelpText, ReferenceTable, ReferenceField (the related field ' +
      'of the EDT\'s table reference: "AccountNum" once ReferenceTable is set, or "CustTable.AccountNum" ' +
      'to set table and field in one call).\n' +
      '    class: Extends, Implements, Abstract, Final (of the class header).\n' +
      '    form: a Design property (Caption, Pattern).\n' +
      '    A path goes to one member, every part of it checked: "Fields.AccountNum.Label". Any plain-value property of that member.\n' +
      '    Example: propertyPath="TableGroup" propertyValue="Group".',
  },
  propertyValue: { type: 'string', description: 'New property value.' },
  // form controls
  controlName: {
    type: 'string',
    description:
      'add-control: name of the new form control — MUST match the field name in the table extension so ' +
      'the binding works. remove-control: <Name> of the existing control to delete, at any depth in the ' +
      'design.',
  },
  parentControl: {
    type: 'string',
    description:
      'Existing parent tab/group in the base form (e.g. "TabGeneral"). Fuzzy names are auto-resolved ' +
      'against the base form; find the exact name via get_object_info(objectType="form", options={searchControl:"…"}).',
  },
  controlDataSource: {
    type: 'string',
    description: 'Data source name for the control binding (e.g. "CustTable").',
  },
  controlDataField: {
    type: 'string',
    description: 'Data field for the binding — must already exist in the table/table extension.',
  },
  controlType: {
    type: 'string',
    description:
      'String (default), Integer, Real, CheckBox (NoYes/boolean), ComboBox (enums), Date, DateTime, ' +
      'Int64, Group, TabPage (parent must be a Tab control), Button, CommandButton, MenuFunctionButton, ReferenceGroup (controlDataField becomes its ' +
      'ReferenceField). Auto-picked from the EDT base type when controlDataField is provided, and ' +
      'ReferenceGroup for a surrogate foreign key, as the form designer does. Any other type is refused.',
  },
  controlLabel: { type: 'string', description: 'Optional label (caption) for the new control — a label id such as "@MyModel:MyCaption".' },
  controlPattern: {
    type: 'string',
    description:
      'form-extension: <Pattern> of a new Group or TabPage, e.g. "FieldsFieldGroups". A TabPage defaults to ' +
      'FieldsFieldGroups 1.1 (what the form designer writes); "none" writes no pattern.',
  },
  controlPatternVersion: {
    type: 'string',
    description: 'form-extension: <PatternVersion> to go with controlPattern. Defaults to "1.1" for FieldsFieldGroups.',
  },
  controlChildren: {
    type: 'array of { controlName, controlType?, controlDataSource?, controlDataField?, controlLabel?, controlPattern?, controlPatternVersion?, controlChildren? }',
    description:
      'form-extension: controls to create INSIDE the new one in the same write, nested the way the designer ' +
      'nests them. controlName is required on every entry (an explicit, meaningful name, never FormGroupControl1). ' +
      'An entry with controlChildren and no controlType is a Group; one with only a controlDataField gets the ' +
      'control type of that field.',
  },
  newControlName: { type: 'string', description: 'rename-control: the new name of the control (controlName is the current one).' },
  newObjectName: { type: 'string', description: 'rename-object: the new name of the object (objectName is the current one), as written: no prefix is added.' },
  dryRun: { type: 'boolean', description: 'rename-object, move-object: true (default) only lists the planned edits, false applies them.' },
  targetModel: { type: 'string', description: 'move-object: the custom model to move the object into.' },
  positionType: {
    type: 'string',
    description:
      'AfterItem (needs previousSibling) | Begin | End. Omit to append at the end of the parent. ' +
      'End is the default and is not written to the file; anything else is refused.',
  },
  previousSibling: {
    type: 'string',
    description:
      'Name of the sibling control to position after. Implies positionType=AfterItem when that is omitted.',
  },
  baseFormName: {
    type: 'string',
    description:
      'Base form of a form extension, for resolving parentControl (add-control) and checking the form\'s ' +
      'DataSourceQuery (add-data-source) — pass only when auto-detection from the extension name fails.',
  },
  // table methods / display methods
  tableMethodType: {
    type: 'string (find | exist | findByRecId | validateWrite | validateDelete | initValue)',
    description:
      'Standard method to auto-generate; find/exist also need tableKeyField. ' +
      'Omit and pass methodName+sourceCode for a custom method.',
  },
  tableKeyField: {
    type: 'string',
    description: 'Primary key field for find/exist (e.g. "ItemId").',
  },
  displayMethodReturnEdt: {
    type: 'string',
    description:
      'Return EDT (e.g. "Name") — auto-generates a stub with methodName. Omit and pass sourceCode for a custom body.',
  },
  // indexes
  indexName: { type: 'string', description: 'Index name.' },
  indexFields: {
    type: 'array of { fieldName, includedColumn? (boolean) }',
    description:
      'Fields that make up the index, always ascending (metadata has no sort direction). includedColumn:true = covering column (stored in the index, not keyed on), ' +
      'written after the key fields; at least one key field; not on the ClusteredIndex.',
  },
  indexAllowDuplicates: { type: 'boolean', description: 'Allow duplicates (default: false = unique).' },
  indexAlternateKey: { type: 'boolean', description: 'Mark the index as an alternate key.' },
  indexEnabled: { type: 'boolean', description: 'Whether the index is enabled (default: true).' },
  indexValidTimeStateKey: {
    type: 'boolean',
    description:
      'Date-effective tables only: mark this index as the ValidTimeStateKey (ValidTimeStateFieldType = Date/UtcDateTime ' +
      'requires a unique AlternateKey index over the business key + ValidFrom + ValidTo carrying this flag — xppc rejects the table without it).',
  },
  indexValidTimeStateMode: { type: 'string', description: '"Gap" or "NoGap" — the valid-time-state mode of that key index.' },
  // relations
  relationName: { type: 'string', description: 'Relation name.' },
  relatedTable: { type: 'string', description: 'Related (foreign key) table name. On a data-entity: the related ENTITY name.' },
  relationConstraints: {
    type: 'array of { fieldName, relatedFieldName }',
    description: 'Field constraints (local field = related field pairs).',
  },
  constraints: {
    type: 'array of { field, relatedField }',
    description:
      'Alias of relationConstraints. The bridge error message uses this spelling; ' +
      'both {field, relatedField} and {fieldName, relatedFieldName} are accepted.',
  },
  // Value sets are the metamodel enums themselves (verified on platform 7.0.7858.27);
  // anything outside them is rejected by the bridge with the legal list, not dropped.
  relationCardinality: {
    type: 'string',
    description:
      'Local-side cardinality: ZeroOne | ExactlyOne | ZeroMore | OneMore | NotSpecified (default: ZeroMore).',
  },
  relatedTableCardinality: {
    type: 'string',
    description: 'Related-side cardinality: ZeroOne | ExactlyOne | NotSpecified (default: ExactlyOne).',
  },
  relationshipType: {
    type: 'string',
    description:
      'Association | Composition | Aggregation | Link | Specialization | NotSpecified (default: Association).',
  },
  role: {
    type: 'string',
    description:
      'add-relation on a data-entity: <Role>, the name of the navigation property the relation adds to the RELATED entity. ' +
      'For OData $expand from a parent to its lines: Composition on the CHILD entity, role = the collection navigation ' +
      'property name on the parent.',
  },
  relatedEntityRole: {
    type: 'string',
    description: 'add-relation on a data-entity: <RelatedDataEntityRole>, the navigation property name added to THIS entity (default: relationName when role is set).',
  },
  useDefaultRoleNames: {
    type: 'boolean',
    description: 'add-relation on a data-entity: <UseDefaultRoleNames>. Default false (No) when role / relatedEntityRole is given, else not written.',
  },
  validate: {
    type: 'boolean',
    description: 'add-relation: <Validate>Yes|No</Validate> on a data-entity, table or table-extension relation. Not written when omitted (platform default). On a table / table-extension relation that already exists it sets only Validate.',
  },
  relationOnDelete: {
    type: 'string',
    description:
      'None | Restricted | Cascade | CascadeRestricted. On a relation that already exists it sets only OnDelete.',
  },
  // field groups
  fieldGroupName: { type: 'string', description: 'Field group name.' },
  fieldGroupFields: {
    type: 'array of string',
    description: 'Initial field names (may be empty — add later with add-field-to-field-group).',
  },
  fieldGroupLabel: { type: 'string', description: 'Field group label (optional).' },
  extendBaseFieldGroup: {
    type: 'boolean',
    description:
      'table-extension only: true = extend an existing base-table group (<FieldGroupExtensions>); ' +
      'false = add to a group defined in the extension.',
  },
  // table mappings (AxMap membership)
  mapName: { type: 'string', description: 'Name of the AxMap the table takes part in.' },
  mappingTable: { type: 'string', description: 'Mapped table name (defaults to mapName).' },
  mappingConnections: {
    type: 'array of {mapField, mapFieldTo}',
    description: 'Field pairings: mapField is on the MAP, mapFieldTo on this table. Both required.',
  },
  // form data sources
  dataSourceName: { type: 'string', description: 'Data source reference name (e.g. "MyTable_1").' },
  dataSourceTable: { type: 'string', description: 'Base table for the data source (e.g. "MyTable").' },
  joinSource: {
    type: 'string',
    description: 'Optional existing data source on the form to join the new one to.',
  },
  linkType: {
    type: 'string',
    description:
      'Optional join/link type when joinSource is set: InnerJoin | OuterJoin | ExistJoin | NotExistJoin | ' +
      'Delayed | Active | Passive. On a data-entity it is the query join mode (InnerJoin default, ' +
      'OuterJoin, ExistsJoin, NoExistsJoin).',
  },
  joinField: {
    type: 'string',
    description:
      'add-data-source on a data-entity: the field of the JOIN (parent) datasource the relation starts ' +
      'from (e.g. "DefaultDimension" on AssetTrans). Required with relatedField.',
  },
  relatedField: {
    type: 'string',
    description:
      'add-data-source on a data-entity: the field of the NEW datasource\'s table it joins to ' +
      '(e.g. "RecId" on DimensionSetEntity). Required with joinField.',
  },
  dataSourceReadOnly: {
    type: 'boolean',
    description: 'add-data-source on a data-entity: write <IsReadOnly>Yes</IsReadOnly> on the new datasource.',
  },
  useRelations: {
    type: 'boolean',
    description:
      'add-data-source on a query-extension: true writes <UseRelations>Yes</UseRelations> and no relation — ' +
      'the kernel joins on the relation of the two tables. Instead of joinField + relatedField or relationName.',
  },
  dynamicFields: {
    type: 'boolean',
    description:
      'add-data-source on a query-extension or data-entity: false selects no fields (list them with ' +
      'add-query-field); default true writes <DynamicFields>Yes</DynamicFields>.',
  },
  insertIfEmpty: {
    type: 'boolean',
    description:
      'add-data-source on a form/form-extension: false writes <InsertIfEmpty>No</InsertIfEmpty> — no empty ' +
      'record is created when the data source returns none (the usual choice for a joined, read-only ' +
      'source; 12,798 shipped form data sources set it, always to No). Omitted or true = platform default (Yes).',
  },
  // add-query-field
  dataSources: {
    type: 'string[]',
    description:
      'add-query-field: names of several data sources of the SAME query to receive the field in one ' +
      'all-or-nothing call (e.g. every branch of a union query). Combine with or use instead of dataSource.',
  },
  fieldAlias: {
    type: 'string',
    description: 'add-query-field: <Name> of the new field entry. Defaults to fieldName.',
  },
  // add-query-range
  rangeField: {
    type: 'string',
    description: 'Field name to filter on (e.g. "IsActive"). Becomes <Field> in the range object.',
  },
  rangeName: {
    type: 'string',
    description:
      'Name for the range object (<Name>). Defaults to rangeField when omitted. ' +
      'Only ever matched against other ranges of the SAME data source.',
  },
  reportAction: {
    type: '"refresh-dataset" | "add-parameter" | "fix-labels" | "add-column"',
    description:
      'report-design: "refresh-dataset" copies temp table fields into the dataset; "add-parameter" declares ' +
      'a parameter and binds it; "fix-labels" rewrites bare @label ids in RDL textboxes to =Labels!; ' +
      '"add-column" appends a dataset field (fieldName) to the tablix.',
  },
  tableName: {
    type: 'string',
    description:
      'report-design(refresh-dataset): the temp table whose fields the dataset should carry. It is read ' +
      'off disk, so it must exist; only MISSING fields are added, never rewritten or removed.',
  },
  datasetName: {
    type: 'string',
    description:
      'report-design: which dataset to act on. Optional when the report has exactly one; REQUIRED when it ' +
      'has several, because guessing puts the field on the wrong dataset.',
  },
  parameterName: {
    type: 'string',
    description: 'report-design(add-parameter): the parameter to declare and bind.',
  },
  parameterDataType: {
    type: 'string',
    description:
      'report-design(add-parameter): .NET type name, default System.String. Shipped reports use ' +
      'System.String / System.Boolean / System.DateTime / System.Int32 / System.Int64.',
  },
  parameterHidden: {
    type: 'boolean',
    description:
      'report-design(add-parameter): true writes <UserVisibility>Hidden</UserVisibility>. Leave it off for ' +
      'a VISIBLE parameter — across 1,057 shipped reports there is no "Visible" value, a visible parameter ' +
      'omits the element, and an unknown one is dropped silently.',
  },
  promptString: {
    type: 'string',
    description:
      'report-design(add-parameter): the dialog caption. Pass a LABEL id ("@MyModel:FromDate") — it is ' +
      'user-visible text living in metadata, which no BP rule checks.',
  },
  rangeValue: {
    type: 'string',
    description:
      'Filter value the range applies (e.g. "1" for a NoYes field, "Sales" for an enum, ' +
      '"1..99" for an interval). Required: a range with no value filters nothing. ' +
      'For the empty-string filter pass the two characters "" — that is how D365FO stores it.',
  },
  // enum values
  enumValueName: { type: 'string', description: 'Enum value name (e.g. "Approved").' },
  enumValueNewName: {
    type: 'string',
    description: 'modify-enum-value: rename the value located by enumValueName to this.',
  },
  enumValueLabel: { type: 'string', description: 'Label reference (e.g. "@MyModel:Approved").' },
  enumValueHelpText: {
    type: 'string',
    description:
      'NOT WRITABLE — an enum value has no help text in the metamodel (AxEnumValue has no ' +
      'HelpText property). Kept only so passing it produces an explanation instead of a ' +
      'spelling suggestion. Use enumValueLabel, or set HelpText on the enum.',
  },
  enumValueInt: { type: 'number', description: 'Explicit integer value (omitted = next available).' },
  enumValueCountryRegionCodes: {
    type: 'string',
    description: 'ISO country/region codes, comma-separated (e.g. "CZ,SK").',
  },
  removeSeparator: {
    type: 'boolean (default false)',
    description:
      'remove-control: also delete the adjacent AxFormButtonSeparatorControl — the sibling after the ' +
      'control, else the one before it. Removing a toolbar button usually orphans its separator, which ' +
      'then shows as a stray divider. Opt-in: a separator between two REMAINING buttons is load-bearing.',
  },
  // security privileges
  entryPointName: {
    type: 'string',
    description:
      '<Name> of the AxSecurityEntryPointReference to remove — conventionally the menu item name. ' +
      'This is the entry point ON the privilege, not the privilege itself (that is objectName).',
  },
  entryPointObjectName: {
    type: 'string',
    description:
      '<ObjectName> of the entry point — the menu item or service operation it grants access to. Use ' +
      'instead of entryPointName when the entry point carries a different <Name> than its target.',
  },
  entryPointObjectType: {
    type: 'string (MenuItemDisplay | MenuItemAction | MenuItemOutput | ServiceOperation | None)',
    description:
      '<ObjectType> (EntryPointType) of the entry point. REQUIRED on add-entry-point; on ' +
      'remove-entry-point only needed to disambiguate one ObjectName referenced through two ' +
      'entry-point types — two matches are refused, never guessed. A value outside the enum ' +
      'deserializes to nothing, so it is rejected rather than written.',
  },
  accessLevel: {
    type: 'string (view | read | maintain)',
    description:
      'add-entry-point / add-data-entity-permission: permissions the <Grant> carries. "view"/"read" grant Read; "maintain" grants ' +
      'Correct+Create+Delete+Read+Update (plus Invoke on a ServiceOperation). DEFAULTS to "view", so a maintain privilege must say so explicitly. ' +
      'Nothing else is accepted — "full"/"edit" used to be taken and silently degraded to Read-only.',
  },
  dataEntityName: {
    type: 'string',
    description:
      'add-data-entity-permission: REQUIRED — AOT name of the data entity to grant access to ' +
      '(e.g. "ContosoVendReceiptLineV2Entity"). Matched case-insensitively for idempotency.',
  },
  entityMethods: {
    type: 'string[]',
    description:
      'add-data-entity-permission: methods of the data entity (OData actions) the privilege may invoke. Each ' +
      'becomes an <AxSecurityDataEntityMethodPermission> with the full grant every shipped one carries ' +
      '(Invoke with Correct+Create+Delete+Read+Update). On an entity the privilege already grants, only the ' +
      'methods it does not list yet are added; its own grant changes only when a different accessLevel is sent.',
  },
  // form parts
  partName: {
    type: 'string',
    description: 'add-part / remove-part: REQUIRED — the <Name> of the part reference on the form (usually the menu item name).',
  },
  menuItemName: {
    type: 'string',
    description: 'add-part: the DISPLAY menu item that opens the part (FactBox, info part, form part). Defaults to partName.',
  },
  dataSourceRelation: {
    type: 'string',
    description: 'add-part: the relation the part follows from dataSource, e.g. "CustTable.DirPartyTable_FK" or "SelfLink".',
  },
  isLinked: {
    type: 'string',
    description: 'add-part: Yes | No | Auto (default Auto, not written).',
  },
  runMode: {
    type: 'string',
    description: 'add-part: Remote | Local (default Local, not written).',
  },
  partLocation: {
    type: 'string',
    description: 'add-part: Auto | PreviewPane (default Auto, not written).',
  },
  // service operations
  operationName: {
    type: 'string',
    description:
      'add-service-operation / remove-service-operation: REQUIRED — externally visible name of the ' +
      '<AxServiceOperation> to add or remove. Matched case-insensitively. add-service-operation is ' +
      'idempotent: if a matching name is already present, nothing is written.',
  },
  // security role/duty references
  dutyName: {
    type: 'string',
    description:
      'add-duty / remove-duty: REQUIRED — AOT name of the AxSecurityDuty to reference. ONE name; send ' +
      'several as operations[] entries. Matched case-insensitively.',
  },
  privilegeName: {
    type: 'string',
    description:
      'add-privilege / remove-privilege: REQUIRED — AOT name of the AxSecurityPrivilege to reference. ONE ' +
      'name; send several as operations[] entries. Matched case-insensitively.',
  },
  // BP-check suppressions
  diagnosticPath: {
    type: 'string',
    description:
      'remove-diagnostic-suppression: REQUIRED — exact <Path> of the <Diagnostic> to remove (e.g. ' +
      '"dynamics://Form/MyForm"), copied verbatim from the suppression entry. ' +
      'add-diagnostic-suppression: the dynamics:// path a BP-check finding was raised against — copy it ' +
      'verbatim from the finding when you have it (the only way to address a sub-element: a control, a ' +
      'field, a method, an enum value). Preferred over diagnosticElementType + diagnosticElementName, which ' +
      'can only derive a path to a whole top-level object. This is the same value ' +
      'get_knowledge(kind="bp-moniker", action="suppress") renders it from.',
  },
  diagnosticMoniker: {
    type: 'string',
    description:
      'remove-diagnostic-suppression: <Moniker> of the suppression to remove. Only needed when the same ' +
      'diagnosticPath carries more than one <Diagnostic> (two different rules ignored on the same target) ' +
      '— two matches on path alone are refused, never guessed. ' +
      'add-diagnostic-suppression: REQUIRED — the BP moniker being suppressed, validated against the known ' +
      'catalog (e.g. "BPErrorPrivilegeNotCoveredByDuty").',
  },
  diagnosticElementType: {
    type: 'string (AxClass | AxTable | AxForm | AxView | AxMap | AxEnum | AxQuerySimple | ' +
      'AxDataEntityView | AxSecurityPrivilege | AxSecurityDuty | AxSecurityRole | AxTableExtension | ' +
      'AxFormExtension | AxMenuExtension | AxMenu | AxMenuItemDisplay | AxMenuItemAction | ' +
      'AxMenuItemOutput | AxEdtString | AxEdtInt | … | AxConfigurationKey | AxLicenseCode)',
    description:
      'add-diagnostic-suppression: top-level AOT element type of the object the finding was raised against ' +
      '— used with diagnosticElementName to DERIVE diagnosticPath when it is not given directly. Only ' +
      'addresses a whole object; a sub-element needs diagnosticPath verbatim from the finding instead.',
  },
  diagnosticElementName: {
    type: 'string',
    description:
      'add-diagnostic-suppression: name of the object the finding was raised against, paired with ' +
      'diagnosticElementType to derive diagnosticPath.',
  },
  diagnosticJustification: {
    type: 'string',
    description:
      'add-diagnostic-suppression: why this warning is being ignored. Omitting it writes an obvious TODO ' +
      'placeholder plus a warning — a suppression with no stated reason is what a reviewer rejects.',
  },
  diagnosticMessage: {
    type: 'string',
    description:
      'add-diagnostic-suppression: the real message text from the BP-check finding, if known. Never ' +
      'invented when omitted — <Message> is simply left off, which is normal (absent from most real entries).',
  },
  diagnosticSeverity: {
    type: 'string (Error | Warning)',
    description: 'add-diagnostic-suppression: <Severity> of the diagnostic being suppressed. Default: Warning.',
  },
  diagnosticItemSpecific: {
    type: 'boolean (default false)',
    description:
      'add-diagnostic-suppression: emit the <ItemSpecific> block — rare, only for element-specific rules ' +
      '(BPErrorUnknownLabel, BPXmlDoc*, BPErrorPrivilegeNotCoveredByDuty, …). Requires diagnosticElementName.',
  },
  // Model descriptor module references
  moduleReference: {
    type: 'string',
    description:
      'add-module-reference / remove-module-reference: REQUIRED — the module to add to or remove from the ' +
      'descriptor\'s <ModuleReferences>, spelled exactly as the PACKAGE FOLDER is (e.g. "ApplicationSuite", ' +
      '"Ledger", "ApplicationFoundation", or an ISV package name). Matched case-insensitively against what ' +
      'is already there, so a re-run is a reported duplicate rather than a second entry. Pass this OR ' +
      'internalsVisibleTo.',
  },
  internalsVisibleTo: {
    type: 'string',
    description:
      'add-module-reference / remove-module-reference, instead of moduleReference: the MODEL — in practice ' +
      'the test model — to add to or remove from the <InternalsVisibleTo> of the descriptor, which lets that model ' +
      'see the internal members of this model. Spelled as the model is; matched case-insensitively. A descriptor ' +
      'with no <InternalsVisibleTo> element is reported, not given one. Needs a FULL build.',
  },
  // Alias spellings (see OP_PARAM_ALIASES). They never appear as their own line
  // in a rendered spec - renderOpSpec walks required/optional only - but every
  // alias must be describable, so the registry guard can prove none is a typo.
  parent: { type: 'string', description: 'Alias of parentControl (as printed by get_object_info form control search).' },
  after: { type: 'string', description: 'Alias of previousSibling (as printed by get_object_info form control search).' },
  edt: { type: 'string', description: 'Alias of fieldType - the element-level spelling used by fields[{ name, edt, type }].' },
  type: { type: 'string', description: 'Alias of fieldBaseType - the element-level spelling used by fields[{ name, edt, type }].' },
  // menus
  menuItemToAdd: { type: 'string', description: 'Name of the menu item to add (e.g. "MyCustomForm").' },
  menuItemToAddType: {
    type: 'string (display | action | output)',
    description: 'Menu item kind: display (form), action (class), output (report). Default: display.',
  },
  parentMenuElement: {
    type: 'string',
    description: 'Submenu the item or submenu goes under, plain name (e.g. "Inquiries", nested ones too). Omit for the top level. remove-menu-element: the submenu the element must be under.',
  },
  menuElementName: { type: 'string', description: 'Name of the menu element to remove, or of the menu item it opens (e.g. "ContosoRentOrder").' },
  submenuName: { type: 'string', description: 'Name of the submenu to add (e.g. "ContosoRentals").' },
  submenuLabel: { type: 'string', description: 'Label id of the new submenu (e.g. "@ContosoRental:Rentals").' },
  controlNames: { type: 'string[]', description: 'Existing controls to wrap, all children of one parent (e.g. ["ClaimId","Description"]).' },
  containerName: { type: 'string', description: 'Name of the new container control (unique on the form).' },
  containerType: { type: 'string', description: 'Group (default), TabPage or Tab.' },
  containerPattern: { type: 'string', description: 'Pattern of the new container (e.g. "FieldsFieldGroups", "ToolbarList").' },
  containerPatternVersion: { type: 'string', description: 'PatternVersion; default = newest version the pattern catalogue knows.' },
  containerCaption: { type: 'string', description: 'Caption label id of the new container (e.g. "@MyModel:General").' },
  containerStyle: { type: 'string', description: 'Style of the new container (e.g. "FastTabs" on a Tab).' },
};

export interface D365FileOpSpec {
  /** Params whose absence makes the operation a guaranteed no-op (error). */
  required: string[];
  /** Params the operation understands beyond the required ones. */
  optional: string[];
  /**
   * Optional params of which AT LEAST ONE must be supplied for the operation to
   * mutate anything. Without one of them the op writes nothing, so reporting
   * success would be a lie (corpus finding #6: `modify-field {fieldName,
   * mandatory:true}` returned "✅ Field 'Description' modified" while the wrong
   * key meant nothing was written).
   */
  mutationOneOf?: string[];
  /** Op-level guidance that used to live in the published schema. */
  note?: string;
}

/**
 * A required param may be satisfied by an alias instead
 * (e.g. add-method accepts methodCode in place of sourceCode).
 *
 * The alias is also RENAMED to its canonical spelling before the modify args are
 * validated (see normalizeModifyArgs in write/modifyD365File.ts), so an alias is
 * a working parameter and not merely a name that suppresses a warning. That
 * rename fires only when the canonical param is declared by the operation and
 * was not supplied itself, which is why an alias may safely stand for an
 * OPTIONAL param too — `opParamNames` below only expands aliases of REQUIRED
 * ones, since that is all the required-satisfaction check needs.
 *
 * Why these four, all measured:
 *   • parent / after — get_object_info(form, options.searchControl) renders a
 *     usage hint saying `parent="…"` / `after="…"`, which add-control did not
 *     accept (it wants parentControl / previousSibling). Following the tool's
 *     own hint cost a guaranteed retry, so the hint was fixed AND the older
 *     spelling kept working.
 *   • edt / type — the element-level spelling of a field's parts, as used by
 *     `fields:[{ name, edt, type }]` here and by create's `properties.fields`.
 *     A caller that flattens one such element into `params` sends {name, edt,
 *     type}: live probe, add-field {name:"Note2", edt:"Notes"} wrote nothing and
 *     returned the full 3,000-char spec. (`name` is not listed here — the
 *     did-you-mean the server already computes resolves it to fieldName.)
 */
export const OP_PARAM_ALIASES: Record<string, string[]> = {
  sourceCode: ['methodCode'],
  parentControl: ['parent'],
  previousSibling: ['after'],
  fieldType: ['edt'],
  fieldBaseType: ['type'],
  // "constraints" is what the C# bridge error message tells callers to pass; the
  // canonical schema key is relationConstraints (uses fieldName/relatedFieldName).
  // Both element spellings are accepted — relations.ts resolves them via field??fieldName.
  relationConstraints: ['constraints'],
};

/**
 * The canonical param an alias key stands for on THIS operation, or undefined.
 *
 * Deliberately checks the operation's own declared params (required AND
 * optional) rather than opParamNames(): an alias is only meaningful where the
 * canonical parameter is something the operation actually reads.
 */
export function canonicalParamForAlias(operation: string, key: string): string | undefined {
  const spec = D365FO_FILE_OP_SPECS[operation];
  if (!spec) return undefined;
  for (const [canonical, aliases] of Object.entries(OP_PARAM_ALIASES)) {
    if (!aliases.includes(key)) continue;
    if (spec.required.includes(canonical) || spec.optional.includes(canonical)) return canonical;
  }
  return undefined;
}

/** Per-operation parameter specs for ALL d365fo_file [modify] operations. */
export const D365FO_FILE_OP_SPECS: Record<string, D365FileOpSpec> = {
  'add-method': METHOD_OP_SPECS['add-method'],
  'remove-method': METHOD_OP_SPECS['remove-method'],
  'replace-code': METHOD_OP_SPECS['replace-code'],
  'add-field': TABLE_OP_SPECS['add-field'],
  'modify-field': TABLE_OP_SPECS['modify-field'],
  'rename-field': TABLE_OP_SPECS['rename-field'],
  'remove-field': TABLE_OP_SPECS['remove-field'],
  'replace-all-fields': TABLE_OP_SPECS['replace-all-fields'],
  'add-display-method': METHOD_OP_SPECS['add-display-method'],
  'add-table-method': METHOD_OP_SPECS['add-table-method'],
  'add-index': TABLE_OP_SPECS['add-index'],
  'modify-index': TABLE_OP_SPECS['modify-index'],
  'remove-index': TABLE_OP_SPECS['remove-index'],
  'add-full-text-index': TABLE_OP_SPECS['add-full-text-index'],
  'remove-full-text-index': TABLE_OP_SPECS['remove-full-text-index'],
  'add-table-mapping': TABLE_OP_SPECS['add-table-mapping'],
  'remove-table-mapping': TABLE_OP_SPECS['remove-table-mapping'],
  'add-relation': TABLE_OP_SPECS['add-relation'],
  'remove-relation': TABLE_OP_SPECS['remove-relation'],
  'add-delete-action': TABLE_OP_SPECS['add-delete-action'],
  'remove-delete-action': TABLE_OP_SPECS['remove-delete-action'],
  'add-field-group': TABLE_OP_SPECS['add-field-group'],
  'remove-field-group': TABLE_OP_SPECS['remove-field-group'],
  'remove-field-from-field-group': TABLE_OP_SPECS['remove-field-from-field-group'],
  'add-field-to-field-group': TABLE_OP_SPECS['add-field-to-field-group'],
  'add-field-modification': TABLE_OP_SPECS['add-field-modification'],
  'add-data-source': {
    required: ['dataSourceName', 'dataSourceTable'],
    optional: [
      'joinSource', 'linkType', 'joinField', 'relatedField', 'dataSourceReadOnly', 'insertIfEmpty',
      'baseFormName', 'relationName', 'useRelations', 'dynamicFields',
    ],
    note:
      'form-extension: adds a data source to the extension; insertIfEmpty=false writes InsertIfEmpty=No ' +
      '(what the VS designer writes for a new one, and what a joined read-only source wants). ' +
      'REFUSED, writing nothing, when the base form takes its data sources from a query (<DataSourceQuery>, ' +
      'e.g. every list page): the form would fail when it opens. Such a data source belongs in a query ' +
      'extension of that query (AxQuerySimpleExtension, Parent = the query data source to join to, JoinMode ' +
      'and Enabled set there), and the extension\'s controls bind to it by name. When the base form cannot ' +
      'be read the data source is written with a warning (baseFormName names the form when the extension\'s ' +
      'name does not start with it). ' +
      'data-entity: adds an embedded QUERY datasource with its join relation to the entity\'s ' +
      'ViewMetadata — dataSourceName/dataSourceTable name it, joinSource is the datasource to nest under ' +
      '(default: the root), linkType is the join mode (default InnerJoin; OuterJoin for optional ' +
      'lookups), and joinField + relatedField are REQUIRED (joinField on the parent datasource, ' +
      'relatedField on the new table — DefaultDimension → DimensionSetEntity.RecId). dataSourceReadOnly=true ' +
      'writes IsReadOnly. dynamicFields=false omits DynamicFields (= No): the joined table then selects only ' +
      'the columns you name — add-field (dataField + dataSource) adds the matching query field itself, or use ' +
      'add-query-field. Map its fields afterwards with add-field (dataField + dataSource). ' +
      'query-extension: joins a data source to joinSource — a data source of the base query (default: its ' +
      'only root) or one the extension adds (nested inside it); linkType is the join mode (default ' +
      'InnerJoin). The join is ONE of joinField + relatedField, relationName (a relation of the two tables, ' +
      '<JoinRelationName>) or useRelations=true. dynamicFields=false leaves the field list empty for ' +
      'add-query-field; default DynamicFields=Yes (all fields).',
  },
  'report-design': {
    required: ['reportAction'],
    optional: ['tableName', 'datasetName', 'parameterName', 'parameterDataType', 'parameterHidden', 'promptString', 'fieldName'],
    note:
      'objectType="report" only. Metadata actions (never read the RDL, never remove anything): ' +
      'reportAction="refresh-dataset" (+ tableName, optional datasetName) copies the temp table\'s fields ' +
      'into the dataset, adding only what is missing; reportAction="add-parameter" (+ parameterName, ' +
      'optional parameterDataType [default System.String], parameterHidden, promptString, datasetName) ' +
      'declares a parameter AND binds it to the dataset, which are two elements in two collections that ' +
      'must agree. RDL actions: reportAction="fix-labels" rewrites textbox values that are a bare label id ' +
      '(@SYS313987) to =Labels!@SYS313987, which is what renders; reportAction="add-column" (+ fieldName, ' +
      'optional datasetName, promptString = header caption, a label id or text) appends a column bound to ' +
      'a dataset field to the tablix (run refresh-dataset first for a new temp-table field). A malformed RDL ' +
      'fails only in the SSRS renderer, so both RDL actions make targeted edits, statically validate the ' +
      'result BEFORE writing (well-formed, Fields!/Parameters! resolve, names unique, tablix rows match ' +
      'columns) and REFUSE a design they do not recognise — they never render it, so check the layout in ' +
      'the Report Designer. All actions are idempotent. ' +
      'parameterHidden=true writes <UserVisibility>Hidden</UserVisibility>; leave it off for a VISIBLE ' +
      'parameter — across 1,057 shipped reports and 13,833 parameters there is no "Visible" value, a ' +
      'visible parameter simply omits the element, and an unknown one is dropped silently ' +
      '(get_knowledge(topic="axreport-anatomy")).',
  },
  'add-query-range': {
    required: ['dataSourceName', 'rangeField', 'rangeValue'],
    optional: ['rangeName'],
    note:
      'objectType="data-entity" (or "query-extension", below). Adds an <AxQuerySimpleDataSourceRange> to the <Ranges> that the ' +
      'named data source OWNS inside <ViewMetadata>. dataSourceName is the <Name> of either the root ' +
      'data source (<AxQuerySimpleRootDataSource>, usually the primary table) or a joined one ' +
      '(<AxQuerySimpleEmbeddedDataSource>) — a joined data source keeps its own <Ranges>, and filtering ' +
      'the joined table is not the same query as filtering the root. ' +
      'rangeName defaults to rangeField when omitted. ' +
      'rangeValue is required (e.g. "1" to restrict to active rows); pass "" (two characters) for the ' +
      'empty-string filter. Idempotent per data source. ' +
      'objectType="query-extension": dataSourceName is a data source of the base query (the range goes ' +
      'into the extension\'s root <Ranges> with its <Parent>) or one the extension adds; rangeValue is ' +
      'optional there — omitted, the range has no value and the user fills it in.',
  },
  'add-query-field': {
    required: ['fieldName'],
    optional: ['dataSource', 'dataSources', 'fieldAlias', 'tags'],
    note:
      'objectType="query" (AxQuery), "data-entity" (the data sources of its ViewMetadata query) or "query-extension" (below). Appends <AxQuerySimpleDataSourceField> (<Name>, <Field>) as the ' +
      'LAST entry of the <Fields> list that the named data source OWNS. Pass dataSource (<Name> of a root ' +
      'or embedded data source at any depth, e.g. "MyTable") or dataSources (several, one all-or-nothing ' +
      'call — use it for a union query, whose branches must keep identical field lists, so the new column ' +
      'lands last in each). fieldName is the table/view field to select; fieldAlias (default fieldName) is ' +
      'the entry <Name>. The file is spliced, not re-serialized: BOM, indentation, line endings and every ' +
      'other byte are preserved. Idempotent per data source. A data source with DynamicFields=Yes selects ' +
      'all fields already: reported, nothing written. Errors list the available data sources when one is ' +
      'unknown or its name is ambiguous, and when fieldName is not a column of the data source table per the ' +
      'index. tags writes <Tags> on the new entry (D365FO_DEFAULT_TAG is not applied to it). ' +
      'objectType="query-extension": dataSource is a data source of the base query (the entry goes into ' +
      'the extension\'s root <Fields> with its <Parent>) or one the extension adds; tags is not taken. ' +
      'objectType="data-entity": dataSource is the root or a joined data source of the entity; pair it with ' +
      'add-data-source dynamicFields=false so only the named columns of the joined table are selected. ' +
      'add-field on an entity does this step itself.',
  },
  'remove-query-range': {
    required: ['dataSourceName', 'rangeName'],
    optional: [],
    note:
      'objectType="data-entity" only. Removes the <AxQuerySimpleDataSourceRange> whose <Name> equals ' +
      'rangeName from the <Ranges> the named data source OWNS — a same-named range on a joined data ' +
      'source is left alone. Collapses <Ranges> to <Ranges /> when empty. Idempotent.',
  },
  'add-control': FORM_OP_SPECS['add-control'],
  'rename-control': FORM_OP_SPECS['rename-control'],
  'remove-control': FORM_OP_SPECS['remove-control'],
  'add-entry-point': SECURITY_OP_SPECS['add-entry-point'],
  'remove-entry-point': SECURITY_OP_SPECS['remove-entry-point'],
  'add-data-entity-permission': SECURITY_OP_SPECS['add-data-entity-permission'],
  'add-duty': SECURITY_OP_SPECS['add-duty'],
  'remove-duty': SECURITY_OP_SPECS['remove-duty'],
  'add-privilege': SECURITY_OP_SPECS['add-privilege'],
  'remove-privilege': SECURITY_OP_SPECS['remove-privilege'],
  'add-service-operation': SERVICE_OP_SPECS['add-service-operation'],
  'remove-service-operation': SERVICE_OP_SPECS['remove-service-operation'],
  'remove-diagnostic-suppression': {
    required: ['diagnosticPath'],
    optional: ['diagnosticMoniker'],
    note:
      'objectType="ignore-diagnostic-list". Removes one <Diagnostic> from a {Model}_BPSuppressions.xml ' +
      '— objectName is the file\'s own base name, "{Model}_BPSuppressions" (or pass filePath). Identify ' +
      'the entry by diagnosticPath, the exact <Path> a BP-check finding was suppressed against; add ' +
      'diagnosticMoniker when the same path carries more than one suppressed rule. Two matches on path ' +
      'alone are REFUSED rather than resolved: removing the wrong one leaves a live finding silenced. ' +
      'Removing the last entry collapses <Items> to <Items />. ' +
      'd365fo_file(action="delete") already strips suppressions whose <Path> targets the deleted object ' +
      '— use this operation for suppressions left stale by other means (a moniker fixed in code, a ' +
      'renamed sub-element).',
  },
  'add-diagnostic-suppression': {
    required: ['diagnosticMoniker'],
    optional: [
      'diagnosticPath', 'diagnosticElementType', 'diagnosticElementName',
      'diagnosticJustification', 'diagnosticMessage', 'diagnosticSeverity', 'diagnosticItemSpecific',
    ],
    note:
      'objectType="ignore-diagnostic-list". Adds one <Diagnostic> to a {Model}_BPSuppressions.xml — ' +
      'objectName is the file\'s own base name, "{Model}_BPSuppressions" (or pass filePath). Needs ' +
      'diagnosticMoniker PLUS either diagnosticPath (verbatim from the finding — the only way to address ' +
      'a control/field/method/enum value) or diagnosticElementType + diagnosticElementName (derives a path ' +
      'to a whole top-level object only). Builds the <Diagnostic> the same way ' +
      'get_knowledge(kind="bp-moniker", action="suppress") does, so the two cannot describe two different ' +
      'shapes — that helper is now redundant for anyone with write access to the metadata; call this ' +
      'directly instead of rendering text to paste by hand. Refuses a duplicate (same diagnosticPath AND ' +
      'diagnosticMoniker already present) rather than writing a second copy. When the model has never ' +
      'suppressed anything before, {Model}_BPSuppressions.xml does not exist yet — this creates it and its ' +
      'AxIgnoreDiagnosticList folder, in the shape real shipped suppression lists have, and says so in the ' +
      'reply so you can add it to the model\'s .rnrproj if Visual Studio does not pick it up.',
  },
  'add-module-reference': {
    required: [],
    optional: ['moduleReference', 'internalsVisibleTo'],
    note:
      'objectType="model-descriptor". Adds one <d2p1:string> to the model descriptor\'s ' +
      '<ModuleReferences> — the ONLY statement of what your model may see, since xppc resolves types ' +
      'against the referenced packages and not against everything installed. Do this BEFORE writing code ' +
      'that names a type from another model: a missing entry is a classStr/delegateStr/"type not found" ' +
      'error at COMPILE time, not a code bug, and the code itself will look correct. ' +
      'objectName is not needed — a descriptor is named for its model, so modelName alone identifies it ' +
      '(or pass filePath). NOTHING is created implicitly: a model with no descriptor, or a descriptor with ' +
      'no <ModuleReferences> element, is REPORTED rather than invented, because a <d2p1:string> entry needs ' +
      'the arrays-namespace prefix bound by an xmlns:d2p1 attribute and guessing where that declaration ' +
      'belongs writes a file Visual Studio rewrites on the next save. Refuses a duplicate (case-insensitive) ' +
      'rather than writing a second entry. The module is probed as a package folder under every configured ' +
      'root and a miss is WARNED about, not refused — a package can be absent on a dev box and present on ' +
      'the build agent — but a typo produces exactly that warning. ' +
      'A descriptor change needs a FULL build of the model to take effect. ' +
      'Read the current list with get_workspace_info. ' +
      'params.internalsVisibleTo:"<TestModel>" (instead of moduleReference) writes the descriptor <InternalsVisibleTo> ' +
      'the same way — the step that lets a test model see the internals of this model.',
  },
  'remove-module-reference': {
    required: [],
    optional: ['moduleReference', 'internalsVisibleTo'],
    note:
      'objectType="model-descriptor". Removes one <d2p1:string> from the descriptor\'s <ModuleReferences>. ' +
      'This is the one direction that BREAKS a build that currently passes — every type the model resolved ' +
      'through that module goes invisible to xppc at once — so run a full build of the model afterwards. ' +
      'A module that is not referenced comes back as not-found WITH the list that is there, rather than as ' +
      'a silent success. Removing the last entry collapses the element to the self-closing ' +
      '<ModuleReferences /> a model that references nothing ships with.',
  },
  'add-enum-value': ENUM_OP_SPECS['add-enum-value'],
  'modify-enum-value': ENUM_OP_SPECS['modify-enum-value'],
  'remove-enum-value': ENUM_OP_SPECS['remove-enum-value'],
  'add-menu-item-to-menu': {
    required: ['menuItemToAdd'],
    optional: ['menuItemToAddType', 'parentMenuElement'],
    note:
      'objectType="menu" or "menu-extension". An item for a STANDARD menu goes into a menu-extension ' +
      '("<BaseMenu>.<Prefix>Extension"): parentMenuElement names the submenu of the base menu it goes ' +
      'under (e.g. "Inquiries", also a nested one by its plain name), omitted = top level. It is checked ' +
      'against the base menu and the submenus this and the other indexed extensions of it add; an ' +
      'unknown one is refused with the list. A submenu this extension adds takes the item inside it. ' +
      'Appended at the end of its parent; the same item under the same parent again is skipped. ' +
      'Element names are unique in the whole menu: an item whose name another element has is named <item>N. ' +
      'On objectType="menu" (a menu of your own model) parentMenuElement is a submenu of that menu.',
  },
  'add-submenu': {
    required: ['submenuName'],
    optional: ['submenuLabel', 'parentMenuElement'],
    note:
      'objectType="menu" (a menu of your own model: an inline submenu) or "menu-extension" (a standard ' +
      'menu). parentMenuElement = the submenu it goes under, plain name, omitted = top level; checked like ' +
      'add-menu-item-to-menu\'s. The name must be new in the whole menu, items included (a <Parent> names submenus by plain ' +
      'name): one that exists elsewhere is refused, the same one under the same parent again is skipped. ' +
      'Then fill it with add-menu-item-to-menu, parentMenuElement=<submenuName>.',
  },
  'remove-menu-element': MENU_OP_SPECS['remove-menu-element'],
  'move-control': FORM_OP_SPECS['move-control'],
  'wrap-controls': FORM_OP_SPECS['wrap-controls'],
  'add-part': FORM_OP_SPECS['add-part'],
  'remove-part': FORM_OP_SPECS['remove-part'],
  'modify-property': {
    required: ['propertyPath', 'propertyValue'],
    optional: ['controlName', 'dataSourceName', 'tagsMode'],
    note:
      'Serves every plain-value property of a table, enum, EDT, query, view, map, data entity or menu item; a wrong name is answered with the valid ones. ' +
      'On security-privilege, security-duty and security-role, propertyPath="Label" or "Description" is also served (element written in serializer order Name, Description, Label, Tags; empty propertyValue removes it; idempotent; plain text is turned into a label id unless autoCorrect=false). ' +
      'propertyPath="Tags" (every object type that has a Tags property, but NOT classes or class extensions: AxClass has no Tags, so it is refused with no file change and an empty propertyValue only removes a stray element; includes security-privilege, security-duty, security-role and their extensions, where Tags is the only property modify-property accepts on the extensions) sets the <Tags> of the object in canonical position: replaces by default, tagsMode=add|remove combines with the existing ones, an empty propertyValue removes the element. ' +
      'dataSourceName targets a DATA SOURCE the form or form extension defines: propertyPath is ' +
      'JoinSource (must name another data source of the form), LinkType (InnerJoin | OuterJoin | ' +
      'ExistJoin | NotExistJoin | Delayed | Active | Passive), a Yes/No property (AllowCreate, ' +
      'AllowDelete, AllowEdit, AllowCheck, AutoNotify, AutoQuery, AutoSearch, CrossCompanyAutoQuery, ' +
      'DelayActive, OnlyFetchActive, InsertAtEnd, InsertIfEmpty), Index, MaxAccessRight or ' +
      'StartPosition. Replaced in place, or inserted in the element order measured on Microsoft ' +
      'standard forms; an empty value removes it. Other data source properties are refused. ' +
      'controlName (or a dotted propertyPath, "MyButton.NeedsRecord") targets a form CONTROL. On ' +
      'objectType="form", and for a control a form extension ADDS, the property is written on that ' +
      'control (e.g. MenuItemName, MenuItemType, MultiSelect, NeedsRecord, Visible, Label) in the ' +
      'element order shipped metadata uses for its type; a property that type never carries is refused, ' +
      'and an empty value removes it. On objectType="form-extension" a name the extension does not ' +
      'define is a control of the BASE form: the property goes to <ControlModifications>, the ' +
      'collection shipped extensions use for exactly this (83 of 416, Visible/Enabled/Caption/' +
      'HelpText/Label/CountryRegionCodes). WITHOUT a control the property is the form\'s Design ' +
      'property, or the EXTENSION\'s own — on a form extension that changes the WHOLE FORM, so hiding ' +
      'one control by omitting controlName hides the form instead. One envelope per control: a second ' +
      'property joins the existing one. Idempotent. ' +
      'data-entity: label, developerDocumentation, primaryKey, isPublic, publicEntityName, ' +
      'publicCollectionName, dataManagementEnabled, dataManagementStagingTable, entityCategory, ' +
      'allowRowVersionChangeTracking, allowRetention, tags, isReadOnly, supportsSetBasedSqlOperations, ' +
      'and — written by this server in element order, one top-level property per call, no dotted ' +
      'path — ConfigurationKey, PrimaryCompanyContext (e.g. "DataAreaId"), CountryRegionCodes, ' +
      'SingularLabel, IsObsolete, AllowArchival, AutoCreateDataverse, EnableSetBasedSqlOperations and ' +
      'ValidTimeStateEnabled. Modules, OperationalDomain and SubscriberAccessLevel are refused. ' +
      'Yes/No properties take true/false/Yes/No. ' +
      'table, menu-item-action, menu-item-display, menu-item-output: OperationalDomain (Company | Shared | ' +
      'Local) and SubscriberAccessLevel ("NoAccess" = all six permissions Deny, "Read" = Read Allow, ' +
      '"All" = all six Allow, "None" removes it, or an explicit "Read=Allow,Create=Deny") are written on ' +
      'the XML, never by the bridge: in canonical element order (tables after Label, menu items ' +
      'alphabetically after Name), children in serializer order, xmlns="" on menu item children. An ' +
      'existing element is replaced. The reply says when the value differs from what xppbp expects: ' +
      'TempDB/InMemory/Staging tables Local + NoAccess, SaveDataPerCompany=No Shared + Read, other tables ' +
      'Company + Read. model-descriptor: propertyPath is one of Description, DisplayName, Publisher, Layer (name ' +
      'or number), Version ("1.2.0.0") or VersionMajor/Minor/Build/Revision; Name, ModelModule and Id are the ' +
      'model\'s identity and are refused (topic="model" says why). Action menu item on a class NoAccess, Display on a class any right Allow. No hint for a menu item on a form or report: xppbp decides from its data sources (all Local, i.e. TempDB, gives Local + NoAccess, otherwise Read).',
  },
  'rename-object': {
    required: ['newObjectName'],
    optional: ['dryRun'],
    note:
      'objectType class | table | edt | enum, in a model this workspace develops. A DRY RUN unless dryRun:false: ' +
      'the reply lists every planned edit, so run it once, check the list, then repeat with dryRun:false. ' +
      'Renames the file and its root <Name>, the <Content Include> in every project of the model that lists ' +
      'it, and the references in the X++ and metadata of the workspace models: exact-case identifiers that ' +
      'are not a member, a string or a comment, and elements naming an object of this kind (<Table>, ' +
      '<ExtendedDataType>, <EnumType>, …). Other occurrences (strings, comments, a field or data source with ' +
      'the same name) are listed, not changed. Labels are not touched. Refused for standard objects, for ' +
      'objects extended from a model the workspace does not develop, and for objects with a metadata ' +
      'extension (Name.Suffix). Single operation, not in operations[] with others. Build afterwards.',
  },
  'move-object': {
    required: ['targetModel'],
    optional: ['dryRun'],
    note:
      'Moves an object of a model this workspace develops into another custom model: the file, its entry in the ' +
      'projects of the source model, and an entry in the project of the target model when it has one. A DRY RUN ' +
      'unless dryRun:false. Checked first, from the files: types and label files the object uses from custom ' +
      'packages the target does not reference, and code in other custom models that uses the object and does not ' +
      'reference the target package (adding that reference may close a cycle). Any problem refuses the move. ' +
      'Refused for Microsoft models on either side, for models the workspace does not develop, and for a resource ' +
      'or skill (their content files would stay behind). Types from ' +
      'Microsoft packages are not read: build both packages afterwards. Single operation, not in operations[].',
  },
};

/** The four workflow provider kinds differ only in the interface their class implements. */
function workflowProviderSpec(interfaceName: string): string {
  return (
    `providerClass (the X++ class, implementing ${interfaceName}) — REQUIRED. ` +
    'label, helpText?, workflowTypes?["MyWorkflowType"] (the only workflow types that may use it; without it the ' +
    'provider is offered for all types its associationType allows), associationType? (Company|Global|Other; default ' +
    'Company: with no workflowTypes, only types that are Company too; Global: every type). ' +
    'Any other key is listed in the reply as NOT written.\n' +
    '  ⚠ CROSS-REFS (providerClass, workflowTypes) are written VERBATIM — pass the FINAL names.'
  );
}

/**
 * Per-objectType `properties` contract for d365fo_file [create], keyed by the
 * objectType enum value. Moved out of the published inputSchema (issue #825):
 * inlining all 19 contracts cost ~2.4 KB on EVERY request while any one call
 * needs exactly one of them. Fetched on demand through the op-spec lookup —
 * see renderCreatePropertySpec / src/tools/opSpecs.ts.
 *
 * Text is the contract verbatim as it was advertised; objectTypes absent here
 * take no `properties` beyond objectName/sourceCode.
 */
export const D365FO_FILE_CREATE_PROPERTY_SPECS: Record<string, string> = {
  class: 'extends, implements, isFinal, isAbstract',
  table:
    'label, tableGroup, tableType, titleField1, titleField2, cacheLookup?, primaryIndex?, replacementKey? (default primaryIndex), clusteredIndex?, ' +
    'configurationKey?, developerDocumentation?, formRef?, supportInheritance?, ' +
    'allowRowVersionChangeTracking? (dual-write), subscriberAccessLevel? ("Read=Allow,Create=Deny" | ' +
    '{read:"Allow"} | "No Access" | "None"; default what xppbp expects: No Access on TempDB/InMemory/Staging, ' +
    'Read=Allow otherwise), operationalDomain? (Company|Shared|Local; default Local on TempDB/InMemory/Staging, ' +
    'else Company; Shared with saveDataPerCompany:false), created|modified + By|DateTime|TransactionId?, ' +
    'fields[{name,type?|edt?|fieldType?,enumType?,enumValues?,label?,groupPrompt?,helpText?,stringSize?,mandatory?,' +
    'allowEdit?,allowEditOnCreate?,ignoreEdtRelation?}] — an enum field takes enumType ONLY. ' +
    'A missing EDT/enum is created first (see add-field). ' +
    'validTimeStateFieldType? (Date|UtcDateTime; also ADD ValidFrom/ValidTo and a key index with validTimeStateKey:true), ' +
    'indexes?[{name,fields[] (names or {fieldName,includedColumn?}),allowDuplicates?,alternateKey?,' +
    'enabled?,validTimeStateKey?,validTimeStateMode?("Gap"|"NoGap")}], fieldGroups?[{name,label?,fields[]}], ' +
    'relations?[{name,relatedTable,constraints[{field,relatedField}],cardinality?,relatedTableCardinality?,relationshipType?,onDelete?(Restricted|Cascade|CascadeRestricted|None; ' +
    'default Restricted)}]. BP defaults, listed in the reply: primary and ' +
    'alternate-key fields AllowEdit=No + Mandatory=Yes, a field in no group joins AutoReport, a field whose EDT ' +
    'has a relation gets it (unless ignoreEdtRelation), every relation gets OnDelete, ' +
    'Cardinality, RelatedTableCardinality and RelationshipType',
  enum:
    'label, useEnumValue, configurationKey, isExtensible, enumValues[{name,value?,label?,countryRegionCodes?}] — ' +
    'every member keeps its number: the value you pass (or its position when you pass none) is written as ' +
    'an explicit <Value>, except 0, which the serialiser omits. A member WITHOUT <Value> is 0, not the ' +
    'next ordinal, so an enum written without them stores 0 for every member: a build ' +
    'error ("Duplicate value"), or with UseEnumValue=No a clean build of equal members. isExtensible forces UseEnumValue=No and is refused only in ' +
    'combination with useEnumValue:true (xppc: "UseEnumValue property must be set to \'No\' when the ' +
    'IsExtensible property is \'True\'"); the numbers are kept either way. ' +
    'CHOOSE isExtensible DELIBERATELY: it also bars `<`/`>`/`<=`/`>=` on the enum ("Cannot use extensible ' +
    'enumerated type in non-equality comparison"), so any enum whose values get RANKED in X++ — a tier, a ' +
    'severity, a no-downgrade check — must be isExtensible:false',
  'class-extension':
    'baseClass? (the extended object; default: the [ExtensionOf] in sourceCode), baseObjectType? (class|table|form|' +
    'view|map|form-datasource|… — default: the [ExtensionOf] kind). The type picks the configured extension class ' +
    'name format (EXTENSION_CLASS_NAME_FORMAT*); without one, or for a type no format covers, the reply asks for ' +
    'the full name — pass it as objectName (ending in _Extension). No format configured: both are optional as before',
  'enum-extension': 'enumValues[{name,label?,value?,countryRegionCodes?}]',
  'table-extension':
    'fields[], indexes?[], relations?[], fieldGroups?[]: entries as for objectType="table", without its BP defaults ' +
    '(an enum field takes enumType ONLY); groupPrompt writes <GroupPrompt> (caption inside a field group). ' +
    'Fields for a group of the base table: fieldGroupExtensions?[{name,fields[]}], or add-field-to-field-group',
  edt: 'label, extends, edtType, stringSize',
  'edt-extension':
    'label?, helpText?, stringSize?, extends?, formHelp?, propertyModifications?[{name,value}] = the change',
  form: 'caption, pattern or formTemplate (an unknown name is refused), dataSource (omitted: taken from the form name), ' +
    'linesDataSource, gridFields[], sections[]; sourceCode: the form class followed by its methods',
  'data-entity-extension':
    'dataSource (entity data source of the fields), fields?[{name,dataField?,dataSource?,label?,helpText?,mandatory?,allowEdit?,' +
    'allowEditOnCreate?,accessModifier?,countryRegionCodes?,isComputedField?}], fieldGroupExtensions?[{name,fields[]}], ' +
    'propertyModifications?[{name,value}]',
  report:
    'dpClassName? (default <name>DP), tmpTableName? (default <name>Tmp), datasetName?, fields?[{name,alias?,dataType?,caption?,disableAutoCreate?}], ' +
    'aotQuery?, contractParams?[{name,dataType?,label?,defaultValue?}]; or datasets[{name,dpClassName,tmpTableName,fields?,aotQuery?,contractParams?}] for several. ' +
    'designName? (default Report), caption?, style?, rdlContent? (the whole RDL). ' +
    'generate_object(objectType="report") also writes the classes and the table',
  menu: 'label. Fill it with modify add-menu-item-to-menu',
  'business-event': 'label, helpText, module? (default "ModuleAxapta::General"), or sourceCode: the whole class; the contract class <name>Contract is yours to create',
  macro: 'source (the #define lines; sourceCode also works)',
  'configuration-key': 'label, parentKey?, licenseCode?',
  'aggregate-measurement':
    'usage? (default StagedEntityStore), measureGroups[{name,table,attributes?[{name,field? (default the name),nameField?}],measures?[{name,field,defaultAggregate?}]}]',
  'aggregate-dimension':
    'table (REQUIRED), attributes[{name, fields? (the key fields, default [name]; lead with DataAreaId for a company key), ' +
    'nameField?, label?, orderBy? (Name), usage? (Key|Parent)}] — exactly one Key, the first attribute when none is marked. ' +
    'label?, keyErrorAction? (ConvertToUnknown)',
  'aggregate-data-entity':
    'measurement (REQUIRED), measureGroup? (default for every field), fields[{name, measure | attribute (one of them), ' +
    'edt (REQUIRED: xppc rejects a field without one), measureGroup?, dimension? (when the attribute comes from a dimension), label?}], keyFields?[] (EntityKey, ' +
    'REQUIRED with isPublic), isPublic? + publicEntityName + publicCollectionName, isReadOnly? (default Yes), ' +
    'entityCategory?, configurationKey?, developerDocumentation?, primaryCompanyContext?. Names are written VERBATIM and checked at build.',
  'license-code': 'label, publicKey (REQUIRED: the ISV key slot, unique across every installed model), group? (default Module), package? (default BusinessEssential)',
  'security-privilege':
    'label, targetObject, objectType (MenuItemDisplay|MenuItemAction|MenuItemOutput|ServiceOperation), ' +
    'accessLevel (view|read = Read only, maintain = Correct+Create+Delete+Read+Update, plus Invoke on a ServiceOperation — nothing else is accepted; "full"/"edit" ' +
    'used to degrade silently to Read-only), dataEntity (grants perms), entityMethods?[] (methods of dataEntity it may invoke), entryPoints?[{objectName,objectType?,name?,accessLevel?}] for more than one',
  'security-policy':
    'label, primaryTable, query (the policy query), contextType?, roleName?, enabled? (default true), constrainedTable? ' +
    '(default true: the primary table itself), constrainedTables[{name,tableRelation? (default the name),constrained? (default true; false: ' +
    'only a step to the tables below it, not filtered itself),constrainedTables?[] (tables reached through this one)}]',
  'security-duty': 'label, privileges[] (change the list later with add-privilege / remove-privilege)',
  'security-role': 'label, duties[], privileges[] (change the lists later with add-duty / add-privilege and their remove- operations)',
  'menu-item-display': 'label, object, objectType, operationalDomain? (default Shared), subscriberAccessLevel? ' +
    '(default Read=Allow on a form, every permission allowed with objectType Class). A form whose data sources ' +
    'are all Local (TempDB) tables gets Local and "No Access" instead, as xppbp expects',
  'menu-item-action': 'label, object, objectType, operationalDomain? (default Local), subscriberAccessLevel? ' +
    '(default "No Access", which xppbp requires on an Action item with objectType Class)',
  'menu-item-output': 'label, object, objectType, operationalDomain? (default Shared), subscriberAccessLevel? ' +
    '(default Read=Allow)',
  'data-entity':
    'label?, primaryTable + fields[{name,dataField?,label?,helpText?,mandatory?,allowEdit?,allowEditOnCreate?,accessModifier?}] (an entry with unmapped:true — {name, unmapped:true, type|enumType, edt?, ' +
    'stringSize?, label?, mandatory?}; create has no index, so give type or enumType — is an UNMAPPED field: ' +
    'AxDataEntityViewUnmappedField<Type>, filled in code, not in the query, never the key; with ' +
    'dataManagementEnabled it gets a staging column too; at least one mapped field is still required) — BOTH REQUIRED (without them the entity has no query ' +
    'and returns no data, which builds clean; the create is refused instead), primaryKey?, ' +
    'primaryKeyFields?[], isPublic? (default true), publicEntityName? / publicCollectionName? (OData names; default: the name without Entity, ' +
    'and its plural), entityCategory? ' +
    '(Master|Configuration|Transaction|Reference|Document|Parameters — note the plural), ' +
    'dynamicFields?, allowRowVersionChangeTracking? (dual-write: set on the source ' +
    'TABLES too), dataManagementEnabled? (also creates the staging table <entity>Staging in the same model: DMF fields, ' +
    'one field per public entity field, index StagingIdx, relation DataEntity. The reply names any field it ' +
    'left out. An existing table is kept. autoCorrect=false skips it), ' +
    'isReadOnly?, tags?, configurationKey?, primaryCompanyContext? (e.g. "DataAreaId"), ' +
    'surrogateKey? (true: key EntityKey = a SourceKey field bound to RecId — instead of ' +
    'primaryKeyFields). Any other key is not read and is listed in the reply as NOT written. ' +
    'objectName: pass the BASE name — the model prefix is prepended ("BudgetLineEntity" → ' +
    '"ContosoBudgetLineEntity"); pass the prefixed name and it is kept, never doubled. ' +
    'Joined datasources and extra mapped fields come afterwards: modify add-data-source / add-field',
  map:
    'label?, developerDocumentation?, fields[{name,type?,edt?,enumType?,stringSize?}] — type is ' +
    'String|Integer|Int64|Real|Date|Time|UtcDateTime|Enum|Container|Guid (no Boolean: use Enum + ' +
    'enumType:"NoYes"), mappingTable?, mappings?[{mapField,mapFieldTo}] (one connection/field by default)',
  'model-descriptor':
    'Creates a MODEL: <root>/<Package>/Descriptor/<Model>.xml plus the empty <root>/<Package>/<Model>/ folder. ' +
    'objectName = the new model\'s name (never defaulted; a letter, then letters/digits/_). properties: ' +
    'displayName? (default the name), description?, publisher? and layer? (usr|cus|var|isv or their patch layers, ' +
    'by name or number — both default from the models beside it, the workspace\'s model first; with no model to ' +
    'copy from the create is refused and you ASK THE USER), version? ("1.0.0.0"), moduleReferences?[] (PACKAGE ' +
    'folder names; default ["ApplicationPlatform"]; each must exist under a configured packages root, or pass ' +
    'allowUnresolvedReferences:true; a self-reference or a reference cycle is refused), packageName? (an EXISTING ' +
    'package to add the model to — it then compiles into that package\'s assembly and answers to the cross-model ' +
    'guard; omitted = a new package named like the model), id? (default: one no visible descriptor uses), ' +
    'project? ({projectName?, projectsRoot?, solutionMode?, …} — also create a VS project for it, same contract as ' +
    'topic="project"). Top level: dryRun:true previews without writing; packagePath overrides the root (default: ' +
    'the custom write root — ModelStoreFolder on UDE, PackagesLocalDirectory otherwise). The model is added to ' +
    'CUSTOM_MODELS and D365FO_CROSS_MODEL_WRITE_MODELS in the server\'s .env so objects can be written into it ' +
    'with modelName="<Model>"; the reply lists every change. Confirm with the user before creating a model. ' +
    'Whole lifecycle (edit, delete, list, why there is no rename): get_knowledge(kind="op-spec", topic="model")',
  query:
    'title?, dataSource (root table; table also works), dataSourceName?, fields?[{name,field?}], ' +
    'dynamicFields? (default true without fields), ranges?[{field,value?,name?}] (also enabled?, status? Open|Locked|Hidden, label?) on the root data source ' +
    '(name defaults to field; value is the filter expression, e.g. "All"). Set ranges here: ' +
    'modify add-query-range edits data entities and query extensions only; add fields to an existing query with ' +
    'modify add-query-field',
  'view-extension':
    'objectName="<BaseView>.<Suffix>"; fields?[{name,dataSource (a data source of the base view),dataField? (default the name),label?,aggregation? Sum|Avg|Count|Max|Min}] ' +
    '(AxViewFieldBound). create does not read the base view: a data source it lacks fails at build',
  'query-extension':
    'none — objectName="<BaseQuery>.<Suffix>" (create does not look the query up; the modify operations read ' +
    'it — from the index, else any package folder — check every data source name against it, and refuse ' +
    'when it is found nowhere; fields are checked against the index, else the table\'s XML and its ' +
    'extensions). Writes the empty extension; fill it ' +
    'with modify (or operations[] on this create): add-data-source (a joined data source), add-query-field, ' +
    'add-query-range, each on a data source of the base query or on one the extension adds',
  view:
    'query (existing AxQuery), fields[{name,dataField?,dataSource? (a joined data source of the query),label?,helpText?,' +
    'aggregation? (Min|Max|Avg|Count|Sum),groupPrompt?,countryRegionCodes?,configurationKey?}], label? (omitted = no <Label>), ' +
    'dataSource? (default: the query\'s root data source)',
  tile:
    'label?, menuItemName (opened on click), menuItemType? (Display|Output|Action), query? (counted), ' +
    'size? (Medium|Wide|ShortWide|Large; platform default Medium), type? (Standard|Count|KPI|Link; ' +
    'default Count with a query, else Standard — pass Count to count what the menu item shows), ' +
    'refreshFrequency? (AsFastAsPermissible|TenMinutes|TwentyFourHours), helpText?, configurationKey?, ' +
    'normalImage?, imageLocation?, tileDisplay?, openMode?, formViewOption?, copyCallerQuery?, ' +
    'applyFilter?, allowUserCacheRefresh?, countryRegionCodes?, parameters?, kpi?, url?. ' +
    'Any other key is listed in the reply as NOT written.\n' +
    '  ⚠ CROSS-REFS (menuItemName, query, kpi) are written VERBATIM — pass the FINAL names.',
  kpi:
    'label?, helpText?, measurement? (aggregate measurement), measure? + measureGroup? (the <Value>), ' +
    'goalValue?, scoringPattern? (LessIsBetter|MoreIsBetter|CloserIsBetter), ' +
    'refreshFrequency? (AsFastAsPermissible|TenMinutes|TwentyFourHours), showStatus? (No|Yes), ' +
    'configurationKey?. Any other key is listed in the reply as NOT written.\n' +
    '  ⚠ CROSS-REFS (measurement, measure, measureGroup) are written VERBATIM — pass the FINAL names.',
  service:
    'serviceClass (defaults to the service name), externalName?, namespace?, description?, ' +
    'operations["opName"] or [{name?,method?,enableIdempotence?,subscriberAccessLevelRead?}]\n' +
    '  ⚠ CROSS-REFS (serviceClass) are written VERBATIM — only objectName is prefixed. Pass the FINAL ' +
    'name (e.g. "ContosoDemoNoteService", not "DemoNoteService").',
  'service-group':
    'autoDeploy? (Yes publishes at /api/services), description?, services["MyService"] or [{name?,service?}]\n' +
    '  ⚠ CROSS-REFS (services[].service) are written VERBATIM — only objectName is prefixed. Pass the ' +
    'FINAL name or the group resolves to nothing; verbatim also lets it reference an unprefixed MS service.',
  'form-part':
    'AxFormPart: a form shown as a FactBox or preview part. form (REQUIRED: the form it shows, usually built with ' +
    'the FormPart pattern), caption? (label id). A FormPart menu item (objectType=FormPart) opens it, and a ' +
    'form or form extension shows it as a part. No Tags (AxFormPart has none). Any other key is listed in the ' +
    'reply as NOT written.\n' +
    '  ⚠ CROSS-REFS (form) are written VERBATIM — pass the FINAL name.',
  cue:
    'AxPartCue: a count (or sum) of the records a menu item opens, shown as a tile on a role center or ' +
    'workspace. menuItemName (REQUIRED: the display menu item it counts and opens), label, cueMax? (default 50, ' +
    'as the designer writes), showAlert? (No|Yes), showAlertWhen? (GreaterThan|LessThan|EqualTo|NotEqualTo|' +
    'GreaterThanOrEqualTo|LessThanOrEqualTo), showAlertValue?, showSum? (No|Yes; Yes needs table + dataField, the ' +
    'field to add up), table?, dataField?, previewPartReference?. No Tags (AxPartCue has none). Any other key is ' +
    'listed in the reply as NOT written.\n' +
    '  ⚠ CROSS-REFS (menuItemName, table, previewPartReference) are written VERBATIM — pass the FINAL names.',
  'cue-group':
    'AxPartCueGroup: the cues a role center shows together. label, cues?["MyCue"] or [{cue, name? (default the ' +
    'cue)}] in display order (ElementPosition spread as the designer does). No Tags (AxPartCueGroup has none). ' +
    'Any other key is listed in the reply as NOT written.\n' +
    '  ⚠ CROSS-REFS (cues[].cue) are written VERBATIM — pass the FINAL names.',
  resource:
    'AxResource: a file shipped with the model (image, script, style sheet, HTML, XML, Power BI report, data). ' +
    'EXACTLY ONE of file (absolute path of the file to copy in) or content (its text, with fileName). fileName? ' +
    '(default the file\'s name), typeOfResource? (Images|Audio|Video|Data|PublishCSS|OnlineHelpCSS|ToolbarCSS|XmlDoc|' +
    'Html|Scripts|Styles|Text|Certificate|PowerBIReport|PCFControl; default from the extension, else Data), label?, ' +
    'helpText?. The content file is written to AxResource\\ResourceContent\\<type>\\<fileName> beside the ' +
    'descriptor, BEFORE it, and an existing one is replaced only with overwrite=true. Any other key is listed in the ' +
    'reply as NOT written.',
  'composite-data-entity':
    'AxCompositeDataEntityView (one header entity with lines embedded, for DMF). rootDataEntity (REQUIRED: the entity ' +
    'name, or {dataEntity, name?}), embedded[{dataEntity, relation (REQUIRED: the relation of that entity to the one ' +
    'it is embedded in), name? (default the entity), embedded?[] (nested)}], label, configurationKey?, ' +
    'developerDocumentation?, formRef?, entityCategory? (Parameter|Reference|Master|Document|Transaction), isReadOnly?, ' +
    'tags?. Entity and relation names are written VERBATIM and checked at build.',
  'workflow-category': 'label, helpText?, module? (the ModuleAxapta value the category groups under, e.g. ' +
    'PurchaseOrder, Customer, Ledger)',
  'workflow-type':
    'AxWorkflowTemplate ("Workflow Type" in VS). category + document (the WorkflowDocument class) — BOTH REQUIRED, ' +
    'the create is refused without them. label, helpText?, documentMenuItem?, submitToWorkflowMenuItem?, ' +
    'cancelMenuItem?, startedEventHandler?, completedEventHandler?, canceledEventHandler?, ' +
    'configDataChangeEventHandler?, configurationKey?, associationType? (Company|Global), ' +
    'supportedElements?["MyApproval"] or [{elementName, type? (Approval|Task|AutomatedTask; default Approval), ' +
    'name? (default <type><elementName>)}]. Any other key is listed in the reply as NOT written.\n' +
    '  ⚠ CROSS-REFS (category, document, menu items, event handlers, elementName) are written VERBATIM — pass the ' +
    'FINAL names.',
  'workflow-approval':
    'document (the WorkflowDocument class) — REQUIRED. label, helpText?, documentMenuItem?, ' +
    'documentPreviewFieldGroup?, resubmitMenuItem?, delegateMenuItem?, approveMenuItem?, rejectMenuItem?, ' +
    'requestChangeMenuItem? (RequestChange is enabled only with one; Deny is written disabled), ' +
    'outcomeEventHandler? (EventHandler on every enabled outcome), startedEventHandler?, canceledEventHandler?, ' +
    'workItemsCreatedEventHandler?, configurationKey?. Approve and Reject need their action menu items before the ' +
    'build. Any other key is listed in the reply as NOT written.\n' +
    '  ⚠ CROSS-REFS are written VERBATIM — pass the FINAL names.',
  'workflow-task':
    'document (the WorkflowDocument class) — REQUIRED. outcomes[{name, actionMenuItem, type? (Complete|Return|' +
    'RequestChange; default Complete), eventHandler?}] — REQUIRED, with at least one Complete outcome. label, ' +
    'helpText?, documentMenuItem?, documentPreviewFieldGroup?, delegateMenuItem?, resubmitMenuItem?, ' +
    'outcomeEventHandler? (EventHandler of every outcome without its own), startedEventHandler?, ' +
    'canceledEventHandler?, workItemsCreatedEventHandler?, configurationKey?. Reference it from a workflow-type with ' +
    'supportedElements[{elementName, type:"Task"}]. Any other key is listed in the reply as NOT written.\n' +
    '  ⚠ CROSS-REFS are written VERBATIM — pass the FINAL names.',
  'workflow-automated-task':
    'document (the WorkflowDocument class) and executionEventHandler (the class that runs the task, implementing ' +
    'WorkflowElementExecutionEventHandler) — BOTH REQUIRED. label, helpText?, canceledEventHandler?, configurationKey?. ' +
    'Reference it from a workflow-type with supportedElements[{elementName, type:"AutomatedTask"}]. Any other key is ' +
    'listed in the reply as NOT written.\n' +
    '  ⚠ CROSS-REFS are written VERBATIM — pass the FINAL names.',
  'workflow-participant-provider': workflowProviderSpec('WorkflowParticipantProvider'),
  'workflow-hierarchy-provider': workflowProviderSpec('WorkflowHierarchyProvider'),
  'workflow-queue-provider': workflowProviderSpec('WorkflowQueueProvider'),
  'workflow-due-date-provider': workflowProviderSpec('WorkflowDueDateProvider'),
  skill:
    'AxSkill, a built-in business skill for the Dynamics 365 ERP MCP server. instructions (the whole SKILL.md: ' +
    '--- front matter with name, description, optional fno-is-listed and metadata.version, then the Markdown body) ' +
    'OR instructionsFile (absolute path to that .md) — one is REQUIRED. featureClass? (an IFeature class, e.g. a ' +
    'Flight; the skill is served only while it is on), resources?[{relativePath, content}] (files beside SKILL.md, ' +
    'e.g. references/catalogue.md). Writes AxSkill\\<Name>.xml and AxSkill\\<Name>\\SKILL.md (CRLF, no BOM); ' +
    'Instructions is set to <Package>\\<Model>\\AxSkill\\<Name>\\SKILL.md for you.\n' +
    '  REFUSED, nothing written, when SKILL.md would fail the platform skill sync: no front matter, name not ' +
    'lowercase-hyphen (max 64), no description or over 1000 chars, version not MAJOR.MINOR.PATCH. The front-matter ' +
    'name must be unique across every skill in the environment. A skill is visible to every user: no secrets in it.',
};

/**
 * Full `properties` contract for one [create] objectType — the create-side twin
 * of renderOpSpec(), used by the op-spec lookup and by create-path errors.
 */
export const CREATE_TAGS_NOTE =
  'All types except classes: properties.tags ("INVENTORY" or a list) writes <Tags>; omitted = D365FO_DEFAULT_TAG; "" = none.';

/** Class-rooted types (AxClass): no Tags property exists, so create never writes or offers one. */
const NO_TAGS_CREATE_TYPES: ReadonlySet<string> = new Set(['class', 'class-extension', 'business-event']);
const NO_TAGS_NOTE = 'Tags: not supported on classes (AxClass has no Tags property); an explicit properties.tags is reported as not written, the default tag is skipped silently, and the file is never changed.';

export function renderCreatePropertySpec(objectType: string): string {
  const tagsNote = isWorkflowProviderType(objectType)
    ? 'Tags: not written for workflow providers.'
    : NO_TAGS_CREATE_TYPES.has(objectType) ? NO_TAGS_NOTE : CREATE_TAGS_NOTE;
  const spec = D365FO_FILE_CREATE_PROPERTY_SPECS[objectType];
  if (!spec) {
    return (
      `${tagsNote}\n` +
      (objectType === 'form-extension'
        ? 'The content goes in operations:[…] on this create (add-control, add-data-source, modify-property, …; ' +
          'contracts: get_knowledge(kind="op-spec", topic="add-control")).\n'
        : '') +
      `objectType '${objectType}' takes no extra \`properties\` beyond objectName/sourceCode ` +
      `(or is not a d365fo_file objectType). Types that do: ` +
      `${Object.keys(D365FO_FILE_CREATE_PROPERTY_SPECS).join(', ')}.`
    );
  }
  return (
    `d365fo_file(action="create", objectType="${objectType}") \`properties\` contract — ` +
    `pass these NESTED inside \`properties\`:\n  ${spec}\n  ${tagsNote}`
  );
}

/**
 * Params every modify call accepts regardless of operation (routing, file
 * resolution, project/backup handling). Anything outside this set and outside
 * the operation's own spec is not consumed by the operation.
 */
export const D365FO_FILE_CORE_PARAMS: ReadonlySet<string> = new Set([
  // routing / dispatch
  'action', 'params', 'operation', 'objectType', 'objectName',
  // file + model resolution
  'filePath', 'workspacePath', 'modelName', 'model', 'packageName', 'packagePath',
  // side options
  'createBackup', 'addToProject', 'projectPath', 'solutionPath', 'groundingToken',
  'autoCorrect',
  // Internal, injected by runModifyBatch — the operation names travelling in the
  // same operations[] batch, so an advisory note can tell whether its advice has
  // already been taken. It is absent from the published schema, so no caller can
  // send it; omitting it here made every batched entry report
  // "peerOperations: IGNORED (not a recognised d365fo_file parameter)" — the
  // exact false warning the batch flow exists to stop producing.
  'peerOperations',
  // Internal, injected by runModifyBatch — decisions only the BATCH can make:
  // which single entry prints the shared best-practice advisory and which fields
  // it covers. A 3-field batch printed the identical 350-char field-group
  // paragraph three times because each entry could only see itself.
  'batchAdvice',
]);

/**
 * Params an operation ADVERTISES but the write path does not actually serialise.
 * They must never be accepted in silence — the caller has to learn that the
 * value did not reach the XML (corpus cluster #35).
 *
 * Keep this list empty-by-default: an entry here is a confession, not a design.
 * An entry is either a pending VM-side (C#) task or — as with the one below — a
 * parameter the metamodel cannot express at all, in which case the note says so
 * instead of promising a fix that will never come.
 */
export const OP_UNHONOURED_PARAMS: Record<string, Record<string, string>> = {
  'add-enum-value': {
    enumValueHelpText:
      'an enum VALUE has no help text in the D365FO metamodel. Verified by reflection on this ' +
      "platform (7.0.7858.27): AxEnumValue exposes Name, Tags, Label, ConfigurationKey, Value, " +
      'CountryRegionCodes, FeatureClass — and no HelpText; only the AxEnum itself has Help/HelpText. ' +
      'Real AOT enum XML agrees. Use enumValueLabel for the value, or set HelpText on the enum.',
  },
};

/** One parameter the caller supplied that the operation will not consume. */
export interface IgnoredParam {
  name: string;
  /**
   * unknown      — not a parameter of ANY operation (usually a misspelling)
   * other-op     — a real parameter, but not one this operation reads
   * not-honoured — accepted by this operation, but never written (see OP_UNHONOURED_PARAMS)
   */
  reason: 'unknown' | 'other-op' | 'not-honoured';
  /** Closest parameter of THIS operation, when the name looks like a near-miss. */
  suggestion?: string;
  /** Why the value is dropped (for 'not-honoured'). */
  detail?: string;
}

/** Every parameter name known to any operation (plus aliases). */
function allKnownParamNames(): Set<string> {
  const names = new Set<string>(Object.keys(D365FO_FILE_PARAM_SPECS));
  for (const spec of Object.values(D365FO_FILE_OP_SPECS)) {
    for (const p of [...spec.required, ...spec.optional]) names.add(p);
  }
  for (const aliases of Object.values(OP_PARAM_ALIASES)) {
    for (const a of aliases) names.add(a);
  }
  return names;
}

/** Params this operation reads, including aliases of its required params. */
function opParamNames(operation: string): string[] {
  const spec = D365FO_FILE_OP_SPECS[operation];
  if (!spec) return [];
  const names = [...spec.required, ...spec.optional];
  for (const p of spec.required) names.push(...(OP_PARAM_ALIASES[p] ?? []));
  return names;
}

/**
 * Every param of this operation that `key` could plausibly be a misspelling of,
 * best tier first: exact (case-insensitive), then `param` ends with `key`
 * (`mandatory` → `fieldMandatory`), then `key` ends with `param`. Only
 * suffix/prefix containment is used — no fuzzy distance guessing.
 *
 * Returns only the BEST non-empty tier: a weaker match is not a rival candidate,
 * it is a worse one. Within that tier the order is required-params first, then
 * shortest name — which is what makes `name` on add-field resolve to `fieldName`
 * (required) rather than to `fieldGroupName`, so the correction the server prints
 * is also one it can safely apply.
 */
export function paramCorrectionCandidates(operation: string, key: string): string[] {
  const k = key.toLowerCase();
  const spec = D365FO_FILE_OP_SPECS[operation];
  const candidates = [...new Set(opParamNames(operation))];
  const tiers = [
    candidates.filter(p => p.toLowerCase() === k),
    candidates.filter(p => p.toLowerCase().endsWith(k)),
    candidates.filter(p => k.endsWith(p.toLowerCase())),
  ];
  const best = tiers.find(t => t.length > 0) ?? [];
  return [...best].sort((a, b) => {
    const ra = spec?.required.includes(a) ? 0 : 1;
    const rb = spec?.required.includes(b) ? 0 : 1;
    return ra !== rb ? ra - rb : a.length - b.length;
  });
}

/**
 * Near-miss suggestion for an unrecognised key: `mandatory` → `fieldMandatory`,
 * `allowDuplicates` → `indexAllowDuplicates`, `alternateKey` → `indexAlternateKey`.
 */
function suggestParam(operation: string, key: string): string | undefined {
  return paramCorrectionCandidates(operation, key)[0];
}

/**
 * Parameters the caller supplied that the operation will NOT consume.
 *
 * The wire schema advertises a free-form `params` object and the Zod schema
 * strips unknown keys, so a misspelled or misplaced parameter used to vanish
 * without a trace and the op still answered "✅". Everything this returns must
 * be surfaced to the caller.
 */
export function findIgnoredParams(
  operation: string,
  providedKeys: readonly string[],
): IgnoredParam[] {
  if (!D365FO_FILE_OP_SPECS[operation]) return [];
  const known = allKnownParamNames();
  const mine = new Set(opParamNames(operation));
  const unhonoured = OP_UNHONOURED_PARAMS[operation] ?? {};

  const ignored: IgnoredParam[] = [];
  for (const key of providedKeys) {
    if (D365FO_FILE_CORE_PARAMS.has(key)) continue;
    if (mine.has(key)) {
      if (unhonoured[key]) ignored.push({ name: key, reason: 'not-honoured', detail: unhonoured[key] });
      continue;
    }
    ignored.push({
      name: key,
      reason: known.has(key) ? 'other-op' : 'unknown',
      suggestion: suggestParam(operation, key),
    });
  }
  return ignored;
}

/** Human-readable warning block for ignored params (empty string when none). */
export function renderIgnoredParamsWarning(operation: string, ignored: readonly IgnoredParam[]): string {
  if (ignored.length === 0) return '';
  const lines = ignored.map(p => {
    if (p.reason === 'not-honoured') {
      return `  ⚠️ ${p.name}: NOT WRITTEN — ${p.detail}`;
    }
    const what = p.reason === 'unknown'
      ? 'not a recognised d365fo_file parameter'
      : `not read by operation '${operation}'`;
    const hint = p.suggestion ? ` — did you mean '${p.suggestion}'?` : '';
    return `  ⚠️ ${p.name}: IGNORED (${what})${hint}`;
  });
  return [
    `⚠️ ${ignored.length} parameter(s) did not reach the written XML:`,
    ...lines,
    `The value(s) above were NOT applied. Re-run with the correct parameter name(s).`,
  ].join('\n');
}

/**
 * Reports that an operation was called with none of the params that would make
 * it mutate anything (see D365FileOpSpec.mutationOneOf). Returns the list of
 * candidate params, or [] when the call is fine.
 */
export function findMissingMutationParams(
  operation: string,
  providedKeys: readonly string[],
): string[] {
  const oneOf = D365FO_FILE_OP_SPECS[operation]?.mutationOneOf;
  if (!oneOf || oneOf.length === 0) return [];
  const provided = new Set(providedKeys);
  return oneOf.some(p => provided.has(p)) ? [] : [...oneOf];
}

/** Required params for an operation ([] for unknown ops — matches old paramHints). */
export function getRequiredParams(operation: string): string[] {
  return D365FO_FILE_OP_SPECS[operation]?.required ?? [];
}

function renderParamLine(name: string, marker: string): string {
  const spec = D365FO_FILE_PARAM_SPECS[name];
  if (!spec) return `  ${marker} ${name}`;
  const aliasNote = OP_PARAM_ALIASES[name]?.length ? ` (alias: ${OP_PARAM_ALIASES[name].join(', ')})` : '';
  return `  ${marker} ${name} (${spec.type})${aliasNote}: ${spec.description}`;
}

/**
 * Full parameter spec for one operation — names, types, descriptions — used in
 * error messages so a failed call carries everything needed to retry correctly.
 */
export function renderOpSpec(operation: string): string {
  const op = D365FO_FILE_OP_SPECS[operation];
  if (!op) return `Unknown operation '${operation}'. Valid operations: ${Object.keys(D365FO_FILE_OP_SPECS).join(', ')}.`;
  const lines = [
    // The published schema no longer carries op params (issue #825), so the spec
    // names the lookup that returns it — otherwise the only way to see the
    // contract is to fail a call first. Kept to one line: the rationale for why
    // flat keys fail was ~340 chars in front of every spec and changed nothing
    // the caller does about it.
    `Parameter spec for operation '${operation}' — pass these NESTED inside \`params\` ` +
    `(strict MCP clients drop undeclared top-level keys). ` +
    `Re-fetch: get_knowledge(kind="op-spec", topic="${operation}").`,
    ...op.required.map(p => renderParamLine(p, 'REQUIRED')),
    ...op.optional.map(p => renderParamLine(p, 'optional')),
  ];
  if (op.note) lines.push(`Note: ${op.note}`);
  return lines.join('\n');
}
