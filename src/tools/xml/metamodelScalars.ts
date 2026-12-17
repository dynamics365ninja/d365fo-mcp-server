/**
 * The scalar properties of the metamodel's root types: the type of each, the
 * value a new instance carries, and the members of every enum among them.
 *
 * `IMetadataProvider.Update()` leaves a property out of the file when its value
 * is the one a new instance has, so this is what decides whether "no element" is
 * the value that was asked for or a lost write.
 *
 * Read by reflection from Microsoft.Dynamics.AX.Metadata.dll (platform 10.0.2790):
 * each settable enum, bool and int property of the type was given every member in
 * turn and the instance put through DataContractSerializer. A property is listed
 * only when some value of it produces an element; the one that never does is the
 * default, and it equals the new instance's value for every entry here.
 */

import { MEMBER_TYPES } from '../../utils/memberTypes.js';

/** Enum name → its members with their numbers, spelled as the serializer writes them. */
const ENUMS: Record<string, string> = {
  Adjustment: 'Left=0 Right=1',
  Alignment_ITxt: 'Auto=0 Left=1 Right=2 Center=3',
  AnalysisUsage: 'Auto=0 None=1 Attribute=2 Measure=3 Both=4',
  AosAuthorization:
    'None=0 CreateDelete=1 UpdateDelete=2 CreateUpdateDelete=3 CreateReadUpdateDelete=4 Read=5',
  AutoNo: 'No=0 Auto=99',
  AutoNoYes: 'No=0 Yes=1 Auto=99',
  ButtonImage: 'Arrow=0 Mail=1 URL=2 ThreeDots=3 OpenFile=4 Calendar=5 Phone=6 RightArrow=7',
  ChangeCase: 'Auto=0 None=1 UpperCase=2 LowerCase=3 SentenceCase=4',
  CompilerVisibility: 'Private=0 Protected=1 Public=2 Internal=3 InternalProtected=4',
  DateDay: 'None=0 Digits1or2=1 Digits2=2 Auto=99',
  DateFormat_ITxt: 'Auto=0 YMD=1 YDM=2 MYD=3 DYM=4 MDY=5 DMY=6',
  DateMonth: 'None=0 Digits1or2=1 Digits2=2 Short=3 Long=4 Auto=99',
  DateSeparator_ITxt:
    'Auto=0 Slash_Slash=1 Slash_Dash=2 Slash_Dot=3 Slash_Space=4 Slash_None=5 Dash_Slash=6 ' +
    'Dash_Dash=7 Dash_Dot=8 Dash_Space=9 Dash_None=10 Dot_Slash=11 Dot_Dash=12 Dot_Dot=13 ' +
    'Dot_Space=14 Dot_None=15 Space_Slash=16 Space_Dash=17 Space_Dot=18 Space_Space=19 Space_None=20 ' +
    'None_Slash=21 None_Dash=22 None_Dot=23 None_Space=24 None_None=25 ChineseFormal=26',
  DateYear: 'None=0 Digits2=2 Digits4=4 Auto=99',
  DecimalSeparator: 'Dot=1 Comma=2 Auto=99',
  Direction: 'Auto=0 LTR=1 RTL=2',
  Durability: 'Schema=0 SchemaAndData=1',
  EntityCategory: 'Master=0 Configuration=1 Transaction=2 Reference=3 Document=4 Parameters=5',
  EntityRelationshipType: 'Entity=0 Relationship=1',
  EnumStyle_ITxt: 'ComboBox=0 RadioButton=1',
  FormViewOption: 'Auto=0 Grid=1 Details=2 Header=3 Hub=5',
  LinkedPermissionType_ITxt: 'Auto=0 CodePermission=1 Form=2 InfoPart=3 Report=4 SSRSReport=5',
  MenuItemObjectType: 'Form=11 Query=20 Class=45 InfoPart=81 FormPart=82 SSRSReport=85 CueGroup=99 Page=100',
  MessagingRole: 'None=0 Consumer=1 Subscriber=2 Producer=3 Publisher=4',
  NoYes: 'No=0 Yes=1',
  OpenMode: 'Auto=0 View=1 Edit=2 New=3',
  OperationalDomain: 'NotSpecified=0 Shared=1 Company=2 Local=3',
  QueryType: 'Join=0 Union=1',
  RecordCacheLevel: 'None=0 NotInTTS=1 Found=2 FoundAndEmpty=3 EntireTable=4',
  SignDisplay: 'None=1 Prefixed=2 Suffixed=3 Parentheses=4 Auto=99',
  SqlLiteralMode_ITxt: 'Default=0 ForceLiterals=1 ForcePlaceholders=2',
  StorageMode: 'Disk=0 InMemory=1',
  Style_ITxt: 'Auto=0 Combobox=1 Radiobutton=2',
  SysDataSharingType: 'None=0 Duplicate=1 Single=2',
  SysImageLocation: 'File=0 AOTResource=1 EmbeddedResource=2 Symbol=3 URL=4',
  TableContents: 'NotSpecified=0 BaseData=1 DefaultData=2 BaseDefaultData=3',
  TableGroup:
    'Miscellaneous=0 Parameter=1 Group=2 Main=3 Transaction=4 WorksheetHeader=5 WorksheetLine=6 ' +
    'Framework=7 Reference=8 Worksheet=9 TransactionHeader=10 TransactionLine=11 Staging=12',
  TableType: 'Regular=0 InMemory=1 TempDB=2',
  ThousandSeparator: 'None=0 Dot=1 Comma=2 Apostrophe=3 Space=4 Auto=99',
  TimeFormat: 'Hour24=1 AMPM=2 Auto=99',
  TimeSeparator: 'Colon=1 Dot=2 Space=3 Comma=4 Slash=5 Auto=99',
  TimeZonePreference: 'User=1 NoConversion=2 Auto=99',
  UserLicenseType:
    'None=0 SelfServe=1 Task=2 Functional=3 Enterprise=4 Server=5 Universal=6 Activity=7 Finance=8 ' +
    'SCM=9 Commerce=10 Project=11 HR=12',
  ValidTimeStateFieldType: 'None=0 Date=1 UtcDateTime=2',
  // Of the two types that are no documents, see ROOTS.
  AllowUserSetup_ITxt:
    'No=0 Restricted=1 Yes=2',
  ArrangeMethod_ITxt:
    'Auto=0 HorizontalWrap=1 HorizontalRight=2 HorizontalLeft=3 Vertical=4 None=5',
  ArrangeWhen_ITxt:
    'Default=0 Auto=1 OnStartup=2 OnDemand=3 Never=4',
  Cardinality:
    'NotSpecified=0 ZeroOne=1 ExactlyOne=2 ZeroMore=3 OneMore=4',
  ColorScheme_ITxt:
    'Default=0 WindowsPalette=1 RGB=2',
  DeleteAction:
    'None=0 Cascade=1 Restricted=2 CascadeRestricted=3',
  DialogSize:
    'Small=0 Medium=1 Large=2 Full=3',
  FontWeight_ITxt:
    'Default=0 Thin=1 Extralight=2 Light=3 Normal=4 Medium=5 Semibold=6 Bold=7 ' +
    'Extrabold=8 Heavy=9',
  FormAutoMode:
    'Auto=0 Fixed=1',
  FormColumnsMode:
    'Fill=0 Fixed=1',
  FormControlColor_ITxt:
    'ScrollBar=0 Desktop=1 ActiveTitleBar=2 InactiveTitleBar=3 MenuBackground=4 ' +
    'WindowBackground=5 WindowFrame=6 MenuText=7 WindowText=8 TitleBarText=9 ' +
    'ActiveBorder=10 InactiveBorder=11 MDIBackground=12 HighlightBackground=13 ' +
    'HighlightText=14 ButtonFace3D=15 ButtonShadow=16 DisabledText=17 ButtonText=18 ' +
    'InactiveTitleBarText=19 Highlight3D=20 DarkShadow3D=21 Light3D=22 TooltipText=23 ' +
    'TooltipBackground=24 Hyperlink=26 DynTitleGreen=27 DynBackgroundBlue=28 ' +
    'DynBackgroundWhite=29 DynTitleBlue=30 DynLabelForegroundGray=31',
  FormFrame_ITxt:
    'Standard=0 Dialog=1 Border=2 None=3',
  FormLeftMode:
    'AutoLeft=0 AutoRight=1 LeftEdge=2 RightEdge=3 Center=4 Manual=5',
  FormMode_ITxt:
    'Watch=0 Edit=1 Add=2 Delete=3',
  FormStyle:
    'Auto=0 DetailsFormMaster=1 Dialog=2 DropDialog=3 ListPage=4 Lookup=5 SimpleList=6 ' +
    'SimpleListDetails=7 FormPart=8 DetailsFormTransaction=9 TableOfContents=10 ' +
    'Dashboard=11 EntityPage=12 Sitemap=13 Workspace=14 SimpleDetails=15 TaskSingle=16 ' +
    'TaskDouble=17 Wizard=18 Report=19',
  FormTopMode:
    'Auto=0 TopEdge=1 BottomEdge=2 Center=3 Manual=4',
  FormWidthHeightMode:
    'Auto=0 Column=1 SizeToContent=2 SizeToAvailable=3 Manual=4',
  ImageMode_ITxt:
    'Normal=0 SizeToFit=1 SideBySide=2 Center=3',
  RelatedTableCardinality:
    'NotSpecified=0 ZeroOne=1 ExactlyOne=2',
  RelationshipType:
    'NotSpecified=0 Association=1 Composition=2 Link=3 Specialization=4 Aggregation=5',
  StatusBarStyle:
    'Auto=0 None=1 Simple=2 Full=3 SimpleWithoutClose=4',
  ViewEditMode:
    'Auto=0 View=1 Edit=2',
  WindowResize_ITxt:
    'Auto=0 Dynamic=1 Fixed=2',
  WindowType_ITxt:
    'Standard=0 Popup=1 ListPage=2 Workspace=3 ContentPage=4 Slider=5',
  // Of the parts in memberTypes.ts.
  Aggregation:
    'None=0 Min=1 Max=2 Avg=3 Count=4 Sum=5',
  AutoManual_ITxt:
    'Auto=0 Manual=1',
  ConcurrencyModel:
    'Auto=0 Optimistic=1 Pessimistic=2',
  EntryPointType:
    'None=0 MenuItemDisplay=1 MenuItemOutput=2 MenuItemAction=3 ServiceOperation=76',
  ExtensionItemPositionType:
    'Begin=0 End=1 AfterItem=2',
  FetchMode_ITxt:
    'OneToOne=0 OneToN=1',
  FieldAccessModifier:
    'Private=0 Public=1 Internal=2',
  FieldUpdate:
    'Absolute=0 Relative=1',
  GeneralDataProtectionRegulation:
    'AccessControlData=0 CustomerContent=1 EndUserIdentifiableInformation_EUII=2 ' +
    'EndUserPseudonymousInformation_EUPI=3 SupportData=4 AccountData=5 ' +
    'PublicPersonalData=6 OrganizationIdentifiableInformation_OII=7 SystemMetadata=8 ' +
    'PublicNonPersonalData=9',
  HavingType:
    'Avg=0 Sum=1 Count=2 Min=3 Max=4',
  IndexType:
    'Index=0 ColumnStore=1',
  IntegrationMode:
    'All=0 DataServices=1 DataManagement=2',
  JoinMode_ITxt:
    'InnerJoin=0 OuterJoin=1 ExistsJoin=2 NoExistsJoin=3',
  OrderByDirection:
    'Ascending=0 Descending=1',
  QueryFieldListDynamic:
    'No=0 Yes=1 Unselected=99',
  RangeStatus:
    'Open=0 Locked=1 Hidden=2',
  SysSharingType:
    'Always=0 Optional=1 Never=2',
  UnionType:
    'None=0 Union=1 UnionAll=2',
  ValidTimeStateMode:
    'NoGap=0 Gap=1',
  ValidTimeStateUpdate:
    'CreateNewTimePeriod=1 Correction=2 EffectiveBased=3',
};

