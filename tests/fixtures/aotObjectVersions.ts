/**
 * One small object per AOT folder the extractor reads, each in an old and a new version.
 *
 * The new version changes, adds and drops something the index stores, so a re-index that
 * keeps an old row, or never writes one, gives another result than a build of the new file.
 */

export interface AotObjectVersions {
  folder: string;
  name: string;
  old: string;
  new: string;
}

const XSI = 'xmlns:i="http://www.w3.org/2001/XMLSchema-instance"';

const method = (name: string, body: string) =>
  `<Method><Name>${name}</Name><Source><![CDATA[\n${body}\n]]></Source></Method>`;

const code = (declaration: string, ...methods: string[]) =>
  `<SourceCode><Declaration><![CDATA[\n${declaration}\n{\n}\n]]></Declaration><Methods>${methods.join('')}</Methods></SourceCode>`;

const both = (folder: string, name: string, oldBody: string, newBody: string): AotObjectVersions => {
  const xml = (body: string) =>
    `<?xml version="1.0" encoding="utf-8"?>\n<${folder} ${XSI}><Name>${name}</Name>${body}</${folder}>\n`;
  return { folder, name, old: xml(oldBody), new: xml(newBody) };
};

const RUN = method(
  'run',
  '    /// <summary>Runs the rental job.</summary>\n    public void run()\n    {\n        info("@ContosoExt:Running" + this.caption());\n    }',
);
const STOP = method('stop', '    public boolean stop(int _code)\n    {\n        return _code == 0;\n    }');

const DATA_HANDLER = method(
  'onOrderInserted',
  '    [DataEventHandler(tableStr(CustTable), DataEventType::Inserted)]\n    public static void onOrderInserted(Common _sender, DataEventArgs _e)\n    {\n    }',
);
const FORM_HANDLER = method(
  'onOrderWritten',
  '    [FormDataSourceEventHandler(formDataSourceStr(CustTable, CustTable), FormDataSourceEventType::Written)]\n    public static void onOrderWritten(FormDataSource _sender, FormDataSourceEventArgs _e)\n    {\n    }',
);

const mapping = (map: string, ...fields: string[]) =>
  `<AxTableMapping><MappingTable>${map}</MappingTable><Connections>${fields
    .map(
      f =>
        `<AxTableMappingConnection><MapField>${f}</MapField><MapFieldTo>${f}</MapFieldTo></AxTableMappingConnection>`,
    )
    .join('')}</Connections></AxTableMapping>`;

const tableIndex = (name: string, field: string) =>
  `<AxTableIndex><Name>${name}</Name><AlternateKey>Yes</AlternateKey><Fields><AxTableIndexField><DataField>${field}</DataField></AxTableIndexField></Fields></AxTableIndex>`;

const relation = (name: string, table: string, role = '') =>
  `<AxTableRelation><Name>${name}</Name><RelatedTable>${table}</RelatedTable>${role && `<EntityRelationshipRole>${role}</EntityRelationshipRole>`}<Constraints><AxTableRelationConstraint i:type="AxTableRelationConstraintField"><Name>${name}</Name><Field>CustAccount</Field><RelatedField>AccountNum</RelatedField></AxTableRelationConstraint></Constraints></AxTableRelation>`;

const tableField = (name: string, edt: string) =>
  `<AxTableField i:type="AxTableFieldString"><Name>${name}</Name><ExtendedDataType>${edt}</ExtendedDataType></AxTableField>`;

/** A field without an EDT: the index stores its base type. */
const bareField = (name: string, type: string) =>
  `<AxTableField i:type="AxTableField${type}"><Name>${name}</Name></AxTableField>`;

const viewField = (name: string) =>
  `<AxViewField i:type="AxViewFieldBound"><Name>${name}</Name><DataField>${name}</DataField><DataSource>Main</DataSource></AxViewField>`;

/** Code of a form: its own methods, those of a data source and its field, and of a control. */
const formCode = (form: string[], dataSource: string, field: string, control: string) =>
  `<SourceCode><Methods xmlns="">${form.join('')}</Methods><DataSources xmlns=""><DataSource><Name>${dataSource}</Name><Methods>${RUN}</Methods>` +
  `<Fields><Field><DataField>${field}</DataField><Methods>${STOP}</Methods></Field></Fields></DataSource></DataSources>` +
  `<DataControls xmlns=""><Control><Name>${control}</Name><Type>Button</Type><Methods>${STOP}</Methods></Control></DataControls></SourceCode>`;

