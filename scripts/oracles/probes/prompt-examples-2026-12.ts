/**
 * Probe batch — what the server's prompts showed as X++, 2026-12-16 (H-064).
 *
 *   npm run oracle:probe -- --file scripts/oracles/probes/prompt-examples-2026-12.ts
 */
import type { Probe } from '../xppcProbe.js';

const attribute = (id: string, text: string, expect: 'compiles' | 'fails'): Probe =>
  ({ id, question: `[${text}] on a class?`, declaration: `[${text}]\npublic class ConProbe${id}`, body: 'int i;', expect });

const probes: Probe[] = [
  attribute('AttrEntityView', 'DataEntityViewAttribute', 'fails'),
  attribute('AttrOperationContract', 'SysOperationContractAttribute', 'fails'),
  attribute('AttrCollectionName', "PublicCollectionNameAttribute('Customers')", 'fails'),
  attribute('AttrEntityName', "PublicEntityNameAttribute('Customer')", 'fails'),
  attribute('AttrControl', 'DataContractAttribute', 'compiles'),
  { id: 'ReturnFieldTwo', question: 'SysComputedColumn::returnField with two arguments?', body: 'str s = SysComputedColumn::returnField(tableStr(DirPartyTable), identifierStr(Name));', expect: 'fails' },
  { id: 'ReturnFieldThree', question: 'SysComputedColumn::returnField with three arguments?', body: 'str s = SysComputedColumn::returnField(tableStr(CustCustomerV3Entity), dataEntityDataSourceStr(CustCustomerV3Entity, CustTable), fieldStr(CustTable, AccountNum));', expect: 'compiles' },
  { id: 'PostBuildProtected', question: 'protected override of the public postBuild?', declaration: 'public class ConProbePostBuildProtected extends SysOperationAutomaticUIBuilder', methods: ['protected void postBuild()\n{\n    super();\n}'], expect: 'fails' },
  { id: 'PostRunProtected', question: 'protected override of the public postRun?', declaration: 'public class ConProbePostRunProtected extends SysOperationAutomaticUIBuilder', methods: ['protected void postRun()\n{\n    super();\n}'], expect: 'fails' },
  // The corrected examples, as the prompts now print them (only the class names differ).
  { id: 'GuideContract', question: 'the data contract', declaration: '[DataContractAttribute]\npublic final class ConProbeGuideContract', fields: 'TransDate transDate;', methods: ["[DataMemberAttribute('TransDate'),\n SysOperationLabelAttribute(literalStr(\"@MyModel:TransDate\"))]\npublic TransDate parmTransDate(TransDate _transDate = transDate)\n{\n    transDate = _transDate;\n    return transDate;\n}"], expect: 'compiles' },
  { id: 'GuideBuilder', question: 'the UI builder', declaration: 'public class ConProbeGuideBuilder extends SysOperationAutomaticUIBuilder', methods: ['public void postBuild()\n{\n    super();\n    DialogField dateField = this.bindInfo().getDialogField(this.dataContractObject(), methodStr(ConProbeGuideContract, parmTransDate));\n    dateField.lookupButton(FormLookupButton::Always);\n}', 'public void postRun()\n{\n    super();\n}'], expect: 'compiles' },
  { id: 'GuideContractUi', question: 'a contract that names its UI builder', declaration: '[DataContractAttribute, SysOperationContractProcessingAttribute(classStr(ConProbeGuideBuilder))]\npublic final class ConProbeGuideContractUi', body: 'int i;', expect: 'compiles' },
  { id: 'GuideService', question: 'the service', declaration: 'public class ConProbeGuideService extends SysOperationServiceBase', methods: ['public void processMyOperation(ConProbeGuideContract _contract)\n{\n    TransDate transDate = _contract.parmTransDate();\n    ttsbegin;\n    ttscommit;\n}'], expect: 'compiles' },
  { id: 'GuideController', question: 'the controller', declaration: 'public class ConProbeGuideController extends SysOperationServiceController', methods: ['protected ClassDescription defaultCaption()\n{\n    return "@MyModel:MyOperation";\n}', 'public static void main(Args _args)\n{\n    ConProbeGuideController controller = new ConProbeGuideController(classStr(ConProbeGuideService), methodStr(ConProbeGuideService, processMyOperation), SysOperationExecutionMode::Synchronous);\n    controller.startOperation();\n}'], expect: 'compiles' },
  { id: 'GuideRethrow', question: 'context, then rethrow', body: 'try { ttsbegin; ttscommit; } catch (Exception::Error) { error("@MyModel:MyOperationFailed"); throw; }', expect: 'compiles' },
  { id: 'GuideCoc', question: 'the CoC example', declaration: '[ExtensionOf(classStr(SalesFormLetter))]\nfinal class ConProbeGuideCoc_Extension', methods: ['public void run()\n{\n    next run();\n}'], expect: 'compiles' },
  { id: 'GuideEvent', question: 'the data event example', declaration: 'public final class ConProbeGuideEvent', methods: ['[DataEventHandler(tableStr(CustTable), DataEventType::Inserted)]\npublic static void CustTable_onInserted(Common _sender, DataEventArgs _e)\n{\n    CustTable record = _sender;\n}'], expect: 'compiles' },
  { id: 'TableAccessStatic', question: 'SecurityRights::hasTableAccess called statically?', body: 'boolean b = SecurityRights::hasTableAccess(tableNum(CustTable), AccessType::Read);', expect: 'fails' },
  { id: 'TableAccessGlobal', question: 'the global hasTableAccess?', body: 'boolean b = hasTableAccess(tableNum(CustTable), AccessType::View);', expect: 'compiles' },
  { id: 'GuideServiceCall', question: 'the service called with a contract', body: 'ConProbeGuideContract contract = new ConProbeGuideContract(); contract.parmTransDate(DateTimeUtil::getToday(DateTimeUtil::getUserPreferredTimeZone())); new ConProbeGuideService().processMyOperation(contract);', expect: 'compiles' },
];

export default probes;