/** What every AxEdt subtype has. */
const EDT =
  'Alignment:Alignment_ITxt=Auto ButtonImage:ButtonImage=Arrow Direction:Direction=Auto ' +
  'DisplayLength:int=-1 EnforceHierarchy:NoYes=No IsObsolete:NoYes=No ' +
  'Literals:SqlLiteralMode_ITxt=Default PresenceIndicatorAllowed:NoYes=Yes ' +
  'Visibility:CompilerVisibility=Public';

const MENU_ITEM =
  'AllowRootNavigation:NoYes=No CopyCallerQuery:AutoNoYes=Auto CorrectPermissions:AutoNoYes=Auto ' +
  'CreatePermissions:AutoNoYes=Auto DeletePermissions:AutoNoYes=Auto ' +
  'DisabledImageLocation:SysImageLocation=File ExtendedDataSecurity:NoYes=No ' +
  'FormViewOption:FormViewOption=Auto ImageLocation:SysImageLocation=Symbol IsObsolete:NoYes=No ' +
  'LinkedPermissionType:LinkedPermissionType_ITxt=Auto MaintainUserLicense:UserLicenseType=None ' +
  'MultiSelect:NoYes=No NeedsRecord:NoYes=No ObjectType:MenuItemObjectType=Form ' +
  'OpenMode:OpenMode=Auto OperationalDomain:OperationalDomain=NotSpecified ' +
  'ReadPermissions:AutoNoYes=Auto UpdatePermissions:AutoNoYes=Auto ' +
  'ViewUserLicense:UserLicenseType=None Visibility:CompilerVisibility=Public';

