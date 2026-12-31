/**
 * Parameter specs of the table operations of d365fo_file modify.
 *
 * Kept apart from the operation code on purpose: d365foFileOpSpecs.ts splices
 * these into D365FO_FILE_OP_SPECS, and that table is read by get_knowledge and
 * prepare, which must not load the write path to answer. So this file has no
 * runtime imports (tests/utils/layering.test.ts holds it to that).
 */

import type { D365FileOpSpec } from '../../../specs/d365foFileOpSpecs.js';

export const TABLE_OP_SPECS = {
  'add-field': {
    required: ['fieldName'],
    optional: ['fieldType', 'fieldBaseType', 'fieldEnumType', 'fieldEnumValues', 'fieldStringSize', 'fieldMandatory', 'fieldLabel', 'fieldHelpText', 'fieldGroupPrompt', 'dataField', 'dataSource', 'fieldGroupName', 'autoCorrect', 'unmapped', 'computedFieldMethod', 'sourceCode', 'tags', 'tagsMode'],
    mutationOneOf: ['fieldType', 'fieldEnumType', 'dataField', 'dataSource', 'fieldBaseType', 'unmapped', 'computedFieldMethod'],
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
      'fieldLabel is optional. fieldGroupPrompt (table/table-extension only) writes <GroupPrompt>, the caption the ' +
      'field shows inside a field group (a label id, or raw text that becomes one like fieldLabel). ' +
      'view, COMPUTED: pass computedFieldMethod=<static method of the view> and NO ' +
      'dataField/dataSource — writes an AxViewFieldComputed<Type> with <ViewMethod>. The type comes from fieldType ' +
      '(an EDT) and/or fieldBaseType (String|Integer|Int64|Real|Date|UtcDateTime|Enum) or fieldEnumType (an Enum field needs fieldEnumType). ' +
      'The method must already exist on the view, or be passed as sourceCode (a full static method that declares ' +
      'computedFieldMethod by name; it replaces an existing method of that name, and a view with no <SourceCode> gets one). ' +
      'fieldHelpText and fieldLabel are written before the type; fieldStringSize (positive integer or -1, String only) ' +
      'after the method, for a String without an EDT; an Enum field needs fieldEnumType. Time, Guid and Container are not ' +
      'view computed types. Idempotent when name, method, EDT, enum type and size all match; a same-named field that ' +
      'differs is refused. Example: d365fo_file(action="modify", objectType="view", objectName="ContosoStoreView", ' +
      'operation="add-field", fieldName="JournalNameId", fieldType="InventJournalNameId", computedFieldMethod="getDefaultStringValue"). ' +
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
      'computedFieldMethod. DMF staging (data-entity, mapped or unmapped): when the entity has data management ' +
      'enabled and its staging table is in the same model, the field is added to that table too, with the type of ' +
      'the table field it maps to or the type it declares; autoCorrect=false keeps the call to the entity. The reply ' +
      'says when it could not be done (no staging table there, type unresolved); then add it with add-field on the ' +
      'staging table, or import/export of the column fails. Example: d365fo_file(action="modify", objectType="data-entity", objectName="ContosoMyEntity", ' +
      'operation="add-field", fieldName="ContentBase64", fieldType="Notes", unmapped=true).',
  },
  'modify-field': {
    required: ['fieldName'],
    optional: ['fieldType', 'fieldMandatory', 'fieldLabel', 'fieldHelpText', 'fieldGroupPrompt', 'fieldEnumType', 'fieldStringSize', 'fieldAllowEdit', 'fieldAllowEditOnCreate', 'fieldIgnoreEdtRelation', 'computedFieldMethod', 'sourceCode', 'tags', 'tagsMode'],
    mutationOneOf: ['fieldType', 'fieldMandatory', 'fieldLabel', 'fieldHelpText', 'fieldGroupPrompt', 'fieldEnumType', 'fieldStringSize', 'fieldAllowEdit', 'fieldAllowEditOnCreate', 'fieldIgnoreEdtRelation', 'computedFieldMethod', 'tags'],
    note:
      'DATA-ENTITY: computedFieldMethod turns the entity\'s own mapped field into a computed (unmapped) ' +
      'field of the source field\'s type and EDT (fieldType overrides the EDT), in one write with its ' +
      'static method: sourceCode when given, else an existing method of that name, else a generated ' +
      'SysComputedColumn::returnField over the field it was mapped to. A key field is refused. ' +
      'ON A TABLE / TABLE-EXTENSION FIELD: fieldType (an EDT name) works on an ENUM field too — it re-types the field to that EDT; fieldLabel ' +
      'takes a label id or raw text. fieldAllowEdit=false writes <AllowEdit>No</AllowEdit> and ' +
      'fieldAllowEditOnCreate=false writes <AllowEditOnCreate>No</AllowEditOnCreate> (staging key ' +
      'fields, BPErrorTablePrimaryKeyEditable); fieldIgnoreEdtRelation=true writes ' +
      '<IgnoreEDTRelation>Yes</IgnoreEDTRelation> (a field whose EDT has a relation, ' +
      'BPErrorEDTNotMigrated / BPUpgradeMetadataEDTRelation). These are written by this server in ' +
      'canonical element order (also without the bridge); create accepts the same as ' +
      'fields[].allowEdit / fields[].ignoreEdtRelation. fieldGroupPrompt (table/table-extension) sets ' +
      '<GroupPrompt>, the caption inside a field group, like fieldLabel (label id or raw text); an existing value is ' +
      'replaced, an empty string removes it. Only on a field the object defines itself: a table extension cannot ' +
      'change the GroupPrompt of a BASE-table field (refused). ' +
      'DATA-ENTITY and DATA-ENTITY-EXTENSION: sets (an empty string clears) fieldLabel, fieldHelpText, fieldMandatory, fieldAllowEdit and fieldAllowEditOnCreate on a mapped ' +
      'field that is already in the entity / extension, by editing the file in place (an existing element is replaced, ' +
      'a missing one inserted in serializer order; everything else, BOM and line endings included, is left ' +
      'as it was). fieldType, fieldEnumType, fieldStringSize, fieldIgnoreEdtRelation and a new binding ' +
      '(dataField/dataSource) are not supported there and are refused (on an entity: remove-field + add-field).',
  },
  'rename-field': {
    required: ['fieldName', 'fieldNewName'],
    optional: [],
    note: 'Also fixes the field in indexes, field groups and TitleField1/2.',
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
  'add-index': {
    required: ['indexName', 'indexFields'],
    optional: ['indexAllowDuplicates', 'indexAlternateKey', 'indexEnabled', 'indexValidTimeStateKey', 'indexValidTimeStateMode', 'tags', 'tagsMode'],
    note: 'RETAG IN PLACE: re-sending an index that already exists with the SAME fields (and the same indexAllowDuplicates / indexAlternateKey when sent) plus tags (+ tagsMode) updates only its <Tags>. INCLUDED COLUMNS IN PLACE: the same key fields in the same order with another set of includedColumn:true fields rewrites only the included columns (list all you keep); the index keeps its properties, position and PrimaryIndex / ReplacementKey roles. Any other different definition is still skipped by name; remove-index + add-index changes it.',
  },
  'remove-index': { required: ['indexName'], optional: [] },
  'modify-index': {
    required: ['indexName'],
    optional: ['indexAlternateKey', 'indexAllowDuplicates', 'indexEnabled', 'indexValidTimeStateKey', 'indexValidTimeStateMode'],
    mutationOneOf: ['indexAlternateKey', 'indexAllowDuplicates', 'indexEnabled', 'indexValidTimeStateKey', 'indexValidTimeStateMode'],
    note:
      'Changes AlternateKey, AllowDuplicates, Enabled or ValidTimeStateKey/Mode on an EXISTING index without touching its ' +
      'fields or any other property. Use this instead of remove-index + add-index to avoid ' +
      'dropping the PrimaryIndex back-reference. Only the named flags change; every other ' +
      'element of the <AxTableIndex> block is preserved. The index must already exist — an ' +
      'absent index is a failure, not a skip. Table and table-extension. ' +
      'Example: d365fo_file(action="modify", objectType="table", objectName="ContosoRentTable", ' +
      'operation="modify-index", params={"indexName": "StagingIdx", "indexAlternateKey": true}).',
  },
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
      'related ENTITY, relationConstraints are REQUIRED — each constraint is {fieldName, relatedFieldName} or {field, relatedField} (both spellings accepted; fieldName/field is a field of this ' +
      'entity, relatedFieldName of the related entity; both are checked, as is that the related entity exists), ' +
      'relationshipType is Association (default) | Composition | Aggregation | Link | Specialization | ForeignKey ' +
      '(ForeignKey writes i:type AxDataEntityViewRelationForeignKey with RelationshipType Association), cardinalities ' +
      'relationCardinality ZeroMore | ZeroOne | ExactlyOne | OneMore, relatedTableCardinality ZeroOne | ExactlyOne ' +
      '(defaults ZeroMore / ExactlyOne). role / relatedEntityRole / ' +
      'useDefaultRoleNames are entity-only (validate also works on tables, see below). A relation of the same name with the same definition (tags ignored) is a no-op ' +
      'and nothing is written, unless tags is given: then the existing relation and its constraints are retagged and nothing else changes. With a different definition it is refused. tags / tagsMode write <Tags> on the ' +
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
      'replaced. validate (true | false, written as <Validate>Yes|No</Validate>) works the same way on a table or ' +
      'table-extension relation: written when the relation is added, and on an existing relation it sets only ' +
      'Validate (after Tags, before Constraints). IN-PLACE EDIT / RETAG: add-relation with relationName on a relation ' +
      'that already exists and any of relationOnDelete, validate or tags changes only those properties and keeps ' +
      'the rest (relatedTable and constraints are not needed; if sent they must match the existing relation, otherwise the call is refused and nothing is written). An edit that is not skipped also gives a relation with no <Tags> the instance default tag, like any change. tags (+ tagsMode ' +
      'replace | add | remove) retags the relation and each of its constraints, so a retag never needs ' +
      'remove-relation + add-relation (which drops Validate and any other property you do not re-send).',
  },
  'remove-relation': { required: ['relationName'], optional: [], note: 'Table, table-extension and data-entity (the entity relation is removed with its constraints).' },
  'add-delete-action': {
    required: ['deleteActionName'],
    optional: ['deleteActionTable', 'deleteActionType', 'deleteActionRelation'],
    note:
      'objectType="table" only. deleteActionTable defaults to deleteActionName; deleteActionType ' +
      'defaults to Restricted. Re-sending the same deleteActionName with a DIFFERENT deleteActionType ' +
      'rewrites the entry in place — it is a repair path, not a no-op. The entry keeps its Table, Relation and ' +
      'Tags unless deleteActionTable or deleteActionRelation is sent. The delete action and a relation\'s ' +
      'OnDelete are two spellings of one rule: name a relation only when its OnDelete is None (see ' +
      'deleteActionRelation); OnDelete on the relation alone needs no delete action.',
  },
  'remove-delete-action': { required: ['deleteActionName'], optional: [] },
  'add-field-group': {
    required: ['fieldGroupName'],
    optional: ['fieldGroupFields', 'fieldGroupLabel', 'tags', 'tagsMode'],
    note:
      'RETAG IN PLACE: add-field-group on a group that already exists, with tags (+ tagsMode) and no fieldGroupFields / ' +
      'fieldGroupLabel, updates only the <Tags> of the group; nothing else changes (tags="" is not a retag). No remove-field-group + add-field-group needed.',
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
    note: 'table-extension only: override a base-table field\'s label/mandatory. GroupPrompt cannot be overridden on a base-table field.',
  },
} satisfies Record<string, D365FileOpSpec>;
