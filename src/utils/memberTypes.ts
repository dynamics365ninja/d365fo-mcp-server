/**
 * The elements of the parts an object is made of (fields, indexes, relations, enum values, the
 * data sources and ranges of a query, …), in the order the platform writes and reads them.
 *
 * Read by reflection from Microsoft.Dynamics.AX.Metadata.dll (platform 10.0.2790), like
 * rootElementOrder.ts. Checked against the 1,370,136 such parts of 105,684 shipped files: no
 * element is missing here, and 97 parts (edited by hand) differ in the order.
 *
 * `Name` holds text, `Name:Type=Default` an enum, an int or a bool, `Name*` child elements.
 * The key is what `i:type` says, or the element's own name when it has none.
 */
const TABLE_FIELD =
  'Name AliasFor AllowEdit:NoYes=Yes AllowEditOnCreate:NoYes=Yes ' +
  'AosAuthorization:NoYes=No AssetClassification ConfigurationKey CountryRegionCodes ' +
  'CountryRegionContextField ExtendedDataType FeatureClass ' +
  'GeneralDataProtectionRegulation:GeneralDataProtectionRegulation=CustomerContent ' +
  'GroupPrompt HelpText IgnoreEDTRelation:NoYes=No IsManuallyUpdated:NoYes=No ' +
  'IsObsolete:NoYes=No IsSystemGenerated:NoYes=No Label Mandatory:NoYes=No ' +
  'MinReadAccess:AutoNoYes=Auto Null:NoYes=No RelationContext SaveContents:NoYes=Yes ' +
  'SysSharingType:SysSharingType=Always Tags Visible:NoYes=Yes';
const VIEW_FIELD =
  'Name AccessModifier:FieldAccessModifier=Public AosAuthorization:NoYes=No ' +
  'ConfigurationKey CountryRegionCodes CountryRegionContextField FeatureClass ' +
  'GroupPrompt HelpText IsObsolete:NoYes=No Label RelationContext Tags';
const MAP_FIELD =
  'Name AliasFor AllowEdit:NoYes=Yes AllowEditOnCreate:NoYes=Yes ConfigurationKey ' +
  'CountryRegionCodes CountryRegionContextField ExtendedDataType GroupPrompt HelpText ' +
  'IgnoreEDTRelation:NoYes=No IsObsolete:NoYes=No Label Mandatory:NoYes=No ' +
  'SaveContents:NoYes=Yes Tags Visible:NoYes=Yes';
const UNMAPPED_FIELD =
  'Name AccessModifier:FieldAccessModifier=Public AllowEdit:AutoNoYes=Auto ' +
  'AllowEditOnCreate:AutoNoYes=Auto ConfigurationKey CountryRegionCodes ' +
  'CountryRegionContextField FeatureClass GroupPrompt HelpText IsObsolete:NoYes=No ' +
  'Label Mandatory:AutoNoYes=Auto RelationContext Tags ComputedFieldMethod ' +
  'ExtendedDataType IsComputedField:NoYes=Yes';
const ENTITY_FIELD =
  'Name AccessModifier:FieldAccessModifier=Public AllowEdit:AutoNoYes=Auto ' +
  'AllowEditOnCreate:AutoNoYes=Auto ConfigurationKey CountryRegionCodes ' +
  'CountryRegionContextField FeatureClass GroupPrompt HelpText IsObsolete:NoYes=No ' +
  'Label Mandatory:AutoNoYes=Auto RelationContext Tags';
const RELATION =
  'Name Cardinality:Cardinality=NotSpecified CreateNavigationPropertyMethods:NoYes=No ' +
  'EDTRelation:NoYes=No EntityRelationshipRole IsManuallyUpdated:NoYes=No ' +
  'IsSystemGenerated:NoYes=No NavigationPropertyMethodNameOverride ' +
  'OnDelete:DeleteAction=None RelatedTable ' +
  'RelatedTableCardinality:RelatedTableCardinality=NotSpecified RelatedTableRole ' +
  'RelationshipType:RelationshipType=NotSpecified Role Tags ' +
  'UseDefaultRoleNames:NoYes=Yes Validate:NoYes=Yes Constraints*';