/** Root type → `Property:Type=Default`, space separated. */
const ROOTS: Record<string, string> = {
  AxClass: 'IsObsolete:NoYes=No Visibility:CompilerVisibility=Public',
  AxDataEntityView:
    'AllowArchival:NoYes=No AllowRetention:NoYes=No AllowRowVersionChangeTracking:NoYes=No ' +
    'AosAuthorization:AosAuthorization=None AutoCreateDataverse:NoYes=No ' +
    'DataManagementEnabled:NoYes=No EnableDataverseSearch:NoYes=No ' +
    'EnableSetBasedSqlOperations:AutoNo=Auto EntityCategory:EntityCategory=Master ' +
    'EntityRelationshipType:EntityRelationshipType=Entity IsObsolete:NoYes=No IsPublic:NoYes=No ' +
    'IsReadOnly:NoYes=No MessagingRole:MessagingRole=None ' +
    'OperationalDomain:OperationalDomain=NotSpecified SupportsSetBasedSqlOperations:NoYes=No ' +
    'TableGroup:TableGroup=Miscellaneous ValidTimeStateEnabled:NoYes=No ' +
    'Visibility:CompilerVisibility=Public Visible:NoYes=Yes',
  AxEdtContainer: EDT,
  AxEdtDate: EDT + ' ' +
    'DateDay:DateDay=Auto DateFormat:DateFormat_ITxt=Auto DateMonth:DateMonth=Auto ' +
    'DateSeparator:DateSeparator_ITxt=Auto DateYear:DateYear=Auto',
  AxEdtEnum: EDT + ' ' +
    'Style:Style_ITxt=Auto',
  AxEdtGuid: EDT,
  AxEdtInt: EDT + ' ' +
    'AllowNegative:AutoNoYes=Auto DisplaceNegative:int=-1 RotateSign:AutoNoYes=Auto ' +
    'ShowZero:AutoNoYes=Auto SignDisplay:SignDisplay=Auto',
  AxEdtInt64: EDT + ' ' +
    'AllowNegative:AutoNoYes=Auto DisplaceNegative:int=-1 RotateSign:AutoNoYes=Auto ' +
    'ShowZero:AutoNoYes=Auto SignDisplay:SignDisplay=Auto',
  AxEdtReal: EDT + ' ' +
    'AllowNegative:AutoNoYes=Auto AutoInsSeparator:AutoNoYes=Auto ' +
    'DecimalSeparator:DecimalSeparator=Auto DisplaceNegative:int=-1 FormatMST:AutoNoYes=Auto ' +
    'NoOfDecimals:int=-1 NoOfDecimalsIsExtensible:bool=false RotateSign:AutoNoYes=Auto Scale:int=6 ' +
    'ShowZero:AutoNoYes=Auto SignDisplay:SignDisplay=Auto ThousandSeparator:ThousandSeparator=Auto',
  AxEdtString: EDT + ' ' +
    'Adjustment:Adjustment=Left ChangeCase:ChangeCase=Auto DatabaseStringSize:int=-2 ' +
    'DisplayHeight:int=-1 StringSize:int=10 StringSizeIsExtensible:AutoNoYes=Auto',
  AxEdtTime: EDT + ' ' +
    'TimeFormat:TimeFormat=Auto TimeHours:AutoNoYes=Auto TimeMinute:AutoNoYes=Auto ' +
    'TimeSeconds:AutoNoYes=Auto TimeSeparator:TimeSeparator=Auto',
  AxEdtUtcDateTime: EDT + ' ' +
    'DateDay:DateDay=Auto DateFormat:DateFormat_ITxt=Auto DateMonth:DateMonth=Auto ' +
    'DateSeparator:DateSeparator_ITxt=Auto DateYear:DateYear=Auto TimeFormat:TimeFormat=Auto ' +
    'TimeHours:AutoNoYes=Auto TimeMinute:AutoNoYes=Auto TimeSeconds:AutoNoYes=Auto ' +
    'TimeSeparator:TimeSeparator=Auto TimezonePreference:TimeZonePreference=Auto',
  AxEnum:
    'AnalysisUsage:AnalysisUsage=None DisplayLength:int=-1 IsExtensible:bool=false ' +
    'IsObsolete:NoYes=No Literals:SqlLiteralMode_ITxt=Default Style:EnumStyle_ITxt=ComboBox ' +
    'UseEnumValue:NoYes=Yes Visibility:CompilerVisibility=Public',
  AxMap:
    'EntityRelationshipType:EntityRelationshipType=Entity IsObsolete:NoYes=No ' +
    'OperationalDomain:OperationalDomain=NotSpecified SystemTable:NoYes=No ' +
    'TableContents:TableContents=NotSpecified TableGroup:TableGroup=Miscellaneous ' +
    'Visibility:CompilerVisibility=Public Visible:NoYes=Yes',
  AxMenuItemAction: MENU_ITEM,
  AxMenuItemDisplay: MENU_ITEM,
  AxMenuItemOutput: MENU_ITEM,
  AxQuerySimple:
    'AllowCheck:NoYes=No AllowCrossCompany:NoYes=No Form:string=SysQueryForm Importable:NoYes=No ' +
    'Interactive:NoYes=Yes IsObsolete:NoYes=No Literals:SqlLiteralMode_ITxt=Default ' +
    'QueryType:QueryType=Join Searchable:NoYes=No UserUpdate:NoYes=Yes ' +
    'Visibility:CompilerVisibility=Public',
  AxSecurityDuty: 'Enabled:NoYes=Yes IsObsolete:NoYes=No Visibility:CompilerVisibility=Public',
  AxSecurityPrivilege: 'Enabled:NoYes=Yes IsObsolete:NoYes=No Visibility:CompilerVisibility=Public',
  AxSecurityRole:
    'CanBeDeletedFromUI:NoYes=Yes Enabled:NoYes=Yes IsObsolete:NoYes=No ' +
    'Visibility:CompilerVisibility=Public',
  AxTable:
    'Abstract:NoYes=No AllowArchival:NoYes=No AllowChangeTracking:NoYes=Yes AllowOverride:NoYes=No ' +
    'AllowRetention:NoYes=No AllowRowVersionChangeTracking:NoYes=No ' +
    'AosAuthorization:AosAuthorization=None CacheLookup:RecordCacheLevel=None ' +
    'ClusteredIndex:string=SurrogateKey CreateRecIdIndex:NoYes=Yes CreatedBy:NoYes=No ' +
    'CreatedDateTime:NoYes=No CreatedTransactionId:NoYes=No DataSharingType:SysDataSharingType=None ' +
    'DisableDatabaseLogging:NoYes=No DisableLockEscalation:NoYes=No ' +
    'Durability:Durability=SchemaAndData EntityRelationshipType:EntityRelationshipType=Entity ' +
    'IsKernelTable:bool=false IsObsolete:NoYes=No ModifiedBy:NoYes=No ModifiedDateTime:NoYes=No ' +
    'ModifiedTransactionId:NoYes=No Modules:string=General OccEnabled:NoYes=Yes ' +
    'OperationalDomain:OperationalDomain=NotSpecified PrimaryIndex:string=SurrogateKey ' +
    'SaveDataPerCompany:NoYes=Yes SaveDataPerPartition:NoYes=Yes StorageMode:StorageMode=Disk ' +
    'SupportInheritance:NoYes=No SystemTable:NoYes=No TableContents:TableContents=NotSpecified ' +
    'TableGroup:TableGroup=Miscellaneous TableType:TableType=Regular ' +
    'ValidTimeStateFieldType:ValidTimeStateFieldType=None Visibility:CompilerVisibility=Public ' +
    'Visible:NoYes=Yes',
  AxView:
    'AosAuthorization:AosAuthorization=None EntityRelationshipType:EntityRelationshipType=Entity ' +
    'IsObsolete:NoYes=No IsPublic:NoYes=No IsStaged:NoYes=No MessagingRole:MessagingRole=None ' +
    'OperationalDomain:OperationalDomain=NotSpecified TableGroup:TableGroup=Miscellaneous ' +
    'Updatable:NoYes=No ValidTimeStateEnabled:NoYes=No Visibility:CompilerVisibility=Public ' +
    'Visible:NoYes=Yes',
  // No document: what a form and its extension state in the design.
  AxFormDesign:
    'AlignChild:NoYes=Yes AlignChildren:NoYes=Yes AllowDocking:NoYes=No ' +
    'AllowFormCompanyChange:NoYes=No AllowUserSetup:AllowUserSetup_ITxt=Yes ' +
    'AlwaysOnTop:NoYes=No ArrangeMethod:ArrangeMethod_ITxt=Vertical ' +
    'ArrangeWhen:ArrangeWhen_ITxt=Default ' +
    'BackgroundColor:FormControlColor_ITxt=DynBackgroundBlue Bold:FontWeight_ITxt=Default ' +
    'BottomMarginMode:FormAutoMode=Auto ColorScheme:ColorScheme_ITxt=Default ' +
    'ColumnsMode:FormColumnsMode=Fixed ColumnSpaceMode:FormAutoMode=Auto ' +
    'DialogSize:DialogSize=Small Frame:FormFrame_ITxt=Standard ' +
    'HeightMode:FormWidthHeightMode=Auto HideIfEmpty:NoYes=Yes HideToolbar:NoYes=No ' +
    'ImageMode:ImageMode_ITxt=Normal Italic:NoYes=No LabelBold:FontWeight_ITxt=Default ' +
    'LabelItalic:NoYes=No LabelUnderline:NoYes=No LeftMarginMode:FormAutoMode=Auto ' +
    'LeftMode:FormLeftMode=AutoLeft MaximizeBox:NoYes=Yes MinimizeBox:NoYes=Yes ' +
    'Mode:FormMode_ITxt=Watch RightMarginMode:FormAutoMode=Auto SaveSize:NoYes=Yes ' +
    'Scrollbars:AutoNoYes=Auto SetCompany:NoYes=Yes ShowDeleteButton:AutoNoYes=Auto ' +
    'ShowNewButton:AutoNoYes=Auto StatusBarStyle:StatusBarStyle=Auto Style:FormStyle=Auto ' +
    'TopMarginMode:FormAutoMode=Auto TopMode:FormTopMode=Auto Underline:NoYes=No ' +
    'UseCaptionFromMenuItem:NoYes=No ViewEditMode:ViewEditMode=Auto Visible:NoYes=Yes ' +
    'WidthMode:FormWidthHeightMode=Auto WindowResize:WindowResize_ITxt=Auto ' +
    'WindowType:WindowType_ITxt=Standard WorkflowEnabled:NoYes=No',
};

