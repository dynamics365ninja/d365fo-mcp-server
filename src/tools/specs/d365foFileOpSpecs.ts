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

/** Type + description for a single op parameter, keyed by parameter name. */
export const D365FO_FILE_PARAM_SPECS: Record<string, { type: string; description: string }> = {
  // methods
  methodName: {
    type: 'string',
    description:
      'Method name. add-method/add-display-method: derived from the source signature when omitted; ' +
      'remove-method: required. replace-code: optional scope — for form control overrides use ' +
      '"ControlName.methodName" (e.g. "PostButton.clicked").',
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
      'source NAME of the entity or view, not necessarily its table (e.g. "MyTable"). Required.',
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
      'ClusteredIndex, PrimaryIndex, SaveDataPerCompany, Label, HelpText, Extends, SystemTable.\n' +
      '    table-extension (stored as <AxPropertyModification>): the table names above plus ' +
      'ModifiedDateTime, CreatedDateTime, ModifiedBy, CreatedBy (Yes/No), CountryRegionCodes ("CZ,SK").\n' +
      '    edt: Extends, StringSize, Label, HelpText, ReferenceTable, ReferenceField (the related field ' +
      'of the EDT\'s table reference: "AccountNum" once ReferenceTable is set, or "CustTable.AccountNum" ' +
      'to set table and field in one call).\n' +
      '    class: Extends, Abstract, Final, Label.\n' +
      '    form: any single text element (Caption, Pattern) via XML fallback.\n' +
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
  positionType: {
    type: 'string',
    description:
      'AfterItem (needs previousSibling) | Begin | End. Omit to append at the end of the parent. ' +
      'These are the values D365FO form-extension metadata actually carries; anything else is refused.',
  },
  previousSibling: {
    type: 'string',
    description:
      'Name of the sibling control to position after. Implies positionType=AfterItem when that is omitted.',
  },
  baseFormName: {
    type: 'string',
    description:
      'Base form name for resolving parentControl — pass only when auto-detection from the extension name fails.',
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
    type: 'array of { fieldName, direction? ("Asc"|"Desc") }',
    description: 'Fields that make up the index.',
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
    description: 'add-relation on a data-entity: <Validate>Yes|No</Validate>. Not written when omitted (platform default).',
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
  insertIfEmpty: {
    type: 'boolean',
    description:
      'add-data-source on a form/form-extension: false writes <InsertIfEmpty>No</InsertIfEmpty> — no empty ' +
      'record is created when the data source returns none (the usual choice for a joined, read-only ' +
      'source; 12,798 shipped form data sources set it, always to No). Omitted or true = platform default (Yes).',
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
      'add-entry-point: permissions the <Grant> carries. "view"/"read" grant Read; "maintain" grants ' +
      'Correct+Create+Delete+Read+Update (plus Invoke on a ServiceOperation). DEFAULTS to "view", so a maintain privilege must say so explicitly. ' +
      'Nothing else is accepted — "full"/"edit" used to be taken and silently degraded to Read-only.',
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
    description: 'Submenu the item or submenu goes under, plain name (e.g. "Inquiries", nested ones too). Omit for the top level.',
  },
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
  'add-method': {
    required: ['methodName', 'sourceCode'],
    optional: ['methodModifiers', 'methodReturnType', 'methodParameters', 'tags', 'tagsMode'],
    note:
      'Adds OR updates in place when the method name exists (position preserved). methodName is derived ' +
      'from the source signature when omitted. sourceCode may carry several methods at once. ' +
      'Forms: methodName="DataSource.method", "DataSource.Field.method" or "Control.method" adds that override; ' +
      'one that exists already (LineDs.init, OkButton.clicked) has its source replaced in place.',
  },
  'remove-method': {
    required: ['methodName'],
    optional: [],
    note:
      'Forms: methodName="DataSource.method" or "Control.method" removes that data source or control method ' +
      '(the last override of a control also removes its holder; a data source keeps an empty <Methods />). ' +
      'A data source FIELD method ("DS.Field.method") is refused: change it with replace-code.',
  },
  'replace-code': {
    required: ['oldCode', 'newCode'],
    optional: ['methodName'],
    note:
      'Surgical oldCode→newCode replacement — NOT sourceCode/methodCode. Preferred for rewriting a known ' +
      'method. Form control overrides: methodName="ControlName.methodName".',
  },
  'add-field': {
    required: ['fieldName'],
    optional: ['fieldType', 'fieldBaseType', 'fieldEnumType', 'fieldEnumValues', 'fieldStringSize', 'fieldMandatory', 'fieldLabel', 'fieldHelpText', 'dataField', 'dataSource', 'fieldGroupName', 'autoCorrect', 'unmapped', 'computedFieldMethod', 'sourceCode', 'tags', 'tagsMode'],
    mutationOneOf: ['fieldType', 'fieldEnumType', 'dataField', 'dataSource', 'fieldBaseType', 'unmapped'],
    note:
      'Table/table-extension: a fieldType EDT or fieldEnumType enum that does not exist is created first ' +
      '(fieldBaseType, fieldStringSize, fieldLabel and fieldEnumValues shape it), and fieldBaseType alone gets ' +
      'an EDT named after the field (reused when one of that name and base type exists). ' +
      'Enum field: pass fieldEnumType="<enum name>" and NO fieldType — an enum-typed table field ' +
      'is an AxTableFieldEnum with an EnumType and needs no EDT. (fieldType is the EDT name here, ' +
      'never an XML element name like "AxTableFieldEnum" — that one is read as fieldEnumType when the ' +
      'enum is unambiguous, unless autoCorrect=false.) ' +
      'Container field: prefer a container EDT — fieldType="Bitmap" for an image, "Blobdata" for a binary payload; the base type resolves itself. Pass fieldBaseType="Container" and NO fieldType only for a bare container (52 of 332 shipped container fields), which draws BPErrorTableFieldNotDefinedUsingType. "Container" is never an EDT name. Table/table-extension: otherwise fieldType (EDT) is REQUIRED. data-entity-extension: pass dataField AND ' +
      'dataSource instead — BOTH, or nothing is written; a mapped field has no EDT of its own, it points ' +
      'at dataField on the entity data source dataSource. fieldGroupName is optional and only applies to ' +
      'a data-entity-extension: it appends the field to that BASE-entity field group (shipped extensions ' +
      'use AutoReport). It is not defaulted — a group the base entity does not have is a compile error. ' +
      'data-entity: same dataField + dataSource contract — adds an AxDataEntityViewMappedField to the ' +
      'entity itself; dataSource must be a datasource of the entity\'s own query (add it first with ' +
      'add-data-source, e.g. a DisplayValue field from an outer-joined DimensionSetEntity). ' +
      'view: pass dataSource (a data source of the view, not necessarily its table name) and dataField ' +
      '(defaults to fieldName) — writes an AxViewFieldBound, which has no EDT; fieldType does not apply. ' +
      'fieldLabel is optional. ' +
      'UNMAPPED FIELD (data-entity AND data-entity-extension): a field with its own type that is filled in code ' +
      '(a virtual Base64/content column set in postLoad, a derived value) instead of reading a datasource field. ' +
      'Pass unmapped=true, NO dataField/dataSource and a type: fieldType (EDT) and/or fieldBaseType ' +
      '(String|Integer|Int64|Real|Date|Time|UtcDateTime|Enum|Container|Guid) or fieldEnumType (a bare fieldType without unmapped=true is NOT enough). ' +
      'Writes AxDataEntityViewUnmappedField<Type> with <ExtendedDataType>/<EnumType> and ' +
      '<IsComputedField>No</IsComputedField> at the end of <Fields>; no datasource is needed, the query, keys, ' +
      'public names and staging reference are untouched. A String needs an EDT or fieldStringSize; the base type ' +
      'of an EDT comes from the index when fieldBaseType is not given (else the call asks for it); fieldStringSize is a positive integer; fieldGroupName does not apply. ' +
      'fieldLabel/fieldHelpText/fieldMandatory apply. COMPUTED (data-entity only): computedFieldMethod=<static ' +
      'method> makes it a SQL computed column; pass sourceCode (the method, returning SysComputedColumn SQL) or ' +
      'have the method already on the entity; to compute an existing MAPPED field use modify-field ' +
      'computedFieldMethod. ⚠ DMF staging: an unmapped field is NOT copied to the entity staging table ' +
      'automatically by add-field (create with dataManagementEnabled does include them) — add the same field ' +
      '(name, EDT/type) to the <Entity>Staging table with add-field on that table, or import/export of the ' +
      'column fails. Example: d365fo_file(action="modify", objectType="data-entity", objectName="ContosoMyEntity", ' +
      'operation="add-field", fieldName="ContentBase64", fieldType="Notes", unmapped=true).',
  },
  'modify-field': {
    required: ['fieldName'],
    optional: ['fieldType', 'fieldMandatory', 'fieldLabel', 'fieldHelpText', 'fieldEnumType', 'fieldStringSize', 'fieldAllowEdit', 'fieldIgnoreEdtRelation', 'computedFieldMethod', 'sourceCode', 'tags', 'tagsMode'],
    mutationOneOf: ['fieldType', 'fieldMandatory', 'fieldLabel', 'fieldHelpText', 'fieldEnumType', 'fieldStringSize', 'fieldAllowEdit', 'fieldIgnoreEdtRelation', 'computedFieldMethod', 'tags'],
    note:
      'DATA-ENTITY: computedFieldMethod turns the entity\'s own mapped field into a computed (unmapped) ' +
      'field of the source field\'s type and EDT (fieldType overrides the EDT), in one write with its ' +
      'static method: sourceCode when given, else an existing method of that name, else a generated ' +
      'SysComputedColumn::returnField over the field it was mapped to. A key field is refused. ' +
      'fieldType (an EDT name) works on an ENUM field too — it re-types the field to that EDT; fieldLabel ' +
      'takes a label id or raw text. fieldAllowEdit=false writes <AllowEdit>No</AllowEdit> (staging key ' +
      'fields, BPErrorTablePrimaryKeyEditable); fieldIgnoreEdtRelation=true writes ' +
      '<IgnoreEDTRelation>Yes</IgnoreEDTRelation> (a field whose EDT has a relation, ' +
      'BPErrorEDTNotMigrated / BPUpgradeMetadataEDTRelation). Both are written by this server in ' +
      'canonical element order (also without the bridge); create accepts the same as ' +
      'fields[].allowEdit / fields[].ignoreEdtRelation.',
  },
  'rename-field': {
    required: ['fieldName', 'fieldNewName'],
    optional: [],
    note: 'Also fixes index DataField refs and TitleField1/2.',
  },
  'remove-field': {
    required: ['fieldName'],
    optional: ['dataSourceName'],
    note: 'data-entity: also removes the field entry it reads in the view data-source field list (only in dataSourceName, if given).',
  },
  'replace-all-fields': {
    required: ['fields'],
    optional: [],
    note: 'Atomic rewrite of ALL fields (corrupted field names).',
  },
  'add-display-method': {
    required: ['methodName', 'sourceCode'],
    optional: ['displayMethodReturnEdt', 'tags', 'tagsMode'],
    note:
      'Display method with [SysClientCacheDataMethodAttribute]. Pass methodName + displayMethodReturnEdt ' +
      'to auto-generate a stub INSTEAD of sourceCode, or methodName + sourceCode for a custom body.',
  },
  'add-table-method': {
    required: ['methodName', 'sourceCode'],
    optional: ['tableMethodType', 'tableKeyField', 'tags', 'tagsMode'],
    note:
      'Canonical find/exist/findByRecId/validateWrite/validateDelete/initValue boilerplate. Pass ' +
      'tableMethodType (+ tableKeyField for find/exist) to auto-generate INSTEAD of methodName+sourceCode.',
  },
  'add-index': {
    required: ['indexName', 'indexFields'],
    optional: ['indexAllowDuplicates', 'indexAlternateKey', 'indexEnabled', 'indexValidTimeStateKey', 'indexValidTimeStateMode', 'tags', 'tagsMode'],
  },
  'remove-index': { required: ['indexName'], optional: [] },
  'add-full-text-index': {
    required: ['indexName', 'indexFields'],
    optional: [],
    note: '<FullTextIndexes> is a separate collection from <Indexes> with its own element type — add-index cannot reach it. Table and table-extension.',
  },
  'remove-full-text-index': { required: ['indexName'], optional: [] },
  'add-table-mapping': {
    required: ['mapName'],
    optional: ['mappingTable', 'mappingConnections'],
    note: 'Records that the table takes part in an AxMap. mapName is the MAP; each connection pairs mapField (on the map) with mapFieldTo (on this table). Table and table-extension.',
  },
  'remove-table-mapping': { required: ['mapName'], optional: [] },
  'add-relation': {
    required: ['relationName', 'relatedTable'],
    optional: ['relationConstraints', 'relationCardinality', 'relatedTableCardinality', 'relationshipType', 'relationOnDelete', 'role', 'relatedEntityRole', 'useDefaultRoleNames', 'validate', 'tags', 'tagsMode'],
    note:
      'DATA ENTITY (objectType="data-entity"): writes an AxDataEntityViewRelation into <Relations>. relatedTable is the ' +
      'related ENTITY, relationConstraints [{fieldName, relatedFieldName}] are REQUIRED (fieldName is a field of this ' +
      'entity, relatedFieldName of the related entity; both are checked, as is that the related entity exists), ' +
      'relationshipType is Association (default) | Composition | Aggregation | Link | Specialization | ForeignKey ' +
      '(ForeignKey writes i:type AxDataEntityViewRelationForeignKey with RelationshipType Association), cardinalities ' +
      'relationCardinality ZeroMore | ZeroOne | ExactlyOne | OneMore, relatedTableCardinality ZeroOne | ExactlyOne ' +
      '(defaults ZeroMore / ExactlyOne). role / relatedEntityRole / ' +
      'useDefaultRoleNames / validate are entity-only. A relation of the same name with the same definition (tags ignored) is a no-op ' +
      'and its tags are left alone, with a different definition it is refused. tags / tagsMode write <Tags> on the ' +
      'relation and on each constraint it creates, like on a table; relationOnDelete does not apply to an entity relation. ' +
      'ODATA $expand: to expose child lines under a parent entity, put a Composition relation on the CHILD entity ' +
      '(relatedTable = the parent, relatedTableCardinality=ExactlyOne, constraints = the key fields linking child to ' +
      'parent) and set role to the name of the collection navigation property that appears on the PARENT ' +
      '(e.g. "SalesOrderHeaderCharges"); relatedEntityRole names the single-valued property on the child. The parent ' +
      'entity needs no change. TABLE / TABLE-EXTENSION: '
      + 'relationOnDelete (None | Restricted | Cascade | CascadeRestricted) writes <OnDelete> on the relation, ' +
      'the fix for BPCheckMissingDeleteActions. When the table or table-extension ALREADY has a relation ' +
      'named relationName, only its OnDelete is set (relatedTable not needed, nothing else changes), in the ' +
      'element order shipped metadata uses (after Cardinality, before RelatedTable). An existing value is ' +
      'replaced.',
  },
  'remove-relation': { required: ['relationName'], optional: [], note: 'Table, table-extension and data-entity (the entity relation is removed with its constraints).' },
  'add-delete-action': {
    required: ['deleteActionName'],
    optional: ['deleteActionTable', 'deleteActionType', 'deleteActionRelation'],
    note:
      'objectType="table" only. deleteActionTable defaults to deleteActionName; deleteActionType ' +
      'defaults to Restricted. Re-sending the same deleteActionName with a DIFFERENT deleteActionType ' +
      'rewrites the entry in place — it is a repair path, not a no-op. The delete action and a relation\'s ' +
      'OnDelete are two spellings of one rule: name a relation only when its OnDelete is None (see ' +
      'deleteActionRelation); OnDelete on the relation alone needs no delete action.',
  },
  'remove-delete-action': { required: ['deleteActionName'], optional: [] },
  'add-field-group': {
    required: ['fieldGroupName'],
    optional: ['fieldGroupFields', 'fieldGroupLabel', 'tags', 'tagsMode'],
  },
  'remove-field-group': { required: ['fieldGroupName'], optional: [] },
  'remove-field-from-field-group': {
    required: ['fieldGroupName', 'fieldName'],
    optional: [],
    note:
      'objectType="table-extension" (or "table"). The undo of add-field-to-field-group for ONE field: works on a ' +
      'group the extension owns (<FieldGroups>) and on a <FieldGroupExtensions> entry that extends a BASE-table group ' +
      '(remove-field-group refuses those, correctly: the group belongs to the base table). When the removed field ' +
      'was the last in a <FieldGroupExtensions> entry the whole entry is deleted, and an emptied ' +
      '<FieldGroupExtensions> collapses to <FieldGroupExtensions />; an extension-owned group that becomes empty ' +
      'stays (remove-field-group deletes it). A field that is not in the group is reported and nothing is written. ' +
      'fieldName is the name as written in the group, prefix included.',
  },
  'add-field-to-field-group': {
    required: ['fieldGroupName', 'fieldName'],
    optional: ['extendBaseFieldGroup', 'autoCorrect'],
    note:
      'table-extension: a group owned by the BASE table is detected and extended through ' +
      '<FieldGroupExtensions> on its own (reported as a Note) — pass extendBaseFieldGroup=true to state ' +
      'it up front, or autoCorrect=false to have the mismatch error instead. ' +
      'fieldName follows the prefix add-field applied: send both in one operations[] and the bare name is ' +
      'retargeted at the prefixed field (reported as a Note), unless the base table declares a field of ' +
      'that name too — then it is taken as naming the base-table field.',
  },
  'add-field-modification': {
    required: ['fieldName'],
    optional: ['fieldLabel', 'fieldMandatory'],
    note: 'table-extension only: override a base-table field\'s label/mandatory.',
  },
  'add-data-source': {
    required: ['dataSourceName', 'dataSourceTable'],
    optional: ['joinSource', 'linkType', 'joinField', 'relatedField', 'dataSourceReadOnly', 'insertIfEmpty'],
    note:
      'form-extension: adds a data source to the extension; insertIfEmpty=false writes InsertIfEmpty=No ' +
      '(what the VS designer writes for a new one, and what a joined read-only source wants). ' +
      'data-entity: adds an embedded QUERY datasource with its join relation to the entity\'s ' +
      'ViewMetadata — dataSourceName/dataSourceTable name it, joinSource is the datasource to nest under ' +
      '(default: the root), linkType is the join mode (default InnerJoin; OuterJoin for optional ' +
      'lookups), and joinField + relatedField are REQUIRED (joinField on the parent datasource, ' +
      'relatedField on the new table — DefaultDimension → DimensionSetEntity.RecId). dataSourceReadOnly=true ' +
      'writes IsReadOnly. Map its fields afterwards with add-field (dataField + dataSource).',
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
      'objectType="data-entity" only. Adds an <AxQuerySimpleDataSourceRange> to the <Ranges> that the ' +
      'named data source OWNS inside <ViewMetadata>. dataSourceName is the <Name> of either the root ' +
      'data source (<AxQuerySimpleRootDataSource>, usually the primary table) or a joined one ' +
      '(<AxQuerySimpleEmbeddedDataSource>) — a joined data source keeps its own <Ranges>, and filtering ' +
      'the joined table is not the same query as filtering the root. ' +
      'rangeName defaults to rangeField when omitted. ' +
      'rangeValue is required (e.g. "1" to restrict to active rows); pass "" (two characters) for the ' +
      'empty-string filter. Idempotent per data source.',
  },
  'remove-query-range': {
    required: ['dataSourceName', 'rangeName'],
    optional: [],
    note:
      'objectType="data-entity" only. Removes the <AxQuerySimpleDataSourceRange> whose <Name> equals ' +
      'rangeName from the <Ranges> the named data source OWNS — a same-named range on a joined data ' +
      'source is left alone. Collapses <Ranges> to <Ranges /> when empty. Idempotent.',
  },
  'add-control': {
    required: ['controlName', 'parentControl'],
    optional: [
      'controlDataSource', 'controlDataField', 'controlType', 'controlLabel',
      'positionType', 'previousSibling', 'baseFormName',
      'controlPattern', 'controlPatternVersion', 'controlChildren',
    ],
    note: 'objectType="form": parentControl="Design" adds the control at the TOP LEVEL of the '
      + 'form design — use it for the first control on a form whose design is still empty. '
      + 'Otherwise pass the exact name of an existing container (Tab, TabPage, Group, Grid). '
      + 'objectType="form-extension": parentControl may name a base-form container OR a container '
      + 'the extension itself defines — the writer picks the right XML shape from which it is, so '
      + 'just pass the name. Under a BASE-FORM parent bound to a table field group via <DataGroup>, a '
      + 'field that group lists is REFUSED: the compiler generates the group\'s members, so an explicit '
      + 'control collides — adding the field to the group is all it takes. A field outside the group is '
      + 'written (still refused when the membership cannot be read). On an EXTENSION-OWNED <DataGroup> '
      + 'parent the control IS written, with a warning: '
      + 'nothing tops that group up, so the explicit control is what puts the field on the form, and '
      + 'the field group entry is needed as well so a later designer Refresh does not discard it. '
      + 'previousSibling / positionType (Begin, End) place the control: on objectType="form" and under an '
      + 'extension-defined parent by its order among the children of the parent, under a base-form parent as '
      + '<PositionType>AfterItem</PositionType> + <PreviousSibling>. On a control the file ALREADY defines, '
      + 'add-control with previousSibling or positionType MOVES it there (same parent only; to change parent, '
      + 'move-control) — the way to put a field next to another after creating it. '
      + 'Without controlType, a surrogate foreign key (an Int64 field whose EDT derives from RefRecId, related '
      + 'to RecId of a table that has a replacement key, e.g. SalesTable.WorkerSalesTaker) gets a reference group '
      + 'bound by ReferenceField, the control the form designer adds; pass controlType="Int64" for a plain one. '
      + 'Set a reference group\'s ReplacementFieldGroup afterwards with modify-property. '
      + 'NEW TAB PAGE with a group and a bound field, with explicit names, in one call (form-extension): '
      + 'parentControl = the Tab control (base form or extension), controlType="TabPage", controlName="<Prefix>FooTab", '
      + 'controlLabel="@MyModel:Foo", controlChildren=[{controlName:"<Prefix>FooGroup", controlType:"Group", '
      + 'controlChildren:[{controlName:"<Prefix>FooField", controlDataSource:"PurchTable", controlDataField:"<Prefix>Foo"}]}]. '
      + 'The same structure can be built step by step in one operations[] batch: the TabPage first, then add-control '
      + 'with parentControl set to the name of the page, then the field with parentControl set to the name of the group. '
      + 'A TabPage is written as an AxFormExtensionControl envelope around an AxFormTabPageControl (Pattern '
      + 'FieldsFieldGroups, PatternVersion 1.1 unless controlPattern says otherwise) whose nested <Controls> hold the '
      + 'group and the field, the shape Visual Studio saves. A Tab holds only TabPages; a TabPage goes only into a Tab. '
      + 'NAMES: always pass an explicit controlName. The designer defaults (FormTabPageControl1, FormGroupControl1) '
      + 'say nothing about the control and are flagged. The AxFormExtensionControl wrapper is named "<controlName>Extension" '
      + '(numbered when taken), the same on every run; rename-control changes names later. '
      + 'A BASE-FORM parent is refused only when that parent control (or an ancestor) itself carries <DataGroup> '
      + 'in the base form XML. A group that is merely NAMED like a table field group is fine.',
  },
  'rename-control': {
    required: ['controlName', 'newControlName'],
    optional: [],
    note:
      'objectType="form-extension". Renames a control THE EXTENSION defines: its <Name>, its wrapper ' +
      '<AxFormExtensionControl> name (when that is the generated "<control>Extension" or FormExtensionControl<random> ' +
      'kind; a hand-chosen wrapper name is kept) and every <Parent> / <PreviousSibling> in the same extension that ' +
      'points at it. A control of the BASE form cannot be renamed from an extension, and a new name the base form ' +
      'already uses is refused. Other occurrences left in the extension file are counted, as is AutoDeclaration=Yes; ' +
      'X++ in other objects (formControlStr / element.<name> in CoC classes) is NOT searched or rewritten: check it ' +
      'with find_references. ' +
      'Idempotent: a second run, finding only the new name, changes nothing. This is the operation that ' +
      'modify-property on a control Name points to.',
  },
  'remove-control': {
    required: ['controlName'],
    optional: ['removeSeparator'],
    note:
      'objectType="form" or "form-extension". Removes the control WHEREVER it sits in the design — '
      + 'controls nest (ActionPane → ButtonGroup → Button), so no parentControl is needed. '
      + 'On a form-extension the whole <AxFormExtensionControl> envelope goes, not just its '
      + '<FormControl>: an envelope without its control is a <Parent> reference to nothing. '
      + 'A control the form SHOWS but does not DEFINE belongs to the base form and is reported as '
      + 'not found — a form extension cannot delete a base control, only hide it '
      + '(modify-property Visible=No on a control extension). Emptying a <Controls> collection '
      + 'collapses it to <Controls />, the spelling the serializer uses.',
  },
  'add-entry-point': {
    required: ['entryPointObjectName', 'entryPointObjectType'],
    optional: ['entryPointName', 'accessLevel'],
    note:
      'objectType="security-privilege". Adds one <AxSecurityEntryPointReference> — the block that ' +
      'grants a menu item or service operation through this privilege. create takes only ONE entry ' +
      'point (properties.targetObject), so this is how a privilege gets a second: without it the only ' +
      'route was create(overwrite=true, xmlContent=...), i.e. hand-authored XML. ' +
      'entryPointObjectType is a CLOSED enum (MenuItemDisplay | MenuItemAction | MenuItemOutput | ' +
      'ServiceOperation | None) — an unknown value deserializes to nothing, so the privilege would ' +
      'build clean, pass BP and grant access to no object at all. ' +
      'entryPointName defaults to entryPointObjectName (they are equal in 910 of the 1036 shipped ' +
      'entry points). accessLevel is "view"/"read" (Read) or "maintain" (Correct+Create+Delete+Read+Update, plus Invoke on a ServiceOperation); ' +
      'it defaults to "view", so pass "maintain" explicitly for a maintain privilege. ' +
      'Idempotent on the entry point <Name>.',
  },
  'remove-entry-point': {
    required: [],
    optional: ['entryPointName', 'entryPointObjectName', 'entryPointObjectType'],
    mutationOneOf: ['entryPointName', 'entryPointObjectName'],
    note:
      'objectType="security-privilege". Removes one <AxSecurityEntryPointReference> — the block that '
      + 'grants a menu item through this privilege. Identify it by entryPointName, or by '
      + 'entryPointObjectName (+ entryPointObjectType when the same object is referenced through two '
      + 'entry-point types). Two matches are REFUSED rather than resolved: removing the wrong entry '
      + 'point revokes access to a different object, builds clean, and only surfaces as a user losing '
      + 'a form. Removing the last one collapses <EntryPoints> to <EntryPoints />. '
      + 'A privilege left with no entry points and no data-entity permissions grants nothing — delete '
      + 'it with d365fo_file(action="delete") and drop its BP suppression entry.',
  },
  'add-duty': {
    required: ['dutyName'],
    optional: [],
    note:
      'objectType="security-role" or "security-role-extension". Appends one <AxSecurityDutyReference> to ' +
      '<Duties>. To a STANDARD role, add through a security-role-extension ("<BaseRole>.<Prefix>Extension"). ' +
      'Idempotent, case-insensitively: a duty already listed is SKIPPED and reported. Checked against the ' +
      'symbol index: a name that exists only as a privilege is REFUSED (use add-privilege); an unknown name ' +
      'is WARNED about and still written, because it may come later in the same batch or not be indexed ' +
      'yet. On an extension, a duty the base role already references is warned about and still written.',
  },
  'remove-duty': {
    required: ['dutyName'],
    optional: [],
    note:
      'objectType="security-role" or "security-role-extension". Removes one <AxSecurityDutyReference>. A ' +
      'name that is not listed comes back with the list that is there; a name listed twice is REFUSED ' +
      'rather than guessed. Removing the last one collapses the list to <Duties />. An extension lists ' +
      'only what it adds: a duty of the base role cannot be removed through it.',
  },
  'add-privilege': {
    required: ['privilegeName'],
    optional: [],
    note:
      'objectType="security-role", "security-duty", "security-role-extension" or "security-duty-extension". ' +
      'Appends one <AxSecurityPrivilegeReference> to <Privileges>. To a STANDARD role or duty, add through ' +
      'its extension ("<Base>.<Prefix>Extension"). Idempotent, case-insensitively: a privilege already ' +
      'listed is SKIPPED and reported. Checked against the symbol index: a name that exists only as a duty ' +
      'is REFUSED (a role takes it through add-duty); an unknown name is WARNED about and still written, ' +
      'because it may come later in the same batch or not be indexed yet. On an extension, a privilege the ' +
      'base object already references is warned about and still written.',
  },
  'remove-privilege': {
    required: ['privilegeName'],
    optional: [],
    note:
      'objectType="security-role", "security-duty", "security-role-extension" or "security-duty-extension". ' +
      'Removes one <AxSecurityPrivilegeReference>. A name that is not listed comes back with the list that ' +
      'is there; a name listed twice is REFUSED rather than guessed. Removing the last one collapses the ' +
      'list to <Privileges />. An extension lists only what it adds: a privilege of the base object cannot ' +
      'be removed through it.',
  },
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
  'add-enum-value': {
    required: ['enumValueName'],
    optional: ['enumValueLabel', 'enumValueHelpText', 'enumValueInt', 'enumValueCountryRegionCodes', 'tags', 'tagsMode'],
  },
  'modify-enum-value': {
    required: ['enumValueName'],
    optional: ['enumValueNewName', 'enumValueLabel', 'enumValueInt', 'tags', 'tagsMode'],
    mutationOneOf: ['enumValueNewName', 'enumValueLabel', 'enumValueInt', 'tags'],
  },
  'remove-enum-value': { required: ['enumValueName'], optional: [] },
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
  'move-control': {
    required: ['controlName'],
    optional: ['parentControl', 'previousSibling', 'positionType'],
    note:
      'objectType="form" (a form of your own model). Moves an existing control, with everything under it, ' +
      'to parentControl (a Group/Tab/TabPage/Grid/… that has <Controls>; omitted or "Design" = the design ' +
      'itself) — after previousSibling, or positionType "Begin"/"End" (default End). The control\'s XML is ' +
      'kept byte for byte, only re-indented. A move into the control\'s own subtree, or into a control ' +
      'with no <Controls>, or a non-TabPage into a Tab, is refused; a control already there is skipped. To convert a form to a pattern: ' +
      'wrap-controls builds the containers, move-control fills them, modify-property sets the design\'s ' +
      'Pattern and PatternVersion (both, in one operations[] call).',
  },
  'wrap-controls': {
    required: ['controlNames', 'containerName'],
    optional: ['containerType', 'containerPattern', 'containerPatternVersion', 'containerCaption', 'containerStyle'],
    note:
      'objectType="form". Puts existing controls (controlNames, all children of ONE parent) into a NEW ' +
      'container where the first of them was, in their current order. containerType Group (default), ' +
      'TabPage or Tab (a Tab holds TabPages only). containerPattern (e.g. FieldsFieldGroups, ToolbarList) ' +
      'gets containerPatternVersion, default the newest the pattern catalogue knows. containerCaption (label ' +
      'id), containerStyle (e.g. FastTabs on a Tab). Written in shipped element order (Pattern before ' +
      '<Controls>, Caption and Style after it); a property the type never carries (Caption on a Tab) is ' +
      'refused. FastTabs: wrap each group in a TabPage, then the pages in a Tab with containerStyle=FastTabs.',
  },
  'modify-property': {
    required: ['propertyPath', 'propertyValue'],
    optional: ['controlName', 'dataSourceName', 'tagsMode'],
    note:
      'On security-privilege, security-duty and security-role, propertyPath="Label" or "Description" is also served (element written in serializer order Name, Description, Label, Tags; empty propertyValue removes it; idempotent; plain text is turned into a label id unless autoCorrect=false). ' +
      'propertyPath="Tags" (any object type, including security-privilege, security-duty, security-role and their extensions, where Tags is the only property modify-property accepts on the extensions) sets the <Tags> of the object in canonical position: replaces by default, tagsMode=add|remove combines with the existing ones, an empty propertyValue removes the element. ' +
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
};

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
    'label, tableGroup, tableType, titleField1/2, cacheLookup?, primaryIndex?, ' +
    'allowRowVersionChangeTracking? (dual-write), subscriberAccessLevel? ("Read=Allow,Create=Deny" | ' +
    '{read:"Allow"} | "No Access" | "None"; default what xppbp expects: No Access on TempDB/InMemory/Staging, ' +
    'Read=Allow otherwise), operationalDomain? (Company|Shared|Local; default Local on TempDB/InMemory/Staging, ' +
    'else Company, or Shared with saveDataPerCompany:false), created/modifiedBy/DateTime?, ' +
    'fields[{name,type?|edt?|fieldType?,enumType?,enumValues?,label?,mandatory?,allowEdit?,ignoreEdtRelation?}] — enum fields need ' +
    'A missing EDT/enum, or one for a primitive-only field, is created first (see add-field). ' +
    'enumType ONLY (it makes the field an AxTableFieldEnum by itself; fieldType is optional), ' +
    'allowEdit:false writes AllowEdit=No (staging key fields), ignoreEdtRelation:true writes IgnoreEDTRelation=Yes ' +
    '(EDT with a relation), validTimeStateFieldType? (Date|UtcDateTime — then ADD the ValidFrom/ValidTo ' +
    'fields yourself and give the key index validTimeStateKey:true), ' +
    'indexes?[{name,fields[],allowDuplicates?,alternateKey?,validTimeStateKey?,validTimeStateMode?("Gap"|"NoGap")}], ' +
    'relations?[{name,relatedTable,constraints[{field,relatedField}],onDelete?(Restricted|Cascade|CascadeRestricted|None; ' +
    'default Restricted)}]. BP defaults written after the create, listed in the reply: PrimaryIndex and ' +
    'alternate-key fields AllowEdit=No + Mandatory=Yes, a field in no group joins AutoReport, a field whose EDT ' +
    'has a relation gets that table relation (unless ignoreEdtRelation), every relation gets OnDelete, ' +
    'Cardinality, RelatedTableCardinality and RelationshipType',
  enum:
    'label, useEnumValue, configurationKey, isExtensible, enumValues[{name,value?,label?,helpText?}] — ' +
    'every member keeps its number: the value you pass (or its position when you pass none) is written as ' +
    'an explicit <Value>, except 0, which the serialiser omits. A member WITHOUT <Value> is 0, not the ' +
    'next ordinal, so an enum written without them has every member equal to 0 — it builds clean and ' +
    'enum2int() returns 0 for all of them. isExtensible forces UseEnumValue=No and is refused only in ' +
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
    'fields[{name,edt?,enumType?,label?,mandatory?,fieldType?}] — enum fields need ' +
    'fieldType:"AxTableFieldEnum" + enumType',
  edt: 'label, extends, edtType, stringSize',
  'edt-extension':
    'label?, helpText?, stringSize?, extends?, formHelp?, propertyModifications?[{name,value}] = the change',
  form: 'caption, pattern or formTemplate (an unknown name is refused), dataSource (omitted: taken from the form name), ' +
    'linesDataSource, gridFields[], sections[]; sourceCode: the form class followed by its methods',
  'security-privilege':
    'label, targetObject, objectType (MenuItemDisplay|MenuItemAction|MenuItemOutput|ServiceOperation), ' +
    'accessLevel (view|read = Read only, maintain = Correct+Create+Delete+Read+Update, plus Invoke on a ServiceOperation — nothing else is accepted; "full"/"edit" ' +
    'used to degrade silently to Read-only), dataEntity (grants perms)',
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
    'primaryTable + fields[{name,dataField?}] (an entry with unmapped:true — {name, unmapped:true, type|enumType, edt?, ' +
    'stringSize?, label?, mandatory?}; create has no index, so give type or enumType — is an UNMAPPED field: ' +
    'AxDataEntityViewUnmappedField<Type>, filled in code, not in the query, never the key; with ' +
    'dataManagementEnabled it gets a staging column too; at least one mapped field is still required) — BOTH REQUIRED (without them the entity has no query ' +
    'and returns no data, which builds clean; the create is refused instead), primaryKey?, ' +
    'primaryKeyFields?[], isPublic?, entityCategory? ' +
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
    'dynamicFields? (default true without fields), ranges?[{field,value?,name?}] on the root data source ' +
    '(name defaults to field; value is the filter expression, e.g. "All"). Set ranges here: ' +
    'modify add-query-range edits data entities only',
  view:
    'query (existing AxQuery), fields[{name,dataField?}], label? (omitted = no <Label>), ' +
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
};

/**
 * Full `properties` contract for one [create] objectType — the create-side twin
 * of renderOpSpec(), used by the op-spec lookup and by create-path errors.
 */
export const CREATE_TAGS_NOTE =
  'All types: properties.tags ("INVENTORY" or a list) writes <Tags>; omitted = D365FO_DEFAULT_TAG; "" = none.';

export function renderCreatePropertySpec(objectType: string): string {
  const spec = D365FO_FILE_CREATE_PROPERTY_SPECS[objectType];
  if (!spec) {
    return (
      `${CREATE_TAGS_NOTE}\n` +
      `objectType '${objectType}' takes no extra \`properties\` beyond objectName/sourceCode ` +
      `(or is not a d365fo_file objectType). Types that do: ` +
      `${Object.keys(D365FO_FILE_CREATE_PROPERTY_SPECS).join(', ')}.`
    );
  }
  return (
    `d365fo_file(action="create", objectType="${objectType}") \`properties\` contract — ` +
    `pass these NESTED inside \`properties\`:\n  ${spec}\n  ${CREATE_TAGS_NOTE}`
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