const VIEW_RELATION =
  'Name Cardinality:Cardinality=NotSpecified RelatedTable ' +
  'RelatedTableCardinality:RelatedTableCardinality=NotSpecified RelatedTableRole ' +
  'RelationshipType:RelationshipType=NotSpecified Role Tags ' +
  'UseDefaultRoleNames:NoYes=Yes Constraints*';
const QUERY_FIELD =
  'Name DerivedTable Field Tags';
const COMPUTED =
  'Name AccessModifier:FieldAccessModifier=Public AosAuthorization:NoYes=No ' +
  'ConfigurationKey CountryRegionCodes CountryRegionContextField FeatureClass ' +
  'GroupPrompt HelpText IsObsolete:NoYes=No Label RelationContext Tags ExtendedDataType ' +
  'IsVirtual:NoYes=No Method ViewMethod';

export const MEMBER_TYPES: Readonly<Record<string, string>> = {
  AxDataEntityDeleteAction:
    'Name DeleteAction:DeleteAction=None Relation Table Tags',
  AxDataEntityViewField: ENTITY_FIELD,
  AxDataEntityViewKey:
    'Name ConfigurationKey Enabled:NoYes=Yes Tags ValidTimeStateKey:NoYes=No ' +
    'ValidTimeStateMode:ValidTimeStateMode=NoGap Fields*',
  AxDataEntityViewKeyField:
    'DataField Tags',
  AxDataEntityViewMappedField: ENTITY_FIELD + ' ' +
    'DataField DataSource DimensionLegalEntityContextField ' +
    'DynamicDimensionEnumerationField EnableDataverseSearch:NoYes=No',
  AxDataEntityViewRange:
    'Name Enabled:NoYes=Yes Field Label Status:RangeStatus=Open Tags Value',
  AxDataEntityViewRelation:
    'Name Cardinality:Cardinality=NotSpecified RelatedDataEntity ' +
    'RelatedDataEntityCardinality:RelatedTableCardinality=NotSpecified ' +
    'RelatedDataEntityRole RelationshipType:RelationshipType=NotSpecified Role Tags ' +
    'UseDefaultRoleNames:NoYes=Yes Validate:NoYes=Yes Constraints*',
  AxDataEntityViewRelationConstraint:
    'Name Tags',
  AxDataEntityViewRelationConstraintField:
    'Name Tags Field RelatedField',
  AxDataEntityViewRelationConstraintFixed:
    'Name Tags Field Value:int=0 ValueStr',
  AxDataEntityViewRelationConstraintRelatedFixed:
    'Name Tags RelatedField Value:int=0 ValueStr',
  AxDataEntityViewRelationForeignKey:
    'Name Cardinality:Cardinality=NotSpecified RelatedDataEntity ' +
    'RelatedDataEntityCardinality:RelatedTableCardinality=NotSpecified ' +
    'RelatedDataEntityRole RelationshipType:RelationshipType=NotSpecified Role Tags ' +
    'UseDefaultRoleNames:NoYes=Yes Validate:NoYes=Yes Constraints* Key',
  AxDataEntityViewUnmappedField: UNMAPPED_FIELD,
  AxDataEntityViewUnmappedFieldContainer: UNMAPPED_FIELD,
  AxDataEntityViewUnmappedFieldDate: UNMAPPED_FIELD,
  AxDataEntityViewUnmappedFieldEnum: UNMAPPED_FIELD + ' ' +
    'EnumType',
  AxDataEntityViewUnmappedFieldGuid: UNMAPPED_FIELD,
  AxDataEntityViewUnmappedFieldInt: UNMAPPED_FIELD,
  AxDataEntityViewUnmappedFieldInt64: UNMAPPED_FIELD,
  AxDataEntityViewUnmappedFieldReal: UNMAPPED_FIELD,
  AxDataEntityViewUnmappedFieldString: UNMAPPED_FIELD + ' ' +
    'Adjustment:Adjustment=Left StringSize:int=10',
  AxDataEntityViewUnmappedFieldTime: UNMAPPED_FIELD,
  AxDataEntityViewUnmappedFieldUtcDateTime: UNMAPPED_FIELD,
  AxEdtArrayElement:
    'Name CollectionLabel HelpText Index:int=0 Label Tags Relations* TableReferences*',
  AxEdtRelation:
    'RelatedField Table Tags',
  AxEdtRelationFixed:
    'RelatedField Table Tags Value:int=0',
  AxEdtTableReference:
    'RelatedField Table Tags',
  AxEdtTableReferenceFilter:
    'RelatedField Table Tags Value:int=0',
  AxEnumValue:
    'Name ConfigurationKey CountryRegionCodes FeatureClass Label Tags Value:int=0',
  AxExtensionModification:
    'Name Parent Tags PropertyModifications*',
  AxMapFieldContainer: MAP_FIELD,
  AxMapFieldDate: MAP_FIELD,
  AxMapFieldEnum: MAP_FIELD + ' ' +
    'EnumType',
  AxMapFieldGuid: MAP_FIELD,
  AxMapFieldInt: MAP_FIELD + ' ' +
    'FieldUpdate:FieldUpdate=Absolute',
  AxMapFieldInt64: MAP_FIELD + ' ' +
    'FieldUpdate:FieldUpdate=Absolute',
  AxMapFieldReal: MAP_FIELD + ' ' +
    'FieldUpdate:FieldUpdate=Absolute',
  AxMapFieldString: MAP_FIELD + ' ' +
    'Adjustment:Adjustment=Left StringSize:int=10',
  AxMapFieldTime: MAP_FIELD,
  AxMapFieldUtcDateTime: MAP_FIELD,
  AxPropertyModification:
    'Name Tags Value',
  AxQuerySimpleDataSourceField: QUERY_FIELD,
  AxQuerySimpleDataSourceFieldAvg: QUERY_FIELD,
  AxQuerySimpleDataSourceFieldCount: QUERY_FIELD,
  AxQuerySimpleDataSourceFieldMax: QUERY_FIELD,
  AxQuerySimpleDataSourceFieldMin: QUERY_FIELD,
  AxQuerySimpleDataSourceFieldSum: QUERY_FIELD,
  AxQuerySimpleDataSourceRange:
    'Name DerivedTable Enabled:NoYes=Yes Field Label Status:RangeStatus=Open Tags Value',
  AxQuerySimpleDataSourceRelation:
    'Name DerivedTable Field JoinDataSource JoinDerivedTable JoinRelationName ' +
    'RelatedField Tags',
  AxQuerySimpleDerivedDataSource:
    'Name AllowAdd:NoYes=Yes ApplyDateFilter:NoYes=No ChangeTrackingEnabled:NoYes=Yes ' +
    'Company ConcurrencyModel:ConcurrencyModel=Auto ' +
    'DynamicFields:QueryFieldListDynamic=No Enabled:NoYes=Yes FirstFast:NoYes=No ' +
    'FirstOnly:NoYes=No IsReadOnly:NoYes=No Label PolicyContext ' +
    'SelectWithRepeatableRead:NoYes=No Table Tags UnionType:UnionType=Union ' +
    'Update:NoYes=No ValidTimeStateUpdate:ValidTimeStateUpdate=CreateNewTimePeriod ' +
    'DataSources* DerivedDataSources* Fields* Ranges*',
  AxQuerySimpleEmbeddedDataSource:
    'Name AllowAdd:NoYes=Yes ApplyDateFilter:NoYes=No ChangeTrackingEnabled:NoYes=Yes ' +
    'Company ConcurrencyModel:ConcurrencyModel=Auto ' +
    'DynamicFields:QueryFieldListDynamic=No Enabled:NoYes=Yes FirstFast:NoYes=No ' +
    'FirstOnly:NoYes=No IsReadOnly:NoYes=No Label PolicyContext ' +
    'SelectWithRepeatableRead:NoYes=No Table Tags UnionType:UnionType=Union ' +
    'Update:NoYes=No ValidTimeStateUpdate:ValidTimeStateUpdate=CreateNewTimePeriod ' +
    'DataSources* DerivedDataSources* Fields* Ranges* FetchMode:FetchMode_ITxt=OneToOne ' +
    'JoinMode:JoinMode_ITxt=InnerJoin UseRelations:NoYes=No Relations*',
  AxQuerySimpleGroupByField:
    'Name DataSource DerivedTable Field Tags',
  AxQuerySimpleHavingPredicate:
    'Name DataSource DerivedTable Enabled:NoYes=Yes Field Label Status:RangeStatus=Open ' +
    'Tags Type:HavingType=Avg Value',
  AxQuerySimpleOrderByField:
    'Name DataSource DerivedTable Direction:OrderByDirection=Ascending Field Tags',
  AxQuerySimpleRootDataSource:
    'Name AllowAdd:NoYes=Yes ApplyDateFilter:NoYes=No ChangeTrackingEnabled:NoYes=Yes ' +
    'Company ConcurrencyModel:ConcurrencyModel=Auto ' +
    'DynamicFields:QueryFieldListDynamic=No Enabled:NoYes=Yes FirstFast:NoYes=No ' +
    'FirstOnly:NoYes=No IsReadOnly:NoYes=No Label PolicyContext ' +
    'SelectWithRepeatableRead:NoYes=No Table Tags UnionType:UnionType=Union ' +
    'Update:NoYes=No ValidTimeStateUpdate:ValidTimeStateUpdate=CreateNewTimePeriod ' +
    'DataSources* DerivedDataSources* Fields* Ranges* GroupBy* Having* OrderBy*',
  AxSecurityDataEntityFieldPermission:
    'Grant* Name Tags',
  AxSecurityDataEntityFieldReference:
    'Name Grant* Tags',
  AxSecurityDataEntityMethodPermission:
    'Grant* Name Tags',
  AxSecurityDataEntityPermission:
    'Grant* IntegrationMode:IntegrationMode=All Name Tags Fields* Methods*',
  AxSecurityDataEntityReference:
    'Grant* GrantCurrentData* GrantFutureData* GrantPastData* Name Tags Fields*',
  AxSecurityEntryPointReference:
    'Name Grant* GrantCurrentData* GrantFutureData* GrantPastData* ObjectChildName ' +
    'ObjectName ObjectType:EntryPointType=None Tags Forms*',
  AxSecurityEntryPointReferenceForm:
    'Name Tags Controls* DataSources*',
  AxSecurityEntryPointReferenceFormControl:
    'Grant* Name Tags',
  AxSecurityEntryPointReferenceFormDataSource:
    'Name Grant* Tags Fields*',
  AxSecurityEntryPointReferenceFormDataSourceField:
    'Name Grant* Tags',
  AxSecurityFormControlReference:
    'Name Grant* Tags',
  AxSecurityFormControlReferenceCollection:
    'Name Tags Controls*',
  AxTableDeleteAction:
    'Name DeleteAction:DeleteAction=None Relation Table Tags',
  AxTableFieldContainer: TABLE_FIELD,
  AxTableFieldDate: TABLE_FIELD,
  AxTableFieldEnum: TABLE_FIELD + ' ' +
    'EnumType',
  AxTableFieldGroup:
    'Name AutoPopulate:NoYes=No IsManuallyUpdated:NoYes=No IsSystemGenerated:NoYes=No ' +
    'Label Tags Fields*',
  AxTableFieldGroupExtension:
    'Name Tags Fields*',
  AxTableFieldGroupField:
    'DataField PositionType:ExtensionItemPositionType=End PreviousSibling Tags',
  AxTableFieldGuid: TABLE_FIELD,
  AxTableFieldInt: TABLE_FIELD + ' ' +
    'FieldUpdate:FieldUpdate=Absolute RelatedTable',
  AxTableFieldInt64: TABLE_FIELD + ' ' +
    'FieldUpdate:FieldUpdate=Absolute',
  AxTableFieldReal: TABLE_FIELD + ' ' +
    'CorrectionFlagField CurrencyCode CurrencyCodeField CurrencyCodeTable CurrencyDate ' +
    'CurrencyDateField CurrencyDateTable FieldUpdate:FieldUpdate=Absolute Scale:int=6',
  AxTableFieldString: TABLE_FIELD + ' ' +
    'Adjustment:Adjustment=Left StringSize:int=10',
  AxTableFieldTime: TABLE_FIELD,
  AxTableFieldUtcDateTime: TABLE_FIELD,
  AxTableFullTextIndex:
    'Name ChangeTracking:AutoManual_ITxt=Auto ConfigurationKey Tags Fields*',
  AxTableIndex:
    'Name AllowDuplicates:NoYes=No AllowPageLocks:NoYes=Yes AlternateKey:NoYes=No ' +
    'ConfigurationKey Enabled:NoYes=Yes IndexType:IndexType=Index ' +
    'IsManuallyUpdated:NoYes=No IsSystemGenerated:NoYes=No Tags ' +
    'ValidTimeStateKey:NoYes=No ValidTimeStateMode:ValidTimeStateMode=NoGap Fields*',
  AxTableIndexField:
    'DataField IncludedColumn:NoYes=No Optional:NoYes=No Tags',
  AxTableMapping:
    'MappingTable Tags Connections*',
  AxTableMappingConnection:
    'MapField MapFieldTo Tags',
  AxTableRelation: RELATION,
  AxTableRelationConstraintField:
    'Name SourceEDT Tags Field RelatedField',
  AxTableRelationConstraintFixed:
    'Name SourceEDT Tags Field Value:int=0 ValueStr',
  AxTableRelationConstraintRelatedFixed:
    'Name SourceEDT Tags RelatedField Value:int=0 ValueStr',
  AxTableRelationConstraintRelatedTable:
    'Name SourceEDT Tags RelatedField Value',
  AxTableRelationConstraintTable:
    'Name SourceEDT Tags Field Value',
  AxTableRelationExtension:
    'Name Tags RelationConstraints*',
  AxTableRelationForeignKey: RELATION + ' ' +
    'Index',
  AxViewFieldBound: VIEW_FIELD + ' ' +
    'Aggregation:Aggregation=None DataField DataSource',
  AxViewFieldComputed: COMPUTED,
  AxViewFieldComputedDate: COMPUTED,
  AxViewFieldComputedEnum: COMPUTED + ' ' +
    'EnumType',
  AxViewFieldComputedInt: COMPUTED,
  AxViewFieldComputedInt64: COMPUTED,
  AxViewFieldComputedReal: COMPUTED,
  AxViewFieldComputedString: COMPUTED + ' ' +
    'Adjustment:Adjustment=Left StringSize:int=10',
  AxViewFieldComputedUtcDateTime: COMPUTED,
  AxViewIndex:
    'Name AllowDuplicates:NoYes=No AlternateKey:NoYes=No ConfigurationKey ' +
    'Enabled:NoYes=Yes Tags ValidTimeStateKey:NoYes=No ' +
    'ValidTimeStateMode:ValidTimeStateMode=NoGap Fields*',
  AxViewIndexField:
    'DataField IncludedColumn:NoYes=No Tags',
  AxViewRelation: VIEW_RELATION,
  AxViewRelationConstraint:
    'Name Tags',
  AxViewRelationConstraintField:
    'Name Tags Field RelatedField',
  AxViewRelationConstraintFixed:
    'Name Tags Field Value:int=0',
  AxViewRelationConstraintRelatedFixed:
    'Name Tags RelatedField Value:int=0',
  AxViewRelationForeignKey: VIEW_RELATION + ' ' +
    'Index',
};