export interface ScalarProperty {
  /** Canonical spelling of the property. */
  name: string;
  type: string;
  /** The value the serializer writes no element for. */
  defaultValue: string;
  /** The members of an enum property, in metamodel order; undefined for bool, int and string. */
  members?: readonly string[];
}

/** The scalar property `name` (any case) of a `root` type; undefined when the metamodel has none. */
export function scalarProperty(root: string | null, name: string): ScalarProperty | undefined {
  const spec = !root ? undefined : Object.hasOwn(ROOTS, root) ? ROOTS[root]
    : Object.hasOwn(MEMBER_TYPES, root) ? MEMBER_TYPES[root] : undefined;
  const wanted = name.trim().toLowerCase();
  for (const entry of spec?.split(' ') ?? []) {
    const [, prop, type, defaultValue] = /^(\w+):(\w+)=(.*)$/.exec(entry) ?? [];
    if (prop?.toLowerCase() !== wanted) continue;
    return { name: prop, type, defaultValue, members: ENUMS[type]?.split(' ').map(m => m.split('=')[0]) };
  }
  return undefined;
}

/**
 * `value` as the serializer spells it for `property`, or null when it is no value
 * of that property. Accepts what the metadata bridge accepts: members in any case or
 * by number, and true/false, Yes/No and 1/0 for a NoYes or a bool.
 */
