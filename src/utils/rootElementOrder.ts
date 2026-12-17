/**
 * The child elements of the metamodel's root types, in the order the platform writes them.
 *
 * The platform's reader takes elements in this order only: an element out of
 * turn is dropped, or makes it drop a sibling, without an error. So every writer places by this list.
 *
 * Read by reflection from Microsoft.Dynamics.AX.Metadata.dll (platform 10.0.2790): the data
 * members of each class, base class first, by name within a class. Checked against about
 * 90,000 shipped files: no element is missing here, and 155 files (edited by hand) differ in
 * the order. A name with `*` holds child elements, the others a plain value.
 */

/** What every AxEdt subtype has; its own properties follow the collections. */
const EDT =
  'Name Alignment ButtonImage CollectionLabel ConfigurationKey ControlClass ' +
  'CountryRegionCodes DataInteractorFactory Direction DisplayLength EnforceHierarchy ' +
  'Extends FormHelp HelpText IsObsolete Label Literals PresenceClass ' +
  'PresenceIndicatorAllowed PresenceMethod ReferenceTable Tags Visibility ArrayElements* ' +
  'Relations* TableReferences*';

const MENU_ITEM =
  'Name AllowRootNavigation ConfigurationKey CopyCallerQuery CorrectPermissions ' +
  'CountryConfigurationKey CountryRegionCodes CreatePermissions DeletePermissions ' +
  'DisabledImage DisabledImageLocation DisabledResource EnumParameter EnumTypeParameter ' +
  'ExtendedDataSecurity FeatureClass FormViewOption HelpText ImageLocation IsObsolete Label ' +
  'LinkedPermissionObject LinkedPermissionObjectChild LinkedPermissionType ' +
  'MaintainUserLicense MultiSelect NeedsRecord NormalImage NormalResource Object ObjectType ' +
  'OpenMode OperationalDomain Parameters Query ReadPermissions ReportDesign ' +
  'SubscriberAccessLevel* Tags UpdatePermissions ViewUserLicense Visibility';

