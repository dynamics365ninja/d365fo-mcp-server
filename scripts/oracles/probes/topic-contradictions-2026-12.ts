/**
 * Probe batch — names on which two knowledge topics disagreed, 2026-12-16 (H-062).
 *
 *   npm run oracle:probe -- --file scripts/oracles/probes/topic-contradictions-2026-12.ts
 */
import type { Probe } from '../xppcProbe.js';

const probes: Probe[] = [
  { id: 'JoinNotExists', question: 'JoinMode::NotExistsJoin?', body: 'JoinMode j = JoinMode::NotExistsJoin;', expect: 'fails' },
  { id: 'JoinNoExists', question: 'JoinMode::NoExistsJoin?', body: 'JoinMode j = JoinMode::NoExistsJoin;', expect: 'compiles' },
  { id: 'MenuItemStr', question: 'menuItemStr()?', body: 'str s = menuItemStr(CustTable);', expect: 'fails' },
  { id: 'MenuAccessStatic', question: 'SecurityRights::hasMenuItemAccess() as a static?', body: 'boolean b = SecurityRights::hasMenuItemAccess(menuItemDisplayStr(CustTable), MenuItemType::Display);', expect: 'fails' },
  { id: 'MenuAccessGlobal', question: 'Global hasMenuItemAccess(name, type)?', body: 'boolean b = hasMenuItemAccess(menuItemDisplayStr(CustTable), MenuItemType::Display);', expect: 'compiles' },
  { id: 'PrintDocumentTitle', question: 'SrsPrintMgmtController.getDocumentTitle()?', body: 'str s = methodStr(SrsPrintMgmtController, getDocumentTitle);', expect: 'fails' },
  { id: 'PrintDocumentName', question: 'SrsPrintMgmtController.getDocumentName()?', body: 'str s = methodStr(SrsPrintMgmtController, getDocumentName);', expect: 'fails' },
  { id: 'PrintOriginalSetting', question: 'SrsPrintMgmtController.getOriginalPrintMgmtPrintSettingDetail()?', body: 'str s = methodStr(SrsPrintMgmtController, getOriginalPrintMgmtPrintSettingDetail);', expect: 'fails' },
  { id: 'PrintInitRun', question: 'SrsPrintMgmtController.initPrintMgmtReportRun()?', body: 'str s = methodStr(SrsPrintMgmtController, initPrintMgmtReportRun);', expect: 'compiles' },
  { id: 'DocumentTypeEnum', question: 'PrintMgmtDocumentType is an enum, PrintMgmtDocType a class?', body: 'str s = enumStr(PrintMgmtDocumentType) + classStr(PrintMgmtDocType);', expect: 'compiles' },
  { id: 'AddRuntimeTask', question: 'BatchHeader.addRuntimeTask(batchable, dependsOnTaskId)?', body: 'str s = methodStr(BatchHeader, addRuntimeTask);', expect: 'compiles' },
  { id: 'GocSet', question: 'SysGlobalObjectCache.set(owner, key, value, scope)?', body: "SysGlobalObjectCache goc = classFactory.globalObjectCache(); goc.set('o', ['k'], ['v'], 1);", expect: 'fails' },
  { id: 'GocInsert', question: 'insert(owner, key, value), find(owner, key), remove(owner, key), clear(owner)?', body: "SysGlobalObjectCache goc = classFactory.globalObjectCache(); goc.insert('o', ['k'], ['v']); container c = goc.find('o', ['k']); goc.remove('o', ['k']); goc.clear('o');", expect: 'compiles' },
  { id: 'GocFindScope', question: 'find(owner, key, value, scope)?', body: "SysGlobalObjectCache goc = classFactory.globalObjectCache(); container c = goc.find('o', ['k'], ['v'], 1);", expect: 'fails' },
  { id: 'ErrorReturnsBoolean', question: 'boolean validate() { return error(..) }?', methods: ['public boolean check()\n{\n    return error("@SYS1");\n}'], expect: 'compiles' }, // and returns true: error() answers Exception::Error
  { id: 'SysDaFindNext', question: 'SysDaSearchStatement.findNext(searchObject)?', body: 'CustGroup g; var so = new SysDaSearchObject(new SysDaQueryObject(g)); var ss = new SysDaSearchStatement(); while (ss.findNext(so)) { info(g.CustGroup); }', expect: 'compiles' },
];

export default probes;