export function canonicalScalarValue(property: ScalarProperty, value: string): string | null {
  const v = value.trim();
  const lower = v.toLowerCase();
  // The name X++ and the docs give TableType's default; the metamodel member is Regular.
  if (property.type === 'TableType' && lower === 'regulartable') return 'Regular';
  // What everyone calls an SSRS report; the metamodel has no Report.
  if (property.type === 'MenuItemObjectType' && lower === 'report') return 'SSRSReport';
  switch (property.type) {
    case 'string':
      return v;
    case 'int':
      // The metamodel's int is an Int32.
      return /^[+-]?\d+$/.test(v) && Math.abs(Number(v)) <= 0x7fffffff ? String(Number(v)) : null;
    case 'bool':
    case 'NoYes': {
      const on = ['true', 'yes', '1'].includes(lower);
      if (!on && !['false', 'no', '0'].includes(lower)) return null;
      if (property.type === 'bool') return on ? 'true' : 'false';
      return on ? 'Yes' : 'No';
    }
    default: {
      const members = ENUMS[property.type].split(' ').map(m => m.split('='));
      // AutoNo and AutoNoYes have a Yes or a No among their members: true/false mean those.
      const wanted = lower === 'true' ? 'yes' : lower === 'false' ? 'no' : lower;
      const number = /^[+-]?\d+$/.test(v) ? String(Number(v)) : null;
      return members.find(([m, n]) => m.toLowerCase() === wanted || n === number)?.[0] ?? null;
    }
  }
}

