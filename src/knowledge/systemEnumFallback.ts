/**
 * The platform's system enums and their values, as in platform 7.0.8199.70: one enum per entry,
 * "Name: Value Value …", continued on indented lines.
 *
 * A fallback only. The index takes the enums from the installed version
 * (metadata/systemEnums.ts) and uses that. This list answers while an index has none: before the first
 * start-up pass, or on a server that cannot reach the platform's files. So it need not follow every platform
 * update.
 */
import type { KernelEnum } from './kernelEnums.js';

const SYSTEM_ENUM_FALLBACK = `
AccessLevel: NA Read Write
AccessRecordType: Table Field UserType DefaultTable DefaultField SecurityKey MenuItemDisplay MenuItemOutput
  MenuItemAction MenuItemWeb WebUrlItem WebActionItem WebDisplayContentItem WebOutputContentItem WebletItem
  WebManagedContentItem
AccessRight: NoAccess View Edit Add Correction Delete
AccessSpecifier: protected private public internal internalProtected
AccessType: NoAccess View Edit Add Delete
ActionPanePosition: Auto Left Right
ActionPaneStyle: Standard Strip
AggregateFunction: Avg Sum Min Max Count
Alignment: Left Right Center
AnalysisDefaultTotal: Auto No Sum Count DistinctCount Min Max AverageOfChildren ByAccount FirstChild
  LastChild FirstNonEmpty LastNonEmpty
AnalysisDimensionType: Auto MasterInner MasterLeftOuter Transaction
AnalysisUsage: Auto None Attribute Measure Both
AOSAuthorization: None CreateDelete UpdateDelete CreateUpdateDelete CreateReadUpdateDelete Read
AOSClientMode: NotAOS Thin Fat
ApplCodeDocType: Optional Tables Classes TableMethods ClassMethods
ApplHelpType: Optional ExtendedDataTypes Tables Fields BaseEnums Forms Reports Queries Classes Global
  MenuItemsDisplay MenuItemsOutput MenuItemsAction FormControls Hints WebForms LicenseCodes ConfigurationKeys
  SecurityKeys WebUrlMenuItems WebActionMenuItems WebDisplayContentItems WebOutputContentItems WebletItems
  WebManagedContentItems
AssociationType: Strong Weak
AutoAuthzMode: None Lookup Surrogate
AutoCompleteDataMode: Disabled MRUValues ValidValues AllValues
AutoMode: Fixed Auto
AutoNo: Auto No
AutoNoYes: Auto No Yes
BreakpointNotify: BreakpointForm BreakpointChange
ButtonGroupStyle: Auto DialogCommitContainer
ButtonImage: Arrow Mail URL ThreeDots OpenFile Calendar Phone RightArrow
ButtonStyle: Auto Standard Link CommandLink Tile
CachedHow: NotCached RecordCached TableCached ViewCached ServerCached SrvRecordCached SrvTableCached
  SrvViewCached
Cardinality: NotSpecified ZeroOne ExactlyOne ZeroMore OneMore
ChangeGroupMode: None ImplicitInnerOuter
CheckBoxStyle: Auto Checkbox Toggle
ChildrenAccessType: No Some All NoChildren
ClassRunMode: Called Client Server ClientOrServer
ClientType: COMObject Client Server WorkerThread
ColumnsMode: Fixed Fill
COMArgument: NoValue
COMDispContext: Method PropertyGet PropertyPut PropertyPutRef
CompilerWarningLevel: Level0 Level1 Level2 Level3 Level4
COMVariantInOut: In In_out Out Out_retVal
COMVariantType: VT_EMPTY VT_NULL VT_I2 VT_I4 VT_R4 VT_R8 VT_CY VT_DATE VT_BSTR VT_DISPATCH VT_ERROR VT_BOOL
  VT_VARIANT VT_UNKNOWN VT_DECIMAL RESERVED15 VT_I1 VT_UI1 VT_UI2 VT_UI4 VT_I8 VT_UI8 VT_INT VT_UINT
  RESERVED24 RESERVED25 RESERVED26 VT_SAFEARRAY
ConcurrencyModel: Auto Optimistic Pessimistic
ConfigType: LicenseName SerialNo AccessCodes Tools Application ConfigurationKey
ContentLocation: HelpServer OnLine
ControlAccess: View Edit
ControlStyle: Auto TitleField SimpleReadOnly
CopyCallerQuery: Auto No Yes
CueAlertCondition: GreaterThan LessThan EqualTo NotEqualTo GreaterThanOrEqualTo LessThanOrEqualTo
DatabaseCLI: Odbc Oci
DatabaseId: Unknown ISAM MS_Sql_Server Oracle DB2_Universal
DatabaseLogType: Insert Delete Update RenameKey EventInsert EventDelete EventUpdate EventRenameKey
DataEntityDatabaseOperation: None Insert Update Delete
DataEntityIntegrationMode: All DataServices DataManagement
DataSetError: None SetPosition ValidateWrite LinkLeave Create Delete ValidateDelete ValidateField Unpack
  LeaveRecord
DataSourceLinkTypePropertyValues: Passive Delayed Active Inner Outer Exist NotExist
DataSourceMetadataChangeType: None FieldProperty FieldAdded FieldRemoved DataSourceProperty DataSourceAdded
DateDay: Auto None Digits1or2 Digits2
DateFlags: None FormatAll
DateFormat: Auto YMD YDM MYD MDY DYM DMY
DateMonth: Auto None Digits1or2 Digits2 Short Long
DateSeparator: Auto None Space Dot Hyphen Slash
DateYear: Auto None Digits2 Digits4
DbBackend: Native Sql
DebugPrintTab: Debug InfoLog Database Method ClientServer ActiveX
DecimalSeparator: Auto Dot Comma
DeploymentRole: Central Workplace
DeployTo: None Server Client EP_Proxies EP
DialogBoxType: InfoBox WarnBox YesNoBox StopBox YesNoCancelBox OkCancelBox YesToAllBox NoToAllBox
  YesToAllNoToAllBox InfoBoxOkCancelBox
DialogButton: No Yes Cancel Ok YesToAll NoToAll
DialogSize: Small Medium Large
Direction: Auto LTR RTL
DirectoryType: Bin Share Config Appl DB Temp Include Log Help
DisplayFunctionType: None Get Set RecordGet RecordSet
EntityCategory: Master Configuration Transaction Reference Document Parameters
EntityRelationshipType: Entity Relationship
EntryPointType: MenuItemDisplay MenuItemOutput MenuItemAction ServiceOperation WebActionItem WebUrlItem
  WebManagedContent
ExcelExportMode: Static Refreshable
Exception: Info Warning Deadlock Error Internal Break DDEerror Sequence Numeric CLRError CodeAccessSecurity
  UpdateConflict UpdateConflictNotRecovered DuplicateKeyException DuplicateKeyExceptionNotRecovered Timeout
  PassClrObjectAcrossTiers NoValidRunnableCode ViewDataSourceValidation SystemMaintenance
  CompanyAccessViolation TransientSqlConnectionError PersistentSqlConnectionError MaximumRetryCountExceeded
  MethodNotFound TypeCast FunctionArgument
ExternalIdType: None Microsoft
ExtTypes: Byte Word DWord Double String Binary Pointer void WString
FastTabExpanded: Auto Yes No Always
FastTabSummary: Auto Yes No
FieldAccess: NoAccess View
FieldAccessModifier: Private Public Internal
FieldNameGenerationMode: FieldList FieldListGroupBy WhereClause OrderByFieldList GroupByFieldList
FieldState: NotSet Set Defaulted
FileEncoding: ACP UTF8 UTF16BE UTF16LE AUTO GB18030
FlipType: RotateNoneFlipNone RotateNoneFlipX RotateNoneFlipY
FormControlType: StaticText String Tab CheckBox Group Button Real Integer ComboBox Image Date RadioButton
  Grid ButtonGroup TabPage CommandButton MenuButton MenuFunctionButton ListBox Time Table ButtonSeparator
  Tree ActiveX ListView Progress Animate HTML FileName SubForm Guid Int64 DateTime ActionPane ActionPaneTab
  FilterPane ManagedHost SegmentedEntry DropDialogButton ReferenceGroup FastTabHeader RichText Container
  Custom None
FormDrag: None Move Copy
FormListArrange: Default AlignLeft AlignTop SnapToGrid
FormListFormat: Left Right Center JustifyMask Image BMPRight HasImage
FormListNext: All Focused Selected Cut DropHilited Above Below ToLeft ToRight
FormNotify: Activate DeActivate Open Close RecordChange NoteClicked RecordsWritten
FormObjectSetEventType: Active Refresh Leave CurrentChanged CacheChanged RequestCacheSize
  PagingParametersChanged RuntimeMetadataChanged MarkingChanged
FormStyle: Auto DetailsFormMaster DetailsFormTransaction Dialog DropDialog FormPart ListPage Lookup
  SimpleList SimpleListDetails TableOfContents Dashboard Sitemap Workspace EntityPage SimpleDetails
  TaskSingle TaskDouble Wizard Report
FormTreeAdd: Root First Last Sort
FormTreeCheckedState: Unchecked Checked Partial
FormTreeExpand: Collapse Expand Toggle CollapseReset
FormTreeSelect: Unknown ByMouse ByKeyboard
FormViewOption: Auto Grid Details Header Hub
FullTextIndexChangeTracking: Auto Manual
GeneralDataProtectionRegulation: AccessControlData CustomerContent EndUserIdentifiableInformation_EUII
  EndUserPseudonymousInformation_EUPI SupportData AccountData PublicPersonalData
  OrganizationIdentifiableInformation_OII SystemMetadata PublicNonPersonalData
GlobalOccMode: PerTable Enabled Disabled
GridBorderStyle: Auto None SingleLine
GridLinesStyle: Auto None Vertical All
GridStyle: Auto SimpleReadOnly Tabular List
GroupNodeType: All DataDictionary Tables ExtendedDataTypes BaseEnums LicenseCodes TableCollections Macros
  Classes Forms WebForms Reports Queries Jobs Menus MenuItems Display Output Action WebMenus WebFiles
  Resources ReportTemplates ReportSectionTemplates ConfigurationKeys SecurityKeys Web Maps Views References
  WebMenuItems WebUrlMenuItems WebActionMenuItems WebContentItems WebDisplayContentItems
  WebOutputContentItems WebletItems WebWebParts WebSiteDefs WebSiteTemps WebPageDefs WebStaticFiles
  Perspectives WebModules WorkflowCategories WorkflowApprovals WorkflowTasks WorkflowTypes DataSets
  WebControls WebManagedContentItems Workflow Services WebListDefs ReportLibraries SSRSReports
  ReportStyleTemplates ReportLayoutTemplates ReportListStyleTemplates ReportMatrixStyleTemplates
  ReportPieChartStyleTemplates ReportTableStyleTemplates ReportXYChartStyleTemplates ReportDataSources
  ReportImages Parts InfoParts FormParts WorkflowAutomatedTasks Cues CueGroups HelpDocumentSets
  SecurityCodePermissions SecurityPolicies LabelFiles SecurityDuties SecurityPrivileges SecurityProcessCycles
  SecurityRoles ServiceGroups WorkflowHierarchyProvider WorkflowParticipantProvider WorkflowQueueProvider
  WorkflowDueDateProvider VisualStudioProjects VisualStudioAXModelProjects VisualStudioCSharpProjects
  VisualStudioVBProjects VisualStudioWebProjects VisualStudioAnalysisProjects WorkflowProviders Security
GroupStyle: Auto BorderedGroup BorderlessGridContainer CustomFilter DetailTitleContainer DialogCommit
  DialogContent MarginlessContainer SplitterHorizontalContainer SplitterVerticalContainer TOCTitleContainer
  TOCTopicSimple TOCTopicFastTabs TOCTopicList Card SidePanel
HeadingsStrategy: WordWrap DisplacedLines
IdAllocationSchema: Classic
IISObject: ApplicationObject Request Response Server SessionObject
ImageResolutionMode: NoAbs PixelsPerMeter PixelsPerInch PixelsPerCentimeter PixelsPer10Inches
  PixelsPer10Centimeters
ImageSaveType: Use_Extension BMP GIF JPG PNG TIFF BMP_UNCOMP TIF_UNCOMP
ImageType: Unknown BMP GIF JPG PNG TIFF EMF EXIF WMF
ImageWipe: LeftToRight RightToLeft Sparkle ULToLRDiag Clock Sparkle_Clock Double_Clock Slide_Right Slide_Left
  Randow_Bars_Down Rain Book Roll Unroll Expand_Proportional Expand_Horizontal Expand_Vertical
  Strips_Horizontal Strips_Vertical Cells Ball Gears Up_To_Down Down_To_Up LRToULDiag URToLLDiag LLToURDiag
  Slide_Up Slide_Down
IMEMode: Enabled Disabled
IndexType: Index ColumnStore
InteropKind: ClrInterop DllInterop ComInterop
InterpolationMode: InterpolationModeDefault InterpolationModeLowQuality InterpolationModeHighQuality
  InterpolationModeBilinear InterpolationModeBicubic InterpolationModeNearestNeighbor
  InterpolationModeHighQualityBilinear InterpolationModeHighQualityBicubic
IntvScale: None YearMonthDay YearMonth Year MonthDay Month Day YearQuarter Quarter YearWeek Week WeekDay
IO_Status: Ok IllegalFileFormat FileTooShort NoMemory FileProtected InternalError WriteError SqlSyntax
  ErrorOpen
JoinMode: InnerJoin OuterJoin ExistsJoin NoExistsJoin
KernelHelpType: Optional Token Classes ClassMethod Enum EnumEntry Types Property Global Functions Tables
  Fields
LabelPosition: Left Above
LateEvalMode: None Pages Copy Copies Description Passthrough PrinterFontInfo ScreenFontInfo
LicenseCodeGroup: System Module Partner Language Web Access
LicenseCodeType: Boolean Number
LineThickness: None Hairline pt1 pt2 pt3 pt4 pt5 pt6
LineType: None Solid Dashes ShortDashes DashDot DashDotDot Invisible Double
ListPageLinkMode: Auto Static Dynamic
MarkMode: NoMark AreaMark LineMark ColMark
MenuItemObjectType: Form Report Job Class Query WebForm WebControl SQLReportLibraryReport InfoPart FormPart
  CueGroup SSRSReport
MenuItemType: Display Output Action
MessageSeverity: Informational Warning Error
MessagingRole: None Consumer Subscriber Producer Publisher
NeededPermission: None Read Update Create Correct Delete Manual
NodeType: None All Tables Classes Forms Reports Queries Menus MenuFunctions Methods TableFields Controls
  DataSources WebForms Jobs Macros
NotifyCacheChangeType: Reset Change InsertFront
NoYes: No Yes
Ok: FromExists ToExists
OnOff: Off On
OpenMode: Auto View Edit New
OperationalDomain: NotSpecified Shared Company Local
OptionalRecordMode: None ImplicitCreate ExplicitCreate
OrderMode: OrderBy GroupBy
PanelStyle: Auto Grid Details DetailsHeader DetailsLine
PartLocation: Auto PreviewPane
PartSize: Always Small Medium Large
PerspectiveUsage: None OLAP
PreferredCalendar: Gregorian Hijri UmAlQura
PresenceIndicator: Yes No
PrinterOrientation: Auto Portrait Landscape
PrinterTray: None Upper Lower Middle Manual Envelope EnvManual Auto Tractor SmallFmt LargeFmt LargeCapacity
  unused1 unused2 Cassette FormSource
PrintFormat: ASCII RTF HTML PDF PDF_EMBED_FONTS TEXTUTF8
PrintJobStatus: InProgress Completed Aborted Empty
PrintMedium: Screen Printer PrintArchive File Mail ViewerClass
ProgressStyle: Auto Determinate Indeterminate
ProjectGroupGeneration: None Normal Hierarchical MainOnly
ProjectType: Normal Filter X_ref
PropWindowDisplayState: Hide Show
PropWindowDockState: None Top Left Right Bottom
PropWindowSelectTab: Data Category
QueryDataLinkType: None Delayed Active Passive
QueryDependentObjectType: View Report Form Dataset
QueryFieldListDynamic: No Yes Unselected
QueryRangeType: Regular FullText
QueryType: Join Union
RangeStatus: Open Locked Hidden System
RecordCacheLevel: None NotInTTS Found FoundAndEmpty EntireTable
RefreshFrequency: PerSession PerInvocation
RelatedTableCardinality: NotSpecified ZeroOne ExactlyOne
RelationshipSubType: Default ForeignKey Inheritance
RelationshipType: NotSpecified Association Composition Link Specialization Aggregation
ReportBlockType: Prolog PageHeader Header Body PageFooter Footer Epilog Control ColumnHeadings
ReportFieldType: Text Prompt Box Bitmap Sum String Enum Integer Real Date Time Guid Int64 DateTime
ReportOutputUserType: Default HTML TextFile PDF Viewer4 Viewer5 PDFEmbedFonts
ResultSetConcurrency: ReadOnly Updatable
ResultSetType: ForwardOnly KeysetDriven Dynamic Static
RoleAssignmentMode: None Manual Automatic
RoleAssignmentStatus: None Enabled Disabled
RotateType: RotateNoneFlipNone Rotate90FlipNone Rotate180FlipNone Rotate270FlipNone
SecurableType: MenuItemDisplay MenuItemOutput MenuItemAction WebUrlItem WebActionItem WebDisplayContentItem
  WebOutputContentItem WebManagedContentItem WebControl WebletItem TableField ClassMethod ServiceOperation
  FormControl FormPart InfoPart SSRSReport Report CodePermission FormDatasource DataEntity DataEntityMethod
SecurityObjectEventType: Publish New Update DependencyUpdate Delete Enable Reset
SecurityObjectType: Role Duty Privilege
SecurityPolicyAccessLevel: None AllOperations EditCreateDelete CreateDelete DeleteOnly
SecurityTaskType: Privilege Duty ProcessCycle
SegmentedEntryState: Invalid Valid
SegregationOfDutiesResolution: None Exclude Override
SegregationOfDutiesSeverity: Low Medium High
SelectionField: Avg Sum Min Max Count Database ComputedColumn
SessionStatus: Inactive Running MarkedAsKill Killed
SessionType: GUI BC Worker WebUser
ShapeType: Box Ellipse Horizontal Vertical Up Down
SignDisplay: Auto None Prefixed Suffixed Parentheses
Sizing: SizeToHost SizeToContent
SortOrder: Ascending Descending
SqlStatType: Totals Table Index
SqlSyncLogType: Message DDL
SqlSyncMessageType: Info Warning Error
SqlTraceCategory: Statement QueryTime Error Synchronize Deadlock Warning
StatementType: Update Delete Insert Select DDL Proc Other
StaticTextStyle: Auto MainInstruction
StatusBarStyle: Auto None Simple Full SimpleWithoutClose
SubscriberAccesslevel: NotSpecified NoAccess Read Update CreateOnly Create Correct Delete Invoke
SubscriptionRole: Publisher Subscriber
SysDataSharingType: None Duplicate Single
SysDataState: Default Archive
SysImageLocation: File AOTResource EmbeddedResource Symbol URL
SysLicensePackageType: AdditionalModules AdvancedManagement BusinessEssential BusinessValue
SysSharingType: Always Optional Never
SystemMonitorCounter: SqlSelectCalls SqlSelectBytes SqlSelectRows SqlInsertCalls SqlUpdateCalls
  SqlDeleteCalls SqlWaitTime AOSInCalls AOSInBytes AOSOutCalls AOSOutBytes AOSWaitTime SqlInsertBytes
  SqlInsertRows SqlUpdateBytes SqlUpdateRows SqlDeleteBytes SqlDeleteRows
SysTraceType: CSTrace DBTrace SqlTrace
TableAccess: NoAccess View Edit Add Correction Delete
TableGroup: Miscellaneous Parameter Group Main Transaction WorksheetHeader WorksheetLine Framework Reference
  Worksheet TransactionHeader TransactionLine Staging
TableRelation: Field ThisFixed ExternFixed Dataset Relation Inheritance
TableScope: CurrentTableOnly IncludeBaseTables IncludeDerivedTables
TableType: Regular InMemory TempDB
TabPageStyle: Auto DetailsFormGrid DetailsFormDetails DetailsFormLinesPanel
TabStyle: Auto Tabs FastTabs VerticalTabs IndexTabs Panorama DropList
ThousandSeparator: Auto None Dot Comma Apostrophe Space
TimeFormat: Auto Hour24 AMPM
TimeSeparator: Auto Colon Dot Space Comma Slash
Timezone: GMTMINUS1200INTERNATIONALDATELINEWEST GMTMINUS1100COORDINATEDUNIVERSALTIME
  GMTMINUS1100MIDWAYISLAND_SAMOA GMTMINUS1000HAWAII GMTMINUS0900ALASKA GMTMINUS0800PACIFICTIME
  GMTMINUS0800TIJUANA_BAJACALIFORNIA GMTMINUS0700ARIZONA GMTMINUS0700MOUNTAINTIME
  GMTMINUS0700CHIHUAHUA_LAPAZ_MAZATLAN GMTMINUS0700BRITISHCOLUMBIA GMTMINUS0600CENTRALAMERICA
  GMTMINUS0600CENTRALTIME GMTMINUS0600GUADALAJARA_MEXICOCITY GMTMINUS0600SASKATCHEWAN GMTMINUS0600ALBERTA
  GMTMINUS0500BOGOTA_LIMA_QUITO_RIOBRANCO GMTMINUS0500EASTERNTIME GMTMINUS0500INDIANA GMTMINUS0500CHETUMAL
  GMTMINUS0500MANITOBA GMTMINUS0400ASUNCION GMTMINUS0400ATLANTICTIME GMTMINUS0400LAPAZ GMTMINUS0400MANAUS
  GMTMINUS0300SANTIAGO GMTMINUS0430CARACAS GMTMINUS0330NEWFOUNDLAND GMTMINUS0300_SALVADOR
  GMTMINUS0300BRASILIA GMTMINUS0300BUENOSAIRES GMTMINUS0300BUENOSAIRES_GEORGETOWN GMTMINUS0300GREENLAND
  GMTMINUS0300MONTEVIDEO GMTMINUS0200MIDATLANTIC GMTMINUS0100AZORES GMTMINUS0100CAPEVERDIS GMT_CASABLANCA
  GMT_CASABLANCA_MONTROVIA_REYKJAVIK GMT_COORDINATEDUNIVERSALTIME GMT_DUBLIN_EDINBURGH_LISBON_LONDON
  GMT_PLUS0300KALININGRAD_MINSK GMTPLUS0100_AMSTERDAM_BERLIN_BERN_ROME
  GMTPLUS0100BELGRADE_BRATISLAVA_BUDAPEST GMTPLUS0100BRUSSELS_COPENHAGEN_MADRID
  GMTPLUS0100SARAJEVO_SKOPJE_WARSAW_ZAGREB GMTPLUS0100TRIPOLI GMTPLUS0100WESTCENTRALAFRICA
  GMTPLUS0200_DAMASCUS GMTPLUS0200AMMAN GMTPLUS0200ATHENS_BUCHAREST_ISTANBUL GMTPLUS0200BEIRUT
  GMTPLUS0200MINSK GMTPLUS0200CAIRO GMTPLUS0200HARARE_PRETORIA GMTPLUS0200HELSINKI_KYIV_RIGA_VILNIUS
  GMTPLUS0300ISTANBUL GMTPLUS0200JERUSALEM GMTPLUS0200WINDHOEK GMTPLUS0300BAGHDAD GMTPLUS0300KUWAIT_RIYADH
  GMTPLUS0300MOSCOW_STPETERSBURG_VOLGOGRAD GMTPLUS0300NAIROBI GMTPLUS0300TBILISI GMTPLUS0330TEHRAN
  GMTPLUS0400ABUDHABI_MUSCAT GMTPLUS0400BAKU GMTPLUS0400IZHEVSK_SAMARA GMTPLUS0400CAUCASUSSTANDARDTIME
  GMTPLUS0400PORTLOUIS GMTPLUS0400YEREVAN GMTPLUS0430KABUL GMTPLUS0500EKATERINBURG
  GMTPLUS0500ISLAMABAD_KARACHI GMTPLUS0500ISLAMABAD_KARACHI_TASHKENT GMTPLUS0530CHENNAI_KOLKATA_MUMBAI
  GMTPLUS0530SRIJAYAWARDENEPURA GMTPLUS0545KATHMANDU GMTPLUS0600ALMATY_NOVOSIBIRSK GMTPLUS0600ASTANA_DHAKA
  GMTPLUS0600DHAKA GMTPLUS0600MAGADAN GMTPLUS0630_YANGON GMTPLUS0700_BANGKOK_HANOI_JAKARTA
  GMTPLUS0700KRASNOYARSK GMTPLUS0800_ULAANBAATAR GMTPLUS0800BEIJING_CHONGQING_HONGKONG
  GMTPLUS0800IRKUTSK_ULAANBATAAR GMTPLUS0800KUALALUMPUR_SINGAPORE GMTPLUS0800PERTH GMTPLUS0800TAIPEI
  GMTPLUS0900OSAKA_SAPPORO_TOKYO GMTPLUS0900SEOUL GMTPLUS0900YAKUTSK GMTPLUS0930ADELAIDE GMTPLUS0930DARWIN
  GMTPLUS1000BRISBANE GMTPLUS1000CANBERRA_MELBOURNE_SYDNEY GMTPLUS1000GUAM_PORTMORESBY GMTPLUS1000HOBART
  GMTPLUS1000VLADIVOSTOK GMTPLUS1100CHOKURDAKH GMTPLUS1100MAGADAN_SOLOMONIS
  GMTPLUS1200ANADYR_PETRO_KAMCHATSKY GMTPLUS1200AUCKLAND_WELLINGTON GMTPLUS1200COORDINATEDUNIVERSALTIME
  GMTPLUS1200FIJI_KAMCHATKA_MARSHALLIS GMTPLUS1300NUKU_ALOFA
TimeZonePreference: Auto User NoConversion
ToggleButtonStyle: Auto None Check Radio
TotalType: Sum Avg Max Min
Types: String Integer Real Date Enum RString UtcDateTime Container VarString Record Class UserType AnyType
  BLOB void Guid Int64 Time VarArg
Uncheck: None TableSecurityPermission XDS
UnionType: None Union UnionAll
Units: mm cm pt char Inch
UserAccountType: ADUser ADGroup ClaimsUser ClaimsGroup
UserLicenseType: None SelfServe Task Functional Enterprise Server Universal Activity Finance SCM Commerce
  Project HR
UtilElementType: DisplayTool OutputTool ActionTool Macro Job AdminUserSetup UserSetupQuery Form
  TableInstanceMethod ClassStaticMethod ClassInstanceMethod LicenseCode Menu UserMenu Report ReportTemplate
  Query Resource TableStaticMethod ClassInternalHeader TableInternalHeader TableRelation TableMap
  ReportSectionTemplate ViewQuery Usersetup WebMenu RESERVED33 WebForm ConfigurationKey SecurityKey
  SharedProject PrivateProject Enum ExtendedType TableField TableIndex Table Class TableFieldGroup ReportUser
  TableCollection Reference WebUrlItem WebActionItem WebDisplayContentItem WebOutputContentItem WebletItem
  WebWebPart WebSiteDef WebSiteTemp WebPageDef WebStaticFile Perspective WebModule WorkflowType WorkflowTask
  WorkflowApproval WorkflowCategory DataSet WebControl WebSourceFile WebManagedContentItem Service WebListDef
  ReportLibrary SecCodePermission SecDuty SecPolicy SecPrivilege SecProcessCycle SecRole SSRSReport
  SSRSReportLayoutTemplate SSRSReportListStyleTemplate SSRSReportMatrixStyleTemplate
  SSRSReportPieChartStyleTemplate SSRSReportTableStyleTemplate SSRSReportXYChartStyleTemplate
  SSRSReportDataSource SSRSReportImage InfoPart FormPart Cue CueGroup DocSet VSProject_AXModel
  VSProject_CSharp VSProject_VB VSProject_Web VSProject_Analysis ServiceGroup ServiceNodeReference
  WorkflowAutomatedTask LabelFile LabelFileLanguage WorkflowHierarchyProvider WorkflowParticipantProvider
  WorkflowQueueProvider WorkflowDueDateProvider TableFullTextIndex
UtilEntryLevel: sys syp gls glp fpk fpp sln slp isv isp var vap cus cup usr usp
UtilFileType: Application KernelHelp
ValidTimeStateAutoQuery: AsOfDate DateRange
ValidTimeStateFieldType: None Date UtcDateTime
ValidTimeStateMode: NoGap Gap
ValidTimeStateQueryType: Current AsOf Range
ValidTimeStateUpdate: CreateNewTimePeriod Correction EffectiveBased
ViewDataSourceMethod: DefaultRow InitValue ValidateDelete ValidateWrite
ViewEditMode: Auto View Edit
WaitStatus: WAIT_OBJECT_0 WAIT_ABANDONED WAIT_TIMEOUT WAIT_FAILED
WebAccess: None Admin IntranetAdmin IntranetUser ExtranetAdmin ExtranetUser InternetAdmin InternetUser Guest
  All
WebCloseDialogBehavior: Auto RefreshDataSource RefreshPage Submit None
WebContentType: Display Output Managed
WebMenuItemType: Url Action
WebWindowMode: Inline Modal NewModal NewWindow
WebWindowSize: Large Medium Small Smallest Maximum
WorkerSessionType: None Thread BCMain RunAs Temp
WorkflowAssociationType: Company Global Other
WorkflowElementOutcomeType: Complete Return RequestChange Deny
WorkflowElementType: Approval Task Subworkflow AutomatedTask ConditionalGateway Start End ManualGateway
  Parallel ParallelBranch LineItemWorkflow
WorkLoadType: Other Online System Async Batch Services SystemJob OData Grpc
XppEventHandlerCalledWhen: Pre Post
xRefKind: Nil Table TableField TableInstanceMethod TableStaticMethod Map MapField MapInstanceMethod
  MapStaticMethod TableIndex Class ClassInstanceMethod ClassStaticMethod LocalMethod ExtendedType Enum
  Enumerator BasicType Label Predefined SecurityKey ConfigurationKey LicenseCode MenuItemDisplay
  MenuItemOutput MenuItemAction WebUrlItem WebActionItem WebDisplayContentItem WebOutputContentItem ClrType
  ClrTypeMethod Form WebForm Report Query Job Menu WebMenu WebModule DataSet WebManagedContentItem WebControl
  WebPageDef WebStaticFile Service Cue CueGroup FormMethod DataSetMethod InfoPart FormPart
  VisualStudioProject VsProjectAxModeling VsProjectCsharp VsProjectVisualBasic VsProjectWebApplication
  VsProjectAnalysisServices SSRSReport SSRSReportLayoutTemplate SSRSReportTableStyleTemplate
  SSRSReportListStyleTemplate SSRSReportMatrixStyleTemplate SSRSReportPieChartStyleTemplate
  SSRSReportXYChartStyleTemplate SSRSReportDataSource ServiceGroup CodePermission Privilege Duty Role
  ProcessCycle Policy TableFullTextIndex
XRefMode: COMPILE PROPERTY
XRefReference: Definition Declaration Read Write Call EventHandlerCall
`;

let byLowerName: Map<string, KernelEnum> | undefined;

/** The enum of this name (any case) in the built-in copy of the platform's list. */
export function getFallbackSystemEnum(name: string): KernelEnum | undefined {
  byLowerName ??= new Map(
    SYSTEM_ENUM_FALLBACK.trim()
      .split(/\n(?! )/)
      .map(entry => {
        const [enumName, values] = entry.split(':');
        return [enumName.toLowerCase(), { name: enumName, values: values.trim().split(/\s+/) }];
      }),
  );
  return byLowerName.get(name.trim().toLowerCase());
}