const formDataSource = (name: string, table: string, settings = '') =>
  `<AxFormDataSource xmlns=""><Name>${name}</Name><Table>${table}</Table>${settings}</AxFormDataSource>`;

const formGroup = (name: string, pattern: string) =>
  `<Controls><AxFormControl xmlns="" i:type="AxFormGroupControl"><Name>${name}</Name><Pattern>${pattern}</Pattern><PatternVersion>1.1</PatternVersion><Type>Group</Type><Controls><AxFormControl i:type="AxFormStringControl"><Name>${name}_OrderId</Name><Type>String</Type></AxFormControl></Controls></AxFormControl></Controls>`;

const entryPoint = (name: string, object: string) =>
  `<AxSecurityEntryPointReference><Name>${name}</Name><Grant><Read>Allow</Read></Grant><ObjectName>${object}</ObjectName><ObjectType>MenuItemDisplay</ObjectType></AxSecurityEntryPointReference>`;

const menuItem = (label: string, object: string) =>
  `<Label>${label}</Label><Object>${object}</Object><ObjectType>Class</ObjectType>`;

const operation = (name: string, idempotent = false) =>
  `<AxServiceOperation><Name>${name}</Name>${idempotent ? '<EnableIdempotence>Yes</EnableIdempotence>' : ''}<Method>${name}</Method></AxServiceOperation>`;

const securityReferences = (collection: string, element: string, ...names: string[]) =>
  `<${collection}>${names.map(n => `<${element}><Name>${n}</Name></${element}>`).join('')}</${collection}>`;
const privilegeReferences = (...names: string[]) =>
  securityReferences('Privileges', 'AxSecurityPrivilegeReference', ...names);
const dutyReferences = (...names: string[]) => securityReferences('Duties', 'AxSecurityDutyReference', ...names);
const subRoleReferences = (...names: string[]) => securityReferences('SubRoles', 'AxSecurityRoleReference', ...names);

/** An Ax*Extension object with nothing in it but its base, which is in the name. */
const plainExtension = (folder: string, base: string) =>
  both(folder, `${base}.ContosoExt`, '<Visible>No</Visible>', '<Visible>Yes</Visible>');

const reportData = (alias: string) =>
  `<DataSets><AxReportDataSet><Name>OrderDS</Name><Fields><AxReportDataSetField><Name>Item</Name><Alias>${alias}</Alias></AxReportDataSetField></Fields></AxReportDataSet></DataSets>`;