/**
 * `value` for property `name` of a `root` document, checked before anything writes it.
 * `value` in the reply is the spelling to write. Undefined when the metamodel data has no
 * such property, or the value is empty (which removes the property): nothing to check.
 *
 * Every writer needs this, the bridge too: it took a number that is no member
 * (TableGroup=99), threw while serializing and left the table's file cut off at that
 * element, and it read any unknown word for a NoYes (CreatedBy=maybe) as No. The XML
 * writers wrote NeedsRecord=true as it stood, which the platform cannot read back.
 *
 * A dotted `name` counts by its last segment, as the generic XML writer reads it. A table
 * extension stores the base table's property as text, so it takes the table's values.
 */
export function checkScalarValue(
  root: string | null, name: string, value: string,
): { value: string } | { refusal: string } | undefined {
  const type = root === 'AxTableExtension' ? 'AxTable' : root;
  const property = scalarProperty(type, name.split(/[./]/).pop()!);
  if (!property || property.type === 'string' || value.trim() === '') return undefined;
  const canonical = canonicalScalarValue(property, value);
  if (canonical !== null) return { value: canonical };
  const valid = property.type === 'NoYes' ? 'Yes or No' : property.members?.join(', ') ?? (property.type === 'bool' ? 'true, false' : 'a whole number');
  return { refusal: `'${value}' is not a value of ${type?.replace(/^AxEdt\w+$/, 'AxEdt')}.${property.name}. Valid values: ${valid}.` };
}