const ORDER: Record<string, string> = {
  AxEnum:
    'Name AnalysisUsage ConfigurationKey CountryRegionCodes DisplayLength Help IsObsolete ' +
    'Label Literals Style Tags UseEnumValue Visibility EnumValues* IsExtensible',
  AxEdtContainer: EDT,
  AxEdtDate: EDT + ' ' +
    'DateDay DateFormat DateMonth DateSeparator DateYear MaxDateLabel',
  AxEdtEnum: EDT + ' ' +
    'EnumType Style',
  AxEdtGuid: EDT,
  AxEdtInt: EDT + ' ' +
    'AllowNegative DisplaceNegative RotateSign ShowZero SignDisplay',
  AxEdtInt64: EDT + ' ' +
    'AllowNegative DisplaceNegative RotateSign ShowZero SignDisplay',
  AxEdtReal: EDT + ' ' +
    'AllowNegative AutoInsSeparator DecimalSeparator DisplaceNegative FormatMST NoOfDecimals ' +
    'NoOfDecimalsIsExtensible RotateSign Scale ShowZero SignDisplay ThousandSeparator',
  AxEdtString: EDT + ' ' +
    'Adjustment ChangeCase DatabaseStringSize DisplayHeight StringSize StringSizeIsExtensible',
  AxEdtTime: EDT + ' ' +
    'TimeFormat TimeHours TimeMinute TimeSeconds TimeSeparator',
  AxEdtUtcDateTime: EDT + ' ' +
    'DateDay DateFormat DateMonth DateSeparator DateYear MaxDateLabel TimeFormat TimeHours ' +
    'TimeMinute TimeSeconds TimeSeparator TimezonePreference',
  AxQuerySimple:
    'Name SourceCode* IsObsolete Tags Visibility AllowCheck AllowCrossCompany Description ' +
    'Form Importable Interactive Literals QueryType Searchable Title UserUpdate DataSources*',
  AxView:
    'Name SourceCode* ConfigurationKey CountryRegionCodes CountryRegionContextField ' +
    'DeveloperDocumentation EntityRelationshipType FormRef IsObsolete Label ListPageRef ' +
    'OperationalDomain PreviewPartRef ReportRef SingularLabel SubscriberAccessLevel* ' +
    'TableGroup Tags TitleField1 TitleField2 Visibility Visible AosAuthorization ' +
    'CollectionName IsPublic IsStaged MessagingRole Query ReplacementKey Updatable ' +
    'ValidTimeStateEnabled Version FieldGroups* Fields* Indexes* Mappings* Relations* ' +
    'StateMachines* ViewMetadata*',
  AxMap:
    'Name SourceCode* ConfigurationKey CountryRegionCodes CountryRegionContextField ' +
    'DeveloperDocumentation EntityRelationshipType FormRef IsObsolete Label ListPageRef ' +
    'OperationalDomain PreviewPartRef ReportRef SingularLabel SubscriberAccessLevel* ' +
    'TableGroup Tags TitleField1 TitleField2 Visibility Visible SystemTable TableContents ' +
    'FieldGroups* Fields* Mappings*',
  AxTable:
    'Name SourceCode* ConfigurationKey CountryRegionCodes CountryRegionContextField ' +
    'DeveloperDocumentation EntityRelationshipType FormRef IsObsolete Label ListPageRef ' +
    'OperationalDomain PreviewPartRef ReportRef SingularLabel SubscriberAccessLevel* ' +
    'TableGroup Tags TitleField1 TitleField2 Visibility Visible Abstract AllowArchival ' +
    'AllowChangeTracking AllowOverride AllowRetention AllowRowVersionChangeTracking ' +
    'AosAuthorization CacheLookup ClusteredIndex CreateRecIdIndex CreatedBy CreatedDateTime ' +
    'CreatedTransactionId DataSharingType DisableDatabaseLogging DisableLockEscalation ' +
    'Durability Extends InstanceRelationType IsKernelTable ModifiedBy ModifiedDateTime ' +
    'ModifiedTransactionId Modules OccEnabled PrimaryIndex ReplacementKey SaveDataPerCompany ' +
    'SaveDataPerPartition StorageMode SupportInheritance SystemTable TableContents TableType ' +
    'ValidTimeStateFieldType DeleteActions* FieldGroups* Fields* FullTextIndexes* Indexes* ' +
    'Mappings* Relations* StateMachines*',
  AxDataEntityView:
    'Name SourceCode* ConfigurationKey CountryRegionCodes CountryRegionContextField ' +
    'DeveloperDocumentation EntityRelationshipType FormRef IsObsolete Label ListPageRef ' +
    'OperationalDomain PreviewPartRef ReportRef SingularLabel SubscriberAccessLevel* ' +
    'TableGroup Tags TitleField1 TitleField2 Visibility Visible AllowArchival AllowRetention ' +
    'AllowRowVersionChangeTracking AosAuthorization AutoCreateDataverse DataManagementEnabled ' +
    'DataManagementStagingTable EnableDataverseSearch EnableSetBasedSqlOperations ' +
    'EntityCategory IsPublic IsReadOnly MessagingRole Modules PrimaryCompanyContext ' +
    'PrimaryKey PublicCollectionName PublicEntityName Query SupportsSetBasedSqlOperations ' +
    'ValidTimeStateEnabled DeleteActions* FieldGroups* Fields* Keys* Mappings* Ranges* ' +
    'Relations* StateMachines* ViewMetadata*',
  AxSecurityPrivilege:
    'Name Description Enabled IsObsolete Label Tags Visibility DataEntityPermissions* ' +
    'DirectAccessPermissions* EntryPoints* FormControlOverrides*',
  AxSecurityDuty:
    'Name ContextString Description Enabled IsObsolete Label Tags Visibility Privileges*',
  AxSecurityRole:
    'Name CanBeDeletedFromUI ContextString Description Enabled IsObsolete Label Tags ' +
    'Visibility DirectAccessPermissions* Duties* Privileges* SubRoles*',
  AxMenuItemDisplay: MENU_ITEM,
  AxMenuItemOutput: MENU_ITEM,
  AxMenuItemAction: MENU_ITEM + ' StateMachine StateMachineDataSource StateMachineTransitionTo',
  // Not documents: what a form extension and a relation modification change.
  AxFormDesign:
    'AlignChild AlignChildren AllowDocking AllowFormCompanyChange AllowUserSetup ' +
    'AlwaysOnTop ArrangeMethod ArrangeWhen BackgroundColor BackgroundColorRGB Bold ' +
    'BottomMargin BottomMarginMode Caption ColorScheme ColumnSpace ColumnSpaceMode ' +
    'Columns ColumnsMode DataSource DefaultAction DialogSize Font FontSize Frame Height ' +
    'HeightMode HideIfEmpty HideToolbar ImageMode ImageName ImageResource Italic ' +
    'LabelBold LabelFont LabelFontSize LabelItalic LabelUnderline Left LeftMargin ' +
    'LeftMarginMode LeftMode MaximizeBox MinimizeBox Mode NewRecordAction Pattern ' +
    'PatternVersion RightMargin RightMarginMode SaveSize Scrollbars SetCompany ' +
    'ShowDeleteButton ShowNewButton StatusBarStyle Style Tags TitleDataSource Top ' +
    'TopMargin TopMarginMode TopMode Underline UseCaptionFromMenuItem ViewEditMode ' +
    'Visible Width WidthMode WindowResize WindowType WorkflowDataSource WorkflowEnabled ' +
    'WorkflowType Controls*',
  AxTableRelation:
    'Name Cardinality CreateNavigationPropertyMethods EDTRelation EntityRelationshipRole ' +
    'IsManuallyUpdated IsSystemGenerated NavigationPropertyMethodNameOverride OnDelete ' +
    'RelatedTable RelatedTableCardinality RelatedTableRole RelationshipType Role Tags ' +
    'UseDefaultRoleNames Validate Constraints*',
};

const parsed = new Map<string, { names: readonly string[]; scalars: ReadonlySet<string> }>();

function parse(root: string | null) {
  if (!root || !Object.hasOwn(ORDER, root)) return undefined;
  let entry = parsed.get(root);
  if (!entry) {
    const all = ORDER[root].split(' ');
    entry = {
      names: all.map(n => n.replace(/\*$/, '')),
      scalars: new Set(all.filter(n => !n.endsWith('*'))),
    };
    parsed.set(root, entry);
  }
  return entry;
}

/** The elements of a `root` document in order, `Name` first; undefined for a type not listed. */
export function rootElementOrder(root: string | null): readonly string[] | undefined {
  return parse(root)?.names;
}

/** The properties of a `root` document that hold a plain value, `Name` among them. */
export function rootScalarNames(root: string | null): ReadonlySet<string> | undefined {
  return parse(root)?.scalars;
}