export const AOT_OBJECT_VERSIONS: AotObjectVersions[] = [
  both(
    'AxClass',
    'ContosoRentJob',
    code('class ContosoRentJob extends RunBaseBatch', RUN),
    code('internal class ContosoRentJob extends RunBase implements BatchRetryable', RUN, STOP),
  ),
  both(
    'AxClass',
    'ContosoRentCustTable_Extension',
    code('[ExtensionOf(tableStr(CustTable))]\nfinal class ContosoRentCustTable_Extension', RUN),
    code(
      '[ExtensionOf(tableStr(VendTable))]\nfinal class ContosoRentCustTable_Extension',
      STOP,
      method('insert', '    public void insert()\n    {\n        next insert();\n    }'),
      method(
        'onPosted',
        '    [SubscribesTo(classStr(CustPostInvoice), delegateStr(CustPostInvoice, posted))]\n    public static void onPosted()\n    {\n    }',
      ),
    ),
  ),
  both(
    'AxClass',
    'ContosoRentFormerExtension',
    code('[ExtensionOf(classStr(CustPostInvoice))]\nfinal class ContosoRentFormerExtension', RUN),
    code('final class ContosoRentFormerExtension', RUN),
  ),
  both(
    'AxClass',
    'ContosoRentHandler',
    code('public class ContosoRentHandler', DATA_HANDLER),
    code('public class ContosoRentHandler', FORM_HANDLER, method('onOrderInserted', '    public static void onOrderInserted()\n    {\n    }')),
  ),
  both(
    'AxTable',
    'ContosoRentOrderTable',
    `${code('public class ContosoRentOrderTable extends common', RUN)}<Label>@ContosoExt:Order</Label><PrimaryIndex>OrderIdx</PrimaryIndex><ClusteredIndex>OrderIdx</ClusteredIndex>` +
      `<Fields>${tableField('OrderId', 'ContosoRentOrderId')}${tableField('CustAccount', 'CustAccount')}${bareField('Duration', 'Int64')}</Fields>` +
      `<Indexes>${tableIndex('OrderIdx', 'OrderId')}${tableIndex('CustIdx', 'CustAccount')}</Indexes>` +
      `<Mappings>${mapping('ContosoRentMap', 'OrderId')}</Mappings><Relations>${relation('CustTable', 'CustTable', '@ContosoExt:Order')}</Relations>`,
    `${code('public class ContosoRentOrderTable extends common', STOP)}<Label>@ContosoExt:RentOrder</Label><PrimaryIndex>OrderIdx</PrimaryIndex><ClusteredIndex>VendIdx</ClusteredIndex>` +
      `<Fields>${tableField('OrderId', 'Num')}${tableField('VendAccount', 'VendAccount')}${bareField('Duration', 'Real')}</Fields>` +
      `<Indexes>${tableIndex('OrderIdx', 'OrderId')}${tableIndex('VendIdx', 'VendAccount')}</Indexes>` +
      `<Mappings>${mapping('ContosoRentMap', 'OrderId', 'VendAccount')}</Mappings><Relations>${relation('VendTable', 'VendTable', '@ContosoExt:RentOrder')}</Relations>`,
  ),
  both(
    'AxForm',
    'ContosoRentOrder',
    `${formCode([RUN], 'Orders', 'OrderId', 'PostButton')}<DataSources>${formDataSource('Orders', 'ContosoRentOrderTable', '<AllowCreate>No</AllowCreate><AllowDelete>No</AllowDelete><AllowEdit>No</AllowEdit>')}</DataSources><Design><Caption xmlns="">@ContosoExt:Order</Caption><Pattern xmlns="">SimpleList</Pattern><PatternVersion xmlns="">1.1</PatternVersion>${formGroup('Filter', 'CustomAndQuickFilters')}</Design>`,
    `${formCode([RUN, STOP], 'Customers', 'AccountNum', 'CloseButton')}<DataSources>${formDataSource('Customers', 'CustTable')}</DataSources><Design><Caption xmlns="">@ContosoExt:RentOrder</Caption><Pattern xmlns="">ListPage</Pattern><PatternVersion xmlns="">1.1</PatternVersion>${formGroup('Fields', 'FieldsFieldGroups')}</Design>`,
  ),
  both('AxQuery', 'ContosoRentQuery', '<Title>@ContosoExt:Order</Title>', '<Title>@ContosoExt:RentOrder</Title>'),
  both(
    'AxView',
    'ContosoRentOrderView',
    `${code('public class ContosoRentOrderView extends common', RUN)}<Fields>${viewField('OrderId')}</Fields>`,
    `${code('public class ContosoRentOrderView extends common', STOP)}<Fields>${viewField('CustAccount')}</Fields>`,
  ),
  both(
    'AxDataEntityView',
    'ContosoRentOrderEntity',
    `${code('public class ContosoRentOrderEntity extends common', RUN)}<Label>@ContosoExt:Order</Label><Fields>${viewField('OrderId')}</Fields>`,
    `${code('public class ContosoRentOrderEntity extends common', STOP)}<Label>@ContosoExt:RentOrder</Label><Fields>${viewField('CustAccount')}</Fields>`,
  ),
  both('AxEnum', 'ContosoRentStatus', '<Label>@ContosoExt:Order</Label>', '<Label>@ContosoExt:RentOrder</Label>'),
  both(
    'AxEdt',
    'ContosoRentOrderId',
    '<Label>@ContosoExt:Order</Label><Extends>Num</Extends><StringSize>20</StringSize>',
    '<Label>@ContosoExt:RentOrder</Label><Extends>AccountNum</Extends><StringSize>30</StringSize>',
  ),
  both('AxEdt', 'ContosoRentStatusId', '<EnumType>NoYes</EnumType>', '<EnumType>ContosoRentStatus</EnumType>'),
  both(
    'AxEdt',
    'ContosoRentCustAccount',
    '<Extends>CustAccount</Extends><DatabaseStringSize>20</DatabaseStringSize><DisplayLength>10</DisplayLength><ReferenceTable>CustTable</ReferenceTable><RelationType>Normal</RelationType>',
    '<Extends>CustAccount</Extends><DatabaseStringSize>30</DatabaseStringSize><DisplayLength>15</DisplayLength><ReferenceTable>VendTable</ReferenceTable><RelationType>Association</RelationType>',
  ),
  both('AxEdt', 'ContosoRentBareId', '<Extends>Num</Extends>', ''),
  both(
    'AxReport',
    'ContosoRentReport',
    `${reportData('ContosoRentOrderTable.1.OrderId')}<Designs><Text>&lt;Value&gt;=Labels!@ContosoExt:Order&lt;/Value&gt;</Text></Designs>`,
    `${reportData('CustTable.1.Blocked:NAME(CustVendorBlocked)')}<Designs><Text>&lt;Value&gt;=Fields!Item.Value&lt;/Value&gt;&lt;Hidden&gt;=Labels!@ContosoExt:RentOrder = Labels!@ContosoExt:RentOrder&lt;/Hidden&gt;</Text></Designs>`,
  ),

  both(
    'AxSecurityPrivilege',
    'ContosoRentOrderMaintain',
    `<Label>@ContosoExt:Order</Label><EntryPoints>${entryPoint('OrderRef', 'ContosoRentOrder')}</EntryPoints>`,
    `<Label>@ContosoExt:RentOrder</Label><EntryPoints>${entryPoint('CustRef', 'CustTable')}${entryPoint('VendRef', 'VendTable')}</EntryPoints>`,
  ),
  both(
    'AxSecurityDuty',
    'ContosoRentOrderDuty',
    '<Label>@ContosoExt:Order</Label><Privileges><AxSecurityPrivilegeReference><Name>ContosoRentOrderMaintain</Name></AxSecurityPrivilegeReference></Privileges>',
    '<Label>@ContosoExt:RentOrder</Label><Privileges><AxSecurityPrivilegeReference><Name>ContosoRentOrderView</Name></AxSecurityPrivilegeReference><AxSecurityPrivilegeReference><Name>ContosoRentOrderPost</Name></AxSecurityPrivilegeReference></Privileges>',
  ),
  both(
    'AxSecurityRole',
    'ContosoRentClerk',
    '<Label>@ContosoExt:Clerk</Label><Description>@ContosoExt:ClerkDescription</Description><Duties><AxSecurityDutyReference><Name>ContosoRentOrderDuty</Name></AxSecurityDutyReference></Duties>' +
      privilegeReferences('ContosoRentPrint') +
      subRoleReferences('ContosoRentReader'),
    '<Label>@ContosoExt:Clerk</Label><Description>@ContosoExt:RentClerkDescription</Description><Duties><AxSecurityDutyReference><Name>ContosoRentPostDuty</Name></AxSecurityDutyReference><AxSecurityDutyReference><Name>ContosoRentViewDuty</Name></AxSecurityDutyReference></Duties>' +
      privilegeReferences('ContosoRentPost') +
      subRoleReferences('ContosoRentGuest'),
  ),

  // One name for all three kinds: they are separate objects, so none may touch another's rows.
  both(
    'AxMenuItemDisplay',
    'ContosoRentOrder',
    menuItem('@ContosoExt:Order', 'ContosoRentOrder'),
    menuItem('@ContosoExt:RentOrder', 'ContosoRentOrderList'),
  ),
  both(
    'AxMenuItemAction',
    'ContosoRentOrder',
    `${menuItem('@ContosoExt:Post', 'ContosoRentJob')}<SecurityPrivilege>ContosoRentOrderPost</SecurityPrivilege>`,
    `${menuItem('@ContosoExt:RentPost', 'ContosoRentPost')}<SecurityPrivilege>ContosoRentPost</SecurityPrivilege>`,
  ),
  both(
    'AxMenuItemOutput',
    'ContosoRentOrder',
    menuItem('@ContosoExt:Print', 'ContosoRentPrint'),
    menuItem('@ContosoExt:RentPrint', 'ContosoRentReport'),
  ),

  both(
    'AxTableExtension',
    'CustTable.ContosoExt',
    `<Fields>${tableField('ContosoRentGroup', 'Num')}</Fields>`,
    `<Fields>${tableField('ContosoRentLimit', 'AmountMST')}</Fields><Indexes>${tableIndex('ContosoRentIdx', 'ContosoRentLimit')}</Indexes>`,
  ),
  plainExtension('AxFormExtension', 'CustTable'),
  plainExtension('AxEnumExtension', 'SalesStatus'),
  plainExtension('AxEdtExtension', 'CustAccount'),
  plainExtension('AxDataEntityViewExtension', 'CustCustomerV3Entity'),
  both(
    'AxViewExtension',
    'CustTableView.ContosoExt',
    `<Fields>${viewField('ContosoRentGroup')}</Fields>`,
    `<Fields>${viewField('ContosoRentLimit')}</Fields>`,
  ),
  plainExtension('AxQuerySimpleExtension', 'CustTableListPage'),
  plainExtension('AxMenuExtension', 'AccountsReceivable'),
  // In the model of the duty and role they extend: their rows share name and model.
  both(
    'AxSecurityDutyExtension',
    'ContosoRentOrderDuty.ContosoExt',
    privilegeReferences('ContosoRentView', 'ContosoRentPrint'),
    privilegeReferences('ContosoRentView', 'ContosoRentPost'),
  ),
  both(
    'AxSecurityRoleExtension',
    'ContosoRentClerk.ContosoExt',
    dutyReferences('ContosoRentInquire') + privilegeReferences('ContosoRentView'),
    dutyReferences('ContosoRentMaintain') + privilegeReferences('ContosoRentPost'),
  ),
  plainExtension('AxMenuItemDisplayExtension', 'CustTable'),
  plainExtension('AxMenuItemActionExtension', 'CustTable'),
  plainExtension('AxMenuItemOutputExtension', 'CustTable'),
  plainExtension('AxMapExtension', 'AddressMap'),

  both(
    'AxService',
    'ContosoRentService',
    `<Class>ContosoRentJob</Class><ExternalName>Rent</ExternalName><ServiceOperations>${operation('run')}</ServiceOperations>`,
    `<Class>ContosoRentPost</Class><ExternalName>RentPost</ExternalName><ServiceOperations>${operation('stop', true)}</ServiceOperations>`,
  ),
  both(
    'AxServiceGroup',
    'ContosoRentServices',
    '<Description>@ContosoExt:Order</Description><Services><AxServiceGroupService><Name>ContosoRentService</Name><Service>ContosoRentService</Service></AxServiceGroupService></Services>',
    '<Description>@ContosoExt:RentOrder</Description><Services><AxServiceGroupService><Name>ContosoRentPostService</Name><Service>ContosoRentPostService</Service></AxServiceGroupService></Services>',
  ),

  // ContosoRentOrderTable binds itself to this map in its own XML: that row is the table's.
  both(
    'AxMap',
    'ContosoRentMap',
    `${code('public class ContosoRentMap extends common', RUN)}<Mappings>${mapping('SalesTable', 'OrderId')}</Mappings>`,
    `${code('public class ContosoRentMap extends common', STOP)}<Mappings>${mapping('PurchTable', 'OrderId')}</Mappings>`,
  ),
  both(
    'AxConfigurationKey',
    'ContosoRent',
    '<Label>@ContosoExt:Order</Label><ParentKey>LogisticsBasic</ParentKey>',
    '<Label>@ContosoExt:RentOrder</Label><ParentKey>LedgerBasic</ParentKey>',
  ),
  both(
    'AxLicenseCode',
    'ContosoRentLicense',
    '<Label>@ContosoExt:Order</Label><Group>Module</Group><Type>Boolean</Type>',
    '<Label>@ContosoExt:RentOrder</Label><Group>Partner</Group><Type>Number</Type>',
  ),
  both(
    'AxSecurityPolicy',
    'ContosoRentPolicy',
    '<Label>@ContosoExt:Order</Label><PrimaryTable>CustTable</PrimaryTable><Query>ContosoRentQuery</Query><Operation>Select</Operation>',
    '<Label>@ContosoExt:RentOrder</Label><ConstrainedTable>Yes</ConstrainedTable><PrimaryTable>VendTable</PrimaryTable><Query>ContosoRentVendQuery</Query><Operation>AllOperations</Operation>',
  ),
  both(
    'AxMacroDictionary',
    'ContosoRentMacro',
    '<Source><![CDATA[#define.MaxDays(30)\n#define.Prefix("R")]]></Source>',
    '<Source><![CDATA[#define.MaxDays(60)]]></Source>',
  ),

  both(
    'AxTile',
    'ContosoRentTile',
    '<Label>@ContosoExt:Order</Label><MenuItemName>ContosoRentOrder</MenuItemName>',
    '<Label>@ContosoExt:RentOrder</Label><MenuItemName>CustTable</MenuItemName>',
  ),
  both(
    'AxKPI',
    'ContosoRentKpi',
    '<Label>@ContosoExt:Order</Label><Measurement>ContosoRentCube</Measurement>',
    '<Label>@ContosoExt:RentOrder</Label><Measurement>CustCube</Measurement>',
  ),
  both(
    'AxPartCue',
    'ContosoRentCue',
    '<Label>@ContosoExt:Order</Label><MenuItemName>ContosoRentOrder</MenuItemName>',
    '<Label>@ContosoExt:RentOrder</Label><MenuItemName>CustTable</MenuItemName>',
  ),
  both(
    'AxPartCueGroup',
    'ContosoRentCueGroup',
    '<Label>@ContosoExt:Order</Label><Cues><AxPartCueReference><Name>Ref</Name><Cue>ContosoRentCue</Cue></AxPartCueReference></Cues>',
    '<Label>@ContosoExt:RentOrder</Label><Cues><AxPartCueReference><Name>Ref</Name><Cue>CustTableHold</Cue></AxPartCueReference></Cues>',
  ),
  both(
    'AxAggregateDimension',
    'ContosoRentDimension',
    '<Label>@ContosoExt:Order</Label><Table>ContosoRentOrder</Table>',
    '<Label>@ContosoExt:RentOrder</Label><Table>CustTable</Table>',
  ),
  both(
    'AxAggregateMeasurement',
    'ContosoRentCube',
    '<Label>@ContosoExt:Order</Label><MeasureGroups><AxMeasureGroup><Name>Rents</Name><Table>ContosoRentOrder</Table></AxMeasureGroup></MeasureGroups>',
    '<Label>@ContosoExt:RentOrder</Label><MeasureGroups><AxMeasureGroup><Name>Rents</Name><Table>CustTable</Table></AxMeasureGroup></MeasureGroups>',
  ),
  both(
    'AxAggregateDataEntity',
    'ContosoRentCubeEntity',
    '<Label>@ContosoExt:Order</Label><PublicEntityName>Order</PublicEntityName>',
    '<Label>@ContosoExt:RentOrder</Label><PublicEntityName>RentOrder</PublicEntityName>',
  ),
  both(
    'AxSkill',
    'ContosoRentSkill',
    '<Instructions>ContosoExt\\ContosoExt\\AxSkill\\ContosoRentSkill\\SKILL.md</Instructions>',
    '<Instructions>ContosoExt\\ContosoExt\\AxSkill\\ContosoRentSkill\\SKILL.md</Instructions><FeatureClass>ContosoRentFlight</FeatureClass>',
  ),
  both('AxResource', 'ContosoRentImage', '<FileName>order.png</FileName>', '<FileName>rent.png</FileName>'),
  both(
    'AxFormPart',
    'ContosoRentPart',
    '<Caption>@ContosoExt:Order</Caption><Form>ContosoRentOrder</Form>',
    '<Caption>@ContosoExt:RentOrder</Caption><Form>CustTable</Form>',
  ),
  both(
    'AxCompositeDataEntityView',
    'ContosoRentComposite',
    '<Label>@ContosoExt:Order</Label><PublicEntityName>Order</PublicEntityName>',
    '<Label>@ContosoExt:RentOrder</Label><PublicEntityName>RentOrder</PublicEntityName>',
  ),
  both(
    'AxWorkflowCategory',
    'ContosoRentCategory',
    '<Label>@ContosoExt:Order</Label><Module>Cust</Module>',
    '<Label>@ContosoExt:RentOrder</Label><Module>Vend</Module>',
  ),
  both(
    'AxWorkflowTemplate',
    'ContosoRentWorkflow',
    '<Label>@ContosoExt:Order</Label><Category>ContosoRentCategory</Category>',
    '<Label>@ContosoExt:RentOrder</Label><Category>CustCategory</Category>',
  ),
  both(
    'AxWorkflowApproval',
    'ContosoRentApproval',
    '<Label>@ContosoExt:Order</Label><Document>ContosoRentDocument</Document>',
    '<Label>@ContosoExt:RentOrder</Label><Document>CustDocument</Document>',
  ),
  both(
    'AxWorkflowTask',
    'ContosoRentTask',
    '<Label>@ContosoExt:Order</Label><Document>ContosoRentDocument</Document>',
    '<Label>@ContosoExt:RentOrder</Label><Document>CustDocument</Document>',
  ),
  both(
    'AxWorkflowAutomatedTask',
    'ContosoRentAutoTask',
    '<Label>@ContosoExt:Order</Label><Document>ContosoRentDocument</Document>',
    '<Label>@ContosoExt:RentOrder</Label><Document>CustDocument</Document>',
  ),
  both(
    'AxMenu',
    'ContosoRentMenu',
    '<Label>@ContosoExt:Order</Label><Elements><AxMenuElement xmlns="" i:type="AxMenuElementSubMenu"><Name>Setup</Name><Label>@ContosoExt:Setup</Label></AxMenuElement></Elements>',
    '<Label>@ContosoExt:RentOrder</Label><Elements><AxMenuElement xmlns="" i:type="AxMenuElementSubMenu"><Name>Setup</Name><Label>@ContosoExt:RentSetup</Label></AxMenuElement><AxMenuElement xmlns="" i:type="AxMenuElementMenuItem"><Name>ContosoRentOrder</Name></AxMenuElement></Elements>',
  ),
  both(
    'AxWorkflowParticipantAssignmentProvider',
    'ContosoRentParticipantProvider',
    '<HelpText>@ContosoExt:OrderHelp</HelpText><Label>@ContosoExt:Order</Label><ProviderClass>ContosoRentProvider</ProviderClass><WorkflowTemplates />',
    '<AssociationType>Global</AssociationType><AvailableForAllWorkflowTemplates>No</AvailableForAllWorkflowTemplates><HelpText>@ContosoExt:RentHelp</HelpText><Label>@ContosoExt:RentOrder</Label><ProviderClass>CustProvider</ProviderClass><WorkflowTemplates><AxWorkflowTemplateReference><Name>ContosoRentTemplate</Name></AxWorkflowTemplateReference></WorkflowTemplates>',
  ),
  both(
    'AxWorkflowHierarchyAssignmentProvider',
    'ContosoRentHierarchyProvider',
    '<HelpText>@ContosoExt:OrderHelp</HelpText><Label>@ContosoExt:Order</Label><ProviderClass>ContosoRentProvider</ProviderClass><WorkflowTemplates />',
    '<AssociationType>Global</AssociationType><AvailableForAllWorkflowTemplates>No</AvailableForAllWorkflowTemplates><HelpText>@ContosoExt:RentHelp</HelpText><Label>@ContosoExt:RentOrder</Label><ProviderClass>CustProvider</ProviderClass><WorkflowTemplates><AxWorkflowTemplateReference><Name>ContosoRentTemplate</Name></AxWorkflowTemplateReference></WorkflowTemplates>',
  ),
  both(
    'AxWorkflowQueueAssignmentProvider',
    'ContosoRentQueueProvider',
    '<HelpText>@ContosoExt:OrderHelp</HelpText><Label>@ContosoExt:Order</Label><ProviderClass>ContosoRentProvider</ProviderClass><WorkflowTemplates />',
    '<AssociationType>Global</AssociationType><AvailableForAllWorkflowTemplates>No</AvailableForAllWorkflowTemplates><HelpText>@ContosoExt:RentHelp</HelpText><Label>@ContosoExt:RentOrder</Label><ProviderClass>CustProvider</ProviderClass><WorkflowTemplates><AxWorkflowTemplateReference><Name>ContosoRentTemplate</Name></AxWorkflowTemplateReference></WorkflowTemplates>',
  ),
  both(
    'AxWorkflowDueDateCalculationProvider',
    'ContosoRentDueDateProvider',
    '<HelpText>@ContosoExt:OrderHelp</HelpText><Label>@ContosoExt:Order</Label><ProviderClass>ContosoRentProvider</ProviderClass><WorkflowTemplates />',
    '<AssociationType>Global</AssociationType><AvailableForAllWorkflowTemplates>No</AvailableForAllWorkflowTemplates><HelpText>@ContosoExt:RentHelp</HelpText><Label>@ContosoExt:RentOrder</Label><ProviderClass>CustProvider</ProviderClass><WorkflowTemplates><AxWorkflowTemplateReference><Name>ContosoRentTemplate</Name></AxWorkflowTemplateReference></WorkflowTemplates>',
  ),
];