/** objectType of a create → the metamodel types its scalar `properties` are read from. */
const CREATE_ROOTS: Record<string, readonly string[]> = {
  table: ['AxTable'], 'table-extension': ['AxTableExtension'], view: ['AxView'], map: ['AxMap'],
  enum: ['AxEnum'], query: ['AxQuerySimple'], 'data-entity': ['AxDataEntityView'],
  'menu-item-display': ['AxMenuItemDisplay'], 'menu-item-action': ['AxMenuItemAction'],
  'menu-item-output': ['AxMenuItemOutput'], 'security-privilege': ['AxSecurityPrivilege'],
  'security-duty': ['AxSecurityDuty'], 'security-role': ['AxSecurityRole'], class: ['AxClass'],
  // The subtype follows from baseType or extends, and a property has one type in all that have it.
  edt: Object.keys(ROOTS).filter(r => r.startsWith('AxEdt')),
};

/** Other names a create takes for a scalar property. */
const CREATE_ALIASES: Record<string, string> = { targettype: 'objectType' };

/**
 * One of a create's `properties` as the writers take it: the key in camelCase (the XML
 * builders read no other) and the value in the metamodel's spelling, a boolean of a NoYes
 * property as Yes/No. `value` is undefined for a blank one, which means the default.
 * Undefined when the metamodel data does not know the property.
 */
export function createProperty(
  objectType: unknown, name: string, value: unknown,
): { key: string; value?: string | boolean } | { refusal: string } | undefined {
  if (value !== null && !['string', 'number', 'boolean'].includes(typeof value)) return undefined;
  const roots = typeof objectType === 'string' && Object.hasOwn(CREATE_ROOTS, objectType) ? CREATE_ROOTS[objectType] : [];
  const menuItem = typeof objectType === 'string' && objectType.startsWith('menu-item-');
  const wanted = (menuItem && CREATE_ALIASES[name.toLowerCase()]) || name;
  for (const root of roots) {
    const property = scalarProperty(root === 'AxTableExtension' ? 'AxTable' : root, wanted);
    if (!property || property.type === 'string') continue;
    const key = property.name[0].toLowerCase() + property.name.slice(1);
    if (value === null || String(value).trim() === '') return { key };
    const checked = checkScalarValue(root, wanted, String(value));
    if (checked && 'refusal' in checked) return checked;
    return { key, value: property.type === 'bool' ? checked!.value === 'true' : checked!.value };
  }
  return undefined;
}
