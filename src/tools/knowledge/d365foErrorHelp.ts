/**
 * D365FO Error Help Tool
 * Diagnose X++ compilation errors, BP warnings, and runtime exceptions.
 * Returns a plain-language explanation and corrective action — no DB access needed.
 */

import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { findCompilerMessage, type CompilerMessage } from '../../knowledge/compilerMessages.js';
import { READ_METHOD_OPTIONS } from '../../utils/methodBodyHint.js';

// Schema

const D365foErrorHelpArgsSchema = z.object({
  errorText: z.string().describe(
    'Full error or warning message text — paste from Error List, Output window, or infolog. ' +
    'Examples: "CSUV1 The field … cannot be assigned", "TTS level is not 0", ' +
    '"BPUpgradeCodeToday", "SYS10028 you must call next …"'
  ),
  errorCode: z.string().optional().describe(
    'Optional: error code prefix, e.g. "CSUV1", "SYS10028", "BPError", "BP". ' +
    'Improves matching accuracy.'
  ),
  context: z.string().optional().describe(
    'Optional: the X++ code snippet where the error occurs — helps produce a targeted suggestion.'
  ),
});

// This handler has no schema of its own — it is reached through a unified
// tool. Tool registration (name, description, inputSchema) lives in
// src/server/toolSchemas/, one file per published tool, aggregated by
// toolSchemas/index.ts. It is NOT in mcpServer.ts; that file only spreads
// the aggregated array into the ListTools response.

// Error entry type

interface ErrorEntry {
  /** Match patterns — checked against errorCode and errorText (case-insensitive) */
  patterns: string[];
  title: string;
  explanation: string;
  /** Corrective action(s) */
  fix: string[];
  /** Optional code example showing the correct pattern */
  example?: string;
  /** Language tag for the example fence — defaults to 'xpp' */
  exampleLang?: string;
  /** Related knowledge base topic IDs */
  related?: string[];
}

