/**
 * X++ Knowledge Base Tool
 * Queryable knowledge base of D365FO / X++ patterns, best practices,
 * and AX2012 → D365FO migration guidance.
 *
 * Data is embedded — no DB or disk access needed. Available in all server modes.
 *
 * ADDING OR EDITING A TOPIC: read docs/KNOWLEDGE_AUTHORING.md first. Content
 * here ships straight into the model's context with no runtime gate, so three
 * CI tests stand behind it (tests/knowledge/): entry shape, example validity,
 * and — the one that will block your PR — every named AOT type must be in
 * eval/knowledge-audit.snapshot.json, which is captured on a VM. Hypothetical
 * elements in examples must use the `My…` placeholder convention. A new entry
 * also needs `sources` (where its rules were verified), checked by
 * `npm run eval:knowledge-audit`.
 */

import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { READ_METHOD_OPTIONS } from '../../utils/methodBodyHint.js';
import {
  XPP_EXEMPTED_KEYWORDS,
  XPP_INTRINSICS,
  XPP_KEYWORDS,
  COMPILER_VERSION,
} from '../../knowledge/compilerFacts.generated.js';

// ─── Schema ─────────────────────────────────────────────────────────────────

const XppKnowledgeArgsSchema = z.object({
  topic: z.string().describe(
    'Topic to query — e.g. "batch job", "ttsbegin", "RunBase vs SysOperation", ' +
    '"set-based operations", "CoC", "data entities", "number sequences", "security", ' +
    '"temp tables", "today() deprecated", "query patterns", "form patterns", ' +
    '"inventory", "feature management", "dual-write", "DMF", "warehouse", ' +
    '"trade agreements", "configuration keys", "Power Platform", ' +
    '"read Excel/CSV", "parallel batch", "direct SQL"'
  ),
  format: z.enum(['concise', 'detailed']).optional().default('concise').describe(
    'concise = quick reference (default), detailed = full explanation with code examples'
  ),
});

// This handler has no schema of its own — it is reached through a unified
// tool. Tool registration (name, description, inputSchema) lives in
// src/server/toolSchemas/, one file per published tool, aggregated by
// toolSchemas/index.ts. It is NOT in mcpServer.ts; that file only spreads
// the aggregated array into the ListTools response.

// ─── Knowledge Entry Type ───────────────────────────────────────────────────

/**
 * One piece of evidence behind an entry. Compiler and runtime probes come
 * first: a `learn` source records only that a Learn page says something, not
 * that it is right. `code` names a file of this repo that enforces or
 * generates the rule. Dates are ISO `YYYY-MM-DD`.
 */
export type KnowledgeSource =
  | { kind: 'xppc'; version: string; date: string; note?: string }      // compile probe
  | { kind: 'runtime'; platform: string; date: string; note?: string }  // ran on an environment
  | { kind: 'learn'; url: string; msDate?: string }                    // a Learn page, with its ms.date when read
  | { kind: 'code'; path: string };                                    // repo-relative path

export interface KnowledgeEntry {
  id: string;
  title: string;
  /** Search keywords (lowercase) for matching */
  keywords: string[];
  /** One-paragraph summary */
  summary: string;
  /** AX2012 anti-pattern → D365FO correct pattern */
  migration?: { ax2012: string; d365fo: string };
  /** Concise bullet-point rules */
  rules: string[];
  /** Code examples (shown in detailed mode) */
  examples?: { label: string; code: string }[];
  /** Related entry IDs */
  related?: string[];
  /**
   * Where the entry's rules were verified. For maintainers and
   * `eval:knowledge-audit` only: no formatter renders it, so it costs the
   * model no tokens. Required for new entries (docs/KNOWLEDGE_AUTHORING.md).
   */
  sources?: KnowledgeSource[];
}

// ─── Knowledge Base ─────────────────────────────────────────────────────────

/**
 * The intrinsic catalog, built from the compiler's own table rather than typed
 * out here (G-09).
 *
 * A hand-written list of 80 names is wrong the moment the platform adds one, and
 * nobody notices — a knowledge entry has no build to fail. `XPP_INTRINSICS` is
 * captured from the running xppc by reflection
 * (scripts/capture-compiler-facts.ts), so this line cannot drift from what the
 * compiler accepts. `tests/knowledge/intrinsicCatalog.test.ts` pins the shape.
 *
 * Grouped by ARITY because that is the part callers get wrong: a one-argument
 * `ssrsReportStr` compiles as a different error than the two-argument truth, and
 * FN001 exists because of it.
 */
function intrinsicCatalogRule(): string {
  const byArity = new Map<number, string[]>();
  for (const [name, arity] of Object.entries(XPP_INTRINSICS)) {
    const list = byArity.get(arity) ?? [];
    list.push(name);
    byArity.set(arity, list);
  }
  const groups = [...byArity.entries()]
    .sort(([a], [b]) => a - b)
    .map(([arity, names]) => {
      const label = arity === 0
        ? 'no arguments (compile-time constants, not metadata assertions)'
        : `${arity} argument${arity === 1 ? '' : 's'}`;
      return `${label}: ${names.sort((x, y) => x.localeCompare(y)).join(', ')}`;
    });
  return (
    `The complete catalog is ${Object.keys(XPP_INTRINSICS).length} intrinsics, read from the compiler `
    + `itself (xppc ${COMPILER_VERSION}) rather than from documentation, and grouped by ARITY because `
    + `that is what callers get wrong — validator FN001 exists for the one-argument ssrsReportStr. `
    + groups.join(' · ')
  );
}

/**
 * The reserved-word catalog, built from the compiler's keyword set like the
 * intrinsic catalog above. The groups only order the list for a reader; a word
 * the map does not know (a recapture after a compiler update) still appears,
 * under "other", so the topic cannot drop a word the parser rejects.
 * `tests/knowledge/reservedWords.test.ts` asserts that every word is listed.
 */
const RESERVED_WORD_GROUPS: Record<string, string> = {
  anytype: 'types', container: 'types', date: 'types', guid: 'types', int: 'types', int64: 'types',
  real: 'types', str: 'types', utcdatetime: 'types', var: 'types', void: 'types',
  abstract: 'declarations', async: 'declarations', byref: 'declarations', class: 'declarations',
  client: 'declarations', const: 'declarations', delegate: 'declarations', display: 'declarations',
  edit: 'declarations', eventhandler: 'declarations', extends: 'declarations', final: 'declarations',
  implements: 'declarations', interface: 'declarations', internal: 'declarations',
  namespace: 'declarations', private: 'declarations', protected: 'declarations',
  public: 'declarations', readonly: 'declarations', server: 'declarations', static: 'declarations',
  using: 'declarations',
  break: 'control flow', breakpoint: 'control flow', case: 'control flow', catch: 'control flow',
  continue: 'control flow', default: 'control flow', do: 'control flow', else: 'control flow',
  finally: 'control flow', for: 'control flow', foreach: 'control flow', if: 'control flow',
  retry: 'control flow', return: 'control flow', switch: 'control flow', throw: 'control flow',
  try: 'control flow', while: 'control flow',
  as: 'expressions', await: 'expressions', div: 'expressions', false: 'expressions',
  is: 'expressions', like: 'expressions', mod: 'expressions', new: 'expressions', next: 'expressions',
  null: 'expressions', print: 'expressions', super: 'expressions', true: 'expressions',
  unchecked: 'expressions',
  changecompany: 'database', delete_from: 'database', flush: 'database',
  insert_recordset: 'database', select: 'database', setting: 'database', update_recordset: 'database',
  avg: 'aggregates', count: 'aggregates', maxof: 'aggregates', minof: 'aggregates', sum: 'aggregates',
  asc: 'select options', by: 'select options', crosscompany: 'select options', desc: 'select options',
  exists: 'select options', firstfast: 'select options', firstonly: 'select options',
  firstonly1: 'select options', firstonly10: 'select options', firstonly100: 'select options',
  firstonly1000: 'select options', forceliterals: 'select options', forcenestedloop: 'select options',
  forceplaceholders: 'select options', forceselectorder: 'select options', forupdate: 'select options',
  from: 'select options', generateonly: 'select options', group: 'select options',
  having: 'select options', hint: 'select options', index: 'select options', join: 'select options',
  nofetch: 'select options', notexists: 'select options', optimisticlock: 'select options',
  order: 'select options', outer: 'select options', pessimisticlock: 'select options',
  repeatableread: 'select options', reverse: 'select options', validtimestate: 'select options',
  where: 'select options',
  ttsabort: 'transactions', ttsbegin: 'transactions', ttscommit: 'transactions',
};
const RESERVED_GROUP_ORDER = [
  'types', 'control flow', 'declarations', 'expressions', 'database', 'aggregates',
  'select options', 'transactions', 'other',
];

function reservedWordCatalogRule(): string {
  const byGroup = new Map<string, string[]>();
  for (const word of XPP_KEYWORDS) {
    if (XPP_EXEMPTED_KEYWORDS.includes(word)) continue;
    const group = RESERVED_WORD_GROUPS[word] ?? 'other';
    const list = byGroup.get(group) ?? [];
    list.push(word);
    byGroup.set(group, list);
  }
  const groups = RESERVED_GROUP_ORDER
    .filter(g => byGroup.has(g))
    .map(g => `${g}: ${byGroup.get(g)!.sort().join(', ')}`);
  const count = XPP_KEYWORDS.length - XPP_EXEMPTED_KEYWORDS.length;
  return (
    `The complete set is ${count} words, read from the parser itself (xppc ${COMPILER_VERSION}) rather `
    + 'than from documentation. None of them can name a variable, a parameter or a loop variable. '
    + groups.join(' · ')
  );
}

export const KNOWLEDGE_BASE: KnowledgeEntry[] = [
  // ── Batch / SysOperation ────────────────────────────────────────────────
  {
    id: 'sysoperation',
    title: 'SysOperation Framework (replaces RunBase)',
    keywords: ['batch', 'sysoperation', 'runbase', 'batch job', 'dialog', 'contract', 'data contract', 'controller', 'service', 'srsreportruncontroller'],
    summary:
      'D365FO uses the SysOperation framework for batch-capable operations. ' +
      'RunBase still works but is legacy — new code should always use SysOperation. ' +
      'The framework separates concerns: DataContract (parameters), Service (logic), Controller (execution).',
    migration: {
      ax2012: 'class MyBatch extends RunBaseBatch { dialog(), run(), pack/unpack }',
      d365fo: 'DataContract + Service class + Controller',
    },
    rules: [
      'The two interfaces a data contract can implement, both read from ApplicationFoundation and both with exactly ONE method: SysOperationValidatable declares `public boolean validate()` and SysOperationInitializable declares `public void initialize()`. validate() returning false stops the operation before it runs and is where a contract refuses its own bad input; initialize() runs before the dialog is shown and is where defaults belong. Neither is a base class — implement them, do not extend them',
      'New batch jobs: ALWAYS use SysOperation (DataContract + Service + Controller)',
      'RunBase is legacy — only extend existing RunBase classes, never create new ones',
      'DataContract: decorate with [DataContractAttribute], parm methods with [DataMemberAttribute]',
      'Service: business logic class, no UI references',
      'Controller: extends SysOperationServiceController, sets caption, calls service',
      'For simple batch: controller.parmClassName / parmMethodName can point directly to a static method',
      'Menu items: type = Action, point to Controller class',
      'A QUERY PARAMETER (the batch job with a filter dialog) is not a plain DataMember: decorate the parm with BOTH [DataMemberAttribute(\'Query\')] and [AifQueryTypeAttribute(\'_packedQuery\', queryStr(MyAotQuery))] — the second names the AOT query whose ranges the dialog will render, and the first argument is the PARAMETER name with its underscore. Verified to compile',
      'The contract stores the query PACKED as a string. Unpack it in the service with new Query(SysOperationHelper::base64Decode(contract.parmQuery())), and pack one back with SysOperationHelper::base64Encode(query.pack()). SysOperationAutomaticUIBuilder renders the range dialog from it with no extra code',
      'Never store a Query OBJECT on the contract. The contract is serialised into the batch record, so anything that is not packable is lost between the dialog and the batch run — which looks like "my filter is ignored in batch, but works interactively"',
    ],
    examples: [
      {
        label: 'DataContract',
        code: `[DataContractAttribute]
class MyProcessContract
{
    TransDate   fromDate;
    TransDate   toDate;

    [DataMemberAttribute,
     SysOperationLabelAttribute(literalStr("@MyModel:FromDate")),
     SysOperationDisplayOrderAttribute('1')]
    public TransDate parmFromDate(TransDate _fromDate = fromDate)
    {
        fromDate = _fromDate;
        return fromDate;
    }

    [DataMemberAttribute,
     SysOperationLabelAttribute(literalStr("@MyModel:ToDate")),
     SysOperationDisplayOrderAttribute('2')]
    public TransDate parmToDate(TransDate _toDate = toDate)
    {
        toDate = _toDate;
        return toDate;
    }
}`,
      },
      {
        label: 'Service',
        code: `class MyProcessService
{
    /// <summary>
    /// Processes records within the specified date range.
    /// </summary>
    public void processRecords(MyProcessContract _contract)
    {
        TransDate fromDate = _contract.parmFromDate();
        TransDate toDate   = _contract.parmToDate();

        // Business logic here
    }
}`,
      },
      {
        label: 'Controller',
        code: `class MyProcessController extends SysOperationServiceController
{
    /// <summary>
    /// Constructs the controller for the batch operation.
    /// </summary>
    public static MyProcessController construct()
    {
        MyProcessController controller = new MyProcessController();
        controller.parmClassName(classStr(MyProcessService));
        controller.parmMethodName(methodStr(MyProcessService, processRecords));
        return controller;
    }

    public static void main(Args _args)
    {
        MyProcessController controller = MyProcessController::construct();
        controller.parmDialogCaption("@MyModel:ProcessRecords");
        controller.startOperation();
    }
}`,
      },
    ],
    related: ['sysoperation-ui-attributes', 'transactions', 'error-handling'],
  },

  // ── Transactions ────────────────────────────────────────────────────────
  {
    id: 'transactions',
    title: 'Transaction Handling (ttsbegin / ttscommit)',
    keywords: ['tts', 'ttsbegin', 'ttscommit', 'ttsabort', 'transaction', 'concurrency', 'occ', 'optimistic concurrency', 'update conflict'],
    summary:
      'X++ uses ttsbegin/ttscommit for transaction scoping. Transactions are nestable (reference-counted). ' +
      'OCC (Optimistic Concurrency Control) is the default — always handle UpdateConflict exceptions.',
    rules: [
      'appl.ttsLevel() is the idiom for asking whether you are already inside a transaction — 1,826 uses across 1,210 shipped files. It is what a method uses to decide whether to open its own ttsbegin or join the caller\'s, and it is also what the SysTest framework compares before and after a test to report an unbalanced transaction. Reading it is cheap; branching on it to SKIP a ttsbegin is the shape to avoid, because ttsbegin/ttscommit nest safely and the level is a diagnostic, not a control',
      'Uncheck:: has exactly TWO values in the whole install, and both are security escapes: Uncheck::TableSecurityPermission (138 uses, 90 files) and Uncheck::XDS (122, 59). There is no third. Both suspend a check the platform put there on purpose, so each use wants a comment saying which record set it is safe for and why',
      'flush appears 240 times across 160 files (both casings) and is not a transaction verb at all — it flushes a table CACHE. If a change is invisible after a commit, the cause is nearly always the record cache on a Found/FoundAndEmpty table, and flush is the answer; ttscommit is not',
      'ALWAYS pair ttsbegin with ttscommit — unbalanced calls cause runtime crash',
      'Inside an open transaction only TWO exceptions are catchable by a catch INSIDE the tts scope: Exception::UpdateConflict and the duplicate-key exception — and only when named EXPLICITLY; a bare catch-all inside tts does NOT catch them',
      'Every other exception thrown inside tts aborts the transaction and transfers control to the first catch OUTSIDE the tts block — an inner catch-all is dead code (runtime-verified on a UDE: a generic catch inside ttsbegin/ttscommit did not run, the outer catch did)',
      'The NotRecovered variants (UpdateConflictNotRecovered) and Timeout cannot be caught inside a transaction at all',
      'throw inside an open transaction implicitly aborts it before unwinding; finally blocks still run',
      'Recommended pattern: try/catch OUTSIDE the tts block, catch UpdateConflict, then retry with a counter',
      'Use forupdate keyword on select when modifying records',
      'Use pessimisticlock for high-concurrency scenarios (e.g. number sequences)',
      'NEVER call ttsabort() as normal flow — it\'s for unrecoverable situations only',
      'Set-based operations (update_recordset, insert_recordset) run inside implicit tts if not explicitly scoped',
      'Maximum retry count for OCC: typically 5 (use a counter variable)',
    ],
    examples: [
      {
        label: 'Correct OCC retry pattern',
        code: `int retryCount = 0;
const int maxRetries = 5;
boolean success = false;

while (!success && retryCount < maxRetries)
{
    try
    {
        ttsbegin;
        CustTable custTable;
        select forupdate custTable
            where custTable.AccountNum == '1001';
        custTable.CreditMax = 10000;
        custTable.update();
        ttscommit;
        success = true;
    }
    catch (Exception::UpdateConflict)
    {
        retryCount++;
        if (retryCount >= maxRetries)
        {
            throw Exception::UpdateConflictNotRecovered;
        }
        // retry — loop continues
    }
}`,
      },
      {
        label: 'WRONG — try/catch inside tts',
        code: `// ❌ NEVER DO THIS — transaction is already rolled back
ttsbegin;
try
{
    custTable.update();
}
catch
{
    // tts is already broken — this does NOT help
}
ttscommit; // ← will crash: tts level mismatch`,
      },
      {
        label: 'DuplicateKeyException — the other exception a tts catch may name',
        code: `public boolean insertGroup(CustGroup _custGroup)
{
    try
    {
        ttsbegin;
        _custGroup.insert();
        ttscommit;
    }
    catch (Exception::DuplicateKeyException)
    {
        // Only UpdateConflict and DuplicateKeyException may be named for a tts block;
        // the transaction is already aborted when control gets here
        return false;
    }

    return true;
}`,
      },
    ],
    related: ['set-based', 'error-handling'],
  },

  // ── Set-Based Operations ────────────────────────────────────────────────
  {
    id: 'set-based',
    title: 'Set-Based Operations (insert_recordset, update_recordset, delete_from)',
    keywords: ['set-based', 'insert_recordset', 'update_recordset', 'delete_from', 'recordinsertlist', 'bulk', 'performance', 'record by record'],
    summary:
      'Set-based operations execute in a single SQL statement instead of row-by-row. ' +
      'They are 10-100x faster for bulk operations. D365FO adds RecordInsertList for batch inserts.',
    migration: {
      ax2012: 'while select + insert/update/delete in a loop (record-by-record)',
      d365fo: 'insert_recordset / update_recordset / delete_from / RecordInsertList',
    },
    rules: [
      'The skip* family, censused across the install, and the ranking is the warning: skipDataMethods 1,347 uses in 632 files · skipEvents 829 in 408 · skipDatabaseLog 622 in 325 · skipDeleteActions 374 in 156 · skipAosValidation 280 in 157 · skipDeleteMethod 97 in 65 · skipTTSCheck 92 in 57. Every one of them turns off something the platform does for correctness, and they are per-BUFFER, not global — the flag lives on the record instance you call it on and does not follow the data',
      'skipDataMethods(true) and skipEvents(true) are NOT the same switch and the difference is exactly what breaks: skipDataMethods suppresses the table\'s OWN insert/update/delete overrides, while skipEvents suppresses the [DataEventHandler] subscriptions on them. Turning off the first leaves every subscriber still firing on a row the table never validated. If the goal is a genuinely silent bulk write, both are needed — and then nothing defaults a field or writes an audit row, which has to be a deliberate decision rather than a copied line',
      'QueryFetchMode has two values in shipped code: One2One 1,436 uses in 475 files and One2Many 36 in 18. One2One is the default reading and the one that makes a join return a flat row set; One2Many changes how a child data source is fetched and is rare enough that reaching for it wants a reason written down',
      'ALWAYS prefer set-based operations over while-select + DML loops',
      'insert_recordset: bulk insert from one table to another with field mapping',
      'update_recordset: bulk update with WHERE clause, no row-by-row fetch needed. It takes joins, but no group by or order by (compile error), and a setting may not use an aggregate of a joined buffer (setting F = t.Amount join sum(Amount) from t): that compiles and is the best-practice finding BPErrorAggregateFieldInUpdateRecordsetSetting from 10.0.50 on. Write the totals into a TempDB table with insert_recordset … group by, then join it',
      'delete_from: bulk delete with WHERE clause',
      'RecordInsertList: use when constructing records in code (not from another table)',
      'RecordInsertList.add() → insertDatabase() at the end — single round-trip',
      'Set-based operations do NOT silently skip the overrides: when the table overrides insert()/update()/delete() (or aosValidate*), the statement falls back to row-by-row and calls them — unless you call skipDataMethods(true) on the buffer first, and skipAosValidation(true) when an aosValidate* method is overridden. Call skipDataMethods, skipDatabaseLog, skipEvents etc. only when skipping that logic is safe',
      'The causes Learn lists and the flag that prevents each, set BEFORE the statement: database log skipDatabaseLog, alerts skipEvents, delete actions (delete_from) skipDeleteActions, overridden methods skipDataMethods. Two causes have none: date-effective (valid time state) tables and InMemory tables. If any cause is left the statement falls back and ignores every flag — see set-based-fallback. Shipped code also sets skipAosValidation(true), and skipBusinessEvents(true) where business events are in play',
      'BP rule: BPCheckNestedLoopinCode — NEVER nest while-select inside another while-select; use joins instead',
    ],
    examples: [
      {
        label: 'update_recordset',
        code: `update_recordset custTable
    setting CreditMax = 0
    where custTable.Blocked == CustVendorBlocked::All;`,
      },
      {
        label: 'insert_recordset',
        code: `insert_recordset tmpTable (AccountNum, CustGroup)
    select AccountNum, CustGroup
    from custTable
    where custTable.CustGroup == 'DOM';`,
      },
      {
        label: 'RecordInsertList',
        code: `RecordInsertList insertList = new RecordInsertList(tableNum(MyTmpTable));
MyTmpTable tmp;

while select custTable
    where custTable.CustGroup == 'DOM'
{
    tmp.clear();
    tmp.AccountNum = custTable.AccountNum;
    tmp.CustGroup  = custTable.CustGroup;
    insertList.add(tmp);
}

insertList.insertDatabase();`,
      },
    ],
    related: ['transactions', 'query-patterns'],
  },

  // ── Query Patterns ──────────────────────────────────────────────────────
  {
    id: 'query-patterns',
    title: 'Query Patterns & Select Statements',
    keywords: ['query', 'select', 'while select', 'join', 'exists join', 'notexists join', 'outer join', 'firstonly', 'firstfast', 'forceplaceholders', 'forceselectorder', 'index hint', 'crosscompany'],
    summary:
      'X++ select statements support joins, aggregates, and query hints. ' +
      'Use exists join for filtering, outer join for optional data, firstonly for single records.',
    rules: [
      'Use firstonly when you need exactly one record — avoids full table scan',
      'Use exists join (not inner join) when you only need to check existence from the joined table',
      'Use notexists join for "does not exist" conditions',
      'Avoid nested while-select loops — use joins in a single select instead',
      'NEVER call functions directly in WHERE conditions — assign to a variable first (performance + readability)',
      'crosscompany keyword: use for cross-company queries, pass container of companies',
      'forceplaceholders: use in batch operations to get parameterized SQL plans',
      'forceselectorder: use only when you know the optimizer picks a wrong plan',
      'index hint: last resort — prefer letting the optimizer choose',
      'SysQuery class: use for building dynamic query objects (QueryBuildRange, QueryBuildDataSource)',
      'QueryRun: use for executing query objects, supports prompt() for user dialog',
    ],
    examples: [
      {
        label: 'exists join',
        code: `CustTable custTable;
CustTrans custTrans;
// ✅ Assign to variable before WHERE — never call functions directly in WHERE conditions
TransDate cutoffDate = DateTimeUtil::getSystemDate(DateTimeUtil::getUserPreferredTimeZone()) - 30;

while select AccountNum, Party from custTable
    exists join custTrans
        where custTrans.AccountNum == custTable.AccountNum
           && custTrans.TransDate  >= cutoffDate
{
    // CustTable has no Name field: the name is in DirPartyTable, name() reads it through Party
    info(strFmt('%1 - %2', custTable.AccountNum, custTable.name()));
}`,
      },
      {
        label: 'SysQuery dynamic range',
        code: `Query query = new Query(queryStr(CustTable));
QueryBuildDataSource qbds = query.dataSourceTable(tableNum(CustTable));
SysQuery::findOrCreateRange(qbds, fieldNum(CustTable, CustGroup)).value('DOM');
QueryRun qr = new QueryRun(query);

while (qr.next())
{
    CustTable custTable = qr.get(tableNum(CustTable));
    // process record
}`,
      },
    ],
    related: ['set-based', 'performance'],
  },

  // ── Chain of Command ────────────────────────────────────────────────────
  {
    id: 'coc',
    title: 'Chain of Command (CoC) Extensions',
    keywords: ['coc', 'chain of command', 'extension', 'extensionof', 'next', 'wrapping', 'overlay', 'overlayer', 'overlayering'],
    summary:
      'CoC replaces overlayering (which is completely blocked in D365FO). ' +
      'Extension classes wrap methods by calling next to invoke the original + other extensions.',
    migration: {
      ax2012: 'Overlayering: modify the original class/method directly in the same layer',
      d365fo: 'CoC: [ExtensionOf(classStr(Original))] final class Original_Extension { method() { next method(); } }',
    },
    rules: [
      'Extension class MUST be [ExtensionOf(classStr/tableStr/formStr(Target))]',
      'Extension class MUST be final (or static, when it holds only static methods)',
      `Method signature MUST match the original exactly (use ${READ_METHOD_OPTIONS})`,
      'The target may INHERIT the method rather than declare it — that compiles, and the signature is then validated against the declaring base class. See class-inheritance',
      'ALWAYS call next <methodName>() — skipping it breaks the chain for other extensions',
      'Cannot access private members of the original class',
      'Can wrap public and protected methods — instance AND static (a static wrapper must repeat the "static" modifier); cannot wrap private methods or constructors. Forms cannot have static-method CoC',
      'For fire-and-forget scenarios, where the result of the method is not changed, use [PostHandlerFor] / [PreHandlerFor] event handlers instead',
      'For the strict wrapper non-negotiables (default parameters, next placement, [Wrappable]/[Hookable]) see the coc-authoring topic',
      'Naming: <TargetClass>_<YourModel>_Extension (e.g. SalesTable_ContosoExt_Extension)',
      'Form CoC: [ExtensionOf(formStr(CustTable))] — wraps form methods like init(), run()',
      'Form datasource CoC: wrap datasource methods like init(), validateWrite()',
      'next may sit inside try/catch/finally (PU21+) — still exactly once, still unconditional',
      'Tables/data entities: system methods (insert, update, validateWrite, …) can be wrapped even when the target never declared them (PU22+) — wrap the implicit method directly',
    ],
    examples: [
      {
        label: 'Table method CoC',
        code: `[ExtensionOf(tableStr(CustTable))]
final class CustTable_MyModel_Extension
{
    /// <summary>
    /// Adds custom validation for credit limit.
    /// </summary>
    public boolean validateWrite()
    {
        boolean ret = next validateWrite();

        if (ret && this.CreditMax > 1000000)
        {
            ret = checkFailed("@MyModel:CreditLimitExceeded");
        }

        return ret;
    }
}`,
      },
      {
        label: 'Class method CoC',
        code: `[ExtensionOf(classStr(SalesFormLetter))]
final class SalesFormLetter_MyModel_Extension
{
    /// <summary>
    /// Extends the posting run with custom dimension validation.
    /// </summary>
    public void run()
    {
        // Pre-processing
        this.myValidateDimensions();

        next run();

        // Post-processing
        this.myUpdateCustomStatus();
    }
}`,
      },
    ],
    related: ['event-handlers', 'form-patterns', 'coc-authoring', 'class-inheritance'],
  },

  // ── Event Handlers ──────────────────────────────────────────────────────
  {
    id: 'event-handlers',
    title: 'Event Handlers & Delegates',
    keywords: ['event', 'handler', 'delegate', 'dataeventhandler', 'subscribesto', 'prehandlerfor', 'posthandlerfor', 'on inserting', 'on inserted', 'on validating', 'on validated'],
    summary:
      'Event handlers subscribe to table data events, class delegates, or pre/post method events. ' +
      'Use for table and form events, for delegates, and when you need fire-and-forget. A private method can be neither wrapped nor hooked unless its owner marked it [Hookable(true)].',
    rules: [
      'Table data events: use [DataEventHandler(tableStr(X), DataEventType::Inserted)]',
      'Data event types: Inserting, Inserted, Updating, Updated, Deleting, Deleted, ValidatedWrite, ValidatedDelete, ValidatingWrite, ValidatingDelete, etc.',
      'Custom delegates: use [SubscribesTo(classStr(X), delegateStr(X, myDelegate))]',
      'Pre/Post: use [PreHandlerFor(classStr(X), methodStr(X, myMethod))] or PostHandlerFor',
      'Write handlers bound by attribute as public static void. The compiler rejects a private or protected one, a non-static one, and a return type other than void on a data event or a delegate (xppc-verified).'
        + ' A handler added at run time with += eventhandler(this.myHandler) may be an INSTANCE method (xppc-verified)',
      'DataEventHandler signature: public static void handler(Common _sender, DataEventArgs _e), with exactly these two types: CustTable _sender or ValidateEventArgs _e in the header does not compile. Narrow inside: CustTable custTable = _sender as CustTable',
      'Validating events: ValidateEventArgs args = _e as ValidateEventArgs; then args.parmValidateResult(false) to fail. The method is on ValidateEventArgs, not on the declared _e',
      'NEVER use SubscribesTo + delegateStr for standard table data events — use DataEventHandler',
      'REUSE BEFORE CREATING: call extension_info(mode="events") first — if a handler class for the target already exists in the custom model, add the new handler method there instead of creating a parallel class',
      'Both _EH and _EventHandler handler-class naming styles exist — follow the style already used in the model; never introduce a feature-named handler class (<Form>_<Feature>_EH) unless the user explicitly asks for a separate class',
      'Declare a delegate on the OWNING class: delegate void myThresholdCrossed(int _newValue) { } — void return, EMPTY body; raise it by simply calling this.myThresholdCrossed(x)',
      'A delegate that asks for a value takes an EventHandlerResult as its last parameter: create it with newSingleResponse() (a second answer throws), raise the delegate, read result() only when hasResult(). The subscriber answers with _result.result(value). For yes/no use EventHandlerAcceptResult or EventHandlerRejectResult',
      'Runtime subscription: instance.myDelegate += eventhandler(this.onSomething) or += eventhandler(MyObserver::onSomethingStatic); -= unsubscribes',
      'Attribute-subscribed handlers have NO guaranteed firing order — never encode ordering assumptions across handlers',
    ],
    examples: [
      {
        label: 'Table data event handler',
        code: `class CustTableEventHandler
{
    [DataEventHandler(tableStr(CustTable), DataEventType::Inserting)]
    public static void onInserting(Common _sender, DataEventArgs _e)
    {
        CustTable custTable = _sender as CustTable;
        // Set default values before insert
        if (!custTable.CreditMax)
        {
            custTable.CreditMax = 5000;
        }
    }

    [DataEventHandler(tableStr(CustTable), DataEventType::ValidatingWrite)]
    public static void onValidatingWrite(Common _sender, DataEventArgs _e)
    {
        ValidateEventArgs validateArgs = _e as ValidateEventArgs;
        CustTable custTable = _sender as CustTable;

        if (custTable.CreditMax > 1000000)
        {
            validateArgs.parmValidateResult(
                checkFailed("@MyModel:CreditLimitExceeded"));
        }
    }
}`,
      },
      {
        label: 'Delegate that returns a value, and its subscriber',
        code: `class ContosoRentCalculator
{
    static delegate void resolveDiscount(CustGroupId _custGroupId, EventHandlerResult _result)
    {
    }

    public static Percent discount(CustGroupId _custGroupId)
    {
        EventHandlerResult result = EventHandlerResult::newSingleResponse();
        ContosoRentCalculator::resolveDiscount(_custGroupId, result);
        return result.hasResult() ? result.result() : 0;
    }
}

class ContosoRentCalculator_EventHandler
{
    [SubscribesTo(classStr(ContosoRentCalculator), staticDelegateStr(ContosoRentCalculator, resolveDiscount))]
    public static void ContosoRentCalculator_resolveDiscount(CustGroupId _custGroupId, EventHandlerResult _result)
    {
        if (_custGroupId == '10')
        {
            _result.result(5.0);
        }
    }
}`,
      },
    ],
    related: ['coc'],
  },

  // ── Data Entities ───────────────────────────────────────────────────────
  {
    id: 'data-entities',
    title: 'Data Entities & OData',
    keywords: ['data entity', 'odata', 'integration', 'import', 'export', 'dmf', 'data management', 'aif', 'composite entity', 'staging'],
    summary:
      'Data entities replace AIF document services. They provide a single contract for import/export/OData. ' +
      'Entity = virtual table backed by one or more real tables with field mappings.',
    migration: {
      ax2012: 'AIF Document Services (AxdSalesOrder), custom services',
      d365fo: 'Data entities + OData endpoints + Data Management Framework (DMF)',
    },
    rules: [
      'Data entity = view + insert/update/delete logic mapped to underlying tables',
      'Primary data source: the "root" table (e.g. CustTable for CustCustomerV3Entity)',
      'IsPublic = Yes: exposes as OData endpoint at /data/EntityNamePlural',
      'Staging table: auto-generated for DMF import/export — name is <Entity>Staging',
      'Entity category: Document (header+lines), Master (single table), Reference, Transaction, Parameters, Configuration',
      'Use AutoIdentification field group for natural key (maps to AlternateKey)',
      'Mapping: entity fields map to data source fields — handle computed/unmapped columns via virtual fields + postLoad/mapEntityToDataSource',
      'Composite entity: wraps multiple entities for header+lines import (e.g. SalesOrderHeaderV2Entity + SalesOrderLineV2Entity)',
      'NEVER create AIF document services in D365FO — always use data entities',
      'To surface a NEW table-extension field over OData on a STANDARD entity: extend the entity (objectType "data-entity-extension", named <BaseEntity>.<Prefix>Extension) — never copy the entity',
      'A data entity extension adds properties.fields = [{ name, dataField, dataSource }] — one AxDataEntityViewMappedField per exposed column',
      'dataSource must be the ENTITY data-source name, not the table name — read it off the base entity with extension_info/get_object_info first; a wrong value is a hard compile error, not a runtime one',
      'Also pass properties.fieldGroupExtensions = [{ name: "AutoReport", fields: [...] }] — shipped extensions append the new field to an existing group, otherwise it is exposed but never shown',
      'Entity-level properties on an extension go through properties.propertyModifications = [{ name, value }] — an extension owns no properties directly',
      'A data entity (extension) with no matching AxSecurityPrivilege raises the BP ERROR DataEntitySecurityPrivilegeCheck — create the privilege alongside it',
    ],
    related: ['query-patterns', 'data-entity-import-traps', 'data-entity-methods'],
  },

  // ── Data entity import traps (#1285) ────────────────────────────────────
  {
    id: 'data-entity-import-traps',
    title: 'Data entity and table traps that only show at DMF / OData import',
    keywords: ['import trap', 'savedatasources', 'the record already exists', 'record already exists',
      'findentitydatasource', 'insertentitydatasource', 'duplicate child table', 'discriminator',
      'allowduplicates', 'lookup index', 'unique index', 'alternate key', 'set-based entity',
      'entity sync', 'staging alternate key', 'executionid', 'definitiongroup', 'userelations',
      'dmf', 'odata', 'import completed'],
    summary:
      'Five metadata shapes that build clean, pass BP and fail only when data is imported through DMF or '
      + 'OData, usually with a misleading "The record already exists" or a silent partial write. Each is '
      + 'visible in the XML. validate_code reports the first and the staging half of the third as warnings '
      + '(ENT001, XML011, XML012); the rest are judgement calls a tool cannot decide, so they live here.',
    rules: [
      'CHILD DATA SOURCE WITHOUT A RELATION (validate_code ENT001): a child data source of an entity view with '
        + 'UseRelations = Yes and an empty Relations list gives the compiler no static path to the parent, and '
        + 'the generated saveDataSources() can leave the child out. The import reports Completed and writes only '
        + 'the root. Give the child an explicit data source relation to its parent, then import one row and check '
        + 'the child table. Some shipped entities have this shape and import correctly, so ENT001 is a warning',
      'SEVERAL COPIES OF ONE CHILD TABLE, EACH NARROWED BY A RANGE ON A DISCRIMINATOR FIELD: a range filters '
        + 'READS only. On write every copy resolves to the same child row, so the second copy fails with "The '
        + 'record already exists", even into an empty table. Override findEntityDataSource and '
        + 'insertEntityDataSource on the entity, switch on _dataSourceCtx.name() and set the discriminator '
        + '(or look the row up with it) before the write; get_knowledge("data-entity-methods") has the '
        + 'signatures. Nothing can detect this statically: two copies of a table with ranges are also the '
        + 'correct shape for a read-only entity',
      'STAGING TABLE ALTERNATE KEY (validate_code XML011 on the staging table, XML012 on the entity): the alternate key of a staging '
        + 'table must be DefinitionGroup, ExecutionId and then the entity key fields. A key of ExecutionId alone '
        + 'allows one staging row per execution, and every row after the first fails with "The record already '
        + 'exists" with no duplicates in the source. A key that stops after DefinitionGroup and ExecutionId is '
        + 'only right for a single-row (parameter) entity. XML012 reads the staging table the entity names and '
        + 'warns when no alternate key there holds every entity key field',
      'CHANGED ALTERNATE KEY ON A TABLE BEHIND A SET-BASED ENTITY: the entity sync is built against the '
        + 'alternate key that existed when the entity was generated. Add, remove or reorder fields of that '
        + 'key (or move the AlternateKey flag to another index) and the sync breaks after deployment, not at '
        + 'build. Treat the alternate key of a table that a data entity reads as part of the entity contract: '
        + 'find the entities that use the table first (find_references), then regenerate and re-sync them with '
        + 'the table change in the same deployment',
      'LOOKUP INDEX WITHOUT <AllowDuplicates>Yes</AllowDuplicates>: AllowDuplicates defaults to No, so an index '
        + 'written without the element is a UNIQUE index in SQL. An index that exists only to speed a lookup '
        + 'then fails with "The record already exists" on the second row with the same values, on an empty '
        + 'table. The element is easy to miss because its absence reads as "nothing set". It is deliberately '
        + 'not a validate_code rule: in the shipped AOT 14,451 of 24,455 table indexes carry no '
        + 'AllowDuplicates element and almost all are intended unique indexes, and "lookup" is a purpose, not '
        + 'something the XML states. State the purpose when you write an index: unique means no element (or No), '
        + 'a plain lookup means AllowDuplicates Yes',
      'None of the five is caught by the build or by run_bp_check. After writing or changing an entity or the '
        + 'tables behind it, an import of two or three rows (two rows with the same parent, to hit the duplicate '
        + 'cases) is the only test that proves it',
    ],
    related: ['data-entities', 'data-entity-methods'],
  },

  // ── Temp Tables ─────────────────────────────────────────────────────────
  {
    id: 'temp-tables',
    title: 'Temporary Tables (TempDB vs InMemory)',
    keywords: ['temp', 'temporary', 'tempdb', 'inmemory', 'tmp', 'report', 'ssrs'],
    summary:
      'D365FO has two types of temp tables: TempDB (SQL Server tempdb) and InMemory (held in memory on the AOS, spilling to a file). ' +
      'TempDB is almost always preferred. InMemory is legacy from AX 2009.',
    migration: {
      ax2012: 'Table property Temporary=Yes → InMemory temp table',
      d365fo: 'TableType=TempDB (preferred) or TableType=InMemory (legacy)',
    },
    rules: [
      'TempDB: stored in SQL Server tempdb — supports efficient joins and set-based operations',
      'InMemory: held by the AOS (all X++ runs on the server in D365FO — there is no client tier to place it on) — joins with database tables and set-based statements on it are SLOW',
      'SSRS reports: ALWAYS use TempDB for report temp tables (SRSTmpTable pattern)',
      'TempDB tables: scoped to the session/method — automatically dropped when no longer referenced',
      'TempDB runs insert_recordset, update_recordset, delete_from as real set-based SQL. InMemory accepts the same statements but they fall back to row-by-row (Learn: xpp-data-perf) — fine for small sets, never for volume',
      'To share one temp table\'s data with another buffer or method: pass the buffer itself, or use setTmpData() (InMemory) / linkPhysicalTableInstance() (TempDB) — not a container round-trip',
      'TableType is NOT the same as TableGroup — TableType=TempDB, TableGroup=Main/Transaction/etc.',
      'Default TableType is RegularTable (permanent) — omit from XML for regular tables',
    ],
    examples: [
      {
        label: 'TempDB table for SSRS report',
        code: `// Table definition: TableType = TempDB, TableGroup = Main
// Fields: ItemId (EDT: ItemId), ItemName (EDT: ItemName), Qty (EDT: Qty)

// In the DP class:
[SrsReportParameterAttribute(classStr(MyReportContract))]
class MyReportDP extends SrsReportDataProviderBase
{
    MyReportTmp tmpTable;

    [SRSReportDataSetAttribute(tableStr(MyReportTmp))]
    public MyReportTmp getMyReportTmp()
    {
        select tmpTable;
        return tmpTable;
    }

    public void processReport()
    {
        MyReportContract contract = this.parmDataContract() as MyReportContract;
        this.populateTmpTable(contract);
    }
}`,
      },
    ],
    related: ['sysoperation', 'set-based'],
  },

  // ── Error Handling ──────────────────────────────────────────────────────
  {
    id: 'error-handling',
    title: 'Error Handling Patterns',
    keywords: ['error', 'exception', 'try', 'catch', 'throw', 'info', 'warning', 'checkfailed', 'infolog', 'global', 'clrcreatedexception'],
    summary:
      'X++ uses a structured exception model with mandatory labels for all user-facing messages.',
    rules: [
      'The retryable exception set, censused over the 66,754 shipped classes: Exception::UpdateConflict 2,958 uses in 1,208 files · Exception::Deadlock 2,146 in 1,282 · Exception::UpdateConflictNotRecovered 1,432 in 1,018 · Exception::DuplicateKeyExceptionNotRecovered 175 in 132. The pairing matters: catch UpdateConflict to RETRY and UpdateConflictNotRecovered to give up — 1,018 of the 1,208 files that catch the first also catch the second, because a retry loop that omits it spins until the retry count runs out and then reports the wrong error',
      'Deadlock and UpdateConflict are both retryable and they are NOT the same event: a deadlock is the database choosing a victim, an update conflict is optimistic concurrency noticing someone else wrote first. Retry both, but only the second is worth logging as a hint that the transaction is holding rows too long',
      'The `using (…)` statement is ordinary X++ and heavily used — 7,030 occurrences across 2,700 files — for anything implementing System.IDisposable, which in practice means CLR streams, readers and the test framework\'s own scopes. Both `using (` and `using(` appear; the spacing is style',
      'ALWAYS use label references in info(), warning(), error() — never hardcoded strings (BPErrorLabelIsText)',
      'checkFailed(): posts error to infolog AND returns false — use in validateWrite/validateField',
      'Return pattern: one block per check — if (!condition) { ret = checkFailed("@Label:Message"); } — so every failing check posts its own message. Do NOT write ret = ret && checkFailed(…): && short-circuits, so once ret is false the later checks never run and never post their message. Do NOT write ret = ret && cond ? true : checkFailed(…) either: ?: binds looser than &&, so it parses as (ret && cond) ? … and posts THIS message whenever an EARLIER check failed',
      'Exception enum values include: Error, Warning, Info, Deadlock, DuplicateKeyException, UpdateConflict (+ NotRecovered variants of both), CLRError, Numeric, Internal, Break, Timeout, Sequence',
      'Catch specific exceptions — avoid bare catch without type',
      'retry (valid only inside catch) jumps back to the START of the try block and discards infolog messages logged since try entry (runtime-verified on a UDE) — ALWAYS guard it with a counter or changed state; an unguarded retry on a deterministic error loops forever',
      'finally runs on every path — normal exit, caught, uncaught propagation',
      'CLR interop: catch(Exception::CLRError) then use CLRInterop::getLastException() for details',
      'Global::error() = same as error() — both post to infolog',
      'NEVER swallow exceptions silently — at minimum log them',
      'Transient database connection errors have a standard retry: catch (Exception::TransientSqlConnectionError) { if (SysTransientSqlConnectionErrorHandler::retryTransientSqlConnectionError()) { retry; } throw; } — the helper counts the attempts and waits 5 seconds, then longer, up to a minute (188 calls in 126 shipped files). Use it in batch and long-running code that is safe to run again',
      'After catching UpdateConflict: retry or throw UpdateConflictNotRecovered',
    ],
    examples: [
      {
        label: 'validateWrite pattern',
        code: `public boolean validateWrite()
{
    boolean ret = super();

    if (!this.AccountNum)
    {
        ret = checkFailed("@MyModel:AccountNumRequired");
    }

    if (this.CreditMax < 0)
    {
        ret = checkFailed("@MyModel:CreditMaxNegative");
    }

    return ret;
}`,
      },
    ],
    related: ['transactions', 'labels'],
  },

  // ── Labels ──────────────────────────────────────────────────────────────
  {
    id: 'labels',
    title: 'Labels & Localization',
    keywords: ['label', 'localization', 'translation', 'literalstr', 'strfmt', 'bperrorlabelistext', 'hardcoded'],
    summary:
      'Every user-visible string MUST be a label. D365FO enforces this via BP rule BPErrorLabelIsText.',
    rules: [
      'Resolving a label AT RUNTIME goes through SysLabel, and the census of 76,196 shipped files says which call: SysLabel::labelId2String(LabelId, LanguageId = LanguageTable::defaultLanguage()) 700 uses across 246 files, then labelId2String2 214 (the same thing typed LabelType rather than LabelId), isLabelId 44, expandLabel 20, getLabelInstance 4, resolveLabels 3, labelIds2Strings 1. Everything else on the class is effectively unused',
      'The language argument is the whole point and it DEFAULTS to the system language, not the user one. A message resolved without passing a language reads correctly for the developer and in the wrong language for the user — pass the recipient language explicitly whenever the text leaves the current session (a printed document, an e-mail, a queued notification)',
      'SysLabel::isLabelId(str) is the guard for text that MIGHT be a label id, and it is what separates \'@Sys12345\' from a caption someone typed. SysLabel::expandLabel(str) goes further and resolves labels embedded inside a longer string. Neither throws on plain text, so they are safe to call on user input',
      'SysLabel extends Label, and Label itself is KERNEL — a member-oracle lookup answers NOT FOUND, which means kernel-implemented rather than missing',
      'ALL user-facing text must use labels: @ModelName:LabelId',
      'BP check BPErrorLabelIsText fires on any hardcoded string in info/warning/error/dialog',
      'Label ID naming: describe the MEANING, no model prefix (e.g. CustomerName, not ContosoExtCustomerName)',
      'Label file: the prefix comes from the file name (e.g. @ContosoExt:CustomerName)',
      'Use strFmt() for parameterized messages: strFmt("@MyModel:ItemNotFound", itemId)',
      'Use literalStr() when BP complains about strFmt argument not being a label — wraps non-label string safely',
      'labels(action="search") before labels(action="create") — avoid duplicates',
      'Provide translations for all required languages in labels(action="create")',
    ],
    related: ['error-handling'],
  },

  // ── Deprecated APIs ─────────────────────────────────────────────────────
  {
    id: 'deprecated',
    title: 'Deprecated APIs & Replacements',
    keywords: ['deprecated', 'obsolete', 'sysobsolete', 'today', 'curext', 'infolog', 'fieldnum', 'aif'],
    summary:
      'D365FO deprecates many AX2012 APIs. Using deprecated APIs triggers BP warnings/errors.',
    rules: [
      'today() → DateTimeUtil::getToday(DateTimeUtil::getUserPreferredTimeZone()) — BPUpgradeCodeToday; NEVER use today() in new code (same replacement the bp-rules topic mandates)',
      'NEVER call today() or any function directly in a WHERE condition — assign to a variable first',
      'AIF services → Data entities + OData',
      'RunBase → SysOperation framework (RunBase still compiles; it is legacy, not [SysObsolete])',
      'You will still have to READ RunBase, because the platform is full of it and a CoC wrapper has to match its lifecycle exactly: dialog() builds it (addFieldValue returns the DialogField you keep), getFromDialog() reads the fields back, validate(Object _calledFrom = null) checks them, run() does the work, and pack()/unpack() carry the state across the batch boundary',
      'Three members the lifecycle list above does NOT contain and a new RunBase still needs: `protected boolean canRunInNewSession()`, whose base implementation is throw error(Error::missingOverride(funcName())) — omitting it compiles clean and then fails at run time, and xppbp raises BPUpgradeCodeRunBaseMissingMethod for it; `static ClassDescription description()` for the dialog and batch caption; and `static void main(Args _args)` as the entry point a menu item calls',
      'RunBase state travels as a packed CONTAINER, and the shape is a convention the class must keep: #define.CurrentVersion(n) plus #localmacro.CurrentList listing the fields, then pack() returns [#CurrentVersion, #CurrentList] and unpack() switches on conPeek(_packed, 1) and assigns [version, #CurrentList]. ADD A FIELD AND YOU MUST BUMP #CurrentVersion — otherwise unpack reads an old container into the new list and the job runs with silently wrong parameters',
      'Bumping the version is only half of it: KEEP the old list as #localmacro.CurrentList<n> and give it its own `case <n>:` in the unpack switch. Batch jobs already saved carry the OLD container, so a switch that only knows the new version falls to `default: return false` and every scheduled job stops running — silently dead instead of silently wrong. The shipped convention is on InventCountCreate',
      'Wrapping pack()/unpack() from an [ExtensionOf] class cannot use the macros (they are private to the class), so extend the container instead: next pack() then conIns/conPoke your own values at a fixed position, and mirror it in unpack. Adding a field to someone else\'s RunBase state is the one place where a version bump is not yours to make — prefer a SysOperation of your own',
      'Do not port a RunBase class to SysOperation just to modernise it: the batch records already saved carry the packed RunBase container, and they cannot be deserialised into a contract',
      'systemDateGet() → see the datetime-timezones topic — BPUpgradeCodeSystemDate',
      'SysEntryPointAttribute → remove it, on custom service operations and on SysOperation service methods alike: xppc warns "This attribute is deprecated in AX7" and xppbp raises BPUpgradeCodeSysEntryPointAttribute. Access comes from the privilege on the menu item or the service operation',
      '[SysObsolete] attribute: ALWAYS read the message — it names the replacement',
      'When a method read with include:"source" carries [SysObsolete], do NOT call it — use the stated replacement',
      // Everything below is a deprecation an agent is likely to "remember" but that
      // is not real. Listing them here — rather than silently omitting them — is the
      // only way a keyword search for "curext"/"infolog" lands on the correction
      // instead of on a confident wrong answer from the model's priors.
      'NOT DEPRECATED — curExt(): returns the current company DataAreaId (str) and is fully supported. Use it instead of hardcoding a company; see the multi-company topic for the alternatives. It is NOT replaced by Ledger::primaryForLegalEntity — that returns a LedgerRecId, a different type answering a different question, and the "replacement" formerly listed here called curExt() itself.',
      'NOT DEPRECATED — display/edit methods on forms and tables: fully supported. Computed columns and virtual fields are the replacement for display methods on DATA ENTITIES and VIEWS only, where display methods are not supported at all.',
      'NOT DEPRECATED — Infolog.add(): a live kernel API. info()/warning()/error() are convenience wrappers over it; preferring them is a readability choice, not a migration requirement.',
      'NOT DEPRECATED — fieldNum(): an intrinsic function, not a macro, and X++ identifiers are case-insensitive so fieldnum and fieldNum are the same token. There is nothing to migrate.',
    ],
    related: ['labels', 'data-entities', 'sysoperation', 'multi-company', 'custom-services'],
  },

  // ── Enums & Extensible Enums ────────────────────────────────────────────
  // Documented because the XML rules below are ENFORCED by the create path
  // (createD365File.ts generateAxEnumXml) but were previously taught nowhere:
  // an agent could only discover them by shipping an enum that xppc rejects.
  {
    id: 'extensible-enums',
    title: 'Enums & Extensible Enums (IsExtensible / UseEnumValue)',
    keywords: ['enum', 'extensible enum', 'isextensible', 'useenumvalue', 'enum value', 'axenum', 'enum extension', 'axenumextension', 'enumvalues', '255'],
    summary:
      'IsExtensible=true REQUIRES UseEnumValue=No — that combination is the only one xppc rejects. Explicit <Value> elements are legal either way, and a member WITHOUT one is 0, not the next ordinal. ' +
      'Other models add values through an enum extension, never by editing the base enum.',
    rules: [
      'IsExtensible=true REQUIRES <UseEnumValue>No</UseEnumValue>. xppc rejects the alternative with: "UseEnumValue property must be set to \'No\' when the IsExtensible property is \'True\'"',
      'An <AxEnumValue> with NO <Value> child is 0 — not "the next ordinal". An enum written without them stores 0 for EVERY member. With UseEnumValue=Yes (or absent) a full build refuses it: "Duplicate value \'0\' detected". With UseEnumValue=No it compiles with 0 errors, and a closed enum\'s members are then all 0 at run time, while database synchronization numbers those of an extensible enum apart, so you get numbers nobody chose. Give every member after the first its number',
      'UseEnumValue=No does NOT forbid <Value>. Verified twice: an xppc probe compiled IsExtensible=true + UseEnumValue=No + non-positional values clean, and 2,042 of the 2,130 shipped extensible enums carry explicit <Value> elements (AtlIntercompanyOrderType pins PurchaseOrder=2, SalesOrder=1). Only the UseEnumValue=Yes + IsExtensible pairing is an error',
      'Of the 8,055 shipped multi-member AxEnum files, seven omit <Value> everywhere and all seven are extensible — the all-zero shape is what you get by accident, never by design',
      'AxEnum element order is fixed: Name → ConfigurationKey → Label → UseEnumValue → EnumValues → IsExtensible. IsExtensible comes AFTER EnumValues and its value is lowercase true/false (not Yes/No)',
      'The <AxEnum> root needs xmlns:i="http://www.w3.org/2001/XMLSchema-instance" — a missing namespace makes the element unloadable in Visual Studio',
      'Value 255 is RESERVED: xppc refuses it with "Value \'255\' is reserved and cannot be used". Number past it (254, then 256). The limit of 251 elements (values 0–250) in Learn xpp-data-primitive is not enforced: enums with 300 values compile, extensible or not (xppc 7.0.8358.21)',
      'Do NOT pass raw xmlContent for an extensible enum. The C# metadata bridge does not write UseEnumValue=No, so d365fo_file(operation="create") deliberately routes every enum carrying values through the TypeScript XML generator instead',
      'NEVER add values to another model\'s enum by editing it — create an enum extension named <BaseEnum>.<Suffix> (AxEnumExtension) whose <EnumValues> lists ONLY the new values',
      'An enum can only be extended if the base declares IsExtensible=true. If it does not, you cannot add values — that is a design decision by the owning model, not a tooling limit',
      'Because extension-added values get their integer assigned at deployment time, NEVER persist, serialise, or compare the underlying int of an extensible enum — use the symbolic name (enum2Symbol / symbol2Enum) or the enum literal',
      'Extensible enums are the standard keying mechanism for SysExtension-based strategy resolution — see the sysextension topic',
    ],
    examples: [
      {
        label: 'Extensible base enum — correct AxEnum XML',
        code: `<?xml version="1.0" encoding="utf-8"?>
<AxEnum xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
\t<Name>MyVehicleCategory</Name>
\t<Label>@MyModel:VehicleCategory</Label>
\t<!-- ✅ REQUIRED when IsExtensible is true -->
\t<UseEnumValue>No</UseEnumValue>
\t<EnumValues>
\t\t<AxEnumValue>
\t\t\t<Name>Compact</Name>
\t\t\t<Label>@MyModel:Compact</Label>
\t\t\t<!-- ✅ no <Value>: this member IS 0, the serialiser's omitted default -->
\t\t</AxEnumValue>
\t\t<AxEnumValue>
\t\t\t<Name>Midsize</Name>
\t\t\t<Label>@MyModel:Midsize</Label>
\t\t\t<!-- ✅ every member after the 0 spells its number out. Leaving it off
\t\t\t     would make Midsize 0 as well — and nothing would report it -->
\t\t\t<Value>1</Value>
\t\t</AxEnumValue>
\t</EnumValues>
\t<!-- ✅ AFTER EnumValues, lowercase true -->
\t<IsExtensible>true</IsExtensible>
</AxEnum>`,
      },
      {
        label: 'Adding values from another model — enum extension',
        code: `<?xml version="1.0" encoding="utf-8"?>
<AxEnumExtension xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
\t<Name>MyVehicleCategory.MyPrefix</Name>
\t<EnumValues>
\t\t<AxEnumValue>
\t\t\t<Name>MyPrefixElectric</Name>
\t\t\t<Label>@MyModel:Electric</Label>
\t\t</AxEnumValue>
\t</EnumValues>
\t<PropertyModifications />
\t<ValueModifications />
</AxEnumExtension>`,
      },
      {
        label: 'Consuming an extensible enum safely in X++',
        code: `MyVehicleCategory category = myVehicle.Category;

// ✅ Switch on the symbolic literal — resilient to extension values
switch (category)
{
    case MyVehicleCategory::Compact:
        break;
    default:
        // Extension-added values land here. ALWAYS have a default.
        break;
}

// ✅ Persist/transport the symbol, never the ordinal
// NB: two arguments because the symbol functions need the enum id. The
//     LABEL function does not — enum2Str(category), one argument. The two
//     are not interchangeable in either respect; see enum-conversions.
str symbol = enum2Symbol(enumNum(MyVehicleCategory), any2Int(category));

// ❌ WRONG — the ordinal of an extension value is assigned at deployment
//    time and differs per environment
// if (any2Int(category) == 3) { … }`,
      },
    ],
    related: ['sysextension', 'labels', 'feature-management', 'enum-conversions'],
  },

  // ── Enum ↔ text conversions ─────────────────────────────────────────────
  // Documented because the base used to teach these ONLY as a by-product of the
  // extensible-enum topic above, whose single conversion example is the
  // 2-argument enum2Symbol. Asked point-blank for "enum2str … convert enum value
  // to label text", the base answered with that topic and no mention of enum2Str
  // at all; the caller generalised the shape it had been shown and shipped
  // `enum2Str(enumNum(X), value)`, which cost a 76 s failed build and two more.
  // These functions disagree about their arity, so the arity IS the topic.
  {
    id: 'enum-conversions',
    title: 'Enum ↔ text: enum2Str, enum2Symbol, symbol2Enum, DictEnum (and their argument counts)',
    keywords: ['enum2str', 'enum2symbol', 'symbol2enum', 'enumnum', 'enum2int', 'value2label', 'value2symbol',
      'dictenum', 'sysdictenum', 'convert enum', 'enum conversion', 'enum to string', 'enum to text',
      'enum label', 'enum symbol', 'enum name', 'global function', 'session language', 'arity'],
    summary:
      'Converting an enum to text has two answers and they are not interchangeable: enum2Str returns the value\'s translated LABEL, enum2Symbol returns its untranslated AOT NAME. ' +
      'They also disagree about how many arguments they take — enum2Str takes the value alone, the symbol functions take an enum id AND a value — which is the mistake xppc reports as ' +
      '"\'enum2Str\' expects 1 argument(s), but 2 specified".',
    rules: [
      'enum2Str(value) — ONE argument. Returns the <Label> of that value in the session language. It needs no enum id because the type is known at compile time from the value itself. This is the one for user-facing text',
      'enum2Symbol(enumNum(MyEnum), value) — TWO arguments. Returns the AOT element name ("Gold"), which is never translated. Correct for logs, filenames, keys and anything persisted; wrong in a message (see BP005)',
      'symbol2Enum(enumNum(MyEnum), symbolString) — TWO arguments, the inverse of enum2Symbol',
      'enumNum(MyEnum) — ONE argument, and it is the enum TYPE name, not a value. It yields the compile-time enum id the two-argument functions ask for, which is exactly why those take two and enum2Str does not',
      'enum2int(value) — ONE argument, returns the underlying ordinal. Safe for a base enum; for an EXTENSIBLE enum the ordinal is assigned at deployment time and differs per environment — see extensible-enums',
      'When the enum type is known only at RUNTIME, none of the above applies: new DictEnum(enumId).value2Label(value) for the label, .value2Symbol(value) for the symbol',
      'Getting the count wrong is a compile error, not a warning, and it is caught offline: the FN001 rule reports it in the reply to the d365fo_file call that writes the code, before any build',
      'In a validateWrite/CoC message the idiom is checkFailed(strFmt("@MyModel:MyLabel", enum2Str(a), enum2Str(b))) — the label carries the %1/%2 placeholders and enum2Str fills them with translated text',
    ],
    examples: [
      {
        label: 'The two conversions side by side',
        code: `MyQualityTier tier = this.MyQualityTier;

// ✅ Translated label — ONE argument. For anything a user reads.
str shown = enum2Str(tier);

// ✅ Untranslated AOT name — TWO arguments. For logs, keys, persistence.
str symbol = enum2Symbol(enumNum(MyQualityTier), enum2int(tier));

// ✅ Back again
MyQualityTier restored = symbol2Enum(enumNum(MyQualityTier), symbol);

// ❌ WRONG — enum2Str does not take an enum id. xppc:
//    "'enum2Str' expects 1 argument(s), but 2 specified."
// str shown = enum2Str(enumNum(MyQualityTier), tier);`,
      },
      {
        label: 'Blocking a downgrade with a translated message',
        code: `[ExtensionOf(tableStr(MyTable))]
final class MyTable_Extension
{
    public boolean validateWrite()
    {
        boolean ret = next validateWrite();

        if (ret && this.MyQualityTier < this.orig().MyQualityTier)
        {
            // ✅ enum2Str on each value — one argument each, both translated
            ret = checkFailed(strFmt("@MyModel:QualityTierDowngradeError",
                enum2Str(this.orig().MyQualityTier),
                enum2Str(this.MyQualityTier)));
        }

        return ret;
    }
}`,
      },
      {
        label: 'Enum type known only at runtime',
        code: `// No compile-time type, so the global functions cannot help.
DictEnum dictEnum = new DictEnum(enumId);

str shown  = dictEnum.value2Label(value);   // translated
str symbol = dictEnum.value2Symbol(value);  // AOT name`,
      },
    ],
    related: ['extensible-enums', 'labels', 'coc-authoring'],
  },

  // ── Number Sequences ────────────────────────────────────────────────────
  {
    id: 'number-sequences',
    title: 'Number Sequences',
    keywords: ['number sequence', 'numberseq', 'numseq', 'voucher', 'continuous', 'scope', 'numbersequencereference'],
    summary:
      'Number sequences generate unique, configurable identifiers for master data and transactions. ' +
      'They support scope (shared, company, legal entity) and format segments.',
    rules: [
      'A number sequence has a SCOPE and NumberSeqScopeFactory is how you build one — nine static creators, read from the class: createDefaultScope(NumberSeqDatatype), createGlobalScope(), createDataAreaScope(selectableDataArea = curext()), createLegalEntityScope(refRecId), createOperatingUnitScope(refRecId), createOperatingUnitTypeScope(OMOperatingUnitType), createDataAreaFiscalCalendarPeriodScope(dataArea, fiscalCalendarPeriod), createLegalEntityFiscalCalendarPeriod(legalEntity, fiscalCalendarPeriod), createScopeForConfiguration(container, ExtendedTypeId). Company-scoped is the default answer (createDataAreaScope defaults to curext()); global means one counter for the whole installation',
      'Module class EXTENDS NumberSeqApplicationModule — exact name. ❌ NOT "NumberSequenceApplicationModule" (that class does not exist).',
      'It is a subclass (extends), so override loadModule() and call super() at the top. ❌ NOT next() — next() is ONLY for [ExtensionOf] CoC classes, never for an extends subclass.',
      'loadModule() registers each reference with NumberSeqDatatype::construct(), then parmDatatypeId(extendedTypeNum(MyEdt)) + parmWizardIsContinuous/parmWizardIsManual/parmWizardIsChangeDownAllowed/… , then this.create(datatype). ❌ Do NOT assign fields on a NumberSeqReference/NumberSequenceReference buffer (DataTypeId, WizardContinuous, AllowManual… are parm*() methods on NumberSeqDatatype, NOT table fields) and there is NO this.addModuleEntry().',
      'Override numberSeqModule() to return your NumberSeqModule enum value.',
      'A new module class is NOT auto-loaded: extend the NumberSeqModule enum and subscribe the class to the delegate NumberSeqGlobal.buildModulesMapDelegate, calling NumberSeqGlobal::addModuleToMap (last method of the example). Without it everything compiles and loadModule() never runs.',
      'Form auto-numbering: NumberSeqFormHandler::newForm(<ParametersTable>::numRef<Id>().NumberSequenceId, element, <datasource>, fieldNum(<Table>, <Id>)). First arg is a RefRecId via the .NumberSequenceId field. ❌ NOT .NumberSequence and ❌ NOT a string code.',
      'Runtime fetch: NumberSeqReference::findReference(extendedTypeNum(MyId)) → NumberSeq::newGetNum(ref) → .num(); call .abort() to release on rollback.',
      'Continuous (no gaps): perf cost — only when legally required. Non-continuous (default) allows gaps, faster for internal IDs.',
      'Scope: DataArea (per-company), Global (cross-company), OperatingUnit.',
      'Verify exact parm*() names against the SDK with get_object_info(objectType="class", name="NumberSeqDatatype") before relying on them.',
    ],
    examples: [
      {
        label: 'Module class — register the reference in loadModule() (correct API)',
        code: `public class NumberSeqModuleMyRent extends NumberSeqApplicationModule
{
    protected void loadModule()
    {
        NumberSeqDatatype datatype = NumberSeqDatatype::construct();
        datatype.parmDatatypeId(extendedTypeNum(MyRentEquipmentId));
        datatype.parmReferenceHelp(literalStr("Equipment ID"));
        datatype.parmWizardIsContinuous(false);
        datatype.parmWizardIsManual(NoYes::No);
        datatype.parmWizardIsChangeDownAllowed(NoYes::Yes);
        datatype.parmWizardIsChangeUpAllowed(NoYes::Yes);
        datatype.parmWizardHighest(0);
        datatype.parmSortField(1);
        datatype.addParameterType(NumberSeqParameterType::DataArea, true, false);
        this.create(datatype);            // NOT a NumberSeqReference field assignment
    }

    public NumberSeqModule numberSeqModule()
    {
        return NumberSeqModule::MyRent;  // your NumberSeqModule enum value
    }

    [SubscribesTo(classStr(NumberSeqGlobal), delegateStr(NumberSeqGlobal, buildModulesMapDelegate))]
    public static void buildModulesMapSubscriber(Map _numberSeqModuleNamesMap)
    {
        NumberSeqGlobal::addModuleToMap(classNum(NumberSeqModuleMyRent), _numberSeqModuleNamesMap);
    }
}`,
      },
      {
        label: 'Form auto-numbering handler',
        code: `NumberSeqFormHandler numberSeqFormHandler;   // form member

public NumberSeqFormHandler numberSeqFormHandler()
{
    if (!numberSeqFormHandler)
    {
        numberSeqFormHandler = NumberSeqFormHandler::newForm(
            MyRentParameters::numRefMyRentEquipmentId().NumberSequenceId, // RefRecId, not a string
            element,
            MyRentEquipmentTable_ds,
            fieldNum(MyRentEquipmentTable, MyRentEquipmentId));
    }
    return numberSeqFormHandler;
}`,
      },
      {
        label: 'Fetching next number at runtime',
        code: `NumberSequenceReference numSeqRef =
    NumberSeqReference::findReference(extendedTypeNum(MyRentEquipmentId));

NumberSeq numSeq = NumberSeq::newGetNum(numSeqRef);
MyRentEquipmentId newId = numSeq.num();

// If the insert is rolled back, release the number:
// numSeq.abort();`,
      },
    ],
    related: ['transactions'],
  },

  // ── Workflow Development ────────────────────────────────────────────────
  {
    id: 'workflow',
    title: 'Workflow Development (WorkflowDocument, WorkflowType)',
    keywords: ['workflow', 'workflowdocument', 'workflowtype', 'approval', 'task', 'submit', 'cansubmittoworkflow', 'workflow provider', 'participant provider', 'hierarchy provider', 'queue provider', 'due date provider'],
    summary:
      'D365FO workflows are built from a Document (condition fields), a Type, Approvals/Tasks, ' +
      'and event handlers. Structure: Document → Type → Approvals/Tasks → EventHandlers.',
    rules: [
      'The event-handler interfaces, all in ApplicationFoundation and each declaring exactly ONE method — the method name is NOT the interface name, which is the part that costs a build: WorkflowStartedEventHandler.started(WorkflowEventArgs) · WorkflowCompletedEventHandler.completed(WorkflowEventArgs) · WorkflowCanceledEventHandler.canceled(WorkflowEventArgs) · WorkflowElementStartedEventHandler.started(WorkflowElementEventArgs) · WorkflowElementCompletedEventHandler.completed(WorkflowElementEventArgs) · WorkflowElementCanceledEventHandler.canceled(WorkflowElementEventArgs) · WorkflowElementReturnedEventHandler.returned(WorkflowElementEventArgs) · WorkflowElementDeniedEventHandler.denied(WorkflowElementEventArgs) · WorkflowElemChangeRequestedEventHandler.changeRequested(WorkflowElementEventArgs) · WorkflowWorkItemsCreatedEventHandler.created(WorkflowWorkItemsEventArgs). Note the argument type differs: the three workflow-level ones take WorkflowEventArgs, the six element-level ones take WorkflowElementEventArgs',
      'WorkflowQueueCreatedEventHandler is the odd one out and is NOT an interface — it is a class with 13 methods that already implements created(WorkflowWorkItemsEventArgs). Treating it like the other ten and writing `implements` against it does not compile',
      'Key X++ base classes: WorkflowDocument and WorkflowType — Approvals and Tasks are AOT elements (their code lives in generated event handlers), NOT X++ base classes (there is no WorkflowTask class, and WorkflowApproval is only a field)',
      'WorkflowDocument subclass defines which table fields are available as workflow conditions',
      'SubmitToWorkflowMenuItem action menu item provides the submit button on the form',
      'canSubmitToWorkflow() method on the table controls when submit is enabled',
      'Approval/Task event handlers use WorkflowWorkItemActionManager for complete/reject/delegate',
      'Call search("WorkflowDocument", type="class") for real implementations to model after',
      'A custom assignment or due date rule is an X++ class plus an AOT object that registers it. Interface per object type of d365fo_file(action="create"): workflow-participant-provider → WorkflowParticipantProvider (getParticipantTokens, resolve) · workflow-hierarchy-provider → WorkflowHierarchyProvider (getDataSource, getNextNode, getNodeDataType, getSupportedDataType, convertToNodeDataType, convertUserIdToNodeDataType) · workflow-queue-provider → WorkflowQueueProvider (getQueueTokens, queueIdToQueueName, queueNameToQueueId, resolve) · workflow-due-date-provider → WorkflowDueDateProvider (getCalendarTokens, resolve, resolveNonUser). Create the class first, then the object with properties.providerClass',
      'The provider object, not the workflow type, holds the link: properties.workflowTypes lists the types it is for. Without the list it is offered for all types whose AssociationType equals its own, or for every type when its own is Global. get_object_info(objectType="workflow", name=<workflow type>) lists the providers a type can use',
    ],
    related: ['event-handlers', 'sysoperation'],
  },

  // ── Best Practice (BP) checker rules ────────────────────────────────────
  {
    id: 'bp-rules',
    title: 'Best Practice (BP) Rules — Generated Code Must Be BP-Clean',
    keywords: ['bp', 'best practice', 'bpupgradecodetoday', 'bperrorlabelistext', 'bperroredtnotmigrated', 'bperrortablefieldnotinfieldgroup', 'bperrorfieldlabeliscopyofenumlabel', 'field group', 'enum field', 'enum label', 'bpcheck', 'xmldoc', 'doc comment', 'alternate key', 'edt extension', 'stringsize', 'hardcoded string'],
    summary:
      'All generated X++ and metadata must pass the D365FO Best Practice checker without warnings. ' +
      'These are the BP rules the offline validator (validate_code(mode="syntax")) and xppbp.exe enforce most often.',
    rules: [
      'The five auto field groups are on EVERY table (18,352-18,366 of the 18,377 shipped ones), so they are not optional decoration and the BP check that asks for them is asking for the norm. What each one drives: AutoReport is the field set a printed/exported record shows, AutoLookup the columns a lookup grid shows, AutoIdentification the natural key a reference renders as, AutoSummary the totals line, AutoBrowse the default browse order. An empty AutoReport is why an exported entity comes back with a RecId and nothing else',
      'Relation types, by census of the 18,377 shipped tables: Association 15,332 (5,235 tables) is the default and the one to reach for; Aggregation 1,213; Composition 1,111 — Composition means the child CANNOT outlive the parent, so it is a delete-cascade statement, not a naming preference; Link 584; Specialization appears twice in the entire install and is effectively unused',
      'AllowEdit=No (51,277 fields) and AllowEditOnCreate=No (19,600) are the two most-set field properties in the install and they are NOT the same switch. AllowEdit=No is read-only forever; AllowEditOnCreate=No is settable afterwards but not while the row is being created — which is what you want for a value the system assigns. Mandatory=No is written explicitly only 4 times, because it is the default',
      'Included (covering) columns are a shipped pattern: IncludedColumn=Yes is set per index FIELD (<AxTableIndexField>, after <DataField>) on 1,912 fields in 971 indexes of 643 shipped tables (10.0.2645). The column is stored in the index but is not part of its key. Every such index keeps at least one key field, 66 of them are a ReplacementKey, 137 an alternate key, and none is the ClusteredIndex or PrimaryIndex (SQL Server refuses INCLUDE on a clustered index). Write it with add-index indexFields [{fieldName, includedColumn:true}]. AlternateKey appears on 11,745 tables, PrimaryIndex on 9,668, ReplacementKey on 9,287 and ClusteredIndex on 6,178',
      'BPUpgradeCodeToday: NEVER use today() — use DateTimeUtil::getToday(DateTimeUtil::getUserPreferredTimeZone()); applies to default parameters, comparisons, and queries',
      'NEVER call a function inside a WHERE condition — assign to a local variable first, then use the variable',
      'BPErrorLabelIsText: no literal strings in Info()/warning()/error() or labels — use @ModelName:LabelId; check labels(action="search") first, create with labels(action="create")',
      'BPErrorUnknownLabel: labels(action="create") BEFORE referencing the label in code; labels adds AxLabelFile descriptors to the VS project automatically (addToProject=true)',
      'BPErrorEDTNotMigrated: a field whose EDT carries an implicit relation (ItemId → InventTable) needs an explicit <AxTableRelation>; generate auto-detects these — manual field adds need a matching relation too',
      'BPErrorTableFieldNotInFieldGroup: every table field must belong to at least one field group — after add-field always follow with operation="add-field-to-field-group" (an existing group such as Identification/Overview, or a new one); a build can pass while this fails BP',
      'BPErrorFieldLabelIsCopyOfEnumLabel / BPErrorTypeLabelIsCopyOfEnumLabel: an enum field (or an enum EDT) must NOT reuse the enum\'s own label — give the enum, the field and the EDT three separate label ids, even when the visible text is identical',
      'An enum-typed table field needs NO EDT: it is AxTableFieldEnum + <EnumType>, written in one call with d365fo_file(operation="add-field", fieldEnumType="MyEnum"). Wrap an enum in an AxEdtEnum only when several tables must share one type — and a root enum EDT has an <EnumType> and NO <Extends> (compare the shipped NoYesId)',
      'BPCheckNestedLoopinCode: never nest while select inside while select — use join, temp table, or Map pre-load; report DP classes use insert_recordset or a single joined query',
      'BPCheckAlternateKeyAbsent: every table needs at least one index with <AlternateKey>Yes</AlternateKey> (generate adds it automatically)',
      'SUPPRESSING a finding is a last resort and it is an ATTRIBUTE, not a comment: [SuppressBPWarning(\'BPCheckNestedLoopinCode\', \'the outer loop is over a 3-row parameter table\')]. Both arguments are required and the second one is read by a human — "false positive" is not a justification, the reason it is false is',
      'Suppress on the smallest thing that carries the finding (the method, not the class), and never on an ERROR-severity rule: those block the build and a suppression only moves the failure to run time',
      'The suppression has a lifecycle in this server: d365fo_file(operation="add-diagnostic-suppression") adds one and operation="remove-diagnostic-suppression" takes it away, so a suppression added for a temporary reason can be found and removed rather than living forever',
      'BPXmlDocNoDocumentationComments: every public/protected class and method needs a MEANINGFUL /// <summary> — "MyClass class." or "validateWrite." fail BP review; describe what it does, parameters, and the semantic meaning of the return value',
      'Comments in code — // lines and /// doc comments alike — are ALWAYS written in English, whatever language the conversation with the user is in; use another language only when the user explicitly asks for it. Shipped code and the people who maintain it read English, and BP/xppc never flag the language of a comment, so nothing else catches it. A comment explains what the code below it does and why, so the next developer can follow it without re-deriving it — not a restatement of the syntax',
      'EDT extensions (AxEdtExtension, objectType="edt-extension") change Label, HelpText, FormHelp, ConfigurationKey, DisplayLength, Alignment and the other properties of the base EDT\'s own type (NoOfDecimals only on a real). An EDT has no IsExtensible property: any EDT can be extended',
      'EDT extensions can NEVER change Extends (re-parenting). StringSize can be set on a root EDT, and on a derived one only when an EDT it extends has StringSizeIsExtensible=Yes — otherwise create a new EDT extending the existing one, or use a table extension modify-field with stringSize (mind databaseStringSize so data is not truncated)',
      'The d365fo_file(action="modify") validator refuses illegal EDT-extension property changes up-front — relay the message verbatim, do not work around it',
    ],
    related: ['labels', 'deprecated', 'set-based'],
  },

  // ── Form Patterns ───────────────────────────────────────────────────────
  {
    id: 'form-patterns',
    title: 'Form Patterns & Form Extensions',
    keywords: ['form', 'pattern', 'simplelist', 'simplelistdetails', 'detailsmaster', 'detailstransaction', 'listpage', 'dialog', 'lookup', 'formrun', 'formextension'],
    summary:
      'D365FO forms follow standard patterns enforced by the form pattern dialog. ' +
      'Extensions add controls/overrides without modifying the original form.',
    rules: [
      'Standard patterns: SimpleList, SimpleListDetails, DetailsMaster, DetailsTransaction, Dialog, DropDialog, ListPage, TableOfContents, Lookup, Workspace — each defines REQUIRED containers in a REQUIRED order',
      'NEW FORM workflow: object_patterns(domain="form", action="analyze", recommend={...}) → object_patterns(domain="form", action="spec", pattern) → generate_object(mode="scaffold", objectType="form", cloneFrom=referenceForm, tableMapping={...}) → object_patterns(domain="form", action="validate") → d365fo_file(action="create")',
      'CLONING an existing reference form (CustGroup for SimpleList, CustTable for DetailsMaster, SalesTable for DetailsTransaction, PaymTerm for SimpleListDetails, CustParameters for TableOfContents) is the PREFERRED strategy — patterns and sub-patterns are preserved',
      'Container sub-patterns (Pattern element on Group/TabPage): FieldsFieldGroups (fields and field groups, NO static text/images), CustomAndQuickFilters (QuickFilter required), CustomFilters (ViewEditMode Edit), ToolbarList (1.2), FillText ("UX7 1.0": one StaticText or String, HeightMode SizeToAvailable). SidePanel is a Group Style, not a sub-pattern — validate with object_patterns(domain="form", action="validate")',
      'Structural pattern violations BLOCK d365fo_file(action="create") while FORM_PATTERN_ENFORCE=true (default): wrong control order, missing required container, disallowed child type, unknown pattern/version',
      'ELEMENT ORDER inside a control is enforced by the same flag: AOT XML is order-sensitive and the deserializer DROPS a misplaced element silently (a <Controls> written after <DataGroup> takes every control under it with it). Check first with validate_code(codeType="xml-form"); the canonical order per control i:type is mined from shipped metadata',
      'ALWAYS use form extensions — never modify standard forms (overlayering is blocked)',
      'Form extension file: AxFormExtension XML — holds new controls, data sources, property overrides',
      'Form extension class: [ExtensionOf(formStr(Target))] — holds CoC logic for form methods',
      'Display/edit methods defined in table extension classes must be referenced as <ExtensionClass>.<method> in DataMethod (e.g. ContosoCustTable_Extension.contosoName, not contosoName). A bare name passes an incremental build and fails the pipeline\'s full build: "The data method \'contosoName\' was not found on the data source". d365fo_file rewrites a bare name to Class.method when exactly one extension class declares it, and refuses it when none or several do.',
      'Use get_object_info(objectType="form", name=formName, options={searchControl:"..."}) to find exact control names before extending',
      'New controls: add via d365fo_file(action="modify", operation="add-control", parentControl="TabGeneral") — the control type is checked against the parent container\'s sub-pattern',
      'Data sources: add via d365fo_file(action="modify", operation="add-data-source")',
      'NEVER use PowerShell or read_file to inspect form XML — use get_object_info(objectType="form", name=...)',
      'A user-provided example form is a PATTERN CONTRACT: read it with get_object_info(objectType="form", name=...), keep the same pattern family, and verify the generated form keeps the required scaffolding (datasources, design pattern/version, ActionPane/Body/Tab/FastTab/grid/QuickFilter) — missing pattern elements are a failed generation even if the XML is well-formed',
      'Edits must be additive: never drop unrelated <Controls>, <DataSources>, <DataSourceModifications>, methods, or pattern metadata — use targeted d365fo_file(action="modify") operations and verify the diff with get_workspace_info(changes=true) afterwards',
    ],
    related: ['coc', 'event-handlers', 'formrun-lifecycle'],
  },

  // ── Security ────────────────────────────────────────────────────────────
  {
    id: 'security',
    title: 'Security Model (Roles, Duties, Privileges)',
    keywords: ['security', 'role', 'duty', 'privilege', 'entry point', 'permission', 'policy', 'xds', 'extensible data security'],
    summary:
      'D365FO uses Role → Duty → Privilege → Entry Point security model. ' +
      'Privileges grant access to specific menu items (entry points).',
    rules: [
      'The XDS runtime API is two static methods on SysSecXDSServices (ApplicationFoundation) and nothing else: `public static str GetXDSContext()` and `public static void SetXDSContext(str)`. There is no XDSServiceBase — that name resolves to no AOT element of any type, and the members oracle caught it before it reached this entry. Everything else about XDS is METADATA: the policy object, its constrained tables and its query',
      'Hierarchy: Role contains Duties, Duty contains Privileges, Privilege contains Entry Points',
      'Entry Point = menu item (Display, Output, Action) at a specific access level (Read, Update, Create, Delete)',
      'Create separate privilege for each access level: MyFormView (Read), MyFormMaintain (Update)',
      'Duty = business function: "Maintain customer records" → groups related privileges',
      'Role = job function: "Accounts receivable clerk" → groups duties',
      'Data entities (OData, data management) are granted by DataEntityPermissions on a privilege, not by an entry point: a list of { Name, Grant }. One privilege Maintain, one View per entity is what Microsoft ships',
      'Table permissions: set on the privilege entry point, cascading to related tables',
      'XDS (Extensible Data Security): row-level security policies (AxSecurityPolicy) that filter records via a constrained query + policy context',
      'Use security_info(mode="coverage") to check what covers a form/table/menu item/data entity',
      'Use security_info(mode="artifact") to inspect a role/duty/privilege hierarchy',
      'This topic is the conceptual overview — see security-privileges-duties for privilege/duty/role authoring (XML, generate_object, access levels)',
    ],
    related: ['form-patterns', 'security-privileges-duties'],
  },

  // ── Performance ─────────────────────────────────────────────────────────
  {
    id: 'performance',
    title: 'Performance Best Practices',
    keywords: ['performance', 'cache', 'index', 'trace', 'sql trace', 'batch', 'async', 'recordinsertlist'],
    summary:
      'D365FO performance: use set-based operations, proper indexes, caching, and batch processing.',
    rules: [
      'Set-based > row-by-row: ALWAYS use insert_recordset/update_recordset/delete_from when possible',
      'RecordInsertList: for batch insert of constructed records',
      'CacheLookup: Found (most common), FoundAndEmpty, EntireTable (small reference tables only)',
      'Index: every WHERE clause field should be covered by an index; check with SQL trace',
      'firstonly/firstfast: use on single-record lookups — avoid scanning entire table',
      'exists join over inner join: when you don\'t need columns from the joined table',
      'Avoid nested while-select loops — flatten to a single select with joins',
      'Batch parallelism: use SysOperationServiceController.parmExecutionMode(SysOperationExecutionMode::ScheduledBatch)',
      'Use container or SysGlobalObjectCache for cross-call caching',
    ],
    related: ['set-based', 'query-patterns'],
  },

  // ── Testing ─────────────────────────────────────────────────────────────
  {
    id: 'testing',
    title: 'Choosing a test kind (SysTestCase vs ATL) — and where the details are',
    keywords: ['testing', 'test strategy', 'which test', 'integration test', 'test kind', 'acceptance test'],
    summary:
      'D365FO ships two test frameworks for two different questions, and picking the wrong one is the ' +
      'expensive mistake. SysTestCase answers "does this rule hold?" in an always-rolled-back transaction; ' +
      'ATL answers "does this business process still work?" over real, created data. The full SysTestCase ' +
      'contract — asserts, attributes, suites, isolation, the red-first loop — lives in the unit-testing topic.',
    rules: [
      'Unit (SysTestCase): one rule, one class, no data setup beyond a buffer and initValue(). This is what the server scaffolds: prepare(mode="test") then generate_object(mode="pattern", pattern="systest")',
      'Integration (ATL): a business process across several tables, using AtlDataRootNode::construct() to create the data. Slower, needs the ATL packages referenced by the test model, and fails for many more reasons than the rule under test',
      'Metadata is NOT a SysTest question. Whether a field, a control or an enum value has the right shape is proven by a build plus the eval golden diff — a SysTest that asserts metadata is asserting the compiler did its job',
      'A test that passes the first time it runs has proven nothing about its assertion. Write it red, run it red, then implement — see unit-testing for the exact loop the tools support',
      'For everything else about SysTestCase — the 14 asserts, parmExceptionExpected, [SysTestMethod] and the dependency attributes, suite isolation, run_systest_class — read the unit-testing topic. This entry deliberately does not restate them: two topics that both explain SysTestCase is how they came to disagree about the naming convention',
    ],
    related: ['unit-testing', 'sysoperation'],
  },

  // ── Financial Dimensions ────────────────────────────────────────────────
  {
    id: 'financial-dimensions',
    title: 'Financial Dimensions (DimensionAttributeValueSet)',
    keywords: ['dimension', 'financial dimension', 'ledgerdimension', 'dimensionattributevalueset', 'dimensionattribute', 'defaultdimension', 'ledgerdimensionfacade', 'displayvalue', 'dimensiondefaultingcontroller'],
    summary:
      'Financial dimensions in D365FO are multi-part keys stored as RecId references to DimensionAttributeValueSet. ' +
      'Never work with dimension strings directly — always use the LedgerDimensionFacade or DimensionAttributeValueSetStorage APIs.',
    rules: [
      'DefaultDimension field (Int64, EDT DimensionDefault): RecId of a DimensionAttributeValueSet — dimension values without a main account',
      'LedgerDimension field (Int64, EDT LedgerDimensionAccount): RecId of a DimensionAttributeValueCombination — the main account and its dimensions, in the order of an account structure',
      'To read dimension values: use DimensionAttributeValue::find() and DimensionAttributeValueSetStorage',
      'To create/update default dimensions: use DimensionAttributeValueSetStorage (find → addItem → save). There is no DimensionDefaultingService class',
      'To merge default dimensions: LedgerDimensionDefaultFacade::serviceMergeDefaultDimensions(first, second) — the first set wins where both have a value. To copy one dimension from another set: serviceReplaceAttributeValue(target, source, dimensionAttributeRecId). DimensionAttributeValueSetStorage has no mergeValues() and no toString()',
      'To build the account a posting needs: LedgerDimensionFacade::serviceCreateLedgerDimension(defaultAccountRecId, defaultDimension1, defaultDimension2, …) — a main account with default dimensions becomes a LedgerDimension',
      'To read a DefaultDimension: DimensionAttributeValueSetStorage::find(recId), then elements() with getAttributeByIndex(i) / getDisplayValueByIndex(i), or getDisplayValueByDimensionAttribute(attributeRecId) for one dimension',
      'To read a LedgerDimension: LedgerDimensionFacade::getDisplayValueForLedgerDimension(ledgerDimension) for the string, getMainAccountFromLedgerDimension() / getMainAccountIdFromLedgerDimension() for the main account, getDefaultDimensionFromLedgerDimension() for its dimensions',
      'NEVER store dimension strings in custom fields — always use DefaultDimension (Int64 EDT) referencing DimensionAttributeValueSet',
      'The Financial dimensions FastTab is a FORM CONTROL (DimensionEntryControl, added in the form design over the DefaultDimension field) — not a controller class you construct in init(). There is no DimensionDefaultingController',
      'DimensionController is the abstract base behind the dimension entry controls (segment validation, account structure) — subclass it only for custom account-type controls',
      'LedgerDimensionFacade: helper class for building/parsing ledger dimension combinations',
      'Dimension attribute names are setup, shared by all companies of an environment — never hardcode names like "CostCenter": keep the attribute in a parameter field and read it with DimensionAttribute::find(recId) or findByName(name)',
    ],
    examples: [
      {
        label: 'Read dimension value from DefaultDimension',
        code: `// Get all dimension values from a DefaultDimension RecId
DimensionAttributeValueSetStorage dimStorage =
    DimensionAttributeValueSetStorage::find(myTable.DefaultDimension);

int dimCount = dimStorage.elements();
for (int i = 1; i <= dimCount; i++)
{
    DimensionAttribute    dimAttr  = DimensionAttribute::find(dimStorage.getAttributeByIndex(i));

    info(strFmt('%1 = %2', dimAttr.Name, dimStorage.getDisplayValueByIndex(i)));
}`,
      },
      {
        label: 'Set a DefaultDimension value (merge pattern)',
        code: `// Set one dimension to the value "100"; which dimension is setup, not code
DimensionAttribute dimAttr = DimensionAttribute::find(MyParameters::find().CostDimensionAttribute);
if (dimAttr.RecId)
{
    DimensionAttributeValue dimAttrValue =
        DimensionAttributeValue::findByDimensionAttributeAndValue(dimAttr, '100', false, true);

    DimensionAttributeValueSetStorage dimStorage =
        DimensionAttributeValueSetStorage::find(myTable.DefaultDimension);
    dimStorage.addItem(dimAttrValue);

    ttsbegin;
    myTable.DefaultDimension = dimStorage.save();
    myTable.update();
    ttscommit;
}`,
      },
      {
        label: 'Default a dimension value on write (CoC on the table)',
        code: `// The Financial dimensions FastTab itself is a DimensionEntryControl placed
// in the form design; from X++ you only touch the DefaultDimension value.
[ExtensionOf(tableStr(MyTable))]
final class MyTable_MyModel_Extension
{
    public void insert()
    {
        DimensionAttributeValueSetStorage dimStorage;
        DimensionAttribute                dimAttribute;
        DimensionAttributeValue           dimValue;

        dimStorage   = DimensionAttributeValueSetStorage::find(this.DefaultDimension);

        // Which dimension it is comes from a parameter field, never from a literal.
        dimAttribute = DimensionAttribute::find(MyParameters::find().CostDimensionAttribute);

        if (dimAttribute.RecId && !dimStorage.containsDimensionAttribute(dimAttribute.RecId))
        {
            dimValue = DimensionAttributeValue::findByDimensionAttributeAndValue(
                dimAttribute,
                this.MyCostCentreCode,
                false,      // _forUpdate
                true);      // _createIfNecessary

            dimStorage.addItem(dimValue);
            this.DefaultDimension = dimStorage.save();
        }

        next insert();
    }
}`,
      },
    ],
    related: ['coc', 'event-handlers'],
  },

  // ── Posting Engine ──────────────────────────────────────────────────────
  {
    id: 'posting-engine',
    title: 'Posting Engine (LedgerVoucher / SubledgerJournalizer)',
    keywords: ['posting', 'ledger', 'voucher', 'ledgervoucher', 'subledgerjournalizer', 'journalizer', 'accounting', 'ledgerpostingtype', 'axbc', 'subledger'],
    summary:
      'D365FO posting uses SubledgerJournalizer to create subledger entries that are transferred to General Ledger via the Accounting Framework. ' +
      'Never insert into the GL entry tables directly — always go through the posting framework.',
    rules: [
      'NEVER insert into GeneralJournalEntry / GeneralJournalAccountEntry / SubledgerJournalAccountEntry directly — use SubledgerJournalizer or the LedgerVoucher API (the AX2012 LedgerTrans table no longer exists)',
      'SubledgerJournalizer: modern API for creating accounting entries (replaces LedgerVoucher in new modules)',
      'LedgerVoucher: legacy but still valid for most standard modules (SalesOrder, PurchOrder posting)',
      'LedgerVoucher API shape: LedgerVoucher::newLedgerPost() → LedgerVoucherObject::newVoucher() → addVoucher() → LedgerVoucherTransObject::newTransactionAmountDefault() per line → addTrans() → end()',
      'AxBC classes (AxSalesTable, AxSalesLine, etc.): business component wrappers for posting — extend via CoC, not direct modification',
      'LedgerPostingType (base enum) selects which posting profile a voucher line hits — pass it to newTransactionAmountDefault()',
      'Amounts are signed: a debit is a positive Money, the balancing credit the same amount negated. LedgerVoucher.end() fails if the voucher does not balance',
      'Currency conversion goes through CurrencyExchangeHelper::newExchangeDate(Ledger::current(), transDate) — never hand-compute the accounting-currency amount',
      'Always use ledgerDimension (LedgerDimensionAccount, not defaultDimension) for posting — it combines main account + dimensions',
      'Posting validation: override validate() in AxBC class via CoC — return checkFailed(...) to stop posting. Not error(): it answers Exception::Error, which compiles as a boolean and means true',
    ],
    examples: [
      {
        label: 'Create custom voucher with LedgerVoucher',
        code: `LedgerVoucher              ledgerVoucher;
LedgerVoucherObject        voucherObj;
LedgerVoucherTransObject   debit, credit;
CurrencyExchangeHelper     exchangeHelper;

ttsbegin;

ledgerVoucher = LedgerVoucher::newLedgerPost(
    DetailSummary::Detail,
    SysModule::Ledger,
    '');                                  // voucher series: '' = module default

voucherObj = LedgerVoucherObject::newVoucher(
    voucher,                              // Voucher number (from the number sequence)
    transDate,
    SysModule::Ledger,
    LedgerTransType::None);
ledgerVoucher.addVoucher(voucherObj);

exchangeHelper = CurrencyExchangeHelper::newExchangeDate(Ledger::current(), transDate);

// Debit line — positive amount
debit = LedgerVoucherTransObject::newTransactionAmountDefault(
    voucherObj,
    LedgerPostingType::LedgerJournal,
    ledgerDimension,
    currencyCode,
    amount,
    exchangeHelper);
ledgerVoucher.addTrans(debit);

// Credit line — same amount, negated, so the voucher balances
credit = LedgerVoucherTransObject::newTransactionAmountDefault(
    voucherObj,
    LedgerPostingType::LedgerJournal,
    offsetLedgerDimension,
    currencyCode,
    -amount,
    exchangeHelper);
ledgerVoucher.addTrans(credit);

ledgerVoucher.end();                      // posts the voucher

ttscommit;`,
      },
    ],
    related: ['transactions', 'financial-dimensions'],
  },

  // ── Multi-company ───────────────────────────────────────────────────────
  {
    id: 'multi-company',
    title: 'Multi-company Queries & changeCompany()',
    keywords: ['multi-company', 'crosscompany', 'changecompany', 'dataareaid', 'legalentity', 'virtualcompany', 'companyinfo', 'systemsequences'],
    summary:
      'D365FO supports cross-company data access via changeCompany() and crosscompany select. ' +
      'Every table has DataAreaId — always consider company isolation in queries.',
    rules: [
      'Tables with SaveDataPerCompany=Yes: have DataAreaId field, data is company-specific (default)',
      'Tables with SaveDataPerCompany=No: shared across all companies (e.g. DirPartyTable, RefRecId tables)',
      'changeCompany("DAT") { ... }: switch company context for a code block — closes and re-opens connection',
      'crosscompany select: use when querying data across multiple companies in one query',
      // xppc 7.0.7996.33, probe: the colon is required, but the operand may be a
      // variable, an inline container literal or a parenthesised expression. The
      // earlier "variable only" wording was wrong — the platform itself ships
      // `while select crosscompany:[rootCompany] *` (LedgerJournalMultiPost).
      'crosscompany company list: the COLON is required — `select crossCompany : companies myTable`. The operand may be a container variable, an inline literal (`crossCompany : [\'dat\', \'dmo\']`) or an expression (`crossCompany : (c + [\'dmo\'])`). Note `from` is only legal after a field list',
      'crossCompany binds to the DRIVING buffer only — `select crossCompany custTable join custInvoiceJour`, never `join crossCompany custInvoiceJour` (validate_code rule SEL003)',
      'NEVER hardcode DataAreaId — always use curExt() (returns the current DataAreaId; not deprecated) or CompanyInfo::current().DataArea',
      'changeCompany is expensive — avoid inside loops; batch operations cross-company instead',
      'For reporting: use crosscompany select with a list of company IDs from a parameter',
      'Inter-company transactions: use InterCompanyTradingRelationship — do not write cross-company manually',
    ],
    examples: [
      {
        label: 'changeCompany block',
        code: `// ✅ Change company for a code block
CustTable custTable;
changeCompany("DAT")
{
    select firstonly custTable
        where custTable.AccountNum == '1001';
}
info(custTable.CustGroup); // data from DAT company`,
      },
      {
        label: 'crosscompany select',
        code: `CustTable custTable;
container companies = ["DAT", "USMF", "DEMF"];

// ✅ Query across multiple companies
while select crosscompany : companies
    AccountNum, CustGroup, DataAreaId from custTable
    where custTable.CustGroup == 'DOM'
{
    info(strFmt('%1 | %2 | %3',
        custTable.DataAreaId,
        custTable.AccountNum,
        custTable.CustGroup));
}`,
      },
    ],
    related: ['query-patterns', 'transactions'],
  },

  // ── Print Management ───────────────────────────────────────────────────
  {
    id: 'print-management',
    title: 'Print Management (SrsPrintMgmtController)',
    keywords: ['print management', 'printmgmt', 'srsprintmgmt', 'srsprintmgmtcontroller', 'printmgmtdoctype', 'printmgmtdocumenttype', 'printmgmtsettings', 'original copy'],
    summary:
      'Print management in D365FO controls report destinations (screen, printer, email, archive) per document type. ' +
      'Use SrsPrintMgmtController for reports that integrate with the Print management setup form.',
    rules: [
      'Publishing a report as a print-management format needs NO overlayering. Subscribe to the delegate: [SubscribesTo(classStr(PrintMgmtDocType), delegateStr(PrintMgmtDocType, getDefaultReportFormatDelegate))], with the signature the delegate itself declares (PrintMgmtDocumentType _docType, EventHandlerResult _result), switch on the document type and answer with _result.result(ssrsReportStr(MyReport, MyDesign)). A delegate is `void` and answers by SETTING the result — returning a value from the handler does nothing. VM-verified 2026-09-02',
      'PrintMgmtDocType exposes seven delegates, and each is the supported seam for one question print management asks: getDefaultReportFormatDelegate (which report), getQueryTableIdDelegate and getQueryRangeFieldsDelegate (what it filters on), getPartyTypeDelegate / getPartyRecIdDelegate / getDestinationPartyTypeAndIdDelegate (who receives it) and getEmailAddressDelegate (where). If you are editing PrintMgmtDocType itself, you have missed the seam',
      'The extension point is a DELEGATE on PrintMgmtDocType and a HANDLER that subscribes to it. PrintMgmtDocType declares getDefaultReportFormatDelegate, getQueryRangeFieldsDelegate, getQueryTableIdDelegate, getEmailAddressDelegate, getPartyTypeDelegate, getPartyRecIdDelegate and getDestinationPartyTypeAndIdDelegate; PrintMgmtDelegatesHandler carries the matching …DelegateHandler methods. Subscribe to the delegate on the DocType — do not try to override the handler',
      'PrintMgmtReportFormatPublisher has exactly TWO members, populate and notifyPopulate — there is no publishReportFormats, which is the name the shape suggests. Registering a format for a new document type goes through populate',
      'SrsPrintMgmtController adds three things over SrsReportRunController: runPrintMgmt (abstract — you must implement it), initPrintMgmtReportRun and postPrintMgmtCompletion. It has NO parmPrintMgmtDocType, so the document type is decided inside runPrintMgmt',
      'Extend SrsPrintMgmtController (not SrsReportRunController) when the report supports Print management',
      'Add the document type as a value in an enum extension of PrintMgmtDocumentType (the enum). PrintMgmtDocType is the class whose delegates answer the questions about it',
      'To open the Print management setup: go to Accounts receivable → Setup → Print management',
      'For new document types: also add an entry in PrintMgmtReportFormat (links document type to report design)',
      'Original vs copy: the base enum is PrintCopyOriginal (Original/Copy), carried on the report contract as parmPrintCopyOriginal() — there is no PrintCopyType enum or parmPrintCopyType()',
      'Wiring a NEW document type to its report happens through the delegate subscriptions on PrintMgmtDocType — getDefaultReportFormatDelegate answers with the report design reference, getQueryTableIdDelegate with the driving table — plus the module\'s PrintMgmtNode subclass so the type appears in the setup tree',
      'Scaffold the controller side with generate_object(mode="scaffold", objectType="report", controllerType="printMgmt") — then replace the PrintMgmtReportRun::construct(hierarchy, node, documentType) placeholders in initPrintMgmtReportRun() with the real ones; runPrintMgmt() is abstract on SrsPrintMgmtController (mandatory) and there is NO parmPrintMgmtDocType (VM-verified)',
    ],
    related: ['ssrs-reports', 'ssrs-contracts'],
  },

  // ── Unit Testing ─────────────────────────────────────────────────────────
  {
    id: 'data-entity-methods',
    title: 'Data entity lifecycle methods and the runtime context',
    keywords: ['data entity', 'dataentity', 'mapentitytodatasource', 'insertentitydatasource', 'postload',
      'persistentity', 'dataentityruntimecontext', 'primarycompanycontext', 'odata', 'dmf', 'staging',
      'entity lifecycle', 'defaultingdependencies', 'virtual field', 'computed column'],
    summary:
      'The methods an entity overrides to control how it reads and writes, ranked by a census of all '
      + '5,805 shipped data entities (2026-09-02), with every signature read from the shipped source. '
      + 'The set is small and the ordering is not what the documentation suggests.',
    rules: [
      'What shipped entities ACTUALLY override, by how many of the 5,805 declare it: '
        + 'mapEntityToDataSource 1,116 · insertEntityDataSource 841 · updateEntityDataSource 632 · '
        + 'postLoad 466 · validateWrite 440 · findEntityDataSource 318 · initializeEntityDataSource 294 · '
        + 'defaultField 234 · getDefaultingDependencies 233 · deleteEntityDataSource 224 · initValue 224 · '
        + 'defaultCTQuery 207 · persistEntity 195 · insert 192 · update 166 · defaultRow 124 · '
        + 'validateField 119 · postGetStagingData 116 · mapDataSourceToEntity 99 · delete 99 · '
        + 'validateDelete 61 · initializeQuery 41',
      'mapEntityToDataSource and mapDataSourceToEntity are NOT a symmetric pair, whatever the names '
        + 'suggest: 1,116 entities override the first and 99 the second, an 11-to-1 split. The write path '
        + 'is where the work is. Reach for mapDataSourceToEntity only when a READ needs shaping the view '
        + 'itself cannot express',
      'Signatures, read from shipped entities: '
        + 'public void mapEntityToDataSource(DataEntityRuntimeContext _entityCtx, DataEntityDataSourceRuntimeContext _dataSourceCtx) · '
        + 'public boolean insertEntityDataSource(same two) · public boolean updateEntityDataSource(same two) · '
        + 'public boolean deleteEntityDataSource(same two) · '
        + 'public Common findEntityDataSource(same two) — note it returns Common, not boolean · '
        + 'public void initializeEntityDataSource(same two) · public void persistEntity(DataEntityRuntimeContext _entityCtx) · '
        + 'public void postLoad() — NO parameters · public static Query defaultCTQuery() · '
        + 'public container getDefaultingDependencies() · public void defaultField(FieldId _fieldId) · '
        + 'public void defaultRow() · public boolean validateWrite() · public void initValue()',
      'Inside the *DataSource methods, _dataSourceCtx.name() says WHICH data source is being handled and '
        + '_entityCtx.getDatabaseOperation() says what is happening to it. The operation enum is '
        + 'DataEntityDatabaseOperation and only four values appear in shipped code: Insert (898 uses), '
        + 'Update (767), None (499) and Delete (95). The switch on data-source name is the idiom — an '
        + 'entity with several sources runs the same method once per source',
      'PrimaryCompanyContext decides which company an OData caller reads, and it is NOT boolean. Shipped '
        + 'values: DataAreaId (3,526 entities), SysDataAreaId (216), ActualCompanyId (65), '
        + 'LegalEntityId (36), Company (21). DataAreaId is the default answer; a cross-company entity is '
        + 'the exception, not the norm',
      'IsPublic=Yes (4,500 of 5,805) is what exposes the entity to OData at all, and '
        + 'DataManagementEnabled=Yes (4,590) is what exposes it to DMF — they are separate switches and '
        + 'setting one does not set the other. EntityCategory is Master (3,148, the default: the file then has no element), Reference (1,002), Document (710), '
        + 'Transaction (676), Parameters (297) or Configuration (23); it drives sequencing in a data '
        + 'project, so a Transaction entity marked Reference imports before its own master data',
      'copyCustomStagingToTarget replaces the DMF copy from staging to target. DMF looks for a STATIC method on the entity: '
        + 'public static container copyCustomStagingToTarget(DMFDefinitionGroupExecution _dmfDefinitionGroupExecution), and calls it '
        + 'only while the entity has set-based processing on (off by default). It returns [inserted, updated] and sets TransferStatus '
        + 'itself; the import ends in error when the counts do not add up to NoOfRecords. 25 shipped entities have one. '
        + 'Skeleton: generate_object(mode="pattern", pattern="data-entity-staging")',
      'postGetStagingData is STATIC and takes the DMF execution, not the entity: '
        + 'public static void postGetStagingData(DMFDefinitionGroupExecution _dmfDefinitionGroupExecution). '
        + 'It runs on the staging table after a DMF import, so it is the seam for fixing imported rows '
        + 'before they reach the target — and it never runs for an OData call',
      'DataEntityRuntimeContext and DataEntityDataSourceRuntimeContext are KERNEL classes: the member '
        + 'oracle cannot read them and a symbol lookup answers "not found". That is not evidence they do '
        + 'not exist',
    ],
    examples: [
      {
        label: 'The shape of a write-path override',
        code: `public void mapEntityToDataSource(
    DataEntityRuntimeContext _entityCtx,
    DataEntityDataSourceRuntimeContext _dataSourceCtx)
{
    super(_entityCtx, _dataSourceCtx);

    switch (_dataSourceCtx.name())
    {
        case dataEntityDataSourceStr(CustCustomerEntity, CustTable):
            switch (_entityCtx.getDatabaseOperation())
            {
                case DataEntityDatabaseOperation::Insert:
                case DataEntityDatabaseOperation::Update:
                    // shape the row the entity is about to write
                    break;
            }
            break;
    }
}`,
      },
    ],
    related: ['data-entities', 'power-platform-integration'],
  },
  {
    id: 'form-runtime-api',
    title: 'Form runtime API: element, FormDataSource, FormDataObject, controls',
    keywords: ['formrun', 'element', 'formdatasource', 'formdataobject', 'formcontrol', 'form runtime',
      'executequery', 'research', 'reread', 'refresh', 'registeroverridemethod', 'displayoption',
      'form control types', 'axformstringcontrol', 'form api', 'datasource method'],
    summary:
      'What `element`, a data source and a control can actually be asked to do. Read two ways because '
      + 'the API is split in two: FormRun is an ordinary AOT class (ApplicationPlatform, 209 methods) '
      + 'and the rest — xFormRun, FormDataSource, FormDataObject, every Form*Control — is KERNEL with no '
      + 'AOT XML, so it can only be confirmed by compiling. Both were done on a VM (2026-09-02), and the '
      + 'ranking comes from a census of all 9,442 shipped forms.',
    rules: [
      'Of FormRun\'s 209 methods, only 49 are ever called through `element.` in the 9,442 shipped forms, '
        + 'and 167 are never called at all. The distribution is not a long tail, it is a spike: '
        + '`element.args()` is 21,009 of the 22,913 platform calls — 92 percent. After it, in order: '
        + 'close (613 uses / 457 forms), closedOk (188), lifecycleHelper (163), closeOk (136), task (109), '
        + 'closeCancel (87), doRefresh (55), closeSelect (54), wait (33), doResearch (32), '
        + 'selectControl (29), runAsync (13). If you are reaching for anything outside that list, check '
        + 'that it is really on FormRun before writing it',
      'element.updateDesign() is NOT form-runtime API, despite ranking FIRST in the raw census — 1,703 '
        + 'uses across 724 forms. It is the inventory-dimension convention, '
        + 'element.updateDesign(InventDimFormDesignUpdate::Init), which those forms declare themselves. '
        + 'The compiler settled it: `UpdateDesignMode` appears in ZERO of 76,196 shipped files. Breadth '
        + 'of use is not evidence of being platform, and the same trap catches numberSeqFormHandler, '
        + 'enableFields and enableButtons — all conventions, none platform',
      'The KERNEL half of `element` — compile-verified, not on FormRun: design() returns FormDesign; '
        + 'name() the form name; controlId(str) the numeric id; control(int) the control for an id; '
        + 'dataSource(int) or dataSource(formDataSourceStr(CustTable, CustTable)) the data source, named form-then-datasource; inViewMode(); '
        + 'selectMode(FormControl). A member-oracle lookup of xFormRun answers "NOT FOUND", which means '
        + 'kernel, not missing',
      'FormDataSource, compile-verified: executeQuery() re-runs the query and RELOADS the grid; '
        + 'research(true) keeps the current position, research() loses it; refresh() redraws from the '
        + 'cache without touching the database; reread() refetches the current row only. They are not '
        + 'interchangeable and picking the wrong one is the classic "my change does not show" bug. The '
        + 'write half is write(), validateWrite(), delete(); cursor() hands back the current record as '
        + 'Common',
      'FormDataSource query API, compile-verified: queryBuildDataSource() for a range you add in code, '
        + 'query() for the Query itself, queryRun() for the running one. Ranges added to '
        + 'queryBuildDataSource() survive executeQuery(); ranges added to queryRun() do not, because '
        + 'executeQuery() builds a new run',
      'FormDataObject is the per-FIELD state, reached with _ds.object(fieldNum(Table, Field)) — '
        + 'compile-verified — and it carries allowEdit(), visible() and mandatory(). Setting allowEdit on '
        + 'the CONTROL affects one control; setting it on the FormDataObject affects every control bound '
        + 'to that field, which is almost always what was meant',
      'Row colouring goes through _ds.displayOption(Common, FormRowDisplayOption) and the option object '
        + 'takes backColor(int) — compile-verified. It is a data-source method, not a control one',
      'Controls: enabled(), visible() and allowEdit() are on the abstract FormControl; text() and '
        + 'valueStr() are on FormStringControl. registerOverrideMethod takes THREE arguments '
        + '(methodStr on the concrete control class, methodStr on the handler, the handler instance) and '
        + 'is declared on the CONCRETE control only — calling it on a FormControl variable is a compile '
        + 'error. All compile-verified',
      'The 37 control classes shipped forms use, by occurrence, so the common ones are obvious: '
        + 'String 78,145 (8,272 forms), Group 41,267, Real 23,802, MenuFunctionButton 17,813, '
        + 'CheckBox 14,669, TabPage 14,497, ComboBox 14,387, ButtonGroup 12,775, Grid 11,079, '
        + 'Date 9,334, ActionPane 8,999, CommandButton 8,570, Button 7,439, ReferenceGroup 7,390, '
        + 'StaticText 5,368, Tab 5,313, Integer 4,653, DateTime 3,154, ActionPaneTab 2,678, '
        + 'MenuButton 1,637, Container 1,306, SegmentedEntry 1,167, Image 1,022, DropDialogButton 771, '
        + 'Int64 769, ButtonSeparator 594, Time 475, RadioButton 327, Tree 262, ListView 161, '
        + 'Table 42, Guid 36, Progress 26, ListBox 25. Each is spelled AxForm<Kind>Control in the XML',
      'The XML element name is not derivable from the type name in two places, and both are silent '
        + 'failures: an integer control is AxFormIntegerControl, NOT AxFormIntControl; and an ENUM field '
        + 'binds to AxFormComboBoxControl, not to anything called Enum. An unmapped type falls back to a '
        + 'String control over the data, which builds and shows the wrong editor',
    ],
    examples: [
      {
        label: 'The four refresh verbs, which are not interchangeable',
        code: `FormDataSource custTable_ds = element.dataSource(formDataSourceStr(CustTable, CustTable));

custTable_ds.reread();          // this row, from the database
custTable_ds.refresh();         // redraw from the cache, no database
custTable_ds.research(true);    // re-run the query, KEEP the position
custTable_ds.executeQuery();    // re-run and reload; position is lost`,
      },
      {
        label: 'Per-field state, and where it is NOT',
        code: `// Every control bound to the field, which is usually what was meant:
custTable_ds.object(fieldNum(CustTable, AccountNum)).allowEdit(false);

// Just this one control:
element.control(element.controlId('CustTable_AccountNum')).allowEdit(false);`,
      },
    ],
    related: ['formrun-lifecycle', 'form-patterns', 'lookups'],
  },
  {
    id: 'form-adaptor-tests',
    title: 'Testing a form through its FormAdaptor',
    keywords: ['form adaptor', 'formadaptor', 'ui test', 'form test', 'buttonadaptor', 'gridadaptor',
      'attach', 'dispatched form', 'scenario test'],
    summary:
      'A form cannot be driven from a SysTest directly, but every form ships a generated adaptor that '
      + 'can. Read from the AOT on a VM (2026-09-03): 6,480 *FormAdaptor classes, one per form, in the '
      + 'dedicated *FormAdaptor packages.',
    rules: [
      'There is an adaptor for essentially every form — 6,480 of them, generated, living in packages '
        + 'named after the source package plus FormAdaptor (CustTableFormAdaptor is in '
        + 'ApplicationSuiteFormAdaptor, not ApplicationSuite). Your model must reference that package, '
        + 'and it is a different reference from the one that gives you the form',
      'Two ways in, and the census says which: attach 252 uses across 52 files, open 187 across 50. '
        + 'attach() binds to a form that is ALREADY open — the shape a scenario test uses after '
        + 'navigating — while open()/open<FormName>() launches one. The per-menu-item openers '
        + '(openCustTableListPage, openCustTableDetails, …) each take the record and a FormViewOption, '
        + 'so a test can land on the exact page a user would',
      'The adaptor is enormous and that is the point: CustTableFormAdaptor has 890 methods, 94 of them '
        + 'inherited from FormAdaptor. The generated ones are named after the CONTROLS — NewCustomer() '
        + 'returns a ButtonAdaptor, a group returns a GroupAdaptor — so the test reads like the screen '
        + 'rather than like the metadata',
      'The base gives the verbs a test needs regardless of form: save(boolean refreshAfterSave), '
        + 'isOpen(), canEdit(), canSwitchViewMode(), and invokeCommand(str, Map, container) for anything '
        + 'without a generated accessor',
      'These are SCENARIO tests, not unit tests, and they cost accordingly: a form adaptor drives the '
        + 'real form through a dispatcher, so it needs a running environment and it is slow. Test a '
        + 'validation rule on the TABLE and a wrapper through its BASE class; reach for an adaptor only '
        + 'when the behaviour under test genuinely lives in the form — an enable/disable rule, a '
        + 'datasource link, a button that must be hidden',
    ],
    related: ['unit-testing', 'form-runtime-api', 'systest-attributes'],
  },
  {
    id: 'systest-attributes',
    title: 'SysTest attributes: filtering, isolation and dependencies',
    keywords: ['systest attribute', 'systestcheckintest', 'systestgranularity', 'systesttransaction',
      'test isolation', 'rollback', 'systestcasedatadependency', 'configuration key', 'test filter',
      'systestcaseusesingleinstance', 'automatic number sequences', 'systestcategory', 'systestrow'],
    summary:
      'Attributes decide whether a test RUNS, what it may touch, and whether its writes survive. '
      + 'The set is large but the used set is small: a census of the 884 shipped classes whose name carries "test" '
      + '(2026-09-02) found a SysTest attribute in 339 of them, ten in real use, and most of the documented '
      + 'catalogue in none at all.',
    rules: [
      'Write the SHORT name. Every attribute class is named ...Attribute, and X++ lets you drop the '
        + 'suffix — shipped code overwhelmingly does: SysTestCheckInTest 1,622 uses vs '
        + 'SysTestCheckInTestAttribute 2; SysTestMethod 336 vs SysTestMethodAttribute 8. Both compile. '
        + 'The name is also case-insensitive, and shipped code proves it by accident: SysTestCheckInTest, '
        + 'SysTestCheckinTest and SysTestCheckIntest all appear and all build',
      'What shipped tests ACTUALLY carry, by use (census of 488 classes): [SysTestCheckInTest] 1,878 '
        + 'across ~300 classes — the check-in filter, and by far the most common; [SysTestMethod] 344; '
        + '[SysTestGranularity(SysTestGranularity::Unit)] 165 across 144 classes — nearly every class has '
        + 'one; [SysTestCaseConfigurationKeyConstraint(<key>)] 75; [SysTestCaseUseSingleInstance] 28; '
        + '[SysTestCaseAutomaticNumberSequences] 23; [SysTestTarget] 19; [SysTestCaseDataDependency] 9; '
        + '[SysTestTransaction] 3; [SysTestSecurity] 1',
      'Placement is not free choice, and the census settles it. CLASS level: SysTestTarget (19 of 19), SysTestGranularity (135 of 136), SysTestCaseConfigurationKeyConstraint (75 of 75), SysTestCaseUseSingleInstance (28 of 28), SysTestCaseAutomaticNumberSequences (22 of 23), SysTestCaseDataDependency (9 of 9). METHOD level: SysTestMethod (344 of 344) and SysTestCheckInTest (1,616 of 1,622 — it marks which TESTS run at check-in, so it belongs beside SysTestMethod). The class block is written STACKED across lines, one attribute per line inside a single pair of brackets separated by commas — that is the shipped shape, and stacking SEPARATE bracket pairs on a method is a compile error (validator ATTR003)',
      'Attributes the catalogue lists and shipped tests do NOT use: SysTestCategory, SysTestRow '
        + '(data-driven), SysTestFixture, SysTestKey, SysTestInactiveTest, SysTestPriority, SysTestOwner, '
        + 'SysTestAreaPath, SysTestCaseDemoDataDependency, SysTestCaseCompanyData, '
        + 'SysTestCaseCountryRegionDependency, SysTestCaseNumSeqModuleDependency / '
        + 'SysTestCaseNumSeqTypeDependency, SysTestCaseDependsOnReport / SysTestCaseDependsOnBatch — zero '
        + 'occurrences each. The classes exist and compile; there is simply no shipped precedent, so treat '
        + 'them as a last resort rather than the idiom',
      'Constructor arguments, read from the classes: SysTestGranularity(SysTestGranularity _type) with '
        + 'Unit | Component | Integration | BusinessCycle; '
        + 'SysTestCaseConfigurationKeyConstraint(ConfigurationKeyName _requiredConfigurationKey); '
        + 'SysTestCaseUseSingleInstance(boolean _useSingleInstance = true); '
        + 'SysTestCaseAutomaticNumberSequences(boolean _useRuntimeDetectionAndAutomaticSetup = true, '
        + 'boolean _verboseNumberSequenceCreation = false); '
        + 'SysTestCaseDataDependency(SelectableDataArea _dataArea = defaultDataArea); '
        + 'SysTestTransaction(TestTransactionMode _mode, boolean _testCaseDataLeakDetection = false). '
        + 'SysTestCheckInTest takes NO arguments — it extends SysTestFilterAttribute and has no members',
      'Isolation: TestTransactionMode is None | AutoRollback | LegacyRollback | '
        + 'LegacyRollbackWithUpdateTracking. AutoRollback is the one to reach for — the test writes, the '
        + 'framework rolls back, and the next test sees a clean database. TestTransactionMode::None means '
        + 'your writes SURVIVE the run, so a test that uses it and does not clean up poisons every test '
        + 'after it',
      'Do NOT use SysTestSuiteCompanyIsolateClass or SysTestSuiteCompanyIsolateMethod. Both are marked '
        + '[SysObsolete] in the shipped class — "This suite type is obsolete. Please use SysTestSuite '
        + 'directly" (dated 2014). Company isolation belongs in the test, via changecompany or a data '
        + 'dependency, not in a suite type',
      'A test class needs no attribute at all to run: [SysTestMethod] on the methods and extends '
        + 'SysTestCase is the whole minimum. Every attribute above narrows or configures, so add one '
        + 'because a specific thing is true — a configuration key gates the code, a number sequence is '
        + 'needed — and not as ceremony',
    ],
    examples: [
      {
        label: 'The shape shipped tests actually use',
        code: `[
SysTestTarget(classStr(PriceDisc), UtilElementType::Class),
SysTestGranularity(SysTestGranularity::Unit),
SysTestCheckInTest
]
class ConPriceDiscTest extends SysTestCase
{
    [SysTestMethod, SysTestCheckInTest]
    public void testDiscountIsCappedAtTheAgreementLimit()
    {
        // arrange / act / assert
    }
}`,
      },
      {
        label: 'When the code under test is gated by a configuration key',
        code: `[SysTestCaseConfigurationKeyConstraint(configurationKeyStr(LogisticsBasic))]
class ConShipmentRuleTest extends SysTestCase
{
}`,
      },
    ],
    related: ['unit-testing', 'test-data-atl'],
  },
  {
    id: 'test-data-atl',
    title: 'Test data with ATL (Acceptance Test Library)',
    keywords: ['atl', 'acceptance test library', 'test data', 'arrange', 'atldatarootnode',
      'atlentity', 'atlcreator', 'atlspecification', 'test fixture', 'demo data'],
    summary:
      'ATL is the platform answer to "arrange": rather than hand-building a customer, an item and an '
      + 'order with raw buffers, a test asks a tree of data nodes for one. Read from the AOT on a VM '
      + '(2026-09-02): 1,105 ATL data classes, 38 root modules across 4 packages, 351 nodes that hand '
      + 'back a record. 185 of the 784 shipped test classes use it.',
    rules: [
      'The entry point is always AtlDataRootNode::construct(), and that is the ONLY static on it. '
        + 'The class declares exactly one accessor of its own — system(). Every module you would '
        + 'actually reach for (invent, sales, cust, vend, prod, whs, products, purch, ledger, proj, …) '
        + 'arrives on an EXTENSION class in another package. That is why a missing package reference '
        + 'fails on data.invent() and not on AtlDataRootNode: the class resolves and the method does not',
      'The model must reference the ATL packages before any of this compiles: ATLApplicationSuite '
        + '(34 of the 38 modules), AtlPersonnel (hcm), AtlCostAccounting (costAccounting), AtlFoundation '
        + '(the base). Add them to the Descriptor, not to the code',
      'A node hands back an AtlEntity WRAPPER, not a buffer — 107 of the nodes do. The wrapper carries '
        + 'the fluent setters (setCustomerAccount, setDeliveryModeId, …) and .record() is what turns it '
        + 'into the table buffer. So the arrange line is '
        + 'CustTable customer = data.cust().customers().default().record(); — dropping .record() is a '
        + 'type error, and it is the first mistake everyone makes',
      'default() and createDefault() are NOT the same call. default() hands back the demo-data record '
        + 'and reuses it; createDefault() makes a new one. Master data mostly offers the first, '
        + 'transactions the second — AtlDataSalesOrders has no default() at all, only createDefault() '
        + 'and create(CustAccount). Asking for a "default sales order" and getting an existing one is '
        + 'not something ATL offers',
      'Several nodes can produce the same buffer and they are not interchangeable: SalesTable comes from '
        + 'both sales().salesOrders() and sales().returnOrders(). Pick by the business meaning, not by '
        + 'the type',
      'ATL is arrange, not assert. The assertion side is ordinary SysTestCase asserts; '
        + 'AtlSpecifications (75 uses) and AtlInfologValidator (72) are the two helpers shipped tests '
        + 'reach for when the assertion is about a specification or an expected infolog',
      'ATL does not cover custom tables. It knows the tables Microsoft shipped nodes for; for a table '
        + 'in your own model the arrange is an ordinary buffer with initValue(), and that is not a '
        + 'second-class answer — it is the only one',
    ],
    examples: [
      {
        label: 'The arrange block',
        code: `AtlDataRootNode data = AtlDataRootNode::construct();
CustTable         customer = data.cust().customers().default().record();
InventTable       item     = data.invent().items().default();

// The wrapper is where the fluent setters live, so keep it when you need one:
AtlEntityCustomer entity   = data.cust().customers().createDefault();
entity.setDeliveryModeId('Air');`,
      },
    ],
    related: ['unit-testing', 'systest-attributes'],
  },
  {
    id: 'tdd-workflow',
    title: 'The TDD loop in D365FO: what to test, and how to know the test works',
    keywords: ['tdd', 'red green', 'test first', 'what to test', 'arrange act assert', 'aaa',
      'empty assert', 'red phase', 'test strategy', 'when not to test'],
    summary:
      'Process, not API — the API is in unit-testing and systest-attributes. This is what to test for '
      + 'each kind of artifact, the shape a test takes, and the one habit that separates a test suite '
      + 'from a suite-shaped decoration.',
    rules: [
      'RED FIRST, and red means a FAILING ASSERTION, never a broken file. The build must be clean in '
        + 'both phases; a compile error produces no test document at all and proves nothing. This is '
        + 'recorded rather than asserted: eval case L2-tdd-red-green-cycle commits both runs of one '
        + 'cycle — the same test against an unfinished implementation (Expected: 10; Actual: 0) and then '
        + 'against a fixed one, with nothing about the test changed between them',
      'A green document alone cannot tell a working test from an empty one. That is the whole reason to '
        + 'watch it fail once: an assertion that has never failed has not been observed to do anything. '
        + 'If you inherit a suite you did not see go red, break the behaviour on purpose once and watch',
      'What to test, by artifact kind — each one observes the behaviour somewhere different, and the '
        + 'shapes are not interchangeable: a TABLE rule through a buffer and validateWrite (verdict AND '
        + 'infolog message, plus an accepting case); a CoC wrapper through the BASE class, never the '
        + '_Extension, because CoC is transparent and a test naming the wrapper passes with next never '
        + 'reached; an EVENT HANDLER by performing the write and reading back what it changed, since a '
        + 'handler fires out of band and returns nothing; a SYSOPERATION service called directly with a '
        + 'hand-built contract, no controller and no batch; a REPORT DP through parmDataContract and '
        + 'processReport with the staged rows read back',
      'Arrange, act, assert — and the arrange is where D365FO differs from other languages. Prefer a raw '
        + 'buffer with initValue() for a table in your own model; use ATL when the fixture is a customer, '
        + 'an item or an order Microsoft ships a node for. Validation tests usually need NO saved row at '
        + 'all, because table rules run on an unsaved buffer',
      'Name the test after the RULE, not the method: testRejectsADowngrade, not testValidateWrite. The '
        + 'name is what a failing run shows first, and shipped code agrees that a method marked [SysTestMethod] '
        + 'needs no test prefix — only 8 of 336 shipped [SysTestMethod] methods are even called test*',
      'When a SysTest is the WRONG tool: layout and RDL (the golden oracle covers the document, and the '
        + 'renderer is where a bad design fails); metadata-only objects with no behaviour; and anything '
        + 'whose assertion would be "it did not throw" — that is a smoke check, and saying so honestly '
        + 'beats dressing it as a test',
      'A test that asserts nothing passes forever. Validator TST003 warns about it, and the bar it uses '
        + 'is deliberately generous: ANY assert*() counts, including a domain helper, plus '
        + 'parmExceptionExpected for the throwing case. On shipped code that warning fires on 3% of test '
        + 'methods',
    ],
    related: ['unit-testing', 'systest-attributes', 'test-data-atl'],
  },
  {
    id: 'unit-testing',
    title: 'X++ Unit Testing (SysTestCase / SysTestSuite)',
    keywords: ['unit test', 'systestcase', 'systestsuite', 'systest', 'test', 'assert', 'testmethod',
      'mock', 'stub', 'systestcasestub', 'testautomation', 'atl', 'acceptance test library',
      'systesttarget', 'test data', 'red first', 'tdd'],
    summary:
      'X++ unit tests extend SysTestCase. They run in a fresh database transaction that is always rolled back, ' +
      'ensuring tests are isolated. Run in Visual Studio → Test Explorer or via SysTestSuite.',
    rules: [
      'assertNotNull on a TABLE BUFFER is not the assertion it reads as. The parameter is Object, an empty buffer boxes to null, and the runtime reports "Assertion failed! (Expected: not null; Actual: null)" — so it tests whether the last select found a row, never whether the accessor returned a buffer. VM-verified 2026-09-02 on a report data provider. Assert the ROWS instead: a count, a RecId, or a field value',
      'The RED run is the half of the loop that carries the evidence: it proves the assertions can fail at all. A suite that has only ever been seen green may be asserting nothing. The scaffold ends every method in this.fail(...) for exactly this reason, and run_systest_class confirms the red phase once and then goes quiet',
      'Test class: extends SysTestCase, which ships in ApplicationFoundation and itself extends SysTestAssert — '
        + 'the asserts are inherited, not a separate class. The test class must be in the same model as the code '
        + 'under test, or in a test model that references it',
      'Test methods: public void, no parameters, marked [SysTestMethod] or named test…. A method with neither is not run and nothing says so',
      'Setup/teardown: override setUp() and tearDown() — called before/after EACH test method',
      'Assertions (inherited from SysTestAssert): assertEquals, assertNotEqual, assertEquivalent, assertNotEquivalent, assertTrue, assertFalse, assertNull, assertNotNull, assertSame, assertNotSame, assertObjectEquals, assertRealEquals, assertUTCDateTimeEquals, fail',
      'Expected exceptions: this.parmExceptionExpected(true [, message [, messageIsRegEx]]) before the call that must throw — assertExpectedException does not exist. clearExceptionExpected() resets it',
      'SysTestSuite groups SysTestCase classes; override createSuite() on the test case to pick a variant. The AOT carries SysTestSuite, SysTestSuiteCompanyIsolateClass, SysTestSuiteCompanyIsolateMethod, SysTestSuiteCompIsolateClassWithTts, SysTestSuiteTTS, SysTestSuiteNoCleanup, SysTestSuiteActor and SysTestSuiteProvider — but the two company-isolating ones are OBSOLETE. Compiler-verified: returning a SysTestSuiteCompanyIsolateClass builds with "\'SysTestSuiteCompanyIsolateClass\' is obsolete: \'This suite type is obsolete. Please use SysTestSuite directly\'". Return a plain SysTestSuite unless you have a reason not to; the per-test transaction rollback already isolates the data',
      'Filtering and selection attributes that exist: [SysTestMethod], [SysTestCheckInTest] / [SysTestNonCheckInTest], [SysTestInactiveTest], [SysTestTarget], [SysTestGranularity], [SysTestRow(...)] and [SysTestRowInactive(...)] for data-driven rows (10.0.25+), [SysTestCaseDataDependency], [SysTestCaseUseSingleInstance], [SysTestFeatureDependency], [SysTestFixture], [SysTestKey], [SysTestSecurity], [SysTestTransaction]. [SysTestCategory], [SysTestOwner], [SysTestPriority] and [SysTestAreaPath] live in TestEssentials, so the test model must reference it. There is NO SysTestCaseAutoRollback attribute — rollback is the framework default',
      'Those attributes go in ONE bracket when a method needs more than one — [SysTestMethod, SysTestCheckInTest] — because two bracketed LINES on a method is a parse error, not a resolution error: xppc answers "Invalid token \'[\'" and abandons the file. The list above is a menu, not a stack (validate_code catches it as ATTR003)',
      '[SysTestPriority] takes an INT, not a string: [SysTestPriority(1)]. [SysTestPriority(\'1\')] is refused with "Cannot implicitly convert from type \'str\' to type \'int\'" — while [SysTestOwner] and [SysTestAreaPath] beside it do take strings, so the bracket looks uniform and is not',
      'Transaction rollback: all DML in a test is rolled back after each test — no cleanup needed for DB state',
      'For methods that call ttsbegin internally: wrap test in try/catch and expect a clean state',
      'Mock dependencies: use delegation pattern or extract interfaces — X++ has no built-in mocking framework',
      'Naming convention: <ClassName>Test (e.g. MyServiceTest) — matches the repo systests and the testing topic; avoid mixing the <ClassName>_Test variant in the same model',
      'Attributes: [SysTestMethod] is optional when the method name starts with "test", and required otherwise',
      'Run tests: Visual Studio → Test → Run All Tests, or SysTestSuite.run() in a batch job',
      '[SysTestTarget] takes the element TYPE as its second argument, not a method name: '
        + '[SysTestTarget(classStr(MyHelper), UtilElementType::Class)] — and UtilElementType::Table for a table\'s rules',
      'ATL (Acceptance Test Library) is the integration-test half, and it is a separate reference: the entry point is '
        + 'AtlDataRootNode::construct(), navigation is data.invent()/data.sales()/… and the concepts are '
        + 'Creators/Commands/Queries/Specifications (the AtlCommand* family). There is NO AtlScenario and NO AtlDataHelper class. '
        + 'The test model must reference the ATL packages before any of it compiles',
      'RED FIRST: write the test before the behaviour and RUN it — a test that passes on its first run has proven nothing about the assertion inside it. The scaffold generate_object(mode="pattern", pattern="systest", name=<TargetClass>) emits exactly that: one [SysTestMethod] per target method, each ending in this.fail(...) until you write the assertion',
      'The loop the server supports: prepare(mode="test", objectName=<TargetClass>) → generate_object(pattern="systest") → d365fo_file(action="create") → build_d365fo_project (must COMPILE — red means a failing assertion, not a broken file) → run_systest_class (expect failures) → implement → build → run again (expect green) → run_bp_check',
      'run_systest_class reports per METHOD: it parses the /xml: document the runner writes (SysTestListenerXML: test-case/@name, @success and a failure/message child), so a green run is not mis-read as failed because a method is called testErrorHandling',
    ],
    examples: [
      {
        label: 'Basic SysTestCase',
        code: `/// <summary>
/// Unit tests for MyService.
/// </summary>
class MyServiceTest extends SysTestCase
{
    MyService service;

    public void setUp()
    {
        super();
        service = new MyService();
    }

    public void testCalculateDiscount_Zero()
    {
        // Arrange
        AmountMST amount = 1000;

        // Act
        AmountMST discount = service.calculateDiscount(amount, 0);

        // Assert
        this.assertEquals(0, discount,
            'Discount should be 0 when rate is 0');
    }

    public void testCalculateDiscount_TenPercent()
    {
        AmountMST discount = service.calculateDiscount(1000, 10);
        this.assertEquals(100, discount, '10% of 1000 = 100');
    }

    public void testCalculateDiscount_NegativeAmount()
    {
        // Negative amount should throw an exception
        try
        {
            service.calculateDiscount(-100, 10);
            this.fail('Expected an exception for negative amount');
        }
        catch (Exception::Error)
        {
            // Expected — test passes
        }
    }
}`,
      },
    ],
    related: ['transactions', 'error-handling', 'testing'],
  },

  // ── Telemetry & Logging ─────────────────────────────────────────────────
  {
    id: 'telemetry',
    title: 'Telemetry, Logging & SysInfoLog',
    keywords: ['telemetry', 'logging', 'sysinfolog', 'infolog', 'info', 'warning', 'error', 'checkfailed', 'eventlog', 'application insights', 'syscustomattribute'],
    summary:
      'D365FO uses SysInfoLog for user-visible messages and Application Insights telemetry for monitoring. ' +
      'Structure log output carefully — Copilot and users read infolog messages to diagnose issues.',
    rules: [
      'info("message"): informational message shown to user in infolog',
      'warning("message"): amber warning — operation completed but user should be aware',
      'error("message"): red error — operation failed, return false from validate methods',
      'checkFailed("message"): same as error() but returns false — use in validateWrite()',
      'Global::error/warning/info: same as bare functions (Global:: prefix is valid but redundant)',
      'To capture infolog output programmatically (testing/logging): snapshot infolog.infologData() and walk it with SysInfologEnumerator::newData() — there is no SysInfoLogScope class',
      'NEVER use print statement — it only shows in job output, not infolog',
      'Structured telemetry: SysApplicationInsightsTelemetryLogger::instance() (package MonitoringAndTelemetry, add the model reference) with trackEvent(SysApplicationInsightsEventTelemetry::newFromEventIdName(id, name)), trackMetric(id, value), trackMetricWithDimensions(…), trackTrace(…) and trackException(…). SysGlobalTelemetry.logEvent/logMetric/logTrace are OBSOLETE since 12/2023, and there is no SysTelemetry class',
      'A custom property on an event is a class: extend SysApplicationInsightsProperty, return [key, SysApplicationInsightsComplianceDataType::SystemMetadata] from initialize(), and pass an instance to addProperty(). By default only SystemMetadata and OII are sent, not CustomerContent or EUPI',
      'BatchHeader.addRuntimeTask() adds a task to the job that is running (see the parallel batch topic). It gives no progress feedback',
      'Infolog messages in batch: saved to BatchHistory — accessible via Batch jobs > History',
      'NEVER log sensitive data (passwords, connection strings, PII) — use masked/hashed values',
    ],
    examples: [
      {
        label: 'Capture infolog output programmatically',
        code: `container               beforeData = infolog.infologData();
container               produced;
SysInfologEnumerator    enumerator;
SysInfologMessageStruct msgStruct;

myService.doSomething();

// Everything the service added since the snapshot
produced   = conDel(infolog.infologData(), 1, conLen(beforeData));
enumerator = SysInfologEnumerator::newData(produced);

while (enumerator.moveNext())
{
    msgStruct = SysInfologMessageStruct::construct(enumerator.currentMessage());

    // currentException() returns the severity as an Exception value
    // (Exception::Info / Warning / Error), NOT a SysInfologLevel.
    info(strFmt('[%1] %2', enumerator.currentException(), msgStruct.message()));
}`,
      },
    ],
    related: ['error-handling', 'sysoperation'],
  },

  // ── Global Address Book (GAB) ───────────────────────────────────────────
  {
    id: 'global-address-book',
    title: 'Global Address Book (GAB) — DirPartyTable, DirPartyPostalAddress',
    keywords: ['gab', 'global address book', 'dirpartytable', 'dirperson', 'dirorganization', 'dirpartypostaladdress', 'logisticspostaladdress', 'dirpartylocation', 'address', 'party', 'contact'],
    summary:
      'D365FO manages all parties (persons, organizations) through DirPartyTable. Every customer, vendor, worker etc. ' +
      'links to a DirPartyTable record via a Party field (RecId). Do NOT store addresses directly on your custom table — ' +
      'always use GAB APIs.',
    rules: [
      'Every entity with a real-world address (customer, vendor, worker) has a DirPartyTable record via a Party field',
      'To read postal address: use LogisticsPostalAddress joined through DirPartyLocation',
      'To read contact info (email, phone): use LogisticsElectronicAddress joined through DirPartyLocation',
      'DirPartyType enum: Person | Organization | Team — use dirPartyType() method to check',
      'To create a Party: use DirPartyTable::createNew(DirPartyType::Organization) or DirPersonName for persons',
      'NEVER insert into DirPartyTable directly — always use the DirPartyTable static helper methods',
      'To link your custom table to GAB: add a Party field (EDT: DirPartyRecId), set RefTableId, RefRecId',
      'DirPartyPostalAddressView is a convenient view for reading the primary address',
      'High-level create/update APIs live on the DirParty class (constructFromPartyRecId, constructFromCommon, createOrUpdatePostalAddress, createOrUpdateContactInfo) and DirPartyTable::createNew — there is NO GlobalAddressBookHelper or DirPartyService class',
    ],
    examples: [
      {
        label: 'Read primary postal address for a party',
        code: `// Read primary postal address via DirPartyPostalAddressView
DirPartyRecId       partyRecId = custTable.Party;
DirPartyPostalAddressView addrView;

select firstonly addrView
    where addrView.Party    == partyRecId
       && addrView.IsPrimary == NoYes::Yes;

str street  = addrView.Street;
str city    = addrView.City;
str country = addrView.CountryRegionId;`,
      },
      {
        label: 'Read primary email address',
        code: `// Read primary email using LogisticsElectronicAddress
DirPartyRecId               partyRecId = vendTable.Party;
LogisticsElectronicAddress  email;
DirPartyLocation            partyLocation;

select firstonly email
    where email.Type == LogisticsElectronicAddressMethodType::Email
    exists join partyLocation
        where partyLocation.Location  == email.Location
           && partyLocation.Party     == partyRecId
           && partyLocation.IsPrimary == NoYes::Yes;

str emailAddr = email.Locator;`,
      },
    ],
    related: ['data-entities', 'number-sequences'],
  },

  // ── SysExtension Framework ──────────────────────────────────────────────
  {
    id: 'sysextension',
    title: 'SysExtension Framework — plug-in pattern without if/else chains',
    keywords: ['sysextension', 'sysextensionappclassfactory', 'sysextensioniattribute', 'sysattribute', 'plugin', 'plug-in', 'factory', 'decorator', 'extensible enum', 'sysplugin', 'syspluginfactory', 'exportmetadata', 'exportmetadataattribute'],
    summary:
      'SysExtension allows registering and resolving implementations keyed by an extensible enum without modifying ' +
      'the base code. Replaces if/switch chains. Consists of: a base class or interface, an extensible enum, a ' +
      'factory ATTRIBUTE class (extends SysAttribute implements SysExtensionIAttribute) that each concrete class ' +
      'is decorated with, and a lookup via SysExtensionAppClassFactory.',
    rules: [
      'Define an interface (or abstract base class) for the strategy: interface IMyStrategy { void execute() { } }',
      'Create an extensible enum (IsExtensible true) with one value per strategy',
      'Write ONE factory attribute per strategy family: `class MyProcessorAttribute extends SysAttribute implements SysExtensionIAttribute`, taking the enum value in new() and returning a unique parmCacheKey()',
      'Decorate each concrete class with that attribute: [MyProcessorAttribute(MyProcessorType::Express)]',
      'Resolve at runtime: SysExtensionAppClassFactory::getClassFromSysAttribute(classStr(MyProcessorBase), new MyProcessorAttribute(_type))',
      'The second framework is SysPlugin, and the two do not mix: SysPluginFactory finds a class by .NET attributes, SysExtensionAppClassFactory by the SysExtensionIAttribute you wrote. Use SysPlugin when the base you extend is already resolved that way (its factory calls SysPluginFactory::Instance), SysExtension for a new strategy family of your own',
      'A SysPlugin class carries [ExportAttribute(identifierStr(Dynamics.AX.Application.<BaseOrInterface>)), ExportMetadataAttribute(<key>, <value>)]. Both live in System.ComponentModel.Composition, so the class needs `using System.ComponentModel.Composition;` or the fully qualified name — without either xppc answers "Class \'ExportMetadataAttribute\' was not found. Are you missing a module reference?". They are .NET types, so search and get_object_info do not find them in the AOT',
      'Write the key of ExportMetadataAttribute with an intrinsic, not a string: ExportMetadataAttribute(enumStr(MyProcessorType), MyProcessorType::Express). The lookup must pass the same key and value; a mismatch gives no error, SysPluginFactory::Instance() just returns null, so check for it',
      'Adding a new strategy = new class + new enum value, ZERO changes to base code',
      'Use classStr() / enumStr() — never string literals — for refactor-safety',
      'The base passed to getClassFromSysAttribute may be a class or an interface: classStr() takes both',
      'NEVER use this pattern for a single implementation — only when multiple strategies needed',
    ],
    examples: [
      {
        label: 'SysExtension plug-in pattern',
        code: `// 1. Extensible enum (<IsExtensible>true</IsExtensible> in XML)
// enum MyProcessorType { Standard, Express, Overnight }

// 2. Abstract base the factory resolves against
public abstract class MyProcessorBase
{
    // An abstract method has an empty body, not a semicolon
    public abstract void process(MyTable _record)
    {
    }
}

// 3. Factory attribute — the registration mechanism
class MyProcessorAttribute extends SysAttribute implements SysExtensionIAttribute
{
    MyProcessorType processorType;

    public void new(MyProcessorType _processorType)
    {
        super();
        processorType = _processorType;
    }

    public str parmCacheKey()
    {
        return strFmt('%1;%2',
            classStr(MyProcessorAttribute),
            int2str(enum2int(processorType)));
    }

    public boolean useSingleton()
    {
        return false;
    }
}

// 4. Concrete implementation, decorated with the enum value
[MyProcessorAttribute(MyProcessorType::Express)]
public class MyExpressProcessor extends MyProcessorBase
{
    public void process(MyTable _record)
    {
        // Express processing logic
    }
}

// 5. Factory resolution — no if/switch needed
public static void runProcessor(MyTable _record, MyProcessorType _type)
{
    MyProcessorBase processor = SysExtensionAppClassFactory::getClassFromSysAttribute(
        classStr(MyProcessorBase),
        new MyProcessorAttribute(_type)) as MyProcessorBase;

    if (processor)
    {
        processor.process(_record);
    }
}`,
      },
      {
        label: 'SysPlugin — a class found by its export metadata',
        code: `using System.ComponentModel.Composition;

[ExportAttribute(identifierStr(Dynamics.AX.Application.MyIProcessor)),
 ExportMetadataAttribute(enumStr(MyProcessorType), MyProcessorType::Express)]
public class MyExpressPlugin implements MyIProcessor
{
    public void process(MyTable _record)
    {
        // Express processing logic
    }
}

// The lookup, in the factory class: same key, same value
public static MyIProcessor construct(MyProcessorType _type)
{
    SysPluginMetadataCollection metadata = new SysPluginMetadataCollection();
    metadata.SetManagedValue(enumStr(MyProcessorType), _type);

    return SysPluginFactory::Instance(
        identifierStr(Dynamics.AX.Application),
        classStr(MyIProcessor),
        metadata) as MyIProcessor;      // null when nothing matches
}`,
      },
    ],
    related: ['coc', 'coc-authoring', 'sysoperation'],
    sources: [
      { kind: 'xppc', version: '7.0.7996.33', date: '2026-12-16', note: 'both examples compiled; exports without the using fail' },
      { kind: 'runtime', platform: '10.0.39', date: '2026-12-16', note: 'SysTest: both lookups find their class, a wrong key or value returns null' },
    ],
  },

  // ── Currency / Exchange Rates ───────────────────────────────────────────
  {
    id: 'currency-exchange-rates',
    title: 'Currency & Exchange Rates — ExchangeRateHelper, CurrencyExchangeHelper',
    keywords: ['currency', 'exchange rate', 'exchangeratehelper', 'currencyexchangehelper', 'amount', 'convert', 'amountcur', 'amountmst', 'ledgercurrency', 'transactioncurrency', 'accountingcurrency'],
    summary:
      'D365FO manages currency conversion through ExchangeRateHelper and CurrencyExchangeHelper. ' +
      'Never calculate exchange rates manually — always use the framework APIs to respect ' +
      'company exchange rate configuration.',
    rules: [
      'Use CurrencyExchangeHelper::newExchangeDate(Ledger::current(), rateDate) as the entry point for every conversion — the factory takes a LEDGER RecId + date, not a currency pair',
      'Convert with the calculate* methods on that helper: calculateTransactionToAccounting() (AmountCur → AmountMST), calculateAccountingToTransaction(), calculateTransactionToTransaction()',
      'ExchangeRateHelper is the read-side helper for the rate itself: getExchangeRate1_Static(ledger, currency, date) / getExchangeRate2_Static() — there is no plain getExchangeRate()',
      'Transaction currency (AmountCur) → Accounting currency (AmountMST): use CurrencyExchangeHelper',
      'Accounting currency is defined per legal entity: CompanyInfo::find().CurrencyCode',
      'Exchange rate types: Default, Budget, Cost accounting — always use the type from Ledger setup',
      'NEVER hard-code exchange rates or calculate manually',
      'For subledger transactions: hand the CurrencyExchangeHelper to the posting API (newTransactionAmountDefault), not manual arithmetic',
      'ExchangeRateType table holds the types; ExchangeRate table holds the actual rates',
      'When inserting subledger lines, let SubledgerJournalizer handle the currency conversion',
    ],
    examples: [
      {
        label: 'Convert transaction currency amount to accounting currency',
        code: `// Convert an amount from transaction currency to accounting currency
CurrencyExchangeHelper  exchangeHelper;
CurrencyCode            fromCurrency = salesLine.CurrencyCode;
TransDate               rateDate     = DateTimeUtil::getSystemDate(DateTimeUtil::getUserPreferredTimeZone());
ExchRate                rate;
AmountMST               amountMST;

// The helper is bound to a ledger + a rate date, then reused for every amount
exchangeHelper = CurrencyExchangeHelper::newExchangeDate(Ledger::current(), rateDate);

amountMST = exchangeHelper.calculateTransactionToAccounting(
    fromCurrency,
    salesLine.LineAmount,
    true);                  // _roundResult

// Read-side: the rate itself (e.g. to show it on a form)
rate = ExchangeRateHelper::getExchangeRate1_Static(Ledger::current(), fromCurrency, rateDate);`,
      },
    ],
    related: ['posting-engine', 'financial-dimensions'],
  },

  // ── Alerts / Business Events ────────────────────────────────────────────
  {
    id: 'alerts-business-events',
    title: 'Alerts & Business Events — BusinessEventsContract, EventRule',
    keywords: ['alert', 'business event', 'businesseventscontract', 'businesseventscatalog', 'eventrule', 'eventinbox', 'eventjobcud', 'notification', 'businessevent', 'businesseventsbase'],
    summary:
      'D365FO supports two notification mechanisms: (1) Classic Alerts (user-defined rules on table changes) ' +
      'and (2) Business Events (developer-defined, publishable to Azure Service Bus / Logic Apps / Power Automate). ' +
      'Use Business Events for integration scenarios, Alerts for user-defined notifications.',
    rules: [
      'Business Events: create a class extending BusinessEventsBase with the [BusinessEvents(classStr(<Contract>), name, description, ModuleAxapta::…)] attribute — registration in the catalog is automatic from that attribute, do NOT hand-edit BusinessEventsCatalog. Name and description are label ids WITHOUT the @ (\'ContosoExt:RentCreatedName\')',
      'BusinessEventsContract: data contract class with [DataContract] + [DataMember(...), BusinessEventsDataMember(...)] parm methods for payload',
      'Constructor is private new(); expose a static newFrom<Buffer>() factory and override [Wrappable(false), Replaceable(false)] buildContract()',
      'Trigger the event: MyBusinessEvent::newFrom<Buffer>(buffer).send() — never call the private new() directly',
      'Gating: BusinessEventsConfigurationReader::isBusinessEventEnabled controls whether an event is active for a legal entity',
      'Classic Alerts: driven by EventRule / EventRuleData / EventInbox tables, processed by the EventJobCUD batch class — users configure rules in UI, no code needed',
      'Business Events are visible in System administration > Business events catalog',
      'Enable/disable per legal entity in the catalog; endpoint configured there (Service Bus, etc.)',
      'For unit testing there is no BusinessEventsTestHelper — model against BusinessEventsTestEndpointContract and the SysTest framework',
      'NEVER use direct REST calls for integration — always prefer Business Events for D365FO outbound',
    ],
    examples: [
      {
        label: 'Define and send a Business Event',
        code: `// 1. Contract class
[DataContractAttribute]
public final class MyBusinessEventContract extends BusinessEventsContract
{
    private SalesId salesId;
    private CustAccount custAccount;

    public static MyBusinessEventContract newFromSalesTable(SalesTable _salesTable)
    {
        MyBusinessEventContract contract = new MyBusinessEventContract();
        contract.initialize(_salesTable);
        return contract;
    }

    private void initialize(SalesTable _salesTable)
    {
        salesId     = _salesTable.SalesId;
        custAccount = _salesTable.CustAccount;
    }

    [DataMemberAttribute('SalesId'),
     BusinessEventsDataMember('@SYS114628')]
    public SalesId parmSalesId(SalesId _salesId = salesId)
    {
        salesId = _salesId;
        return salesId;
    }
}

// 2. Business event class
[BusinessEvents(classStr(MyBusinessEventContract),
    'ContosoExt:SalesConfirmedEventName',          // label ids, no @
    'ContosoExt:SalesConfirmedEventDescription',
    ModuleAxapta::SalesOrder)]
public final class MySalesConfirmedBusinessEvent extends BusinessEventsBase
{
    private SalesTable salesTable;

    private void new()
    {
    }

    public static MySalesConfirmedBusinessEvent newFromSalesTable(SalesTable _salesTable)
    {
        MySalesConfirmedBusinessEvent businessEvent = new MySalesConfirmedBusinessEvent();
        businessEvent.salesTable = _salesTable;
        return businessEvent;
    }

    [Wrappable(false), Replaceable(false)]
    public BusinessEventsContract buildContract()
    {
        return MyBusinessEventContract::newFromSalesTable(salesTable);
    }
}

// 3. Send the event (e.g. in postConfirm())
MySalesConfirmedBusinessEvent::newFromSalesTable(salesTable).send();`,
      },
    ],
    related: ['coc', 'sysoperation', 'async-retryable-batch'],
  },

  // ── Electronic Reporting (ER) ───────────────────────────────────────────
  {
    id: 'electronic-reporting',
    title: 'Electronic Reporting (ER) — ERModelMapping, ERFormatMapping, X++ integration',
    keywords: ['er', 'electronic reporting', 'ermodelmapping', 'erformat', 'erformatmapping', 'erformatmappingrun', 'erconfiguration', 'er format', 'er model', 'data model', 'format mapping'],
    summary:
      'Electronic Reporting (ER) is the D365FO framework for configurable business document generation ' +
      '(invoices, SEPA, VAT files). From X++ you can: (1) run an ER format programmatically, ' +
      '(2) expose X++ data to a format by binding a plain class as a model-mapping data source. ' +
      'The model, mapping and format are configured in the UI and are NOT AOT elements.',
    rules: [
      'Run ER format from X++: use ERObjectsFactory to get an ERIFormatMappingRun (note the ERI… prefix — there is no IERFormatMappingRun), then call run()',
      'ERObjectsFactory::createFormatMappingRunByFormatMappingId(ERFormatMappingID, str _fileName, boolean _showPromptDialog, boolean _showInfologMessage, boolean _forceRunDraft) — 5 arguments, all required',
      'Pass parameters: ERModelDefinitionInputParametersAction::addParameter(str, anytype) then applyTo(_parameters), where _parameters comes from formatRun.getDatasourceDefinitionParameters(); run unattended via runUnattended(_parameters)',
      'Many ERI… names (ERIDataSource, ERIModelDefinitionParameters, ERIModelDefinitionParamsAction) are .NET types from Microsoft.Dynamics365.LocalizationFramework, NOT AOT artifacts — search() cannot find them; only ERI… names with an AxClass file (ERIFormatMappingRun, ERIDataSourceProvider) are verifiable',
      'To expose X++ data to a format: write an ORDINARY public class with a static construct() and public parm methods, then bind it in the model mapping as data source type "Dynamics 365 for Operations \\ Class". No interface to implement, no registration — ER reflects over the public members',
      'ERIDataSourceProvider exists but declares only `ERIDataSource getDataSource()` and nothing in the AOT implements it — do not build on it',
      'Every string a format reads must come from a label, and the class DeveloperDocumentation should name the model mapping data source that binds it',
      'NEVER modify ER configurations in code — use ER designer in D365FO UI or import from LCS',
      'ER configurations are stored in ERSolutionTable / ERVendorTable — do NOT touch DB directly',
      'ER classes ARE extensible by CoC (ERParameters, ERInvoicingServiceParameters and others carry class extensions); what cannot be edited in code is the configuration, not the framework',
      'ER format file path: System administration > Electronic reporting > Reporting configurations',
      'Country-specific ER formats loaded via localization features — check ERSolutionRepositoryTable',
      'Choosing the technology: SSRS (RDP) for interactive/analytical documents and print-management output; ER for regulatory and localizable FILES (XML, JSON, TEXT, SEPA, VAT) and formats customers reconfigure without deployment; Business document management (Word/Excel templates on ER) when power users should edit document layouts themselves',
      'SSRS platform notes (2024-26): custom code/assemblies in report properties are unsupported in the cloud service, and embedded drill-through links in service-rendered documents were removed — keep new designs free of both',
    ],
    examples: [
      {
        label: 'Run an ER format from X++ code',
        code: `// Run an ER format programmatically and return the output as a file
using Microsoft.Dynamics365.LocalizationFramework;

public static void runErFormat(ERFormatMappingID _formatMappingId, FilePath _outputPath, str _documentId)
{
    ERIFormatMappingRun formatRun = ERObjectsFactory::createFormatMappingRunByFormatMappingId(
        _formatMappingId,
        _outputPath,        // _fileName
        false,              // _showPromptDialog — false = unattended
        false,              // _showInfologMessage
        false);             // _forceRunDraft

    // Push parameter values through the run's own definition parameters.
    ERModelDefinitionInputParametersAction paramsAction = new ERModelDefinitionInputParametersAction();
    paramsAction.addParameter('DocumentId', _documentId);
    paramsAction.applyTo(formatRun.getDatasourceDefinitionParameters());

    formatRun.run();
}`,
      },
      {
        label: 'Class bound as a model-mapping data source',
        code: `/// <summary>
/// ER binding: model mapping "Demo rental invoice (mapping)" binds this class through its data
/// source "DemoErInvoiceProvider", declared as "Dynamics 365 for Operations \\ Class".
/// </summary>
public class ConDemoErDataProvider
{
    private Num documentId;
    private Amount totalAmount;

    // No base class and no interface: ER reflects over the public members, so
    // anything the format reads must be public — protected state is unreachable.
    public static ConDemoErDataProvider construct()
    {
        return new ConDemoErDataProvider();
    }

    public container getInvoiceTotals(Num _documentId)
    {
        documentId = _documentId;
        // ... aggregate ...
        return [documentId, totalAmount];
    }

    public Num parmDocumentId(Num _documentId = documentId)
    {
        documentId = _documentId;
        return documentId;
    }

    // Every string the format reads comes from a label, never a literal.
    public Description parmTotalsCaption()
    {
        return "@ConDemo:ErInvoiceTotals";
    }
}`,
      },
    ],
    related: ['ssrs-reports', 'print-management'],
  },

  // ── Security: Privileges / Duties granularity ───────────────────────────
  {
    id: 'security-privileges-duties',
    title: 'Security: Privileges, Duties, Roles — granular security chain',
    keywords: ['security', 'privilege', 'duty', 'role', 'securityprivilege', 'securityduty', 'securityrole', 'entrypoint', 'permission', 'access level', 'securyobject', 'hasappliedmenuitem', 'menuitem'],
    summary:
      'D365FO security follows a 3-tier hierarchy: Role → Duty → Privilege → Entry Point (menu item/service/form). ' +
      'Always create BOTH View (read-only) and Maintain (full-access) privilege variants. ' +
      'Duties group related privileges by business function. Roles group duties by job function.',
    rules: [
      'Hierarchy: Role (job function) → Duty (business function) → Privilege (single operation) → Entry Point',
      'Always create two privilege variants: MyObjectView (Read) and MyObjectMaintain (Update+Create+Delete) — the access level is a suffix',
      'Entry point on privilege = menu item name; access level: Read | Create | Update | Delete | Correct | View | NoAccess',
      'Duty: groups related privileges for a business task (e.g. "Maintain customer invoices")',
      'Role: assigned to user; groups duties for a complete job function (e.g. "Accounts receivable clerk")',
      'Use generate_object(mode="pattern", pattern="security-privilege") to generate both View and Maintain XML pairs',
      'Privilege XML: AxSecurityPrivilege folder; Duty XML: AxSecurityDuty; Role XML: AxSecurityRole',
      'NEVER use objectType="security-privilege" for duties — each maps to a different AOT folder',
      'To check user access in code: hasMenuItemAccess(menuItemDisplayStr(X), MenuItemType::Display), a global function. The method of the same name on SecurityRights is not static and takes other arguments',
      'For table-level security: use XDS (Extensible Data Security) policies — AxSecurityPolicy XML',
      'Table permissions on privilege define column-level access; use Field Permissions for column masking',
    ],
    examples: [
      {
        label: 'Check security access in X++',
        code: `// Check if current user has access to a menu item
if (hasMenuItemAccess(
        menuItemDisplayStr(MyCustomForm),
        MenuItemType::Display))
{
    // User has access
    element.design().visible(true);
}
else
{
    element.design().visible(false);
}

// Check table-level access (read permission)
if (hasTableAccess(tableNum(MyCustomTable), AccessType::View))
{
    // Has at least read access to MyCustomTable
}`,
      },
      {
        label: 'Privilege XML structure (View variant)',
        code: `<?xml version="1.0" encoding="utf-8"?>
<AxSecurityPrivilege xmlns:i="...">
  <Name>MyCustomTableView</Name>
  <Label>@MyModel:MyCustomTableView</Label>
  <EntryPoints>
    <AxSecurityEntryPointReference>
      <Name>MyCustomForm</Name>
      <Grant>
        <Read>Allow</Read>
      </Grant>
      <ObjectName>MyCustomForm</ObjectName>
      <ObjectType>MenuItemDisplay</ObjectType>
      <Forms />
    </AxSecurityEntryPointReference>
  </EntryPoints>
</AxSecurityPrivilege>`,
      },
    ],
    related: ['coc', 'data-entities', 'security'],
  },

  // ── SSRS Reports ────────────────────────────────────────────────────────
  {
    id: 'ssrs-reports',
    title: 'SSRS Reports (DP → TmpTable → RDL)',
    keywords: ['ssrs', 'report', 'rdl', 'dp class', 'data provider', 'srsreportdataproviderbase', 'contract',
               'controller', 'design', 'ssrsreportstr', 'preprocess', 'dataset', 'multi-dataset', 'output menu item'],
    summary:
      'D365FO SSRS reports use: TmpTable (TempDB) → DataContract → DP class → Controller → AxReport with RDL design. ' +
      'The scaffolded design is always named "Report"; ssrsReportStr is compile-time checked against it.',
    rules: [
      'Barcode on a report is ENCODED, never formatted. Barcode::construct(BarcodeType::Code128) then barcode.string(true, value) then barcode.encode() then barcode.barcodeStr(). The trap is string(): its signature is string(boolean _set = false, str _string = <empty>, BarcodeContentType _t = ...), so the one-argument call string(value) does not compile and string() alone is a GETTER — the two-argument form is the setter. barcodeStr() carries the start/stop characters a scanner needs; barcodeStrHR() is the human-readable text. The column MUST render in barcode.defaultFont() or it is unreadable ink no build can catch. Shipped types: NoBarcode, EAN128, Code39, Interleaved2of5, Code128, UPCA, UPCE, EAN13, EAN8, PDF417, Maxicode. VM-verified 2026-09-02',
      'The company logo is a CONTAINER, not a path or a URL: CompanyImage::findByRecord(CompanyInfo::find()).Image, copied straight onto a container field on the temp table. CompanyImage also carries HasImage and ImageType. In the design it binds to an Image element with Source=Database. Type that field with the Bitmap EDT (fieldType="Bitmap"), which is what a shipped report temp table uses for exactly this',
      'A container field normally carries a container EDT, and the census says so: of 332 container fields in shipped tables 280 have one — Bitmap 64 (spelled both Bitmap and BitMap, one case-insensitive EDT), Blobdata 33, InfologData 23, CryptoBlob 12 — and only 52 are bare. The word Container is a PRIMITIVE type name and never an EDT name, so passing it as one is refused. A bare container field is legal but draws BPErrorTableFieldNotDefinedUsingType, so reach for the EDT first. Censused 2026-09-02',
      'Translating a contract parameter into a query range has shipped helpers — SrsReportHelper::addParameterValueRangeToQuery, addFromAndToDateRangeToQuery, addDateTimeRangeToQuery, addFromAndToValueRangeToQuery, addPerDateRangeToQuery, addYesNoRangeToQuery, addSkipZeroRangeToQuery. They handle the empty/blank cases that hand-written SysQuery::range calls get wrong, and none of the names is guessable',
      '6 objects: TmpTable (TempDB), Contract (DataContractAttribute), DP (extends SrsReportDataProviderBase), Controller (extends SrsReportRunController), AxMenuItemOutput, AxReport XML with RDL design',
      'Scaffold ALL of them in one call: generate_object(mode="scaffold", objectType="report", name=..., fieldsHint=..., contractParams=[...]) — never hand-author the AxReport XML/RDL',
      'TmpTable: MUST be TableType=TempDB (NOT InMemory) — required for SSRS data connection',
      'DP class: [SrsReportParameterAttribute(classStr(MyReportContract))], processReport() fills TmpTable',
      'DP getter: [SRSReportDataSetAttribute(tableStr(MyReportTmp))] public MyReportTmp getMyReportTmp() — one getter per dataset; extra datasets via additionalDatasets=[...] in the scaffold',
      'Controller main(): controller.parmReportName(ssrsReportStr(MyReport, Report)) — every scaffolded AxReport names its design "Report"; ssrsReportStr is compile-time checked, so any other design name (e.g. "Design") fails the build',
      'Long-running report (>10 min interactive SSRS timeout)? Scaffold with preProcess=true → DP base class becomes SrsReportDataProviderPreProcessTempDB (data staged on the AOS before rendering, into the TempDB tmp table; [SrsReportParameterAttribute] stays)',
      'Print-management output: scaffold with controllerType="printMgmt" → controller base becomes SrsPrintMgmtController; the scaffold implements its abstract runPrintMgmt() and an initPrintMgmtReportRun() with PrintMgmtReportRun::construct(...) placeholders — see print-management topic',
      'RDL layout options: designStyle="SimpleList" (default) or "GroupedWithTotals" (row group + SUM totals); query-based DP via aotQuery=...; pre-fill contract from caller record via callerTableName=...',
      'AxReport XML: DataSet with DataSourceType=ReportDataProvider, Query=SELECT * FROM DPClass.TmpTable',
      'For existing reports, use get_object_info(objectType="report", name=...) — NEVER read report XML with PowerShell',
    ],
    examples: [
      {
        label: 'DP class — fills the TmpTable dataset',
        code: `[SrsReportParameterAttribute(classStr(MyReportContract))]
public class MyReportDP extends SrsReportDataProviderBase
{
    MyReportTmp tmpTable;

    [SRSReportDataSetAttribute(tableStr(MyReportTmp))]
    public MyReportTmp getMyReportTmp()
    {
        select * from tmpTable;
        return tmpTable;
    }

    public void processReport()
    {
        MyReportContract contract = this.parmDataContract() as MyReportContract;
        date fromDate = contract.parmFromDate();

        delete_from tmpTable;

        insert_recordset tmpTable (ItemId, Qty)
            select ItemId, Qty
            from MySourceTable
            where MySourceTable.TransDate >= fromDate;
    }
}`,
      },
      {
        label: 'Controller — design name must match the AxReport design',
        code: `public class MyReportController extends SrsReportRunController
{
    public static void main(Args _args)
    {
        MyReportController controller = new MyReportController();
        // 'Report' is the design name inside the scaffolded AxReport — compile-time checked
        controller.parmReportName(ssrsReportStr(MyReport, Report));
        controller.parmArgs(_args);
        controller.startOperation();
    }
}`,
      },
    ],
    related: ['temp-tables', 'sysoperation', 'print-management', 'ssrs-contracts', 'ssrs-rdp-preprocess', 'ssrs-ui-builder'],
  },
  {
    id: 'axreport-anatomy',
    title: 'The AxReport document — datasets, parameters and the design, as metadata',
    keywords: [
      'axreport', 'report metadata', 'report parameter', 'axreportparameterbase', 'uservisibility',
      'allowblank', 'nullable', 'multivalue', 'promptstring', 'datasourcetype', 'defaultparametergroup',
      'axreportdataset', 'axreportdesign', 'precisiondesign', 'autodesign', 'datamethods', 'hidden parameter',
    ],
    summary:
      'The X++ half of a report ends at the data provider; everything the user sees is an AxReport ' +
      'document. Its parameter and dataset elements have a closed, small vocabulary that nothing in the ' +
      'X++ toolchain checks — a wrong value is dropped by the deserializer, the build stays green, and the ' +
      'dialog is simply wrong. Every figure below is a census of the 1,057 AxReport documents on a ' +
      'complete install (13,833 parameters, 1,361 datasets).',
    rules: [
      'The design text is stored TWO different ways and both are legal. Shipped reports put the RDL in <Text> as XML-ESCAPED text (&lt;Report&gt;…) — ZERO of the 1,057 use a CDATA block. This server\'s scaffold writes the CDATA form, and the compiler accepts it (VM-verified). So a tool that searches an AxReport for markup has to know which form it is looking at: escaped RDL cannot be mistaken for metadata at all, while CDATA has to be masked first',
      'A parameter is an <AxReportParameterBase i:type="AxReportParameter"> element, NOT <AxReportParameter> — ' +
      'the tag carries attributes and wraps across lines. Searching for the obvious spelling finds zero of ' +
      '1,057 documents, which is the kind of silent zero that ends a search early',
      'UserVisibility has exactly TWO values in the whole corpus: Hidden (8,972) and Internal (5). There is ' +
      'no "Visible" — a parameter the user should SEE simply omits the element. Writing anything else is ' +
      'dropped by the deserializer, so a parameter meant to be hidden appears in the dialog with a clean ' +
      'build (validate_code reports it as RPT103)',
      'AllowBlank, Nullable and MultiValue are PRESENCE flags: across 8,807 / 8,376 / 59 occurrences the ' +
      'value is always "true" and never "false". To turn one off, omit the element rather than writing false',
      'Every report carries the same five platform parameters, on all 1,057 documents: AX_CompanyName, ' +
      'AX_PartitionKey, AX_RenderingCulture, AX_ReportContext, AX_UserContext. A sixth, AX_RdpPreProcessedId, ' +
      'is on 758 — the pre-processed ones. Do not declare them, do not set them, and do not remove them',
      'PromptString is the parameter\'s dialog caption and is a LABEL id in 5,498 of its occurrences ' +
      '(@SYS24050, @SYS14656, …). Raw text there is a translation bug that no BP rule catches, because BP ' +
      'reads X++ and this is metadata',
      'DataType is a .NET type name, not an X++ one: System.Boolean (1,710), System.DateTime (1,183), ' +
      'System.Int32, System.Int64, System.String. The odd one is ' +
      'Microsoft.Dynamics.AX.Framework.Services.Client.QueryMetadata (860) — that is the QUERY parameter of a ' +
      'query-based report, and it pairs with an <AOTQuery> element naming the query (also 860)',
      'DataSourceType on a dataset is ReportDataProvider (1,023) or EnumProvider (51). Those are the two; a ' +
      'dataset bound to an AOT query still says ReportDataProvider and names the query on the parameter',
      'The design kind is an XML i:type, not a property: <AxReportDesign i:type="AxReportPrecisionDesign"> ' +
      '(1,163) or "AxReportAutoDesign" (123). Precision is a real RDL document you edit in Visual Studio; ' +
      'auto is generated from the dataset. Nothing in this server emits an AutoDesign',
      '<DataMethods> is effectively dead: 11 of 1,057 reports have any content in it. If you are reaching ' +
      'for a data method, the answer is almost always a field on the temp table instead — computed in X++, ' +
      'where it can be tested',
      'CHILD ORDER IS THE CONTRACT. The deserializer drops an element it meets out of sequence without a word ' +
      'and the build stays green. Census of all 13,911 shipped parameters: Name, AOTQuery (query-bound reports only), AllowBlank, DataType, ' +
      'Nullable, MultiValue (when present), PromptString, UserVisibility, DefaultValue, Values — zero contradicting instances. ' +
      'DataType written after PromptString is silently lost and a DateTime parameter becomes a string',
      'After the scaffold, d365fo_file(action="modify", objectType="report", operation="report-design") is the ' +
      'write path: reportAction="refresh-dataset" copies the temp table\'s fields onto the dataset, ' +
      '"add-parameter" declares a parameter and binds it, "fix-labels" rewrites bare @label ids in RDL textboxes ' +
      'to =Labels!@Id (a bare id renders literally), and "add-column" (fieldName) appends a dataset field to the ' +
      'tablix. The two RDL actions validate the edited RDL BEFORE writing (well-formed, Fields!/Parameters! ' +
      'resolve, unique names, tablix rows match columns) and refuse a design they do not recognise — but an RDL ' +
      'error surfaces only in the SSRS renderer and nothing here renders it, so check the layout in the Report ' +
      'Designer. Other layout changes (dialog controls, new regions) stay Report Designer work',
    ],
    examples: [
      {
        label: 'A hidden parameter, and the same parameter made visible',
        code: `<!-- Hidden: the element is present and says so. -->
<AxReportParameterBase xmlns="" i:type="AxReportParameter">
    <Name>AX_CompanyName</Name>
    <UserVisibility>Hidden</UserVisibility>
    <DefaultValue />
    <Values />
</AxReportParameterBase>

<!-- Visible: UserVisibility is OMITTED. Writing "Visible" is not a value the
     deserializer knows, and it is dropped without a word. -->
<AxReportParameterBase xmlns="" i:type="AxReportParameter">
    <Name>MyDateFrom</Name>
    <AllowBlank>true</AllowBlank>
    <DataType>System.DateTime</DataType>
    <Nullable>true</Nullable>
    <PromptString>@MyModel:FromDate</PromptString>
    <DefaultValue />
    <Values />
</AxReportParameterBase>`,
      },
    ],
    related: ['ssrs-reports', 'ssrs-contracts', 'rdl-design-expressions', 'ssrs-rdp-preprocess'],
  },
  {
    id: 'ssrs-contracts',
    title: 'SSRS Contract Taxonomy (RDP / RDL / print / composite)',
    keywords: ['report contract', 'rdl contract', 'print settings', 'print destination', 'srsprintdestinationsettings',
               'srsreportdatacontract', 'parmreportcontract', 'composite contract', 'report parameters'],
    summary:
      'Four contract kinds meet in one report run: the RDP contract (your DataContractAttribute class), the RDL ' +
      'contract (design-level parameters), the print contract (destination/format/copies) and the COMPOSITE that ' +
      'aggregates them for the controller. Mutate the parts — never replace the composite.',
    rules: [
      'Controller members that exist, read off SrsReportRunController (164 of them): parmReportName, parmShowDialog, parmLoadFromSysLastValue, parmArgs, parmReportContract, parmDialogCaption, prePromptModifyContract, preRunModifyContract, startOperation, runReport, runToScreen, runToScreenPrintArchive, setDefaultPrintDestinationSettings, parmPrintDestinationTokens. **parmPrintDestination does NOT exist** — a plausible name the compiler answers with ClassDoesNotContainMethod. Set the destination through the print settings on the contract instead',
      'Running in BATCH is the controller\'s business, not the DP\'s: parmInBatch, isInBatch, mustGoBatch, canGoBatch, batchInfo, parmExecutionMode, showBatchTab, showBatchRecurrenceButton. A DP that tries to detect batch mode is asking the wrong object',
      'Localisation is read, never guessed: SrsReportRunUtil::getCurrentUserLangId, getFormatLanguageId and getSpecificCultureName answer it, and the design gets the culture through the platform parameter AX_RenderingCulture. Formatting a value in the DP hard-codes one user\'s locale into everyone\'s report',
      'RDP contract: your DataContractAttribute-decorated class with DataMemberAttribute parm methods — the one your DP reads via parmDataContract(); nested contracts are supported (a parm method returning another contract)',
      'RDL contract (SrsReportRdlDataContract): parameters modeled in the report DESIGN (query ranges, company, language) — set them in controller overrides, do not subclass it',
      'Print contract (SRSPrintDestinationSettings): destination medium, file format, printer, copies, orientation — reachable as parmPrintSettings() on the composite',
      'Composite (SrsReportDataContract): aggregates RDP + RDL + print + query contracts; the controller hands it out via parmReportContract() — MUTATE its parts, never assign a new composite',
      'Controller override points: prePromptModifyContract (before the dialog — pre-fill from args.record()), preRunModifyContract (after OK, before render — company/language/print defaults)',
      '"Print straight to PDF/file": in preRunModifyContract fetch parmPrintSettings(), set the file medium + format + fileName, and run with controller.parmShowDialog(false) when no dialog is wanted',
      'Dialog persistence is automatic: parameter values round-trip via SysLastValue per user+report — no code needed',
      'Mandatory parameters: enforce in the RDP contract validate() with checkFailed — a false blocks the dialog OK (there is no per-parameter mandatory attribute)',
    ],
    examples: [
      {
        label: 'Controller — mutate the composite\'s parts, never replace it',
        code: `public class MyRecapController extends SrsReportRunController
{
    protected void preRunModifyContract()
    {
        SrsReportDataContract       composite     = this.parmReportContract();
        SRSPrintDestinationSettings printSettings = composite.parmPrintSettings();
        MyRecapContract             rdpContract   = composite.parmRdpContract() as MyRecapContract;
        TransDate                   fromDate      = rdpContract.parmFromDate();

        // Print straight to a PDF file: set the print contract's medium/format/name.
        // The composite stays the one the controller handed out.
        printSettings.printMediumType(SRSPrintMediumType::File);
        printSettings.fileFormat(SRSReportFileFormat::PDF);
        printSettings.fileName(strFmt('Recap_%1.pdf', fromDate));

        super();
    }
}`,
      },
    ],
    related: ['ssrs-reports', 'sysoperation', 'ssrs-ui-builder', 'print-management'],
  },
  {
    id: 'ssrs-rdp-preprocess',
    title: 'Pre-Processed Report Data Providers (long-running reports)',
    keywords: ['preprocess', 'pre-process', 'long running report', 'report timeout', 'srsreportdataproviderpreprocess',
               'createdtransactionid', 'staging', 'report performance'],
    summary:
      'Interactive SSRS rendering times out around 10 minutes — a DP whose processReport() runs longer must stage ' +
      'its data BEFORE the render request via a pre-processed base class.',
    rules: [
      'Trigger: the report times out interactively but the same query succeeds in batch, or processReport() takes minutes on production volumes',
      'Two staging bases: SrsReportDataProviderPreProcess (stages into a REGULAR table whose rows are keyed by createdTransactionId) and SrsReportDataProviderPreProcessTempDB (stages into TempDB tables)',
      'Regular-table staging: the staging table needs a createdTransactionId column; the platform deletes the rows after rendering, and concurrent runs are isolated by transaction id',
      'Migration from a plain DP: swap the base class, adjust the staging table type to match it, keep the SRSReportDataSetAttribute getters unchanged, and make sure the menu item points at the CONTROLLER',
      'Scaffold: generate_object(mode="scaffold", objectType="report", preProcess=true) — emits the TempDB pre-process base, keeps [SrsReportParameterAttribute] and adds NO extra hook method: processReport() itself runs before the render request. VM-verified 2026-08-30 — the framework interface SrsReportDataProviderPreProcessInterface has only cleanUp/initialize/parm* members, and xppc accepts either base with either table type, so the pairing is a runtime contract the compiler will not catch',
      'The design gets an extra platform parameter, AX_RdpPreProcessedId, which carries the staged transaction id and is how the RDL finds the rows this run staged (346 of 400 shipped reports that have it are pre-processed ones). Do not declare it and do not set it — the framework passes it',
      'Do NOT default to preprocess — the staging machinery costs complexity; profile processReport() first and try set-based population (insert_recordset) before reaching for it',
      'setConnection(this.parmUserConnection()) on the staging buffer is the FIRST thing to check when a pre-processed report renders EMPTY with no error. It binds the buffer to the connection the report run owns; without it the rows can land where the renderer does not look. Census of this install: 65 of 331 shipped pre-processed DPs call it, and the argument is this.parmUserConnection() in 65 of the 99 calls across all DP bases (the rest hold it in a local first)',
      'There is NO textual rule for when it is needed, and this is measured rather than assumed: a set-based write into the temp table raises the odds ~4.5x (insert_recordset 38% of binders vs 9% of non-binders, update_recordset 22% vs 5%, delete_from 23% vs 5%), but 31 shipped classes run exactly that shape WITHOUT binding. So treat it as a diagnosis, not a checklist item — and if you are writing the staging table with insert_recordset, bind it',
      'A plain SrsReportDataProviderBase does NOT need it: 13 shipped classes on that base, ZERO calls. The concern belongs to the staging bases alone, which is why generate_object(objectType="report") does not emit it for the default path',
    ],
    examples: [
      {
        label: 'Pre-processed DP over a TempDB staging table (VM-verified shape)',
        code: `[SrsReportParameterAttribute(classStr(MyRecapContract))]
public class MyRecapDP extends SrsReportDataProviderPreProcessTempDB
{
    MyRecapTmp recapTmp;

    [SRSReportDataSetAttribute(tableStr(MyRecapTmp))]
    public MyRecapTmp getMyRecapTmp()
    {
        select * from recapTmp;
        return recapTmp;
    }

    // Runs on the AOS BEFORE the SSRS render request — this method IS the
    // pre-processing step; the framework has no separate preProcess() hook.
    public void processReport()
    {
        MyRecapContract    contract = this.parmDataContract() as MyRecapContract;
        TransDate          fromDate = contract.parmFromDate();
        LedgerJournalTrans journalTrans;

        delete_from recapTmp;

        insert_recordset recapTmp (JournalNum, AmountCurDebit)
            select JournalNum, AmountCurDebit from journalTrans
            where journalTrans.TransDate >= fromDate;
    }
}`,
      },
    ],
    related: ['ssrs-reports', 'temp-tables', 'transactions'],
  },
  {
    id: 'ssrs-ui-builder',
    title: 'Report Dialog UI Builders (SrsReportDataContractUIBuilder)',
    keywords: ['ui builder', 'uibuilder', 'report dialog', 'dialog field', 'custom lookup', 'sysoperationcontractprocessing',
               'srsreportdatacontractuibuilder', 'dialog customization', 'dependent fields'],
    summary:
      'A UI builder customizes the report parameter dialog — filtered lookups, dependent fields, field events. ' +
      'It derives from SrsReportDataContractUIBuilder and is bound on the CONTRACT via the ' +
      'SysOperationContractProcessing attribute.',
    rules: [
      'The builder class derives from SrsReportDataContractUIBuilder; the CONTRACT declares it via the SysOperationContractProcessing attribute naming the builder class — the controller needs no change',
      'Override build(): call super() FIRST, then fetch fields with this.bindInfo().getDialogField(contractInstance, the parm method) and attach behaviour',
      'Custom lookup / events: dialogField.registerOverrideMethod binds a FormControl event to a method ON THE BUILDER (FormStringControl-style signature)',
      'Dependent fields: react in one field\'s modified override, then enable/disable or re-filter the other via its DialogField',
      'The automatic dialog needs NO builder — plain parameters render themselves; reach for a builder only for filtered lookups, cascading fields, or layout beyond group attributes',
      'Scaffold: generate_object(mode="scaffold", objectType="report", uiBuilder=true) emits the builder class and binds it on the contract',
      'Identical mechanics drive SysOperation dialogs (SysOperationAutomaticUIBuilder base) — see sysoperation',
    ],
    examples: [
      {
        label: 'UI builder — filtered lookup on a contract parameter',
        code: `public class MyRecapUIBuilder extends SrsReportDataContractUIBuilder
{
    DialogField custGroupField;

    public void build()
    {
        MyRecapContract contract;

        super();

        contract       = this.dataContractObject() as MyRecapContract;
        custGroupField = this.bindInfo().getDialogField(contract, methodStr(MyRecapContract, parmCustGroup));
        custGroupField.registerOverrideMethod(methodStr(FormStringControl, lookup), methodStr(MyRecapUIBuilder, custGroupLookup), this);
    }

    private void custGroupLookup(FormStringControl _control)
    {
        SysTableLookup lookup = SysTableLookup::newParameters(tableNum(CustGroup), _control);

        lookup.addLookupfield(fieldNum(CustGroup, CustGroup));
        lookup.addLookupfield(fieldNum(CustGroup, Name));
        lookup.performFormLookup();
    }
}`,
      },
    ],
    related: ['ssrs-reports', 'ssrs-contracts', 'sysoperation', 'form-patterns'],
  },

  // ── Inventory Management ────────────────────────────────────────────────
  {
    id: 'inventory-management',
    title: 'Inventory Management (InventTrans, InventDim, On-hand)',
    keywords: ['inventory', 'inventtrans', 'inventdim', 'inventsum', 'inventonhand', 'reservation',
               'inventtransorigin', 'inventmov', 'inventupdate', 'on-hand', 'stock'],
    summary:
      'D365FO inventory uses InventTrans (transactions), InventDim (dimension combinations), and InventSum ' +
      '(aggregated on-hand). The InventMovement class hierarchy handles business logic for creating/updating ' +
      'inventory transactions. Reservations flow through InventUpd_Reservation.',
    rules: [
      'InventTrans: one record per inventory lot/transaction; linked via InventTransOrigin to source docs',
      'InventDim: stores inventory dimensions (Site, Warehouse, Location, Batch, Serial, etc.) — NEVER create duplicates, use InventDim::findOrCreate()',
      'InventSum: aggregated on-hand per ItemId + InventDimId — do NOT update directly, it is maintained by the system',
      'InventOnHand: use InventOnHand class (not direct InventSum queries) for accurate on-hand calculations',
      'InventMovement: abstract class hierarchy for business rules on inventory transactions — each source doc type has its own subclass',
      'InventUpdate: updates InventTrans status (e.g. InventUpd_Physical for packing slip, InventUpd_Financial for invoice)',
      'Reservation: InventUpd_Reservation handles soft/hard reservation; respects reservation hierarchy (Site > Warehouse > Location > Batch > Serial)',
      'Dimensions: configuration keys control which dimensions are active — check InventDimSetup',
      'Use InventDimCtrl_Frm* classes to control dimension field visibility on forms',
      'For custom inventory dimensions: follow the extension pattern in Microsoft docs — add via model extension, NOT overlayering',
    ],
    examples: [
      {
        label: 'Query on-hand',
        code: `// Query available on-hand for an item
InventDim       inventDim;
InventOnHand    inventOnHand;

inventDim.InventSiteId      = 'Site1';
inventDim.InventLocationId  = 'WH1';
inventDim = InventDim::findOrCreate(inventDim);

// newItemDim takes an ItemId - NOT an InventTable buffer - and an InventDimParm.
// InventDimParm::activeDimFlag() takes an InventDimGroupSetup, so it is the wrong
// call here; initFromInventDim() flags exactly the dimensions you filled in.
InventDimParm inventDimParm;
inventDimParm.initFromInventDim(inventDim);

inventOnHand = InventOnHand::newItemDim('ItemId', inventDim, inventDimParm);

Qty availPhysical = inventOnHand.availPhysical();`,
      },
      {
        label: 'Find or create InventDim',
        code: `// ALWAYS use findOrCreate — never insert raw InventDim records
InventDim dim;
dim.InventSiteId     = 'Site1';
dim.InventLocationId = 'WH-MAIN';
dim = InventDim::findOrCreate(dim);
// dim.inventDimId is now set`,
      },
    ],
    related: ['query-patterns', 'set-based'],
  },

  // ── Feature Management ──────────────────────────────────────────────────
  {
    id: 'feature-management',
    title: 'Feature Management & Feature Flighting',
    keywords: ['feature management', 'feature class', 'feature flighting', 'featurestateprovider',
               'isfeatureenabled', 'feature toggle', 'feature attribute', 'ifeaturemetadata'],
    summary:
      'D365FO Feature Management allows enabling/disabling features at runtime without redeployment. ' +
      'ISV/custom features register by implementing IFeatureMetadata and exporting the class via ' +
      '[ExportAttribute(...)]; they then appear in the Feature Management workspace. ' +
      'Code checks feature state via FeatureStateProvider::isFeatureEnabled(MyFeature::instance()).',
    rules: [
      'Register a custom feature: `[ExportAttribute(identifierStr(Microsoft.Dynamics.ApplicationPlatform.FeatureExposure.IFeatureMetadata))] public final class MyFeature implements IFeatureMetadata` — there is NO FeatureClassAttribute',
      'The feature class is a singleton: private new(), private static void TypeNew() assigning `instance`, and a public static instance() returning it',
      'IFeatureMetadata members are INSTANCE methods, all marked [Hookable(false)]: label(), summary(), module(), isEnabledByDefault(), canDisable(), learnMoreUrl(). The description shown in the workspace is summary() — there is no description()',
      'Check at runtime: FeatureStateProvider::isFeatureEnabled(MyFeature::instance()) — it takes the feature INSTANCE (IFeature), not classStr()',
      'In a file with `using Microsoft.Dynamics.ApplicationPlatform.FeatureExposure;` (every feature class has it) write Dynamics.AX.Application.FeatureStateProvider::isFeatureEnabled(...): the namespace has a class of the same name, and xppc answers "Ambiguous reference to type \'FeatureStateProvider\'"',
      'Convention: wrap that call in a static isEnabled() on the feature class so callers never touch FeatureStateProvider directly',
      'NEVER call isFeatureEnabled() inside a tight loop — cache the result in a local variable',
      'Feature states: Enabled, Disabled, EnabledByDefault (user can still disable when canDisable() returns true)',
      'Always provide a meaningful summary() — it shows in the workspace and helps admins decide',
      'Use Feature Management for gradual rollout — don\'t use configuration keys for new features (changing a key needs maintenance mode and a database synchronisation)',
    ],
    examples: [
      {
        label: 'Feature class definition',
        code: `using System.ComponentModel.Composition;
using Microsoft.Dynamics.ApplicationPlatform.FeatureExposure;

/// <summary>
/// My custom feature that enables enhanced validation.
/// </summary>
[ExportAttribute(identifierStr(Microsoft.Dynamics.ApplicationPlatform.FeatureExposure.IFeatureMetadata))]
public final class MyEnhancedValidationFeature implements IFeatureMetadata
{
    private static MyEnhancedValidationFeature instance;

    private void new()
    {
    }

    private static void TypeNew()
    {
        instance = new MyEnhancedValidationFeature();
    }

    [Hookable(false)]
    public static MyEnhancedValidationFeature instance()
    {
        return MyEnhancedValidationFeature::instance;
    }

    [Hookable(false)]
    public FeatureLabelId label()
    {
        return literalStr("@MyModel:EnhancedValidationLabel");
    }

    [Hookable(false)]
    public FeatureLabelId summary()
    {
        return literalStr("@MyModel:EnhancedValidationDesc");
    }

    [Hookable(false)]
    public int module()
    {
        return FeatureModuleV0::SystemAdministration;
    }

    [Hookable(false)]
    public WebSiteURL learnMoreUrl()
    {
        return '';
    }

    [Hookable(false)]
    public boolean isEnabledByDefault()
    {
        return false;
    }

    [Hookable(false)]
    public boolean canDisable()
    {
        return true;
    }

    // Convention: callers use this, never FeatureStateProvider directly.
    internal static boolean isEnabled()
    {
        // Qualified: the imported FeatureExposure namespace has a FeatureStateProvider too
        return Dynamics.AX.Application.FeatureStateProvider::isFeatureEnabled(MyEnhancedValidationFeature::instance());
    }
}`,
      },
      {
        label: 'Runtime feature check',
        code: `// Branch logic based on feature state
if (MyEnhancedValidationFeature::isEnabled())   // wraps FeatureStateProvider::isFeatureEnabled(instance())
{
    // New enhanced validation path
    this.validateEnhanced();
}
else
{
    // Legacy validation path
    this.validateLegacy();
}`,
      },
    ],
    related: ['sysextension', 'testing'],
  },

  // ── Dual-write ──────────────────────────────────────────────────────────
  {
    id: 'dual-write',
    title: 'Dual-write Integration (Dataverse ↔ F&O)',
    keywords: ['dual-write', 'dual write', 'dataverse', 'cds', 'common data service', 'virtual entity',
               'integration', 'synchronization', 'dualwriteentity'],
    summary:
      'Dual-write provides near-real-time bidirectional synchronization between D365FO and Dataverse (Power Platform). ' +
      'It uses table maps (column mappings) and can be extended with custom logic via plug-ins on both sides. ' +
      'Virtual entities expose F&O data in Dataverse without data duplication.',
    rules: [
      'Dual-write operates on data entities — ensure entities are OData-enabled and public',
      'Change tracking is a TWO-SIDED prerequisite and the entity half is not enough: the AxDataEntityView needs <AllowRowVersionChangeTracking>Yes</…> AND every source AxTable it reads needs the same element. Miss the table half and the entity syncs on the initial load, then silently stops picking up changes',
      'The element is AllowRowVersionChangeTracking on BOTH artifacts — NOT ChangeTrackingEnabled, which is not a MetaModel.AxDataEntityView property at all; on AxTable it sits directly before <CacheLookup>, after the Title/label block',
      'Table maps define column-level mappings between F&O entity fields and Dataverse table columns',
      'Initial sync: always run from the side with the most complete data set',
      'Error handling: dual-write has a retry mechanism — failed records go to an error queue',
      'Live sync: changes in one system propagate to the other in near-real-time (~seconds)',
      'Virtual entities: NO data copy — F&O data accessed via OData at runtime in Dataverse; read-only by default',
      'For custom entities: IsPublic=Yes + PublicEntityName/CollectionName. DataManagementEnabled is a DMF concern, NOT a dual-write prerequisite — turning it on needs the DataManagementStagingTable to exist, or the build fails (the data-entity create writes that table with the entity)',
      'Match on a stable business key, not RecId: give the entity an AxDataEntityViewKey over a real alternate key (unique index, AlternateKey=Yes, backed by ReplacementKey on the table)',
      'NEVER put complex business logic in dual-write transform — keep transforms simple (field mapping, default value)',
      'For custom pre/post processing: use business events + Power Automate instead of dual-write plug-ins',
      'Handle company (DataAreaId) filtering carefully — dual-write respects legal entity context',
      'Performance: avoid dual-write on high-volume transaction tables — use async integration (business events + Service Bus) instead',
    ],
    related: ['data-entities', 'alerts-business-events'],
  },

  // ── Data Management Framework ───────────────────────────────────────────
  {
    id: 'data-management-framework',
    title: 'Data Management Framework (DMF / DIXF)',
    keywords: ['dmf', 'dixf', 'data import', 'data export', 'staging', 'data entity', 'data management',
               'composite entity', 'recurring integration', 'data package', 'data project'],
    summary:
      'DMF (Data Import/Export Framework, formerly DIXF) is the standard mechanism for bulk data import/export in D365FO. ' +
      'It uses data entities with optional staging tables for transformation, validation, and error handling. ' +
      'Supports: file-based import, recurring integrations (queue-based), data packages, and composite entities.',
    rules: [
      'Data entities MUST have DataManagementEnabled=Yes to appear in Data Management workspace',
      'Staging table: auto-generated or custom — holds imported records before target table insertion',
      'Entity categories: Parameters, Configuration, Reference, Master, Document, Transaction — controls import order in data packages',
      'Composite entities: group header + line entities for hierarchical import (e.g. Sales order with lines)',
      'Recurring integrations: REST API endpoint for automated queue-based import/export with external systems',
      'ALWAYS refresh entity list after deploying new/modified entities: Data Management > Framework Parameters > Refresh entity list',
      'Configuration keys: if entity/table/field config key is disabled, those elements are excluded from DMF',
      'validateWrite() and insert/update chain is called per-record during import — keep these performant',
      'For high-volume: use set-based processing via entity.insertEntityDataSource() where possible',
      'Error handling: staging records get DMFTransferStatus (NotStarted, Completed, Error) — use error log for troubleshooting',
      'Data packages: ZIP files containing multiple entity CSVs — used for ALM and environment configuration migration',
    ],
    examples: [
      {
        label: 'Entity with staging table (key XML properties)',
        code: `<!-- AxDataEntityView key properties for DMF -->
<IsPublic>Yes</IsPublic>
<PublicEntityName>MyCustomer</PublicEntityName>
<PublicCollectionName>MyCustomers</PublicCollectionName>
<DataManagementEnabled>Yes</DataManagementEnabled>
<DataManagementStagingTable>MyCustomerStaging</DataManagementStagingTable>
<EntityCategory>Master</EntityCategory>
<PrimaryKey>EntityKey</PrimaryKey>`,
      },
      {
        label: 'Recurring integration API call',
        code: `// External system pushes data via REST API:
// POST https://{env}.operations.dynamics.com/api/connector/enqueue/{DataProject}
// Content-Type: application/json
// Body: { "MessageId": "...", "Company": "USMF" }
// + attach file as multipart form data
//
// External system pulls exported data via:
// GET https://{env}.operations.dynamics.com/api/connector/dequeue/{DataProject}`,
      },
    ],
    related: ['data-entities', 'set-based'],
  },

  // ── Warehouse Management ────────────────────────────────────────────────
  {
    id: 'warehouse-management',
    title: 'Warehouse Management (WHS / WMS)',
    keywords: ['warehouse', 'whs', 'wms', 'wave', 'work', 'location directive', 'whswork',
               'whsworktable', 'whsworkline', 'whswavetemplate', 'pick', 'put', 'replenishment',
               'work template', 'work order', 'cycle count', 'wave step'],
    summary:
      'D365FO Warehouse Management (WHS) manages advanced warehouse operations: wave processing, ' +
      'work creation, pick/put execution, location directives, and mobile device flows. ' +
      'WHSWorkTable/WHSWorkLine are core tables. Extensions use CoC on wave/work processor classes.',
    rules: [
      'WHSWorkTable: header of warehouse work (pick, put, count, replenishment) — one per work order',
      'WHSWorkLine: detail lines (specific pick/put actions with from/to locations)',
      'Wave processing: WHSWaveTemplate defines steps (wave template) — allocate, create work, etc.',
      'Location directives: WHSLocDirTable rules determine where to pick from and put to',
      'Work templates: define the work action sequence (Pick → Put, Count, etc.)',
      'Mobile device / scanner flows are NOT forms and not part of this topic: the warehouse app is a stateless container protocol over the work-execution display classes — read warehouse-mobile-app before touching a step, and barcode-scanning before treating a scanned string as an ItemId',
      'For custom wave steps: extend WHSWaveStepBase and register in wave template config',
      'NEVER directly update WHSWorkTable.WorkStatus — use the WHSWorkExecute class hierarchy',
      'Use WHSLocationProfile for zone/location type configuration',
      'Performance: wave processing is batch-capable — always use batch for large volumes',
      'For extensions: use CoC on WHSPostEngine* classes for custom post-processing logic',
    ],
    related: ['inventory-management', 'sysoperation', 'warehouse-mobile-app', 'barcode-scanning'],
  },

  // ── Warehouse app / mobile device (scanners) ────────────────────────────
  {
    id: 'warehouse-mobile-app',
    title: 'Warehouse app & mobile device flows (scan → action, work execution)',
    keywords: ['warehouse app', 'mobile device', 'mobile app', 'scanner', 'scan', 'scanning',
               'handheld', 'rf device', 'rf gun', 'wmdp', 'warehouse mobile device portal',
               'whsworkexecute', 'whsworkexecutedisplay', 'whsrfcontroldata', 'whsrfmenuitemtable',
               'mobile device menu item', 'warehouse app step', 'app field name', 'work user',
               'whsworkuser', 'license plate', 'undo work', 'device session',
               'scan action', 'indirect activity', 'work confirmation', 'pick confirmation',
               'adjustment in', 'adjustment out', 'device journal', 'activity code'],
    summary:
      'The warehouse app (and its predecessor the warehouse mobile device portal, WMDP) is NOT a form. ' +
      'It is a stateless request/response protocol: the work-execution display classes build a screen ' +
      'server-side as a container, the device posts the whole screen back, and the next round trip may ' +
      'land on a different AOS. Menu items, menus, app steps and field names are CONFIGURED data — the ' +
      'only AOT surface you customize is the display/execute class hierarchy plus the extensible ' +
      'activity enum. Treating a step like a form (member state, form events, direct table writes) is ' +
      'the failure mode this topic exists to prevent. What a scan DOES is decided by configuration, not ' +
      'by code: the device menu item binds a mode and an activity, and that pair picks the class that runs. ' +
      'The action it runs must complete inside the one server call that received the scan.',
    rules: [
      'TWO FRAMEWORKS build these screens and you must know which one owns the flow BEFORE you touch it: ProcessGuide (current — controller/step/page builder/data processor/navigation agent/action, see process-guide-framework) and the legacy WHSWorkExecuteDisplay hierarchy (one displayForm per mode doing all of it). Both are instantiated by SysExtension off the same WHSWorkExecuteMode attribute, so the way to tell them apart is what the registered class derives from. New flows go to ProcessGuide where it exists',
      'A warehouse-app screen is a CONTAINER of controls built server-side — there is no FormRun, no datasource, no control event. Nothing in formrun-lifecycle or form-patterns applies to a scanner step',
      'Every round trip is STATELESS and may be served by a different AOS: carry state in the pass-through data the framework round-trips (the WHSRFControlData / container payload), NEVER in class member variables, static fields or globals. Member state survives a single-box dev machine and silently loses the worker\'s progress under load balancing',
      'Define the layout of the pass-through container in ONE place. Two methods that each hard-code conPeek indexes is the classic cause of "wrong value after the operator pressed back"',
      'Mobile device menu items (WHSRFMenuItemTable) and mobile device menus are CONFIGURED DATA, not AOT elements. "Add a scanner menu item" is setup or a data package — do not try to create an AOT object for it. The AOT half of a custom flow is the activity value and the display/execute class behind it',
      'A custom activity goes on the extensible activity enum (WHSWorkActivity) via an enum extension — see extensible-enums for how its <Value> elements are numbered. Confirm the exact factory/registration member with get_object_info before writing it: it differs across platform versions and is the single most hallucinated part of a warehouse-app customization',
      'NEVER write WHSWorkTable / WHSWorkLine directly from a step. Work status, work-line transactions and inventory move together through the WHSWorkExecute hierarchy; a direct update leaves the work header, the inventory transactions and the license plate inconsistent, and the standard undo cannot roll it back',
      'Undo is a first-class requirement, not a nice-to-have: the worker can undo the last executed work line. A custom step that bypasses the framework has no undo and no compensating transaction — decide that deliberately, do not discover it in production',
      'License plate and inventory status are WHS-only InventDim fields (LicensePlateId, InventStatusId). A scanning flow resolves item + dimensions through InventDim exactly like any other inventory code — see inventory-management; never carry loose dimension strings from screen to screen',
      'Prompt and field text shown on the device comes from labels, and in recent versions from the warehouse app field-name configuration. Never emit a raw string literal from a step: BPErrorLabelIsText fails the build and the text cannot be translated for the shop floor',
      'The work user (WHSWorkUser) is NOT the D365FO user: a device signs in as a work user with its own credentials and menu, while X++ runs under the linked system user. Resolve the current worker through the work-user / session record — reading curUserId() gives you the service account, not the operator',
      'Performance is per screen, not per batch: every step is a server round trip over a handheld network. Keep each query indexed and firstonly, keep display methods off the step path, and never scan a table in a step (see performance)',
      'A scanned string is NOT an item number, a license plate is not a container id by convention, and a GS1 label packs several fields into one scan — resolve it through the barcode setup first (see barcode-scanning)',
      'WHAT A SCAN DOES is configuration, not code: the device menu item binds a MODE (work-driven vs indirect activity) and an ACTIVITY, and that pair selects the class that runs. "The scanner does nothing" is therefore a setup question first — check the menu item mode/activity before debugging X++',
      'Pick the action family BEFORE writing anything, because retrofitting is a rewrite. WORK-DRIVEN: the scan confirms a work line and the framework hands back the next one — you execute work, you do not post inventory yourself. INDIRECT (no work at all: adjustment in/out, movement, counting, inquiry): the action is a document you build and post through its own framework, and the work tables are not involved',
      'ONE ROUND TRIP = ONE TRANSACTION. ttsbegin/ttscommit can never span screens: the device may never come back (battery, out of range, the operator walks away), so an action started on screen 1 and finished on screen 3 leaves a half-posted document nobody is watching. If the action cannot complete in one call, it needs its own recoverable document, not a longer conversation',
      'The device RETRIES and the operator re-scans: make the action idempotent, keyed on something the device sent, and put the guard INSIDE the transaction — a check-then-act around it double-posts under two sessions on the same license plate. "It never happened in test" is not idempotency',
      'Validate BEFORE acting and answer as a screen: an unknown code, a blocked batch, a wrong warehouse or work assigned to another worker are normal outcomes — return the same step with a label and the field cleared. A throw inside the transaction rolls back and ends the device session, so the operator also loses the lines already confirmed (see error-handling)',
      'Most scan actions end in a POSTED document — an inventory journal (movement, adjustment, counting), an arrival registration, a production feedback. Build and post it through the journal/posting framework, never by writing InventTrans or a journal transaction table directly: the framework check/post methods carry the validation the shop floor depends on (see posting-engine, inventory-management)',
      'Put the action in its own service class and let the display class only render and dispatch. A scanner is ONE caller of the action — an integration, a second flow or a SysTest are others — and only a service class can be tested without a device',
      'The action answers with the next screen: confirmation or the next work line, in the same response. Deferring the real work to a batch gives the operator no feedback and no error, so the failure surfaces hours later in a journal nobody reads; if it truly must be asynchronous, say so on the device and give the operator the next instruction',
      'Test the step logic VM-side by driving the class with the container the device would post — there is nothing to click. SysTest coverage belongs on the state machine and the resolution logic, not on the rendering (see unit-testing)',
    ],
    examples: [
      {
        label: 'Stateless step state — pack it once, read it once',
        code: `// A warehouse-app step must survive being served by a different AOS on the
// next round trip, so the screen state travels in the container the framework
// passes back - never in a member variable of the display class.
//
// One pair of helpers owns the layout. A step added later cannot shift the
// indexes under an existing step, which is what breaks "operator pressed back".
public static container packScanState(str _licensePlate, str _itemId, real _qty)
{
    return [_licensePlate, _itemId, _qty];
}

public static str licensePlateOfState(container _state)
{
    // conLen guards the container written by an OLDER build of the flow:
    // a device can post back a screen created before the last deployment.
    return conLen(_state) >= 1 ? conPeek(_state, 1) : '';
}`,
      },
      {
        label: 'Scan → action: one round trip, one transaction, idempotent',
        code: `// The action a scan triggers must finish inside the SINGLE server call that
// received the scan. The device can vanish between screens (battery, out of
// range, the operator walks away), so ttsbegin cannot span round trips.
//
// The device also retries, and operators re-scan. The same scan arriving twice
// must not post twice, so the action is keyed on what the device sent and the
// guard sits INSIDE the transaction - a check-then-act around it double-posts
// when two sessions work the same license plate.
public static container executeScanAction(container _state, str _scannedCode)
{
    str actionKey;
    str message;

    // Resolve and validate FIRST. An unknown code, a blocked batch or work that
    // belongs to another worker is a normal outcome: it goes back as the same
    // screen with a label. A throw inside the transaction would roll back and
    // end the session, losing the lines the operator already confirmed.
    message = MyScanFlow::validateScan(_state, _scannedCode);

    if (message)
    {
        return [false, message];
    }

    actionKey = MyScanFlow::actionKeyFor(_state, _scannedCode);

    ttsbegin;

    if (!MyScanActionService::alreadyExecuted(actionKey))
    {
        // The action lives in a service class, not in the display class: the
        // scanner is one caller of it, an integration or a SysTest is another.
        // It posts through the journal/work framework - never a raw insert.
        MyScanActionService::execute(actionKey, _state, _scannedCode);
    }

    ttscommit;

    // The answer IS the next screen: confirm now, do not defer to a batch.
    return [true, '@MyModel:ScanConfirmed'];
}`,
      },
    ],
    related: ['process-guide-framework', 'warehouse-management', 'barcode-scanning', 'inventory-management', 'posting-engine'],
  },

  // ── Process guide framework ─────────────────────────────────────────────
  {
    id: 'process-guide-framework',
    title: 'ProcessGuide framework — the current mobile flow/screen model',
    keywords: ['process guide', 'processguide', 'processguidecontroller', 'processguidestep',
               'processguidepagebuilder', 'processguidenavigationagent', 'processguideaction',
               'processguidedataprocessor', 'page builder', 'navigation route', 'step name',
               'mobile flow framework', 'screen framework', 'addfollowingstep', 'iscomplete',
               'adddatacontrols', 'addactioncontrols'],
    summary:
      'ProcessGuide is the framework the warehouse app flows are being rebuilt on, and the one to use for ' +
      'anything new. It splits what the legacy WHSWorkExecuteDisplay did in one displayForm method into six ' +
      'classes with one responsibility each, and every one of them is an extension point. It carries NO WHS ' +
      'prefix on purpose — production and inventory processes use it too. The catch is registration: classes ' +
      'are found by attribute through SysExtension, so a class with the right base and the wrong (or missing) ' +
      'attribute compiles cleanly and never runs.',
    rules: [
      'Six responsibilities, one class each: CONTROLLER owns the process, STEP is one screen, PAGE BUILDER makes its controls, DATA PROCESSOR handles what the worker typed, NAVIGATION AGENT decides what comes next, ACTION is a button. If your change does not fit one of those, it is going in the wrong class',
      'Registration is by ATTRIBUTE, not by editing a factory: the controller carries WHSWorkExecuteMode, the step carries ProcessGuideStepName, the page builder carries ProcessGuidePageBuilderName, the action carries ProcessGuideActionName. Forgetting the attribute is the signature failure here — it compiles, and the screen simply never appears',
      'Name values are the class name through classStr, never a string literal: a literal survives a rename and fails at run time on a device instead of at compile time',
      'The request arrives as XML on one custom service endpoint, is turned into a container and then into a typed request — session state (mode, pass, controller, current step) plus the page. You never parse the container yourself in a flow class',
      'The controller entry point builds the response: it resolves the step (the initial one, or the one in session state), executes it, saves state and returns. Do not call steps directly from other steps',
      'A step WITH a screen names its page builder and answers isComplete. The base marks a screen complete on OK alone, so a screen that collects a value and does not override isComplete moves on before your validation ran',
      'A step WITHOUT a screen derives from the without-prompt base and does the work in doExecute — that is where a post, a journal or a work confirmation belongs, running silently right after the confirm screen',
      'OK and the two Cancel actions are special: they call back into the step (run the data processor, then rebuild the page or complete the step; reset to the first step; exit the process). Never reimplement them as custom actions',
      'Default data processing delegates to the legacy WhsRfControlData, which already validates the standard fields — item, location, license plate. Write a data processor only for a field the platform does not know',
      'Error UI is free: on a validation failure the base rebuilds the page, clears the scanned value and adds the error control. Override rebuildFromRequestPage, isErrorState or reuseRequestPageOnError only to deviate deliberately',
      'Navigation is a route map of "after this step, that step". Conditional branching needs its own navigation agent plus a factory, wired by overriding the agent factory on the controller — faking a branch by mutating the route breaks every other extension of that flow',
      'Extending an existing flow, by intent: add a control → wrap addDataControls on the page builder; replace a screen → a new page builder plus a wrapper on pageBuilderName; insert a screen → wrap the route initializer and RE-POINT BOTH EDGES; change when a step finishes → wrap isComplete',
      'State lives in the pass-through keyed by the framework data-type names, shared with the legacy flows — that is why a converted flow keeps working with existing data, and why a class member is still the wrong place for it',
      'An exception inside a step is handled by the framework: the process rolls back to the previous step. Do not wrap a step body in try/catch to keep the worker where they were — you will swallow the rollback',
      'Naming follows <FunctionalArea>ProcessGuide<ProcessName>Controller and the matching Step / PageBuilder names. It is a convention, not a compiler rule, but the factories and the reader both depend on it',
      'Copy-ready skeletons for all of this — create a flow, add a control, replace a screen, insert a step — are in object_patterns(domain="mobile-app"). This topic is the rules; that is the template',
    ],
    related: ['warehouse-mobile-app', 'warehouse-management', 'coc-authoring', 'sysextension'],
  },

  // ── Barcodes & scanner input ────────────────────────────────────────────
  {
    id: 'barcode-scanning',
    title: 'Barcodes & scanner input (GS1 application identifiers, item barcodes)',
    keywords: ['barcode', 'bar code', 'barcode setup', 'barcodesetup', 'item barcode',
               'inventitembarcode', 'gs1', 'gs1-128', 'ean128', 'ean13', 'gtin', 'sscc', 'upc',
               'code39', 'code128', 'qr code', 'data matrix', 'application identifier',
               'check digit', 'barcode font', 'keyboard wedge', 'wedge scanner', 'scanned value',
               'serial number scan', 'batch number scan', 'barcode mask'],
    summary:
      'Barcodes are two unrelated problems in D365FO and mixing them is the usual defect. PRINTING goes ' +
      'through the Barcode class hierarchy, which encodes a value into the font string an SSRS report ' +
      'renders — it decodes nothing. SCANNING delivers already-decoded text, either as keyboard input in ' +
      'the rich client or as a field in a warehouse-app step. That text is rarely a bare item number: a ' +
      'GS1-128 label packs GTIN, batch, serial and expiry into one string with application identifiers, ' +
      'so code that assigns the scan straight to an ItemId works on the test label and fails on the first ' +
      'real one.',
    rules: [
      'PRINTING: the Barcode class hierarchy (construct by barcode type, then encode the value) returns a FONT-ENCODED string, adding start/stop characters and the check digit. Rendering that string in a normal font produces a label no scanner reads — the matching barcode font must be installed on the report server (see ssrs-reports)',
      'SCANNING is the opposite direction and shares no code with printing: a scanner hands you decoded text. Never run scanned input back through the encoder to "normalize" it',
      'Barcode setup (BarcodeSetup) says which symbology a code uses; item barcodes (InventItemBarcode) map a code to item, unit, quantity and inventory dimensions, flagged separately for input and for printing. Resolve a scan through that table — a string compare against ItemId is wrong, because one item legitimately carries many codes (per unit, per pack size, an old vendor code)',
      'A barcode string is not a key: the same value can resolve under more than one barcode setup, and a print-only code must not resolve on input. Filter on the use-for-input flag and treat "more than one match" as a real branch, not an assert',
      'INSIDE the warehouse app, DO NOT WRITE A GS1 PARSER. The platform parses the scan before it reaches the flow and fills the controls: global options live on Warehouse management parameters (the prefix characters that mark a scan as GS1, the printable stand-in for the ASCII 29 group separator, and the unknown-application-identifier policy — Error refuses the WHOLE scan for one unmapped element), the identifier list is setup data, and a bar-code data policy on the mobile device menu item is what makes ONE scan fill SEVERAL fields. A hand-rolled parser duplicates all of it and diverges on the next standard change',
      'The scanner HARDWARE is part of that configuration: it must add a prefix the system recognises (the AIM identifiers ]C1 GS1-128, ]e0 GS1 DataBar, ]d2 GS1 DataMatrix, ]Q3 GS1 QR, ]J1 GS1 DotCode) and convert the non-printable group separator to the character named in the parameters. A scan that behaves as plain text usually means the scanner, not the code',
      'Multiple-field scanning changes WHEN a flow has its values — a step you assumed would run can be skipped because the scan already filled it. Test a custom flow with the policy on AND off',
      'OUTSIDE the app (a rich-client form, an integration) there is no menu item to hang a policy on, so that path parses in code: GS1-128 (formerly EAN-128) carries application identifiers — (00) SSCC, (01) GTIN, (10) batch/lot, (17) expiry as YYMMDD, (21) serial number, (30)/(37) count. Parse AI by AI: a fixed-length AI runs straight into the next one, a variable-length AI ends at the group separator or at end of scan. Slicing at fixed offsets is the classic defect',
      'A GTIN is not an item number: it identifies item + unit and often a pack quantity, so one scan of a case can mean 12 EA. Take the unit and quantity from the barcode record and convert through the unit-of-measure setup — never post the raw scanned quantity',
      'Batch and serial numbers read off a GS1 label must be applied as inventory dimensions through the dimension API (see inventory-management). Writing batch/serial onto a line without going through findOrCreate leaves an orphan dimension and on-hand that does not add up',
      'Keyboard-wedge scanners TYPE the value and finish with Enter or Tab: in the rich client the whole string arrives in one modified() call, not keystroke by keystroke. Put the resolution in modified() or the lookup, and make it idempotent — a double trigger must not book the quantity twice',
      'Scanned strings carry invisible payload: leading zeros that are significant, a trailing CR/LF, the FNC1 separator and a check digit. Strip control characters explicitly and keep the value in a string type — storing a code in an int silently drops leading zeros and changes the code',
      'An unresolved scan is a normal business case (unknown code, wrong warehouse, blocked batch), not an exception path. Report it with a label and let the operator rescan; an unhandled throw inside a transaction on a device step kills the session and rolls back work the operator already did (see error-handling)',
      'GS1 setup, GTIN tables and the warehouse barcode-mask configuration differ by version and by whether Warehouse management is enabled. Confirm the tables, fields and methods exist in the installed model with search / get_object_info before writing against them — do not code from the newest documentation screenshot',
    ],
    examples: [
      {
        label: 'Split a GS1-128 scan by application identifier (OUTSIDE the warehouse app only)',
        code: `// Inside a warehouse-app flow the platform already did this - see the GS1
// rules above and object_patterns(domain="mobile-app", pattern="gs1-scan-input").
// This is the shape for the paths that have no menu item: a rich-client
// form or an integration.
//
// Returns a container of [ai, value] pairs. Fixed-length AIs are followed
// immediately by the next AI; variable-length ones end at the FNC1 group
// separator (ASCII 29) or at the end of the scan. Slicing at fixed offsets
// instead is what breaks on the first real customer label.
public static container splitGs1(str _scan, container _fixedLengths)
{
    str       rest = strLRTrim(_scan);
    container pairs;
    str       groupSeparator = num2char(29);

    while (strLen(rest) >= 2)
    {
        str ai = subStr(rest, 1, 2);
        rest   = subStr(rest, 3, strLen(rest) - 2);

        // _fixedLengths maps a two-digit AI to its fixed value length, 0 when
        // the AI is variable-length. Keep it as setup data, not as a literal
        // ladder in code - the AI list grows.
        int fixedLen = conFind(_fixedLengths, ai) ? conPeek(_fixedLengths, conFind(_fixedLengths, ai) + 1) : 0;
        int endPos   = fixedLen > 0 ? fixedLen : strScan(rest, groupSeparator, 1, strLen(rest)) - 1;

        if (endPos <= 0)
        {
            endPos = strLen(rest);
        }

        pairs = conIns(pairs, conLen(pairs) + 1, [ai, subStr(rest, 1, endPos)]);
        rest  = subStr(rest, endPos + 1, strLen(rest) - endPos);

        // Drop the separator that terminated a variable-length value.
        if (subStr(rest, 1, 1) == groupSeparator)
        {
            rest = subStr(rest, 2, strLen(rest) - 1);
        }
    }

    return pairs;
}`,
      },
      {
        label: 'Wedge-scanner input on a form field — one value, one resolution',
        code: `// The scanner types the whole code and presses Enter, so modified() fires
// ONCE with the complete value. Resolve here, not per keystroke, and make it
// idempotent: an operator who scans the same label twice must not book twice.
public boolean modified()
{
    boolean ret = super();
    str     scanned;

    // Control characters ride along with the scan (CR/LF, FNC1). Strip them
    // before anything looks the value up.
    scanned = strRem(strLRTrim(this.text()), num2char(13) + num2char(10) + num2char(29));

    if (scanned && scanned != lastResolvedScan)
    {
        lastResolvedScan = scanned;
        // Resolve through the barcode setup - never assign a scan to an ItemId.
        this.resolveScannedCode(scanned);
    }

    return ret;
}`,
      },
    ],
    related: ['warehouse-mobile-app', 'process-guide-framework', 'inventory-management', 'ssrs-reports'],
  },

  // ── Trade Agreements ────────────────────────────────────────────────────
  {
    id: 'trade-agreements',
    title: 'Trade Agreements & Pricing (PriceDisc)',
    keywords: ['trade agreement', 'pricing', 'pricedisc', 'price', 'discount', 'sales price',
               'purchase price', 'line discount', 'multiline discount', 'total discount',
               'pricediscadmtrans', 'pricedisctable'],
    summary:
      'D365FO trade agreements define prices and discounts for sales/purchase. ' +
      'The PriceDisc class evaluates active agreements based on date, quantity, unit, dimensions, and customer/vendor hierarchy. ' +
      'Agreements are stored in PriceDiscAdmTrans (journal lines) and activated via posting to PriceDiscTable.',
    rules: [
      'Trade agreement types: Sales price, Purchase price, Line discount, Multiline discount, Total discount',
      'PriceDisc.findPrice() / findDisc(): core methods for price/discount evaluation — use these, NOT direct table queries',
      'Agreement evaluation order: specific (customer+item) → group (cust group+item) → all (all+item) → all+all',
      'Date effectivity: agreements have FromDate/ToDate — always pass the correct transaction date',
      'Quantity breaks: agreements can be quantity-tiered — PriceDisc considers the line quantity',
      'Dimension matching: agreements can be dimension-specific (color, size, config, style)',
      'Journal posting: PriceDiscAdmTrans → post (validate + transfer) → PriceDiscTable (active agreements)',
      'For custom pricing: extend PriceDisc via CoC on findPriceAgreement() or use pricing events',
      'NEVER hardcode prices in code — always use the trade agreement / pricing framework',
      'Supplementary items: PriceDiscAdmTrans can define supplementary items that auto-add to sales lines',
    ],
    related: ['coc', 'query-patterns'],
  },

  // ── Configuration Keys ──────────────────────────────────────────────────
  {
    id: 'configuration-keys',
    title: 'Configuration Keys (Administrator Toggle for Whole Areas)',
    keywords: ['configuration key', 'config key', 'license code', 'conditional compilation',
               'configurationkeynum', 'isconfiguationkeyenabled', 'sysconfigkey'],
    summary:
      'Configuration keys in D365FO switch tables, fields, menu items and security on and off per environment. ' +
      'Changing one needs maintenance mode and a database synchronisation, not a recompilation. ' +
      'They are typically used for module licensing and major functional areas.',
    rules: [
      'An administrator switches a key on the License configuration page, which is editable only in maintenance mode, and then synchronises the database. All code compiles whatever the state of the key',
      'For runtime toggles, prefer Feature Management over config keys (no maintenance mode, no downtime)',
      'Tables/fields with disabled config keys are excluded from the database schema',
      'Data entities respect config keys — disabled fields are excluded from DMF and OData',
      'Use isConfigurationKeyEnabled(configurationKeyNum(MyKey)) for runtime checks',
      'License codes: control which config keys are available — tied to ISV licensing',
      'Custom config keys: create AxConfigurationKey XML and assign to tables/fields/menu items',
      'Parent-child hierarchy: disabling a parent key disables all child keys',
      'ALWAYS test with your config keys disabled: the code still compiles and runs, but the gated tables and fields are not in the database',
      'After config key changes: refresh entity list in Data Management workspace',
    ],
    examples: [
      {
        label: 'Runtime config key check',
        code: `// Check if a configuration key is enabled at runtime
if (isConfigurationKeyEnabled(configurationKeyNum(WHSandTMS)))
{
    // WHS advanced features are available
    this.processAdvancedWHS();
}
else
{
    // Basic warehouse (WMS) path
    this.processBasicWMS();
}`,
      },
      {
        label: 'AxConfigurationKey XML',
        code: `<?xml version="1.0" encoding="utf-8"?>
<AxConfigurationKey xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
  <Name>MyModuleKey</Name>
  <Label>@MyModel:ModuleLabel</Label>
  <Enabled>Yes</Enabled>
  <LicenseCode>MyModuleLicenseCode</LicenseCode>
</AxConfigurationKey>`,
      },
    ],
    related: ['feature-management', 'security-privileges-duties'],
  },

  // ── Power Platform Integration ──────────────────────────────────────────
  {
    id: 'power-platform-integration',
    title: 'Power Platform Integration (Virtual Entities, Dataverse)',
    keywords: ['power platform', 'power automate', 'power apps', 'virtual entity', 'dataverse',
               'finance operations connector', 'odata', 'business event', 'flow'],
    summary:
      'D365FO integrates with Power Platform via: OData endpoints (data entities), Business Events (triggers for Power Automate), ' +
      'Virtual Entities (Dataverse tables backed by F&O data), and the Finance and Operations connector in Power Automate.',
    rules: [
      'OData endpoint: data entities with IsPublic=Yes are auto-exposed at {env}/data/{CollectionName}',
      'Business events: subscribe via Power Automate trigger "When a Business Event occurs" for real-time notifications',
      'Virtual entities: F&O tables/entities visible in Dataverse WITHOUT data duplication — queries route to F&O at runtime',
      'Virtual entity setup: enable in Dataverse admin, configure in Power Platform integration settings in F&O',
      'Finance and Operations connector: Power Automate actions for CRUD on data entities, running business events, executing batch jobs',
      'For custom triggers: create a custom business event class (extends BusinessEventsBase) → it auto-appears as a Power Automate trigger',
      'Authentication: virtual entities and OData use Azure AD (Entra ID) authentication — configure app registrations properly',
      'NEVER expose sensitive data via OData without proper security — configure security privileges on data entities',
      'Rate limiting: OData has throttling limits — use batch operations ($batch) for bulk CRUD',
      'For Canvas/Model-driven apps: use virtual entities for real-time F&O data, NOT dual-write (which is for bidirectional sync)',
    ],
    related: ['data-entities', 'alerts-business-events', 'dual-write'],
  },

  // ── Select Statement Grammar ────────────────────────────────────────────
  {
    id: 'select-statement',
    title: 'X++ select Statement — Complete Grammar Reference',
    keywords: ['select', 'while select', 'findoption', 'firstonly', 'crosscompany', 'forupdate', 'join', 'outer join', 'exists join', 'notexists join', 'forceliterals', 'forceplaceholders', 'in operator', 'aggregate', 'sum', 'count', 'group by', 'validtimestate', 'index hint', 'grammar'],
    summary:
      'Complete grammar reference for X++ select/while select. Statement order: [FindOptions] [FieldList from] tableBuffer [index] [order by / group by] [where …] [join … [order by / group by] [where …]]. ' +
      'FindOptions go BETWEEN "select" and the table buffer. order by / group by come BEFORE the where of the same buffer, and each joined buffer has its own clauses.',
    rules: [
      'The aggregates, censused over the 66,754 shipped classes: sum 9,538 uses in ~1,700 files · count 2,916 · maxof 880 · minof 361 · **avg 27, in 17 files**. avg is the one to think twice about: it is legal and almost nobody uses it, because an average over a filtered set is usually wanted per group and X++ has no HAVING. Compute it from sum and count, or in the data provider where it can be tested',
      'getSQLStatement() is how you see the SQL a query object will actually run — 27 uses across 21 files, plus helpers like getSqlStatementFromQueryRun. It is the right first move when a query returns the wrong rows and reading the X++ has not settled it, and it costs nothing at runtime because you call it instead of executing',
      'FindOptions (crossCompany, firstOnly, firstOnly1/10/100/1000, forUpdate, forceNestedLoop, forceSelectOrder, forcePlaceholders, forceLiterals, pessimisticLock, optimisticLock, repeatableRead, generateOnly, validTimeState, noFetch, reverse, firstFast) go BETWEEN "select" and the table buffer / field list',
      'firstOnly variants: firstOnly (1 row), firstOnly10, firstOnly100, firstOnly1000 — row-count hints to the plan; firstFast is a priority hint only and does NOT limit rows',
      'exists join / notexists join are semi-joins: the joined buffer fetches NO fields and cannot be read in the loop body — its conditions go in its own where clause',
      'crossCompany belongs on the OUTER (driving) buffer — never on a joined buffer. Optional container filter: select crossCompany : myContainer table …',
      'Each joined buffer gets its own order by / group by and "where" clause, in that order, right after it. The main table\'s where may come BEFORE the first join ("select t where t.c join u where u.d" compiles, xppc-verified)',
      '"in" operator is far narrower than it looks (xppc-verified): the LEFT side must be an ENUM field and the RIGHT side a container VARIABLE. A str, int64, real or date field answers "Types \'str(CustAccount)\' and \'container\' are not compatible with operator \'in\'", an inline list answers "Container literals in \'in\' expression are not supported. Declare container variable instead", and a Set or List is rejected outright. For a non-enum field write the OR chain or a QueryBuildRange',
      'forceLiterals reveals the where-clause values to the optimiser: avoid it, and never use it with values that came from user input (SQL injection). It is not forbidden — xppc accepts it and standard code uses it where the plan measurably needs the literal; use forcePlaceholders (the default, joins included) or omit the hint',
      'The force* FindOptions are exactly forceLiterals, forcePlaceholders, forceNestedLoop, forceSelectOrder — "forceLaterals" is NOT a keyword (xppc-verified: parsed as a buffer name, "join expected")',
      'A function call in a where clause COMPILES (xppc-verified) — it is not a language rule. Prefer assigning the result to a local first anyway: it is evaluated once, readable, and the value is visible in the debugger',
      'outer join is LEFT OUTER only — no RIGHT outer, no "left" keyword; check joined buffer.RecId == 0 to detect "no match"',
      'Join criteria use "where", not "on" — X++ has no "on" keyword',
      '"index hint" requires buffer.allowIndexHint(true) to be called first; otherwise silently ignored — use only when measured',
      'Aggregates (sum/avg/count/minof/maxof): when sum would be null X++ returns NO row — guard with "if (buffer)" after the select (runtime-verified: sum over no rows left the buffer false, RecId 0)',
      'A while select where clause that compares with a LOCAL variable is evaluated ONCE, when the query is sent — changing the variable inside the loop does not stop it (runtime-verified: where n < 1 with n raised in the body still iterated all 3 rows). Use break or an if in the body',
      'Non-aggregated fields in select list must appear in "group by" when aggregates are used',
      'validTimeState(dateFrom, dateTo) or validTimeState(asOf): use for date-effective tables (ValidTimeStateFieldType ≠ None). The arguments must be variables or literals — a call expression inside the parentheses is a parse error ("Invalid token \'::\'"), so assign DateTimeUtil::utcNow() to a variable first',
      'order by / group by belong BEFORE the where of the same segment: "select t order by f where c" is legal, "select t where c order by f" is a compile error ("\'join\' expected"). After a join the next segment starts over, so "… join u order by u.f where u.c" is correct',
      'A select EXPRESSION names the TABLE, not a buffer: str s = (select firstOnly CustGroup).Name; passing a declared buffer answers "Table \'cg\' is not found"',
      'doInsert/doUpdate/doDelete bypass overridden methods and event handlers — reserved for data-fix/migration scenarios only',
      'select where clauses take X++ variables, which become SQL parameters — never build a where clause from user text. For DIRECT SQL (Statement / SqlStatementExecutePermission) use executeQueryWithParameters / executeUpdateWithParameters, never string concatenation (see direct-sql)',
    ],
    examples: [
      {
        label: 'crossCompany — correct vs wrong placement',
        code: `// ✅ CORRECT — crossCompany on the driving buffer
select crossCompany custTable
    join custInvoiceJour
    where custInvoiceJour.OrderAccount == custTable.AccountNum;

// ❌ WRONG — crossCompany on joined buffer
select custTable
    join crossCompany custInvoiceJour where …;`,
      },
      {
        label: '"in" operator with container',
        code: `container statusFilter = [CustVendorBlocked::No, CustVendorBlocked::Invoice];
CustTable custTable;
while select AccountNum from custTable
    where custTable.Blocked in statusFilter
{
    info(custTable.AccountNum);
}`,
      },
      {
        label: 'Function in WHERE — wrong vs correct',
        code: `// ❌ WRONG — function call directly in WHERE
select salesTable where salesTable.ShippingDateRequested == DateTimeUtil::getSystemDate(...);

// ✅ CORRECT — assign to variable first
date cutoffDate = DateTimeUtil::getSystemDate(DateTimeUtil::getUserPreferredTimeZone());
select salesTable where salesTable.ShippingDateRequested == cutoffDate;`,
      },
    ],
    related: ['query-patterns', 'set-based', 'query-object-model'],
  },

  // ── CoC Authoring Non-negotiables ───────────────────────────────────────
  {
    id: 'coc-authoring',
    title: 'CoC Authoring Non-negotiables',
    keywords: ['coc', 'chain of command', 'next', 'default parameter', 'wrappable', 'hookable', 'final', 'extensionof', 'wrapper', 'form coc', 'formdatasourcestr', 'static coc', 'replaceable', 'pre', 'post', 'wrap',
      'validatewrite', 'validatefield', 'validatedelete', 'modifiedfield', 'table coc', 'orig', 'pre-image', 'old value', 'xrecord'],
    summary:
      'Strict rules for authoring CoC wrappers. The most common mistake is copying default parameter values. ' +
      `next must always be called at first-level scope. Always use ${READ_METHOD_OPTIONS} before writing any wrapper.`,
    rules: [
      'The EIGHT target kinds, ranked by a census of the 4,015 shipped classes that carry [ExtensionOf] (2026-09-02, case-insensitive): classStr 2,190 · tableStr 783 · formStr 632 · formDataSourceStr 238 · formControlStr 72 · dataEntityViewStr 55 · formDataFieldStr 41 · mapStr 4 · viewStr 2. **queryStr has ZERO shipped uses** — a query is extended by adding ranges in code or by a query extension, not by chain of command. mapStr and viewStr do work and are usually left off the list',
      'What `this` IS depends on the target, and it is the whole reason the kinds are not interchangeable. classStr: an instance of the wrapped CLASS, so this.<method>() reaches its methods. tableStr / mapStr / viewStr: the BUFFER, so this.<Field> reads a field directly (shipped: this.EffectiveDate on an AgreementLine extension, this.MenuItemType on a map one). dataEntityViewStr: the ENTITY, so this.<EntityField> reads a mapped field. formStr: the FormRun, so element-level API is reached through this. formDataSourceStr: the FormDataSource, so this.cursor() is the current record. formControlStr: the CONTROL itself',
      'The declaration shape, by census: `internal final class` 2,715 · `public final class` 735 · `final class` 426. `final` is not optional — the compiler answers "The extension class must be final" — unless the class is `static`, and `internal` is the shipped default because a wrapper is not an API for anyone else. The 41 `static` variants hold static methods only; a static method can be wrapped from a `final` class as well, the wrapper method is static in both',
      'The intrinsic argument count differs per kind and getting it wrong is a compile error, not a runtime surprise: formStr(<form>) takes one, formDataSourceStr(<form>, <datasource>) two, formControlStr(<form>, <control>) two, formDataFieldStr(<form>, <datasource>, <field>) THREE. Shipped example of the last: formDataFieldStr(BankAccountTable, BankAccountTable, AccountNum)',
      'Intrinsic names are case-insensitive and shipped code proves it by accident: dataentityviewstr, mapstr, viewstr, classstr, tablestr, formstr and even clasSstr all appear and all build. Write the camelCase form anyway — the compiler does not care, and a reader does',
      'NEVER copy default parameter values into the wrapper signature — wrapper uses bare parameter types only',
      'next must be at first-level statement scope: NOT inside if/while/for, NOT after return, NOT inside a logical expression. PU21+: permitted inside try/catch/finally',
      'Wrapper must always call next — except on [Replaceable] methods',
      'Signature otherwise matches base exactly: return type, param types and order, static modifier',
      'Static method wrappers must repeat "static". Forms cannot have static-method CoC',
      'Cannot wrap constructors; new parameterless public methods on extension class become the extension\'s own constructor',
      'Extension class shape: [ExtensionOf(<Str>(...))] final class <Target>_Extension — MUST be final, or static when it holds only static methods',
      '[Hookable(false)] blocks CoC entirely. [Wrappable(false)] blocks wrapping; final methods need [Wrappable(true)] to allow wrapping',
      'Form-nested wrapping uses formdatasourcestr, formdatafieldstr, formControlStr. Cannot ADD new methods via CoC — only wrap existing ones (init, validateWrite, clicked, …). Only KERNEL methods of these nested types can be wrapped: a wrapper on a method the form itself adds in X++ compiles and never runs (Learn method-wrapping-coc — see extension-runtime-semantics)',
      'An extension class cannot have: extends or implements, a delegate, a protected field, or a new() with parameters. An extension of a table, view, map or data entity cannot have any field, not even static or const; extensions of classes and forms can (xppc-verified, validate_code rule EXT002)',
      'Wrappers can read/call protected members of the augmented class (PU9+); cannot reach private',
      'Pre-processing: call business logic before next. Post-processing: call next first, then business logic. Wrap: call next inside the logic',
      `Use ${READ_METHOD_OPTIONS} to get exact parameter types before writing the wrapper`,
      'On a TABLE wrapper (validateWrite/validateField/update/delete/modifiedField) the record is already in hand: `this` carries the new values and `this.orig()` the values it was fetched with. NEVER re-read the row — no `select … where x.RecId == this.RecId`, no `MyTable::findRecId(this.RecId)`. That is a database round trip on every write and it returns the current stored state, not this buffer\'s pre-image. On an insert `this.orig()` is empty, so `this.orig().RecId == 0` is the "new record" test. Rule COC006 flags the re-read',
      'The table data methods are declared by kernel types (xRecord/Common), so the symbol index has no row for them and "not found" there is not evidence they do not exist — prepare(mode="change") and get_object_info options:{"method":...} answer for them from a built-in contract instead',
      'REUSE BEFORE CREATING: if a CoC extension class for the target already exists in the custom model (prepare(mode="change") / extension_info(mode="coc") lists them), add the wrapper there — never create a parallel feature-named class (<Target>_<Feature>_Extension) unless the user explicitly requests separation',
      'The class suffix comes from EXTENSION_NAMING_STYLE and existing related artifacts — never from feature names, tickets, or customer names; if it cannot be derived, ask the user',
    ],
    examples: [
      {
        label: 'Default parameter — wrong vs correct',
        code: `// Base method
public void salute(str message = "Hi") { … }

// ✅ CORRECT — no default value in wrapper
public void salute(str message)
{
    next salute(message);
}

// ❌ WRONG — copying the default breaks the CoC contract
public void salute(str message = "Hi")
{
    next salute(message);  // compile error in strict mode
}`,
      },
      {
        label: 'next placement — correct vs wrong scope',
        code: `// ✅ CORRECT — next at first-level scope (post-processing)
public boolean validateWrite()
{
    boolean ret = next validateWrite();  // first-level ✅
    if (this.CreditMax > 1000000)
        ret = checkFailed("@MyModel:CreditLimitExceeded");
    return ret;
}

// ❌ WRONG — next inside an if block
public void post()
{
    if (this.shouldPost())
        next post();  // NOT first-level scope ❌
}`,
      },
    ],
    // enum-conversions carries the worked validateWrite example (orig() + enum2Str
    // + a label with placeholders). The link was one-directional, so a query about
    // validateWrite reached these rules and never the example.
    related: ['coc', 'event-handlers', 'class-inheritance', 'enum-conversions'],
  },

  // ── X++ Class & Method Rules ─────────────────────────────────────────────
  {
    id: 'xpp-class-rules',
    title: 'X++ Class & Method Rules',
    keywords: ['class', 'method', 'access modifier', 'public', 'protected', 'private', 'internal', 'final', 'abstract', 'static', 'constructor', 'new', 'construct', 'parm', 'this', 'extension method', 'override', 'optional parameter', 'pass by value', 'var', 'const', 'macro'],
    summary:
      'X++ class and method rules: access defaults, constructor pattern, modifier order, this usage, extension methods, optional parameters, and pass-by-value semantics.',
    rules: [
      'Class default access = public. Removing "public" does NOT make a class non-public. Use internal, final, abstract deliberately',
      'Instance fields default = protected — NEVER make them public; expose via parmFoo() accessors',
      'Constructor pattern: new() is protected, public static construct() factory; init() for post-construction setup',
      'Method modifier order: [edit|display] [public|protected|private|internal] [static|abstract|final]. `internal protected` compiles in either order, but display/edit and static are MUTUALLY EXCLUSIVE — "display static Name m()" is "Conflicting modifiers \'static display\'" (xppc-verified). Keep to the documented order so the AOT diff stays readable',
      'Combined access modifiers: "protected internal" COMPILES (xppc-verified); "private protected" does NOT — xppc rejects it as "Conflicting modifiers"',
      'Override visibility: must be at least as accessible as the base method. private is not overridable',
      'Optional parameters must come after required ones; all preceding parameters must be supplied. Use prmIsDefault(_x) to detect "was this passed"',
      'All parameters are pass-by-value — mutating a parameter does NOT affect the caller\'s variable',
      '"this" is required for instance method calls; cannot qualify class-declaration member variables (use bare name); cannot be used in static methods; cannot qualify static methods (use ClassName::method())',
      'Extension methods (target Class/Table/View/Map): extension class must be static, name ends _Extension; methods are public static; first param is the target type, supplied by runtime',
      'Constants over macros: public const str FOO = "bar"; at class scope; reference via ClassName::FOO or unqualified inside the class',
      '"var" keyword only when the type is obvious from initialization; skip when ambiguous',
      'Declare variables close to first use, smallest scope; compiler rejects shadowing',
      'NO method overloading and NO constructor overloading — one new() per class; simulate with optional parameters or distinct static newFromX()/construct() factories',
      'NO C# property syntax — the accessor-pair convention is the parm method: public FromDate parmFromDate(FromDate _v = fromDate) { fromDate = _v; return fromDate; }',
      'NO generics, NO lambdas/anonymous methods — .NET-only features; generic types are reachable only through .NET interop',
      'Local (nested) functions may be declared anywhere in a method body — before or after statements — and see the locals declared above them; legacy feature, prefer private methods',
      'Static constructor: static void TypeNew() runs once on first use of the class — the supported place for one-time static-state init. "Once" means once per USER SESSION: static fields are not shared between sessions, so they are no AOS-wide cache (Learn xpp-static-classes — see static-state-scope)',
      'Interfaces: implement a comma-separated list; interface members are implicitly public; name prefix convention is I',
    ],
    related: ['coc-authoring', 'coc', 'class-inheritance', 'xpp-declarations'],
  },

  // ── Class Inheritance ───────────────────────────────────────────────────
  {
    id: 'class-inheritance',
    title: 'Class Inheritance (extends, super, abstract/final, is/as) — and how it meets CoC',
    keywords: ['inheritance', 'inherit', 'inherited', 'extends', 'super', 'base class', 'derived class',
      'subclass', 'superclass', 'ancestor', 'override', 'overriding', 'abstract', 'final class',
      // NB: no 1–2 character keywords here. scoreEntry() does token.includes(k),
      // so a keyword like "is" scores against any token containing it
      // ("nonexistent") and the topic would match essentially every query.
      'is operator', 'as operator', 'downcast', 'polymorphism', 'virtual',
      'class hierarchy', 'parent class'],
    summary:
      'X++ has single class inheritance and every non-final method is virtual. The trap in D365FO is that ' +
      'inheritance is invisible in metadata: the AOT stores only DECLARED members, so a subclass never lists ' +
      'the methods it inherits — you have to walk Extends to find where a method really lives. CoC does cope ' +
      'with inheritance: a wrapper may target a subclass for a method that subclass only inherits.',
    rules: [
      'Single inheritance only — a class may extend exactly one base class. For multiple contracts use interfaces (implements)',
      'Every non-static, non-final method is virtual: there is no `virtual` and no `override` keyword — redeclaring the same signature in a subclass overrides it',
      'super() calls the BASE implementation of the method you are currently in — not an arbitrary base method. In new() it must run before `this` is used',
      'final class = cannot be subclassed; final method = cannot be overridden. abstract class = cannot be instantiated; an abstract method must be implemented by every concrete subclass',
      'Override visibility must be at least as accessible as the base method; private methods are not overridable (see xpp-class-rules)',
      '`is` tests the runtime type, `as` is a safe downcast that yields null on failure — prefer both over classId comparisons',
      'METADATA TRAP: the AOT stores declared members only. get_object_info on a subclass does NOT list inherited methods, and a bridge/XML read of that one class cannot see them. Walk Extends to find the declaring class before concluding a method does not exist',
      'CoC CAN wrap a method the augmented class only inherits — an extension whose [ExtensionOf] names the subclass, wrapping a method declared on its base class, compiles (verified against xppc)',
      'Such a wrapper binds to the BASE declaration: its signature is validated against the base, and on a mismatch the compiler says "The augmented class \'<Base>\' provides a method by this name, but ... the parameter profile does not match" — it names the DECLARING class, not the one in your [ExtensionOf]. That is not a mistake in your attribute',
      'Choosing the CoC target is therefore a SCOPE decision, not a correctness one: extend the subclass to affect only it, extend the declaring class to affect every subclass',
      'Wrapping a name that exists nowhere in the chain fails with "The next method cannot be invoked in method \'X\' because it\'s not a Chain Of Command Method"',
      'Subclassing a Microsoft class in your own model does NOT make standard code use your subclass — standard factories instantiate their own type. Use CoC, event handlers, or SysExtension where the base is designed for substitution',
    ],
    examples: [
      {
        label: 'Where a method actually lives (walk Extends before concluding "not found")',
        code: `// Real chain in the AOT:
//   SalesFormLetter_Invoice  extends  SalesFormLetter  extends  FormLetterServiceController
//
// promptAndRun() is declared on SalesFormLetter.
// SalesFormLetter_Invoice INHERITS it but does not declare it, so a member
// listing of the leaf class will not show it at all. "Not in the list" means
// "not declared here", never "does not exist".`,
      },
      {
        label: 'CoC on an inherited method — both targets compile, pick by scope',
        code: `// (a) Narrow: only SalesFormLetter_Invoice is affected.
[ExtensionOf(classStr(SalesFormLetter_Invoice))]
final class SalesFormLetter_InvoiceMy_Extension
{
    // Signature must match the declaration on SalesFormLetter — that is what
    // the compiler validates against, and what it names if you get it wrong.
    public void promptAndRun()
    {
        next promptAndRun();
    }
}

// (b) Broad: every subclass of SalesFormLetter is affected.
[ExtensionOf(classStr(SalesFormLetter))]
final class SalesFormLetterMy_Extension
{
    public void promptAndRun()
    {
        next promptAndRun();
    }
}`,
      },
      {
        label: 'super() and constructor chaining',
        code: `public class MyPostingBatch extends RunBaseBatch
{
    MyPostingBatch  chainedFrom;
}

public void new()
{
    super();            // base construction first — before touching this
    chainedFrom = null;
}

public boolean canGoBatch()
{
    // super() here = RunBaseBatch's implementation of canGoBatch, not some
    // other base method. Combine, do not replace, unless you mean to.
    return super() && this.parmIsChained() == false;
}`,
      },
      {
        label: 'is / as instead of type ids',
        code: `FormLetterServiceController  controller = this.buildController();

if (controller is SalesFormLetter_Invoice)
{
    SalesFormLetter_Invoice invoice = controller as SalesFormLetter_Invoice;
    invoice.parmShowDialog(false);
}`,
      },
    ],
    related: ['coc', 'coc-authoring', 'xpp-class-rules', 'sysextension', 'table-inheritance'],
  },

  // ── SysDa Framework ─────────────────────────────────────────────────────
  {
    id: 'sysda',
    title: 'SysDa Framework — Fluent Query API',
    keywords: ['sysda', 'sysdaqueryobject', 'sysdafindstatement', 'sysdafindobj', 'sysdaupdatestatement', 'sysdaupdateobject', 'sysdainsertstatement', 'sysdadeletestatement', 'sysdaequalsexpression', 'sysdafieldexpression', 'sysdavalueexpression', 'fluent query', 'dynamic query', 'sysdajoinkind'],
    summary:
      'SysDa is the modern X++ fluent/object-oriented query API. Use for dynamic queries where shape depends on runtime conditions. ' +
      'Use "select/while select" for static, known-at-compile-time queries (cleaner, faster to read, compile-time field validation).',
    rules: [
      'SysDaQueryObject: root query builder — set table buffer via constructor: new SysDaQueryObject(custTable)',
      'SysDaSearchObject / SysDaSearchStatement: a SysDaQueryObject is NOT executable on its own — wrap it first (new SysDaSearchObject(queryObject)), then loop with searchStatement.findNext(searchObject). The iterator methods take a SysDaSearchObject, never the SysDaQueryObject',
      'SysDaSearchStatement.next() compiles but is marked obsolete ("Use the findNext method instead of this method"): same argument, same boolean result',
      'An X++ enum passed to SysDaValueExpression must go through enum2int() — the parameter is System.Object and will not accept the enum directly',
      'SysDaFindObject / SysDaFindStatement: firstOnly equivalent — returns true/false, populates buffer',
      'SysDaUpdateObject / SysDaUpdateStatement: set-based update without row-by-row fetch',
      'SysDaInsertObject / SysDaInsertStatement: set-based insert from another query result',
      'SysDaDeleteObject / SysDaDeleteStatement: set-based delete',
      'Joins: qe.joinClause(SysDaJoinKind::InnerJoin, joinQe) — supports Inner, Outer, Exists, NotExists',
      'Where clause: qe.whereClause(new SysDaEqualsExpression(new SysDaFieldExpression(...), new SysDaValueExpression(...)))',
      'Use SysDa when: query shape depends on runtime conditions, building framework/reusable logic, dynamic field selection',
      'Use "select/while select" when: static queries, compile-time field validation, clarity is preferred',
    ],
    examples: [
      {
        label: 'Basic SysDa search',
        code: `CustTable custTable;
var qe = new SysDaQueryObject(custTable);
qe.whereClause(new SysDaEqualsExpression(
    new SysDaFieldExpression(custTable, fieldStr(CustTable, AccountNum)),
    new SysDaValueExpression('US-001')
));
// A query object is not executable — wrap it in a search object first.
var so = new SysDaSearchObject(qe);
var ss = new SysDaSearchStatement();
while (ss.findNext(so))
{
    info(custTable.AccountNum);
}`,
      },
      {
        label: 'SysDa inner join',
        code: `CustTable custTable;
CustTrans custTrans;
var qMain  = new SysDaQueryObject(custTable);
var qJoin  = new SysDaQueryObject(custTrans);
qJoin.whereClause(new SysDaEqualsExpression(
    new SysDaFieldExpression(custTrans, fieldStr(CustTrans, AccountNum)),
    new SysDaFieldExpression(custTable, fieldStr(CustTable, AccountNum))
));
qMain.joinClause(SysDaJoinKind::InnerJoin, qJoin);

var so = new SysDaSearchObject(qMain);
var ss = new SysDaSearchStatement();
while (ss.findNext(so))
{
    info(custTable.AccountNum);
}`,
      },
    ],
    related: ['query-patterns', 'query-object-model'],
  },

  // ── AOT Query Object Model ──────────────────────────────────────────────
  {
    id: 'query-object-model',
    title: 'AOT Query Object Model (Query / QueryRun)',
    keywords: ['query', 'queryrun', 'querybuilddsource', 'querybuildatasouce', 'querybuildrange', 'queryvalue', 'sysquery', 'findorcreaterange', 'adddatasource', 'addrange', 'addsortfield', 'joinmode', 'allowcrosscompany', 'addcompanyrange'],
    summary:
      'The Query/QueryRun classes execute AOT-defined or runtime-built queries. Use for form/report data binding, ' +
      'when users dynamically modify filters (SysQueryForm), or when the same query is reused across multiple consumers.',
    rules: [
      'Query: defines structure (data sources, ranges, sorting, joins)',
      'QueryBuildDataSource (QBDS): one table in the query — add via query.addDataSource(tableNum(T))',
      'QueryBuildRange: filter — qbds.addRange(fieldNum(T, Field)).value(queryValue("X"))',
      'QueryRun: executes the query and iterates results via next() and get(tableNum(T))',
      'SysQuery::findOrCreateRange(qbds, fieldNum): idempotent range addition — use instead of addRange to avoid duplicate ranges',
      'QueryBuildDataSource::addDataSource(): nested join (child data source within parent DS)',
      'qbds.joinMode(JoinMode::ExistsJoin): set join type at runtime — ExistsJoin, NoExistsJoin, OuterJoin, InnerJoin',
      'query.allowCrossCompany(true) + query.addCompanyRange("dat"): cross-company at Query level',
      'Use AOT Query objects when: forms/reports bind to them, reusable across multiple consumers',
      'Use runtime Query when: user can dynamically modify filters (SysQueryRun), batch dialog filtering needed',
      'Use "select" for: inline data access where no dynamic filter UI is needed',
      // Measured, not taken from docs: CustTable outer-joined to CustGroup with a condition on
      // CustGroup. The range landed in ON and customers of other groups were still returned; the
      // filter landed in WHERE and they were not.
      'RANGE vs FILTER, and they are not the same: a range restricts the data source BEFORE the join, a QueryFilter restricts the joined RESULT. On an outer join a range on the child goes into the ON clause and KEEPS the unmatched parents (with an empty child buffer); a filter on the child goes into the WHERE clause and DROPS them, so the outer join acts like an inner join. query.addQueryFilter(qbds, fieldStr(T, Field)).value(SysQuery::value(v)). QueryFilter is a kernel class, so no metadata lookup will find it',
      'Combining conditions: on the SAME field, range + range and filter + filter are combined with OR, but range + filter with AND; conditions on different fields are combined with AND. A filter with an empty value is ignored. A filter on an exists-joined data source throws "Query filter cannot be specified on data source ... because it is part of an exist/notexist join sub query" — use a range there',
      'Range VALUES are a small expression language, not literals: "A..B" is a range, "!X" excludes, "X*" is a prefix, and "((Field1 == 1) || (Field2 == 2))" is a whole expression in ONE range string. Build them with SysQuery:: rather than by hand — SysQuery::value(v) (escapes reserved characters), ::valueNot(v), ::range(from, to), ::valueEmptyString(), ::valueNotEmptyString(), ::valueUnlimited(), ::valueLike(v)',
      'qbds.addLink(fieldNum(MyParent, F), fieldNum(MyChild, F)) joins a child data source when no AOT relation exists (or the relation is not the one you want); relations() and fetchMode() decide whether the platform adds its own links on top',
      'A user-callable range function: put a static method on an extension of SysQueryRangeUtil, decorate it [QueryRangeFunction()], and users can type "(myOpenOnly())" into the filter dialog. Verified to compile: [ExtensionOf(classStr(SysQueryRangeUtil))] public static class MyRanges_Extension with public static str myOpenOnly(). The shipped ones — currentUserId(), currentDate(), dateRange(), monthRange(), greaterThanDate() — are the model to copy',
      'SysQuery::findOrCreateQueryFilter is the filter twin of findOrCreateRange; both are the idempotent form and are what a form extension should use, since it may run after the base form already added its own',
      'JoinMode (ExistsJoin / InnerJoin / NoExistsJoin / OuterJoin) is a KERNEL enum, like QueryFilter — no metadata lookup will find it, and that is not evidence against it',
      'Proving a filter did what a range would not means counting DISTINCT PARENTS, not rows: an outer join returns one row per parent/child pair, so a plain row count hides exactly the difference. Collect the parent keys into a Set',
    ],
    examples: [
      {
        label: 'Runtime Query with range and sorting',
        code: `Query query = new Query();
QueryBuildDataSource qbds = query.addDataSource(tableNum(CustTable));
qbds.addRange(fieldNum(CustTable, CustGroup)).value(queryValue('10'));
qbds.addSortField(fieldNum(CustTable, AccountNum));
QueryRun qr = new QueryRun(query);
while (qr.next())
{
    CustTable ct = qr.get(tableNum(CustTable));
    info(ct.AccountNum);
}`,
      },
      {
        label: 'SysQuery::findOrCreateRange — idempotent pattern',
        code: `// Use in form init() or executeQuery() CoC — safe to call multiple times
QueryBuildDataSource qbds = this.queryBuildDataSource();
SysQuery::findOrCreateRange(
    qbds,
    fieldNum(CustTable, CustGroup)).value('DOM');`,
      },
    ],
    related: ['query-patterns', 'sysda'],
  },

  // ── FormRun Lifecycle ───────────────────────────────────────────────────
  {
    id: 'formrun-lifecycle',
    title: 'FormRun Lifecycle & Form Extension Points',
    keywords: ['formrun', 'form lifecycle', 'form init', 'form run', 'executequery', 'formdatasource', 'active', 'validatewrite', 'clicked', 'modified', 'form extension', 'research', 'element.args', 'element.design', 'formcontrol', 'formletterservicecontroller'],
    summary:
      'D365FO forms follow a strict initialization sequence. Extensions use CoC on lifecycle methods. ' +
      'Never guess control names — use get_object_info(objectType="form", name=formName, options={searchControl:"..."}) before extending.',
    rules: [
      'Initialization sequence: form.init() → FormDataSource.init() per DS → form.run() → FormDataSource.executeQuery()',
      'form.init(): form structure loaded, data sources NOT yet active — safe for: adding ranges, modifying query before first run',
      'FormDataSource.init(): each data source initializes — add default ranges here, link types resolved',
      'FormDataSource.executeQuery(): fires on each refresh — modify query dynamically here (e.g., based on active record)',
      'FormDataSource.active(): fires when cursor moves to a new record — update dependent data sources or UI state',
      'FormDataSource.validateWrite(): custom validation before save — return false to prevent save',
      'FormDataSource.write() IS the save: code before super() (or next) can still change the record, code after it runs once the record is written, inside the same transaction — so it is not committed yet',
      'FormControl.clicked(): button click handler. FormControl.modified(): field value changed handler',
      'FormDataSource.research(true): refresh grid keeping cursor position (preferred over executeQuery for UI refresh)',
      'element.args(): access caller context (menu item, record, enum parameter passed via Args)',
      'FormDataSource.queryBuildDataSource(): access underlying QueryBuildDataSource for runtime range manipulation',
      'element.design().controlName(formControlStr(MyForm, MyControl)): access control instance by name at runtime',
      'NEVER guess control names — they differ from field names and are often prefixed; use get_object_info(objectType="form", name=formName, options={searchControl:"..."})',
      'Use [ExtensionOf(formStr(...))] for form-level CoC; forms cannot have static-method CoC',
      'Add data sources via d365fo_file(action="modify", operation="add-data-source")',
      'Add controls via d365fo_file(action="modify", operation="add-control", parentControl="TabGeneral")',
      'Typical overrides per pattern — SimpleList/setup: DS initValue + validateWrite; DetailsMaster: form init + DS active/validateWrite; DetailsTransaction: lines DS initValue (defaults from header) + header DS active; Dialog: form init (read element.args()) + closeOk; Lookup: form init + DS executeQuery (caller-context filter)',
      'generate_object(mode="scaffold", objectType="form", includeMethodStubs=true) injects these pattern-appropriate stubs automatically; object_patterns(domain="form", action="spec", pattern) lists them',
    ],
    related: ['coc', 'form-patterns'],
  },

  // ── Reading Excel / CSV files in X++ ──────────────────────────────────────
  {
    id: 'file-readers',
    title: 'Reading Excel (XLSX) & CSV Files in X++',
    keywords: ['excel', 'xlsx', 'csv', 'openxml', 'spreadsheet', 'sysexcel', 'commaio', 'asciiio', 'file upload', 'fileupload', 'import file', 'read file', 'streamreader', 'fileuploadtemporarystoragestrategy', 'office', 'epplus'],
    summary:
      'Reading uploaded Excel/CSV in cloud D365FO must be STREAM-based: the AOS is sandboxed (no Office, no arbitrary file-system access). ' +
      'Use the OpenXML SDK (DocumentFormat.OpenXml) for XLSX and a stream reader for CSV, both fed from a FileUpload stream — never COM Excel or file-path readers.',
    migration: {
      ax2012: 'SysExcelApplication / SysExcelWorksheet (COM), or CommaIo("C:\\\\file.csv") / AsciiIo file-path readers',
      d365fo: 'DocumentFormat.OpenXml.Packaging.SpreadsheetDocument over a System.IO.Stream (XLSX); CommaTextStreamIo / System.IO.StreamReader over a stream (CSV)',
    },
    rules: [
      'XLSX: use the OpenXML SDK — DocumentFormat.OpenXml.Packaging.SpreadsheetDocument::Open(stream, false). It is the only server-side-supported reader.',
      '⛔ NEVER use SysExcelApplication / SysExcelWorksheet / Microsoft.Office.Interop.Excel — COM Office is NOT installed on cloud AOS; it throws at runtime.',
      'CSV: read from a System.IO.Stream via CommaTextStreamIo (X++) or System.IO.StreamReader (.NET). ⛔ NEVER use file-path CommaIo / AsciiIo — the AOS has no access to a client/server file path.',
      'Get the stream from a FileUpload control: FileUploadTemporaryStorageStrategy.uploadResultFileName() → File::UseFileFromURL / openFileUploadDialog returns the stream. In a SysOperation, accept the storage URL as a contract member.',
      'CommaTextStreamIo.parmDelimiter / parmRecordDelimiter to set separators; check inFieldDelimiter for semicolon-separated regional CSVs.',
      'Always wrap .NET interop in try/catch and dispose: use System.IO streams in a try/finally and call package.Dispose()/Close().',
      'Encoding matters for CSV: read with the right System.Text.Encoding (UTF-8 vs ANSI/1252) or accented characters corrupt.',
      'For large imports prefer the Data Management Framework (DMF) with a file entity — hand-rolled readers are for ad-hoc/lightweight cases.',
    ],
    examples: [
      {
        label: 'XLSX — EPPlus over an uploaded stream',
        code: `using OfficeOpenXml;

public void readExcel(System.IO.Stream _stream)
{
    using (ExcelPackage package = new ExcelPackage(_stream))
    {
        ExcelWorksheet sheet   = package.get_Workbook().get_Worksheets().get_Item(1);   // 1-based
        int            lastRow = sheet.get_Dimension().get_End().get_Row();

        for (int row = 2; row <= lastRow; row++)   // row 1 is the header
        {
            str itemId = sheet.get_Cells().get_Item(row, 1).get_Text();
            // …
        }
    }
}`,
      },
      {
        label: 'CSV — stream-based reader (cloud-safe)',
        code: `public void readCsv(System.IO.Stream _stream)
{
    CommaTextStreamIo io = CommaTextStreamIo::constructForRead(_stream);
    io.inFieldDelimiter(';');          // regional CSV
    container line = io.read();         // header
    while (io.status() == IO_Status::Ok)
    {
        line = io.read();
        if (io.status() != IO_Status::Ok) break;
        str itemId = conPeek(line, 1);
        // …
    }
}`,
      },
    ],
    related: ['data-management-framework', 'error-handling'],
  },

  // ── Parallel / multi-threaded batch ───────────────────────────────────────
  {
    id: 'parallel-batch',
    title: 'Parallel (Multi-threaded) Batch Processing',
    keywords: ['parallel batch', 'multithread', 'multi-threaded', 'batchheader', 'addruntimetask', 'runtime task', 'batch task', 'fan out', 'partition', 'threads', 'batch bundling', 'addtask', 'adddependency', 'concurrent'],
    summary:
      'To process large workloads in parallel, fan the work out into independent batch tasks added to one BatchHeader — the batch engine runs them concurrently across batch threads/AOS instances. ' +
      'A single run() method is single-threaded; ⛔ never use System.Threading inside batch.',
    rules: [
      'Fan-out pattern: in the controller/operation, partition the work (e.g. by a key range) and add one task per partition to a BatchHeader. A new job: BatchHeader::construct(), addTask(task), save(). From inside a running batch task: BatchHeader::construct(this.parmCurrentBatch().BatchJobId), addRuntimeTask(task, this.parmCurrentBatch().RecId) then save(). The second argument is the running task: the new one takes its batch group when it has none of its own, and tasks that wait for the running task then wait for the new one too. A SysOperation service has no parmCurrentBatch(); it calls this.getCurrentBatchHeader() and this.getCurrentBatchTask().',
      'Each task is its own SysOperation service call (or an existing RunBaseBatch class) that processes ONE partition with its own ttsbegin/ttscommit scope — never one giant transaction across all data.',
      '⛔ NEVER use System.Threading.Thread / Tasks inside batch code — the batch framework owns threading; manual threads are unsupported and unsafe with the session/company context.',
      'Concurrency is controlled by the batch group + the AOS "Maximum batch threads" setting — not by your code. Size partitions so each task is a few minutes of work.',
      'Use BatchHeader::getCurrentBatchHeader() when adding tasks from within an already-running batch (self-spawning); construct a fresh BatchHeader when scheduling from a UI controller.',
      'Only add addDependency() between tasks when ordering is required — independent tasks with no dependencies maximise parallelism.',
      'Make each task idempotent/resumable: a parallel task may be retried after a transient failure, so guard against double-processing (e.g. status flag, RecId watermark).',
      'For data-parallel set work, also consider SysOperation with parmExecutionMode(SysOperationExecutionMode::ScheduledBatch) plus task fan-out — but the BatchHeader split is the canonical approach.',
    ],
    examples: [
      {
        label: 'Fan out independent tasks to one BatchHeader',
        code: `public void scheduleParallel(List _partitions)
{
    BatchHeader batchHeader = BatchHeader::construct();
    batchHeader.parmCaption("@MyModel:ParallelImport");

    ListEnumerator le = _partitions.getEnumerator();
    while (le.moveNext())
    {
        SysOperationServiceController task = new SysOperationServiceController(
            classStr(MyPartitionService),
            methodStr(MyPartitionService, process),
            SysOperationExecutionMode::Synchronous);

        // '_contract' is the parameter name of process()
        MyPartitionContract contract = task.getDataContractObject('_contract') as MyPartitionContract;
        contract.parmPartitionKey(le.current());

        // This is a new job. From inside a running batch task see the first rule of this topic.
        batchHeader.addTask(task);
    }

    batchHeader.save();   // tasks now run concurrently across batch threads
}`,
      },
    ],
    related: ['sysoperation', 'transactions', 'performance'],
  },

  // ── Direct SQL execution ──────────────────────────────────────────────────
  {
    id: 'direct-sql',
    title: 'Direct SQL Execution (Connection / Statement)',
    keywords: ['direct sql', 'connection', 'userconnection', 'statement', 'resultset', 'sqlstatementexecutepermission', 'executequery', 'executeupdate', 'ado', 'raw sql', 'sqlsystem', 'forceliterals sql'],
    summary:
      'Direct SQL (Connection + Statement + ResultSet) bypasses the X++ data layer for performance-critical reads. ' +
      'It REQUIRES an explicit SqlStatementExecutePermission assert, and must use parameters — never string-concatenate user input.',
    rules: [
      'Always assert before executing: new SqlStatementExecutePermission(sql).assert();  run the statement;  CodeAccessPermission::revertAssert();  — without the assert you get a CAS runtime error.',
      '⛔ NEVER concatenate user input into the SQL string — SQL injection. Write @name in the SQL, fill a Map from SqlParams::create() with add(\'name\', value) and run executeQueryWithParameters(sql, params) or executeUpdateWithParameters(sql, params).',
      'Prefer X++ set-based operations (insert_recordset / update_recordset / delete_from) first — direct SQL is a last resort for reads X++ cannot express efficiently.',
      'Use Connection for the current company/partition DB; UserConnection when you need an explicit, separate transaction scope.',
      'Qualify by DataAreaId AND Partition in the WHERE clause — direct SQL does NOT apply the automatic company/partition filter that X++ select does.',
      'Field/table names in raw SQL are the SQL names (e.g. RECID, DATAAREAID) — use fieldId2name/tableId2name or dbg names, not necessarily the AOT label-cased names.',
      'Dispose/close ResultSet and Statement; keep the asserted scope as narrow as possible (assert immediately before execute, revert immediately after).',
      'Direct DDL, cross-database and use of forceLiterals are restricted/forbidden on cloud — keep direct SQL to parameterised SELECTs against the AX database.',
    ],
    examples: [
      {
        label: 'SELECT with the required permission assert',
        code: `Connection  conn = new Connection();
Statement   stmt = conn.createStatement();
str         sql  = 'SELECT RECID, ACCOUNTNUM FROM CUSTTABLE '
                 + 'WHERE PARTITION = @partition AND DATAAREAID = @company AND CUSTGROUP = @custGroup';

// Values travel as parameters, never inside the SQL text
Map         params = SqlParams::create();
params.add('partition', getCurrentPartitionRecId());
params.add('company', curExt());
params.add('custGroup', _custGroup);

// REQUIRED — assert immediately before execute, revert immediately after
new SqlStatementExecutePermission(sql).assert();
try
{
    ResultSet rs = stmt.executeQueryWithParameters(sql, params);
    while (rs.next())
    {
        int64 recId      = rs.getInt64(1);
        str   accountNum = rs.getString(2);
        // …
    }
}
finally
{
    CodeAccessPermission::revertAssert();
}`,
      },
    ],
    related: ['set-based', 'select-statement', 'performance'],
  },

  // ── Menus & submenu nesting ────────────────────────────────────────────────
  {
    id: 'menu-navigation',
    title: 'Menus, Menu Items & Submenu Nesting',
    keywords: ['menu', 'submenu', 'sub-menu', 'navigation', 'axmenu', 'axmenuelement', 'menu item', 'nesting', 'inquiries and reports', 'menu extension', 'axmenuextension'],
    summary:
      'An AxMenu\'s <Elements> holds AxMenuElement entries discriminated by i:type: a menu ITEM ' +
      '(AxMenuElementMenuItem), an inline SUBMENU (AxMenuElementSubMenu — a folder such as "Inquiries ' +
      'and reports", with its own Name, Label and nested <Elements>), a reference to ANOTHER menu object ' +
      '(AxMenuElementMenuReference), a Tile or a Separator. A standard menu is changed through an ' +
      'AxMenuExtension, never edited itself. Three operations write both: add-submenu, add-menu-item-to-menu and remove-menu-element.',
    rules: [
      'Use the operations, never hand-written or overwritten XML: d365fo_file(action="modify", objectType="menu" (a menu of your own model) | "menu-extension" (a standard menu), operation="add-submenu", params={ submenuName, submenuLabel, parentMenuElement }) and operation="add-menu-item-to-menu", params={ menuItemToAdd, menuItemToAddType, parentMenuElement }. operation="remove-menu-element", params={ menuElementName } takes an element out; to move one, remove it and add it again. parentMenuElement is the PLAIN name of the submenu it goes under (nested ones too, e.g. "EInvoice" under Setup), omitted = top level.',
      'A menu ITEM into a STANDARD menu: create a menu-extension ("<BaseMenu>.<Prefix>Extension"), then add-menu-item-to-menu on it. To group items in a new folder, add-submenu on the extension first, then add-menu-item-to-menu with parentMenuElement=<the new submenu>.',
      'Menu item: <AxMenuElement xmlns="" i:type="AxMenuElementMenuItem"><Name>X</Name><MenuItemName>X</MenuItemName><MenuItemType>Action|Output</MenuItemType></AxMenuElement> — MenuItemType may be left out for Display.',
      'Submenu: an INLINE folder, <AxMenuElement xmlns="" i:type="AxMenuElementSubMenu"><Name>X</Name><Label>@Model:Id</Label><Elements>…its items…</Elements></AxMenuElement>. Do not write a <SubMenu> field: none of 101 submenus in 44 shipped menu and extension files has one. A submenu is NOT a separate AxMenu object.',
      'Another menu OBJECT inside a menu is an AxMenuElementMenuReference with <MenuName> — how every MainMenu.* extension hooks a module menu into the main menu.',
      'In an AxMenuExtension each root entry is <AxMenuExtensionElement><Parent>submenu of the base menu</Parent><MenuElement i:type="…">…</MenuElement></AxMenuExtensionElement>; a submenu the extension adds itself holds its items nested in its own <Elements>, without <Parent>. The operations write both shapes.',
      'Element names are unique in the whole menu (base menu and all its extensions), whatever the kind — items, submenus, tiles: a duplicate fails the build ("Multiple elements have the same name"), and a <Parent> names a submenu by its plain name. The same menu item placed twice gets a second Name (MenuItemName stays the item); the operations do that for you. A <Parent> that names no submenu can pass the build, and the element is then missing from the menu.',
      'Always verify with build_d365fo_project: a wrong element type name (e.g. the plausible-looking but nonexistent "AxMenuElementMenu") is NOT caught by xppc itself — it only surfaces when the separate GenerateMetadata runtime-metadata step tries to deserialize the file ("cannot be deserialized as AxMenu ... no knowledge of any type that maps to this name").',
    ],
    examples: [
      {
        label: 'A menu of your own model: one item and an inline submenu with its item',
        code: `<AxMenu xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V1">
  <Name>MyModule</Name>
  <Label>@MyModel:MyModule</Label>
  <Elements>
    <AxMenuElement xmlns="" i:type="AxMenuElementMenuItem">
      <Name>MyEquipment</Name>
      <MenuItemName>MyEquipment</MenuItemName>
    </AxMenuElement>
    <AxMenuElement xmlns="" i:type="AxMenuElementSubMenu">
      <Name>MySetup</Name>
      <Label>@MyModel:Setup</Label>
      <Elements>
        <AxMenuElement xmlns="" i:type="AxMenuElementMenuItem">
          <Name>MyParameters</Name>
          <MenuItemName>MyParameters</MenuItemName>
        </AxMenuElement>
      </Elements>
    </AxMenuElement>
  </Elements>
</AxMenu>`,
      },
    ],
    related: ['security', 'form-patterns'],
  },

  // ── Custom Services & OData Actions ─────────────────────────────────────
  {
    id: 'custom-services',
    title: 'Custom Services & OData Actions (Service Classes, Service Groups)',
    keywords: ['custom service', 'service', 'service group', 'odata action', 'sysentrypointattribute', 'sysentrypoint', 'axservice', 'axservicegroup', 'api services', 'service operation', 'json endpoint', 'integration endpoint', 'bound action', 'unbound action'],
    summary:
      'Custom services expose X++ business logic as callable REST/SOAP operations. A service class holds the ' +
      'operation methods, an AxService names them, and an AxServiceGroup publishes them at /api/services. ' +
      'OData actions are the entity-bound alternative for verbs that do not fit CRUD.',
    rules: [
      'Service class: a normal X++ class whose PUBLIC methods become operations; each parameter/return type is a [DataContract] class or a primitive',
      'Authorization: do NOT put [SysEntryPointAttribute] on custom service operations — it is deprecated in AX7/D365FO and xppc emits "\'SysEntryPointAttribute\' is obsolete: This attribute is deprecated in AX7." for it (a BP warning that fails a clean build). Modern JSON/SOAP service endpoints enforce access rights without it, so OMIT it. The same holds for SysOperation service methods',
      'AxService object: <Name>, <Class> (the service class), <ExternalName>, and <ServiceOperations> holding one <AxServiceOperation> per exposed method — each with <Name> (the external operation name) and <Method> (the X++ method). NOT a flat <Operations> list of names',
      'AxServiceGroup object: groups one or more services via <Services><AxServiceGroupService><Name>+<Service>; its name is the URL segment — endpoint is /api/services/<ServiceGroup>/<Service>/<Operation>. Set <AutoDeploy>Yes</AutoDeploy> to publish it without a manual deployment step',
      'Create both through d365fo_file(action="create", objectType="service" | "service-group") — do not hand-write the XML',
      'Data contract parameters: use [DataContractAttribute] classes with [DataMemberAttribute] parm methods — same contract style as SysOperation',
      'OData actions (entity-bound verbs): add a public static method on the data entity decorated with [SysODataActionAttribute("ActionName", true)]; first parameter type controls bound (entity) vs unbound (collection) — call at /data/Entities/Microsoft.Dynamics.DataEntities.ActionName',
      'Return a strongly-typed contract or a container — never raw text; keep operations idempotent where possible',
      'NEVER put long-running work in a synchronous service operation — schedule a SysOperation batch and return a job reference',
      'Custom services run under the caller\'s security context — enforce access with security privileges/duties granted on the service operation (entry point type ServiceOperation), not with hand-rolled checks or the deprecated SysEntryPointAttribute',
    ],
    examples: [
      {
        label: 'Service class + operation (no SysEntryPointAttribute — deprecated for custom services)',
        code: `// 1. Data contract for the request payload
[DataContractAttribute]
class MyPriceRequestContract
{
    ItemId itemId;

    [DataMemberAttribute('ItemId')]
    public ItemId parmItemId(ItemId _itemId = itemId)
    {
        itemId = _itemId;
        return itemId;
    }
}

// 2. Service class — the operation method
class MyPriceService
{
    /// <summary>
    /// Returns the current sales price for an item.
    /// </summary>
    // No [SysEntryPointAttribute] — deprecated in AX7; custom service endpoints
    // enforce access rights without it (adding it only raises a BP warning).
    public MyPriceResponseContract getPrice(MyPriceRequestContract _request)
    {
        MyPriceResponseContract response = new MyPriceResponseContract();
        response.parmPrice(MyPriceProvider::salesPrice(_request.parmItemId()));
        return response;
    }
}

// 3. AxService lists getPrice; AxServiceGroup publishes it at
//    /api/services/<Group>/MyPriceService/getPrice
//    d365fo_file(action="create", objectType="service", objectName="MyPriceService",
//                properties={serviceClass:"MyPriceService", operations:["getPrice"]})
//    d365fo_file(action="create", objectType="service-group", objectName="MyPriceServices",
//                properties={autoDeploy:true, services:["MyPriceService"]})`,
      },
      {
        label: 'OData action bound to a data entity',
        code: `// Public static method on the entity, callable via /data
[SysODataActionAttribute('Recalculate', true)]
public static str recalculate(str _entityKey)
{
    // ... custom verb that does not map to insert/update/delete
    return 'OK';
}`,
      },
    ],
    related: ['data-entities', 'sysoperation', 'security-privileges-duties'],
  },

  // ── Table Inheritance ───────────────────────────────────────────────────
  {
    id: 'table-inheritance',
    title: 'Table Inheritance (SupportInheritance, Extends, InstanceRelationType)',
    keywords: ['table inheritance', 'supportinheritance', 'table extends', 'instancerelationtype', 'derived table', 'base table', 'polymorphic table', 'discriminator', 'relationtype'],
    summary:
      'Table inheritance lets a base table share fields with derived tables while each row has a concrete type ' +
      '(like class inheritance for data). Microsoft uses it for e.g. the business-events endpoint hierarchy. ' +
      'It is a design-time table feature, NOT a runtime cast.',
    rules: [
      'Base table: set SupportInheritance = Yes and choose an InstanceRelationType field (the discriminator that stores which derived table each row belongs to)',
      'Derived table: set Extends = <BaseTable>; it inherits all base fields and adds its own',
      'The InstanceRelationType field on the base holds the tableId of the concrete (leaf) table for each record — the kernel uses it for polymorphic selects',
      'A select on the base table returns rows of ALL derived types; use the .isFormDataSource()/instanceof-style checks or select the specific derived buffer to narrow',
      'Common fields live ONCE on the base — do not duplicate them on derived tables',
      'You cannot change SupportInheritance or Extends on a shipped table via extension — inheritance is fixed at base-table design time',
      'Prefer inheritance only for genuine is-a hierarchies with shared behavior/fields; for optional add-on data a related table + relation is simpler',
      'Abstract base: mark the base table Abstract = Yes when it should never hold rows of its own type',
    ],
    examples: [
      {
        label: 'Base + derived table shape (metadata summary)',
        code: `// Base table MyPartyBase:
//   SupportInheritance = Yes
//   InstanceRelationType = <MyPartyBase discriminator field>
//   Abstract = Yes
//   Fields: PartyId, Name

// Derived table MyPerson:
//   Extends = MyPartyBase
//   Fields: FirstName, LastName   (PartyId/Name inherited)

// Derived table MyOrganization:
//   Extends = MyPartyBase
//   Fields: OrgNumber             (PartyId/Name inherited)

// Polymorphic select — returns Person AND Organization rows:
MyPartyBase party;
while select party
{
    if (party is MyPerson)
    {
        MyPerson person = party;   // narrow to the leaf type
        info(person.FirstName);
    }
}`,
      },
    ],
    related: ['data-entities', 'query-patterns'],
  },

  // ── Async & Retryable Batch ─────────────────────────────────────────────
  {
    id: 'async-retryable-batch',
    title: 'Async & Retryable Batch (BatchRetryable, runAsync, SysOperationSandbox)',
    keywords: ['batchretryable', 'isretryable', 'runasync', 'sysoperationsandbox', 'retryable', 'async batch', 'transient fault', 'batch retry', 'reliable async'],
    summary:
      'Batch tasks can opt into automatic retry on transient faults and run work asynchronously off the caller ' +
      'thread. Retryable tasks must be idempotent because the framework may re-run them.',
    rules: [
      'Retryable task: implement the BatchRetryable interface on your batch/SysOperation service class and return true from isRetryable() so the batch engine retries on transient faults (deadlock, SQL timeout)',
      'RetryCount / retry policy: the batch framework decides how many times to re-run — your isRetryable() only opts in; make the task IDEMPOTENT (safe to run twice)',
      'runAsync: use SysOperationSandbox / the async execution mode to run a unit of work off the current session thread when you must not block the caller (e.g. from a form)',
      'SysOperationSandbox runs a static method reliably in the background and surfaces infolog back to the user session — verify the exact entry-point method with get_object_info before relying on it',
      'Do NOT hold open transactions across an async boundary — start ttsbegin/ttscommit inside the async unit, not around it',
      'A retryable task must not accumulate side effects on partial failure — either make each run fully idempotent or guard with a completed-marker record',
      'For genuine parallelism (partitioning a large workload into independent tasks) combine this with the parallel-batch bundling pattern',
      'Never swallow the transient exception yourself if you opted into retry — let it propagate so the engine can re-run the task',
    ],
    examples: [
      {
        label: 'Retryable SysOperation service',
        code: `class MyReconciliationService extends SysOperationServiceBase implements BatchRetryable
{
    /// <summary>
    /// Opt into automatic retry on transient faults. Must be idempotent.
    /// </summary>
    public boolean isRetryable()
    {
        return true;
    }

    public void run(MyReconciliationContract _contract)
    {
        ttsbegin;
        // idempotent work — safe if the engine re-runs after a transient fault
        this.reconcile(_contract.parmFromDate());
        ttscommit;
    }
}`,
      },
      {
        label: 'Schedule background work off the caller thread',
        code: `// Run a SysOperation service in the background (ScheduledBatch) so the
// caller (e.g. a form button) is not blocked while the work runs.
MyReconciliationController controller = new MyReconciliationController();
controller.parmExecutionMode(SysOperationExecutionMode::ScheduledBatch);
controller.startOperation();`,
      },
    ],
    related: ['sysoperation', 'parallel-batch', 'transactions'],
  },

  // ── Optimistic Concurrency & Unit of Work ───────────────────────────────
  {
    id: 'occ-unitofwork',
    title: 'Optimistic Concurrency & UnitOfWork (OccEnabled, RecVersion, UpdateConflict)',
    keywords: ['occ', 'optimistic concurrency', 'occenabled', 'recversion', 'updateconflict', 'updateconflictnotrecovered', 'unitofwork', 'pessimisticlock', 'optimisticlock', 'selectforupdate', 'concurrency', 'reread'],
    summary:
      'Optimistic Concurrency Control (OCC) lets multiple sessions read the same record without locking and ' +
      'detects conflicts at write time via the RecVersion column. UnitOfWork batches related inserts/updates/' +
      'deletes into one coordinated, referential-integrity-aware commit.',
    rules: [
      'OCC is controlled by the table property OccEnabled (default Yes). With OCC on, a select does NOT hold an update lock; the lock is taken only at update time',
      'RecVersion: a hidden column the kernel bumps on every update; if it changed between your select and update, the kernel throws Exception::UpdateConflict',
      'select forupdate is the default: with OccEnabled it already uses optimistic concurrency. Write ONE lock hint per buffer — forupdate, optimisticlock, pessimisticlock and repeatableread do not combine ("The optimisticLock, pessimisticLock, repeatableRead, and forUpdate hints are mutually exclusive"). optimisticlock and pessimisticlock also select for update; use them only to override the table\'s OccEnabled',
      'pessimisticlock: takes the lock at select time (blocks other writers) — use only for genuine hotspots where retry churn is worse than blocking',
      'UpdateConflict handling: catch (Exception::UpdateConflict) → reread() the record, re-apply your change, retry; if retries are exhausted the kernel throws UpdateConflictNotRecovered',
      'NEVER disable OccEnabled to "avoid" conflicts — it serialises writers and hurts throughput; fix the retry logic instead',
      'UnitOfWork: use new UnitOfWork(); register buffers with insertOnSaveChanges/updateOnSaveChanges/deleteOnSaveChanges, then saveChanges() commits them in dependency order within one transaction',
      'UnitOfWork resolves foreign-key order for you (parent inserted before child) — prefer it over hand-ordered inserts across related tables',
      'Do the whole read-modify-write of an OCC record inside one ttsbegin/ttscommit; keep the transaction short to shrink the conflict window',
    ],
    examples: [
      {
        label: 'OCC update with UpdateConflict retry',
        code: `#OCCRetryCount
CustTable custTable;

try
{
    ttsbegin;
    select forupdate custTable
        where custTable.AccountNum == _accountNum;

    custTable.CreditMax += 1000;
    custTable.update();
    ttscommit;
}
catch (Exception::UpdateConflict)
{
    if (appl.ttsLevel() == 0)
    {
        if (xSession::currentRetryCount() >= #RetryNum)
        {
            throw Exception::UpdateConflictNotRecovered;
        }
        else
        {
            retry;   // kernel re-reads and re-runs the tts block
        }
    }
    else
    {
        throw Exception::UpdateConflict;
    }
}`,
      },
      {
        label: 'UnitOfWork for related inserts',
        code: `UnitOfWork uow = new UnitOfWork();

MyHeader header;    // a table buffer is declared, never created with new
header.OrderId = 'ORD-001';

MyLine line;
line.ItemId = 'A-001';

// header inserted before line — UnitOfWork orders by relation
uow.insertOnSaveChanges(header);
uow.insertOnSaveChanges(line);
uow.saveChanges();`,
      },
    ],
    related: ['transactions', 'set-based', 'error-handling'],
  },

  // ── Caching (deep) ──────────────────────────────────────────────────────
  {
    id: 'caching',
    title: 'Caching — CacheLookup, SysGlobalObjectCache, RecordViewCache',
    keywords: ['cache', 'cachelookup', 'found', 'foundandempty', 'entiretable', 'notintts', 'sysglobalobjectcache', 'recordviewcache', 'flush', 'record cache', 'global cache', 'display method cache'],
    summary:
      'D365FO has several caching layers. Table record caching (CacheLookup) is automatic and keyed by the ' +
      'primary/unique index; SysGlobalObjectCache is an explicit server-side key/value cache; RecordViewCache ' +
      'pre-loads a record set for repeated in-memory reads.',
    rules: [
      'CacheLookup table property values: None, NotInTTS, Found, FoundAndEmpty, EntireTable',
      'Found: caches records that were found by a unique-index lookup (most common for master/reference tables)',
      'FoundAndEmpty: like Found but ALSO caches "not found" results — use when many lookups miss (avoids repeat round-trips), at the cost of remembering absences',
      'EntireTable: loads the whole table into a per-AOS cache — ONLY for small, rarely-changing reference tables; a single insert/update/delete FLUSHES the entire-table cache cluster-wide',
      'NotInTTS: re-reads from DB (not cache) inside a transaction to guarantee a fresh row before update — cache is bypassed within ttsbegin/ttscommit',
      'Record caching only works for selects on the WHOLE primary/unique index (all key fields with ==) — a partial-key or range select bypasses the cache',
      'SysGlobalObjectCache (kernel class): explicit cross-session server cache — insert(owner, key, value) / find(owner, key), key and value being containers; find() answers conNull() on a miss; remove(owner, key) or clear(owner) to invalidate. Use for expensive computed/config values, never for volatile transactional data',
      'RecordViewCache (kernel class): construct with a select-forupdate buffer to pre-load a set of records into memory once, then repeated while-select/find on the same criteria read from memory — ideal for tight loops re-reading the same working set',
      'Display/edit method caching: mark expensive display methods with [SysClientCacheDataMethodAttribute(true)] so the client caches the value instead of round-tripping per repaint',
      'SysTransactionScopeCache: a cache that lives as long as the current transaction, so it needs no invalidation of its own — set(scope, key, value), get(scope, key, default), isSet, remove, clear; the scope is by convention classStr() of the owner. Outside a transaction set() stores nothing. Use it for a value several methods of one posting look up again',
      'NEVER cache security-sensitive or per-user data in SysGlobalObjectCache with a Global scope — leaks across companies/users',
    ],
    examples: [
      {
        label: 'SysGlobalObjectCache read-through',
        code: `SysGlobalObjectCache goc = classfactory.globalObjectCache();
container   result = goc.find('MyModule', [_configKey]);

if (!result)
{
    // Miss — compute the expensive value once and cache it
    MyValue value = MyExpensiveCalc::run(_configKey);
    result = [value];
    goc.insert('MyModule', [_configKey], result);
}

MyValue cached = conPeek(result, 1);`,
      },
      {
        label: 'RecordViewCache for a repeated working set',
        code: `InventDim inventDim;
inventDim.InventLocationId = _warehouse;

// Pre-load all matching InventDim rows once into memory
RecordViewCache cache = new RecordViewCache(inventDim);

// Subsequent finds on the same criteria read from the cache, not SQL
InventDim lookup;
select firstonly lookup
    where lookup.InventLocationId == _warehouse
       && lookup.InventSiteId     == _site;`,
      },
    ],
    related: ['performance', 'set-based', 'transactions'],
  },

  // ── X++ collections & containers ────────────────────────────────────────
  {
    id: 'xpp-collections',
    title: 'X++ Collections & Containers (List, Map, Set, Struct, container)',
    keywords: ['list', 'map', 'set', 'struct', 'container', 'collection', 'enumerator', 'iterator', 'conpeek', 'conins', 'condel', 'conlen', 'confind', 'array', 'types enum', 'pack', 'unpack'],
    summary:
      'X++ has two families of in-memory collections: the kernel collection classes (List, Map, Set, Struct, Array), ' +
      'which are reference types with enumerators, and the primitive `container`, a value type used for packing, ' +
      'cross-tier marshalling and table fields. Choosing the wrong one is a classic performance bug: containers are ' +
      'copied on every assignment and grow O(n²) when appended in a loop.',
    rules: [
      'A container UNPACKS positionally in one statement — `[a, b, c] = someContainer;` — and shipped code leans on it heavily: 3,233 distinct destructuring sites. It is how pack/unpack, SysOperation controllers and any multi-value return are written, because X++ methods return one value. The trap is that it is positional and unchecked: adding a field to the packed container in one place and not the other compiles fine and reads the wrong slot at runtime, which is why #CurrentVersion / #CurrentList exist beside it',
      'Container access by function, censused across the install and aggregated across casings: conPeek 16,488 uses in ~3,900 files · conNull 4,673 · conLen 4,859 · conPoke 812 · conFind 655. conPeek is 1-BASED, and it is the single most-used container call in the codebase, so an off-by-one here is expensive',
      'Element types are declared at construction with the kernel `Types` enum: new List(Types::String), new Map(Types::Int64, Types::Class), new Set(Types::Integer)',
      'List — ordered, duplicates allowed: addEnd()/addStart(), elements(), getEnumerator(). Iterate with a ListEnumerator: while (enumerator.moveNext()) { … enumerator.current() }',
      'Map — key/value: insert(key, value), exists(key), lookup(key) (THROWS if the key is absent — guard with exists() or use MapEnumerator), remove(key), elements()',
      'Set — unordered unique values: add(), in(), remove(), elements(); use it for de-duplication and membership tests instead of scanning a List',
      'Struct — a named-field record: new Struct(), add(name, value), value(name), exists(name), remove(name). Before 10.0.48 remove() cleared only the field name and left the value in place. Prefer a real class or table buffer when the shape is fixed and known at compile time',
      'container — value semantics: assignment COPIES. Building one with `con += [x]` inside a loop reallocates every iteration; accumulate in a List and convert once at the end',
      'container accessors are 1-based intrinsics: conLen(), conPeek(c, i), conIns(), conDel(), conFind(), conNull(). They are not methods and do not mutate — they return a new container. conPeek(c, 0) (or past the end) raises NO error and returns an empty value (runtime-verified), so an off-by-one reads silently wrong data',
      'Persistence / serialization: only container (and the pack()/unpack() pattern built on it) can be stored in a table field, in SysLastValue or in the packed state of a batch task. List, Map and Set implement pack()/unpack() so they can be marshalled through a container',
      'SysOperation data contracts must expose primitives or a container — never a raw List/Map property; serialize with pack()/unpack() (or List::create(packedContainer)) instead',
      'List::create(container) / Map::create(container) / list.pack() are the supported round-trip helpers; do not hand-roll a conPeek loop over a packed collection',
      'Array (kernel class) is a dynamic 1-based array of one type; the fixed-size X++ array declaration (`int values[10]`) is a different, compile-time construct',
      'An enumerator is invalidated by mutating the collection it iterates — collect the changes and apply them after the loop',
      'None of these collections are thread-safe and none survive a session; they are per-call in-memory structures only',
    ],
    examples: [
      {
        label: 'List + enumerator, and the container anti-pattern',
        code: `// GOOD — accumulate in a List, convert once
List accountNums = new List(Types::String);

CustTable custTable;
while select AccountNum from custTable
{
    accountNums.addEnd(custTable.AccountNum);
}

ListEnumerator enumerator = accountNums.getEnumerator();
while (enumerator.moveNext())
{
    CustAccount accountNum = enumerator.current();
    info(accountNum);
}

// One conversion at the end when a container is genuinely needed
container packed = accountNums.pack();

// BAD — \`result += [value]\` inside a loop copies the whole container
// every iteration (O(n²) allocations on a large result set).`,
      },
      {
        label: 'Map with an exists() guard, and Set for de-duplication',
        code: `Map balanceByAccount = new Map(Types::String, Types::Real);
Set  seenAccounts     = new Set(Types::String);

CustTrans custTrans;
while select AccountNum, AmountCur from custTrans
{
    if (!seenAccounts.in(custTrans.AccountNum))
    {
        seenAccounts.add(custTrans.AccountNum);
    }

    // lookup() throws on a missing key — always guard with exists()
    if (balanceByAccount.exists(custTrans.AccountNum))
    {
        balanceByAccount.insert(
            custTrans.AccountNum,
            balanceByAccount.lookup(custTrans.AccountNum) + custTrans.AmountCur);
    }
    else
    {
        balanceByAccount.insert(custTrans.AccountNum, custTrans.AmountCur);
    }
}

MapEnumerator mapEnumerator = balanceByAccount.getEnumerator();
while (mapEnumerator.moveNext())
{
    info(strFmt('%1: %2', mapEnumerator.currentKey(), mapEnumerator.currentValue()));
}`,
      },
    ],
    related: ['performance', 'sysoperation', 'select-statement'],
  },

  // ── Date/time & time zones ──────────────────────────────────────────────
  {
    id: 'datetime-timezones',
    title: 'Date/Time & Time Zones (utcdatetime, DateTimeUtil, session date)',
    keywords: ['date', 'datetime', 'utcdatetime', 'datetimeutil', 'timezone', 'time zone', 'utcnow', 'today', 'systemdateget', 'timezone conversion', 'validtimestate', 'date effectivity', 'str2date', 'datetime2str'],
    summary:
      'D365FO stores every utcdatetime in UTC and converts to a time zone only for display or user input. ' +
      'The whole surface lives on the kernel class DateTimeUtil — mixing it with the legacy date functions ' +
      '(today(), timeNow()) is the source of most off-by-one-day and off-by-hours bugs.',
    rules: [
      'Table fields of type UtcDateTime always hold UTC. Never store a value you converted to a user/company time zone — convert only at the edge (form display, report, file export)',
      'DateTimeUtil::utcNow() is the current UTC instant — the right default for stamping created/modified data',
      'DateTimeUtil::getSystemDateTime() honours the session date/time override (a user can set a session date); utcNow() does not. Use the session-aware one for BUSINESS decisions, utcNow() for audit stamps',
      'For a business DATE prefer DateTimeUtil::getSystemDate(DateTimeUtil::getUserPreferredTimeZone()) — xppbp raises BPUpgradeCodeSystemDate on the older session-aware systemDateGet(), which still compiles but is deprecated (confirmed by a real BP run in the L2-datetime-timezone-range case)',
      'NEVER use today(): it reads the AOS server clock, ignores both the session date and the user time zone, and is a BP error',
      'Convert for display with DateTimeUtil::applyTimeZoneOffset(utcValue, timeZone) and back with DateTimeUtil::removeTimeZoneOffset(localValue, timeZone) — applyTimeZoneOffset is UTC → local, removeTimeZoneOffset is local → UTC',
      'The time zone comes from DateTimeUtil::getUserPreferredTimeZone() (the Timezone kernel enum), or DateTimeUtil::getCompanyTimeZone() for company-scoped output. Do not hardcode Timezone::GMTCOORDINATEDUNIVERSALTIME',
      'Build a utcdatetime from parts with DateTimeUtil::newDateTime(date, timeOfDay, timeZone); split it with DateTimeUtil::date() and DateTimeUtil::time()',
      'Arithmetic: DateTimeUtil::addDays/addHours/addMinutes/addSeconds and ::addMonths/::addYears — never add raw seconds by casting to int64',
      'Sentinels: DateTimeUtil::minValue() and DateTimeUtil::maxValue() (not 0 / dateNull()). Date-effective (ValidTimeState) tables use maxValue() as "no end date"',
      'Persist / interchange with DateTimeUtil::toStr() (ISO 8601, culture-invariant) and DateTimeUtil::parse(); datetime2Str()/str2Datetime() are LOCALE-dependent and belong to the UI only',
      'Compare utcdatetime values directly (they are all UTC) — converting both sides to local first is redundant and breaks across DST boundaries',
      'When a query range needs a whole local day, convert the local day boundaries to UTC once and range on the UTC values; do not range on a converted column',
    ],
    examples: [
      {
        label: 'UTC storage, local display, and a correct day range',
        code: `Timezone userTimeZone = DateTimeUtil::getUserPreferredTimeZone();

// Stamp in UTC — never a converted value
MyRequestTable request;
request.SubmittedDateTime = DateTimeUtil::utcNow();

// Display: convert at the edge only
utcdatetime displayValue = DateTimeUtil::applyTimeZoneOffset(
    request.SubmittedDateTime, userTimeZone);

// A whole LOCAL day expressed as a UTC range
date       businessDate = DateTimeUtil::getSystemDate(userTimeZone); // systemDateGet() -> BPUpgradeCodeSystemDate
utcdatetime dayStartUtc  = DateTimeUtil::removeTimeZoneOffset(
    DateTimeUtil::newDateTime(businessDate, 0), userTimeZone);
utcdatetime dayEndUtc    = DateTimeUtil::addSeconds(
    DateTimeUtil::removeTimeZoneOffset(
        DateTimeUtil::newDateTime(businessDate + 1, 0), userTimeZone), -1);

MyRequestTable found;
while select found
    where found.SubmittedDateTime >= dayStartUtc
       && found.SubmittedDateTime <= dayEndUtc
{
    info(DateTimeUtil::toStr(found.SubmittedDateTime));
}`,
      },
      {
        label: 'Date-effective sentinel and culture-invariant round-trip',
        code: `// "No end date" on a ValidTimeState table is maxValue(), not an empty value
MyEffectiveTable effective;
effective.ValidFrom = DateTimeUtil::utcNow();
effective.ValidTo   = DateTimeUtil::maxValue();

// Interchange: ISO 8601, culture-invariant both ways
str        serialized   = DateTimeUtil::toStr(effective.ValidFrom);
utcdatetime deserialized = DateTimeUtil::parse(serialized);

if (deserialized == effective.ValidFrom)
{
    info(serialized);
}`,
      },
    ],
    related: ['deprecated', 'bp-rules', 'select-statement'],
  },

  // ── .NET interop ────────────────────────────────────────────────────────
  {
    id: 'dotnet-interop',
    title: '.NET Interop (CLR types, using alias, CLRError, InteropPermission)',
    keywords: ['clr', 'clrinterop', 'net interop', 'dotnet', 'using', 'system.string', 'stringbuilder', 'clrerror', 'getlastexception', 'interoppermission', 'marshalling', 'clr exception', 'assembly reference'],
    summary:
      'X++ can call .NET types directly. The three things that go wrong are: the call runs on the wrong tier, ' +
      'the CLR exception is swallowed because it is caught as a plain error, and the type is written out ' +
      'fully qualified everywhere because no `using` alias was declared.',
    rules: [
      'Declare `using System.Text;` above the class declaration to shorten names; without it every CLR type must be fully qualified (System.Text.StringBuilder)',
      'Do NOT mark the method `server`: xppc compiles the modifier but answers "The \'Server\' keyword has been deprecated, please remove it from the method definition" — and from 10.0.50 on it is a compile error. In finance and operations all X++ already runs on the AOS tier. What still matters is that the assembly is referenced by the model and deployed with it',
      'Assert interop permission before calling out: new InteropPermission(InteropKind::ClrInterop).assert(); — required for CAS-protected interop, and it documents the boundary',
      'Catch CLR failures with `catch (Exception::CLRError)` and pull the real message from CLRInterop::getLastException() — a bare `catch (Exception::Error)` will NOT catch a CLR exception and the diagnostic is lost',
      'The typed form catches one .NET exception type, but the variable must be DECLARED first and the catch names it alone: `System.ArgumentException ex; try { … } catch (ex) { error(ex.Message); }`. C#-style `catch (System.ArgumentException ex)` is a parse error ("\')\' expected")',
      'Marshalling: X++ str ↔ System.String and X++ real/int ↔ the matching CLR primitives convert implicitly; anytype needs CLRInterop::getAnyTypeForObject() / CLRInterop::getObjectForAnyType()',
      'CLR enums are reached by value with CLRInterop::parseClrEnum(\'System.StringComparison\', \'OrdinalIgnoreCase\') — an X++ enum literal will not bind to a CLR enum parameter',
      'A CLR array is a System.Array: create it with `new System.String[3]()` and read/write it with GetValue/SetValue — X++ [] indexing on it is a compile error ("The array indexing syntax can only be applied to X++ array types. Use the SetValue and GetValue methods on managed array types"). Properties are reachable as `obj.Name` or `obj.get_Name()`',
      'null checks use `if (clrObject == null)`; do NOT compare a CLR object with an X++ empty value',
      'X++ HAS the `using` statement for IDisposable: `using (var reader = new System.IO.StreamReader(path)) { … }` compiles and disposes on every exit path (the platform ships 8,306 of them). Reach for try/finally + Dispose() only when the object must outlive one block',
      'Reference the assembly from the model (References node) so the compiler resolves it; a runtime-only GAC assembly compiles but breaks on a clean build machine',
      'Prefer an X++ equivalent when one exists (strFmt, Set/Map, System.IO only when the X++ file APIs cannot do it) — interop costs marshalling and blocks the compiler from checking anything',
    ],
    examples: [
      {
        label: 'Server-tier CLR call with proper CLRError handling',
        code: `using System.Text;

public static str buildCsvLine(container _values)
{
    str result;

    new InteropPermission(InteropKind::ClrInterop).assert();

    try
    {
        StringBuilder builder = new StringBuilder();
        int           i;

        for (i = 1; i <= conLen(_values); i++)
        {
            if (i > 1)
            {
                builder.Append(',');
            }

            builder.Append(any2Str(conPeek(_values, i)));
        }

        result = builder.ToString();
    }
    catch (Exception::CLRError)
    {
        // Without this branch the real .NET message is lost
        System.Exception clrException = CLRInterop::getLastException();
        error(clrException.get_Message());
    }
    finally
    {
        CodeAccessPermission::revertAssert();
    }

    return result;
}`,
      },
    ],
    related: ['file-readers', 'error-handling', 'bp-rules'],
  },

  // ── Reflection / Dict* metadata API ─────────────────────────────────────
  {
    id: 'reflection-dict',
    title: 'Reflection — Dict* runtime metadata API (DictTable, DictField, DictClass, DictEnum)',
    keywords: ['reflection', 'dicttable', 'dictfield', 'dictclass', 'dictenum', 'dictmethod', 'sysdicttable', 'sysdictclass', 'metadata api', 'tablenum', 'fieldnum', 'classnum', 'dynamic call', 'fieldid2name', 'tableid2name'],
    summary:
      'The Dict* kernel classes expose the AOT at runtime: enumerate a table\'s fields, resolve labels, ' +
      'instantiate a class by id, translate an enum value to its label. Use them for genuinely generic code — ' +
      'never as a substitute for the compile-time intrinsics, which the compiler and the cross-reference can check.',
    rules: [
      'The Dict family, censused over the 66,754 shipped classes and aggregated across casings: DictTable 6,895 uses in ~1,380 files · DictField 4,466 · DictClass 2,547 · DictEnum 2,273 · DictType 1,506 · DictDataEntity 514 · DictMethod 468 · DictRelation 542 · DictIndex 528 · DictView 132. The first four are the working set; the rest are for tools rather than business logic',
      'Reflection is the LAST resort, not the first, and the census shape says why: 1,380 files reach for DictTable while the intrinsics (tableStr, fieldNum) are compile-CHECKED and free at runtime. Use a Dict object only when the element is not known until run time — a generic framework, a data-driven mapping — and never to spell a name you already know',
      'Always seed the Dict* object from an intrinsic, not a string: new DictTable(tableNum(CustTable)), new DictField(tableNum(CustTable), fieldNum(CustTable, AccountNum)), new DictClass(classNum(MyClass)), new DictEnum(enumNum(NoYes))',
      'DictTable: name(), label(), fieldCnt(), fieldCnt2Id(i) → field id, fieldObject(fieldId) → DictField, makeRecord() → an empty buffer of that table',
      'DictField: name(), label(), baseType() (Types enum), enumId(), typeId() — the way to render a generic field/value pair with the right label',
      'DictClass (kernel): name(), callObject(methodName, object) / callStatic(methodName, …) for dynamic dispatch, makeObject(). It does NOT have hasStaticMethod()/hasObjectMethod() — those live on the application-layer SysDictClass',
      'DictEnum: value2Label(value), value2Symbol(value), symbol2Value(symbol), values() — the correct way to display an enum whose type is only known at runtime',
      'SysDictTable / SysDictField / SysDictClass are the APPLICATION-layer wrappers over the kernel classes; they add security-aware and convenience helpers (SysDictTable::recordCount(), getLabelOrName(), fieldsRecursive()) — reach for them when the kernel class lacks a helper',
      'fieldId2Name()/fieldName2Id()/tableId2Name()/tableName2Id() are the lightweight lookups when only a name↔id translation is needed — no Dict* object required',
      'Reflection defeats the cross-reference: a table or method reached only through a Dict* call is invisible to "find references" and survives a rename as a runtime error. Keep the reflective surface small and covered by tests',
      'Reflective loops over every field are expensive per call — resolve metadata ONCE outside the record loop, never per row',
      'Dict* reads metadata only. It cannot create or modify AOT elements at runtime; design-time metadata authoring is the Microsoft.Dynamics.AX.Metadata API, not X++',
      'A dynamic call whose target does not exist throws at runtime — guard it, but the guard needs SysDictClass: new SysDictClass(classId).hasStaticMethod(name) before callStatic(). SysDictClass extends DictClass, so the same object does both the check and the call',
    ],
    examples: [
      {
        label: 'Generic field walk with labels resolved once',
        code: `public static void dumpRecord(Common _record)
{
    DictTable dictTable = new DictTable(_record.TableId);
    int       i;

    for (i = 1; i <= dictTable.fieldCnt(); i++)
    {
        FieldId    fieldId   = dictTable.fieldCnt2Id(i);
        DictField  dictField = dictTable.fieldObject(fieldId);

        if (dictField.isSystem())
        {
            continue;
        }

        info(strFmt('%1: %2', dictField.label(), _record.(fieldId)));
    }
}`,
      },
      {
        label: 'Runtime enum label + guarded dynamic call',
        code: `// Enum whose type is only known at runtime
public static str enumLabel(EnumId _enumId, int _value)
{
    DictEnum dictEnum = new DictEnum(_enumId);

    return dictEnum.value2Label(_value);
}

// Dynamic dispatch — guarded, so a missing method is a handled case
public static void runIfPresent(ClassId _classId, str _methodName)
{
    // SysDictClass, not DictClass: hasStaticMethod() is application-layer only.
    SysDictClass dictClass = new SysDictClass(_classId);

    if (dictClass.hasStaticMethod(_methodName))
    {
        dictClass.callStatic(_methodName);
    }
}`,
      },
    ],
    related: ['xpp-class-rules', 'performance', 'labels'],
  },

  // ── Tiles & KPIs ────────────────────────────────────────────────────────
  {
    id: 'tiles-kpis',
    title: 'Tiles, Cues & KPIs (AxTile, AxKPI, workspace tiles)',
    keywords: ['tile', 'cue', 'kpi', 'workspace tile', 'count tile', 'tile size', 'refreshfrequency', 'scoringpattern', 'aggregate measurement', 'cue group', 'tile button'],
    summary:
      'A Tile is an AOT element that renders a count (or a static link) on a workspace, driven by an AOT query ' +
      'and opening a menu item when clicked. A KPI is the analytical sibling: it scores a measure from an ' +
      'aggregate measurement against a goal. Both are metadata-only elements — no X++ is required.',
    rules: [
      'AxTile properties that matter: Name, Label, MenuItemName (what opens on click), Query (the AOT query to count), Size (Medium / Wide / ShortWide / Large; there is no Small) and Type (Standard / Count / KPI / Link)',
      'Type decides what the tile shows, not the presence of a Query: the default Standard only navigates, Count makes it a Cue with a live count. A Count tile may omit Query — 199 of 246 shipped Application* count tiles do',
      'The root element is in xmlns="Microsoft.Dynamics.AX.Metadata.V1" and the elements after <Name> are in alphabetical order; one out of order is silently dropped',
      'The tile\'s query is executed per user per refresh: keep it narrow (indexed ranges, firstonly-friendly) or the workspace becomes the slowest page in the app',
      'Range the query on the CURRENT user/company where that is the intent — a tile query without a user range shows a count nobody can act on',
      'Surface a tile on a workspace form through a tile/cue-group control that references the tile by name; the tile element itself carries no layout',
      'AxKPI properties: Measurement (the aggregate measurement), Value (Measure + MeasureGroup), Goal, ScoringPattern (LessIsBetter / MoreIsBetter / CloserIsBetter), RefreshFrequency and ShowStatus',
      'A KPI therefore REQUIRES an aggregate measurement deployed to the entity store — a KPI over a plain table is not possible',
      'Labels are mandatory on both (they are user-facing surfaces): use a label id, never a hardcoded string',
      'Extension story: tiles and KPIs are added by creating NEW elements plus a form extension that places them — an existing Microsoft tile\'s query cannot be redefined in place',
      'Both are deprioritised in most custom work: a saved view or an embedded Power BI report usually delivers the same insight without the entity-store dependency',
    ],
    examples: [
      {
        label: 'Count tile (Cue) metadata shape',
        code: `<?xml version="1.0" encoding="utf-8"?>
<AxTile xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V1">
	<Name>MyOpenRequestsTile</Name>
	<Label>@MyModule:OpenRequests</Label>
	<MenuItemName>MyRequestListPage</MenuItemName>
	<Query>MyOpenRequestsQuery</Query>
	<Size>Wide</Size>
	<Type>Count</Type>
</AxTile>`,
      },
      {
        label: 'KPI over an aggregate measurement',
        code: `<?xml version="1.0" encoding="utf-8"?>
<AxKPI xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
	<Name>MyAvgDaysToCloseKpi</Name>
	<Label>@MyModule:AvgDaysToClose</Label>
	<Measurement>MyRequestMeasure</Measurement>
	<RefreshFrequency>AsFastAsPermissible</RefreshFrequency>
	<ScoringPattern>LessIsBetter</ScoringPattern>
	<ShowStatus>No</ShowStatus>
	<Goal>
		<Value>10</Value>
		<Ranges />
	</Goal>
	<Trends />
	<Value>
		<Measure>AvgDaysToClose</Measure>
		<MeasureGroup>MyRequestMeasureGroup</MeasureGroup>
		<Ranges />
	</Value>
</AxKPI>`,
      },
    ],
    related: ['form-patterns', 'aggregate-measurements', 'query-patterns'],
  },

  // ── Macros ──────────────────────────────────────────────────────────────
  {
    id: 'macros',
    title: 'Macros (macro libraries, #define, #localmacro) — legacy, use sparingly',
    keywords: ['macro', 'macros', 'define', 'localmacro', 'globalmacro', 'macro library', 'macrolib', 'axmacrodictionary', 'preprocessor', 'flight', 'flighting'],
    summary:
      'Macros are a text preprocessor inherited from AX. A macro library is an AOT element (AxMacroDictionary) ' +
      'whose Source is a list of #define/#localmacro declarations, included with `#<LibraryName>`. New code should ' +
      'use const, an enum or a class constant instead — the two places macros still legitimately appear are ' +
      'feature flight names and legacy platform includes.',
    rules: [
      'The directive table, censused over the 66,754 shipped AxClass files (2026-09-03) and aggregated across casings: #define 12,097 uses in 3,660 files · #localmacro 2,771 / #endmacro 2,723 (a matched pair, so the small gap is files that open one in a macro library) · #endif 132 / #if 93 / #ifnot 39 · #macrolib 111 · #file 95 · #linenumber 72 · #undef 3. **#globalmacro and #else appear ZERO times.** Conditional compilation is therefore a rounding error next to plain #define, and if a design leans on it, that is a sign the branch belongs in code',
      'Directives are CASE-INSENSITIVE and shipped code proves it by accident rather than by design: #define, #DEFINE and #Define all appear (9,848 / 1,575 / 674), and #localmacro is written five different ways. Any tool that censuses or rewrites macros case-sensitively undercounts silently — write the lowercase form and read all of them',
      '#if has no #else in this codebase — zero occurrences — so an either/or is written as two guards, #if then #ifnot. That is not a style preference to argue with; there is no shipped precedent for the alternative',
      '#undef exists and is used three times in the entire install. A macro that needs undefining is almost always one that should have been a #localmacro, whose scope ends at #endmacro on its own',
      'A macro library is an AOT element under AxMacroDictionary; its entire body is the Source property — there is no per-macro sub-element',
      'Declare with #define.NAME(value) for a constant, #localmacro.NAME … #endmacro for a code fragment; use with #NAME',
      'Include a library at the top of the class/table declaration with the include directive `#<LibraryName>` (e.g. #ApplicationFoundationFlights)',
      'Macros are expanded BEFORE compilation: there is no type check, no IntelliSense, no cross-reference and no debugger step — a wrong macro shows up as an error in the expanded line, not the macro',
      'PREFER instead: `const int MyLimit = 100;` for a value, a base enum for a closed value set, a static class method for a code fragment, a label for user-facing text',
      'Do NOT put business logic in a #localmacro — it is uncoverable by unit tests and invisible to a refactor',
      'Macros are NOT extensible: you cannot extend or override a Microsoft macro library, so anything modelled as a macro is a hard fork point',
      'The remaining mainstream use is flight names (#define.MyFeatureFlight(\'MyFeatureFlight\')) — matching the platform\'s own convention in AxMacroDictionary libraries',
      'Conditional compilation (#if.Never / #endif) exists but should never ship — dead code belongs deleted, not preprocessed away',
    ],
    examples: [
      {
        label: 'Macro library metadata shape (AxMacroDictionary)',
        code: `<?xml version="1.0" encoding="utf-8"?>
<AxMacroDictionary xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
	<Name>MyModuleFlights</Name>
	<Source>#define.MyFastPostingFlight('MyFastPostingFlight')
#define.MyBulkImportFlight('MyBulkImportFlight')
</Source>
</AxMacroDictionary>`,
      },
      {
        label: 'Using a macro vs. the modern replacement',
        code: `// Legacy: include the library, then reference the macro
// (declaration area of the class)
// #MyModuleFlights
//
// if (MyFastPostingFlight::instance().isEnabled()) { … }

// Modern replacement for a plain constant — type-checked, refactorable,
// visible to the cross-reference:
public class MyPostingLimits
{
    public const int MaxLinesPerBatch = 500;
}`,
      },
    ],
    related: ['feature-management', 'bp-rules', 'xpp-class-rules'],
  },

  // ── Aggregate measurements ──────────────────────────────────────────────
  {
    id: 'aggregate-measurements',
    title: 'Aggregate Measurements & Analytics (AxAggregateMeasurement, entity store)',
    keywords: ['aggregate measurement', 'measure group', 'dimension attribute', 'entity store', 'axdw', 'analytics', 'power bi', 'kpi', 'aggregate dimension', 'stagedentitystore', 'measure'],
    summary:
      'An aggregate measurement is the star schema D365FO ships to analytics: measure groups (facts, each bound ' +
      'to a table or entity) plus dimension attributes (the keys you slice by). Deployed to the entity store ' +
      '(AxDW), it is what embedded Power BI reports and KPIs read.',
    rules: [
      'AxAggregateMeasurement carries Name, Usage (StagedEntityStore for entity-store deployment) and one or more MeasureGroups',
      'Each AxMeasureGroup binds to exactly one Table (a real table or, more commonly, a denormalised entity) and lists Measures and Attributes (AxDimensionAttribute → KeyFields → DimensionField)',
      'Measures need an aggregation — the element is <DefaultAggregate> (NOT AggregateFunction, which does not exist and is dropped silently, leaving the measure on Sum) and the legal values are Sum, DistinctCount, AverageOfChildren, Max, Min; a field with no aggregation is a dimension attribute, not a measure',
      'Model the fact source as a data entity or a view, not the raw transaction table: the entity store refresh reads it as-is, so joins done at query time cost every refresh',
      'Shared dimensions live in AxAggregateDimension elements and are referenced by attributes so multiple measure groups slice consistently',
      'Deployment is a runtime operation (Data management → Entity store → Refresh), not part of the build; a measurement that compiles can still be undeployed and therefore invisible to Power BI',
      'Refresh is incremental only when the source entity supports change tracking — enable it on the entity or every refresh is a full reload',
      'A KPI element references the measurement plus a Measure/MeasureGroup pair; the measurement must exist and be deployed before the KPI resolves',
      'Do not model an aggregate measurement for operational reporting — for row-level operational output use an SSRS report or a query; measurements are for aggregated analytics',
      'Extension: measure groups can be added to a Microsoft measurement only by creating your own measurement — there is no aggregate-measurement extension element',
    ],
    examples: [
      {
        label: 'Minimal measurement with one measure group',
        code: `<?xml version="1.0" encoding="utf-8"?>
<AxAggregateMeasurement xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V2">
	<Name>MyRequestMeasure</Name>
	<Usage>StagedEntityStore</Usage>
	<MeasureGroups>
		<AxMeasureGroup xmlns="">
			<Name>MyRequestMeasureGroup</Name>
			<Table>MyRequestSummaryEntity</Table>
			<Attributes>
				<AxDimensionAttribute>
					<Name>RequestType</Name>
					<NameField>RequestType</NameField>
					<KeyFields>
						<AxDimensionFieldReference>
							<DimensionField>RequestType</DimensionField>
						</AxDimensionFieldReference>
					</KeyFields>
				</AxDimensionAttribute>
			</Attributes>
			<Measures>
				<AxMeasure>
					<Name>AvgDaysToClose</Name>
					<DefaultAggregate>AverageOfChildren</DefaultAggregate>
					<Field>DaysToClose</Field>
				</AxMeasure>
			</Measures>
		</AxMeasureGroup>
	</MeasureGroups>
</AxAggregateMeasurement>`,
      },
    ],
    related: ['tiles-kpis', 'data-entities', 'electronic-reporting'],
  },

  // ── License codes ───────────────────────────────────────────────────────
  {
    id: 'license-codes',
    title: 'License Codes (AxLicenseCode) — ISV licensing',
    keywords: ['license code', 'licensecode', 'isv licensing', 'axlicensecode', 'publickey', 'license package', 'configuration key licensing', 'sysbpcheck license'],
    summary:
      'A license code is the ISV licensing anchor: configuration keys point at it, and the code is enabled by a ' +
      'signed license file. In a customer implementation you almost never author one — it exists so an ISV can ' +
      'gate a whole feature area behind a purchased licence.',
    rules: [
      'AxLicenseCode properties: Name, Label, Group (e.g. Module), Package (the licensing package, e.g. BusinessEssential) and PublicKey (the ISV key slot the licence file is signed against)',
      'A license code has NO effect on its own — it gates functionality only through configuration keys whose LicenseCode property points at it',
      'The chain is: license code → configuration key → AOT element (table/field/menu item/…) with that ConfigurationKey. Disabling the licence disables everything down the chain',
      'Disabling a licence/configuration key drops the underlying tables from the synchronised schema — never gate a table that already holds customer data without a migration plan',
      'Customer (non-ISV) models should use configuration keys or feature management, not license codes — licensing is for shipped, sold code',
      'The PublicKey slot ties the code to the ISV\'s signing key; it is issued as part of the ISV registration, not chosen freely',
      'PublicKey is GLOBALLY UNIQUE — xppc fails the build with "Metadata Error: …/PublicKey: Duplicate value \'N\' detected" if any other installed model already owns the slot; check the existing AxLicenseCode elements before picking one (a standard install occupies 1-11, 13, 14, 18, 19, then sparsely up to 234, plus 603-605, 634, 635, 654, 655)',
      'Licence state is evaluated at sync/runtime, not at build time: code behind a disabled licence still compiles',
      'Feature management (a runtime toggle) is the modern way to ship an optional feature; reach for a license code only when the gate must be a commercial one',
    ],
    examples: [
      {
        label: 'License code + the configuration key that consumes it',
        code: `<?xml version="1.0" encoding="utf-8"?>
<AxLicenseCode xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
	<Name>MyIsvSuite</Name>
	<Group>Module</Group>
	<Label>@MyModule:IsvSuiteLicense</Label>
	<Package>BusinessEssential</Package>
	<!-- PublicKey must be a slot no installed model uses yet - 2 is LogisticsBasic -->
	<PublicKey>700</PublicKey>
</AxLicenseCode>

<!-- The configuration key is what actually gates the elements: -->
<!--
<AxConfigurationKey xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
	<Name>MyIsvSuiteKey</Name>
	<Label>@MyModule:IsvSuiteKey</Label>
	<LicenseCode>MyIsvSuite</LicenseCode>
</AxConfigurationKey>
-->`,
      },
    ],
    related: ['configuration-keys', 'feature-management', 'security'],
  },

  // ── Language Core (X++ grammar) ─────────────────────────────────────────
  {
    id: 'xpp-data-types',
    title: 'X++ Data Types, Literals & Conversions (primitives, null-equivalents)',
    keywords: ['data type', 'primitive', 'literal', 'str', 'int', 'int64', 'real', 'date literal', 'utcdatetime',
               'timeofday', 'guid', 'anytype', 'null', 'null value', 'conversion', 'str2int', 'int2str', 'num2str',
               'str2date', 'verbatim string', 'truncation', 'edt extends'],
    summary:
      'X++ value types have no null references — each type has a null-EQUIVALENT value (0, empty string, 1900-01-01). ' +
      'Conversions are explicit functions, not casts, and declared string lengths truncate silently.',
    rules: [
      'anytype CAN be re-typed at run time, and the widely repeated claim that it cannot is wrong. Measured on the VM 2026-09-03 (eval case L2-anytype-retyping-runtime, 4 of 4 passing under SysTestConsole.exe): a local anytype assigned 42 reports Types::Integer, is then assigned a str and reports Types::String; a class MEMBER of type anytype does exactly the same; and an anytype returned from a method keeps its type across the boundary. This was settled by running it, not by reading',
      'typeOf(value) returns a Types enum and is the way to ask what an anytype is currently holding. Compare it with enum2Str in a message, because a raw enum in an assertion failure prints as a number and tells you nothing about which type was there',
      'That anytype re-types freely is a reason for CAUTION, not for using it. Nothing warns when a '
        + 'variable silently changes shape halfway through a method, and the compiler cannot help you afterwards. Use anytype where the platform hands you one — a container unpack, a Dict call, a generic framework — and give it a real type as soon as you know one',
      'Primitives: boolean, int (32-bit), int64, real (128-bit decimal — no float drift; exponent literals like 1.0e3), str, date, utcdatetime, timeOfDay (seconds since midnight, 0–86400), guid, enum, container, anytype. There are NO unsigned integer types',
      'Date literals use backslashes day\\month\\year (21\\11\\1998); date range 1900-01-01..2154-12-31 (maxDate()); utcdatetime literal form 1988-07-20T13:34:45',
      'str is unlimited Unicode by default; a declared length (str 20 code;) TRUNCATES silently on assignment — prefer EDT-typed variables so the length lives in metadata',
      'Prefix @ makes a verbatim string (backslashes literal — file paths, regex)',
      'No null for value types — the null-EQUIVALENT values are: 0, 0.0, empty string, false, 1900-01-01, time 0, enum value 0. Only class and table-buffer references can be genuinely null',
      'Conversions are FUNCTIONS, not casts: str2Int, int2Str, str2Int64, str2Num, num2Str(value, digits, decimals, sep1, sep2), str2Date(text, sequence), date2Str — the numeric format arguments are positional and easy to get wrong',
      'anytype: the first assignment decides the type the compiler sees; at run time it can be reassigned a value of another type (runtime-verified again: assigned 1 then \'x\', it holds x and typeOf answers Types::String). any2Int / any2Str / any2Date / any2Real / any2Enum / any2Guid convert out — prefer a concrete type wherever possible',
      'guid: newGuid() creates one, guid2Str / str2Guid convert',
      'An EDT "extends" a primitive or another EDT in METADATA only — an EDT is not a class: is/as do not apply, and two EDTs over the same primitive assign to each other with no warning',
      'For enum ↔ text conversions see enum-conversions; for date/time formatting and time zones see datetime-timezones; for container vs collection classes see xpp-collections',
    ],
    examples: [
      {
        label: 'Null-equivalents, truncation, anytype conversion',
        code: `// Value types initialize to their null-EQUIVALENT, never null
date emptyDate;          // 1900-01-01
str  emptyText;          // ''
int  zero;               // 0

// Declared-length strings truncate silently
str 3 shortCode = 'ABCDEF';   // holds 'ABC' — no error, no warning

// anytype holds an int now — and could be reassigned a str later, so convert out explicitly
anytype v = 42;
str asText = any2Str(v);`,
      },
    ],
    related: ['enum-conversions', 'xpp-collections', 'datetime-timezones', 'extensible-enums'],
  },
  {
    id: 'xpp-declarations',
    title: 'Declarations & Scope (var, const, readonly, using)',
    keywords: ['declaration', 'scope', 'shadowing', 'var', 'const', 'readonly', 'using', 'namespace', 'alias',
               'disposable', 'inline declaration', 'block scope', 'loop scope'],
    summary:
      'X++ allows declare-anywhere with block scope and REJECTS shadowing at compile time. const/readonly replace ' +
      'macros for constants; using has two unrelated meanings (namespace import clause vs disposable statement).',
    rules: [
      'A sized string — `str 60 name;` — is legal and rare: 178 declarations across ~90 shipped classes, and the sizes are all over the place (1, 2, 4, 10, 200 …). It caps the LOCAL variable, not the column, so it buys nothing a table field does not already enforce and silently truncates when someone assigns more. Declare a plain `str` and let the EDT carry the length',
      'The `[n,m]` array declaration — an array with an explicit memory-page size — appears TWICE in the entire 66,754-class install. Plain `Type name[n];` arrays are ordinary, but the two-number form is effectively dead language surface; if a design needs it, the design is the thing to look at',
      '`byref` is a real modifier and it is used: 194 occurrences across 107 shipped classes, spelled both byref and byRef. It matters at a CLR boundary, where a .NET method with an `out`/`ref` parameter cannot be called without it — the platform\'s own the SysTest framework passes an activity id that way to a .NET tracing call. Inside pure X++ it is not needed: objects are already references and value types are not',
      'Declare anywhere; scope is the enclosing block. The compiler REJECTS shadowing an outer variable — rename instead of nesting the same name',
      '"var" requires an initializer and infers its type; not allowed for fields or parameters; skip it when the right side is not obviously typed',
      'const = compile-time constant, initializer required at the declaration; readonly = assignable at the declaration OR in new(), immutable afterwards',
      'Multiple declarations share one statement (int i, j;); for (int i = 0; …) scopes i to the loop',
      'using clause at file top imports a .NET namespace (using System.Collections;) or aliases one (using IO = System.IO;) — only .NET interop needs it, X++ types never do',
      'using (expr) { } STATEMENT scopes a .NET IDisposable — Dispose runs on exit even on exception; X++ classes do not implement it',
      'Fields may have inline initializers; they run before new() executes',
      'Optional parameters come after required ones and cannot be skipped in the middle; prmIsDefault(_p) detects "was this supplied" — details in xpp-class-rules',
    ],
    examples: [
      {
        label: 'const vs readonly, loop scope',
        code: `public class MyRetryPolicy
{
    public const int MaxAttempts = 5;   // compile-time constant
    readonly int timeoutSec;            // frozen after the constructor

    protected void new(int _timeoutSec)
    {
        timeoutSec = _timeoutSec;       // last assignable moment
    }

    public int totalBudget()
    {
        int total;
        for (int i = 0; i < MaxAttempts; i++)   // i is loop-scoped
        {
            total += timeoutSec;
        }
        return total;
    }
}`,
      },
    ],
    related: ['xpp-class-rules', 'dotnet-interop', 'macros'],
  },
  {
    id: 'operators-precedence',
    title: 'Operators & Precedence (&& / || equal-precedence trap, like, is/as)',
    keywords: ['operator', 'precedence', 'logical operator', 'parentheses', 'div', 'mod', 'like', 'wildcard',
               'ternary', 'is as', 'cast', 'downcast', 'increment', 'bitwise', 'string concatenation'],
    summary:
      'X++ operator precedence differs from C# in one dangerous place: && and || have EQUAL precedence and evaluate ' +
      'left-to-right. Casting uses is/as functions-of-the-language, and ++/-- are statements, not expressions.',
    rules: [
      'TRAP: && and || have EQUAL precedence, evaluated left-to-right — a || b && c means (a || b) && c, NOT a || (b && c) as in C#. ALWAYS parenthesize mixed &&/|| chains. Runtime-verified (true || true && false evaluates to false, UDE) and documented in the refreshed Learn page xpp-operator-precedence',
      'Precedence (high→low): unary (- ~ !) → * / DIV MOD << >> & ^ → + - | → relational (< <= == != > >= like as is) → && and || (equal) → ?:',
      'DIV = integer division, MOD = remainder — keywords, not / and %: 7 DIV 2 == 3, 7 MOD 2 == 1. Plain / always divides as real, even between ints',
      '++ and -- are STATEMENTS with no prefix/postfix value distinction — `int y = i++;` is a syntax error ("\';\' expected"), and `x = y++;` and `f(y++);` fail to compile too (xppc-verified); increment on its own line',
      'Assignment operators: = += -= *= /= — *= and /= do compile (xppc-verified; the refreshed language reference agrees, and the platform ships 59 uses). There is no % operator and no %= (both "Invalid token \'%\'" — use MOD), no <<= and no ??=',
      'Implicit conversions are narrower than they look: int→real, int→int64, int↔enum, int↔boolean all compile. real→int, real→int64 and int64→int compile with a precision WARNING and truncate silently at run time (int x = 3.14/3 gives 1, xppc 7.0.8358.21). int→str, str→int, date→int, enum→str and boolean→str are compile errors. Convert explicitly (real2int, int2Str, any2Str…) so the truncation is visible',
      'like matches SQL-style wildcards: * = any run, ? = one character; works in where clauses (translated to SQL LIKE) and on str values in code',
      'String concatenation is +; there is NO string interpolation ($"…" does not exist) — use strFmt("%1 / %2", a, b)',
      'is tests the runtime type; as downcasts and yields null on failure — check the result before use. Both apply to class/table hierarchies only, never to EDTs',
      'Ternary cond ? a : b requires type-compatible branches',
      'Bitwise & | ^ ~ << >> operate on int/int64',
    ],
    examples: [
      {
        label: 'The equal-precedence trap',
        code: `boolean isAdmin   = true;
boolean isOwner   = false;
boolean isEnabled = false;

// X++ evaluates left-to-right: (isAdmin || isOwner) && isEnabled → FALSE
if (isAdmin || isOwner && isEnabled)
{
    // an admin does NOT get here — surprise
}

// The C#-style intent needs explicit parentheses → TRUE for an admin
if (isAdmin || (isOwner && isEnabled))
{
    // correct
}`,
      },
    ],
    related: ['select-statement', 'xpp-data-types', 'switch-loops'],
    sources: [
      { kind: 'learn', url: 'https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-operator-precedence', msDate: '2026-12-09' },
      { kind: 'runtime', platform: '10.0.2919.42', date: '2026-12-12', note: '&& and || equal precedence, evaluated left to right' },
      { kind: 'xppc', version: '7.0.8358.21', date: '2026-12-12', note: '*= and /= compile' },
    ],
  },
  {
    id: 'switch-loops',
    title: 'switch Fallthrough & Loop Statements',
    keywords: ['switch', 'case', 'fallthrough', 'fall through', 'break', 'continue', 'default', 'while', 'do while',
               'for loop', 'loop', 'pause', 'removed keywords'],
    summary:
      'X++ switch FALLS THROUGH between cases unless you break — the opposite of C#. case accepts comma lists and ' +
      'non-constant expressions; pause/window are removed keywords, the client/server modifiers no longer compile.',
    rules: [
      'switch FALLS THROUGH: without break, execution continues into the next case (opposite of C#) — end every case with break and comment any deliberate fallthrough',
      'case accepts comma-separated lists (case 1, 2, 3:) and non-constant expressions (case y:, case y + 1:); default: is optional but MUST be the last case item — placing it first is a compile error ("A default part must be the last case item in the switch statement")',
      'switch works on int, enum, str and other primitives',
      'Loops: while, do { } while (…);, for (init; test; increment) — break exits the innermost loop, continue jumps to the next iteration',
      'break inside a switch that sits inside a loop exits only the SWITCH — use a flag or restructure to leave the loop',
      'pause, window, tableLock and changeSite were REMOVED — they are no longer keywords, so xppc reports them as syntax errors ("Invalid token", "does not denote a class, a table, or an extended data type"). print and breakpoint still compile but go nowhere useful in the cloud — use info() with a label',
      'client and server modifiers are a compile ERROR from 10.0.50 on ("The \'Client\' keyword has been deprecated, please remove it from the method definition"; 10.0.48 and 10.0.49 only warn). Delete them; everything runs on the AOS tier',
      'Assignment operators are = += -= *= /= and the ++ / -- STATEMENTS. *= and /= compile (the platform ships 59 uses); ++ and -- have no value, so `int y = i++;` is a syntax error ("\';\' expected") — increment on its own line',
    ],
    examples: [
      {
        label: 'Fallthrough — the missing break',
        code: `MyDocStatus status = MyDocStatus::Posted;
int handled;

switch (status)
{
    case MyDocStatus::Draft, MyDocStatus::Review:
        handled = 1;
        break;              // remove this and Draft ALSO runs the Posted branch

    case MyDocStatus::Posted:
        handled = 2;
        break;

    default:
        handled = 0;
}`,
      },
    ],
    related: ['operators-precedence', 'xpp-declarations', 'error-handling'],
  },
  {
    id: 'reserved-words',
    title: 'Reserved Words (the compiler\'s keyword set)',
    keywords: ['reserved words', 'reserved word', 'reserved keywords', 'reserved keyword', 'reserved',
               'keywords', 'kw001', 'invalid name', 'invalid token', 'identifier expected'],
    summary:
      'X++ reserves more words than the language reference lists, and the compiler rarely names the word when ' +
      'one is used as a name. The set below is the parser\'s own; validate_code KW001 checks it.',
    rules: [
      reservedWordCatalogRule(),
      'The compiler rejects a reserved word as a local or member variable of ANY type (int, a class, a table, an EDT, var), as every name of a declaration list (int a, count;), as a method parameter, as a for loop variable and as the variable of using/catch. The messages differ by position: "\'index\' is an invalid name for a parameter because it is an X++ keyword", "Invalid token \'count\'", "\'identifier\' expected" — most do not point at the name, so rename before building',
      '`in` is reserved but EXEMPTED: int in; compiles. Prefixing a name with @ turns a keyword into an identifier (int @index; compiles), but a plain rename (lineIndex, itemCount, groupRecord) reads better',
      'Method names are NOT restricted the same way: a method named count() compiles, and display, edit and abstract are modifiers in front of a method name',
      '`boolean` is a type name but NOT a reserved word (boolean boolean; compiles); timeOfDay is not in the set either. int, int64, real, str, date, utcdatetime, guid, container and anytype ARE reserved',
      'The Microsoft language reference and the compiler disagree. The compiler no longer reserves pause, window and tableLock (they are removed — see switch-loops): window; and pause; fail to compile and print \'x\'; compiles but does nothing (xppc-verified; the refreshed reference, xpp-statements-loops, now calls window a compile error and print/pause ignored — the compiler rejects pause too). The keyword list still omits async, await, const, finally, foreach, generateonly, having, hint, namespace, readonly, unchecked, using, var, firstonly1, client, server, index and internal. Trust this set: it is captured from xppc by reflection and follows a recapture automatically',
      'Several reserved words are reserved WITHOUT a feature behind them (having, foreach, async, await, namespace): they are still illegal as names even though no statement uses them (async and await as variable names are rejected as an "X++ keyword", xppc-verified)',
    ],
    examples: [
      {
        label: 'Names that compile',
        code: `void process(int _index)
{
    int     lineCount;
    MyTable groupRecord;
    int     @order = _index;    // the @ prefix makes a keyword an identifier

    for (int i = 0; i < _index; i++)
    {
        lineCount++;
    }
}`,
      },
    ],
    related: ['xpp-declarations', 'switch-loops'],
    sources: [
      { kind: 'code', path: 'src/knowledge/compilerFacts.generated.ts' },
    ],
  },
  {
    id: 'attributes-authoring',
    title: 'Authoring & Reading Attributes (SysAttribute, literal-only args)',
    keywords: ['attribute', 'sysattribute', 'custom attribute', 'annotation', 'decorator', 'reflection',
               'getallattributes', 'obsolete', 'sysobsolete', 'attribute suffix'],
    summary:
      'An attribute class is a plain X++ class deriving from SysAttribute, applied in square brackets with ' +
      'LITERAL-only constructor arguments and read back via reflection. Instances are constructed lazily.',
    rules: [
      'SEVERAL attributes on one METHOD go in ONE bracket, comma-separated: [DataMemberAttribute(\'SalesId\'), SysOperationLabelAttribute(\'@SYS1\')]. Two bracketed lines in a row is a PARSE error — xppc answers "Invalid token \'[\'" with a line and column, abandons the whole file and reports a fatal error that stops the model build, saying nothing about attributes. Compiler-verified (again, xppc 7.0.8358.21), and it fails the same way whether you write the short name or the ...Attribute suffix',
      'On a CLASS declaration the opposite is true: stacked attribute lines are normal and 2,163 shipped AxClass files do it (feature classes stack [ExportAttribute] over the metadata attribute). The position decides, not the attribute — 0 of 760,583 shipped METHODS stack them. validate_code reports the method case as ATTR003',
      'An attribute class is a non-abstract X++ class deriving from SysAttribute; the name conventionally ends in "Attribute" and that suffix may be OMITTED at the usage site',
      'Constructor arguments at the usage site MUST be compile-time constants: literals of primitive types (str/int/boolean/enum value/date) or intrinsics such as classStr() and enumStr() — a variable is "Invalid token \',\'", any other call is "Invalid token \'(\'". A #define MACRO is legal, because it expands to a literal before the compiler sees it',
      'Attributes apply to classes, interfaces, methods, class fields and table methods; on a METHOD several go comma-separated in ONE bracket (separate bracket lines are a parse error that stops the whole model build, xppc-verified); on a CLASS separate bracket lines also compile',
      'Attribute arguments are positional only — X++ has no named-argument syntax',
      'Instances are constructed LAZILY when reflection reads them — a throwing attribute constructor surfaces at the READER, far from the declaration site',
      'Read back via reflection: DictClass / DictMethod expose getAllAttributes, getAttribute and getAttributedClasses — see reflection-dict. Attribute scanning is the backbone of the SysExtension plug-in pattern (see sysextension)',
      'SysObsoleteAttribute("message", makeError, date) on a class/method/field turns every REFERENCE into a compile warning (false) or error (true) — the supported deprecation mechanism (see deprecated). Pass ALL THREE arguments even though the constructor defaults them: xppbp answers BPCheckSysObsoleteAttributeParametersMismatch otherwise, and positional arguments mean the date cannot be skipped',
    ],
    examples: [
      {
        label: 'Usage site — suffix optional, literal args only',
        code: `// The declaration is a plain class deriving from SysAttribute (one line,
// a str field, a parm method). Consuming it is reflection — see reflection-dict.
[MyIntegrationTarget('CustomerSync'), MyPriority(10)]
public class MyCustomerSyncStrategy
{
}`,
      },
      {
        label: 'Declaration — a SysAttribute subclass with one literal argument',
        code: `public class MyIntegrationTargetAttribute extends SysAttribute
{
    str targetName;

    public void new(str _targetName)
    {
        super();
        targetName = _targetName;
    }

    public str parmTargetName()
    {
        return targetName;
    }
}`,
      },
      {
        label: 'Deprecating a class — every reference becomes a compile warning (true = error)',
        code: `[SysObsolete('Use MyCustomerSyncStrategyV2 instead', false, 31\\12\\2026)]
public class MyCustomerSyncStrategy
{
}`,
      },
    ],
    related: ['reflection-dict', 'sysextension', 'deprecated', 'xpp-class-rules'],
  },
  {
    id: 'email-sending',
    title: 'Sending e-mail from X++',
    keywords: ['email', 'e-mail', 'mail', 'sysmailermessagebuilder', 'sysmailerfactory',
      'sendnoninteractive', 'attachment', 'smtp', 'notification email'],
    summary:
      'One builder and one factory. The shape below is compile-verified on a VM (probe MailerBuilder, '
      + 'scripts/oracles/probes/coverage-v3.ts) rather than reconstructed from documentation.',
    rules: [
      'SysMailerMessageBuilder is FLUENT and every setter returns the builder, so the whole message is '
        + 'one statement: setFrom(str) then addTo(str) then setSubject(str) then setBody(str, boolean). '
        + 'The second argument of setBody is isHtml — passing HTML with it false sends the markup as '
        + 'visible text, which is the mistake that reaches a customer inbox before anyone notices',
      'Nothing is sent by the builder. It carries the message and '
        + 'SysMailerFactory::sendNonInteractive(builder.getMessage()) is what sends it. '
        + '"NonInteractive" is the point: it does not need a signed-in user, which is what makes it the '
        + 'right call from a batch job, a service or an event handler. An interactive send from batch is '
        + 'a silent no-op',
      'Do not build the message with strFmt into an HTML string and hope. Labels and user language '
        + 'belong in the body the same way they do anywhere else, and an e-mail assembled from raw text '
        + 'fails the same best-practice checks a form caption does',
    ],
    examples: [
      {
        label: 'The whole thing (compile-verified)',
        code: `SysMailerMessageBuilder builder = new SysMailerMessageBuilder();

builder.setFrom('noreply@contoso.com')
       .addTo('user@contoso.com')
       .setSubject('Subject')
       .setBody('<p>Body</p>', true);

SysMailerFactory::sendNonInteractive(builder.getMessage());`,
      },
    ],
    related: ['alerts-business-events', 'async-retryable-batch'],
  },
  {
    id: 'file-io-write',
    title: 'Writing files from X++ (CSV, XLSX, and the download)',
    keywords: ['file write', 'csv', 'xlsx', 'excel', 'epplus', 'officeopenxml', 'sendfiletouser',
      'memorystream', 'export', 'download', 'file io'],
    summary:
      'The read side is covered by file-readers; this is the write side. Two facts do the work: the '
      + 'file is built in a MemoryStream, and File::SendFileToUser is what hands it to the user. Both '
      + 'compile-verified on a VM (probes ClrExcel and FileSendToUser).',
    rules: [
      'Build into a System.IO.MemoryStream, never onto a path. There is no local disk to write to in '
        + 'a cloud-hosted environment, and code that opens a file by path works in a developer VM and '
        + 'fails in every environment that matters',
      'XLSX goes through EPPlus, which is already referenced: '
        + 'new OfficeOpenXml.ExcelPackage(stream) — compile-verified. It is a CLR object, so the usual '
        + 'CLR rules apply: no X++ null checks on it, and dispose through using where the API offers it',
      'The download is File::SendFileToUser(stream, name) — compile-verified, two arguments, the stream '
        + 'first. Reset the stream position to 0 before handing it over, or the user receives an empty '
        + 'file with the right name, which looks like a permissions problem and is not',
      'CSV needs no library: write the lines into the stream yourself. The trap is the separator and the '
        + 'decimal point, both of which follow the USER language, so a CSV built with strFmt on a real '
        + 'number is not portable between users of the same system',
    ],
    examples: [
      {
        label: 'Stream, package, download (all three compile-verified)',
        code: `System.IO.MemoryStream    stream = new System.IO.MemoryStream();
OfficeOpenXml.ExcelPackage package;

package = new OfficeOpenXml.ExcelPackage(stream);
// … fill worksheets …

File::SendFileToUser(stream, 'export.xlsx');`,
      },
    ],
    related: ['file-readers', 'dotnet-interop'],
  },
  {
    id: 'http-json-xml',
    title: 'HTTP, JSON, XML and regular expressions from X++',
    keywords: ['http', 'httpclient', 'json', 'formjsonserializer', 'newtonsoft', 'jobject', 'regex',
      'regular expression', 'rest', 'api call', 'deserialize', 'serialize'],
    summary:
      'All four are CLR types reachable from a sandbox model, compile-verified on a VM (probes ClrHttp2 '
      + 'and ClrNewtonsoft). The one thing that stops the obvious code compiling is a keyword, not a '
      + 'reference.',
    rules: [
      '`client` is a RESERVED WORD in X++ and cannot name a variable. The compiler says so plainly — '
        + '"\'client\' is an invalid name for a variable because it is an X++ keyword" — but only after '
        + 'you have written the line everyone writes first, `System.Net.Http.HttpClient client;`. Name '
        + 'it httpClient. `server` is reserved too, and both are in the compiler keyword table (115 '
        + 'words, captured by reflection)',
      'The four types, all compile-verified in a sandbox model with no extra references: '
        + 'System.Net.Http.HttpClient · System.Text.RegularExpressions.Regex · '
        + 'Newtonsoft.Json.Linq.JObject (with ::Parse for a string) · FormJsonSerializer, whose '
        + 'serializeClass(object) is the X++-native way to turn a contract into JSON',
      'Prefer FormJsonSerializer for anything that is already an X++ data contract: it understands '
        + '[DataMember] and it round-trips. Reach for Newtonsoft only when the JSON shape is not yours — '
        + 'an external API response you have to walk rather than deserialize',
      'A CLR regex pattern is a verbatim string in X++: @\'^[A-Z]{2}[0-9]+$\'. Without the @ the '
        + 'backslashes are X++ escapes first and the pattern reaching Regex is not the one written',
      'HttpClient is CLR and holds an unmanaged socket. Do not construct one per call in a loop — the '
        + 'same socket-exhaustion problem it has in C# applies here, and a batch job is exactly where it '
        + 'shows up',
    ],
    examples: [
      {
        label: 'The three CLR types, with the variable name that compiles',
        code: `System.Net.Http.HttpClient            httpClient;
System.Text.RegularExpressions.Regex expression;
str                                  json;

httpClient = new System.Net.Http.HttpClient();
expression = new System.Text.RegularExpressions.Regex(@'^[A-Z]{2}[0-9]+$');
json       = FormJsonSerializer::serializeClass(this);

Newtonsoft.Json.Linq.JObject parsed = Newtonsoft.Json.Linq.JObject::Parse('{"a":1}');`,
      },
    ],
    related: ['dotnet-interop', 'data-entities'],
  },
  {
    id: 'intrinsic-functions',
    title: 'Compile-Time (Intrinsic) Functions — the full catalog',
    keywords: ['intrinsic', 'compile-time function', 'tablestr', 'classstr', 'fieldstr', 'methodstr', 'fieldnum',
               'tablenum', 'enumnum', 'identifierstr', 'literalstr', 'ssrsreportstr', 'menuitemstr', 'formstr',
               'metadata assertion'],
    summary:
      'Intrinsics are compile-time metadata assertions: the argument must be a literal element name, the compiler ' +
      'fails the build when the element does not exist, and the call costs nothing at runtime. Always prefer them ' +
      'over string literals.',
    rules: [
      intrinsicCatalogRule(),
      'Arguments must be LITERAL element names — never variables; the compiler validates existence and (for member forms) membership',
      'Element names: classStr, tableStr, formStr, queryStr, reportStr, menuStr, enumStr, extendedTypeStr, attributeStr, resourceStr, tileStr, dutyStr, privilegeStr, roleStr, tableCollectionStr, workflowTypeStr, workflowTaskStr, workflowApprovalStr, workflowCategoryStr, measureStr, measurementStr, dimensionHierarchyStr',
      'Member forms take the owner first: fieldStr(MyTable, MyField), tableMethodStr, tableStaticMethodStr, methodStr(MyClass, myMethod), staticMethodStr, delegateStr(MyClass, myDelegate), staticDelegateStr, indexStr(MyTable, MyIdx), tableFieldGroupStr(MyTable, MyGroup), enumLiteralStr(MyEnum, MyValue)',
      'Form internals: formControlStr(MyForm, MyControl), formDataSourceStr(MyForm, MyDs), formDataFieldStr(MyForm, MyDs, MyField), formMethodStr; queries: queryDatasourceStr(MyQuery, MyDs), queryMethodStr',
      'Menu items are kind-specific: menuItemDisplayStr / menuItemActionStr / menuItemOutputStr — the display form fails the build on an action item',
      'Numeric ids for API calls: tableNum, classNum, enumNum, fieldNum(MyTable, MyField), indexNum; enumCnt(MyEnum) = number of values',
      'Reports: ssrsReportStr(MyReport, MyDesign) — TWO arguments, report AND design name, both validated (see ssrs-reports)',
      'Data entities: dataEntityDataSourceStr(MyEntity, MyDs)',
      'identifierStr does NO existence check — a last resort for names outside metadata; literalStr passes a label id through without label lookup; varStr returns a local variable\'s name',
      'maxInt / minInt / maxDate are compile-time constants',
    ],
    examples: [
      {
        label: 'Compile-time validated references',
        code: `// A typo in any of these fails the BUILD, not production
str tableName  = tableStr(MyBonusTable);
str methodName = methodStr(MyBonusService, calculate);
str designRef  = ssrsReportStr(MyBonusReport, Report);`,
      },
    ],
    related: ['select-statement', 'ssrs-reports', 'labels', 'reflection-dict', 'runtime-functions'],
    sources: [
      { kind: 'code', path: 'src/knowledge/compilerFacts.generated.ts' },
      { kind: 'code', path: 'src/tools/analysis/validateXpp.ts' },
    ],
  },

  // ── Args: what one object gets when it is opened from another ───────────
  {
    id: 'args-object',
    title: 'Args — the record, caller and parameters an object is opened with',
    keywords: ['args', 'args.record', 'args.caller', 'parmenum', 'parmobject', 'menuitemname',
               'openmode', 'lookupfield', 'lookupvalue', 'menufunction', 'element.args',
               'caller', 'pass parameter', 'open form with record', 'dataset'],
    summary:
      'Every menu item, form and report is entered through an Args instance: the record it was ' +
      'opened on, who opened it, and any extra parameter. Reading it wrongly is how a form silently ' +
      'opens on the wrong record, so each accessor below was checked against the compiler.',
    rules: [
      'Reach it from a form with element.args(), and from a class with the Args parameter of main(Args _args)',
      'The record: _args.record() returns the caller\'s cursor as a table buffer — assign it to a typed buffer, and check _args.dataset() (the table id) BEFORE trusting it, because any caller can pass any table',
      'The caller: _args.caller() returns an Object. Test it with `is` and downcast with `as` (Object and FormRun are late-bound, so a call on the wrong type fails at RUNTIME, not at compile time): `FormRun callerForm = _args.caller() as FormRun;`',
      'Extra values: _args.parm() carries one string, _args.parmEnum() one enum value with _args.parmEnumType() naming its type (set it with enumNum(MyEnum)), and _args.parmObject() any object. Each is get/set — passing the value is the same call with an argument',
      'Which entry point was used: _args.menuItemName() and _args.menuItemType(); _args.openMode() distinguishes New/Edit/View; _args.lookupField() and _args.lookupValue() carry a lookup\'s field and value',
      'Opening something WITH arguments: build the Args, then run the menu function — `Args args = new Args(); args.record(myBuffer); args.parm(myId); new MenuFunction(menuItemDisplayStr(MyForm), MenuItemType::Display).run(args);`. `new Args(formStr(MyForm))` sets the name in the constructor; args.name(...) sets it afterwards',
      'Never read _args.record() without checking dataset() first, and never assume caller() is a form — a batch, a service or another class reaches the same code with caller() null',
    ],
    examples: [
      {
        label: 'Entry point that only accepts the record it understands',
        code: `public static void main(Args _args)
{
    MyOrderTable orderTable;

    if (!_args || _args.dataset() != tableNum(MyOrderTable))
    {
        throw error("@MyModel:OpenFromOrderListOnly");
    }

    orderTable = _args.record();

    // The caller is a form only when a user opened it; a batch reaches here too.
    FormRun callerForm = _args.caller() as FormRun;

    MyOrderProcessor::construct().process(orderTable, _args.parm());
}`,
      },
    ],
    related: ['formrun-lifecycle', 'menu-navigation', 'sysoperation', 'form-event-handlers'],
  },

  // ── display / edit methods ──────────────────────────────────────────────
  {
    id: 'display-edit-methods',
    title: 'display and edit methods (computed and writable columns)',
    keywords: ['display method', 'edit method', 'computed column', 'sysclientcachedatamethod',
               'display cache', 'calculated field', 'form column', 'unbound control'],
    summary:
      'A display method shows a value that is not stored; an edit method shows one and takes it back. ' +
      'Both are ordinary X++ methods with one modifier — and the modifier will not combine with static.',
    rules: [
      'display <ReturnType> name() — the value is computed and READ-ONLY on the form or report. Declare it on the table when every form should see it, on the form when only that form should',
      'edit <ReturnType> name(boolean _set, <ReturnType> _value) — the same, but writable: _set is false while painting and true when the user types, and the method returns the value to show. On a FORM the signature carries the data source buffer as well: edit <T> name(boolean _set, <Table> _buffer, <T> _value)',
      'display/edit and static are MUTUALLY EXCLUSIVE: `display static Name m(CustTable _ct)` is a compile error, "Conflicting modifiers \'static display\'" (xppc-verified). The access modifier is free — `public display Name m()` compiles',
      'The return type must be an EDT or a primitive the form can render; returning a container or an object gives a control with nothing to show',
      'A display method runs ONCE PER VISIBLE ROW, every refresh. Anything that queries in it multiplies by the row count — that is the usual cause of a grid that scrolls slowly',
      'Cache it when it is expensive and its inputs change only with the record: [SysClientCacheDataMethodAttribute(true)] on the method (the platform ships ~2,800 of these). The cache is per record, so a method that depends on anything else must NOT be cached',
      'A display method on a table cannot be used in a select/where — it is X++, not SQL. For filtering, add a real field or a view',
      'Neither is deprecated (see deprecated): they remain the supported way to show a computed value',
    ],
    examples: [
      {
        label: 'A cached display method and an editable one',
        code: `/// <summary>
/// Shown on every row — cached because it only changes with the record.
/// </summary>
[SysClientCacheDataMethodAttribute(true)]
public display CustName displayPrimaryContact()
{
    return MyContactHelper::primaryContactName(this.AccountNum);
}

/// <summary>
/// Writable: _set is false while painting, true when the user commits.
/// </summary>
public edit MyNote editInternalNote(boolean _set, MyNote _value)
{
    if (_set)
    {
        MyNoteStore::save(this.RecId, _value);
    }

    return MyNoteStore::load(this.RecId);
}`,
      },
    ],
    related: ['formrun-lifecycle', 'performance', 'caching', 'deprecated'],
  },

  // ── SysOperation dialog attributes ──────────────────────────────────────
  {
    id: 'sysoperation-ui-attributes',
    title: 'SysOperation dialog: grouping, order and visibility from the contract',
    keywords: ['sysoperationgroup', 'sysoperationgroupmember', 'sysoperationdisplayorder',
               'sysoperationlabel', 'sysoperationhelptext', 'sysoperationcontrolvisibility',
               'sysoperationinitializable', 'contract dialog', 'batch dialog', 'parameter dialog',
               'sysoperationcontractprocessing'],
    summary:
      'The dialog of a SysOperation is generated from the data contract, and its layout is controlled ' +
      'by attributes on the parm methods — no dialog code, no UI builder, until you need behaviour.',
    rules: [
      'Every dialog field is a parm method carrying [DataMemberAttribute(\'Name\')]. Without it the property is not on the contract and not in the dialog',
      'Caption and tooltip: [SysOperationLabelAttribute(literalStr("@MyModel:FromDate"))] and [SysOperationHelpTextAttribute(literalStr("@MyModel:FromDateHelp"))] — literalStr passes the label id through without resolving it at compile time',
      'Grouping: declare the group on the CLASS with [SysOperationGroupAttribute(\'Dates\', "@MyModel:Dates", \'1\')] (name, label, sequence) and put fields in it with [SysOperationGroupMemberAttribute(\'Dates\')] on each parm method',
      'Order within a group: [SysOperationDisplayOrderAttribute(\'1\')] — a STRING, not an int',
      'Visibility: [SysOperationControlVisibilityAttribute(false)] hides a contract member that must exist but not be shown (a value the caller sets in code)',
      'Attributes stack in one bracket, comma-separated, on the same parm method. All of the above compile together (xppc-verified)',
      'Validation belongs in the contract\'s validate() — return false after checkFailed(...) and the operation does not run. The class MUST say `implements SysOperationValidatable`: the framework casts the contract to that interface and skips it when the cast fails, so without it validate() compiles and is never called',
      'Implement SysOperationInitializable on the contract when it needs to fill defaults before the dialog is shown; its initialize() runs first',
      'Reach for a UI builder ([SysOperationContractProcessing(classStr(MyUIBuilder))]) only when the attributes cannot express it — a custom lookup, a field that reacts to another, or a control the framework does not generate. See ssrs-ui-builder',
      'Do NOT put [SysEntryPointAttribute] on the service method: xppc answers "\'SysEntryPointAttribute\' is obsolete: This attribute is deprecated in AX7."',
    ],
    examples: [
      {
        label: 'A contract whose dialog needs no dialog code',
        code: `[DataContractAttribute,
 SysOperationGroupAttribute('Dates', "@MyModel:Dates", '1')]
public class MyPostingContract implements SysOperationInitializable, SysOperationValidatable
{
    private TransDate fromDate;
    private NoYes     includeposted;

    public void initialize()
    {
        fromDate = DateTimeUtil::date(DateTimeUtil::utcNow());
    }

    [DataMemberAttribute('FromDate'),
     SysOperationLabelAttribute(literalStr("@MyModel:FromDate")),
     SysOperationHelpTextAttribute(literalStr("@MyModel:FromDateHelp")),
     SysOperationGroupMemberAttribute('Dates'),
     SysOperationDisplayOrderAttribute('1')]
    public TransDate parmFromDate(TransDate _fromDate = fromDate)
    {
        fromDate = _fromDate;
        return fromDate;
    }

    /// <summary>
    /// On the contract, not on the dialog: the caller sets it in code.
    /// </summary>
    [DataMemberAttribute('IncludePosted'),
     SysOperationControlVisibilityAttribute(false)]
    public NoYes parmIncludePosted(NoYes _includePosted = includeposted)
    {
        includeposted = _includePosted;
        return includeposted;
    }

    public boolean validate()
    {
        boolean ret = true;

        if (!fromDate)
        {
            ret = checkFailed("@MyModel:FromDateRequired");
        }

        return ret;
    }
}`,
      },
    ],
    related: ['sysoperation', 'ssrs-ui-builder', 'ssrs-contracts', 'custom-services'],
  },

  // ── Extending a report that already exists ──────────────────────────────
  {
    id: 'report-extension-patterns',
    title: 'Extending a STANDARD report (dataset, design, menu item) without overlayering',
    keywords: ['report extension', 'extend report', 'customize report', 'posthandlerfor', 'prehandlerfor',
               'xppprepostargs', 'dataset extension', 'custom design', 'printmgmtdoctype',
               'getdefaultreportformatdelegate', 'menu item extension', 'ssrs customization',
               'duplicate report', 'report design', 'controller extension'],
    summary:
      'Three techniques cover almost every "change a standard report" request: add columns to its dataset, ' +
      'give it a custom design, or point a menu item at your own report. All three are pure extension — ' +
      'no overlayering — and each has an exact shape the compiler accepts.',
    rules: [
      'ADD COLUMNS TO AN EXISTING DATASET: extend the RDP\'s temp table with your fields (table extension), then fill them either in bulk with [PostHandlerFor(classStr(MyReportDP), methodStr(MyReportDP, processReport))] — one pass over the finished temp table — or per row with [DataEventHandler(tableStr(MyReportTmp), DataEventType::Inserting)]. Bulk for a lookup-per-set, row-by-row for a calculation; avoid a joined query in the row handler',
      'The post-handler signature is public static void h(XppPrePostArgs _args), and the argument object gives you: _args.getThis() (the DP instance — downcast with as), _args.getReturnValue() / _args.setReturnValue(v), _args.getArg(\'_paramName\') / _args.setArg(\'_paramName\', v). All verified against xppc. For a static target use staticMethodStr in the attribute',
      'A handler whose parameter profile does not match is a COMPILE error, not a runtime surprise: "Method \'void X.h(str _s)\' cannot be used as an event handler for method \'real Y.calc(int _qty)\' because the parameter profile does not match"',
      'CUSTOM DESIGN FOR A BUSINESS DOCUMENT: duplicate the report in your model, rename it, then (1) subclass the standard controller and give it a main() shaped like every shipped one — parmArgs(_args), parmReportName(ssrsReportStr(MyReportExt, <DesignName>)), startOperation(). There is NO initArgs on SrsReportRunController or anywhere in its hierarchy (xppc-verified); and the second argument of ssrsReportStr is the DESIGN inside the report, which is compile-time checked — read it off the AxReport instead of assuming "Report", (2) subscribe to the print-management delegate — [SubscribesTo(classStr(PrintMgmtDocType), delegateStr(PrintMgmtDocType, getDefaultReportFormatDelegate))] public static void h(PrintMgmtDocumentType _docType, EventHandlerResult _result) — and _result.result(ssrsReportStr(MyReportExt, Report)) for the document type you are replacing, and (3) create an extension of the menu item and set its Object property to your controller',
      'PrintMgmtDocType exposes seven delegates, all with the (PrintMgmtDocumentType, EventHandlerResult) shape: getDefaultReportFormatDelegate, getQueryTableIdDelegate, getQueryRangeFieldsDelegate, getPartyTypeDelegate, getPartyRecIdDelegate, getEmailAddressDelegate, getDestinationPartyTypeAndIdDelegate',
      'REDIRECT A MENU ITEM: create an extension of the existing output menu item and change the report/design or the controller reference. It avoids hunting down every reference to the standard report, and it works for query-based and RDP-based reports alike',
      'A post-handler on the CONTROLLER\'s construct() is the light-touch variant of the same idea: [PostHandlerFor(classStr(MyReportController), staticMethodStr(MyReportController, construct))] then controller.parmReportName(ssrsReportStr(MyReportExt, Report)) on the returned instance',
      'Microsoft\'s guidance is that RDP classes are not extended directly — the extension points above exist for that reason. The compiler is less strict than the guidance (a CoC wrapper on SrsReportDataProviderBase.processReport compiles), so treat "use the handler" as a design rule, not something the build will enforce',
      'Whichever route you take, the duplicated report keeps consuming the STANDARD data contract, so a platform change to the contract or the DP still reaches your report — that is the point of duplicating the design rather than the solution',
      'Deploy the report after building (Deploy Reports in Visual Studio, or the DeployAllReportsToSsrs script) — a design change that is not deployed shows the old layout with no error',
    ],
    examples: [
      {
        label: 'Adding a column to a standard report dataset',
        code: `public final class MyRentalsByCustHandler
{
    /// <summary>
    /// One pass over the finished temp table — cheaper than a per-row lookup.
    /// </summary>
    [PostHandlerFor(classStr(FMRentalsByCustDP), methodStr(FMRentalsByCustDP, processReport))]
    public static void processReportPostHandler(XppPrePostArgs _args)
    {
        FMRentalsByCustDP dp        = _args.getThis() as FMRentalsByCustDP;
        TmpFMRentalsByCust tmpTable = dp.getTmpFMRentalsByCust();
        FMRentalCharge     charge;

        ttsBegin;

        while select forUpdate tmpTable
        {
            select firstOnly Description from charge
                where charge.RentalId == tmpTable.RentalId;

            tmpTable.MyChargeDescription = charge.Description;
            tmpTable.update();
        }

        ttsCommit;
    }
}`,
      },
      {
        label: 'Pointing print management at a custom design',
        code: `public final class MyPrintMgmtDocTypeHandler
{
    [SubscribesTo(classStr(PrintMgmtDocType), delegateStr(PrintMgmtDocType, getDefaultReportFormatDelegate))]
    public static void getDefaultReportFormatDelegate(
        PrintMgmtDocumentType _docType,
        EventHandlerResult    _result)
    {
        switch (_docType)
        {
            case PrintMgmtDocumentType::SalesOrderConfirmation:
                _result.result(ssrsReportStr(MySalesConfirm, Report));
                break;
        }
    }
}`,
      },
    ],
    related: ['ssrs-reports', 'print-management', 'event-handlers', 'coc-authoring', 'ssrs-contracts'],
  },

  // ── Form event handlers ─────────────────────────────────────────────────
  {
    id: 'form-event-handlers',
    title: 'Form Event Handlers (the four attributes and their signatures)',
    keywords: ['formeventhandler', 'formcontroleventhandler', 'formdatasourceeventhandler',
               'formdatafieldeventhandler', 'form event', 'onclicked', 'onmodified', 'onvalidated',
               'onactivated', 'oninitialized', 'lookup', 'xformrun', 'formcontrol', 'formdatasource',
               'formdataobject', 'formeventargs', 'form handler', 'subscribe form'],
    summary:
      'A form is extended from OUTSIDE by subscribing to its events: four attributes, four event-type ' +
      'enums, and four handler signatures that differ in the sender type. Getting the sender type wrong ' +
      'is the usual failure, and the compiler reports it as a parameter-profile mismatch.',
    rules: [
      'The four attributes and their senders (shipped signatures): [FormEventHandler(formStr(MyForm), FormEventType::Initialized)] public static void h(xFormRun _sender, FormEventArgs _e) — note xFormRun, not FormRun; [FormControlEventHandler(formControlStr(MyForm, MyButton), FormControlEventType::Clicked)] public static void h(FormControl _sender, FormControlEventArgs _e); [FormDataSourceEventHandler(formDataSourceStr(MyForm, MyTable), FormDataSourceEventType::Activated)] public static void h(FormDataSource _sender, FormDataSourceEventArgs _e); [FormDataFieldEventHandler(formDataFieldStr(MyForm, MyTable, MyField), FormDataFieldEventType::Modified)] public static void h(FormDataObject _sender, FormDataFieldEventArgs _e)',
      'Event types that actually occur in shipped handlers — FormEventType: Initializing, Initialized, PostRun, Activated, Closing. FormControlEventType: Clicked, Modified, Lookup, Validating, Validated, Enter, GotFocus, PageActivated, SelectionChanged, TabChanged, JumpRef, Expanded. FormDataSourceEventType: Initialized, Activated, Created, Written, Writing, ValidatingWrite, ValidatedWrite, Deleting, Deleted, ValidatingDelete, ValidatedDelete, InitValue, QueryExecuting, QueryExecuted, SelectionChanged, LeavingRecord, MarkChanged, PostLinkActive. FormDataFieldEventType: Modified, Validating, Validated, JumpRef',
      'The handler is public static and lives in an ordinary class, by convention one per form. Only a class with [ExtensionOf(formStr(…))] can also handle the events of its form in instance methods (200 shipped handlers do). In an extension of a class the compiler warns: "Adding event handlers in extension classes is not recommended"',
      'Reach the form from the sender: FormRun formRun = _sender as FormRun (or _sender.formRun() on a control/datasource), then formRun.dataSource(formDataSourceStr(MyForm, MyTable)) and formRun.design().controlName(formControlStr(MyForm, MyControl))',
      'Lookup is the one event you usually want on a control: subscribe to FormControlEventType::Lookup, build a SysTableLookup, then call CancelSuperCall() to replace the standard lookup — without it BOTH lookups run. The method is NOT on the declared parameter: `_e.CancelSuperCall()` is a compile error, "Class \'FormControlEventArgs\' does not contain a definition for \'CancelSuperCall\'" (xppc-verified). Narrow it first: `FormControlCancelableSuperEventArgs cancelArgs = _e as FormControlCancelableSuperEventArgs;` and test the result before calling',
      'A data source write is cancelled the same way and with its own args type: in a ValidatingWrite handler, `FormDataSourceCancelEventArgs cancelArgs = _e as FormDataSourceCancelEventArgs;` then `cancelArgs.cancel(true)` (xppc-verified)',
      'A datasource event fires per RECORD (Activated, SelectionChanged) or per WRITE (Writing/Written/ValidatingWrite). Validation belongs in ValidatingWrite where returning false through the args stops the write; Written is too late',
      'Prefer a form event handler over Chain of Command on the form when you only need to react. CoC on a FormRun method is possible but couples you to the form\'s internals; the event surface is the supported one — see coc-authoring for the choice',
      'Event handlers on a form have no guaranteed ORDER between subscribers, so never depend on another handler having run first (see event-handlers)',
    ],
    examples: [
      {
        label: 'Reacting to a field change and replacing a lookup',
        code: `public final class MyFormEventHandler
{
    [FormDataFieldEventHandler(formDataFieldStr(MyForm, MyTable, MyField), FormDataFieldEventType::Modified)]
    public static void MyField_OnModified(FormDataObject _sender, FormDataFieldEventArgs _e)
    {
        FormDataSource dataSource = _sender.datasource();
        MyTable        record     = dataSource.cursor();

        record.MyDerivedField = MyHelper::derive(record.MyField);
    }

    [FormControlEventHandler(formControlStr(MyForm, MyFieldControl), FormControlEventType::Lookup)]
    public static void MyFieldControl_OnLookup(FormControl _sender, FormControlEventArgs _e)
    {
        FormControlCancelableSuperEventArgs cancelArgs = _e as FormControlCancelableSuperEventArgs;
        SysTableLookup                      lookup     = SysTableLookup::newParameters(tableNum(MyTable), _sender);

        lookup.addLookupField(fieldNum(MyTable, MyField));
        lookup.performFormLookup();

        // Without this the standard lookup runs as well. The method is not on
        // FormControlEventArgs, so the args have to be narrowed first.
        if (cancelArgs)
        {
            cancelArgs.CancelSuperCall();
        }
    }
}`,
      },
    ],
    related: ['event-handlers', 'formrun-lifecycle', 'form-patterns', 'coc-authoring'],
  },

  // ── Run-time (predefined) functions ─────────────────────────────────────
  {
    id: 'runtime-functions',
    title: 'Run-Time (Predefined) Functions — the catalog the compiler actually has',
    keywords: ['runtime function', 'predefined function', 'global function', 'strlen', 'substr', 'strfmt',
               'conpeek', 'conlen', 'any2str', 'str2int', 'num2str', 'date2str', 'mkdate', 'round', 'decround',
               'abs', 'power', 'today', 'curext', 'curuserid', 'funcname', 'prmisdefault', 'newguid', 'sleep',
               'arity', 'argument count', 'does not denote a predefined function', 'strsplit', 'strreplace',
               'string function', 'strupr', 'strlwr', 'strltrim', 'strrtrim', 'strlrtrim', 'strfind', 'strrep'],
    summary:
      'The ~170 functions that are not members of any class. The compiler is the authority on which ' +
      'exist and how many arguments each takes (validate_code checks it as FN001/FN002 from a captured ' +
      'table), and it disagrees with the language reference in both directions.',
    rules: [
      'Call them unqualified. X++ requires this./ClassName:: for methods, so a bare name(…) is a predefined function, a Global:: static or a local function — never an instance method',
      'Conversion: any2Date/Enum/Guid/Int/Int64/Real/Str, str2Date(text, sequence), str2Datetime(text, sequence), str2Enum(typeVar, text), str2Guid, str2Int, str2Int64, str2Num, str2Time, int2Str, int642Str, uint2Str (use it for RecIds — int2Str overflows), num2Str(value, chars, decimals, sep1, sep2) — all five arguments, num2Char, char2Num(text, position), date2Num, num2Date, guid2Str, enum2Str(value), enum2Symbol(enumNum(E), value), symbol2Enum(enumNum(E), text), enum2int, enum2Value',
      'String: strLen, strUpr, strLwr, subStr(text, position, number) 1-based, strDel, strIns, strRep, strFind/strScan/strNFind (all FOUR arguments: text, chars, start, count), strKeep, strRem, strLTrim, strRTrim, strLRTrim, strAlpha, strCmp, strColSeq, strLine, strPoke, strPrompt, strReplace(text, from, to), strSplit(text, separator) — returns a List, not a container, strStartsWith, strEndsWith, strContains, strLFix/strRFix (2 or 3 args), match(pattern, text)',
      'Container: conLen, conPeek(container, position) 1-based, conDel(container, start, number), conNull, con2Str, str2Con. conIns, conFind and conPoke are VARIADIC — no argument count to check',
      'Date: today, timeNow, systemDateGet/systemDateSet, year, mthOfYr, dayOfMth, dayOfWk, dayOfYr, wkOfYr, mkDate(day, month, year), endMth, nextMth/nextQtr/nextYr, prevMth/prevQtr/prevYr, dayName, mthName, dateNull, dateMax, dateMthFwd, dateStartMth, dateEndMth',
      'Math: abs, round(value, decimals), decRound, power, trunc, frac, exp, exp10, log10, logN, the trigonometric set, corrFlagSet. max and min are VARIADIC. Business/finance: cTerm, ddb, dg, fV, idg, intvMax/intvName/intvNo/intvNorm, pmt, pt, pv, rate, sln, syd, term',
      'Reflection: classIdGet, dimOf, typeOf, tableId2Name, tableId2PName, tableName2Id, fieldId2Name(tableId, fieldId [, arrayIndex]), fieldId2PName, fieldName2Id, indexId2Name, indexName2Id, classId2Name, className2Id, enumName2Id. Session: curExt, curUserId, funcName, getPrefix, setPrefix, sessionId, getCurrentPartition, getCurrentPartitionRecId, prmIsDefault, runAs (4–7 args)',
      'OPTIONAL TRAILING ARGUMENTS the reference presents as fixed: date2Str takes 7 or 8 (the 8th is DateFlags; the platform calls it with 7 in 161 places), datetime2Str 1 or 2, fieldId2Name 2 or 3, con2Str 1 or 2, str2Con 1 to 3, strLFix/strRFix 2 or 3, and info/warning/error/checkFailed 1 to 3 (message, helpUrl, SysInfoAction)',
      'GONE on 10.0.4x, though AX 2012 had them: corrFlagGet, dateMin, int2Enum, refPrintAll, typeName2Id — "The name \'x\' does not denote a predefined function, a static method on the Global class nor a previously defined local function". OBSOLETE (compiles with a warning): dateStartWk, dateEndWk, dateStartYr, dateEndYr',
      'Getting a count wrong is a compile error caught offline: validate_code reports FN001 with the exact xppc text ("\'subStr\' expects 3 argument(s), but 2 specified" / "is missing argument 3"), and FN002 for a function this version does not have. The table behind both is captured from the compiler itself, not written by hand',
      'today() compiles but fails BPUpgradeCodeToday — use DateTimeUtil::getToday(DateTimeUtil::getUserPreferredTimeZone()); see datetime-timezones',
    ],
    examples: [
      {
        label: 'The argument counts that are easy to get wrong',
        code: `// strFind/strScan/strNFind take FOUR arguments — text, characters, start, count
str line = 'A-100,12';
int pos = strFind(line, ',', 1, strLen(line));

// subStr is 1-based: position, then LENGTH (not an end index)
str head = subStr(line, 1, pos - 1);

// date2Str: 7 arguments (sequence, day, sep, month, sep, year), or 8 with DateFlags.
// -1 in a format slot means "use the user's regional settings".
str shown = date2Str(myDate, 321, 2, 1, 2, 1, 4);

// strSplit returns a List — not a container
List parts = strSplit('a,b,c', ',');

// conIns is variadic; conPeek is 1-based
container c = conIns(conNull(), 1, 2, 3);
int first   = conPeek(c, 1);`,
      },
    ],
    related: ['intrinsic-functions', 'xpp-data-types', 'enum-conversions', 'datetime-timezones', 'xpp-collections'],
  },
  // ── xRecord buffer API ──────────────────────────────────────────────────
  {
    id: 'xrecord-buffer-api',
    title: 'The table buffer itself — xRecord/Common members every table inherits',
    keywords: [
      'xrecord', 'common', 'buffer', 'orig', 'recversion', 'data', 'buf2buf', 'settmp', 'settmpdata',
      'setconnection', 'wascached', 'isfielddataretrieved', 'fieldstate', 'selectforupdate', 'reread',
      'renameprimarykey', 'checkrecord', 'dynamic field', 'pre-image', 'temp table', 'tempdb',
    ],
    summary:
      'Every table variable is an xRecord, and the members it inherits are kernel — no AOT metadata, so ' +
      'get_object_info and the symbol index answer "not found" for all of them. That silence is why they ' +
      'get guessed, and several have a shape nobody guesses right. Compiler-verified on this platform.',
    rules: [
      'orig() returns a BUFFER OF THE SAME TABLE — the pre-image, already in memory from when the row was ' +
      'fetched. Read old values from it (this.orig().MyField); never re-select by RecId, which costs a round ' +
      'trip per write and returns the CURRENT stored state, not what this buffer was fetched with. ' +
      'this.orig().RecId == 0 is the "new record" test',
      'data() ALSO returns a buffer, not a container. The idiom is copy = buf.data() or copy.data(buf.data()); ' +
      'the container belief is common and does not compile ("Cannot implicitly convert from type ' +
      '\'MyTable\' to type \'container\'"). There is NO setData() on a table',
      'buf2Buf(from, to) is a GLOBAL function, not a member — it copies the fields the two buffers share and ' +
      'deliberately skips the system fields, which is what makes it the right tool for a copy-record action',
      'merge(other) folds another buffer of the same table into this one',
      'RecVersion is a FIELD, not a method: int64 v = buf.RecVersion. It is what optimistic concurrency ' +
      'compares, so carrying a stale one is how UpdateConflict happens',
      'setTmp() turns a real buffer into an in-memory one — the standard way to run logic over rows without ' +
      'touching the database. setTmpData(other) seeds it from another buffer',
      'setConnection(UserConnection) binds a buffer to a specific connection. This is the one that matters for ' +
      'reports: a TempDB temp table filled by a data provider must be bound to the report\'s own connection, ' +
      'or the rows are written where the renderer cannot see them and the report comes out EMPTY with no error',
      'isFieldDataRetrieved takes a field NAME (a str), not a FieldId: ' +
      'buf.isFieldDataRetrieved(fieldStr(MyTable, MyField)). Passing fieldNum is refused with "The expected ' +
      'type is \'str\'". Use it after a field-list select to tell "not fetched" from "empty"',
      'fieldState(fieldId) — this one DOES take the id. The FieldId/FieldName split between neighbouring ' +
      'members is not a pattern; check each one',
      'selectForUpdate(true) before a select is the same as the forupdate keyword: the row may be updated, but under OCC nothing is locked until the write. For a lock at read time use pessimisticlock or concurrencyModel(ConcurrencyModel::Pessimistic); reread() refreshes the buffer ' +
      'from the database and DISCARDS unsaved changes in it',
      'wasCached() reports whether this row came from the table cache rather than from SQL — the honest way ' +
      'to check whether a CacheLookup setting is doing anything',
      'buf.(fieldId) is dynamic field access and yields anytype: anytype v = buf.(fieldNum(MyTable, MyField)). ' +
      'It is the escape hatch for generic code, and it gives up every compile-time check that makes ' +
      'fieldNum worth using — prefer the direct field where the field is known',
      'checkRecord() and checkRecord(boolean) both exist and control whether mandatory-field validation runs ' +
      'on the next write',
      'renamePrimaryKey() cascades a changed key through the relations that point at it — the only correct ' +
      'way to change a natural primary key',
      'caption() returns the record\'s caption, built from TitleField1/TitleField2 unless overridden. ' +
      'canSubmitToWorkflow() takes an optional str',
      'getSQLStatements() is NOT a buffer member — the name exists in AX 2012 material and does not compile ' +
      'here ("Table \'MyTable\' does not contain a definition for method \'getSQLStatements\'")',
    ],
    examples: [
      {
        label: 'The pre-image, and the re-select that must not replace it',
        code: `[ExtensionOf(tableStr(MyTable))]
final class MyTableMyPrefix_Extension
{
    public boolean validateWrite()
    {
        boolean ret = next validateWrite();

        // The pre-image is already here. No database access, and it holds the
        // values this buffer was FETCHED with.
        if (this.orig().RecId != 0 && this.orig().MyAmount > this.MyAmount)
        {
            ret = checkFailed("@MyModel:AmountMayNotDecrease");
        }

        return ret;
    }
}`,
      },
      {
        label: 'A temp buffer, and the connection a report data provider must bind',
        code: `public void buildRows(UserConnection _connection)
{
    MyTmpTable tmp;
    MyTable    source;

    // A TempDB temp table writes to a session-scoped table. Without this the
    // report renderer reads a DIFFERENT session and finds nothing — and the
    // build is clean, so nothing tells you.
    tmp.setConnection(_connection);

    while select source
    {
        tmp.clear();
        tmp.MyField = source.MyField;
        tmp.insert();
    }
}`,
      },
    ],
    related: ['coc-authoring', 'occ-unitofwork', 'temp-tables', 'ssrs-reports'],
  },

  {
    id: 'date-effective',
    title: 'Date-Effective Tables (ValidTimeStateFieldType, validTimeState)',
    keywords: ['date effective', 'date effectivity', 'validtimestate', 'valid time state', 'validfrom', 'validto',
               'as of date', 'historical', 'versioned rows', 'time period'],
    summary:
      'Date-effective tables version rows over ValidFrom/ValidTo. Forms and queries filter to the current date ' +
      'automatically — a plain X++ select does NOT, which is how historical rows leak into business logic.',
    rules: [
      'Make a table date-effective by setting ValidTimeStateFieldType = Date or UtcDateTime — the platform adds ValidFrom/ValidTo columns and requires them in an alternate-key unique index',
      'A plain X++ select returns ALL versions — no implicit date filter; add validTimeState(asOfDate) or validTimeState(from, to) between select and the buffer',
      'Forms and Query objects DO filter by default (as-of-current-date auto query) — X++ code is the odd one out',
      'validTimeState is a FindOption — placement rules in select-statement',
      'Overlapping updates are resolved by the buffer\'s update mode (the ValidTimeStateUpdate modes: Correction, CreateNewTimePeriod, EffectiveBased) — the kernel splits/adjusts neighbouring rows accordingly',
      'Set-based operations DOWNGRADE to row-by-row on date-effective tables — update_recordset/delete_from lose their speed advantage here',
      '"No end date" is the max-value sentinel (maxDate() / utcdatetime max — see datetime-timezones), never an empty date',
    ],
    examples: [
      {
        label: 'as-of select vs the unfiltered default',
        code: `MyRateTable rate;
date asOf = mkDate(1, 7, 2026);

// Only the version valid on asOf:
select validTimeState(asOf) rate
    where rate.MyWorkerId == 42;

// ALL versions, historical included — plain select has no implicit filter:
select rate
    where rate.MyWorkerId == 42;`,
      },
    ],
    related: ['select-statement', 'datetime-timezones'],
  },
  {
    id: 'lookups',
    title: 'Lookups — SysTableLookup, reference controls, multi-select and overrides',
    keywords: ['lookup', 'systablelookup', 'sysreferencetablelookup', 'lookupreference', 'multiselect',
               'syslookupmultiselectctrl', 'registeroverridemethod', 'custom lookup', 'dropdown',
               'lookup form', 'performformlookup', 'addlookupfield', 'selectmode', 'reference control'],
    summary:
      'A custom lookup is built in code and handed to the control, and the class you build it with ' +
      'depends on the CONTROL, not on the table: a string control takes SysTableLookup, a reference ' +
      '(RecId) control takes SysReferenceTableLookup, and the compiler enforces the difference.',
    rules: [
      'String control (a code/id field): SysTableLookup::newParameters(tableNum(MyTable), _control), then addLookupfield(fieldNum(...)) in display order, parmQuery(query) to filter, and performFormLookup() last. The FIRST field added is the one written back into the control',
      'Reference control (a RefRecId foreign key): SysReferenceTableLookup::newParameters(tableNum(MyTable), _control) — argument 2 must be a FormReferenceControl. Passing a FormStringControl is a COMPILE error: "Type mismatch in \'SysReferenceTableLookup.newParameters\' argument 2. The expected type is \'FormReferenceControl\'". That argument type is the ONLY difference between the two classes worth remembering — both inherit addLookupfield and addLookupMethod from SysTableLookupBase, so neither is missing a column kind',
      'Multi-select: SysLookupMultiSelectCtrl::constructWithQuery(element, _control, query) in the control\'s init or the form\'s run; read the picked values back with getSelectedFieldValues(). There is also construct() and constructWithQueryRun()',
      'Overriding a lookup from an EXTENSION (no overlayering): in a form-control-extension handler call _control.registerOverrideMethod(methodStr(FormStringControl, lookup), methodStr(MyHandlerClass, myLookup), this). The handler named in the second methodStr must be an INSTANCE method — a static one is refused at compile time: "The intrinsic argument \'myLookup\' must not specify a static method"',
      'The VARIABLE you call registerOverrideMethod on is a FormStringControl — even for a reference group. The method is declared on the concrete control class only: both "Class \'FormControl\' does not contain a definition for method \'registerOverrideMethod\'" and the same message for \'FormReferenceControl\' are compile errors. The design control behind an AxFormReferenceGroupControl child is an AxFormStringControl, so declare the variable as FormStringControl and let only the HANDLER parameter be FormReferenceControl (shipped example: CustFreeInvoice_AppSuite_Tax_BR_Extension)',
      'The override handler takes the control as its parameter — public void myLookup(FormStringControl _control) — and builds the lookup inside; it does not call super()',
      'Filter with a Query, not by post-filtering the result: build a Query, addDataSource, add ranges, then parmQuery(query). A lookup that returns everything and hides rows afterwards still reads the whole table',
      'A lookup FORM (an AOT form with its Design.WindowType = Lookup) is the alternative when the list needs its own layout or several tabs; the control\'s lookup method calls its menu item and the form returns the value through the caller\'s selectMode',
      'The lookup method must not throw. An exception inside it leaves the user with a dropdown that never opens and no message — validate the caller state first and return quietly instead',
    ],
    examples: [
      {
        label: 'Custom lookup on a string control, filtered by a Query',
        code: `public void myLookup(FormStringControl _control)
{
    SysTableLookup lookup = SysTableLookup::newParameters(tableNum(MyRentalTable), _control);
    Query          query  = new Query();

    // Shown columns, in order. The first one is written back to the control.
    lookup.addLookupfield(fieldNum(MyRentalTable, RentalId));
    lookup.addLookupfield(fieldNum(MyRentalTable, Description));

    query.addDataSource(tableNum(MyRentalTable))
         .addRange(fieldNum(MyRentalTable, Blocked))
         .value(SysQuery::value(NoYes::No));

    lookup.parmQuery(query);
    lookup.performFormLookup();
}`,
      },
      {
        label: 'Replacing a standard form\'s lookup without overlayering',
        code: `[ExtensionOf(formStr(MyRentalForm))]
final class MyRentalForm_Extension
{
    /// <summary>
    /// registerOverrideMethod binds an INSTANCE method — a static one is a
    /// compile error ("must not specify a static method").
    /// </summary>
    public void init()
    {
        FormStringControl control;

        next init();

        control = this.design().controlName(formControlStr(MyRentalForm, RentalId));
        control.registerOverrideMethod(
            methodStr(FormStringControl, lookup),
            methodStr(MyRentalForm_Extension, myLookup),
            this);
    }
}`,
      },
    ],
    related: ['form-patterns', 'formrun-lifecycle', 'query-object-model', 'coc-authoring'],
  },
  {
    id: 'report-print-destinations',
    title: 'Sending a report somewhere — file, PDF, e-mail, archive, printer, batch',
    keywords: ['print destination', 'srsprintdestinationsettings', 'printmediumtype', 'pdf', 'file',
               'email report', 'srsreportemaildatacontract', 'print archive', 'printer', 'run report in batch',
               'runtoscreen', 'startoperation', 'report to pdf', 'render report', 'attach report'],
    summary:
      'Where a report goes is decided on the print-destination settings hanging off the report contract, ' +
      'and the settings are changed in the CONTROLLER before it runs — not in the DP, not in the design. ' +
      'Six destinations exist and each needs a different pair of properties set.',
    rules: [
      'SRSPrintDestinationSettings member names, read off the class rather than remembered: printMediumType, fileName, fileFormat, printerName, printAllPages, printLandscape, printOnBothSides, emailTo, emailCc, emailSubject, **emailbody** (lower-case b — the one that gets typed wrong), emailAttachmentFileFormat, parmPrintToArchive, parmFileName, parmPrinterId, parmEMailContract, parmSRSPrintArchiveContract',
      'Get the settings from the composite contract: controller.parmReportContract().parmPrintSettings() returns SRSPrintDestinationSettings. Change it in preRunModifyContract() — after the dialog, before the run — so a user\'s dialog choice is still respected when you do not override it',
      'The destinations are SRSPrintMediumType::{Screen, Printer, File, Email, Archive, Custom} — set printMediumType() FIRST, because the other properties that matter depend on it',
      'File/PDF: printMediumType(SRSPrintMediumType::File), fileFormat(SRSReportFileFormat::PDF), fileName(path), overwriteFile(true). The formats that exist are CSV, Excel, HTML4_0, Image, MHTML, PDF, XML, Word — there is no "Text"',
      'E-mail: printMediumType(SRSPrintMediumType::Email) then settings.parmEMailContract(), which is an SrsReportEMailDataContract with parmTo/parmCc/parmSubject/parmBody/parmAttachmentFileFormat. Addresses are semicolon-separated; the contract\'s own removeInvalidEmails() drops the ones that cannot be sent',
      'CALL parmEMailContract() WITH NO ARGUMENT and mutate what it returns. It constructs the contract lazily and SEEDS it from the settings\' own fields — emailTo(), emailCc(), emailSubject(), emailBody() and both attachment formats. Passing in a contract you newed yourself replaces that object and silently discards every value the dialog collected, which is the opposite of what the destination code is usually there to preserve',
      'The settings may be fetched before or after super() in preRunModifyContract() of a controller that extends SrsReportRunController: its method is empty (a subclass such as SalesInvoiceController changes the contract there, so call super() first), and parmReportContract() creates and initialises the contract on its first call',
      'Archive: printMediumType(SRSPrintMediumType::Archive) with parmPrintToArchive(true) — the rendered document lands in the print archive, where users find it under Organization administration',
      'Printer: printMediumType(SRSPrintMediumType::Printer) and printerName(); a network printer only works through the Document Routing Agent, so on a cloud environment a "printer" destination that was never registered fails at run time, not at compile time',
      'The FILE path is written by the AOS, not by the user\'s machine. On a cloud environment that means a temporary blob, not C:\\ — hand the result to the user with File::SendFileToUser(stream, name) instead of writing a local path they cannot reach',
      'runToScreen() shows the report interactively; startOperation() honours the dialog including its batch tab, which is how a long report ends up in batch. A report writing to a file or e-mail should run in batch — interactive SSRS rendering times out around 10 minutes',
      'Rendering to BYTES in your own code (SrsProxy.renderReportToByteArray) compiles, but the compiler answers "Type \'SrsProxy\' is marked InternalUseOnly and is not accessible from the current module" — it is not a supported extension point. To attach a report to a record, render to File and pass the stream to DocumentManagement::attachFile',
    ],
    examples: [
      {
        label: 'Force a report to PDF in the controller, keeping the rest of the dialog',
        code: `public class MyInvoiceController extends SrsReportRunController
{
    /// <summary>
    /// After the dialog, before the run: the user's other choices survive.
    /// </summary>
    protected void preRunModifyContract()
    {
        SRSPrintDestinationSettings settings = this.parmReportContract().parmPrintSettings();

        super();

        settings.printMediumType(SRSPrintMediumType::File);
        settings.fileFormat(SRSReportFileFormat::PDF);
        settings.fileName(this.parmReportContract().parmReportName());
        settings.overwriteFile(true);
    }
}`,
      },
    ],
    related: ['ssrs-contracts', 'ssrs-reports', 'print-management', 'document-attachments'],
  },
  {
    id: 'rdl-design-expressions',
    title: 'The report DESIGN — precision vs auto, and the RDL expressions inside it',
    keywords: ['rdl', 'report design', 'precisiondesign', 'autodesign', 'fields!', 'parameters!',
               'ax_companyname', 'ax_renderingculture', 'ax_reportcontext', 'report expression',
               'tablix', 'report layout', 'report designer', 'labels!', 'report parameter'],
    summary:
      'The X++ side of a report ends at the dataset; the layout is RDL, and it is a different language ' +
      'with its own expression syntax and its own set of platform-supplied parameters. Knowing which ' +
      'half you are in stops the two most common mistakes: formatting data in the DP, and computing ' +
      'business values in the design.',
    rules: [
      'Census of the 961 shipped reports that carry RDL (365 MB), so this is what is USED rather than what SSRS supports. Data access: Fields! (960 files), Parameters! (954), Labels! (931), Globals! (795), ReportItems! (83), User! (2 — effectively never). If you are reaching for User!, the answer is almost always a platform parameter instead',
      'Functions, by how many reports use them: IIf 775 files / 29,703 uses — the workhorse; Format 591; Sum 468; RowNumber 312; First 267; CStr 84; IsNothing 73; RunningValue 39; Last 38; FormatNumber 37; Switch 27; Count 26; Max 24; FormatDateTime 18; CDate 18; Previous 17; CountDistinct 10; Choose 4; Min 2. **Avg and Lookup appear in ZERO shipped reports** — reaching for them means you are solving it in the wrong half; aggregate in the data provider, where it can be tested',
      'IsNothing() is the null guard, and it matters because a dataset field is nullable by default: =IIf(IsNothing(Fields!Amount.Value), 0, Fields!Amount.Value). 73 reports do this and the ones that do not are the ones that render #Error on an empty row',
      'Layout is a TABLIX: 952 of 961 reports. Matrix appears in ZERO, Chart in 7, Subreport in 5. A matrix or a sub-report is not the D365FO idiom, and a sub-report in particular is a separate report run per row',
      'Custom VB code (<Code> blocks, Code.MyFunction) is used by 2 reports out of 961 and is the wrong tool by default: it cannot be unit-tested, does not appear in a build, and duplicates logic that belongs on the temp table. Compute it in X++ and stage the result',
      'Conditional visibility is everywhere — 871 reports, 22,837 <Hidden> expressions — and it is how a single design serves several cases. ToggleItem (22 reports) makes a section collapsible; UserSort (11) makes a column interactively sortable; explicit page breaks appear in 226',
      'The platform parameters are consumed IN the design: AX_RenderingCulture (946 reports) drives =Format(...) and the language of a label, AX_CompanyName (938) titles the header, AX_RdpPreProcessedId (557) is what a pre-processed report filters its staged rows by. Read them, never set them',
      'Two design kinds, and the AOT stores the choice as an XML TYPE, not a property: i:type="AxReportPrecisionDesign" or i:type="AxReportAutoDesign". Across 400 shipped reports it is precision 416 to auto 56 — precision is the norm and the only one that gives pixel control',
      'AutoDesign is generated from the dataset and is fine for a list nobody has laid out; PrecisionDesign is a real RDL document you edit in the Visual Studio Report Designer. This server writes precision designs; nothing outside the designer can lay one out properly, so a request to "move that column" ends in VS',
      'Expressions start with = and read the dataset by NAME: =Fields!CustAccount.Value for a column, =Parameters!FromDate.Value for a parameter, =Labels!MyLabelId for a label, =ReportItems!Textbox1.Value to repeat another cell (page headers use this, since they cannot see the dataset)',
      'Six parameters the platform supplies to every report — do not declare them and do not pass them: AX_CompanyName, AX_UserContext, AX_RenderingCulture, AX_ReportContext, AX_PartitionKey, and AX_RdpPreProcessedId on a pre-processed report (346 of 400 shipped reports carry that last one). AX_CompanyName in the header is how every standard document shows the legal entity',
      'Aggregates are RDL, not X++: =Sum(Fields!Amount.Value), =Count(...), =RowNumber("DataSetName"). Aggregating in the DP as well as the design double-counts, and the design is where a group total belongs because the design owns the grouping',
      'Formatting belongs in the design, not the DP: a temp-table field typed with the right EDT carries its format automatically, and forcing a str in the DP throws away the culture. AX_RenderingCulture is what makes a date print correctly for the user',
      'Custom VB.NET <Code> blocks are supported by RDL and are effectively unused here — ZERO of 400 shipped reports have one. Treat a proposed code block as a sign the logic belongs in the DP',
      'A design change is not live until the report is DEPLOYED (Deploy Reports in Visual Studio, or the DeployAllReportsToSsrs script). An undeployed change shows the old layout with no error at all, which is the single most common "my change did nothing" in SSRS work',
      'ssrsReportStr(MyReport, MyDesign) is compile-time checked against the design NAME inside the report — read it off the AxReport rather than assuming "Report", which is only the name this server\'s scaffold happens to use',
    ],
    related: ['ssrs-reports', 'ssrs-contracts', 'report-extension-patterns', 'report-print-destinations'],
  },
  {
    id: 'document-attachments',
    title: 'Attachments — DocuRef, DocuValue and DocumentManagement',
    keywords: ['attachment', 'docuref', 'docuvalue', 'docutype', 'documentmanagement', 'attachfile',
               'attach document', 'file attachment', 'notes', 'docu'],
    summary:
      'Every attachment in D365FO is a DocuRef row pointing at the record it belongs to, plus a DocuValue ' +
      'holding the bytes. You never write those tables directly — DocumentManagement does it, and its ' +
      'argument list is where the mistakes happen.',
    rules: [
      'DocumentManagement::attachFile takes NINE arguments and returns the DocuRef: (TableId, RefRecId, DataAreaId, DocuTypeId, System.IO.Stream, str _fileName, str _fileContentType, str _attachmentName, str _notes = \'\'). COUNT THEM. The last one defaults, so an EIGHT-argument call still COMPILES and silently stores your notes text as the attachment NAME, leaving notes empty — no error, wrong data. Read the signature with get_object_info(options={"method":"attachFile","include":"signature"}) before calling',
      'Argument 4 is a DocuTypeId — a STRING — not a DocuType record: passing the record is a compile error ("The expected type is \'DocuTypeId\', but the actual type is \'DocuType\'"). Take it from DocuType::typeFile(), which is what shipped call sites pass; a hard-coded \'File\' works on a dev box and is configuration, not code',
      'The overloads differ in ARITY as well as in shape, so choose by signature and never by name: attachFileForRecord(Common, DocuTypeId, Stream, fileName, attachmentName, notes) has 6 and takes the buffer instead of the three owner ids, attachFileToCommon adds _fileContentType for 7, attachFileForReference has 8 with no content type. Prefer a Common overload — there is then only one buffer to get wrong',
      'The first three arguments identify the OWNER, so they come from the buffer you are attaching to: myRecord.TableId, myRecord.RecId, myRecord.DataAreaId. Getting RecId from the wrong buffer attaches the file to an invisible record — there is no error, the attachment simply is not where anyone looks',
      'attachFileForRecord / attachFileToCommon take the Common buffer instead of the three ids and are safer for exactly that reason; attachNote and attachUrl cover the two non-file kinds',
      'Read them back with DocumentManagement::findAttachments / findAttachmentsForCommon, and get the bytes with getAttachmentStream / getAttachmentAsContainer',
      'The DocuType decides WHERE the bytes go (Azure blob, SharePoint, database) and is configuration, not code — hard-coding \'File\' works on a dev box and can be wrong in production; read the module\'s parameter table where the customer has configured it',
      'Attachments obey the owner record\'s security, not their own: a user who cannot see the record cannot see the attachment. Do not add a second permission check and do not try to bypass the first',
    ],
    related: ['report-print-destinations', 'file-readers', 'security'],
  },
  {
    id: 'global-class-statics',
    title: 'Global:: — the functions that look predefined but are not',
    keywords: ['global', 'global class', 'queryvalue', 'queryrange', 'hastableaccess', 'hasmenuitemaccess',
               'issystemadministrator', 'isconfigurationkeyenabled', 'exceptiontextfallthrough',
               'isrunningonbatch', 'buf2buf', 'predefined function', 'global static'],
    summary:
      'Global is an AOT class of ~375 static methods that X++ lets you call unqualified, so they look ' +
      'exactly like predefined functions and are not. The difference shows up in error messages ' +
      '("\'Global.fn\' expects N arguments"), in what the metadata index can find, and in the fact ' +
      'that a name missing from the compiler\'s intrinsic and predefined tables may still be here.',
    rules: [
      'Query range values: queryValue(v) escapes a value for a range string, queryRange(from, to) builds "from..to", queryRangeConcat(...) joins them. Prefer the SysQuery:: equivalents in new code (SysQuery::value, SysQuery::range, SysQuery::valueNot, SysQuery::valueEmptyString, SysQuery::valueUnlimited) — they cover the negation and empty-string cases Global does not',
      'Security at run time: hasTableAccess(tableNum(T), AccessType::View), hasFieldAccess(...), hasMenuItemAccess(menuItemDisplayStr(M), MenuItemType::Display), hasMenuItemSecurityAccess(...), isSystemAdministrator(). All compile unqualified. SecurityRights also exists (a kernel class, so the metadata index cannot see it), but these are the ones shipped code uses',
      'Environment questions: isConfigurationkeyEnabled(configurationKeyNum(K)), isRunningOnBatch(), isRunningOnServer(), isFlightEnabled(...), isOnPremEnvironment(), curExt(), curUserId(), getPrefix()/setPrefix()',
      'Buffer helpers: buf2Buf(from, to) copies field by field skipping system fields, buf2Con/con2Buf pack a record, bufCmp compares two buffers of the same table',
      'exceptionTextFallThrough() inside a catch re-raises the infolog text the caller expects — the shipped idiom for "log and rethrow" that does not lose the message',
      'startLengthyOperation() / endLengthyOperation() give the client an hourglass around a long synchronous call; SysOperationProgress is what you want for anything the user should watch',
      'Global also carries names that overlap the predefined functions (strContains, strStartsWith, strEndsWith, strReplace, strSplit, strLFix, strRFix, dateNull, dateMax) — call them unqualified either way, but expect the compiler to report an arity error as "\'Global.fn\' expects …" rather than "\'fn\' expects …"',
      'A name that resolves nowhere gets the exact message: "The name \'x\' does not denote a predefined function, a static method on the Global class nor a previously defined local function" — the three places the compiler looks, in order',
    ],
    related: ['runtime-functions', 'intrinsic-functions', 'security', 'query-object-model'],
  },
  {
    id: 'system-objects',
    title: 'System objects — infolog, Box, Debug, session and user info',
    keywords: ['infolog', 'box', 'dialogbutton', 'debug', 'assert', 'xsession', 'xuserinfo', 'xglobal',
               'classfactory', 'setprefix', 'infologline', 'yesno', 'confirm', 'message box',
               'progress', 'sysoperationprogress'],
    summary:
      'A handful of global objects carry the interaction that is not a form: messages (infolog), ' +
      'questions (Box), progress (SysOperationProgress) and identity (session and user info). Half of ' +
      'them are kernel objects with no AOT XML, so the metadata index cannot answer questions about ' +
      'them and their exact members are worth writing down.',
    rules: [
      'infolog is a global instance of the AOT class Info. Write to it with the unqualified info()/warning()/error()/checkFailed() functions — and pass a LABEL, not a string: xppbp raises BPErrorLabelIsText for a literal in any of them, and in setPrefix and Box::yesNo too',
      'infolog.line() is OBSOLETE and the compiler says so: "On the Info class or the infolog global variable, the line method is obsolete. For better performance, use the infologLine method on the Global class." Call infologLine() instead',
      'infolog.clear(n) drops everything after line n — the shipped way to discard messages a validation produced while probing; infolog.copy(from, to) reads a range back. Both are on Info. infolog.num() is NOT: it is inherited from the kernel base xInfo, so get_object_info answers "not found on Info nor any class it extends" even though the call compiles. Same trap as xSession/xGlobal — the tools cannot confirm a kernel member, and that is not evidence against it',
      'setPrefix()/getPrefix() are PREDEFINED functions, not members of Info or statics on Global — looking them up on either answers "not found". Call them unqualified; the prefix nests, so a method called inside a prefixed block inherits it',
      'Box::yesNo(text, DialogButton::No) asks a question and returns a DialogButton; Box::confirm, Box::okCancel, Box::info, Box::warning, Box::stop are the rest. A Box BLOCKS a batch job forever — guard any Box behind isRunningOnBatch()',
      'Debug::assert(condition) is a development-time check (it does nothing in a normal AOS run); Debug::printDebug writes to the debugger output. Neither is a substitute for throwing',
      'SysOperationProgress::newGeneral(animation, caption, total) creates a progress bar; setText(), setTotal() and incCount() come from its base SysOperationProgressBase — note the first argument of newGeneral is a str, not an int',
      'Session and user identity: curUserId() for the current user id, xUserInfo::find()/findBySid() for the record, xSession/xGlobal/xApplication for session state. xSession, xGlobal, xApplication and xInfo are KERNEL classes with no AOT XML, so no metadata lookup will find them — that is expected, not a broken index',
      'classFactory (a global instance of ClassFactory) is the extension point behind formRunClass()/queryRunClass(); code that must swap an implementation goes through SysExtension instead',
    ],
    related: ['error-handling', 'telemetry', 'sysoperation', 'global-class-statics'],
  },

  // ── Language-reference semantics (Learn X++ language reference, refreshed 2026-12) ──
  // Each rule names the Learn page it comes from (dev-ref/xpp-data/<page> or
  // dev-ref/<page>, extensibility/<page>). Where a probe on a UDE answered
  // differently from the page, the rule says both and which one to code against.
  {
    id: 'delete-rules',
    title: 'Delete rules of a table: OnDelete of a relation, or a delete action',
    keywords: ['delete action', 'delete actions', 'deleteaction', 'ondelete', 'on delete', 'cascade', 'cascade delete',
               'restricted', 'cascaderestricted', 'delete rule', 'delete lines with header'],
    summary:
      'What happens to related records when a record is deleted is declared in metadata, in one of two ways: ' +
      'OnDelete on the relation of the CHILD table, or a delete action on the PARENT table. Use one of them, never both.',
    rules: [
      'OnDelete on the relation of the child table: None (the default), Restricted (the parent cannot be deleted while children exist), Cascade (children are deleted too), CascadeRestricted. Shipped tables use Cascade and Restricted',
      'A delete action stands on the parent table (<DeleteActions>) and names the child table; most shipped ones name no relation',
      'Both for one relation do not build: xppc reports "The delete action is specified in both the DeleAction node, and the OnDelete property of the relation". A delete action may name a relation only when its OnDelete is None',
      'Lines of a header: the relation line → header with OnDelete Cascade. Reference to master data (CustTable, InventTable): Restricted',
      'A relation without OnDelete and without a delete action is what xppbp reports as BPCheckMissingDeleteActions',
      'Set it with d365fo_file: relations[].onDelete on create (default Restricted), relationOnDelete on add-relation, also for a relation that exists; or add-delete-action on the parent table',
      'skipDeleteActions(true) before delete_from leaves delete actions out. A delete action turns delete_from into row by row (see set-based-fallback)',
    ],
    related: ['set-based-fallback'],
    // Checked again in the 18,957 shipped tables: 1,496 relations with Cascade, 953 with Restricted,
    // 18 with CascadeRestricted; 2,608 of 2,884 delete actions name no relation.
    sources: [
      { kind: 'code', path: 'src/tools/xml/tableBpDefaults.ts' },
      { kind: 'code', path: 'tests/tools/deleteActionRelation.test.ts' },
    ],
  },
  {
    id: 'set-based-fallback',
    title: 'When insert_recordset / update_recordset / delete_from fall back to row by row (the Learn table)',
    keywords: ['set-based fallback', 'row by row', 'record by record', 'record-by-record', 'fallback',
               'downgrade', 'insert_recordset', 'update_recordset', 'delete_from', 'recordinsertlist',
               'recordsortedlist', 'skipdatamethods', 'skipdatabaselog', 'skipevents', 'skipdeleteactions',
               'database log', 'alerts', 'delete actions', 'validtimestatefieldtype', 'non-sql table'],
    summary:
      'A set-based statement is one SQL statement only while nothing on the table needs per-row X++. ' +
      'Learn (xpp-data-perf, "Conversion of operations from set-based to record-by-record") lists the ' +
      'situations that turn it into a hidden while-select loop, per statement, and which skip* flag ' +
      'can prevent each. Once a statement has fallen back, every skip* flag is ignored.',
    rules: [
      'Fallback table (Learn xpp-data-perf). Columns: delete_from | update_recordset | insert_recordset | RecordInsertList and RecordSortedList | flag that prevents it',
      'Non-SQL table (InMemory temporary table): Yes | Yes | Yes | Yes | none, cannot be overridden',
      'Delete actions on the table: Yes | No | No | No | skipDeleteActions',
      'Database log enabled for the table: Yes | Yes | Yes | No | skipDatabaseLog',
      'insert / update / delete method overridden on the table: Yes | Yes | Yes | Yes | skipDataMethods',
      'Alerts set up for the table: Yes | Yes | Yes | No | skipEvents',
      'ValidTimeStateFieldType other than None (date-effective table): Yes | Yes | Yes | Yes | none, cannot be overridden',
      'The skip* flag only prevents the fallback when it is set BEFORE the statement and no other row of the table applies. Learn: "If the previously mentioned SQL operations downgrade to record-by-record operations, all the skip* settings are ignored" — so on a date-effective or InMemory table, skipDataMethods(true) does NOT stop the overridden insert/update/delete from running',
      'Learn xpp-update and xpp-delete say the same for the single statements: an overridden update() turns update_recordset into a loop that updates one row at a time, and an overridden delete() makes delete_from call delete() once per row. That loop is also why the statement still works on temporary and whole-table-cached tables',
      'A fallback is not an error and nothing reports it. Before relying on set-based speed on a table you do not own, check the table for the six situations above and for overridden aosValidate* methods (skipAosValidation) (including the database log and alerts configuration in the target environment, which code review cannot see)',
      'Read this with set-based (when to use each statement and what skipDataMethods versus skipEvents switches off) and temp-tables (why InMemory tables always fall back)',
    ],
    related: ['set-based', 'temp-tables', 'date-effective', 'data-access-semantics'],
    sources: [
      { kind: 'learn', url: 'https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-data/xpp-data-perf' },
      { kind: 'learn', url: 'https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-data/xpp-update' },
      { kind: 'learn', url: 'https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-data/xpp-delete' },
      { kind: 'learn', url: 'https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-data/xpp-insert' },
    ],
  },
  {
    id: 'data-access-semantics',
    title: 'Data-access semantics the compiler does not check: outer join defaults, do* methods, duplicate keys, tts scope, SQL timeouts',
    keywords: ['outer join', 'outer join where', 'on clause', 'default values', 'doinsert', 'doupdate',
               'dodelete', 'bypass', 'duplicatekeyexception', 'duplicate key', 'insert_recordset exception',
               'ttslevel', 'ttslevel check', 'forupdate check', 'forupdate', 'ttsabort', 'rollback',
               'timeout', 'sql timeout', 'statement timeout', 'querytimeout', '30 minutes', '3 hours'],
    summary:
      'Rules from the Learn data-access pages (xpp-select-statement, xpp-insert, xpp-update, xpp-delete, ' +
      'xpp-transaction, xpp-data-home-page, xpp-exceptions) that change what a correct-looking statement ' +
      'does at run time: how the where of an outer join filters, what doInsert really skips, which ' +
      'exceptions a transaction can catch, and how long a statement may run.',
    rules: [
      'OUTER JOIN: the where clause of the outer-joined buffer acts like a SQL ON condition, not a filter on the result. A parent row with no matching child, or whose child fails that where, is STILL returned, and the child buffer holds default values: 0 for numbers, an empty string for strings, a zero RecId. X++ has no null, so never test the child for null (Learn xpp-select-statement, "outer keyword": its example puts Quantity == 66 in the outer join where and still returns order 2 with Quantity 0)',
      'To drop parents whose child does not match, test the child after the fetch (child.RecId != 0), or use a plain join or exists join. To keep only parents WITHOUT a child, use notexists join, not outer join plus a test',
      'doInsert / doUpdate / doDelete skip ALL table logic: the overridden insert()/update()/delete(), every Chain of Command wrapper on them, AND the data events (onInserting/onInserted, onUpdating/onUpdated, onDeleting/onDeleted). Learn (xpp-insert, xpp-update) calls them bad practice and says not to use them. They write the system fields (RecId and the rest) and nothing else, so an extension that validates or audits in a CoC wrapper or a data-event handler never sees the row',
      'DuplicateKeyException: a duplicate key from a single insert() inside a transaction CAN be caught there, with catch (the DuplicateKeyException value of the Exception enum) named explicitly — a catch-all does not catch it inside tts. A duplicate key raised by a SET-BASED statement such as insert_recordset can NOT be caught in the transaction (Learn xpp-insert, "Handling DuplicateKeyException exceptions"; xpp-exceptions, "Exceptions inside transactions")',
      'ttsLevel check: a record selected with a pessimistic lock (pessimisticLock, or a table with OccEnabled=No) can be updated or deleted only in the SAME transaction scope that selected it; otherwise update() throws at run time ("Cannot call NEXT, update(), or delete() on buffer where data is selected or inserted in another transaction scope") although both blocks are balanced (Learn xpp-transaction, "Example of code that the ttsLevel check rejects"). Under optimistic concurrency, the default, it does not fail: a record selected forUpdate before the transaction, or in an earlier one, was updated without an error (SysTest probe on a shipped table; the same two shapes with pessimisticLock both threw). What guards it there is the UpdateConflict when somebody changed the row in between, so still select inside the transaction that writes',
      'forUpdate check: update()/delete() on a buffer that was not selected forUpdate (or with selectForUpdate(true)) is rejected — the select and the write belong in the same transaction',
      'ttsAbort rolls back the WHOLE transaction, every nesting level, not only the innermost ttsbegin block (Learn xpp-transaction). A throw does the same automatically, which is why Learn prefers exception handling over an explicit ttsAbort',
      'SQL statement timeout: every statement has one, set by the session type — 30 minutes in an interactive session, 3 hours in non-interactive sessions (batch, services, OData). On expiry the kernel throws the Timeout value of the Exception enum with the message "A time-out occurred in the database while the query was executing." (Learn xpp-data-home-page, "SQL statement timeout"). Override it per buffer with the queryTimeout API (Common.queryTimeout) only after fixing the query or the blocking',
      'Catching the Timeout: xpp-data-home-page says X++ can handle it and retry. xpp-exceptions narrows that: it cannot be caught INSIDE a transaction, so the catch and the retry belong outside the outermost ttsbegin, with a retry counter like any other retry (see error-handling)',
    ],
    examples: [
      {
        label: 'Outer join: the child where does not remove the parent',
        code: `MyOrder     myOrder;
MyOrderLine myOrderLine;

while select myOrder
    outer join myOrderLine
    where myOrderLine.OrderId  == myOrder.OrderId
       && myOrderLine.Quantity == 66
{
    // Every order is returned. Orders without a line of quantity 66 come back
    // with myOrderLine.RecId == 0 and myOrderLine.Quantity == 0, never null.
    if (myOrderLine.RecId)
    {
        info(strFmt("%1 %2", myOrder.OrderId, myOrderLine.Quantity));
    }
}`,
      },
      {
        label: 'ttsLevel check: select and update in the same transaction',
        code: `MyTable myTable;

// WRONG: selected in one transaction, updated in another — rejected at run time
ttsbegin;
select pessimisticlock myTable where myTable.MyKey == 'A';
ttscommit;

ttsbegin;
myTable.MyField = 'x';
myTable.update();   // fails the ttsLevel check
ttscommit;

// RIGHT: select and write in one transaction
ttsbegin;
select forupdate myTable where myTable.MyKey == 'A';
myTable.MyField = 'x';
myTable.update();
ttscommit;`,
      },
    ],
    related: ['select-statement', 'query-patterns', 'transactions', 'error-handling', 'set-based-fallback'],
    sources: [
      { kind: 'learn', url: 'https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-data/xpp-select-statement' },
      { kind: 'learn', url: 'https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-data/xpp-insert' },
      { kind: 'learn', url: 'https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-data/xpp-update' },
      { kind: 'learn', url: 'https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-data/xpp-delete' },
      { kind: 'learn', url: 'https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-data/xpp-transaction' },
    ],
  },
  {
    id: 'extension-runtime-semantics',
    title: 'What CoC and event handlers do at run time: form-nested limits, call order, Hookable, protected internal, extension constructors',
    keywords: ['coc order', 'wrapper order', 'chain of command order', 'execution order', 'handler order',
               'subscribesto order', 'delegate order', 'form nested', 'form data source coc', 'form control coc',
               'formdatasourcestr', 'formdatafieldstr', 'formcontrolstr', 'hookable', 'hookable true',
               'hookable false', 'wrappable', 'protected internal', 'extension constructor',
               'extension class new', 'never runs', 'compiles but'],
    summary:
      'Extension rules from Learn (method-wrapping-coc, xpp-events, extensibility-attributes) that the ' +
      'compiler does not enforce. Two of them compile cleanly and then do nothing or do it in an ' +
      'unexpected order: CoC on a custom method of a form data source or control, and code that ' +
      'depends on which wrapper or handler runs first.',
    rules: [
      'FORM-NESTED CoC: on a form data source, data field or control you can wrap only the methods the KERNEL type defines (init, validateWrite, active, validate, clicked, modified, …). A CoC wrapper on a method that the form itself adds to the data source or control in X++ COMPILES and is NEVER invoked at run time (Learn method-wrapping-coc, "Methods on types nested within forms can be wrapped in Platform update 16 and later": "the code compiles, but the extension methods aren\'t invoked at runtime"). Learn extensible-forms says the same for form data source methods. From the extension you may CALL such a method if it is public or protected, just not wrap it',
      'To change what a custom form-nested method does, wrap the kernel method that calls it, wrap a root-level method of the form, or move the logic into a class the form calls and wrap that',
      'CoC WRAPPER ORDER is not guaranteed: when several extensions wrap one method, the runtime picks the next wrapper in the chain in no defined order ("the system randomly runs one of these methods", Learn method-wrapping-coc). Learn xpp-events: "The execution order of independent wrappers isn\'t guaranteed". Never write a wrapper that relies on running before or after another model\'s wrapper',
      'Attribute-bound HANDLERS (SubscribesTo on a delegate, PreHandlerFor/PostHandlerFor, data-event handlers) have no defined order either: "Because the binding between the publisher and subscribers is done through attributes, you can\'t specify the sequence in which subscribers are called" (Learn xpp-events)',
      'Handlers added at run time with += eventhandler(...) DO have an order: the delegate calls them in the order they were added, one after the other (Learn xpp-events, "Call a delegate"). When order matters, own the subscription in code rather than relying on attributes',
      'Hookable is ASYMMETRIC. Hookable(false) on a public method blocks pre/post handlers AND Chain of Command. Hookable(true) only opts a private or protected method IN to pre/post handlers — it does not make anything wrappable (Learn method-wrapping-coc, "The Hookable attribute": "Hookable(true) only applies to pre- and post-handlers and doesn\'t influence chain of command wrapping")',
      'Default extensibility by access modifier (Learn extensibility-attributes): private — not hookable, not wrappable. protected — wrappable unless final, not hookable unless Hookable(true). public — hookable and wrappable unless final. internal — neither, signature may change. protected internal — wrappable from Platform update 25, not hookable, accessible from the class, derived classes and classes in the same model',
      'Wrappable(false) opts a public or protected method out of CoC; Wrappable(true) opts a FINAL method in. Private methods can never be opted in. Replaceable needs the method to be wrappable and lets the wrapper skip next',
      'A new() on an extension class is the constructor of the EXTENSION class itself, not a hook on the augmented class constructor — constructors cannot be wrapped. It must be public and take no arguments (Learn method-wrapping-coc, "Extensions of constructors"). Initialise extension state there, never expect it to receive the augmented object\'s constructor arguments',
    ],
    related: ['coc', 'coc-authoring', 'event-handlers', 'form-event-handlers', 'xpp-class-rules'],
    sources: [
      { kind: 'learn', url: 'https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/extensibility/method-wrapping-coc' },
      { kind: 'learn', url: 'https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-events' },
      { kind: 'learn', url: 'https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/extensibility/extensibility-attributes' },
    ],
  },
  {
    id: 'static-state-scope',
    title: 'Static fields and the static constructor (TypeNew) are per user session, not per AOS',
    keywords: ['static field', 'static fields', 'static state', 'static constructor', 'typenew',
               'singleton', 'per session', 'session scope', 'static class', 'aos cache', 'global cache',
               'sysglobalobjectcache'],
    summary:
      'X++ static fields and the static constructor are scoped to the USER SESSION (Learn ' +
      'xpp-static-classes, xpp-data-composite). They are not shared between users, batch tasks or ' +
      'AOS instances, so a static field is neither a cross-user cache nor a global lock.',
    rules: [
      'Static state is scoped to the user\'s session: "Two sessions don\'t share the values of static fields" (Learn xpp-static-classes, "Static fields")',
      'static void TypeNew() is the static constructor. The compiler guarantees it runs exactly once per session, before the first static or instance call on the class. It takes no parameters and is never called explicitly (Learn xpp-static-classes, "Static constructors")',
      'A singleton built on a static field and TypeNew is a singleton PER SESSION. Every user, every batch task and every OData or service session builds its own instance',
      'For a value shared by all sessions on an AOS use SysGlobalObjectCache (with its scope and key), or a table with caching — see the caching topic. For data that must be consistent across AOS instances, use the database',
      'Mark a class static (static class MyHelper) when it only has static members. Learn xpp-static-classes says it cannot be instantiated, but new MyHelper() compiles and returns an object (run on xppc 7.0.8358.21), so do not rely on static to block it',
    ],
    related: ['caching', 'xpp-class-rules', 'feature-management'],
    sources: [
      { kind: 'learn', url: 'https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-static-classes' },
    ],
  },
  {
    id: 'type-conversion-traps',
    title: 'Silent conversions and 1-based indexes: real to int, str N, str2Guid, as between tables, arrays, .NET generics',
    keywords: ['real to int', 'implicit conversion', 'precision warning', 'truncate', 'truncation',
               'str length', 'str 20', 'string size', 'str2guid', 'guid format', 'empty guid', 'as operator',
               'as table', 'is operator', 'downcast', 'array index', 'array zero', 'index 0', 'one-based',
               '1-based', 'zero-based', '.net array', 'generic', 'generics', 'list<real>', 'system.decimal',
               'conpeek 0'],
    summary:
      'Conversions and indexes that compile and then lose data quietly. Each rule names the Learn ' +
      'page (xpp-data-primitive, xpp-data-composite, xpp-operators, xpp-variables-data-types) and, ' +
      'where a UDE probe (xppc 7.0.8358.21, platform 10.0.2919.42) was run, what it ' +
      'answered.',
    rules: [
      'real → int: Learn xpp-data-primitive says a real "is automatically converted" to int. xppc accepts the assignment with a precision WARNING, not an error, and the fraction is cut off at run time (xppc- and runtime-verified). Convert explicitly with real2int, round or decRound so the intent is visible and the warning goes away',
      'str N: a declared length truncates every assignment to that length without a run-time error — str 20 s = 25 characters keeps the first 20 (Learn xpp-data-primitive, "String truncation"). The compiler may report a possible loss of data, but nothing stops it at run time. EDT string sizes on table fields truncate the same way. Use subStr when truncation is intended',
      'str2Guid: Learn xpp-data-primitive defines a valid GUID string as 32 hex digits with dashes at 8-4-4-4-12, braces optional. A string with the dashes in other places does not raise an error: str2Guid returned the EMPTY GUID (all zeros) in the runtime probe. Test the result (an empty GUID is false) before using it as a key',
      'as between two TABLE types: Learn xpp-operators says an invalid downcast among tables leaves "an unusable non-null entity" that stops the program when dereferenced, while the general rule (xpp-variables-data-types, as keyword) is that as returns null. The table sentence is wrong: the runtime probe returned null. Still test with is first, then cast with as: a table buffer also tests as null when its RecId is 0, so a null check alone does not prove that the cast failed',
      'X++ arrays are 1-based. Index [0] is not an element: assigning a value to arr[0] RESETS EVERY ELEMENT of the array to its default value (Learn xpp-data-composite, "Array"). Containers are 1-based too, and conPeek(c, 0) returns an empty value without an error (runtime-verified, see xpp-collections). .NET arrays created with new System.String[5]() are 0-based (Learn xpp-variables-data-types, ".NET arrays") — the index base changes at the interop boundary',
      'Assigning one X++ array to another copies the REFERENCE, not the values (Learn xpp-data-composite)',
      '.NET generics: X++ can declare and instantiate closed .NET generic types such as System.Collections.Generic.List<int> or Dictionary<str, int> (Learn xpp-variables-data-types, ".NET types"), but it cannot declare its own generic classes or methods, cannot call generic .NET METHODS and cannot derive an X++ class from a generic .NET class. The compiler does not check generic type arguments on method calls, so a wrong value fails at run time with a conversion exception',
      'List<real>: Learn (as of March 2026) says real cannot be a generic type argument and to use System.Decimal. The runtime probe ran a List<real> without error. Prefer System.Decimal in new code — it is what real is underneath (Learn xpp-data-primitive) and it is what Learn supports',
      'To assign a generic collection to a generic interface variable, assign it to a CLRObject variable first (Learn xpp-variables-data-types)',
    ],
    related: ['xpp-data-types', 'operators-precedence', 'xpp-collections', 'dotnet-interop', 'class-inheritance'],
    sources: [
      { kind: 'learn', url: 'https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-data-primitive' },
      { kind: 'xppc', version: '7.0.8358.21', date: '2026-12-12', note: 'real to int is a precision warning, not an error' },
      { kind: 'runtime', platform: '10.0.2919.42', date: '2026-12-12', note: 'str2Guid with misplaced dashes, empty-buffer and List<real> probes' },
    ],
  },

  // ── Form XML element order ───────────────────────────────────────────────
  {
    id: 'form-element-order',
    title: 'AxForm XML: element order within controls',
    keywords: [
      'form', 'axform', 'form xml', 'element order', 'metadata deserializer',
      'axformgroupcontrol', 'axformgridcontrol', 'axformactionpanecontrol',
      'axformtabcontrol', 'axformbuttongroup', 'axformcommandbutton',
      'controls', 'datasource', 'caption', 'style', 'type', 'heightmode',
      'allowedit', 'columnsmode', 'formcontrolextension', 'simplelistdetails',
    ],
    summary:
      'AOT metadata XML is ORDER-SENSITIVE inside form controls. The metadata deserializer ' +
      'silently DROPS any child element that arrives out of the canonical sequence — the ' +
      'file keeps the text, the platform never sees it, and there is no error. The correct ' +
      'order per control type is mined from 309 668 shipped controls; d365fo_file auto-fixes ' +
      'order before writing, so callers writing via the tool are protected. Callers handing ' +
      'raw xmlContent must follow the canonical order.',
    rules: [
      'The metadata deserializer drops an out-of-order element silently — the file appears correct but the platform ignores the property or the child control. Use d365fo_file(action="create") which auto-fixes order before writing',
      'AxFormGroupControl canonical highlights: <Name> → <AutoDeclaration> → <HeightMode> → <Type> → <FormControlExtension> → <Controls> → then <Caption>, <ColumnsMode>, <DataGroup>, <DataSource>, <Style> AFTER </Controls>',
      'AxFormGridControl: <AllowEdit> BEFORE <Type>; pattern is <Name> → <AllowEdit> → <AutoDeclaration> → … → <Type> → <FormControlExtension> → <Controls> → then <DataGroup>, <DataSource>, <Style> after </Controls> (a grid has no <Caption>)',
      'AxFormActionPaneControl: <FormControlExtension> and <Controls> come first; <Caption>, <ColumnsMode>, <DataSource>, <Style> all come AFTER </Controls>',
      'AxFormTabControl (strip ActionPane inside a TabPage): <Style>Strip</Style> belongs AFTER </Controls>, not before <FormControlExtension>',
      'AxFormButtonGroupControl: <DataSource> goes on the BUTTON GROUP, not on individual AxFormCommandButtonControl children — the platform ignores DataSource on a CommandButton',
      '<Command>DeleteRecord</Command> is the standard command for a form record-delete button',
      'The full canonical order per control type is mined from 309 668 shipped controls and enforced by d365fo_file — no need to memorise it; d365fo_file auto-fixes order on every form write',
    ],
    related: ['form-patterns', 'form-parent-child'],
    sources: [
      { kind: 'code', path: 'src/validation/formControlElementOrder.ts' },
      { kind: 'runtime', platform: '10.0.2919.42', date: '2026-12-21', note: 'verified against InventPosting (shipped) for ButtonGroup/DataSource placement' },
    ],
  },

  // ── Form parent-child (header/lines) wiring ──────────────────────────────
  {
    id: 'form-parent-child',
    title: 'AxForm: parent-child (header/lines) datasource wiring',
    keywords: [
      'form', 'axform', 'joinsource', 'parent child', 'header lines',
      'fk', 'foreign key', 'linktype', 'delayed', 'table relation',
      'simplelistdetails', 'child datasource', 'join',
    ],
    summary:
      'A D365FO form with a parent and a child datasource (e.g. header/lines) is wired by ' +
      'placing <JoinSource> directly on the child AxFormDataSource (9,090 shipped datasources do). ' +
      '<LinkType> sits next to it and defaults to Delayed, which the serializer leaves out (3,139 of ' +
      'those carry no LinkType element). A table relation on the child table provides the field ' +
      'mapping. <DataSourceLinks> is unrelated: it holds list-page dynamic links ' +
      '(AxFormDataSourceRootLink), not header/lines wiring.',
    rules: [
      'Parent-child wiring needs <JoinSource>ParentDatasourceName</JoinSource> directly on the child AxFormDataSource, a sibling of <Name> and <Table>, not nested inside DataSourceLinks. <LinkType> is optional: leave it out for the default Delayed',
      '<JoinSource> names the parent form datasource (not the table). It drives the SQL join so the child grid shows only the rows that belong to the selected parent record',
      'LinkType Delayed (the default, never written) is the header/lines link: the child refreshes when the parent row changes. The other values are Active, Passive, InnerJoin, OuterJoin, ExistJoin and NotExistJoin; the joins make the child part of the parent query instead of a separate grid',
      'A Normal table relation on the child table (or its extension) must map the child FK field to the parent PK field. Without this, JoinSource has no field-level mapping to use and the join is on RecId only',
      '<DataSourceLinks> (and AxFormDataSourceRootLink inside it) is for list-page dynamic link configuration — it is NOT part of header/lines wiring and must NOT be added for that purpose',
      'SimpleListDetails with two datasources: use the header table as the primary datasource. The child (lines) datasource is added as a second datasource with JoinSource (LinkType left at its default Delayed)',
    ],
    examples: [
      {
        label: 'Child datasource with JoinSource; LinkType left out = Delayed (shipped pattern)',
        code: `<AxFormDataSource xmlns="">
  <Name>MyLinesTable</Name>
  <Table>MyLinesTable</Table>
  <JoinSource>MyHeaderTable</JoinSource>
</AxFormDataSource>`,
      },
    ],
    related: ['form-element-order', 'form-patterns'],
    sources: [
      { kind: 'runtime', platform: '10.0', date: '2026-12-22', note: '9,090 shipped AxFormDataSource elements carry JoinSource directly on the datasource, 3,139 of them without a LinkType element (Delayed, the default); none wire header/lines via DataSourceLinks' },
    ],
  },

  // ── SimpleListDetails sub-pattern notes ──────────────────────────────────
  {
    id: 'simplelistdetails-authoring',
    title: 'SimpleListDetails form: authoring guide and known gotchas',
    keywords: [
      'simplelistdetails', 'simple list details', 'detailsheader', 'details header',
      'sidepanel', 'navigationlist', 'sub-pattern', 'fieldsfieldgroups',
      'tabularfields', 'toolbarandfields', 'strip', 'actionpane', 'buttongroup',
      'new delete', 'deletebuttongroup', 'addbuttongroup',
    ],
    summary:
      'SimpleListDetails (Style="SimpleListDetails") is the standard pattern for entities ' +
      'of medium complexity. Building it from scratch requires specific XML structure that ' +
      'differs from the pattern validator\'s structural description in several non-obvious ways.',
    rules: [
      'The left navigation panel (SidePanel group) must contain a Grid bound to the main datasource. The Grid\'s DataSource goes AFTER </Controls> per canonical element order',
      'DetailsHeader group: the sub-pattern for this container is one of FieldsFieldGroups, TabularFields, or ToolbarAndFields — NOT "SimpleListDetails_DetailsHeader", which does NOT exist as a valid platform sub-pattern and breaks the build if applied. Apply the sub-pattern in Visual Studio after creating the form; the MCP tool cannot set it',
      'Standard (non-strip) top-level ActionPane: do NOT add New or DeleteRecord CommandButtons here — the framework provides them automatically for the main datasource. Adding them triggers BPUpgradeMetadataActionPaneRedundantButton',
      'Strip ActionPane inside a tab page (for a child datasource): add a ButtonGroup with <Command>New</Command> and <Command>DeleteRecord</Command> buttons, and put <DataSource>ChildDatasourceName</DataSource> on the BUTTON GROUP (not on each button). Style=Strip goes AFTER </Controls>',
      '<Command>DeleteRecord</Command> is the standard command for a record-delete button on a strip ActionPane',
      'Two datasources: apply the parent-child wiring rules (see form-parent-child): table relation + JoinSource directly on the child datasource',
    ],
    related: ['form-parent-child', 'form-element-order', 'form-patterns'],
    sources: [
      { kind: 'runtime', platform: '10.0.2919.42', date: '2026-12-21', note: 'verified in-field: SimpleListDetails_DetailsHeader breaks build; ButtonGroup DataSource confirmed from InventPosting shipped metadata' },
      { kind: 'code', path: 'src/knowledge/formPatterns/catalog/topLevel/simpleListDetails.ts' },
    ],
  },
  {
    id: 'computed-columns',
    title: 'Computed Columns & Virtual Fields (SysComputedColumn, views and data entities)',
    keywords: ['computed column', 'computed field', 'computed columns', 'syscomputedcolumn', 'viewmethod', 'view method',
               'computedfieldmethod', 'virtual field', 'unmapped field', 'iscomputedfield', 'returnfield', 'returnliteral',
               'view computed'],
    summary:
      'A computed column is a static X++ method that returns a piece of T-SQL for one column of a view or a data entity. ' +
      'SysComputedColumn builds the text. The method runs at database synchronization, not when the row is read.',
    rules: [
      'The method: private static str myColumn() on the view or entity, no parameters. It returns SQL text, built with SysComputedColumn — returnField 3,848 calls in 998 shipped files, returnLiteral 3,793, `if` 1,863, comparisonField 1,758, equalExpression 1,710',
      'It runs ONCE, when the view is created at synchronization. Nothing from the session belongs in it: the current user, the company, a parameter record or today() would be frozen into the view until the next sync. For the current date use SysComputedColumn::getCurrentDate() / getCurrentUtcDate(), which are SQL expressions',
      'returnField(viewOrEntityName, dataSourceName, fieldName) is the column to return; comparisonField(…) with the same arguments is that column inside a comparison. Pass tableStr(MyView), identifierStr(DataSourceName) and fieldStr(MyTable, MyField): the data source is the NAME in the query, not the table',
      'returnLiteral(value) is a constant to return; comparisonLiteral(value) is a constant to compare with. An enum value goes in as it is: comparisonLiteral(SalesStatus::Invoiced)',
      'Conditions: if(condition, then, else) with equalExpression, notEqualExpression, isNullExpression, isNotNullExpression, compareExpressions(left, \'>\', right), and2 / or2 for two conditions. More branches: switch(control, Map of comparison → result, default). Arithmetic: add, subtract, multiply, divide, abs, negative; aggregates: sum, count, min, max; dates: getDateDiff, getDateAdd; types: cast(expression, \'NVARCHAR(20)\')',
      'A field of an OUTER-joined data source is NULL for a row without a match, and X++ does not expect NULL: wrap it in if(isNullExpression(field), returnLiteral(\'\'), field)',
      'In a view, the field is AxViewFieldComputedString / …Real / …Int64 / … with <ViewMethod>myColumn</ViewMethod>. In an entity it is AxDataEntityViewUnmappedFieldString / …Real / … with <ComputedFieldMethod>myColumn</ComputedFieldMethod>',
      'IsComputedField on an unmapped entity field defaults to Yes (computed). No makes it a VIRTUAL field: X++ fills it in postLoad() and reads it in mapEntityToDataSource(). A virtual field cannot be filtered or sorted by and costs a call per row, so use a computed column wherever SQL can express the value',
      'A computed column is read-only. For a value users can also write, use a virtual field',
      'If the method throws during synchronization the column becomes NULL and the sync log has a warning: when a column is always empty, read the log first',
      'Configuration keys are not checked for you: when the source field can be switched off, test isConfigurationkeyEnabled(configurationKeyNum(…)) in the method and return a literal',
      'A display method cannot be used in an entity or a view, so this is its replacement there',
    ],
    examples: [
      {
        label: 'Amount in a view, zero for a missing outer-joined row',
        code: `// On the view MyInvoiceView; its query has the data source CustInvoiceTrans, outer joined
private static str lineAmount()
{
    str amount = SysComputedColumn::comparisonField(
        tableStr(MyInvoiceView), identifierStr(CustInvoiceTrans), fieldStr(CustInvoiceTrans, LineAmountMST));

    return SysComputedColumn::if(
        SysComputedColumn::isNullExpression(amount),
        SysComputedColumn::returnLiteral(0),
        amount);
}`,
      },
      {
        label: 'Yes/No column from an enum comparison',
        code: `private static str isInvoiced()
{
    return SysComputedColumn::if(
        SysComputedColumn::equalExpression(
            SysComputedColumn::comparisonField(
                tableStr(MySalesOrderEntity), identifierStr(SalesTable), fieldStr(SalesTable, SalesStatus)),
            SysComputedColumn::comparisonLiteral(SalesStatus::Invoiced)),
        SysComputedColumn::returnLiteral(NoYes::Yes),
        SysComputedColumn::returnLiteral(NoYes::No));
}`,
      },
    ],
    related: ['data-entity-methods', 'display-edit-methods', 'data-entities', 'query-object-model'],
    sources: [
      { kind: 'learn', url: 'https://learn.microsoft.com/dynamics365/fin-ops-core/dev-itpro/data-entities/data-entity-computed-columns-virtual-fields', msDate: '2026-12-29' },
      { kind: 'xppc', version: '7.0.7996.33', date: '2026-12-30', note: 'both examples compiled against placeholder views; call counts from the shipped AOT' },
    ],
  },
  {
    id: 'ai-tools-custom-api',
    title: 'AI Tools — X++ Business Logic as a Dataverse Custom API (ICustomAPI)',
    keywords: ['ai tool', 'ai plugin', 'icustomapi', 'customapi', 'custom api', 'aipluginoperation', 'aipluginoperationattribute',
               'customapirequestparameter', 'customapiresponseproperty', 'copilot', 'copilot studio', 'agent action',
               'erp mcp', 'api_invoke_action'],
    summary:
      'An agent or Copilot can call X++ through a class that implements ICustomAPI: the class is the contract and the action, ' +
      'an action menu item with the usual security makes it callable. 47 shipped classes follow the same shape.',
    rules: [
      'The class carries three attributes, in the shipped order: [CustomAPI(\'Name\', \'Description\')], [AIPluginOperationAttribute], [DataContract]; it is final and implements ICustomAPI',
      'The two CustomAPI texts are what the model reads to choose the tool, so say what it does and when to use it. They are plain strings, not labels',
      'An input is a parm method with [CustomAPIRequestParameter(\'description\', isOptional), DataMember(\'name\')]. The second argument is isOptional: false means the caller must send it',
      'An output is a parm method with [CustomAPIResponseProperty(\'description\'), DataMember(\'name\')]; run() fills it',
      'Use primitives: about four of five shipped parameters are str, the rest int, boolean, real and RecId. A list goes in or out as a JSON string, and its description names the properties',
      'public void run(Args _args) does the work. Validate the inputs and throw error("@Label") with a message the agent can act on. The caller chooses nothing for you: a tool that depends on the company takes a legal entity parameter and runs in changecompany',
      'Security is that of the menu item: create an action menu item for the class (Object Type Class), put it in a privilege with Invoke access, and that privilege in a duty and a role. Without it the call is refused',
      'To publish it to Dataverse, synchronize on the page Synchronize Dataverse Custom APIs (feature "(Preview) Custom API Generation"). Learn also describes the manual way: a Custom API bound to the plug-in type Microsoft.Dynamics.Fno.Copilot.Plugins.InvokeFnoCustomAPI',
      'New attributes are not seen until the extension cache is cleared: after a deployment call the SysFlushAOD class or restart the AOS',
      'The Dynamics 365 ERP MCP server finds the same classes with api_find_actions and runs them with api_invoke_action',
      'This is a preview feature on Learn: check the current page before you promise it for production',
    ],
    examples: [
      {
        label: 'Tool with a required input and an output',
        code: `[CustomAPI('Get customer credit limit', 'Returns the credit limit of one customer in a legal entity.')]
[AIPluginOperationAttribute]
[DataContract]
public final class MyCreditLimitCustomAPI implements ICustomAPI
{
    private str  legalEntity;
    private str  customerAccount;
    private real creditLimit;

    [CustomAPIRequestParameter('The legal entity, for example USMF.', false),
     DataMember('legalEntity')]
    public str parmLegalEntity(str _legalEntity = legalEntity)
    {
        legalEntity = _legalEntity;
        return legalEntity;
    }

    [CustomAPIRequestParameter('The customer account number.', false),
     DataMember('customerAccount')]
    public str parmCustomerAccount(str _customerAccount = customerAccount)
    {
        customerAccount = _customerAccount;
        return customerAccount;
    }

    [CustomAPIResponseProperty('The credit limit in the accounting currency.'),
     DataMember('creditLimit')]
    public real parmCreditLimit(real _creditLimit = creditLimit)
    {
        creditLimit = _creditLimit;
        return creditLimit;
    }

    public void run(Args _args)
    {
        changecompany (legalEntity)
        {
            CustTable custTable = CustTable::find(customerAccount);

            if (!custTable)
            {
                throw error("@ContosoExt:CustomerNotFound");
            }

            creditLimit = custTable.CreditMax;
        }
    }
}`,
      },
    ],
    related: ['custom-services', 'power-platform-integration', 'security-privileges-duties'],
    sources: [
      { kind: 'learn', url: 'https://learn.microsoft.com/dynamics365/fin-ops-core/dev-itpro/copilot/copilot-ai-plugins', msDate: '2026-12-29' },
      { kind: 'xppc', version: '7.0.7996.33', date: '2026-12-30', note: 'the example compiled; shape counted over the 47 shipped ICustomAPI classes' },
    ],
  },
  {
    id: 'business-logic-idioms',
    title: 'Standard Helpers in Business Logic (country, caller, selection, worker, units)',
    keywords: ['idiom', 'standard helper', 'country region', 'localization', 'syscountryregioncode', 'islegalentityincountryregion',
               'iso country', 'formdatautil', 'getformdatasource', 'refresh caller', 'multiselectionhelper', 'multi select',
               'marked records', 'wronguseoffunction', 'missingrecord', 'missingparameter', 'current worker', 'hcmworkerlookup',
               'unit conversion', 'ecoresproductunitconverter', 'empty guid', 'emptyguid', 'null date'],
    summary:
      'What shipped business logic calls for the questions that come up in every module. Each helper below is used in ' +
      'hundreds to thousands of shipped files; use it instead of writing your own.',
    rules: [
      'Country-specific code: SysCountryRegionCode::isLegalEntityInCountryRegion([#isoCZ]) with #ISOCountryRegionCodes in the class or method (5,942 calls in 1,982 files). The argument is a CONTAINER, so several countries are one call: [#isoCZ, #isoSK]. For the code itself: SysCountryRegionCode::countryInfo()',
      'For the country of a counterparty instead of the company: SysCountryRegionCode::isPartyInCountryRegion(partyRecId, [..]) or isLocationInCountryRegion(locationRecId, [..])',
      'Refresh the calling form after an action: FormDataUtil::getFormDataSource(_args.record()) returns the FormObjectSet of the record, or null when it does not come from a form (2,546 calls in 1,545 files). Test it, then research(true) — reloads and keeps the position — or reread() + refresh() for the one record',
      'Guard in main(): when _args has no record of the expected table, throw error(Error::wrongUseOfFunction(funcName())) (6,978 calls in 4,224 files). Error::missingRecord(tableStr(…)) and Error::missingParameter(this) are the messages for the two neighbouring cases',
      'Every record the user marked: MultiSelectionHelper::construct(), parmDatasource(formDataSource), then getFirst() and getNext() until the buffer is empty. Without a marked row getFirst() is the active record. createQueryRanges(qbds, fieldStr(…)) puts the selection into a query',
      'The worker of the signed-in user: HcmWorkerLookup::currentWorker() returns the RecId, 0 when the user is not linked to one',
      'Unit conversion of a released product: EcoResProductUnitConverter::convertGivenUnitSymbolsForReleasedProduct(itemId, inventDimId, qty, fromSymbol, toSymbol). It respects product-specific conversions and rounds to the unit\'s decimals by default',
      'Empty values by name: dateNull(), utcDateTimeNull(), emptyGuid() — comparing a GUID with an empty string is not a test for an empty GUID. The "no end" date is maxDate() or DateTimeUtil::maxValue()',
    ],
    examples: [
      {
        label: 'Action class: guard, country check, refresh of the caller',
        code: `public final class MyInvoiceAction
{
    #ISOCountryRegionCodes

    public static void main(Args _args)
    {
        if (!_args || _args.dataset() != tableNum(CustInvoiceJour))
        {
            throw error(Error::wrongUseOfFunction(funcName()));
        }

        CustInvoiceJour custInvoiceJour = _args.record();

        if (SysCountryRegionCode::isLegalEntityInCountryRegion([#isoCZ, #isoSK]))
        {
            MyInvoiceAction::process(custInvoiceJour);
        }

        FormObjectSet callerDataSource = FormDataUtil::getFormDataSource(custInvoiceJour);
        if (callerDataSource)
        {
            callerDataSource.research(true);
        }
    }

    private static void process(CustInvoiceJour _custInvoiceJour)
    {
        // …
    }
}`,
      },
      {
        label: 'All records the user marked',
        code: `public void processSelected(FormDataSource _dataSource)
{
    MultiSelectionHelper selection = MultiSelectionHelper::construct();
    selection.parmDatasource(_dataSource);

    for (CustTable custTable = selection.getFirst(); custTable; custTable = selection.getNext())
    {
        info(custTable.AccountNum);
    }
}`,
      },
    ],
    related: ['args-object', 'global-class-statics', 'form-runtime-api', 'macros'],
    sources: [
      { kind: 'xppc', version: '7.0.7996.33', date: '2026-12-30', note: 'both examples compiled; call counts from a census of 239,368 shipped files' },
    ],
  },
];

// ─── Search Logic ───────────────────────────────────────────────────────────

/** Shorter than this, a word counts only whole: `er` is not in `event-handlers`, nor `set` in `dataset`. */
const MIN_PARTIAL_LENGTH = 4;

/** Is `part` in `text`: anywhere for a long one, as a whole word for a short one? */
function containsPart(text: string, part: string): boolean {
  if (part.length >= MIN_PARTIAL_LENGTH) return text.includes(part);
  return text.split(/[^a-z0-9áčďéěíňóřšťúůýž]+/).includes(part);
}

function scoreEntry(entry: KnowledgeEntry, queryTokens: string[]): number {
  let score = 0;
  const attributes = queryTokens.map(t => t.replace(/attribute$/, '')).filter((t, i) => t !== queryTokens[i] && t.length > 3);
  // The full name of an attribute whose short name is a keyword.
  if (entry.keywords.some(k => attributes.includes(k))) score += 20;
  const titleLower = entry.title.toLowerCase();
  const summaryLower = entry.summary.toLowerCase();

  for (const token of queryTokens) {
    // Exact keyword match (highest weight)
    if (entry.keywords.some(k => k === token)) score += 10;
    // Partial keyword match
    else if (entry.keywords.some(k => containsPart(k, token) || containsPart(token, k))) score += 5;
    // Title match
    if (containsPart(titleLower, token)) score += 3;
    // Summary match
    if (containsPart(summaryLower, token)) score += 1;
    // ID match
    if (entry.id === token) score += 15;
  }

  return score;
}

/**
 * Tokenize a topic query. Splits on whitespace/comma/semicolon/slash, then for
 * every token that itself contains a hyphen or underscore ALSO emits the split
 * sub-words. The original (joined) token is kept so entry-ID matches like
 * `set-based` still hit `entry.id === token`, while hyphenated multi-word
 * queries like `number-sequence` also match word-level keywords/titles (which
 * store the words separated by spaces, e.g. keyword "number sequence").
 */
function tokenize(topic: string): string[] {
  const base = topic
    .toLowerCase()
    .replace(/[^a-z0-9áčďéěíňóřšťúůýž_\-/\s]/g, '')
    .split(/[\s,;/]+/)
    .filter(t => t.length > 1);

  const out = new Set<string>();
  for (const tok of base) {
    out.add(tok);
    if (tok.includes('-') || tok.includes('_')) {
      for (const part of tok.split(/[-_]+/).filter(p => p.length > 1)) {
        out.add(part);
      }
    }
  }
  return [...out];
}

/**
 * Minimum top score for a query to count as a confident match. Below this,
 * only incidental summary-substring overlap landed (no title/keyword/ID hit),
 * so results are surfaced as low-confidence suggestions, not authoritative answers.
 */
const CONFIDENT_SCORE = 3;

/**
 * Query words that read as an API name rather than prose: a digit wedged against
 * letters (enum2str, any2Int, SYS10028), internal camelCase (validateWrite,
 * DictEnum) or an underscore. These carry the intent of a lookup — everything
 * else in "enum2str global function convert enum value to label text" is filler.
 *
 * Case matters here and is lost by tokenize(), so this reads the raw topic.
 */
function distinctiveTokens(topic: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();

  for (const raw of topic.split(/[\s,;/()[\]]+/)) {
    const tok = raw.replace(/[^A-Za-z0-9_]/g, '');
    if (tok.length < 4) continue;
    const identifierLike =
      /[A-Za-z][0-9]|[0-9][A-Za-z]/.test(tok) || /[a-z][A-Z]/.test(tok) || tok.includes('_');
    if (!identifierLike) continue;
    const key = tok.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(tok);
  }

  return out;
}

/**
 * Whether the base documents this token by NAME — as an id, a keyword, or a word
 * in a title or summary. A keyword may be longer than the token ("enum value"
 * covers "value"); the reverse is deliberately not accepted.
 *
 * That asymmetry is the whole point. scoreEntry's partial rule also credits
 * `token.includes(k)`, so `enum2str` scores against the keyword `enum` and the
 * extensible-enum topic comes back looking authoritative — which is how a query
 * about a 1-argument function was answered with a topic whose only conversion
 * example takes 2, and the caller shipped `enum2Str(enumNum(X), v)`. A token
 * that is MORE specific than anything the base knows has not been matched; it
 * has been approximated, and saying so is the difference between a related read
 * and a wrong answer.
 */
function isDocumentedByName(token: string): boolean {
  const t = token.toLowerCase();
  // X++ takes an attribute class with or without its suffix.
  const attribute = t.replace(/attribute$/, '');
  return KNOWLEDGE_BASE.some(entry =>
    entry.id === t ||
    entry.keywords.some(k => k === t || k.includes(t) || k === attribute) ||
    entry.title.toLowerCase().includes(t) ||
    entry.summary.toLowerCase().includes(t));
}

/** Identifier-shaped words in the query that the base does not document by name. */
export function unknownDistinctiveTokens(topic: string): string[] {
  return distinctiveTokens(topic).filter(t => !isDocumentedByName(t));
}

/** Named in the warning before it stops listing and starts counting. */
const MAX_NAMED_UNKNOWN = 3;

/**
 * The "I do not have this" line. Empty when every identifier-shaped word in the
 * query is documented, which is the normal case.
 */
function unknownTokenNotice(topic: string): string {
  const unknown = unknownDistinctiveTokens(topic);
  if (unknown.length === 0) return '';

  const named = unknown.slice(0, MAX_NAMED_UNKNOWN).map(t => `\`${t}\``).join(', ');
  const rest = unknown.length > MAX_NAMED_UNKNOWN ? ` (and ${unknown.length - MAX_NAMED_UNKNOWN} more)` : '';
  const isPlural = unknown.length > 1;

  return (
    `⚠️ ${named}${rest} ${isPlural ? 'are' : 'is'} not documented by name in this knowledge base. ` +
    `The entries below are the closest match to the REST of your query — related reading, not an ` +
    `answer about ${isPlural ? 'those names' : `\`${unknown[0]}\``}. In particular, do NOT infer a ` +
    `signature, an argument count or a property shape from a neighbouring example.`
  );
}

/** Below this share of the best score an entry matched a stray word of the query, not the query. */
const RELEVANT_SHARE = 1 / 3;

/** The whole query is a keyword of several words: that beats matches of its single words. */
const PHRASE_SCORE = 20;

/** Lower case, one space between words, without a plural `s`: "Data contracts" → "data contract". */
function singular(text: string): string {
  return text.toLowerCase().trim().split(/[\s_-]+/).map(w => w.replace(/([^s])s$/, '$1')).join(' ');
}

function searchKnowledge(topic: string): { entries: KnowledgeEntry[]; topScore: number } {
  const tokens = tokenize(topic);

  if (tokens.length === 0) {
    // Return all entries sorted alphabetically
    return {
      entries: [...KNOWLEDGE_BASE].sort((a, b) => a.title.localeCompare(b.title)),
      topScore: 0,
    };
  }

  // An id with a hyphen names one entry, however many others share its words.
  const byId = KNOWLEDGE_BASE.find(e => e.id.includes('-') && e.id === topic.trim().toLowerCase());
  if (byId) return { entries: [byId], topScore: PHRASE_SCORE };

  const phrase = singular(topic);
  const scored = KNOWLEDGE_BASE
    .map(entry => ({ entry, score: scoreEntry(entry, tokens) + (entry.keywords.some(k => singular(k) === phrase) ? PHRASE_SCORE : 0) }))
    .filter((item, _i, all) => item.score > 0 && item.score >= Math.max(...all.map(a => a.score)) * RELEVANT_SHARE)
    .sort((a, b) => b.score - a.score);

  return {
    entries: scored.map(s => s.entry),
    topScore: scored.length > 0 ? scored[0].score : 0,
  };
}

// ─── Formatters ─────────────────────────────────────────────────────────────

/** Characters one answer spends on whole entries; the first is given whatever its length. */
const ANSWER_BUDGET = 14_000;
const MAX_ENTRIES = { concise: 5, detailed: 3 } as const;

function renderConcise(entry: KnowledgeEntry): string {
  const parts = [`## ${entry.title}\n`, `${entry.summary}\n`];
  if (entry.migration) {
    parts.push(`**AX2012:** ${entry.migration.ax2012}`, `**D365FO:** ${entry.migration.d365fo}\n`);
  }
  parts.push('**Rules:**', ...entry.rules.map(rule => `- ${rule}`));
  if (entry.related && entry.related.length > 0) parts.push(`\n_Related: ${entry.related.join(', ')}_`);
  parts.push('');
  return parts.join('\n');
}

function renderDetailed(entry: KnowledgeEntry): string {
  const parts = [`# ${entry.title}\n`, `${entry.summary}\n`];

  if (entry.migration) {
    parts.push('## AX2012 → D365FO Migration\n', '| AX2012 (legacy) | D365FO (correct) |', '|---|---|',
      `| ${entry.migration.ax2012} | ${entry.migration.d365fo} |\n`);
  }

  parts.push('## Rules\n', ...entry.rules.map(rule => `- ${rule}`), '');

  if (entry.examples && entry.examples.length > 0) {
    parts.push('## Code Examples\n');
    for (const ex of entry.examples) parts.push(`### ${ex.label}\n`, '```xpp', ex.code, '```\n');
  }

  if (entry.related && entry.related.length > 0) {
    const relatedTitles = entry.related
      .map(id => KNOWLEDGE_BASE.find(e => e.id === id))
      .filter(Boolean)
      .map(e => `\`${e!.id}\` (${e!.title})`);
    parts.push(`**Related topics:** ${relatedTitles.join(', ')}\n`);
  }

  parts.push('---\n');
  return parts.join('\n');
}

/** Whole entries up to the budget, best first, and the ids of those that matched and are not here. */
function formatEntries(entries: KnowledgeEntry[], format: keyof typeof MAX_ENTRIES, budget: number, given?: Set<string>): string {
  if (entries.length === 0) {
    return '❌ No matching knowledge entries found.\n\nAvailable topics:\n' +
      KNOWLEDGE_BASE.map(e => `- \`${e.id}\`: ${e.title}`).join('\n');
  }

  const render = format === 'detailed' ? renderDetailed : renderConcise;
  const shown: string[] = [];
  const left: string[] = [];
  let used = 0;
  for (const entry of entries) {
    if (given?.has(entry.id)) {
      shown.push(`_${entry.title} (\`${entry.id}\`): given above._\n`);
      continue;
    }
    const text = render(entry);
    if (shown.length > 0 && (left.length > 0 || shown.length >= MAX_ENTRIES[format] || used + text.length > budget)) {
      left.push(entry.id);
      continue;
    }
    shown.push(text);
    given?.add(entry.id);
    used += text.length;
  }
  if (left.length === 0) return shown.join('\n');
  const named = left.slice(0, MAX_NAMED_LEFT).map(id => `\`${id}\``).join(', ');
  const rest = left.length > MAX_NAMED_LEFT ? ` and ${left.length - MAX_NAMED_LEFT} more` : '';
  return `${shown.join('\n')}\n_Also matched, not shown: ${named}${rest}. Ask for one by its id._`;
}

/** Ids of unshown entries named before the rest is only counted. */
const MAX_NAMED_LEFT = 6;

// ─── Tool Handler ───────────────────────────────────────────────────────────

/**
 * `budget`: the characters this answer may take, less than the default when it is one of several
 * topics. `given`: the entries the topics before it were answered with; they are only named again.
 */
export async function xppKnowledgeTool(request: CallToolRequest, budget = ANSWER_BUDGET, given?: Set<string>) {
  try {
    const args = XppKnowledgeArgsSchema.parse(request.params.arguments);
    const { entries, topScore } = searchKnowledge(args.topic);

    // Empty topic → compact table of contents listing ALL entries
    const isListAll = args.topic.trim() === '';
    let formatted: string;
    if (isListAll) {
      formatted =
        '# X++ Knowledge Base — All Topics\n\n' +
        entries.map(e => `- \`${e.id}\`: **${e.title}**`).join('\n') +
        '\n\n_Query a specific topic with `get_knowledge(kind="knowledge")` for rules and code examples._';
    } else {
      formatted = formatEntries(entries, args.format === 'detailed' ? 'detailed' : 'concise', budget, given);

      // Two guards, and they answer different questions. The score one asks
      // whether ANYTHING matched well; the token one asks whether the specific
      // name the caller came for is in here at all — a query can score highly on
      // its filler words while the one word that carried the intent matched
      // nothing. They stack when both apply.
      const notices: string[] = [];

      const unknownNotice = unknownTokenNotice(args.topic);
      if (entries.length > 0 && unknownNotice) notices.push(unknownNotice);

      // Low-confidence guard: when something matched but only weakly (incidental
      // substring overlap, no title/keyword/ID hit), warn so the caller doesn't
      // treat unrelated content as authoritative.
      if (entries.length > 0 && topScore < CONFIDENT_SCORE) {
        notices.push(
          `⚠️ No strong match for "${args.topic}" — showing the closest entries below, which may be ` +
          `unrelated. Browse the full list with \`get_knowledge(kind="knowledge")\` and an empty topic, ` +
          `or refine your query.`,
        );
      }

      if (notices.length > 0) formatted = `${notices.join('\n\n')}\n\n${formatted}`;
    }

    return {
      content: [{ type: 'text', text: formatted }],
    };
  } catch (error) {
    return {
      content: [{
        type: 'text',
        text: `Error in get_knowledge(kind="knowledge"): ${error instanceof Error ? error.message : 'Unknown error'}`,
      }],
      isError: true,
    };
  }
}