const ERROR_DB: ErrorEntry[] = [
  // TTS / Transaction errors
  {
    patterns: ['tts level', 'ttsbegin', 'tts is not 0', 'transaction level', 'unbalanced tts'],
    title: 'TTS Level Mismatch',
    explanation:
      'The transaction scope (ttsbegin/ttscommit) is unbalanced. ' +
      'Each ttsbegin must be paired with exactly one ttscommit. The usual cause is a return, break or continue ' +
      'that leaves the block before ttscommit. An exception is not one: it rolls back and sets the level to 0.',
    fix: [
      'Make every path from ttsbegin reach ttscommit: no return, break or continue in between',
      'Put try/catch OUTSIDE the ttsbegin...ttscommit block, NOT inside it',
      'Never call ttsabort() as normal flow — only use it in unrecoverable failure scenarios',
      'Use a boolean success flag: set to true inside tts before ttscommit, check after',
    ],
    example: `// ✅ Correct pattern
try
{
    ttsbegin;
    myTable.update();
    ttscommit;
}
catch (Exception::UpdateConflict)
{
    // tts already rolled back — retry or re-throw
    throw Exception::UpdateConflictNotRecovered;
}`,
    related: ['transactions'],
  },
  {
    patterns: ['updateconflict', 'update conflict', 'occ', 'optimistic concurrency', 'exception::updateconflict'],
    title: 'UpdateConflict (OCC — Optimistic Concurrency Control)',
    explanation:
      'Two transactions tried to update the same record simultaneously. ' +
      'D365FO uses OCC by default — the loser must retry the entire transaction.',
    fix: [
      'Wrap the tts block in a retry loop with a maximum retry count (e.g. 5)',
      'On UpdateConflict: increment retry counter, loop back to ttsbegin',
      'On exceeding max retries: throw Exception::UpdateConflictNotRecovered',
      'For high-contention tables (e.g. number sequences): use pessimisticlock keyword on select',
    ],
    example: `int retryCount = 0;
boolean done = false;

while (!done && retryCount < 5)
{
    try
    {
        ttsbegin;
        select forupdate myTable where myTable.RecId == recId;
        myTable.Field = newValue;
        myTable.update();
        ttscommit;
        done = true;
    }
    catch (Exception::UpdateConflict)
    {
        retryCount++;
        if (retryCount >= 5)
            throw Exception::UpdateConflictNotRecovered;
    }
}`,
    related: ['transactions'],
  },

  // Compilation errors
  {
    patterns: ['csuv1', 'cannot be assigned', 'cannot assign', 'type mismatch', 'illegal assignment'],
    title: 'Illegal Assignment / Type Mismatch',
    explanation:
      'Assigning a value of an incompatible type to a variable. ' +
      'Common causes: assigning an integer to a string, or a RecId (int64) to an int field.',
    fix: [
      'Check the target variable\'s EDT or base type',
      'Convert explicitly: str2Int(), int642Int(), num2Str(), any2Int(), etc.',
      'For RecId fields: use Int64 / RecId EDT, not Int',
      'A number becomes an enum by plain assignment, a stored symbol with symbol2Enum(enumNum(MyEnum), symbol). There is no int2Enum()',
    ],
    related: ['deprecated'],
  },
  {
    patterns: ['sys10028', 'must call next', 'call next', 'missing next'],
    title: 'SYS10028 — "next" Must Be Called Once in a CoC Method',
    explanation:
      'A Chain of Command method does not call "next methodName()" exactly once and unconditionally. ' +
      'Every CoC wrapper MUST call next to invoke the original method and maintain the extension chain.',
    fix: [
      'Call "next methodName(_params);" once, outside if, loops and switch and before any return',
      'Store the return value: "ReturnType ret = next methodName(_params);"',
      'next can be left out only when the original method has [Replaceable]; otherwise the compiler rejects it',
      `Verify the exact method signature with ${READ_METHOD_OPTIONS} first`,
    ],
    example: `[ExtensionOf(tableStr(CustTable))]
final class CustTable_MyModel_Extension
{
    public boolean validateWrite()
    {
        boolean ret = next validateWrite(); // ✅ required
        if (ret && this.CreditMax > 500000)
        {
            ret = checkFailed("@MyModel:CreditLimitExceeded");
        }
        return ret;
    }
}`,
    related: ['coc'],
  },
  {
    patterns: ['not valid metadata element', 'invalid metadata', 'cannot open', 'cannot deserialize', 'cannot be deserialized', 'metadata elements'],
    title: 'Not Valid Metadata Element / Cannot Deserialize XML',
    explanation:
      'D365FO cannot parse the XML file for a class, table, form, or other AOT object. ' +
      'This usually means: wrong file location, missing xmlns attribute on root element, ' +
      'an element the type does not have, or X++ with a raw < or & outside a CDATA section.',
    fix: [
      'Always use d365fo_file(action="create") (never copy/paste raw files)',
      'Verify root element has correct xmlns:i="http://www.w3.org/2001/XMLSchema-instance"',
      'Put X++ in <Declaration> and <Source> into <![CDATA[...]]>',
      'File must be in the correct folder: AxClass\\, AxTable\\, AxForm\\, etc.',
      'Verify the file name exactly matches the <Name> element inside the XML',
    ],
    related: [],
  },
  {
    patterns: ['overlayering', 'overlay', 'overlayer', 'cannot overlay', 'modification not allowed'],
    title: 'Overlayering Not Allowed',
    explanation:
      'D365FO completely blocks overlayering (modifying Microsoft or ISV source code directly). ' +
      'Extensions must use Chain of Command, event handlers, or XML extensions.',
    fix: [
      'Use [ExtensionOf(classStr(Target))] for class/table/form CoC extensions',
      'Use [DataEventHandler(tableStr(X), DataEventType::Inserted)] for table data events',
      'Use [PreHandlerFor] / [PostHandlerFor] for pre/post method events',
      'For table fields: use table-extension (AxTableExtension) to add fields',
      'For form controls: use form-extension (AxFormExtension) to add controls',
      'NEVER modify Microsoft source files directly — create extension objects instead',
    ],
    related: ['coc', 'event-handlers'],
  },
  {
    patterns: ['bpupgradecodetoday', 'today()', 'bp upgrade code today'],
    title: 'BPUpgradeCodeToday — today() is Deprecated',
    explanation:
      'The today() function is deprecated in D365FO and triggers a BP (Best Practices) error. ' +
      'It does not account for user time zone and returns the server date.',
    fix: [
      'Replace today() with DateTimeUtil::getSystemDate(DateTimeUtil::getUserPreferredTimeZone())',
      'Assign to a variable BEFORE using in a WHERE condition',
    ],
    example: `// ❌ Wrong
TransDate today = today();

// ✅ Correct
TransDate systemDate = DateTimeUtil::getSystemDate(
    DateTimeUtil::getUserPreferredTimeZone());`,
    related: ['deprecated', 'query-patterns'],
  },
  {
    patterns: ['bperroredtnotmigrated', 'bpupgrademetadataedtrelation'],
    title: 'BPErrorEDTNotMigrated — the EDT Still Carries Its Own Relation',
    explanation:
      'The EDT of a table field has a relation of its own (<Relations> in the EDT, from AX 2012) and the field does not ' +
      'ignore it. A relation on the table alone does not settle it. BPUpgradeMetadataEDTRelation names the same field.',
    fix: [
      'Make sure the TABLE has the relation: d365fo_file(action="modify", operation="add-relation")',
      'Then set IgnoreEDTRelation on the field: d365fo_file(action="modify", operation="modify-field", fieldName=…, fieldIgnoreEdtRelation=true)',
      'Do not remove the relation from a Microsoft EDT',
    ],
    related: [],
  },
  {
    patterns: ['is not declared'],
    title: 'Name Is Not Declared',
    explanation: 'The compiler found no local variable, parameter, class field, constant or type with this name at this place.',
    fix: [
      'Read the class as it is on disk: get_object_info(objectType="class", name=…). Is the field in its declaration?',
      'Check the spelling, and the scope: a variable declared in a block { } ends with it',
      'A field of a base class is visible only when it is not private',
      'A name that should be a table, class or enum: search(query="<name>"); a misspelled one reads as an undeclared variable',
    ],
    related: [],
  },
  {
    patterns: ['bpnestedloop', 'bp nested loop', 'nested while', 'nested loop in code', 'bpchecknested'],
    title: 'BPCheckNestedLoopInCode — Nested while-select',
    explanation:
      'A while-select loop is nested inside another while-select loop, causing N×M database round-trips. ' +
      'This is a critical performance anti-pattern in D365FO.',
    fix: [
      'Replace nested selects with a JOIN in a single select statement',
      'Use exists join (for filtering) or outer join (for optional data)',
      'If a join is not possible, use a Map/Set to batch-load the inner data first',
      'For bulk operations: use insert_recordset, update_recordset, delete_from',
    ],
    example: `// ❌ Nested loop (N×M queries)
while select custTable { while select custTrans where ... { } }

// ✅ Single select with join
while select custTable
    join custTrans
        where custTrans.AccountNum == custTable.AccountNum { }`,
    related: ['set-based', 'query-patterns'],
  },
  {
    patterns: ['forupdate', 'record not selected for update', 'cannot update', 'update without forupdate'],
    title: 'Update Without forupdate — Record Not Selected for Update',
    explanation:
      'Calling .update() on a record that was not selected with the forupdate keyword. ' +
      'D365FO enforces optimistic locking — you must declare intent to update at select time.',
    fix: [
      'Add the forupdate keyword to the select statement: "select forupdate myTable where ..."',
      'For tts blocks: always use forupdate inside ttsbegin...ttscommit',
    ],
    example: `ttsbegin;
select forupdate myTable // ✅ required
    where myTable.RecId == recId;
myTable.Field = newValue;
myTable.update();
ttscommit;`,
    related: ['transactions'],
  },
  {
    patterns: ['field does not exist', 'unknown field', 'no field', 'fieldnum error', 'field not found on table'],
    title: 'Field Does Not Exist on Table',
    explanation:
      'Referencing a field that does not exist on the table. ' +
      'Common when guessing field names or using AX2012 field names that were renamed in D365FO.',
    fix: [
      'Call get_object_info(objectType="table", name="TableName") to see the exact field list',
      'Search for the field: search("balance", types=["field"]) to find the exact name',
      'Use fieldNum(TableName, FieldName) only — it compiles to a constant at build time',
      'If the field is on an extension table: use extension_info(mode="table-merge", target=...) to check',
    ],
    related: [],
  },
  {
    patterns: [
      'classdoesnotcontainmethod',
      'does not contain a definition for method',
      'no extension method',
      'accepting a first argument of type',
    ],
    title: 'Method Does Not Exist on That Type',
    explanation:
      'The compiler resolved the receiver (a table buffer, a class instance) but found no such method on it. ' +
      'On a TABLE buffer this is almost always a Global function called as if it were a member: checkFailed(), ' +
      'error(), warning(), info(), strFmt() and setPrefix() live on Global and are called unqualified — the ' +
      'buffer is a Common descendant and has none of them. Writing "this.checkFailed(…)" inside a validateWrite ' +
      'CoC wrapper reads perfectly and does not compile.',
    fix: [
      'Drop the qualifier: "ret = checkFailed(\'@MyModel:LabelId\');" — not "this.checkFailed(...)"',
      'For a genuine member, confirm it exists: get_object_info(objectType="table", name="TableName", options={method:"<name>", include:"signature"})',
      'On a class, check you are not calling a method of the WRAPPED type from an [ExtensionOf] class — extension classes cannot see private members',
      'validate_code(mode="syntax") flags the table-buffer case as COC005 without needing a build',
    ],
    example: `[ExtensionOf(tableStr(MyTable))]
final class MyTable_MyModel_Extension
{
    public boolean validateWrite()
    {
        boolean ret = next validateWrite();
        if (ret && /* rule violated */ true)
        {
            ret = checkFailed("@MyModel:RuleBroken"); // ✅ Global function, unqualified
        }
        return ret;
    }
}`,
    related: ['coc', 'coc-authoring'],
  },
  {
    patterns: [
      'duplicate name',
      'was detected. the duplication',
      'duplication is either in the base element',
      'duplicate control',
    ],
    title: 'Duplicate Control Name in a Form Extension',
    explanation:
      'A form extension declares a control whose name already exists on the base form. The usual cause is ' +
      'invisible: the field was added to a table field group that the base form renders through ' +
      '<DataGroup>, and the compiler generates a control named "<FieldGroupName>_<FieldName>" for it. ' +
      'Adding an explicit control for the same field collides with that generated one. ' +
      'The duplicate exists only after compilation — grepping the XML on disk will never find it, ' +
      'because only one of the two controls is written to a file.',
    fix: [
      'Pick one mechanism, never both: EITHER the field group entry OR an explicit control',
      'Preferred: keep add-field-to-field-group on the table extension and delete the control from the form extension — the field renders on its own',
      'Check which field groups the base form renders: get_object_info(objectType="form", name="BaseForm", options={include:"xml"}) and look for <DataGroup> on the Grid/Group',
      'If you genuinely need an explicit control (different position, type or properties), remove the field from the field group instead',
      'Do NOT search other models or packages for the name — a sibling extension is the rare cause, the field group is the common one',
    ],
    example: `<!-- Base form: the Grid renders field group "Administration" -->
<AxFormGridControl>
  <DataGroup>Administration</DataGroup>   <!-- generates Administration_<Field> per member -->
  <DataSource>MyTable</DataSource>
</AxFormGridControl>

<!-- ✅ Table extension only — the control appears by itself -->
d365fo_file(action="modify", objectType="table-extension", operations=[
  {operation:"add-field", fieldName:"MyPrefix_Tier", ...},
  {operation:"add-field-to-field-group", fieldGroupName:"Administration",
   fieldName:"MyPrefix_Tier", extendBaseFieldGroup:true}])

<!-- ❌ Adding this on top of the field group entry is the duplicate -->
d365fo_file(action="modify", objectType="form-extension", operation="add-control",
            params={controlName:"Administration_MyPrefix_Tier", parentControl:"Administration", ...})`,
    related: [],
  },
  {
    patterns: ['label does not exist', 'label not found', '@sys', 'undefined label', 'label reference'],
    title: 'Label Does Not Exist',
    explanation:
      'A label reference (e.g. "@MyModel:LabelId") points to a label ID that does not exist in the label file. ' +
      'D365FO will show the raw label ID in the UI at runtime.',
    fix: [
      'Use labels(action="search", "text") to find an existing label that fits',
      'Use labels(action="create") to create a new label in the model\'s label file',
      'Verify the label file ID prefix matches (e.g. "@ContosoExt:LabelId" requires a ContosoExt.en-US.label.txt file)',
      'Never use hardcoded strings — always use label references in X++ attributes and XML properties',
    ],
    related: ['labels'],
  },
  {
    patterns: ['stack trace', 'clrerror', 'clr exception', '.net exception', 'system.nullreferenceexception', 'system.exception'],
    title: 'CLR / .NET Exception in X++',
    explanation:
      'A .NET (CLR) method threw an exception. In X++, this surfaces as Exception::CLRError. ' +
      'The infolog will contain the original .NET exception type and message.',
    fix: [
      'Catch it with catch (Exception::CLRError) and read System.Exception ex = CLRInterop::getLastException(); X++ has no ?. operator, so test ex for null',
      'Inspect the full stack trace in the infolog or Application Insights',
      'Check for null references before calling .NET methods: if (obj != null)',
    ],
    example: `try
{
    // .NET call
    System.IO.File::ReadAllText(filePath);
}
catch (Exception::CLRError)
{
    System.Exception clrEx = CLRInterop::getLastException();
    if (clrEx)
    {
        error(clrEx.ToString());
    }
}`,
    related: ['error-handling'],
  },
  {
    patterns: ['record not found', 'empty record', 'select returned no rows', 'null record'],
    title: 'Record Not Found / Empty Buffer',
    explanation:
      'A select statement returned no record (the buffer is empty). ' +
      'In X++, a select always succeeds — you must check RecId > 0 (or another non-zero field) to detect empty results.',
    fix: [
      'Check: if (myTable.RecId) { ... } — RecId is 0 when no record was found',
      'For tables without RecId as key: check a mandatory field (e.g. if (myTable.ItemId))',
      'Use find() methods: CustTable custTable = CustTable::find(accountNum); if (custTable.RecId) { ... }',
      'Consider whether the missing record is an error or normal condition (optional lookup)',
    ],
    related: ['query-patterns'],
  },
  {
    patterns: ['number sequence', 'no number sequence', 'numberseqreference not found', 'sequence not set up'],
    title: 'Number Sequence Not Configured / Not Found',
    explanation:
      'The code tries to allocate a number from a number sequence that is not registered or not set up for the current company.',
    fix: [
      'Verify the number sequence reference is registered in loadModule() of your NumberSequenceModuleXxx class',
      'Verify the number sequence is set up in Organization administration → Number sequences',
      'Use NumberSeqFormHandler on the form to let users configure the sequence per company',
      'Check the scope matches the company context (DataArea vs Global)',
    ],
    related: ['number-sequences'],
  },
  {
    // The whole prefix, not 'required to compile this module' alone: the compiler says that of
    // any assembly, and only the X++ ones (Dynamics.AX.<Package>) are a module reference.
    patterns: ["a reference to 'dynamics.ax."],
    title: 'Missing Model Reference — Add to <ModuleReferences>',
    explanation:
      'The code uses a type of another X++ package that the model descriptor does not reference. ' +
      'The assembly is named "Dynamics.AX.<Package>", so "Dynamics.AX.TaxEngine" means ' +
      'the TaxEngine package must be listed in <ModuleReferences>.',
    fix: [
      // build_d365fo_project prints only this first step, so it carries the whole call.
      'Reference the package named after "Dynamics.AX." in the error: d365fo_file(action="modify", ' +
        'objectType="model-descriptor", modelName="<YourModel>", operation="add-module-reference", ' +
        'params:{moduleReference:"<Package>"}), then rebuild',
      'search finds X++ objects, not packages: no hit for the package name does not mean it is missing',
    ],
    example: `<!-- src/Metadata/ContosoExt/Descriptor/ContosoExt.xml -->
<ModuleReferences xmlns:d2p1="http://schemas.microsoft.com/2003/10/Serialization/Arrays">
  <d2p1:string>ApplicationSuite</d2p1:string>
  <d2p1:string>TaxEngine</d2p1:string>  <!-- ← add the missing model here -->
</ModuleReferences>`,
    exampleLang: 'xml',
    related: [],
  },
];

// Excluded from the word-level partial-match fallback below — filler/numeric tokens
// like "is"/"not"/"0" would otherwise spuriously match unrelated error text.
const STOPWORDS = new Set([
  'a', 'an', 'the', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'to', 'of', 'in', 'on', 'at', 'by', 'or', 'and', 'not', 'no', 'this',
  'that', 'it', 'its', 'as', 'for', 'with', 'from',
]);

function isSignificantWord(word: string): boolean {
  return word.length >= 3 && !STOPWORDS.has(word) && !/^\d+$/.test(word);
}

/**
 * Score at or above which a match is an answer rather than a guess: one whole
 * pattern appearing verbatim. Below it, only the loose word fallback fired —
 * enough for "did you also mean", too weak to print as the diagnosis, and
 * `lookupErrorFix` puts the winner straight into build output.
 */
const MIN_CONFIDENT_SCORE = 10;

/** Whole-word containment — 'table' must not match inside 'MyTableExtension'. */
function containsWord(haystack: string, word: string): boolean {
  if (!haystack) return false;
  return new RegExp(`\\b${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(haystack);
}

function scoreError(entry: ErrorEntry, errorText: string, errorCode?: string): number {
  const lowerText = errorText.toLowerCase();
  const lowerCode = (errorCode ?? '').toLowerCase();
  let score = 0;

  for (const pattern of entry.patterns) {
    if (lowerCode && lowerCode.includes(pattern)) score += 20;
    // A pattern of a few letters ('occ') is a word, not a stem: as a substring it
    // matched "occurred" and diagnosed an unreadable XML file as an update conflict.
    if (/^\w{1,4}$/.test(pattern) ? containsWord(lowerText, pattern) : lowerText.includes(pattern)) score += 10;
    // Partial match fallback on significant words only; multi-word patterns need
    // at least 2 matched words so one shared generic term can't cause a false match.
    const words = pattern.split(/\s+/).filter(isSignificantWord);
    const matchedWords = words.filter(w => containsWord(lowerText, w) || containsWord(lowerCode, w));
    const meetsThreshold = words.length <= 1 ? matchedWords.length === 1 : matchedWords.length >= 2;
    if (meetsThreshold) {
      score += matchedWords.length * 2;
    }
  }
  return score;
}

function ruleNote(entry: CompilerMessage): string {
  if (!entry.rule) return '';
  // Kinds of mode="references" are lower-case; rules of mode="syntax" are codes.
  return /^[a-z]/.test(entry.rule)
    ? `. validate_code(mode="references") can report it without a build (${entry.rule})`
    : `. validate_code can report it without a build (${entry.rule})`;
}

function formatCompilerMessage(entry: CompilerMessage, fix: string, context?: string): string {
  const lines = [`## ${entry.key}\n`, `**Compiler message:** ${entry.text}\n`, `**How to fix:** ${fix}${ruleNote(entry)}.`];
  if (context) lines.push('\n**Your code context:**', '```xpp', context.trim(), '```');
  if (entry.topic) lines.push(`\n_Related topic: get_knowledge(kind="knowledge", topic="${entry.topic}")_`);
  return lines.join('\n');
}

function formatEntry(entry: ErrorEntry, context?: string): string {
  const lines: string[] = [];
  lines.push(`## ${entry.title}\n`);
  lines.push(`**What happened:** ${entry.explanation}\n`);
  lines.push('**How to fix:**');
  for (const fix of entry.fix) {
    lines.push(`- ${fix}`);
  }
  if (entry.example) {
    lines.push('\n**Correct pattern:**');
    lines.push('```' + (entry.exampleLang ?? 'xpp'));
    lines.push(entry.example);
    lines.push('```');
  }
  if (context) {
    lines.push('\n**Your code context:**');
    lines.push('```xpp');
    lines.push(context.trim());
    lines.push('```');
  }
  if (entry.related && entry.related.length > 0) {
    lines.push(`\n_Related topics (use get_knowledge(kind="knowledge")): ${entry.related.join(', ')}_`);
  }
  return lines.join('\n');
}

/**
 * Programmatic lookup against ERROR_DB — used by build_d365fo_project to
 * enrich structured compiler diagnostics with a fix hint without an extra
 * tool round-trip. Returns the best match or undefined.
 */
export function lookupErrorFix(errorText: string): { title: string; fix: string[] } | undefined {
  const compiler = findCompilerMessage(errorText);
  if (compiler) return { title: compiler.entry.key, fix: [compiler.fix + ruleNote(compiler.entry)] };
  const scored = ERROR_DB
    .map(entry => ({ entry, score: scoreError(entry, errorText, undefined) }))
    .filter(s => s.score >= MIN_CONFIDENT_SCORE)
    .sort((a, b) => b.score - a.score);
  if (scored.length === 0) return undefined;
  return { title: scored[0].entry.title, fix: scored[0].entry.fix };
}

export function d365foErrorHelpTool(request: CallToolRequest) {
  try {
    const args = D365foErrorHelpArgsSchema.parse(request.params.arguments);
    const { errorText, errorCode, context } = args;

    // The compiler's own wording is exact: no scoring needed.
    const compiler = findCompilerMessage(errorText);
    if (compiler) {
      return { content: [{ type: 'text' as const, text: formatCompilerMessage(compiler.entry, compiler.fix, context) }] };
    }

    // Score all entries
    const scored = ERROR_DB
      .map(entry => ({ entry, score: scoreError(entry, errorText, errorCode) }))
      .filter(s => s.score > 0)
      .sort((a, b) => b.score - a.score);

    // Below the threshold nothing matched on more than a stray shared word;
    // list the near-misses as near-misses rather than dressing one up as the
    // diagnosis.
    if (scored.length === 0 || scored[0].score < MIN_CONFIDENT_SCORE) {
      const guesses = scored
        .slice(0, 3)
        .map(s => `- **${s.entry.title}** (weak match — shared wording only)`)
        .join('\n');
      return {
        content: [{
          type: 'text' as const,
          text:
            `❌ No matching error pattern found for:\n\n> ${errorText}\n\n` +
            (guesses ? `_Nothing scored as a real match. Closest entries, none confirmed:_\n${guesses}\n\n` : '') +
            `**Suggestions:**\n` +
            `- Try searching the error code in Microsoft docs: https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/\n` +
            `- Use get_knowledge(kind="knowledge") with the relevant topic (e.g. "transactions", "coc", "query-patterns")\n` +
            `- Check the full stack trace in the infolog for the root cause class/method`,
        }],
      };
    }

    // Return the top match (+ mention others if multiple scored)
    const top = scored[0].entry;
    let text = formatEntry(top, context);

    if (scored.length > 1) {
      const others = scored
        .slice(1, 4)
        .map(s => `- **${s.entry.title}**`)
        .join('\n');
      text += `\n\n---\n_Other possible matches:_\n${others}`;
    }

    return { content: [{ type: 'text' as const, text }] };
  } catch (err) {
    return {
      content: [{ type: 'text' as const, text: `Error: ${err instanceof Error ? err.message : String(err)}` }],
      isError: true,
    };
  }
}
