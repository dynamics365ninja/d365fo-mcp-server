/**
 * Offline X++ / XML Best Practice validator.
 *
 * Checks generated code against the rule set in systemInstructions.ts without
 * requiring xppbp.exe or a Windows VM. Returns structured violations that the
 * model can action in one step.
 *
 * Rules implemented:
 *   SEL001  today() deprecated
 *   SEL002  forceLiterals forbidden (SQL injection risk)
 *   SEL003  crossCompany on joined buffer (must be on driving buffer)
 *   SEL004  Nested while select (N+1 query anti-pattern)
 *   SEL005  Function call in where clause (assign to variable first)
 *   COC001  Default param value copied into CoC wrapper signature
 *   COC002  [ExtensionOf] class not declared final
 *   COC003  [ExtensionOf] class name not ending _Extension
 *   COC004  next not reached exactly once and unconditionally (SYS10028)
 *   COC005  Global function (checkFailed/error/…) called as this.<fn>() on a table buffer
 *   COC006  Re-reading the record the buffer already holds, instead of this.orig()
 *   BP001   Hardcoded string literal in info/warning/error/checkFailed
 *   BP002   doInsert/doUpdate/doDelete outside explicit migration comment
 *   BP003   Generic doc-comment (/// Foo class. / /// methodName.)
 *   BP004   Developer-only statements left in code (pause / print)
 *   BP005   an enum SYMBOL (enum2Symbol / value2Symbol) in user-facing text — never translated
 *   FN001   fixed-arity built-in called with the wrong number of arguments
 *   TTS001  Unbalanced ttsbegin / ttscommit
 *   TTS002  Dead catch inside an open tts scope (only UpdateConflict/DuplicateKeyException reach it)
 *   TTS003  retry with no visible guard in its catch block (infinite-loop risk)
 *   SEL006  index hint without allowIndexHint(true)
 *   SEL007  left/right join or join…on — SQL/C# join syntax that is not X++
 *   CS001   C# constructs that do not compile in X++ ($"…", =>, foreach, ??, string type)
 *   RPT001  DP reads parmDataContract() but declares no [SRSReportParameterAttribute]
 *   RPT002  DP has processReport() but no [SRSReportDataSetAttribute] getter
 *   RPT101  AxReport XML without a design node (codeType="xml-report")
 *   RPT102  AxReport dataset without <Query> (codeType="xml-report")
 *   XML001  AxTable XML missing an index with <AlternateKey>Yes</AlternateKey>
 *   XML006  AxTable elements out of canonical order (silently dropped by the AOT)
 *   XML007  Table-level property that does not exist in the AxTable model
 *   XML011  Staging table whose alternate key allows one row per execution (#1285)
 *   XML013  An index over a field with SaveContents = No (tableIndexRules.ts)
 *   ENT001  Entity child data source with UseRelations=Yes and no Relations (#1285)
 *   ENT002  Data entity without a class <Declaration>
 *   XML012  Entity whose staging table has no alternate key holding the entity key
 *           (reads the staging table from disk, so it runs in the tool handler)
 *
 * Added from compiler diagnostics (see src/knowledge/compilerFacts.ts):
 *   FN002   a call to a predefined function this platform version does not have
 *   BP006   pause / window / tableLock / changeSite — removed from the language
 *   MAC001  a precompiler directive written without its dot (#define X)
 *   SEL008  order by / group by after the where of the same segment
 *   SEL009  the in operator with an inline container literal
 *   SEL010  a select expression on an aliased buffer; validTimeState given an expression
 *   SEL011  update()/delete() on a buffer no select fetched for update
 *   ATTR001 an attribute argument that is not a compile-time literal
 *   ATTR002 [SysObsolete] without message, isError AND date (xppbp moniker)
 *   EXT001  an extension-method class whose class or methods are not static
 *   KW001   a variable named after a reserved word
 *   INT001  an interface method declared with ";" instead of an empty body
 *   INT002  an abstract method or a delegate declared with ";" (methodShapeRules.ts)
 *   MOD001  the client or server modifier (methodShapeRules.ts)
 *   SEL020  update_recordset that sets a field from an aggregate of a join (setBasedCompileRules.ts)
 *   SEL021  group by or order by in update_recordset (setBasedCompileRules.ts)
 *
 * Compile errors seen in the headers and tokens of one class (xppc 7.0.8358.21, found
 * with npm run oracle:recall):
 *   MOD002, MTH001 to MTH005, RET001, ATTR004   memberShapeRules.ts
 *   RET001, STM005, STM006, VAR003, MTH003      flowRules.ts (reads the statements of a method)
 *   TYP003, TYP004                              typeRules.ts
 *   LEX001                                      tokenRules.ts
 *   SEL023, SEL024                              selectListRules.ts
 *   STM001 to STM005, SEL022, VAR002, STR001    statementShapeRules.ts
 *   EXT002, COC007, EVT004                      extensionShapeRules.ts
 *
 * Runtime-only defects (compile cleanly, confirmed wrong on a runtime, Dec 2026):
 *   SEL012  next on a buffer fetched with select firstOnly
 *   SEL016  while select whose where tests no field of a selected buffer (evaluated once)
 *   SEL017  forUpdate select and update()/delete() in different tts blocks (UpdateConflict, or rejected under a pessimistic lock)
 *   EXC001  throw Exception::Error/Info/Warning with nothing written to the Infolog
 *   EXC002  empty catch block
 *   TYP002  conPeek(c, 0) — containers are 1-based
 *   COL001  a Map constructed with one type
 *   EVT003  delegate that is not void or has a body
 *
 * Operand type errors decided from one method's local declarations (xppc
 * 7.0.8358.21, typeOperandRules.ts):
 *   TYP001  utcdatetime + int, or date + date
 *
 * Declaration forms that do not compile (xppc 7.0.8358.21, declarationRules.ts):
 *   VAR001  var declared without a value; const initialised from a method call
 *
 * Operators X++ does not have in that form (xppc 7.0.8358.21, operatorRules.ts):
 *   OP002   % or %= (X++ writes mod), and ++/-- used as a value inside an expression
 *
 * Direct SQL (directSqlRules.ts):
 *   SEL018  Statement.executeQuery/executeUpdate on SQL built with + or strFmt from variable parts
 *
 * Collections (collectionMutationRules.ts):
 *   COL002  a collection changed inside the while (en.moveNext()) loop that enumerates it
 *
 * Compile errors in set-based statements and select expressions (xppc 7.0.8358.21,
 * setBasedCompileRules.ts):
 *   SEL013  delete_from with a join that is not exists/notexists join
 *   SEL014  a number or string literal in the field list that feeds insert_recordset
 *   SEL015  a select expression ((select … ).Field) that joins another table
 *   SEL019  two lock hints on one buffer
 *
 * Keyword scans run against a comment/string-masked copy of the source
 * (maskStringsAndComments) to avoid false positives inside literals/comments.
 *
 * Data-driven property rules (thresholds mined from STANDARD models into the
 * property_stats table during build-database; static defaults when no stats):
 *   XML002  AxTable missing <Label>
 *   XML003  AxTable missing <TableGroup> (suggests the most common standard values)
 *   XML004  AxTableField without <ExtendedDataType>/<EnumType>
 *   XML005  AxTable missing <ClusteredIndex> (only when standard usage ≥ threshold)
 */

import fs from 'node:fs';
import { z } from 'zod';
import { findControlElementOrderViolations } from '../../validation/formControlElementOrder.js';
import {
  AX_TABLE_ELEMENT_ORDER,
  AX_TABLE_NON_EXISTENT_PROPERTIES,
  axTableElementRank,
} from '../../utils/axTablePropertyOrder.js';
import { maskXpp } from '../../utils/xppLexer.js';
import {
  checkEntityChildRelations,
  checkEntityDeclaration,
  checkStagingAlternateKey,
  checkStagingKeyCoversEntityKey,
  entityStagingTableName,
} from './entityXmlRules.js';
import { findTableXmlPath, resetTableXmlIndexCache } from '../../utils/fieldControlTypes.js';
import { checkDateArithmetic } from './typeOperandRules.js';
import { checkVarAndConstDeclarations } from './declarationRules.js';
import { checkOperators } from './operatorRules.js';
import { checkDirectSqlConcatenation } from './directSqlRules.js';
import { checkCollectionChangedWhileEnumerating } from './collectionMutationRules.js';
import {
  checkDeleteFromJoin,
  checkExclusiveLockHints,
  checkInsertRecordsetLiteral,
  checkSelectExpressionJoin,
  checkUpdateRecordsetAggregates,
} from './setBasedCompileRules.js';
import { checkMethodHeaders } from './methodShapeRules.js';
import { checkMemberShapes, reporter } from './memberShapeRules.js';
import { checkStatementShapes } from './statementShapeRules.js';
import { checkFlow } from './flowRules.js';
import { checkTypes } from './typeRules.js';
import { checkSelectLists } from './selectListRules.js';
import { checkTokenShapes } from './tokenRules.js';
import { checkExtensionShapes } from './extensionShapeRules.js';
import { readMembers } from '../../utils/xppMembers.js';
import { checkIndexOnUnsavedField } from './tableIndexRules.js';
import type { DbLike } from '../../utils/symbolLookup.js';
import { isTestClassInIndex, isTestClassSource } from './testClassContext.js';
import { declaredMethodLookup, replaceableLookup } from './replaceableLookup.js';
import { lookupTableDataMethod } from '../../knowledge/tableDataMethods.js';
import {
  COMPILER_VERSION,
  acceptsArgumentCount,
  describeArity,
  intrinsicInfo,
  isReservedKeyword,
  isUnknownFunction,
  runtimeFunctionInfo,
} from '../../knowledge/compilerFacts.js';
import { lineNumber } from '../../utils/lineNumber.js';

// Schema

export const validateXppArgsSchema = z.object({
  code: z.string().describe(
    'X++ source code or XML metadata to validate. Paste the full generated text.'
  ),
  codeType: z.enum(['xpp', 'xml-table', 'xml-form', 'xml-any', 'xml-report']).optional().default('xpp').describe(
    '"xpp" for X++ source (default), "xml-table" for AxTable XML, "xml-form" for AxForm/AxFormExtension XML, ' +
    '"xml-report" for AxReport XML, "xml-any" for other XML.'
  ),
  context: z.string().optional().describe(
    'Optional: owning class/table name, used in diagnostic messages.'
  ),
});

// This handler has no schema of its own — it is reached through a unified
// tool. Tool registration (name, description, inputSchema) lives in
// src/server/toolSchemas/, one file per published tool, aggregated by
// toolSchemas/index.ts. It is NOT in mcpServer.ts; that file only spreads
// the aggregated array into the ListTools response.

// Types

export interface ValidationViolation {
  rule: string;
  severity: 'error' | 'warning';
  line?: number;
  excerpt: string;
  fix: string;
}

// Helpers

/**
 * Masked copy of `code` — see src/utils/xppLexer.ts, the single masker this repo
 * has. Kept as a named export because every rule below calls it and the tests
 * exercise it directly. Both quote styles and @verbatim strings are recognised;
 * before that was true, `strFind(x, ',', 1, n)` was an FN001 error on shipped code.
 */
export function maskStringsAndComments(code: string): string {
  return maskXpp(code);
}

/**
 * Find all regex matches in code and map them to violations.
 * @param skipIfComment — skip match when the line starts with // (already commented out)
 */
function matchAll(
  code: string,
  pattern: RegExp,
  rule: string,
  severity: 'error' | 'warning',
  fix: string,
  skipIfComment = true,
): ValidationViolation[] {
  const lines = code.split('\n');
  const violations: ValidationViolation[] = [];
  let match: RegExpExecArray | null;
  // Always use a fresh regex with 'g' flag to avoid state contamination
  const re = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : pattern.flags + 'g');
  while ((match = re.exec(code)) !== null) {
    const lineIdx = lineNumber(code, match.index) - 1;
    const lineText = lines[lineIdx]?.trimStart() ?? '';
    if (skipIfComment && (lineText.startsWith('//') || lineText.startsWith('*'))) continue;
    violations.push({
      rule,
      severity,
      line: lineIdx + 1,
      excerpt: match[0].trim(),
      fix,
    });
  }
  return violations;
}

// Rule implementations

/**
 * SEL001 — today() is deprecated; use DateTimeUtil::getToday(...).
 *
 * Matched on the masked text: a comment that names the old call ("ToDate = today()"
 * in RetailKitConfigurator) or a string holding it is not a call.
 */
function checkTodayDeprecated(code: string): ValidationViolation[] {
  return matchAll(
    maskStringsAndComments(code),
    /\btoday\s*\(\s*\)/gi,
    'SEL001',
    // xppc compiles today() — this is a best-practice finding (BPUpgradeCodeToday),
    // not a compile error, and the severity must say so.
    'warning',
    'Replace today() with DateTimeUtil::getToday(DateTimeUtil::getUserPreferredTimeZone()). ' +
    'today() ignores user time zone and fails BPUpgradeCodeToday.',
  );
}

/**
 * SEL002 — forceLiterals reveals the where-clause values to SQL Server.
 *
 * A warning, not an error: xppc accepts the keyword and the platform itself ships
 * 57 uses of it (LeanCost_CalcProdFlow_Multi, CostStatementCache). The risk is real
 * only when a value in the where clause comes from user input.
 */
function checkForceLiterals(code: string): ValidationViolation[] {
  return matchAll(
    maskStringsAndComments(code),
    /\bforceLiterals\b/gi,
    'SEL002',
    'warning',
    'Avoid forceLiterals: it reveals the where-clause values to the query optimiser and, ' +
    'with values that come from user input, exposes the statement to SQL injection. ' +
    'Use forcePlaceholders (the default, joins included) or omit the hint. ' +
    'Standard code uses it only where the plan measurably needs the literal.',
  );
}

/**
 * SEL003 — crossCompany on a joined buffer instead of the driving (outer) buffer.
 * Pattern: "join crossCompany tableName" — crossCompany must appear on the outer select.
 */
function checkCrossCompanyPlacement(code: string): ValidationViolation[] {
  return matchAll(
    code,
    /\bjoin\s+crossCompany\b/gi,
    'SEL003',
    'error',
    'Move crossCompany to the outer select (driving buffer): "select crossCompany tableBuffer join …". ' +
    'crossCompany is a query-level option, not a per-join option.',
  );
}

/**
 * SEL004 — Nested while select (N+1 anti-pattern).
 *
 * A while select whose statement starts inside the body of another while select runs
 * one query per outer row. Loops that follow one another are not nested: the rule used
 * to report any method with two while selects and no join anywhere, which flagged 371
 * shipped methods that loop over several buffers in turn (AssetRetirementSummaryDP_JP).
 * The body is located by brace depth on the masked text; a body-less loop ends at its
 * statement's ';'.
 */
function checkNestedWhileSelect(code: string): ValidationViolation[] {
  const violations: ValidationViolation[] = [];
  const masked = maskStringsAndComments(code);
  const loops: Array<{ start: number; end: number }> = [];
  const re = /\bwhile\s+select\b/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(masked)) !== null) {
    const open = masked.indexOf('{', m.index);
    const semi = masked.indexOf(';', m.index);
    let end: number;
    if (open !== -1 && (semi === -1 || open < semi)) {
      const close = closingBracket(masked, open);
      end = close === -1 ? masked.length : close;
    } else {
      end = semi === -1 ? masked.length : semi;
    }
    loops.push({ start: m.index, end });
  }

  for (const inner of loops) {
    const outer = loops.find(o => o.start < inner.start && inner.start < o.end);
    if (!outer) continue;
    const innerLine = lineNumber(masked, inner.start);
    const outerLine = lineNumber(masked, outer.start);
    violations.push({
      rule: 'SEL004',
      severity: 'warning',
      line: innerLine,
      excerpt: `while select at line ${innerLine} inside the while select at line ${outerLine}`,
      fix: 'Replace nested while select with a join in a single while select, or ' +
        'pre-load the inner data into a Map/temp table. ' +
        'Nested while select causes N+1 database queries (BPCheckNestedLoopinCode).',
    });
  }
  return violations;
}

/**
 * SEL005 — Function call directly in a where clause.
 * Excludes compile-time intrinsics: fieldNum, tableNum, classStr, methodStr, formStr,
 * tableStr, enumNum, extendedTypeNum, identifierStr, literalStr, resourceStr, ssrsReportStr,
 * fieldStr, queryStr, dataEntityDataSourceStr, formDataSourceStr, formControlStr, delegateStr.
 */
const INTRINSIC_FUNCTIONS = new Set([
  'fieldnum', 'tablenum', 'classstr', 'methodstr', 'formstr', 'tablestr',
  'enumnum', 'extendedtypenum', 'identifierstr', 'literalstr', 'resourcestr',
  'ssrsreportstr', 'fieldstr', 'querystr', 'dataentitydatasourcestr',
  'formdatasourcestr', 'formcontrolstr', 'delegatestr', 'enumstr',
  'classnum', 'formnum', 'reportstr', 'menuitemactionstr', 'menuitemdisplaystr',
  'menuitemoutputstr', 'varstr', 'con2str', 'int2str', 'num2str',
]);

/** Aggregates of a select list: a later join's field list can carry them. */
const SELECT_AGGREGATES = new Set(['sum', 'avg', 'count', 'minof', 'maxof']);

/**
 * Where a where clause ends: its statement's ';' or body '{', or the next clause of
 * the select. A where clause comes before `join`, `order by`, `group by` and an index
 * hint, so the text after one of those is no longer the clause: in
 * `where a.X == b.Y join sum(Amount) from c` the `sum(` belongs to the join.
 */
const WHERE_CLAUSE_END = /[;{]|(?<!\.\s*)\b(?:join|order\s+by|group\s+by|index)\b/i;

function checkFunctionInWhere(code: string): ValidationViolation[] {
  const violations: ValidationViolation[] = [];
  // Scan masked text so function-like tokens inside strings/comments aren't flagged.
  const lines = maskStringsAndComments(code).split('\n');
  // `inWhere` tracks an open where-clause spanning multiple lines; it must close at
  // the clause's actual boundary, otherwise later unrelated code gets misattributed
  // to "inside where clause".
  let inWhere = false;
  lines.forEach((rawLine, i) => {
    const line = rawLine.trimStart();
    if (line.startsWith('//') || line.startsWith('*')) return;

    let pos = 0;
    let reported = false;
    while (pos < rawLine.length) {
      if (!inWhere) {
        // The where KEYWORD, not SysDa's `.where(...)` builder method.
        const whereRe = /(?<!\.\s*)\bwhere\b/gi;
        whereRe.lastIndex = pos;
        const whereMatch = whereRe.exec(rawLine);
        if (!whereMatch) return;
        inWhere = true;
        pos = whereMatch.index + whereMatch[0].length;
      }

      const rest = rawLine.slice(pos);
      const endMatch = WHERE_CLAUSE_END.exec(rest);
      const scanSegment = endMatch ? rest.slice(0, endMatch.index) : rest;

      // Find function calls (word followed by '(') that are not intrinsics
      const callPattern = /(#?)\b([a-zA-Z_]\w*)\s*\(/g;
      let m: RegExpExecArray | null;
      while (!reported && (m = callPattern.exec(scanSegment)) !== null) {
        if (m[1]) continue; // a macro call (#inventDimExistsJoin(...)) is not a function
        const fnName = m[2].toLowerCase();
        if (INTRINSIC_FUNCTIONS.has(fnName) || SELECT_AGGREGATES.has(fnName)) continue;
        // Skip common X++ keywords
        if (['if', 'while', 'for', 'switch', 'catch', 'str', 'int', 'new', 'where'].includes(fnName)) continue;
        violations.push({
          rule: 'SEL005',
          severity: 'warning',
          line: i + 1,
          excerpt: `${m[2]}(...) inside where clause`,
          fix: `Assign the result of ${m[2]}() to a local variable BEFORE the select statement, ` +
            'then use the variable in the where clause. ' +
            'X++ evaluates the call before the query is sent and passes its result as a value, so the ' +
            'database never applies it per row: a call meant to transform a column does not, and a local ' +
            'makes the value visible when debugging.',
        });
        reported = true; // one violation per line is enough
      }

      if (!endMatch) return;
      inWhere = false;
      pos += endMatch.index + endMatch[0].length;
    }
  });
  return violations;
}

/**
 * The class declaration that follows line `fromIdx`, skipping doc comments and blank
 * lines. Scanning the raw text found `class` inside `/// Extends the <c>X</c> class …`
 * and reported the comment as the declaration (COC003 on
 * ProjVersioningPurchaseOrder_Extension), so the search runs on masked lines where
 * comment content is blank.
 */
function classDeclarationAfter(
  maskedLines: string[],
  fromIdx: number,
  maxLookahead = 12,
): { index: number; text: string } | null {
  const end = Math.min(fromIdx + maxLookahead, maskedLines.length - 1);
  for (let j = fromIdx; j <= end; j++) {
    if (/\bclass\b/i.test(maskedLines[j])) return { index: j, text: maskedLines[j] };
  }
  return null;
}

/**
 * A method declaration header, whitespace collapsed and leading attributes removed:
 * modifiers, a return type (dotted for a .NET type), the name and the parameter list.
 * The header can span lines — a long parameter list is usually one parameter per line.
 */
const METHOD_HEADER =
  /^(?:(?:public|protected|private|internal|static|final|abstract|display|edit|server|client)\s+)*[A-Za-z_][\w.]*(?:\[\])?\s+([A-Za-z_]\w*)\s*\((.*)\)$/s;

/** The comment markers masking leaves behind; the text between them is blank. */
const COMMENT_MARKERS = /\/\/|\/\*|\*\//g;

/**
 * What can stand between the previous member and a method header: attributes, and the
 * macro lines a class declaration often ends with (`#ISOCountryRegionCodes`), which
 * have no ';' to end them.
 */
const LEADING_ATTRIBUTES_AND_MACROS = /^(?:\s*(?:\[[^\]]*\]|#\w+))*\s*/;

/**
 * The methods of masked source with their headers: the text between the previous
 * ';', '{' or '}' and the body's '{'. Uses methodBlocks, so a pasted class is split
 * into its methods.
 */
function methodsWithHeaders(masked: string): Array<{
  name: string;
  params: string;
  paramsOffset: number;
  body: string;
}> {
  const out: Array<{ name: string; params: string; paramsOffset: number; body: string }> = [];
  for (const block of methodBlocks(masked)) {
    if (masked[block.offset] !== '{') continue;
    let start = block.offset - 1;
    while (start >= 0 && !';{}'.includes(masked[start])) start--;
    // Masking blanks comment text but keeps the // and /* */ markers: drop them too.
    const raw = masked.slice(start + 1, block.offset).replace(COMMENT_MARKERS, m => ' '.repeat(m.length));
    // Drop leading attributes ([Hookable(false)], [SysObsolete('…')]), class-level
    // macro lines (#ISOCountryRegionCodes) and whitespace.
    const lead = LEADING_ATTRIBUTES_AND_MACROS.exec(raw)?.[0].length ?? 0;
    const header = raw.slice(lead).trimEnd();
    const decl = METHOD_HEADER.exec(header.replace(/\s+/g, ' '));
    if (!decl) continue;
    const open = header.indexOf('(');
    const close = header.lastIndexOf(')');
    out.push({
      name: decl[1],
      params: header.slice(open + 1, close),
      paramsOffset: start + 1 + lead + open + 1,
      body: block.text,
    });
  }
  return out;
}

/** `next foo`, and `if (next foo(` with next as the first operand. Group 1 is the method. */
const NEXT_CALL = /\bnext\s+(\w+)/gi;
const NEXT_AS_IF_CONDITION = /(?:^|[;{}])\s*if\s*\([!(\s]*next\s+(\w+)\s*\(/gi;

/** Does `pattern` find this method in the code? X++ names are case-insensitive. */
function namesMethod(code: string, pattern: RegExp, name: string): boolean {
  const wanted = name.toLowerCase();
  for (const m of code.matchAll(pattern)) if (m[1].toLowerCase() === wanted) return true;
  return false;
}

/**
 * COC001 — Default parameter value copied into CoC wrapper signature.
 * Detects: inside an [ExtensionOf] class, a method that calls `next` (a CoC wrapper)
 * and whose parameter list contains "= " (assignment default). The parameter list
 * may span lines.
 */
function checkCocDefaultParam(code: string): ValidationViolation[] {
  const violations: ValidationViolation[] = [];
  if (!/\[ExtensionOf\s*\(/i.test(code)) return violations;

  const lines = code.split('\n');
  const masked = maskStringsAndComments(code);
  for (const method of methodsWithHeaders(masked)) {
    // Only a CoC WRAPPER inherits the base signature; a brand-new method that an
    // extension class merely adds may carry defaults like any other method, and the
    // platform ships 20 such classes (HRMAbsenceCode_AppSuite_Extension.findByJobId,
    // SalesLineType_ApplicationSuite_Extension.saveStockPurchaseLine, …). The
    // distinguishing mark is a call to next inside the body.
    if (!namesMethod(method.body, NEXT_CALL, method.name)) continue;
    // Skip constructors (new()) — defaults there are intentional
    if (method.name.toLowerCase() === 'new') continue;
    // Skip parm* accessor methods (standard DataContract pattern: parmX(T _v = v))
    if (/^parm[A-Z]/.test(method.name)) continue;
    const eq = method.params.indexOf('=');
    if (eq === -1) continue;
    const line = lineNumber(masked, method.paramsOffset + eq);
    violations.push({
      rule: 'COC001',
      severity: 'error',
      line,
      excerpt: lines[line - 1]?.trim() ?? '',
      fix: 'Remove default parameter values from CoC wrapper signatures. ' +
        'The base method\'s defaults are already in effect when calling next. ' +
        'Example: "public void salute(str message)" NOT "public void salute(str message = \\"Hi\\")".',
    });
  }
  return violations;
}

/**
 * COC002 — [ExtensionOf] class not declared final.
 * Extension classes MUST be final.
 */
function checkExtensionOfNotFinal(code: string): ValidationViolation[] {
  const violations: ValidationViolation[] = [];
  const lines = code.split('\n');
  const maskedLines = maskStringsAndComments(code).split('\n');
  for (let i = 0; i < maskedLines.length; i++) {
    if (!/\[\s*ExtensionOf/i.test(maskedLines[i])) continue;
    const decl = classDeclarationAfter(maskedLines, i);
    if (!decl) continue;
    // final = a CoC class (wrappers); static = an extension-method class. Both carry
    // [ExtensionOf] and both compile — the platform ships static ones, e.g.
    // TaxCalculationAdjustment_ApplicationSuite_Extension.
    if (!/\bfinal\b/i.test(decl.text) && !/\bstatic\b/i.test(decl.text)) {
      violations.push({
        rule: 'COC002',
        severity: 'error',
        line: decl.index + 1,
        excerpt: lines[decl.index]?.trim() ?? decl.text.trim(),
        fix: 'An [ExtensionOf] class must be final (Chain of Command wrappers) or static ' +
          '(extension methods): "[ExtensionOf(...)] final class MyClass_Extension". ' +
          'Without either the compiler rejects the file.',
      });
    }
    i = decl.index;
  }
  return violations;
}

/**
 * COC003 — [ExtensionOf] class name not ending in _Extension.
 */
function checkExtensionOfNaming(code: string): ValidationViolation[] {
  const violations: ValidationViolation[] = [];
  const lines = code.split('\n');
  const maskedLines = maskStringsAndComments(code).split('\n');
  for (let i = 0; i < maskedLines.length; i++) {
    if (!/\[\s*ExtensionOf/i.test(maskedLines[i])) continue;
    const decl = classDeclarationAfter(maskedLines, i);
    if (!decl) continue;
    const m = /\bclass\s+(\w+)/i.exec(decl.text);
    // Case-insensitively: the platform itself ships
    // `[ExtensionOf(classStr(JournalCheckPost))] internal final class
    // JournalCheckPostIV_extension`, and X++ identifiers are case-insensitive, so
    // a lower-case suffix is the convention kept, not broken.
    if (m && !/_extension$/i.test(m[1])) {
      violations.push({
        rule: 'COC003',
        severity: 'error',
        line: decl.index + 1,
        excerpt: lines[decl.index]?.trim() ?? decl.text.trim(),
        fix: `Rename class to "${m[1]}_Extension". ` +
          'Extension classes must end with _Extension per MS naming guidelines.',
      });
    }
    i = decl.index;
  }
  return violations;
}

/** Global functions, not members of `Common` — unqualified on a table buffer. */
const GLOBAL_FUNCTIONS_NOT_ON_TABLE = [
  'checkFailed', 'error', 'warning', 'info', 'strFmt', 'setPrefix', 'funcName',
];

/**
 * COC005 — a Global function called as `this.<fn>()` on a table buffer.
 *
 * `this.checkFailed(...)` reads as consistent next to `this.orig()`, and xppc
 * rejects it with ClassDoesNotContainMethod. Nothing but a build caught it:
 * xppbp does not diagnose it and the symbol index resolves the name.
 *
 * Scoped to `[ExtensionOf(tableStr(...))]` — on a RunBase descendant the same
 * call is legal.
 */
function checkGlobalFunctionOnTableBuffer(code: string): ValidationViolation[] {
  const violations: ValidationViolation[] = [];
  if (!/\[ExtensionOf\s*\(\s*tableStr\s*\(/i.test(code)) return violations;

  const lines = code.split('\n');
  const masked = maskStringsAndComments(code).split('\n');
  const pattern = new RegExp(
    `\\bthis\\s*\\.\\s*(${GLOBAL_FUNCTIONS_NOT_ON_TABLE.join('|')})\\s*\\(`,
    'gi',
  );

  masked.forEach((clean, i) => {
    pattern.lastIndex = 0;
    const m = pattern.exec(clean);
    if (!m) return;
    const fn = m[1];
    violations.push({
      rule: 'COC005',
      severity: 'error',
      line: i + 1,
      excerpt: lines[i].trim(),
      fix:
        `"${fn}" is a Global function, not a method of the table buffer. The compiler rejects ` +
        `"this.${fn}(…)" with "Table '<name>' does not contain a definition for method '${fn}'". ` +
        `Call it unqualified: "${fn}(…)"` +
        (fn === 'checkFailed'
          ? ' — the idiom in a validateWrite wrapper is "ret = checkFailed(\'@Model:LabelId\');".'
          : '.'),
    });
  });

  return violations;
}

/**
 * COC006 — re-reading the record the buffer already holds, instead of `this.orig()`.
 *
 * Inside `[ExtensionOf(tableStr(X))]`, `this` IS the record: the current values are
 * its fields and the values it was fetched with are `this.orig()`, a buffer already
 * in memory. Fetching the row again by its own RecId buys nothing and costs a
 * database round trip on every write of the table — and it is not even the same
 * answer, because it reads the CURRENT stored state rather than this buffer's
 * pre-image.
 *
 * It compiles, xppbp has nothing to say about it and the build is green, so
 * nothing else in the toolchain reports it: SEL004 only sees a nested
 * `while select`, and the rest of the set is about compile failures.
 *
 * `RecId == this.RecId` is the whole signal and it is self-identifying: RecIds are
 * unique per table, so comparing another buffer's to this one's is only meaningful
 * when the other buffer is this same record. The static-find spelling
 * (`MyTable::findRecId(this.RecId)`) is the same defect and is matched too.
 *
 * severity 'warning' — the code runs and returns the right answer in the common
 * case. It is a round trip and a semantic drift, not a broken build.
 */
function checkRecordReReadInTableCoc(code: string): ValidationViolation[] {
  const violations: ValidationViolation[] = [];
  const target = /\[ExtensionOf\s*\(\s*tableStr\s*\(\s*(\w+)\s*\)/i.exec(code);
  if (!target) return violations;
  const extendedTable = target[1].toLowerCase();

  const masked = maskStringsAndComments(code);
  const lines = code.split('\n');
  const reported = new Set<number>();

  const report = (offset: number, excerptSuffix: string, spelling: string) => {
    const lineNo = lineNumber(masked, offset);
    if (reported.has(lineNo)) return;
    reported.add(lineNo);
    violations.push({
      rule: 'COC006',
      severity: 'warning',
      line: lineNo,
      excerpt: lines[lineNo - 1]?.trim() ?? excerptSuffix,
      fix:
        `This re-reads the record the buffer already holds. Inside a table CoC, ${spelling} ` +
        'the pre-image is `this.orig()` — already in memory, filled when the record was fetched — ' +
        'and the new values are `this` itself. Compare `this.MyField` against `this.orig().MyField` ' +
        'and delete the lookup: it costs a database round trip on every write of the table, and it ' +
        'returns the CURRENT stored state, not the values this buffer was fetched with. ' +
        'On an insert `this.orig()` is empty, so `this.orig().RecId == 0` is the "new record" test.',
    });
  };

  // A select whose where clause ties another buffer's RecId to this one's. The
  // where clause is usually on its own line, so the statement — up to its ';' or
  // the '{' of a while select — is the unit to scan, not the line.
  const selectRe = /\bselect\b/gi;
  const sameRecId =
    /(?:\w+\s*\.\s*RecId\s*==\s*this\s*\.\s*RecId)|(?:this\s*\.\s*RecId\s*==\s*\w+\s*\.\s*RecId)/i;
  let m: RegExpExecArray | null;
  while ((m = selectRe.exec(masked)) !== null) {
    const semi = masked.indexOf(';', m.index);
    const brace = masked.indexOf('{', m.index);
    const ends = [semi, brace].filter(i => i !== -1);
    const end = ends.length > 0 ? Math.min(...ends) : masked.length;
    const span = masked.slice(m.index, end);
    const hit = sameRecId.exec(span);
    if (hit) report(m.index + hit.index, hit[0], 'a select on the same table is never the way to it —');
  }

  // The same fetch spelled as a static find — on the extended table only. A find on
  // another table by this.RecId follows a foreign key to a different record
  // (`LedgerJournalTable_Asset::findByLedgerJournalTable(this.RecId)` in
  // LedgerJournalTableAsset_Extension), which this.orig() cannot replace.
  const findRe = /\b(\w+)\s*::\s*find\w*\s*\(([^)]*)\)/gi;
  while ((m = findRe.exec(masked)) !== null) {
    if (m[1].toLowerCase() !== extendedTable) continue;
    if (!/\bthis\s*\.\s*RecId\b/i.test(m[2])) continue;
    report(m.index, m[0], 'a find() on your own RecId is never the way to it —');
  }

  return violations;
}

/**
 * BP005 — an enum's SYMBOL feeding user-facing text.
 *
 * `enum2Symbol()` / `DictEnum.value2Symbol()` return the AOT name ('Gold'), which is
 * not a label and is never translated, so a message built from one stays English on a
 * Czech or Slovak client no matter how carefully the enum was labelled.
 *
 * NOT enum2str, which this rule used to flag: enum2str resolves the value's <Label> in
 * the session language, and the platform ships it inside checkFailed, throw error and
 * control captions. `Global::enum2Symbol` is itself `new DictEnum(_id).value2Symbol()`
 * — a separate function for the symbol only makes sense because enum2str is not it.
 * DictEnum.value2Label remains the answer when the enum type is known only at runtime.
 *
 * Scoped to the message builders (info/warning/error/checkFailed/strFmt): a symbol is
 * correct for a log line, a filename or a comparison key, and it is the only safe thing
 * to persist for an extensible enum, whose integers are assigned at deployment time.
 *
 * Matched over the call's whole argument span: in a wrapped
 * `checkFailed(strFmt("@M:Id",\n enum2Symbol(a),\n enum2Symbol(b)))` the message
 * builder and the symbol call never share a line, which a per-line scan misses.
 */
function checkEnumSymbolInMessage(code: string): ValidationViolation[] {
  const violations: ValidationViolation[] = [];
  const masked = maskStringsAndComments(code);
  const lines = code.split('\n');
  const reported = new Set<number>();

  const callRe = /\b(?:info|warning|error|checkFailed|strFmt)\s*\(/g;
  let m: RegExpExecArray | null;
  while ((m = callRe.exec(masked)) !== null) {
    // Walk from the opening paren to its match so nested calls and multi-line
    // argument lists are one span.
    let depth = 0;
    let end = m.index + m[0].length - 1;
    for (; end < masked.length; end++) {
      const ch = masked[end];
      if (ch === '(') depth++;
      else if (ch === ')') {
        depth--;
        if (depth === 0) break;
      }
    }
    const span = masked.slice(m.index, Math.min(end + 1, masked.length));

    // Both spellings: the Global wrapper and the DictEnum method it delegates to.
    const inner = /(?:\benum2Symbol|\.\s*value2Symbol)\s*\(/gi;
    let hit: RegExpExecArray | null;
    while ((hit = inner.exec(span)) !== null) {
      const lineNo = lineNumber(masked, m.index + hit.index);
      if (reported.has(lineNo)) continue;
      reported.add(lineNo);
      violations.push({
        rule: 'BP005',
        severity: 'warning',
        line: lineNo,
        excerpt: lines[lineNo - 1].trim(),
        fix:
          'This prints the enum\'s AOT name, which is never translated — the message stays English in ' +
          'every locale. Use enum2str(value) when the enum type is known at compile time; when it is ' +
          'only known at runtime, new DictEnum(enumId).value2Label(value). Keep the symbol for logs, ' +
          'filenames and anything persisted.',
      });
    }
  }

  return violations;
}

/**
 * The built-ins FN001 knows the arity of.
 *
 * Deliberately tiny, and all one family: these convert between an enum, its
 * label and its symbol, they are the ones a caller reaches for in the same
 * breath, and they do NOT agree on how many arguments they take. That is the
 * whole trap — enum2Str takes the value alone, its neighbours take an enum id
 * AND a value, so the wrong one of the pair compiles in the head and not in
 * xppc. Adding a built-in here is only safe when its arity is genuinely fixed:
 * one with an optional parameter belongs nowhere near this rule.
 */
/**
 * Extra guidance for the built-ins whose arity is a documented trap. The ARITY
 * itself is never written here — it comes from the compiler's own answer (see
 * src/knowledge/compilerFacts.ts); this map only adds the sentence that explains
 * why the wrong count looked right.
 */
const BUILTIN_ARITY_NOTES: Record<string, string> = {
  enum2str: 'enum2Str(value) — the value alone. It resolves that value\'s <Label> in the session language, which is why it needs no enum id',
  enum2symbol: 'enum2Symbol(enumNum(MyEnum), value) — enum id AND value',
  symbol2enum: 'symbol2Enum(enumNum(MyEnum), symbolString) — enum id AND symbol',
  enumnum: 'enumNum(MyEnum) — the enum TYPE name alone, not a value',
  substr: 'subStr(text, position, number) — position is 1-based',
  strfind: 'strFind(text, characters, start, count)',
  strscan: 'strScan(text, pattern, start, count)',
  conpeek: 'conPeek(container, position) — 1-based',
  condel: 'conDel(container, start, number)',
  mkdate: 'mkDate(day, month, year)',
  date2str: 'date2Str(date, sequence, day, sep1, month, sep2, year [, DateFlags]) — the 8th argument is optional',
  datetime2str: 'datetime2Str(utcdatetime [, DateFlags]) — the flags argument is optional',
  num2str: 'num2Str(value, characters, decimals, decimalSeparator, thousandSeparator)',
  fieldid2name: 'fieldId2Name(tableId, fieldId [, arrayIndex])',
  ssrsreportstr: 'ssrsReportStr(MyReport, MyDesign) — report AND design name; the design must exist inside that AxReport (scaffolded reports name it Report)',
};

/**
 * Arguments in the call whose '(' sits at `open`, or null when the parentheses
 * never close — a snippet cut mid-call is not something to have an opinion about.
 *
 * Counts top-level commas only, so a nested call or an indexer contributes none.
 * Runs on masked source, where a comma inside a string literal is already a space.
 */
function countCallArguments(masked: string, open: number): number | null {
  let parens = 0;
  let brackets = 0;
  let commas = 0;
  let hasContent = false;

  for (let i = open; i < masked.length; i++) {
    const ch = masked[i];
    if (ch === '(') { parens++; continue; }
    if (ch === ')') {
      parens--;
      if (parens === 0) return hasContent ? commas + 1 : 0;
      continue;
    }
    if (ch === '[') { brackets++; continue; }
    if (ch === ']') { brackets--; continue; }
    if (parens === 1 && brackets === 0 && ch === ',') { commas++; continue; }
    if (!/\s/.test(ch)) hasContent = true;
  }

  return null;
}

/**
 * FN001 — a fixed-arity built-in called with the wrong number of arguments.
 *
 * xppc catches every one of these, but only after a build, and that is the cost:
 * run 7b8de4ba shipped `enum2Str(this.orig().X), enum2Str(this.X)` as a 2-argument
 * call, which bought a 76 s failed compile, a repair round trip and two more
 * builds — ~9 AIU and 130 s for a mistake visible in the source as written. The
 * knowledge base offers `enum2Symbol(enumNum(…), any2Int(…))` as its only
 * conversion example, so reaching for the 2-argument shape is the documented
 * confusion, not a careless one.
 *
 * Runs on every write through inlineXppValidation, which is the point: the reply
 * to the d365fo_file call that creates the CoC class already carries the finding.
 *
 * severity 'error' — this is a compile failure, not a preference.
 */
/**
 * Words that may legally precede a predefined-function CALL. Anything else that is
 * a bare identifier in front of `name(` marks a method DECLARATION (`Type name()`).
 */
const CALL_PRECEDING_KEYWORDS = new Set([
  'return', 'if', 'while', 'for', 'switch', 'case', 'throw', 'else', 'do', 'and', 'or',
  'not', 'select', 'where', 'join', 'setting', 'by', 'in', 'next', 'new', 'super', 'print',
]);

/**
 * Does this source declare a local function (or a method) with that name?
 *
 * X++ resolves a bare call in three places, in the order the compiler's own error
 * text lists them: a predefined function, a static on Global, "nor a previously
 * defined local function". A local function therefore SHADOWS a predefined name,
 * and its signature is the one that counts — so any arity claim about the
 * predefined version is wrong for the rest of that source.
 *
 * Deliberately file-wide rather than scope-accurate: this decides whether to STAY
 * SILENT, and for an error-severity rule the safe direction is silence.
 */
function declaresLocalFunction(masked: string, name: string): boolean {
  const re = new RegExp(
    String.raw`\b(?:void|int|int64|str|boolean|real|container|date|utcdatetime|anytype|guid|` +
    String.raw`[A-Z]\w*)\s+${name}\s*\([^)]*\)\s*[\r\n]*\s*\{`,
    'i',
  );
  return re.test(masked);
}

/**
 * The end of the text before `index`, without trailing white space. A window, because a
 * pattern anchored with `$` tries every start position: on a 370 kB class the arity rule
 * took 7 s that way.
 */
function textBefore(masked: string, index: number): string {
  let end = index;
  while (end > 0 && /\s/.test(masked[end - 1])) end--;
  return masked.slice(Math.max(0, end - 120), end);
}

function checkBuiltinArity(code: string): ValidationViolation[] {
  const violations: ValidationViolation[] = [];
  const masked = maskStringsAndComments(code);
  const lines = code.split('\n');

  const localFunctions = new Map<string, boolean>();

  const callRe = /\b([A-Za-z_]\w*)\s*\(/g;
  let m: RegExpExecArray | null;
  while ((m = callRe.exec(masked)) !== null) {
    const called = m[1];
    const intrinsic = intrinsicInfo(called);
    const runtime = intrinsic ? null : runtimeFunctionInfo(called);
    const unknown = !intrinsic && !runtime && isUnknownFunction(called);
    if (!intrinsic && !runtime && !unknown) continue;
    // Variadic — the compiler has no count to check (strFmt, conIns, max, min).
    if (runtime && runtime.arity.max === 'variadic') continue;
    // `something.enum2Str(…)` is a method on another type, not the global.
    const before = textBefore(masked, m.index);
    if (before.endsWith('.')) continue;
    // `MyClass::year(…)` is that class's own static; only Global:: shares the
    // predefined names.
    if (before.endsWith('::') && !/\bGlobal\s*::$/.test(before)) continue;
    // A DECLARATION, not a call: `public IntEditAdaptor Year()` in a form adaptor
    // reads as a call to the predefined year() unless the preceding token is
    // recognised as a type name. In a call the previous token is an operator, a
    // separator or a statement keyword — never a bare identifier.
    const prevToken = /[A-Za-z_]\w*$/.exec(before)?.[0];
    if (prevToken && !CALL_PRECEDING_KEYWORDS.has(prevToken.toLowerCase())) continue;
    // `new Info()` is a constructor, not a call to the predefined info(). `new` has
    // to stay in the keyword set above (it precedes real calls too), so the
    // constructor form is excluded here.
    if (prevToken?.toLowerCase() === 'new') continue;
    // A LOCAL FUNCTION shadows a predefined name, and the compiler says so in its
    // own error text: "…nor a previously defined local function". BatchRun declares
    // `void info() { … }` and then calls `info();` with no arguments, which FN001
    // read as the predefined info() being called with too few.
    let isLocal = localFunctions.get(called);
    if (isLocal === undefined) {
      isLocal = declaresLocalFunction(masked, called);
      localFunctions.set(called, isLocal);
    }
    if (isLocal) continue;

    const lineNo = lineNumber(masked, m.index);
    const excerpt = lines[lineNo - 1].trim();

    if (unknown) {
      violations.push({
        rule: 'FN002',
        severity: 'error',
        line: lineNo,
        excerpt,
        fix:
          `${called} is not a predefined function on this platform (xppc ${COMPILER_VERSION}): ` +
          `"The name '${called}' does not denote a predefined function, a static method on the Global ` +
          'class nor a previously defined local function". It reads as one because AX 2012 had it — ' +
          'call get_knowledge(topic="runtime-functions") for the function that replaced it.',
      });
      continue;
    }

    const actual = countCallArguments(masked, m.index + m[0].length - 1);
    if (actual === null) continue;

    const note = BUILTIN_ARITY_NOTES[called.toLowerCase()];
    if (intrinsic) {
      if (actual === intrinsic.args) continue;
      violations.push({
        rule: 'FN001',
        severity: 'error',
        line: lineNo,
        excerpt,
        fix:
          `${intrinsic.name} is a compile-time intrinsic taking ${intrinsic.args} argument(s); ` +
          `${actual} given.${note ? ` ${note}.` : ''}`,
      });
      continue;
    }

    const arity = runtime!.arity;
    if (acceptsArgumentCount(arity, actual)) continue;
    const expected = arity.max === 'variadic' ? arity.min : arity.max;
    violations.push({
      rule: 'FN001',
      severity: 'error',
      line: lineNo,
      excerpt,
      fix:
        `${runtime!.name} takes ${describeArity(arity)}; ${actual} given. xppc rejects this with ` +
        `"'${runtime!.name}' expects ${expected} argument(s), but ${actual} specified"` +
        (actual < arity.min ? ` or "is missing argument ${arity.min}"` : '') +
        `.${note ? ` ${note}.` : ''}`,
    });
  }

  return violations;
}

/**
 * COC004 — `next` not reached exactly once and unconditionally (compiler SYS10028).
 *
 * The X++ compiler rejects a CoC method whose `next` sits inside an `if`, is called
 * twice, or can be skipped by an earlier `return`. It is the one CoC mistake that
 * looks completely reasonable as ordinary X++ — `if (ret) { ret = next foo(); }` is
 * how you would write a short-circuit anywhere else — and neither run_bp_check nor
 * the reference checks catch it, because xppbp does not diagnose it and every symbol
 * in the method resolves fine. Only a build did, which meant it was only ever found
 * by whoever remembered to run one.
 *
 * Brace depths are counted on the masked copy, so a '{' inside a literal or a doc
 * comment cannot shift the method boundaries.
 *
 * Only a block whose header branches or loops makes `next` conditional. A `try`,
 * `finally` or `using` block runs its body unconditionally, and the compiler accepts
 * `next` there: counting every block deeper than the method body reported 66 shipped
 * CoC methods that compile (QMSCaseDetailBase_Extension.insert, try/finally) as
 * SYS10028 errors. `catch` stays conditional — its body runs only on an exception.
 */
const COC_CONDITIONAL_BLOCK = /\b(if|else|while|for|do|switch|case|default|catch)\b/;

/**
 * Answers whether a method of a class or table is [Replaceable]: true or false when
 * the index knows the type, undefined when it cannot tell.
 */
export type ReplaceableLookup = (owner: string, method: string) => boolean | undefined;

/** What a rule may use beyond the source: lookups backed by the symbol index. */
export interface RuleContext {
  isReplaceable?: ReplaceableLookup;
  /** Does the type, or an ancestor, declare the method? undefined when the index cannot tell. */
  declaresMethod?: ReplaceableLookup;
}

/**
 * The ExtensionOf targets whose wrappers the compiler does not hold to SYS10028: a
 * form and its nested concepts. Shipped form extensions call `next` conditionally or
 * after a return and compile (GUPRetailPeriodicDiscountFormRuleHeaderDS_Extension.write,
 * MCRReturnRecap_GlobalUnifiedPricing_Extension.getSalesOrderTotals), so for them
 * COC004 is advice. Microsoft still asks for an unconditional `next` there.
 */
const COC_FORM_TARGET = /^form(?:|datasource|control|datafield)str$/i;

function checkCocNextUnconditional(code: string, ctx?: RuleContext): ValidationViolation[] {
  const violations: ValidationViolation[] = [];
  if (!/\[ExtensionOf\s*\(/i.test(code)) return violations;

  const target = /\[\s*ExtensionOf\s*\(\s*(\w+)\s*\(\s*(\w+)/i.exec(maskStringsAndComments(code));
  const targetKind = target?.[1] ?? '';
  const targetName = target?.[2] ?? '';
  const formTarget = COC_FORM_TARGET.test(targetKind);
  const classOrTable = /^(?:classstr|tablestr)$/i.test(targetKind);

  const lines = code.split('\n');
  const masked = maskStringsAndComments(code).split('\n');

  let depth = 0;
  // One entry per block open inside the current method body: does its header branch?
  const blocks: boolean[] = [];
  // Text since the last '{', '}' or ';' — the header of the next block, which can span
  // lines: in `if (a\n && b)\n{` the line above the brace holds no `if`, and taking only
  // that line made the block unconditional and its `next` pass.
  let pendingHeader = '';
  let classBodyDepth: number | null = null;
  // The method currently being walked, if any.
  let method: { name: string; line: number; bodyDepth: number; nexts: Array<{ line: number; excerpt: string; conditional: boolean }>; earlyReturn: number | null } | null = null;

  const closeMethod = (): void => {
    if (!method) return;
    const { name, nexts, earlyReturn } = method;

    // The compiler does not enforce `next` on a [Replaceable] base method: the
    // wrapper may skip it. 39 shipped wrappers rely on that
    // (PurchCalcTax_PurchReq_GTE_Extension.calcTax). Only the index can tell.
    const replaceable = classOrTable && targetName
      ? ctx?.isReplaceable?.(targetName, name)
      : undefined;
    if (replaceable === true) {
      method = null;
      return;
    }
    const severity: 'error' | 'warning' = formTarget ? 'warning' : 'error';
    const formNote = formTarget
      ? ' The compiler does not hold form, form data source, control and data field wrappers to this ' +
        '(shipped form extensions skip next), but skipping it skips the kernel method and every ' +
        'other wrapper, and Microsoft asks for an unconditional next there too.'
      : '';
    const replaceableNote = classOrTable && replaceable === undefined
      ? ` This does not apply when the base method is [Replaceable]: check it with ` +
        `get_object_info("${targetName}"), or run validate_code with the symbol index available.`
      : '';

    // No `next` at all. Only a wrapper needs one, so the target must be known to have the
    // method: a data method every table has, or a row in the index.
    if (nexts.length === 0 && classOrTable && targetName) {
      const tableMethod = /^tablestr$/i.test(targetKind) ? lookupTableDataMethod(name) : undefined;
      const wraps = (tableMethod !== undefined && tableMethod.cocEligible !== false)
        || ctx?.declaresMethod?.(targetName, name) === true;
      if (wraps) {
        violations.push({
          rule: 'COC004',
          severity: 'error',
          line: method.line,
          excerpt: `${targetName}.${name}`,
          fix:
            `${targetName} has a method ${name}, so this one wraps it, and it never calls "next ${name}(…)": ` +
            '"Chain of command method must contain one next call". Call it exactly once, outside any condition. ' +
            'If you meant a method of your own, give it another name.' + replaceableNote,
        });
      }
    }

    for (const n of nexts) {
      if (n.conditional) {
        violations.push({
          rule: 'COC004',
          severity,
          line: n.line,
          excerpt: n.excerpt,
          fix:
            `"next ${name}" is inside a conditional block. The compiler rejects this with ` +
            'SYS10028 "Call to \'next\' should be done only once and unconditionally". ' +
            `Call it as the first statement instead — "ret = next ${name}();" — then apply the ` +
            'business rule afterwards and use "ret = checkFailed(\'@Model:Label\')" to fail the write.' +
            formNote + replaceableNote,
        });
      }
    }

    if (nexts.length > 1) {
      violations.push({
        rule: 'COC004',
        severity,
        line: nexts[1].line,
        excerpt: nexts[1].excerpt,
        fix:
          `"next ${name}" is called ${nexts.length} times in one CoC method; SYS10028 allows exactly one. ` +
          'Store the single result in a local and reuse it.' + formNote,
      });
    }

    if (earlyReturn !== null && nexts.length > 0 && earlyReturn < nexts[0].line) {
      violations.push({
        rule: 'COC004',
        severity,
        line: earlyReturn,
        excerpt: lines[earlyReturn - 1].trim(),
        fix:
          `This "return" can skip "next ${name}" below it, so the call is not unconditional (SYS10028). ` +
          `Call "next ${name}" first, then let the rule decide the return value.` +
          formNote + replaceableNote,
      });
    }

    method = null;
  };

  for (let i = 0; i < lines.length; i++) {
    const clean = masked[i] ?? '';
    const depthAtLineStart = depth;

    if (classBodyDepth === null && /\bclass\b/i.test(clean) && clean.includes('{')) {
      classBodyDepth = depthAtLineStart + 1;
    } else if (classBodyDepth === null && /\bclass\b/i.test(clean)) {
      // Brace on the following line — the class body opens one deeper than here.
      classBodyDepth = depthAtLineStart + 1;
    }

    if (method) {
      // X++ names are case-insensitive: `next Insert()` calls insert.
      if (namesMethod(clean, NEXT_CALL, method.name)) {
        // `if (next foo())` (also `!next`, or next as the first operand) evaluates the
        // call on every path: the condition always runs, and the compiler accepts it.
        // Not `else if`, and not after `&&`/`||`, which short-circuit past it.
        const nextIsIfCondition = namesMethod(clean, NEXT_AS_IF_CONDITION, method.name);
        method.nexts.push({
          line: i + 1,
          excerpt: lines[i].trim(),
          // Inside an open if/while/switch/catch block, or the same-line form
          // "if (ret) ret = next foo();", which never opens a block.
          conditional: blocks.includes(true) ||
            (!nextIsIfCondition && /\b(if|while|for|switch|case)\b/.test(clean)),
        });
      } else if (
        method.earlyReturn === null &&
        depthAtLineStart > method.bodyDepth &&
        /\breturn\b/.test(clean)
      ) {
        method.earlyReturn = i + 1;
      }
    }

    let segmentStart = 0;
    for (let c = 0; c < clean.length; c++) {
      const ch = clean[c];
      if (ch === '{') {
        // A method body opens at class-body depth. Its header is the text since the
        // last ';', '{' or '}', which spans lines when the parameter list does.
        if (!method && classBodyDepth !== null && depth === classBodyDepth) {
          const header = `${pendingHeader} ${clean.slice(segmentStart, c)}`
            .replace(COMMENT_MARKERS, ' ')
            .replace(LEADING_ATTRIBUTES_AND_MACROS, '')
            .replace(/\s+/g, ' ')
            .trim();
          const decl = METHOD_HEADER.exec(header);
          if (decl && decl[1].toLowerCase() !== 'new') {
            method = { name: decl[1], line: i + 1, bodyDepth: classBodyDepth + 1, nexts: [], earlyReturn: null };
          }
        }
        depth++;
        if (method && depth > method.bodyDepth) {
          blocks.push(COC_CONDITIONAL_BLOCK.test(`${pendingHeader} ${clean.slice(segmentStart, c)}`));
        }
        segmentStart = c + 1;
        pendingHeader = '';
      } else if (ch === '}') {
        if (method && depth > method.bodyDepth) blocks.pop();
        depth--;
        if (method && depth < method.bodyDepth) {
          closeMethod();
          blocks.length = 0;
        }
        segmentStart = c + 1;
        pendingHeader = '';
      } else if (ch === ';') {
        segmentStart = c + 1;
        pendingHeader = '';
      }
    }
    pendingHeader += ` ${clean.slice(segmentStart)}`;
  }
  closeMethod();

  return violations;
}

/**
 * BP001 — Hardcoded string literal in info/warning/error/checkFailed.
 * Flags: info("literal") — must use label @Module:LabelId.
 * Excludes strFmt(labelRef, ...) and calls where the first arg is a label ref (@...).
 */
function checkHardcodedStrings(code: string): ValidationViolation[] {
  const violations: ValidationViolation[] = [];
  const lines = code.split('\n');
  lines.forEach((rawLine, i) => {
    const line = rawLine.trimStart();
    if (line.startsWith('//') || line.startsWith('*')) return;
    // Match: info("...") / warning('...') / error("...") / checkFailed("...")
    // where the first argument is a raw string (not starting with @).
    // Both quote styles count — the platform writes single-quoted literals as often
    // as double-quoted ones. The lookbehind keeps the rule off member calls such as
    // AifChangeTrackingEventSource::…Info("…") and this.error(…) on a logger: only
    // the Global functions carry the label obligation.
    const pattern = /(?<![.\w:])(?:info|warning|error|checkFailed)\s*\(\s*(["'])(?!@)([^"']{1,200})\1/gi;
    let m: RegExpExecArray | null;
    while ((m = pattern.exec(rawLine)) !== null) {
      violations.push({
        rule: 'BP001',
        // xppc compiles a hardcoded string; xppbp reports BPErrorLabelIsText.
        severity: 'warning',
        line: i + 1,
        excerpt: m[0].trim(),
        fix: 'Replace the hardcoded string with a label reference: info("@ModelName:LabelId"). ' +
          'Call labels(action="search") to find an existing label, or labels(action="create") if none exists; ' +
          'labels(action="create", params={externalize:"<object XML path>"}) does every one of a stored object (dry run first). ' +
          'Hardcoded strings fail BPErrorLabelIsText.',
      });
    }
  });
  return violations;
}

/**
 * BP002 — doInsert/doUpdate/doDelete usage outside a comment that marks it as intentional.
 * These bypass insert/update/delete overrides and event handlers.
 *
 * Not in a SysTest test class, where do* is how a fixture is set up without running
 * the table's own logic (82 of the 359 shipped test classes do it). The source shows
 * a few of them; validateXppTool asks the index for the rest (testClassContext.ts).
 */
function checkDoMethods(code: string): ValidationViolation[] {
  if (isTestClassSource(maskStringsAndComments(code))) return [];
  return matchAll(
    code,
    /\.\s*do(?:Insert|Update|Delete)\s*\(\s*\)/gi,
    'BP002',
    'warning',
    'doInsert/doUpdate/doDelete bypasses overridden methods and event handlers. ' +
    'Use insert()/update()/delete() in production code. ' +
    'Reserve do* variants for data-fix / migration scripts and add a comment explaining why.',
  );
}

/**
 * BP003 — Generic doc-comment that just repeats the class/method name.
 * Patterns detected:
 *   /// ClassName class.
 *   /// methodName.
 *   /// ClassName class
 *   /// TODO: Add class description here.
 */
function checkGenericDocComment(code: string): ValidationViolation[] {
  const violations: ValidationViolation[] = [];
  const lines = code.split('\n');
  // Look for <summary> blocks whose content is just "Foo class" or "foo."
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].trim();
    if (!l.startsWith('///')) continue;
    // Detect "/// SomeName class." or "/// SomeName class" patterns
    if (/^\/\/\/\s+\w+\s+(?:class|method|table|form|enum|edt|query|view)\.?\s*$/i.test(l)) {
      violations.push({
        rule: 'BP003',
        severity: 'warning',
        line: i + 1,
        excerpt: l,
        fix: 'Replace the generic doc-comment with a meaningful description of what the class/method does. ' +
          'Example: "/// Validates the record before it is written to the database." ' +
          'Generic comments like "/// MyClass class." fail BPXmlDocNoDocumentationComments.',
      });
    }
    // Detect single-word comment that exactly matches the next class/method name
    // e.g.: /// validateWrite.  followed by  public boolean validateWrite()
    const singleWord = /^\/\/\/\s+(\w+)\.?\s*$/.exec(l);
    if (singleWord && i + 1 < lines.length) {
      const nextCode = lines[i + 1].trim();
      if (nextCode.includes(singleWord[1] + '(') || nextCode.includes(singleWord[1] + ' ')) {
        violations.push({
          rule: 'BP003',
          severity: 'warning',
          line: i + 1,
          excerpt: l,
          fix: `Replace "/// ${singleWord[1]}." with a sentence describing what this member does. ` +
            'Repeating the method name as the doc-comment fails BPXmlDocNoDocumentationComments.',
        });
      }
    }
  }
  return violations;
}

/**
 * RPT103 — a report parameter's UserVisibility carries a value the platform does
 * not know.
 *
 * A census of all 1,057 AxReport documents on a complete install found exactly
 * TWO values across 8,977 parameters: `Hidden` (8,972) and `Internal` (5). There
 * is no `Visible`; a parameter the user should see simply omits the element.
 *
 * The reason this is worth a rule rather than a footnote is the failure mode.
 * An unknown value in a metadata element is DROPPED by the deserializer without
 * a word — the shape this repo has been bitten by before (see the element-order
 * rules XML006/XML010). So a parameter written `<UserVisibility>Visible</…>` to
 * make it visible does become visible; one written `True` or `Yes` to hide it
 * does NOT get hidden, the build is green, and the dialog shows an internal
 * parameter to the user. Nothing else in the toolchain looks at this file.
 *
 * WARNING, not error, and deliberately: the census proves the two values are the
 * only ones SHIPPED, which is not the same as proving the platform rejects a
 * third. A warning is what that evidence supports.
 */
function checkReportParameterVisibility(code: string): ValidationViolation[] {
  const violations: ValidationViolation[] = [];
  const lines = code.split('\n');
  const KNOWN = new Set(['hidden', 'internal']);

  for (const m of code.matchAll(/<UserVisibility>\s*([^<]*?)\s*<\/UserVisibility>/g)) {
    const value = m[1];
    if (KNOWN.has(value.toLowerCase())) continue;
    const lineNo = lineNumber(code, m.index ?? 0);
    violations.push({
      rule: 'RPT103',
      severity: 'warning',
      line: lineNo,
      excerpt: lines[lineNo - 1]?.trim() ?? m[0],
      fix:
        `UserVisibility="${value}" is not a value shipped metadata uses. Across 1,057 AxReport documents ` +
        'and 8,977 parameters the only values are Hidden (8,972) and Internal (5) — a VISIBLE parameter ' +
        'omits the element entirely. An unrecognised value is dropped silently by the deserializer, so a ' +
        'parameter you meant to hide is shown to the user with a perfectly green build.',
    });
  }
  return violations;
}

/**
 * XML001 — AxTable XML missing an index with <AlternateKey>Yes</AlternateKey>.
 * Warning, not error: xppbp raises BPCheckAlternateKeyAbsent as a warning and the
 * table still builds. As an error it made a legitimately single-index table
 * unsatisfiable (eval #7).
 */
function checkMissingAlternateKey(code: string): ValidationViolation[] {
  const violations: ValidationViolation[] = [];
  // A table EXTENSION inherits the base table's alternate key — it must not be
  // required to declare its own. Only full AxTable definitions need one.
  if (/<AxTableExtension[\s>]/.test(code)) return violations;
  if (!code.includes('<AxTable')) return violations;
  // Temporary tables need none: of 1,933 shipped ones 1,766 have no alternate key.
  if (/<TableType>\s*(?:TempDB|InMemory)\s*<\/TableType>/i.test(code)) return violations;
  // Check that at least one index declares AlternateKey = Yes
  if (!/<AlternateKey>\s*Yes\s*<\/AlternateKey>/i.test(code)) {
    violations.push({
      rule: 'XML001',
      severity: 'warning',
      excerpt: '<AxTable> — no index with <AlternateKey>Yes</AlternateKey>',
      fix: 'Add an <AxTableIndex> with <AlternateKey>Yes</AlternateKey> unless the table ' +
        'deliberately has none — xppbp reports BPCheckAlternateKeyAbsent as a warning and ' +
        'the table still builds. generate_object(mode="scaffold") adds one via buildPrimaryKeyIndex.',
    });
  }
  return violations;
}

/**
 * TTS001 — Unbalanced ttsbegin / ttscommit.
 * Counts (on masked code) ttsbegin vs ttscommit. A mismatch usually means a
 * missing commit (transaction left open) or a stray commit. ttsabort lives in
 * catch blocks and is not required to balance the static count.
 */
function checkUnbalancedTts(code: string): ValidationViolation[] {
  const masked = maskStringsAndComments(code);

  // Count per method. Counting across the whole text conflated separate methods and
  // reported 21 shipped classes as unbalanced: one method opening two transactions and
  // another closing three is not a defect. methodBlocks splits a pasted class into its
  // methods; taking each top-level block instead left a whole class as one block.
  type Region = { line: number; begins: number; commits: number; aborts: number };
  const count = (text: string, re: RegExp) => (text.match(re) ?? []).length;
  const maskedLines = masked.split('\n');
  // The method's declaration line: the line of its '{', or the line above when the
  // brace stands alone.
  const declarationLine = (offset: number): number => {
    let line = lineNumber(masked, offset);
    if (maskedLines[line - 1]?.trim() === '{') {
      for (let up = line - 1; up >= 1; up--) {
        if (maskedLines[up - 1].trim() !== '') { line = up; break; }
      }
    }
    return line;
  };
  const regions: Region[] = methodBlocks(masked).map(b => ({
    line: declarationLine(b.offset),
    begins: count(b.text, /\bttsbegin\b/gi),
    commits: count(b.text, /\bttscommit\b/gi),
    aborts: count(b.text, /\bttsabort\b/gi),
  }));

  const violations: ValidationViolation[] = [];
  for (const r of regions) {
    if (r.begins === 0 && r.commits === 0) continue;
    if (r.begins === r.commits) continue;
    // ttsabort closes a transaction too, so a guard clause that aborts on one path
    // legitimately leaves fewer commits than begins.
    if (r.begins > r.commits && r.begins <= r.commits + r.aborts) continue;
    violations.push({
      rule: 'TTS001',
      severity: 'warning',
      line: r.line,
      excerpt: `ttsbegin × ${r.begins}, ttscommit × ${r.commits}` +
        (r.aborts ? `, ttsabort × ${r.aborts}` : ''),
      fix: 'Balance every ttsbegin with a matching ttscommit (or a ttsabort on the failure path). ' +
        'An unmatched ttsbegin leaves the transaction open; an unmatched ttscommit throws at runtime.',
    });
  }
  return violations;
}

/**
 * BP004 — Developer-only statements left in code (pause / print).
 * These block the AOS / write to the console and must not ship.
 */
function checkDevArtifacts(code: string): ValidationViolation[] {
  return matchAll(
    maskStringsAndComments(code),
    /^\s*(?:print|breakpoint)\b/gm,
    'BP004',
    'warning',
    'Remove developer-only statements (print / breakpoint) before shipping — they still ' +
    'compile but go nowhere useful in the cloud. Use the Infolog (info/warning) or telemetry.',
  );
}

/**
 * BP006 — statements that were REMOVED from the language.
 *
 * pause, window, tableLock and changeSite are no longer keywords (they are absent
 * from the parser's reserved-word set), so xppc does not report them as deprecated:
 * it reports a syntax error, and the message names the token rather than the
 * statement — "Invalid token '10'" for `window 10, 10;`, "does not denote a class,
 * a table, or an extended data type" for `tableLock T;`. Code carried over from AX
 * 2012 fails here first, and the message does not say why.
 */
function checkRemovedStatements(code: string): ValidationViolation[] {
  const masked = maskStringsAndComments(code);
  const violations: ValidationViolation[] = [];
  const removed: Array<{ re: RegExp; fix: string }> = [
    {
      re: /^\s*pause\s*;/gm,
      fix: 'pause was removed from X++ (xppc: "Invalid token \';\'"). Delete it — a batch or ' +
        'a service has no console to pause.',
    },
    {
      re: /^\s*window\s+\d/gm,
      fix: 'window was removed from X++ (xppc: "Invalid token"). Delete it together with the ' +
        'print statements it sized.',
    },
    {
      re: /^\s*tableLock\b/gm,
      fix: 'tableLock was removed from X++ (xppc: "The name \'tableLock\' does not denote a class, ' +
        'a table, or an extended data type"). Use the select lock hints (pessimisticLock, ' +
        'optimisticLock) or a transaction scope.',
    },
    {
      re: /\bchangeSite\s*\(/gi,
      fix: 'changeSite was removed from X++ (xppc: "\';\' expected"). Use changeCompany, or set ' +
        'the site through the record\'s InventDim.',
    },
  ];
  for (const r of removed) {
    violations.push(...matchAll(masked, r.re, 'BP006', 'error', r.fix));
  }
  return violations;
}

/**
 * MAC001 — a precompiler directive written without its dot.
 *
 * `#define X(1)` does not define anything: the precompiler reads `#define` as a
 * macro REFERENCE, and the failure surfaces far away as "The macro 'define' is not
 * defined". Every directive that names a macro takes the dot form (#define.Name,
 * #localmacro.Name, #macrolib.Library, #if.Name, #ifnot.Name, #undef.Name).
 */
function checkMacroDirectiveForm(code: string): ValidationViolation[] {
  return matchAll(
    code,
    /^\s*#(define|localmacro|macro|macrolib|globaldefine|globalmacro|if|ifnot|undef|defInc|defDec)\s+\w/gim,
    'MAC001',
    'error',
    'Precompiler directives that name a macro use a DOT, not a space: "#define.MyMacro(42)", ' +
    '"#localmacro.MyBlock", "#macrolib.MyLibrary", "#if.MyMacro". Written with a space the ' +
    'precompiler reads the directive as a macro reference and reports ' +
    '"The macro \'define\' is not defined".',
    false,
  );
}

/**
 * CS001 — C# constructs that do not exist in X++.
 *
 * Every one of these is a guaranteed compile failure that reads perfectly
 * naturally to anyone who writes C# all day, which is exactly why they slip
 * into generated X++: string interpolation, lambdas, foreach, ?? and the
 * `string` type name. The fix message carries the X++ equivalent so the
 * repair is one edit, not a search.
 */
function checkCSharpIsms(code: string): ValidationViolation[] {
  const masked = maskStringsAndComments(code);
  const violations: ValidationViolation[] = [];
  const patterns: Array<{ re: RegExp; fix: string }> = [
    {
      re: /\$"/g,
      fix: 'X++ has no string interpolation ($"…") — use strFmt("%1 / %2", a, b).',
    },
    {
      re: /=>/g,
      fix: 'X++ has no lambdas/anonymous methods (=>) — use a named (private) method, or a delegate plus an eventhandler subscription.',
    },
    {
      re: /\bforeach\b/g,
      fix: 'X++ has no foreach — iterate collections with their Enumerator (while (en.moveNext()) { en.current(); }) and tables with while select.',
    },
    {
      re: /\?\?/g,
      fix: 'X++ has no null-coalescing operator (??) — value types hold null-EQUIVALENT values (0, empty string, 1900-01-01); test explicitly.',
    },
    {
      // `x ? .5 : 1` is a real.
      re: /\?\.(?!\d)/g,
      fix: 'X++ has no null-conditional operator (?.) — test first: if (obj) { obj.method(); }.',
    },
    {
      re: /\bstring\s+\w+\s*[;=]/g,
      fix: 'The X++ string type is str (or an EDT) — "string" is C#.',
    },
    {
      // xppc: "The name 'bool' does not denote a class, a table, or an extended data type."
      re: /\b(?:bool|decimal|double|long|uint)\s+\w+\s*[;=,)]/g,
      fix: 'C# primitive names do not exist in X++: use boolean, real, int64 and int. ' +
        'There are no unsigned types.',
    },
    {
      // xppc: "';' expected." — X++ has no override/virtual; every non-final
      // instance method is virtual and redeclaring the signature overrides it.
      re: /\b(?:public|protected|private|internal)\s+(?:override|virtual)\b/g,
      fix: 'X++ has no override/virtual keywords — redeclare the method with the same signature ' +
        'to override it, and mark it final to forbid further overriding.',
    },
    {
      // xppc: "Conflicting modifiers 'protected private'."
      re: /\bprivate\s+protected\b/g,
      fix: 'private protected is not an X++ access combination ("Conflicting modifiers"). ' +
        'protected internal does compile.',
    },
    // NO generics rule. `List<str>` fails in a sandbox model with "The name 'List<str>'
    // does not denote a class, a table, or an extended data type" — but that is a
    // RESOLUTION failure, not a syntax one ("Class 'List<str>' was not found. Are you
    // missing a module reference?"), and ApplicationSuite ships
    // `private List<str> operatingUnitNumbers;` plus
    // `Microsoft.Dynamics.Ax.Xpp.FormObservable<int> tracker;`. An offline rule cannot
    // tell which references a model has, so this one would report Microsoft's own
    // compiling code. It stays knowledge (xpp-class-rules) until a probe explains
    // which reference makes the bare form resolve.
    {
      // xppc: "')' expected." — the catch variable must be DECLARED first and then
      // named alone: `System.Exception ex; … catch (ex)`.
      re: /\bcatch\s*\(\s*(?:System|Microsoft)\.[\w.]+\s+\w+\s*\)/g,
      fix: 'X++ cannot declare the exception variable in the catch: declare it first ' +
        '("System.ArgumentException ex;") and write catch (ex).',
    },
  ];
  // A `using` ALIAS makes a C#-looking name legal X++. GlobalUnifiedPricing ships
  // 448 files that open with
  //     using string  = System.String;
  //     using decimal = System.Decimal;
  // and then declare `public string ConstructGroupKey(...)` — which compiles,
  // because `string` now denotes a CLR type. Flagging those was 3 error-severity
  // findings on shipped code, and the same alias form is what dotnet-interop teaches.
  const aliased = new Set(
    [...masked.matchAll(/\busing\s+([A-Za-z_]\w*)\s*=/g)].map(m => m[1].toLowerCase()),
  );

  for (const p of patterns) {
    for (const v of matchAll(masked, p.re, 'CS001', 'error', p.fix)) {
      const name = /^([A-Za-z_]\w*)/.exec(v.excerpt)?.[1]?.toLowerCase();
      if (name && aliased.has(name)) continue;
      violations.push(v);
    }
  }
  return violations;
}

/**
 * TTS002 — a catch inside an open ttsbegin/ttscommit scope that can never fire.
 *
 * Inside a transaction only Exception::UpdateConflict and
 * Exception::DuplicateKeyException are deliverable to an INNER catch, and only
 * when named explicitly — everything else aborts the transaction and unwinds
 * to the first catch OUTSIDE the tts block. A bare `catch` inside tts is the
 * classic shape (see the WRONG example in the transactions knowledge topic):
 * it looks defensive and is dead code.
 *
 * Depth is approximated by counting ttsbegin minus ttscommit/ttsabort before
 * the catch on the masked source — heuristic, hence warning severity.
 */
function checkCatchInsideTts(code: string): ValidationViolation[] {
  const masked = maskStringsAndComments(code);
  if (!/\bttsbegin\b/i.test(masked)) return [];
  const violations: ValidationViolation[] = [];
  const catchRe = /\bcatch\b\s*(?:\(([^)]*)\))?/g;
  let m: RegExpExecArray | null;
  while ((m = catchRe.exec(masked)) !== null) {
    const before = masked.slice(0, m.index);
    const depth =
      (before.match(/\bttsbegin\b/gi)?.length ?? 0) -
      (before.match(/\bttscommit\b/gi)?.length ?? 0) -
      (before.match(/\bttsabort\b/gi)?.length ?? 0);
    if (depth <= 0) continue;
    const filter = m[1] ?? '';
    if (/(?:UpdateConflict|DuplicateKeyException)\b/i.test(filter) && !/NotRecovered/i.test(filter)) continue;
    violations.push({
      rule: 'TTS002',
      severity: 'warning',
      line: lineNumber(code, m.index),
      excerpt: m[0].trim() || 'catch',
      fix:
        'Inside an open transaction only Exception::UpdateConflict and Exception::DuplicateKeyException reach an inner catch, ' +
        'and only when named explicitly — this catch is dead code; every other exception unwinds to the first catch OUTSIDE the tts block. ' +
        'Move the try/catch outside ttsbegin/ttscommit (knowledge topic: transactions).',
    });
  }
  return violations;
}

/**
 * TTS003 — `retry` with no visible guard in its catch block.
 *
 * retry jumps back to the START of the try block and discards the infolog
 * entries logged since try entry; on a deterministic error an unguarded retry
 * loops forever. The heuristic asks only that the catch block containing the
 * retry shows SOME guard shape (a counter ++/+=, or an if) before it.
 */
function checkUnguardedRetry(code: string): ValidationViolation[] {
  const masked = maskStringsAndComments(code);
  const violations: ValidationViolation[] = [];
  const retryRe = /\bretry\s*;/g;
  let m: RegExpExecArray | null;
  while ((m = retryRe.exec(masked)) !== null) {
    const before = masked.slice(0, m.index);
    const catchIdx = before.search(/\bcatch\b(?![\s\S]*\bcatch\b)/);
    if (catchIdx === -1) continue; // retry outside catch — the compiler rejects it
    const segment = masked.slice(catchIdx, m.index);
    if (/(\+\+|\+=|\bif\s*\()/.test(segment)) continue;
    violations.push({
      rule: 'TTS003',
      severity: 'warning',
      line: lineNumber(code, m.index),
      excerpt: 'retry;',
      fix:
        'retry jumps back to the start of the try block and discards infolog messages logged since try entry — ' +
        'unguarded, it loops forever on a deterministic error. Guard it with a counter ' +
        '(retryCount++; if (retryCount > maxRetries) throw …; retry;).',
    });
  }
  return violations;
}

/** SEL006 — `index hint` used without evidence of allowIndexHint(true). */
function checkIndexHint(code: string): ValidationViolation[] {
  const masked = maskStringsAndComments(code);
  if (/\ballowIndexHint\s*\(\s*true\s*\)/i.test(masked)) return [];
  return matchAll(
    masked,
    /\bindex\s+hint\s+\w+/gi,
    'SEL006',
    'warning',
    '"index hint" is silently IGNORED unless the buffer called allowIndexHint(true) first — and it overrides the ' +
    'optimizer, so use it only when measured. For sort order use plain "index IndexName" (no hint).',
  );
}

/** SEL007 — SQL/C# join syntax that does not exist in X++. */
function checkForeignJoinSyntax(code: string): ValidationViolation[] {
  const masked = maskStringsAndComments(code);
  const violations = matchAll(
    masked,
    /\b(?:left|right)\s+(?:outer\s+)?join\b/gi,
    'SEL007',
    'error',
    'X++ has no left/right join keywords — "outer join" IS the left outer join; there is no right outer (swap the buffers). ' +
    'Join kinds: join, outer join, exists join, notexists join.',
  );
  violations.push(...matchAll(
    masked,
    /\bjoin\s+\w+\s+on\b/gi,
    'SEL007',
    'error',
    'X++ joins have no "on" keyword — put the join criteria in the joined buffer\'s own where clause: ' +
    'join otherTable where otherTable.Field == driver.Field.',
  ));
  return violations;
}

/**
 * RPT001/RPT002 — SSRS data-provider class shape.
 *
 * A DP that reads parmDataContract() without [SRSReportParameterAttribute]
 * binds no contract (the dialog values never arrive), and a DP without a
 * single [SRSReportDataSetAttribute] getter gives SSRS no dataset to read.
 * Both compile clean and fail only at report run time, which is why they are
 * worth catching at write time. PreProcess variants are exempt from RPT001
 * (their contract can travel via the controller).
 */
/**
 * The contract and dataset attributes, in either spelling. X++ lets an attribute drop
 * its "Attribute" suffix, and 31 of the 591 shipped DP classes do
 * (`[SRSReportDataSet(tableStr(BankPaymentByDateTmp))]` in BankPaymentByDateDP).
 * Matched on masked text, so a name in a comment does not count as the attribute.
 */
const SRS_PARAMETER_ATTRIBUTE = /\bSRSReportParameter(?:Attribute)?\s*\(/i;
const SRS_DATASET_ATTRIBUTE = /\bSRSReportDataSet(?:Attribute)?\s*\(/i;

function checkReportDpShape(code: string): ValidationViolation[] {
  const masked = maskStringsAndComments(code);
  const extendsMatch = masked.match(/\bextends\s+(SRSReportDataProvider(?:Base|PreProcess(?:TempDB)?))\b/i);
  if (!extendsMatch) return [];
  const violations: ValidationViolation[] = [];
  const isPreProcess = /PreProcess/i.test(extendsMatch[1]);
  // An ABSTRACT DP base declares the shared processReport()/parmDataContract() work
  // and leaves the contract to its concrete subclasses, which carry the attribute.
  // Shipped example: `abstract class CustVendAdvanceInvoiceDP extends
  // SRSReportDataProviderBase`, the base of CustAdvanceInvoice and VendAdvanceInvoice.
  const isAbstract = /\babstract\s+(?:final\s+)?class\b/i.test(masked);

  if (!isPreProcess
      && !isAbstract
      && /\bparmDataContract\s*\(/i.test(masked)
      && !SRS_PARAMETER_ATTRIBUTE.test(masked)) {
    violations.push({
      rule: 'RPT001',
      severity: 'error',
      line: lineNumber(code, masked.search(/\bparmDataContract\s*\(/i)),
      excerpt: 'parmDataContract() without [SRSReportParameterAttribute]',
      fix:
        'The DP reads parmDataContract() but declares no contract — add ' +
        '[SRSReportParameterAttribute(classStr(MyContract))] on the DP class, or the dialog values never reach processReport(). ' +
        'Compiles clean, fails at report run time.',
    });
  }

  // Same exemption for the dataset getters: the concrete subclasses declare them.
  if (!isAbstract && /\bprocessReport\s*\(/i.test(masked) && !SRS_DATASET_ATTRIBUTE.test(masked)) {
    violations.push({
      rule: 'RPT002',
      severity: 'warning',
      line: lineNumber(code, masked.search(/\bprocessReport\s*\(/i)),
      excerpt: 'processReport() without any [SRSReportDataSetAttribute] getter',
      fix:
        'SSRS reads report data through [SRSReportDataSetAttribute(tableStr(MyTmp))] getter methods — without one this DP ' +
        'fills a table nothing reads. Add the getter (returns the tmp buffer after select * from it), or ignore if the ' +
        'getters live in a separate partial listing.',
    });
  }
  return violations;
}

// AxReport XML rules (codeType="xml-report")

/** RPT101 — AxReport without a design node. */
function checkReportHasDesign(code: string): ValidationViolation[] {
  if (!/<AxReport[\s>]/i.test(code)) return [];
  if (/<AxReportDesign\b/i.test(code)) return [];
  return [{
    rule: 'RPT101',
    severity: 'error',
    excerpt: '<AxReport> — no <AxReportDesign>',
    fix:
      'The report declares no design — ssrsReportStr(report, design) can never reference it and the report cannot run. ' +
      'Scaffolded reports carry one precision design named "Report" (generate_object(mode="scaffold", objectType="report")).',
  }];
}

/** RPT102 — report dataset without a Query. */
function checkReportDatasetShape(code: string): ValidationViolation[] {
  if (!/<AxReport[\s>]/i.test(code)) return [];
  const violations: ValidationViolation[] = [];
  const dsRe = /<AxReportDataSet\b[\s\S]*?<\/AxReportDataSet>/gi;
  let m: RegExpExecArray | null;
  while ((m = dsRe.exec(code)) !== null) {
    if (/<Query>/i.test(m[0])) continue;
    violations.push({
      rule: 'RPT102',
      severity: 'warning',
      line: lineNumber(code, m.index),
      excerpt: '<AxReportDataSet> without <Query>',
      fix:
        'A ReportDataProvider dataset needs <Query>SELECT * FROM DPClass.TmpTable</Query> (with ' +
        '<DataSourceType>ReportDataProvider</DataSourceType>) — without it the dataset is empty at run time.',
    });
  }
  return violations;
}

// Data-driven property rules (XML002-XML005)

/**
 * Provider of mined property statistics — implemented by XppSymbolIndex.
 * When unavailable (offline use, stats not built), the rules fall back to
 * STATIC_PROPERTY_DEFAULTS.
 */
export interface PropertyStatsProvider {
  getPropertyPresenceRatio(nodeType: string, property: string): { present: number; total: number; ratio: number };
  getPropertyValueDistribution(nodeType: string, property: string, limit?: number): Array<{ value: string; count: number }>;
}

/** A property rule fires when the standard platform sets it at least this often. */
const PROPERTY_RULE_THRESHOLD = 0.8;

/** Behaviour when no mined statistics are available. */
const STATIC_PROPERTY_DEFAULTS: Record<string, boolean> = {
  'AxTable.Label': true,
  'AxTable.TableGroup': true,
  'AxTableField.ExtendedDataType': true,
  'AxTable.ClusteredIndex': false, // only enforced when stats prove standard usage
};

/** Decide whether a property rule applies + build its evidence string. */
function propertyRuleApplies(
  stats: PropertyStatsProvider | undefined,
  nodeType: string,
  property: string,
): { applies: boolean; evidence: string } {
  if (stats) {
    try {
      const r = stats.getPropertyPresenceRatio(nodeType, property);
      if (r.total > 0) {
        return {
          applies: r.ratio >= PROPERTY_RULE_THRESHOLD,
          evidence: `${Math.round(r.ratio * 100)}% of ${r.total.toLocaleString('en-US')} standard ${nodeType} nodes set this property`,
        };
      }
    } catch { /* stats unavailable — fall through to defaults */ }
  }
  return {
    applies: STATIC_PROPERTY_DEFAULTS[`${nodeType}.${property}`] ?? false,
    evidence: 'static default (no mined statistics available — run build-database to mine standard models)',
  };
}

/** Extract the table-level header segment (before <Fields>) of an AxTable XML. */
function tableHeaderSegment(code: string): string {
  const fieldsIdx = code.search(/<Fields\b/i);
  return fieldsIdx === -1 ? code : code.slice(0, fieldsIdx);
}

/** XML002/XML003/XML005 — table-level property presence. */
function checkTableProperties(code: string, stats?: PropertyStatsProvider): ValidationViolation[] {
  const violations: ValidationViolation[] = [];
  if (!/<AxTable[\s>]/i.test(code)) return violations;
  const header = tableHeaderSegment(code);

  const label = propertyRuleApplies(stats, 'AxTable', 'Label');
  if (label.applies && !/<Label>[^<]+<\/Label>/i.test(header)) {
    violations.push({
      rule: 'XML002',
      // A table without a label compiles and deploys. Best practice asks for one,
      // which makes this a warning, not a reason to refuse the write.
      severity: 'warning',
      excerpt: '<AxTable> — missing <Label>',
      fix: `Add <Label>@YourModel:TableLabel</Label> to the table header (create the label first via labels). Evidence: ${label.evidence}.`,
    });
  }

  const tableGroup = propertyRuleApplies(stats, 'AxTable', 'TableGroup');
  if (tableGroup.applies && !/<TableGroup>[^<]+<\/TableGroup>/i.test(header)) {
    let suggestion = 'Main (master data), Transaction (postings), Parameter (settings), Group (groupings)';
    if (stats) {
      try {
        const dist = stats.getPropertyValueDistribution('AxTable', 'TableGroup', 4);
        if (dist.length > 0) {
          const total = dist.reduce((s, d) => s + d.count, 0);
          suggestion = dist
            .map(d => `${d.value} (${Math.round((d.count / total) * 100)}%)`)
            .join(', ');
        }
      } catch { /* keep static suggestion */ }
    }
    violations.push({
      rule: 'XML003',
      // A missing TableGroup is legal: the platform reads it as Miscellaneous, and
      // shipped tables leave it out (ASOHOrderClassTable). Setting it is advice.
      severity: 'warning',
      excerpt: '<AxTable> — missing <TableGroup>',
      fix: `Set <TableGroup> in the table header, or leave it out for Miscellaneous. Most common standard values: ${suggestion}. Evidence: ${tableGroup.evidence}.`,
    });
  }

  const clustered = propertyRuleApplies(stats, 'AxTable', 'ClusteredIndex');
  if (clustered.applies && !/<ClusteredIndex>[^<]+<\/ClusteredIndex>/i.test(header)) {
    violations.push({
      rule: 'XML005',
      severity: 'warning',
      excerpt: '<AxTable> — missing <ClusteredIndex>',
      fix: `Set <ClusteredIndex> to the primary index name for predictable physical ordering. Evidence: ${clustered.evidence}.`,
    });
  }

  return violations;
}

/** XML004 — every AxTableField should carry an EDT (or EnumType for enums). */
function checkFieldEdt(code: string, stats?: PropertyStatsProvider): ValidationViolation[] {
  const violations: ValidationViolation[] = [];
  if (!/<AxTableField[\s>]/i.test(code)) return violations;
  const rule = propertyRuleApplies(stats, 'AxTableField', 'ExtendedDataType');
  if (!rule.applies) return violations;

  const fieldBlocks = code.split(/<AxTableField[\s>]/i).slice(1);
  for (const block of fieldBlocks) {
    const body = block.split(/<\/AxTableField>/i)[0] ?? block;
    if (/<ExtendedDataType>[^<]+<\/ExtendedDataType>/i.test(body)) continue;
    if (/<EnumType>[^<]+<\/EnumType>/i.test(body)) continue;
    const name = /<Name>([^<]+)<\/Name>/i.exec(body)?.[1] ?? '(unnamed)';
    violations.push({
      rule: 'XML004',
      severity: 'warning',
      excerpt: `<AxTableField> ${name} — no <ExtendedDataType> or <EnumType>`,
      fix: `Base field "${name}" on an EDT (prepare(mode="create", fieldsHint=[...]) suggests one) or an enum. ` +
        `Primitive-typed fields lose label, help text, and length governance. Evidence: ${rule.evidence}.`,
    });
  }
  return violations;
}

// Runner

/**
 * Select statements in masked source: from `select` to the `;` or `{` that ends
 * the statement — the `{` matters because a `while select` body holds statements
 * of its own and must not be read as part of the header.
 */
function selectStatements(masked: string): Array<{ text: string; index: number }> {
  const out: Array<{ text: string; index: number }> = [];
  const re = /\bselect\b[^;{]*[;{]/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(masked)) !== null) {
    // A macro directive ends the statement even without a semicolon. Inside a
    // #localmacro the select is a FRAGMENT with no terminator, so the match ran on
    // past #endmacro and swallowed the next macro's clauses: that is how SEL008
    // reported "order by after where" on DocuRefSearch, where each macro on its own
    // is in the right order. Cutting at the directive keeps the two apart.
    const macroAt = /^[ \t]*#/m.exec(m[0]);
    const text = macroAt ? m[0].slice(0, macroAt.index) : m[0];
    out.push({ text, index: m.index });
  }
  return out;
}

/**
 * SEL008 — order by / group by placed after the where of the same segment.
 *
 * X++ fixes the clause order inside each segment of a select:
 *   select [options] buffer [index] [order by | group by] [where] [join …]
 * and a where before the ordering is a COMPILE error whose message names neither:
 * xppc answers "'join' expected", because after a where it can only accept another
 * join. After a join the next segment starts over, so `… join t order by t.f where
 * t.c` is correct and only the segment-local order is wrong.
 */
function checkSelectClauseOrder(code: string): ValidationViolation[] {
  const masked = maskStringsAndComments(code);
  const violations: ValidationViolation[] = [];

  for (const stmt of selectStatements(masked)) {
    // Segment boundaries are the join keywords; each segment orders independently.
    const segments: Array<{ text: string; offset: number }> = [];
    let last = 0;
    const joinRe = /\bjoin\b/gi;
    let j: RegExpExecArray | null;
    while ((j = joinRe.exec(stmt.text)) !== null) {
      segments.push({ text: stmt.text.slice(last, j.index), offset: last });
      last = j.index;
    }
    segments.push({ text: stmt.text.slice(last), offset: last });

    for (const seg of segments) {
      const where = /\bwhere\b/i.exec(seg.text);
      const ordering = /\b(?:order|group)\s+by\b/i.exec(seg.text);
      if (!where || !ordering || where.index >= ordering.index) continue;
      const at = stmt.index + seg.offset + ordering.index;
      violations.push({
        rule: 'SEL008',
        severity: 'error',
        line: lineNumber(masked, at),
        excerpt: `${ordering[0]} after where`,
        fix: 'Put order by / group by BEFORE the where of the same segment: ' +
          '"select t order by Field where t.Field != \'\'". Written after the where, xppc ' +
          'reports "\'join\' expected" — after a where clause it can only accept another join. ' +
          'Each joined buffer starts a new segment with the same order.',
      });
    }
  }
  return violations;
}

/**
 * SEL009 — the `in` operator with an inline container literal.
 *
 * xppc: "Container literals in 'in' expression are not supported. Declare container
 * variable instead." The operator is narrower still — the left side must be an ENUM
 * field, and a str/int64/real/date field answers "Types 'str(CustAccount)' and
 * 'container' are not compatible with operator 'in'" — but that half needs the field
 * type, which only the index knows, so it stays in the knowledge entry.
 */
function checkInOperatorLiteral(code: string): ValidationViolation[] {
  const masked = maskStringsAndComments(code);
  const violations: ValidationViolation[] = [];
  for (const stmt of selectStatements(masked)) {
    const re = /\bin\s*\[/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(stmt.text)) !== null) {
      const at = stmt.index + m.index;
      violations.push({
        rule: 'SEL009',
        severity: 'error',
        line: lineNumber(masked, at),
        excerpt: stmt.text.slice(Math.max(0, m.index - 40), m.index + 20).trim(),
        fix: 'The `in` operator needs a container VARIABLE, not an inline literal: ' +
          'declare "container statuses = [Status::A, Status::B];" and write ' +
          '"where t.Status in statuses". xppc: "Container literals in \'in\' expression are ' +
          'not supported. Declare container variable instead." Note the left side must be an ' +
          'ENUM field — for a string or number field, write the OR chain.',
      });
    }
  }
  return violations;
}

/**
 * SEL010 — a select EXPRESSION that names a buffer variable, and validTimeState
 * given an expression.
 *
 * `(select firstOnly cg).Name` looks like the natural shorthand when `cg` is already
 * declared, but the expression form takes the TABLE name — xppc answers "Table 'cg'
 * is not found". Likewise validTimeState takes variables or literals only:
 * `validTimeState(DateTimeUtil::utcNow())` fails as "Invalid token '::'".
 */
function checkSelectExpressionAndValidTimeState(code: string): ValidationViolation[] {
  const masked = maskStringsAndComments(code);
  const violations: ValidationViolation[] = [];

  // Scoped per method: `QueryBuildDataSource inventSerial = …` in one method must
  // not decide what `inventSerial` means in another, where it is the table name.
  for (const region of topLevelRegions(masked)) {
    violations.push(...selectExpressionViolations(masked, region.offset, region.text));
  }
  violations.push(...validTimeStateViolations(masked));
  return violations;
}

/**
 * The method bodies of the masked source (see methodBlocks), each prefixed by the text
 * outside every body. A pasted class is split into its methods rather than taken as
 * one block, so a buffer declared in one method cannot decide what a name means in
 * another. The outside text (class declaration, field list) prefixes every region so
 * a class field counts as declared in each method.
 */
function topLevelRegions(masked: string): Array<{ text: string; offset: number }> {
  const blocks = methodBlocks(masked);
  let outside = '';
  let pos = 0;
  for (const b of blocks) {
    outside += masked.slice(pos, b.offset);
    pos = b.offset + b.text.length;
  }
  outside += masked.slice(pos);
  return blocks.map(b => ({ text: outside + b.text, offset: b.offset - outside.length }));
}

function selectExpressionViolations(
  masked: string,
  regionOffset: number,
  regionText: string,
): ValidationViolation[] {
  const violations: ValidationViolation[] = [];
  const expressions = [...regionText.matchAll(/\(\s*select\b((?:\s+\w+)*?)\s+([A-Za-z_]\w*)\s*[).]/gi)];
  if (!expressions.length) return violations;

  // Buffers declared here as `Type name;` — and only those whose NAME differs from
  // their TYPE. X++ is case-insensitive, so the common `UserGroupInfo userGroupInfo;`
  // leaves an identifier that resolves as the table either way and compiles (the
  // platform relies on this in 180 classes); `CustGroup cg;` does not, and
  // `(select firstonly cg)` is then "Table 'cg' is not found" in every form —
  // with or without firstonly, with or without a where, field list or not
  // (xppc 7.0.7996.33, probe round 4).
  const aliasedBuffers = new Set<string>();
  for (const m of regionText.matchAll(/^[ \t]*([A-Za-z_]\w*)[ \t]+([A-Za-z_]\w*)[ \t]*[;,=]/gm)) {
    const [, type, name] = m;
    // `flush CustParameters;` is a statement, not a declaration — the type slot has
    // to be a real type name, and the compiler's own keyword set is what says so.
    if (isReservedKeyword(type) || CALL_PRECEDING_KEYWORDS.has(type.toLowerCase())) continue;
    if (type.toLowerCase() === name.toLowerCase()) continue;
    aliasedBuffers.add(name.toLowerCase());
  }

  for (const m of expressions) {
    if (!aliasedBuffers.has(m[2].toLowerCase())) continue;
    const at = regionOffset + m.index;
    if (at < 0 || at >= masked.length) continue;
    violations.push({
      rule: 'SEL010',
      severity: 'error',
      line: lineNumber(masked, at),
      excerpt: m[0].trim(),
      fix: `A select EXPRESSION names the TABLE, not a buffer: "(select firstOnly MyTable).Field". ` +
        `"${m[2]}" is declared as a buffer in this method, so xppc answers "Table '${m[2]}' is not found". ` +
        'Either name the table, or use an ordinary select statement into the buffer.',
    });
  }

  return violations;
}

function validTimeStateViolations(masked: string): ValidationViolation[] {
  const violations: ValidationViolation[] = [];
  let m: RegExpExecArray | null;
  // validTimeState takes plain identifiers only: a call ("Invalid token '::'"), a
  // field access ("Invalid token '.'") and even a date literal ("'identifier'
  // expected") are all parse errors.
  //
  // …but only as a SELECT CLAUSE. `validTimeState` is also an ordinary method name
  // in the SysDa API (SysDaFindObject.validTimeState(SysDaValidTimeState _v = null))
  // and on date-effective tables, where every argument the clause would reject is
  // perfectly legal. Restricting the scan to select statements removed 14
  // error-severity findings on shipped ApplicationPlatform code.
  const statements = selectStatements(masked);
  const vtsRe = /\bvalidTimeState\s*\(([^)]*)\)/gi;
  while ((m = vtsRe.exec(masked)) !== null) {
    const at = m.index;
    const inSelect = statements.some(s => at >= s.index && at < s.index + s.text.length);
    if (!inSelect) continue;
    const operands = m[1].split(',').map(s => s.trim()).filter(Boolean);
    if (operands.length > 0 && operands.every(o => /^[A-Za-z_]\w*$/.test(o))) continue;
    violations.push({
      rule: 'SEL010',
      severity: 'error',
      line: lineNumber(masked, m.index),
      excerpt: m[0].trim(),
      fix: 'validTimeState takes plain variable names — not a call ("Invalid token \'::\'"), ' +
        'not a field ("Invalid token \'.\'") and not a date literal ("\'identifier\' expected"). ' +
        'Assign it first: "utcdatetime asOf = DateTimeUtil::utcNow(); select validTimeState(asOf) t;".',
    });
  }
  return violations;
}

/** Values an attribute argument may take: the compiler stores literals, nothing else. */
const ATTRIBUTE_LITERAL_RE =
  /^(?:-?\d+(?:\.\d+)?|true|false|null|#\w+|\w+\s*::\s*\w+|\d{1,2}\\\d{1,2}\\\d{4}|@?["'][^"']*["'])$/i;

/**
 * ATTR001 — an attribute argument that is not a compile-time literal.
 * ATTR002 — [SysObsolete] without all three arguments.
 *
 * The compiler does not construct the attribute: it stores the class name and the
 * literal values, so a variable is "Invalid token ','" and a call is "Invalid token
 * '('". An intrinsic is fine (it IS a literal after compilation) and so is a macro,
 * which expands before the compiler sees it. SysObsolete is the one whose optional
 * arguments are not optional in practice: xppbp answers
 * BPCheckSysObsoleteAttributeParametersMismatch unless message, isError AND the date
 * are all given.
 */
/**
 * True when the bracket content is a list of attributes rather than a container
 * literal or a multi-assignment: at depth 0 an attribute list holds only names and
 * commas, while `[DatabaseLogType::Update, tableNum(X)]` shows `::` and `[a, b] = c`
 * shows an assignment.
 */
function looksLikeAttributeList(body: string): boolean {
  let depth = 0;
  let sawName = false;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === '(' || ch === '[') { depth++; continue; }
    if (ch === ')' || ch === ']') { depth--; continue; }
    if (depth > 0) continue;
    if (/\s|,/.test(ch)) continue;
    if (/[A-Za-z_]/.test(ch)) {
      const rest = /^[A-Za-z_]\w*/.exec(body.slice(i))![0];
      i += rest.length - 1;
      sawName = true;
      continue;
    }
    return false; // ::, quotes, digits, operators — not an attribute list
  }
  return sawName;
}

function checkAttributeArguments(code: string): ValidationViolation[] {
  const masked = maskStringsAndComments(code);
  const lines = code.split('\n');
  const violations: ValidationViolation[] = [];

  // One bracket may carry several attributes, and they may span lines:
  //   [DataMemberAttribute('SalesId'),
  //    BusinessEventsDataMemberAttribute('@Label')]
  // so the bracket is located first and each Name(args) inside it read separately.
  // The bracket must BE the line (nothing after the closing ]), must not contain a
  // statement, and at depth 0 may hold only attribute names and commas. Without the
  // last test a container literal at the start of a line — `[DatabaseLogType::Update,
  // tableNum(X), fieldNum(X, Y)]` — and a multi-assignment `[a, b] = f();` read as
  // attributes, which is 195 shipped classes' worth of noise.
  // [^\];=]* spans lines by itself; a repeated \n group on top of it made a 9 kB class take 88 s.
  const bracketRe = /^[ \t]*\[([^\];=]*)\]\s*$/gm;
  const attrInBracket = /([A-Za-z_]\w*)\s*\(/g;
  let bracket: RegExpExecArray | null;
  const found: Array<{ name: string; argText: string; at: number }> = [];
  while ((bracket = bracketRe.exec(masked)) !== null) {
    const body = bracket[1];
    if (!looksLikeAttributeList(body)) continue;
    // A container literal of intrinsics — `[fieldNum(T, A), fieldNum(T, B)]` on its
    // own line — passes the shape test, because an intrinsic name followed by a
    // parenthesis is exactly what an attribute looks like. An attribute is never an
    // intrinsic, so the head settles it.
    const head = /^\s*([A-Za-z_]\w*)/.exec(body)?.[1];
    if (head && intrinsicInfo(head)) continue;
    const bodyStart = bracket.index + bracket[0].indexOf('[') + 1;
    attrInBracket.lastIndex = 0;
    let a: RegExpExecArray | null;
    while ((a = attrInBracket.exec(body)) !== null) {
      // Skip a nested call — only the attribute name sits at depth 0.
      let depth = 0;
      let nested = false;
      for (let i = 0; i < a.index; i++) {
        if (body[i] === '(') depth++;
        else if (body[i] === ')') depth--;
      }
      if (depth !== 0) nested = true;
      if (nested) continue;
      // Read the balanced argument list.
      let d = 0;
      let end = a.index + a[0].length - 1;
      for (let i = end; i < body.length; i++) {
        if (body[i] === '(') d++;
        else if (body[i] === ')') { d--; if (d === 0) { end = i; break; } }
      }
      found.push({
        name: a[1],
        argText: body.slice(a.index + a[0].length, end),
        at: bodyStart + a.index,
      });
      attrInBracket.lastIndex = end;
    }
  }

  for (const { name, argText, at } of found) {
    const lineNo = lineNumber(masked, at);
    const excerpt = lines[lineNo - 1]?.trim() || `[${name}(…)]`;

    // Split on top-level commas so a nested intrinsic call stays one argument.
    const args: string[] = [];
    let depth = 0;
    let buf = '';
    for (const ch of argText) {
      if (ch === '(' || ch === '[') depth++;
      else if (ch === ')' || ch === ']') depth--;
      if (ch === ',' && depth === 0) { args.push(buf.trim()); buf = ''; continue; }
      buf += ch;
    }
    if (buf.trim()) args.push(buf.trim());

    for (const raw of args) {
      // Shipped code documents attribute arguments constantly —
      // `SysSetupConfig(true /*ContinueOnError*/, 600 /*10 minutes*/)` — and the
      // masked form of that is not what it looks like: the lexer keeps the OPENING
      // `/*` and blanks the closing `*/` along with the content, so the argument
      // arrives as `true /*                  ` with no terminator at all. Matching
      // only the closed form left 11 error-severity false positives in the first
      // 3,000 files swept, so both forms are stripped here.
      const arg = raw
        .replace(/\/\*[\s\S]*?(?:\*\/|$)/g, ' ')
        .replace(/\/\/.*$/gm, ' ')
        .trim();
      if (!arg) continue;
      if (ATTRIBUTE_LITERAL_RE.test(arg)) continue;
      const call = /^([A-Za-z_]\w*)\s*\(/.exec(arg);
      if (call && intrinsicInfo(call[1])) continue; // classStr(...), tableStr(...), …
      violations.push({
        rule: 'ATTR001',
        severity: 'error',
        line: lineNo,
        excerpt,
        fix: `Attribute arguments must be compile-time literals — "${arg}" is not one. ` +
          'The compiler stores the literal values without constructing the attribute, so a ' +
          'variable reads as "Invalid token \',\'" and a call as "Invalid token \'(\'". ' +
          'Allowed: a number, a quoted string, true/false/null, an enum value (MyEnum::Value), ' +
          'a date literal, an intrinsic (classStr/tableStr/methodStr/…) or a #define macro.',
      });
    }

    if (/^SysObsolete(Attribute)?$/i.test(name) && args.length < 3) {
      violations.push({
        rule: 'ATTR002',
        severity: 'warning',
        line: lineNo,
        excerpt,
        fix: 'Give SysObsolete all three arguments — message, isError AND the date: ' +
          '[SysObsolete("Use MyNewClass instead.", false, 31\\12\\2026)]. The constructor defaults ' +
          'them, but xppbp answers BPCheckSysObsoleteAttributeParametersMismatch when they are ' +
          'omitted, and attribute arguments are positional so the date cannot be skipped.',
      });
    }
  }
  return violations;
}

/**
 * True for a MASKED line that carries no code: blank, or a comment.
 *
 * `maskStringsAndComments` keeps the comment opener and blanks the rest, so a
 * `///` doc line comes back as `//` followed by spaces, `// text` as `//` and
 * spaces, and a `/* … *\/` block as `/*` and spaces (its later lines are
 * spaces alone). A rule that walks past comments therefore cannot test for
 * `///` — that spelling never survives masking — and one that tests for
 * nothing at all treats the comment as the declaration it was looking for.
 * ATTR003 did the second and fired on a legal class-level stack whenever a
 * comment sat between the attributes and `class`; TST003 did the first.
 */
function isBlankOrCommentMasked(maskedLine: string): boolean {
  return /^[ \t]*(?:\/\/|\/\*)?[ \t]*$/.test(maskedLine);
}

/**
 * ATTR003 — two attributes stacked on a METHOD.
 *
 * X++ allows several attributes on a method only inside ONE bracket, separated by
 * commas. Two bracketed lines in a row is a parse error, and the compiler's answer
 * is `Compile Fatal Error: … Invalid token '['` with a line and column — it names
 * a token, not a rule, and it kills the whole file rather than the method. Nothing
 * in that message tells a developer that the fix is a comma.
 *
 * The message is neither exact nor local, so the rule is worth more than a build.
 *
 * The rule is worth having because the shape is inviting: the `unit-testing` topic
 * lists [SysTestMethod], [SysTestCheckInTest], [SysTestCategory], [SysTestPriority]
 * one under another, and stacking them is the obvious reading.
 *
 * ON A CLASS IT IS LEGAL, and that exemption is not a guess: a census of the
 * install found 2,163 AxClass files stacking attributes on a declaration and
 * **0 of 760,583 methods** doing it. The compiler agrees — probes
 * `StackedFullFormsOnMethod` / `StackedShortFormsOnMethod`
 * (scripts/oracles/probes/coverage-v4c.ts) fail identically on both the short and
 * the suffixed attribute names, while the same names compile alone.
 */
function checkStackedMethodAttributes(code: string): ValidationViolation[] {
  const masked = maskStringsAndComments(code);
  const lines = code.split('\n');
  const maskedLines = masked.split('\n');
  const violations: ValidationViolation[] = [];

  /** A line that is nothing but one bracketed attribute list. */
  const attributeLine = /^[ \t]*\[[A-Za-z_][^\]]*\][ \t]*$/;
  /** The declaration an attribute stack is ALLOWED to precede. */
  const classDecl = /^[ \t]*(?:(?:public|private|protected|internal|final|abstract|static)\s+)*(?:class|interface)\b/;

  for (let i = 0; i + 1 < maskedLines.length; i++) {
    if (!attributeLine.test(maskedLines[i]) || !attributeLine.test(maskedLines[i + 1])) continue;

    // Walk past any further attribute lines, blank lines and comments to find
    // what is being decorated. Only that decides legality.
    let j = i + 2;
    while (j < maskedLines.length) {
      const line = maskedLines[j];
      if (attributeLine.test(line) || isBlankOrCommentMasked(line)) { j++; continue; }
      break;
    }
    const target = maskedLines[j] ?? '';
    if (classDecl.test(target)) continue;

    const names = [maskedLines[i], maskedLines[i + 1]]
      .map(l => /\[\s*([A-Za-z_]\w*)/.exec(l)?.[1])
      .filter(Boolean);
    violations.push({
      rule: 'ATTR003',
      severity: 'error',
      line: i + 1,
      excerpt: lines[i]?.trim() ?? '',
      fix:
        `Merge them into ONE bracket: [${names.join(', ')}]. Two bracketed lines in a row on a method ` +
        "is a parse error — xppc answers \"Invalid token '['\" and abandons the whole file. " +
        '(Stacking IS legal above a class declaration; 2,163 shipped files do it, and 0 of 760,583 ' +
        'shipped methods do.)',
    });
    i = j; // one finding per stack, not one per pair
  }

  return violations;
}

/**
 * TST001 — `assertExpectedException`, a method that does not exist.
 *
 * X++ has no such assert. Expected exceptions are DECLARED, with
 * `this.parmExceptionExpected(true)` before the act, and the framework fails the
 * test if the exception does not arrive. The name is the one a JUnit or NUnit
 * habit produces, and it reads so plausibly that the knowledge base has said so
 * in prose for a year — prose an agent does not read at the moment it writes.
 *
 * Measured: `assertExpectedException` appears in 0 of the 66,754 shipped AxClass
 * files, and `SysTestAssert` resolves to exactly 14 asserts, none of them this
 * one (H0 members oracle).
 */
function checkAssertExpectedException(code: string): ValidationViolation[] {
  const masked = maskStringsAndComments(code);
  const lines = code.split('\n');
  const violations: ValidationViolation[] = [];

  masked.split('\n').forEach((line, i) => {
    if (!/\bassertExpectedException\s*\(/.test(line)) return;
    violations.push({
      rule: 'TST001',
      severity: 'error',
      line: i + 1,
      excerpt: lines[i]?.trim() ?? '',
      fix:
        'There is no assertExpectedException in X++. Declare the expectation before the act instead: ' +
        'this.parmExceptionExpected(true); then call the method that must throw. The framework fails ' +
        'the test when the exception does NOT arrive.',
    });
  });

  return violations;
}

/**
 * TST002 — `[SysTestMethod]` in a class that extends nothing.
 *
 * A test method only runs if its class is a testable, and the framework finds
 * that through the base class. A class with test methods and no base at all
 * cannot be one, and the failure is silent in the worst way: the build is clean
 * and the runner simply reports no tests.
 *
 * The rule deliberately checks for NO `extends` rather than for
 * `extends SysTestCase`, and that is a measurement, not caution. Of the 56
 * shipped classes carrying [SysTestMethod], only 24 extend SysTestCase directly;
 * 31 reach it through a chain — 256 shipped test classes extend
 * `AtlWHSTestCase`, for one. A rule demanding the literal base would fire on
 * more shipped classes than it caught. Following the chain needs the symbol
 * index, which a source-text validator does not have.
 *
 * With the narrowed shape the sweep is clean: the single candidate in the whole
 * install was `SysTest` itself, and that match came from the string literal
 * `'SysTestMethod'` inside an event-tracing call — which is why the check runs
 * on masked source.
 */
function checkTestMethodWithoutBase(code: string): ValidationViolation[] {
  const masked = maskStringsAndComments(code);
  if (!/\[[^\]]*\bSysTestMethod\b[^\]]*\]/.test(masked)) return [];

  // The class declaration, wherever it sits after any attribute block. Its
  // `extends` clause may sit on the next line — the header runs to the opening
  // brace, not to the end of the line.
  const decl = /^[ \t]*(?:(?:public|private|protected|internal|final|abstract|static)\s+)*class\s+(\w+)([^{]*)/m
    .exec(masked);
  if (!decl) return [];
  if (/\bextends\b/.test(decl[2])) return [];

  const line = lineNumber(masked, decl.index);
  return [{
    rule: 'TST002',
    severity: 'error',
    line,
    excerpt: code.split('\n')[line - 1]?.trim() ?? '',
    fix:
      `Class ${decl[1]} carries [SysTestMethod] but extends nothing, so the framework cannot see it as ` +
      'a testable: the build stays clean and the runner reports no tests at all. Add ' +
      '`extends SysTestCase` (or a base that itself derives from it).',
  }];
}

/**
 * TST003 — a test method with no assertion, advisory.
 *
 * A test that asserts nothing passes forever and proves nothing, and this repo
 * has paid for exactly that more than once. It is a WARNING because a legitimate
 * shape exists: a scenario test whose assertion is that the act did not throw.
 *
 * Two details are measured rather than assumed, and the plan had both wrong:
 *
 *  - The trigger is the ATTRIBUTE, not the method name. Of the 336 shipped
 *    methods carrying [SysTestMethod], only 8 — 2.4% — are named `test*`, so a
 *    name-triggered rule would miss 98% of real tests.
 *  - Any `assert*(` counts, not a known list. Shipped tests lean on domain
 *    helpers (`assertExpectedLines` 229 uses, `assertWorkCompleted` 139,
 *    `assertExpectedOnHand` 103) far more than on `assertEquals` (223). A rule
 *    that only knew SysTestAssert's own 14 methods would fire on hundreds of
 *    perfectly good tests.
 *
 * With both corrections the rate on shipped code is 10 of 336 — 3.0%.
 */
function checkTestMethodWithoutAssert(code: string): ValidationViolation[] {
  const masked = maskStringsAndComments(code);
  if (!/\[[^\]]*\bSysTestMethod\b[^\]]*\]/.test(masked)) return [];

  const lines = code.split('\n');
  const maskedLines = masked.split('\n');
  const violations: ValidationViolation[] = [];

  for (let i = 0; i < maskedLines.length; i++) {
    if (!/\[[^\]]*\bSysTestMethod\b[^\]]*\]/.test(maskedLines[i])) continue;

    // The signature is the next non-attribute, non-comment, non-blank line.
    let j = i + 1;
    while (j < maskedLines.length) {
      const t = maskedLines[j].trim();
      if (isBlankOrCommentMasked(maskedLines[j]) || /^\[/.test(t)) { j++; continue; }
      break;
    }
    const signature = maskedLines[j] ?? '';
    const name = /\b(\w+)\s*\(/.exec(signature)?.[1];
    if (!name) continue;

    // Body: from the signature to the matching close brace, by depth.
    let depth = 0;
    let started = false;
    let end = j;
    for (let k = j; k < maskedLines.length; k++) {
      for (const ch of maskedLines[k]) {
        if (ch === '{') { depth++; started = true; }
        else if (ch === '}') depth--;
      }
      if (started && depth <= 0) { end = k; break; }
      end = k;
    }
    const body = maskedLines.slice(j, end + 1).join('\n');

    if (/\bassert\w*\s*\(|\bfail\s*\(|parmExceptionExpected|parmFaultExpected/.test(body)) continue;

    violations.push({
      rule: 'TST003',
      severity: 'warning',
      line: j + 1,
      excerpt: lines[j]?.trim() ?? '',
      fix:
        `${name} is marked [SysTestMethod] but asserts nothing, so it passes whatever the code does. ` +
        'Add the assertion the test exists for — any assert*() counts, including a domain helper — or ' +
        'this.parmExceptionExpected(true) when the point IS that the call throws.',
    });
    i = end;
  }

  return violations;
}

/**
 * EXT001 — an extension-method class whose members do not match its shape.
 *
 * A static class holds extension methods; every method in it must be static and the
 * first parameter is the extended type. The compiler is explicit about both:
 * "The method 'bad' must be declared as static because it is declared in a static
 * class" and "Extension class 'X_Extension' must be static and public or internal".
 */
function checkExtensionMethodClassShape(code: string): ValidationViolation[] {
  const masked = maskStringsAndComments(code);
  const lines = code.split('\n');
  const violations: ValidationViolation[] = [];

  const classDecl = /\b(?:(public|internal|private)\s+)?(static\s+)?(?:final\s+)?class\s+(\w+_Extension)\b/i
    .exec(masked);
  if (!classDecl) return violations;
  const isStatic = Boolean(classDecl[2]);
  const isCoc = /\[\s*ExtensionOf/i.test(masked);

  if (!isStatic && !isCoc) {
    const lineNo = lineNumber(masked, classDecl.index);
    violations.push({
      rule: 'EXT001',
      severity: 'error',
      line: lineNo,
      excerpt: lines[lineNo - 1]?.trim() ?? classDecl[0],
      fix: `An _Extension class is one of two things, and this one is neither: a Chain of Command ` +
        'class ([ExtensionOf(...)] final class) or an extension-method class (public static class ' +
        'whose methods are all static and take the extended type first). xppc: "Extension class ' +
        `'${classDecl[3]}' must be static and public or internal".`,
    });
    return violations;
  }
  if (!isStatic) return violations;

  masked.split('\n').forEach((line, i) => {
    const decl = /^\s*(?:public|protected|private|internal)\s+(?!static\b)[A-Za-z_][\w.]*\s+(\w+)\s*\(/.exec(line);
    if (!decl) return;
    violations.push({
      rule: 'EXT001',
      severity: 'error',
      line: i + 1,
      excerpt: lines[i]?.trim() ?? line.trim(),
      fix: `Every method in a static extension class must be static: "public static <Type> ${decl[1]}` +
        '(<ExtendedType> _target, …)". xppc: "The method \'' + decl[1] + '\' must be declared as ' +
        'static because it is declared in a static class".',
    });
  });
  return violations;
}

/**
 * INT001 — an interface method declared without a body.
 *
 * C# and Java end an interface member with `;`. X++ does not: every interface method
 * has an empty body, `public void run(str _a) { }`. Written C#-style, the compiler stops
 * with a fatal "'{' expected" on the interface, and the errors it then reports on the
 * implementing classes ("declared private on the base class and may not be overridden")
 * and on the callers ("expects 0 argument(s)") point everywhere except at the cause.
 *
 * Checked after an `interface` declaration only: inside its braces, or after them when
 * the methods follow the declaration as separate blocks, the way AxClass XML stores
 * them. A statement at that level that has a method header's shape and ends in `;` is
 * reported. Over the shipped metadata (every AxClass, interfaces and classes alike) the
 * rule reports nothing.
 */
const INTERFACE_DECL = /\binterface\s+[A-Za-z_]\w*/i;
const BODILESS_METHOD_HEADER =
  /^\s*(?:\[[^\]]*\]\s*)*(?:(?:public|protected|private|internal|static|final|abstract|client|server)\s+)*([A-Za-z_][\w.]*)(?:\[\])?\s+([A-Za-z_]\w*)\s*\([\s\S]*\)\s*$/;

function checkInterfaceMethodBody(code: string): ValidationViolation[] {
  const masked = maskStringsAndComments(code);
  const decl = INTERFACE_DECL.exec(masked);
  if (!decl) return [];
  const lines = code.split('\n');
  const violations: ValidationViolation[] = [];

  // Statements at the interface's own level: depth 1 inside its braces, depth 0
  // after them. A method with a body opens a brace, so it never ends in `;` here.
  let depth = 0;
  let parens = 0;
  let start = decl.index + decl[0].length;
  for (let i = start; i < masked.length; i++) {
    const ch = masked[i];
    if (ch === '(') parens++;
    else if (ch === ')') parens--;
    if (parens > 0) continue;
    if (ch === '{' || ch === '}') {
      depth += ch === '{' ? 1 : -1;
      start = i + 1;
    } else if (ch === ';') {
      // The masker blanks a comment's text but keeps its `//` and `/*` markers, so a
      // comment in front of the method would hide the header. Blank the markers too,
      // keeping offsets, so the reported line is the header's own.
      const statement = masked.slice(start, i)
        .replace(/\/\/[^\n]*|\/\*|\*\//g, c => ' '.repeat(c.length));
      const header = depth <= 1 ? BODILESS_METHOD_HEADER.exec(statement) : null;
      // A return type: any declaration type, or void (reserved, so not one of those).
      if (header && (/^void$/i.test(header[1]) || isDeclarationType(header[1]))) {
        const at = start + statement.search(/\S/);
        const lineNo = lineNumber(masked, at);
        violations.push({
          rule: 'INT001',
          severity: 'error',
          line: lineNo,
          excerpt: lines[lineNo - 1]?.trim() ?? header[0].trim(),
          fix: `An X++ interface method has an empty body, not a semicolon: ` +
            `"public ${header[1]} ${header[2]}(…) { }". Written with ";" the compiler stops with ` +
            `"'{' expected", and the errors it reports on the implementing classes and the ` +
            'callers disappear once the interface is fixed.',
        });
      }
      start = i + 1;
    }
  }
  return violations;
}

/**
 * KW001 — a variable named after a reserved word.
 *
 * The reserved set is the parser's own (115 words, read from the shipped compiler),
 * and it is not the set the language reference lists: `having`, `foreach`, `async`,
 * `await` and `namespace` are reserved without being implemented, so a variable
 * called `having` fails with a syntax error that names the following token instead.
 * `in` is reserved but exempted and stays legal.
 *
 * The type may be any EDT, table or class, not only a primitive: `TransDate from;`,
 * `CustTable outer;` and a parameter `(TransDate _d, AmountMST sum)` fail the same
 * way, and those are the common shapes (an EDT-typed date range is where `from`
 * shows up). A line whose first word is itself reserved (`return count;`,
 * `else sum = 0;`, `group by x;`) is a statement, not a declaration, and is skipped
 * — except the primitive type names that are reserved words themselves.
 *
 * `asc` and `desc` are never reported: an `order by` list (`, ModifyDate desc`,
 * `SortingRank asc,` on a line of its own) has the same shape as a declaration or a
 * parameter, and it was the only shape that fired on shipped code. With them
 * excluded, a sweep of 95,753 shipped and ISV AxClass/AxTable/AxForm files
 * (1,075,169 source blocks) gives no KW001 at all.
 *
 * Every name of a declaration list is checked, not only the first: `int a, count;`
 * fails with "'identifier' expected". So is a sized-string parameter
 * (`str 20 select`). A `for`, `using` or `catch` header matches the parameter
 * pattern, and the fix calls it a loop variable or a variable instead.
 */
const RESERVED_TYPE_NAMES = /^(str|int|int64|real|date|utcdatetime|guid|container|anytype|var)$/i;

function isDeclarationType(type: string): boolean {
  return RESERVED_TYPE_NAMES.test(type) || !isReservedKeyword(type);
}

function isReservedName(name: string): boolean {
  return isReservedKeyword(name) && !/^(asc|desc)$/i.test(name);
}

function isReservedDeclaration(type: string, name: string): boolean {
  return isReservedName(name) && isDeclarationType(type);
}

/**
 * The names after the first in a declaration list, with their offsets. `tail`
 * starts at the `,` or `=` after the first name; the statement ends at the next
 * `;` and is not one if a brace comes first. Commas inside (), [] and {} belong
 * to an initializer, not to the list.
 */
function laterDeclaredNames(masked: string, tail: number): { name: string; index: number }[] {
  const end = masked.indexOf(';', tail);
  if (end < 0 || /[{}]/.test(masked.slice(tail, end))) return [];
  const names: { name: string; index: number }[] = [];
  let depth = 0;
  for (let i = tail; i < end; i++) {
    const ch = masked[i];
    if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth--;
    else if (ch === ',' && depth === 0) {
      const n = /^\s*([A-Za-z_]\w*)\s*(?:=|,|$)/.exec(masked.slice(i + 1, end));
      if (n) names.push({ name: n[1], index: i + 1 + n[0].indexOf(n[1]) });
    }
  }
  return names;
}

function checkReservedIdentifiers(code: string): ValidationViolation[] {
  const masked = maskStringsAndComments(code);
  const lines = code.split('\n');
  const violations: ValidationViolation[] = [];
  const declRe =
    /^\s*(?:(?:public|protected|private|internal|static|final|const|readonly)\s+)*([A-Za-z_][\w.]*)(?:\s+\d+)?\s+([A-Za-z_]\w*)\s*[;,=]/gim;
  const paramRe = /[(,]\s*([A-Za-z_][\w.]*)(?:\s+\d+)?\s+([A-Za-z_]\w*)\s*(?=[,)=])/g;
  const report = (index: number, name: string, what: string) => {
    const lineNo = lineNumber(masked, index);
    violations.push({
      rule: 'KW001',
      severity: 'error',
      line: lineNo,
      excerpt: lines[lineNo - 1]?.trim() ?? name,
      fix: `"${name}" is a reserved word in X++ (the parser's own keyword set) and cannot name a ` +
        `${what}. Rename it — the compiler reports the failure on the token that follows, not on ` +
        'the name, so the message will not point here.',
    });
  };
  let m: RegExpExecArray | null;
  while ((m = declRe.exec(masked)) !== null) {
    if (!isDeclarationType(m[1]) || /^(asc|desc)$/i.test(m[2])) continue;
    if (isReservedName(m[2])) report(m.index, m[2], 'variable');
    if (m[0].endsWith(';')) continue;
    for (const later of laterDeclaredNames(masked, m.index + m[0].length - 1)) {
      if (isReservedName(later.name)) report(later.index, later.name, 'variable');
    }
  }
  while ((m = paramRe.exec(masked)) !== null) {
    if (!isReservedDeclaration(m[1], m[2])) continue;
    const header = m[0].startsWith('(')
      ? /(\w+)\s*$/.exec(masked.slice(Math.max(0, m.index - 20), m.index))?.[1].toLowerCase()
      : undefined;
    const what = header === 'for' ? 'loop variable'
      : header === 'using' || header === 'catch' ? 'variable' : 'parameter';
    report(m.index, m[2], what);
  }
  return violations;
}

/**
 * DOC001 — a bare `&` or `<` inside a `///` doc comment.
 *
 * X++ doc comments are parsed as XML, so an ampersand in prose is not prose:
 * xppbp answers BPXmlDocMalformed and the build carries the finding. Worse for
 * this server, pre-escaping it as `&amp;` does NOT survive the write path (found
 * during the G-VM capture, 2026-08-30) — so the fix is to rewrite the sentence,
 * which only helps if the problem is visible BEFORE the write.
 *
 * WARNING, not error, and the sweep is why. Across 6,000 shipped AxClass files
 * Microsoft writes a bare `&` in a doc comment in 4 of them ("F&O") and a bare
 * `<` in 9 ("version < CTP8", "2 <= maxVal"). BPXmlDocMalformed is a
 * best-practice finding, not a compile failure, and a rule that stops a build on
 * code the product ships is our defect rather than theirs.
 */
function checkDocCommentXml(code: string): ValidationViolation[] {
  const violations: ValidationViolation[] = [];
  const lines = code.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const at = line.indexOf('///');
    if (at < 0) continue;
    const text = line.slice(at + 3);

    // `&` that does not open a character entity (&amp; &#39; &lt;).
    const amp = /&(?!#?\w+;)/.exec(text);
    // `<` that cannot start a tag: followed by a space, a digit or an operator.
    const lt = /<(?![/!?a-zA-Z])/.exec(text);
    const found = amp ?? lt;
    if (!found) continue;

    violations.push({
      rule: 'DOC001',
      severity: 'warning',
      line: i + 1,
      excerpt: line.trim().slice(0, 120),
      fix:
        `A /// comment is parsed as XML, so a bare "${found[0]}" makes xppbp report ` +
        'BPXmlDocMalformed. Name the operator in words ("and", "less than") rather than escaping it: ' +
        'an entity written here does not survive the write path, so the escape silently comes back.',
    });
  }
  return violations;
}

/** Words that may stand between update_recordset/delete_from and the buffer. */
const SET_BASED_HINT = /^(?:firstonly\d*|crosscompany|forupdate|skipdatamethods|nofetch|forceliterals|forceplaceholders|forceselectorder|forcenestedloop)$/i;

/** The buffer a set-based statement (starting at its keyword) works on. */
function setBasedTarget(statement: string): string | undefined {
  const words = statement.replace(/^\w+/, '').match(/[A-Za-z_]\w*/g) ?? [];
  let i = 0;
  while (i < words.length && SET_BASED_HINT.test(words[i])) {
    // `crosscompany : container` names its companies after a colon.
    i += /^crosscompany$/i.test(words[i]) && /^\s*crosscompany\s*:/i.test(statement.replace(/^\w+\s+/, '')) ? 2 : 1;
  }
  return words[i];
}

const TEMP_NAME = /tmp|temp/i;

/** Is the buffer a temp table, by its declared type, a setTmp-style call, or (undeclared) its name? */
function isTempBuffer(masked: string, buffer: string | undefined): boolean {
  if (!buffer || /^this$/i.test(buffer)) return false;
  const name = buffer.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (new RegExp(String.raw`\b${name}\s*\.\s*(?:setTmp|setTempDB|linkPhysicalTableInstance)\s*\(`, 'i').test(masked)) {
    return true;
  }
  const declared = [...masked.matchAll(new RegExp(String.raw`\b([A-Za-z_]\w*)\s+${name}\s*(?:[;,=)]|$)`, 'gim'))]
    .map(d => d[1])
    .filter(t => !/^(?:delete_from|update_recordset|select|join|from|exists|notexists|outer|firstonly\d*|crosscompany|forupdate|skipdatamethods|nofetch|return|new)$/i.test(t));
  if (declared.length) return declared.some(t => TEMP_NAME.test(t));
  return TEMP_NAME.test(buffer);
}

/**
 * SET001 — a set-based statement with no `where`.
 *
 * `update_recordset t setting f = 1;` and `delete_from t;` both compile and both
 * touch EVERY row of the table, in every company the statement can see. It is
 * occasionally what the author meant; it is never what they meant by accident,
 * and the mistake is invisible until production data is gone.
 *
 * Warning, not error: the compiler accepts it and shipped code does it on purpose
 * (staging tables, temp tables), so an error would fire on correct code.
 *
 * Left alone: a temp buffer, where emptying the whole table is the normal way to
 * reset it (two thirds of the 2,227 shipped-code findings before this check), and
 * the `Query::delete_from(…)` / `Query::update_recordset(…)` methods, which are
 * calls, not statements. A buffer is temp when the code declares it with a type
 * whose name says Tmp or Temp, or calls setTmp(), setTempDB() or
 * linkPhysicalTableInstance() on it. When the code does not declare it (a form data
 * source, a class member), its own name decides, by the same Tmp/Temp convention.
 */
function checkSetBasedWithoutWhere(code: string): ValidationViolation[] {
  const masked = maskStringsAndComments(code);
  const violations: ValidationViolation[] = [];
  const re = /\b(update_recordset|delete_from)\b/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(masked)) !== null) {
    // `Query::delete_from(q)` is a method call, not the statement.
    if (/(?:::|\.)\s*$/.test(masked.slice(Math.max(0, m.index - 8), m.index))) continue;
    // The statement runs to its terminating semicolon; `where` may follow
    // `setting …` or a `join …`, so the whole statement has to be read.
    const end = masked.indexOf(';', m.index);
    const statement = masked.slice(m.index, end < 0 ? masked.length : end);
    if (/\bwhere\b/i.test(statement)) continue;
    if (isTempBuffer(masked, setBasedTarget(statement))) continue;
    violations.push({
      rule: 'SET001',
      severity: 'warning',
      line: lineNumber(code, m.index),
      excerpt: code.slice(m.index, Math.min(code.length, m.index + 90)).split('\n')[0].trim(),
      fix:
        `${m[1]} with no where clause touches EVERY row of the table (and, unless the query is ` +
        'restricted, every company it can see). If that is deliberate — a temp or staging table — say ' +
        'so in a comment; otherwise add the where before this reaches data anyone cares about.',
    });
  }
  return violations;
}

/**
 * OP001 — `||` followed by `&&` in one expression, unparenthesised.
 *
 * In X++ the two have EQUAL precedence and evaluate left to right, unlike C#,
 * Java, SQL and every language a developer arrives from — where `&&` binds
 * tighter. Only ONE order actually diverges, and it is worth being exact about
 * which:
 *
 *   a || b && c   X++ reads (a || b) && c   ·   C# reads a || (b && c)   ← differs
 *   a && b || c   X++ reads (a && b) || c   ·   C# reads (a && b) || c   ← same
 *
 * So the rule fires on the first order only. Flagging both was measurably wrong
 * as advice: over the 105,686 shipped files it produced 971 findings, roughly
 * half of them on the `&&`-first order that means the same thing in every
 * language — noise that trains a reader to skip the rule that matters.
 */
/** A word that starts a new clause of a select statement. */
const SELECT_CLAUSE_EDGE = /^(?:where|join|order|group|index)\b/i;

function checkMixedBooleanOperators(code: string): ValidationViolation[] {
  const masked = maskStringsAndComments(code);
  if (!masked.includes('&&') || !masked.includes('||')) return [];
  const violations: ValidationViolation[] = [];
  const original = code.split('\n');

  // Read the whole source, not line by line: a condition whose parentheses span
  // lines (`|| (b && c` with the `)` on the next line) is still parenthesised.
  // Each operator belongs to the innermost open parenthesis around it; an
  // operator only groups with operators of that same parenthesis, up to the next
  // `,` `?` `:` at its level or the end of the statement.
  // Per open group: the offset of the first `||` not yet followed by `&&`.
  const stack: Array<{ firstOr: number }> = [{ firstOr: -1 }];
  const reported = new Set<number>();
  for (let i = 0; i < masked.length; i++) {
    const ch = masked[i];
    const top = stack[stack.length - 1];
    if (ch === '(' || ch === '[') {
      stack.push({ firstOr: -1 });
    } else if (ch === ')' || ch === ']') {
      if (stack.length > 1) stack.pop();
    } else if (
      ch === ';' ||
      ch === '{' ||
      ch === '}' ||
      ch === '#' ||
      (/[a-z]/i.test(ch) && !/\w/.test(masked[i - 1] ?? ' ') && SELECT_CLAUSE_EDGE.test(masked.slice(i, i + 6)))
    ) {
      // A statement edge closes everything: an unbalanced parenthesis must not
      // carry one statement's operators into the next. So does a select clause
      // edge (`join`, `where`, `order by`, `group by`, `index`): each join has its
      // own where, and `|| a` in one and `&& b` in the next are not one
      // expression. A macro (`#name`) can expand to anything, so it ends the scan too.
      stack.length = 1;
      stack[0].firstOr = -1;
    } else if (ch === ',' || ch === '?' || (ch === ':' && masked[i + 1] !== ':' && masked[i - 1] !== ':')) {
      top.firstOr = -1;
    } else if (ch === '|' && masked[i + 1] === '|') {
      if (top.firstOr < 0) top.firstOr = i;
      i++;
    } else if (ch === '&' && masked[i + 1] === '&') {
      // Only `||` BEFORE `&&` reads differently in X++ than in C#. The reverse
      // order groups identically in both, so it is not worth a word.
      if (top.firstOr >= 0) {
        const line = lineNumber(masked, top.firstOr);
        if (!reported.has(line)) {
          reported.add(line);
          violations.push({
            rule: 'OP001',
            severity: 'warning',
            line,
            excerpt: original[line - 1]?.trim().slice(0, 120) ?? '',
            fix:
              '&& and || have EQUAL precedence in X++ and evaluate left to right — unlike C#, Java and SQL, ' +
              'where && binds tighter. So "a || b && c" is (a || b) && c HERE and a || (b && c) almost ' +
              'everywhere else, and the line reads correct under both. Parenthesise the intended grouping ' +
              'so it means the same thing to the compiler and to the next reader. ' +
              '("a && b || c" needs nothing — that order groups the same in every language.)',
          });
        }
        top.firstOr = -1;
      }
      i++;
    }
  }
  return violations;
}

/** Words that can sit where `Type` sits in `Type buf;` without declaring anything. */
const NOT_A_DECLARING_TYPE = new Set([
  'select', 'join', 'from', 'next', 'return', 'exists', 'notexists', 'outer', 'firstonly',
  'firstonly10', 'firstonly100', 'firstonly1000', 'firstfast', 'forupdate', 'nofetch',
  'reverse', 'crosscompany', 'forceplaceholders', 'forceliterals', 'forceselectorder',
  'forcenestedloop', 'repeatableread', 'validtimestate', 'pessimisticlock', 'optimisticlock',
  'generateonly', 'desc', 'asc', 'by', 'new', 'case', 'else', 'delete_from', 'update_recordset',
]);

const LOCK_HINT = /\b(?:forupdate|pessimisticlock|optimisticlock)\b/i;

/** What may stand between `select`/`join` and the buffer it binds. */
const SELECT_HINT = /^(?:firstonly\d*|firstfast|forupdate|nofetch|reverse|crosscompany|forceplaceholders|forceliterals|forceselectorder|forcenestedloop|repeatableread|validtimestate|pessimisticlock|optimisticlock|generateonly|exists|notexists|outer)$/i;

/**
 * The buffers one select statement binds — `select [hints] buf`, `select [hints]
 * f1, f2 from buf`, and the same after each `join`. Field names in the field list
 * and `x.Field == buf.RecId` in the where clause are not bindings; matching the
 * name anywhere in the statement made `select Location from dirPartyLocation`
 * look like a select of a `location` buffer.
 */
function selectBoundBuffers(statement: string): string[] {
  const buffers: string[] = [];
  for (const kw of statement.matchAll(/\b(?:select|join)\b/gi)) {
    const clause = statement
      .slice((kw.index ?? 0) + kw[0].length)
      .split(/\b(?:where|join|order|group|index)\b/i)[0];
    const from = /\bfrom\s+([A-Za-z_]\w*)/i.exec(clause);
    if (from) { buffers.push(from[1]); continue; }
    const tokens = clause.replace(/\([^)]*\)/g, ' ').replace(/:\s*\w+/g, ' ').match(/[A-Za-z_]\w*/g) ?? [];
    const first = tokens.find(t => !SELECT_HINT.test(t));
    if (first) buffers.push(first);
  }
  return buffers;
}

/**
 * SEL011 — `buf.update()` / `buf.delete()` on a buffer that was never selected
 * for update.
 *
 * It passes the compiler and the reference check, and throws at runtime: "Cannot
 * edit a record in <table>. The operation cannot be completed, since the record
 * was not selected for update." (#1164)
 *
 * Deliberately narrow, because the buffer can get its update permission in ways
 * a text scan cannot follow. It fires only when the buffer IS selected in this
 * method and EVERY such select before the call lacks forupdate /
 * pessimisticlock / optimisticlock, and it stays quiet when:
 *   - the buffer calls selectForUpdate() anywhere,
 *   - it is assigned or inserted after its last select (`buf = T::find(id, true)`),
 *   - its declared type looks like a temporary table, or it calls setTmp(),
 *   - the call is on `this`.
 * The scope is "since the buffer was last declared", which keeps a select of the
 * same name in another method from counting.
 */
function checkUpdateWithoutForUpdate(code: string): ValidationViolation[] {
  const masked = maskStringsAndComments(code);
  const violations: ValidationViolation[] = [];
  const callRe = /\b([A-Za-z_]\w*)\s*\.\s*(update|delete)\s*\(\s*\)/g;
  let m: RegExpExecArray | null;
  while ((m = callRe.exec(masked)) !== null) {
    const buf = m[1];
    if (/^(?:this|super|element)$/i.test(buf)) continue;
    const b = buf.toLowerCase();
    const before = masked.slice(0, m.index);

    // Scope: from the buffer's last declaration (local, parameter or member).
    const declRe = new RegExp(String.raw`\b([A-Za-z_]\w*)\s+${buf}\s*([;,=)])(\s*[A-Za-z_]\w*\s*;)?`, 'gi');
    let scopeStart = -1;
    let declaredType = '';
    let copiedFromBuffer = false;
    for (const d of before.matchAll(declRe)) {
      if (NOT_A_DECLARING_TYPE.has(d[1].toLowerCase())) continue;
      scopeStart = d.index ?? 0;
      declaredType = d[1];
      // `T tmpref = stampJournalTable;` — a copy of another buffer, which may
      // well be a temporary-table instance, and those need no forupdate.
      copiedFromBuffer = d[2] === '=' && Boolean(d[3]);
    }
    if (scopeStart < 0 || copiedFromBuffer) continue; // origin unknown
    if (/tmp|temp/i.test(declaredType)) continue;
    const scope = masked.slice(scopeStart, m.index);
    if (new RegExp(String.raw`\b${buf}\s*\.\s*(?:selectForUpdate|setTmp)\s*\(`, 'i').test(masked)) continue;

    // Every select statement in scope that binds this buffer.
    let lastSelectEnd = -1;
    let anySelect = false;
    let anyLocked = false;
    for (const s of scope.matchAll(/\bselect\b[^;{]*/gi)) {
      if (!selectBoundBuffers(s[0]).some(x => x.toLowerCase() === b)) continue;
      anySelect = true;
      if (LOCK_HINT.test(s[0])) anyLocked = true;
      lastSelectEnd = (s.index ?? 0) + s[0].length;
    }
    if (!anySelect || anyLocked) continue;

    // Re-filled after the select: assigned, or inserted (an inserted buffer may be updated).
    const after = scope.slice(lastSelectEnd);
    if (new RegExp(String.raw`\b${buf}\s*=(?!=)|\b${buf}\s*\.\s*(?:insert|data)\s*\(`, 'i').test(after)) continue;

    violations.push({
      rule: 'SEL011',
      severity: 'warning',
      line: lineNumber(code, m.index),
      excerpt: `${buf}.${m[2]}()`,
      fix:
        `${buf} is selected without forupdate, so ${buf}.${m[2]}() throws at runtime ("the record was not ` +
        `selected for update"). Add forupdate to the select that fetches it (select forupdate ${buf} where …), ` +
        `or call ${buf}.selectForUpdate(true) before the select.`,
    });
  }
  return violations;
}

// Runtime-only defects: X++ that compiles cleanly and is wrong when it runs.
//
// Every rule in this block was confirmed twice in Dec 2026: xppc 7.0.8358.21
// accepts the shape, and a run on a 10.0.2919.42 runtime shows the wrong
// behaviour. Each finding ends with the Learn page that documents the rule.

const LEARN_XPP = 'https://learn.microsoft.com/dynamics365/fin-ops-core/dev-itpro/dev-ref/';

/**
 * The method bodies of masked source, each with its offset in `masked`.
 *
 * A body is a top-level brace block. When the block belongs to a class (or an
 * interface), as it does when a whole class is pasted, its members are the
 * bodies instead, so a select in one method never counts for another. Source
 * with no braces at all (a statement list) is one body.
 */
function methodBlocks(masked: string, base = 0): Array<{ text: string; offset: number }> {
  const out: Array<{ text: string; offset: number }> = [];
  let depth = 0;
  let start = -1;
  let headerStart = 0;
  for (let i = 0; i < masked.length; i++) {
    const ch = masked[i];
    if (ch === '{') {
      if (depth === 0) start = i;
      depth++;
    } else if (ch === '}' && depth > 0) {
      depth--;
      if (depth > 0) continue;
      const header = masked.slice(headerStart, start);
      const inner = masked.slice(start + 1, i);
      if (/\b(?:class|interface)\s+[A-Za-z_]\w*/i.test(header) && inner.includes('{')) {
        out.push(...methodBlocks(inner, base + start + 1));
      } else {
        out.push({ text: masked.slice(start, i + 1), offset: base + start });
      }
      headerStart = i + 1;
    }
  }
  if (depth > 0 && start >= 0) out.push({ text: masked.slice(start), offset: base + start });
  if (out.length === 0) out.push({ text: masked, offset: base });
  return out;
}

/** Offset of the `)` or `}` that closes the bracket opened at `open`, or -1. */
function closingBracket(masked: string, open: number): number {
  const openCh = masked[open];
  const closeCh = openCh === '(' ? ')' : openCh === '{' ? '}' : ']';
  let depth = 0;
  for (let i = open; i < masked.length; i++) {
    if (masked[i] === openCh) depth++;
    else if (masked[i] === closeCh) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** Top-level arguments of the call whose `(` is at `open`, or null when it never closes. */
function callArguments(masked: string, open: number): string[] | null {
  const close = closingBracket(masked, open);
  if (close < 0) return null;
  const args: string[] = [];
  let depth = 0;
  let from = open + 1;
  for (let i = open + 1; i < close; i++) {
    const ch = masked[i];
    if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth--;
    else if (ch === ',' && depth === 0) { args.push(masked.slice(from, i).trim()); from = i + 1; }
  }
  const last = masked.slice(from, close).trim();
  if (last || args.length) args.push(last);
  return args;
}

/** Is offset `index` of `masked` inside a block whose header ends with `header` (a catch, a try)? */
function insideBlock(masked: string, index: number, header: RegExp): boolean {
  let depth = 0;
  for (let i = index - 1; i >= 0; i--) {
    const ch = masked[i];
    if (ch === '}') depth++;
    else if (ch === '{') {
      if (depth > 0) { depth--; continue; }
      // The masker keeps comment delimiters: drop them so a trailing comment does not hide the header.
      if (header.test(masked.slice(Math.max(0, i - 200), i).replace(/\/\/|\/\*|\*\//g, ' '))) return true;
    }
  }
  return false;
}

const CATCH_HEADER = /\bcatch\b\s*(?:\([^()]*\))?\s*$/i;
const TRY_HEADER = /\btry\s*$/i;

/**
 * The condition of the if that directly guards the statement at `index`
 * (`if (c) stmt;` or `if (c) { stmt; }` with stmt first in the block), or null.
 */
function guardingIfCondition(masked: string, index: number): string | null {
  const before = masked.slice(0, index).replace(/\/\/|\/\*|\*\//g, '  ').replace(/[\s{]+$/, '');
  if (!before.endsWith(')')) return null;
  let depth = 0;
  for (let i = before.length - 1; i >= 0; i--) {
    if (before[i] === ')') depth++;
    else if (before[i] === '(') {
      depth--;
      if (depth === 0) return /\bif\s*$/i.test(before.slice(0, i)) ? before.slice(i + 1, -1) : null;
    }
  }
  return null;
}

/**
 * SEL012 — `next buf` where the select that last fetched `buf` was `firstOnly`.
 *
 * firstOnly asks the database for one row and closes the cursor, so `next`
 * has nothing to read: the loop runs once and the remaining rows are never
 * seen. The compiler accepts it. firstOnly10/100/1000 keep a cursor and are fine.
 *
 * Warning, not error: Microsoft ships this shape twice (MCRPaymSchedCalc_Line_IB,
 * RetailTerminalTable.updateSupportOffline), and the shipped-code sweep holds
 * error severity to zero findings.
 */
function checkNextAfterFirstOnly(code: string): ValidationViolation[] {
  const masked = maskStringsAndComments(code);
  if (!/\bnext\s+[A-Za-z_]/i.test(masked)) return [];
  const violations: ValidationViolation[] = [];
  for (const block of methodBlocks(masked)) {
    for (const m of block.text.matchAll(/\bnext\s+([A-Za-z_]\w*)\s*;/gi)) {
      const buf = m[1].toLowerCase();
      // Only a buffer declared in this method: a parameter or a class member may have
      // been fetched by the caller, with a cursor this method cannot see.
      const declared = [...block.text.matchAll(new RegExp(String.raw`\b([A-Za-z_]\w*)\s+${m[1]}\s*(?:[;,]|=(?!=))`, 'gi'))]
        .some(d => !NOT_A_DECLARING_TYPE.has(d[1].toLowerCase()));
      if (!declared) continue;
      // Every select of the buffer before the next, wherever it sits: branches and loops
      // make the textual order a poor guide to which select ran last, so one select
      // without firstOnly is enough to stay quiet, and so is none at all.
      const selects = [...block.text.slice(0, m.index).matchAll(/\bselect\b[^;{]*/gi)]
        .map(s => s[0])
        .filter(s => selectBoundBuffers(s).some(x => x.toLowerCase() === buf));
      if (!selects.length || !selects.every(s => /\bfirstonly\b/i.test(s))) continue;
      violations.push({
        rule: 'SEL012',
        severity: 'warning',
        line: lineNumber(code, block.offset + (m.index ?? 0)),
        excerpt: `next ${m[1]}`,
        fix:
          `${m[1]} was fetched with select firstOnly, which returns one row and closes the cursor, so ` +
          `"next ${m[1]}" never reads a second row. Remove firstOnly (or use firstOnly10/100/1000), or use ` +
          `while select to walk the rows. See ${LEARN_XPP}xpp-data/xpp-select-statement.`,
      });
    }
  }
  return violations;
}

/**
 * SEL016 — a `while select` whose where clause tests no field of any buffer it selects.
 *
 * The where becomes part of the SQL statement, so a condition on local variables
 * alone is evaluated once, before the first row. Changing the variable inside the
 * loop does not stop it (runtime-confirmed): `while select t where !found { found
 * = true; }` still walks every row. A where that compares a field to a local is
 * ordinary and not flagged.
 */
function checkWhileSelectWithoutFieldCondition(code: string): ValidationViolation[] {
  const masked = maskStringsAndComments(code);
  if (!/\bwhile\s+select\b/i.test(masked)) return [];
  const violations: ValidationViolation[] = [];
  for (const block of methodBlocks(masked)) {
    for (const m of block.text.matchAll(/\bwhile\s+select\b[^;{]*\{/gi)) {
      // `crosscompany : [list]` would otherwise read as a buffer named after the list.
      const header = m[0].replace(/:\s*\[[^\]]*\]/g, ' ');
      // Macros and nested selects hide what the where refers to.
      if (/#|\(\s*select\b/i.test(header)) continue;
      const buffers = selectBoundBuffers(header).map(b => b.toLowerCase());
      if (!buffers.length) continue;
      // A where runs to the next clause keyword; `.Group` or `.Index` is a field, not a clause.
      const wheres = [
        ...header.matchAll(/\bwhere\b([\s\S]*?)(?=(?<!\.\s*)\b(?:join|order\s+by|group\s+by|index)\b|\{|$)/gi),
      ].map(w => w[1]);
      if (!wheres.length) continue;
      const condition = wheres.join(' ');
      // buf.Field, and buf.(fieldId) — the field-id form the DMF and cache code use.
      const refs = [...condition.matchAll(/\b([A-Za-z_]\w*)\s*\.\s*[A-Za-z_(]/g)].map(r => r[1].toLowerCase());
      if (refs.some(r => buffers.includes(r))) continue;
      // X++ also accepts an unqualified field name in a where. A bare identifier is taken
      // as a local only when the method declares it and it appears once in the where;
      // `where ContainerName == containerName` (case-insensitive: the same name twice)
      // is a field compared to a local.
      const bare = [...condition.matchAll(/(?<![.:\w]\s*)\b([A-Za-z_]\w*)\b(?!\s*(?:[.(]|::))/g)]
        .map(b => b[1])
        .filter(b => !/^(?:true|false|null|like|this|element)$/i.test(b));
      const allLocals = bare.every(name => {
        const times = bare.filter(o => o.toLowerCase() === name.toLowerCase()).length;
        const declared = [...block.text.matchAll(new RegExp(String.raw`\b([A-Za-z_]\w*)\s+${name}\s*(?:[;,)]|=(?!=))`, 'gi'))]
          .some(d => !NOT_A_DECLARING_TYPE.has(d[1].toLowerCase()) && !/^(?:where|in|like)$/i.test(d[1]));
        return times === 1 && declared;
      });
      if (!allLocals) continue;
      violations.push({
        rule: 'SEL016',
        severity: 'warning',
        line: lineNumber(code, block.offset + (m.index ?? 0)),
        excerpt: m[0].replace(/\s+/g, ' ').trim().slice(0, 120),
        fix:
          'This where clause tests no field of the selected buffer, so it is sent to the database once, ' +
          'before the first row. Changing those variables inside the loop does not end it. Test a field ' +
          '(where buf.Field == value), or move the condition into the loop and leave it with break. ' +
          `See ${LEARN_XPP}xpp-data/xpp-while-select.`,
      });
    }
  }
  return violations;
}

/**
 * SEL017 — a buffer selected forUpdate in one ttsBegin/ttsCommit block and
 * updated or deleted in another block of the same method.
 *
 * Learn shows this exact shape as one the ttsLevel check rejects. Probed at run time: it throws for a
 * pessimistic lock; under optimistic concurrency it runs, open to an UpdateConflict.
 * Only selects made inside a transaction count; a reselect, a reread, a
 * selectForUpdate() or an assignment of the buffer in between clears it.
 */
function checkUpdateInOtherTtsBlock(code: string): ValidationViolation[] {
  const masked = maskStringsAndComments(code);
  if (!/\bttsbegin\b/i.test(masked) || !LOCK_HINT.test(masked)) return [];
  const violations: ValidationViolation[] = [];
  const eventRe =
    /\b(ttsbegin|ttscommit|ttsabort)\b|\bselect\b[^;{]*|\b([A-Za-z_]\w*)\s*\.\s*(update|delete|reread|selectForUpdate)\s*\(|\b([A-Za-z_]\w*)\s*=(?!=)/gi;
  for (const block of methodBlocks(masked)) {
    let depth = 0;
    let blockId = 0;
    const selected = new Map<string, number>();
    for (const e of block.text.matchAll(eventRe)) {
      const tts = e[1]?.toLowerCase();
      if (tts === 'ttsbegin') {
        if (depth === 0) blockId++;
        depth++;
      } else if (tts === 'ttscommit') {
        depth = Math.max(0, depth - 1);
      } else if (tts === 'ttsabort') {
        depth = 0;
      } else if (e[2]) {
        const buf = e[2].toLowerCase();
        const op = e[3].toLowerCase();
        if (op === 'update' || op === 'delete') {
          const at = selected.get(buf);
          if (at !== undefined && depth > 0 && at !== blockId) {
            violations.push({
              rule: 'SEL017',
              severity: 'warning',
              line: lineNumber(code, block.offset + (e.index ?? 0)),
              excerpt: `${e[2]}.${e[3]}()`,
              fix:
                `${e[2]} was selected forUpdate in an earlier ttsBegin/ttsCommit block, and ${e[2]}.${e[3]}() runs ` +
                'in a later one. With a pessimistic lock the ttsLevel check rejects that at run time; with optimistic ' +
                'concurrency it throws UpdateConflict when somebody changed the record in between. Select it again (forUpdate) inside this transaction, or ' +
                `do the select and the ${e[3]} in one block. See ${LEARN_XPP}xpp-data/xpp-transaction.`,
            });
          }
        }
        selected.delete(buf);
      } else if (e[4]) {
        selected.delete(e[4].toLowerCase());
      } else {
        // A select statement: lock hints register the buffers it binds, any other select clears them.
        const locked = LOCK_HINT.test(e[0]);
        for (const b of selectBoundBuffers(e[0])) {
          if (locked && depth > 0) selected.set(b.toLowerCase(), blockId);
          else selected.delete(b.toLowerCase());
        }
      }
    }
  }
  return violations;
}

/** A call that writes to the Infolog, or one that may have written there before returning false. */
const INFOLOG_WRITE =
  /\b(?:error|warning|info|checkFailed|setPrefix)\s*\(|\binfolog\b|\b(?:Box|Message)\s*::|\.\s*(?:validate|check|ensure|verify|confirm)\w*\s*\(|\b(?:validate|check|ensure|verify|confirm)\w*\s*\(/i;

/**
 * EXC001 — `throw Exception::Error;` (or ::Info / ::Warning) with nothing written to the Infolog.
 *
 * Throwing the bare enum value aborts the operation and writes no message, so the
 * user sees the action fail with no reason given. `throw error("@Label")` writes
 * the message and throws in one step. Quiet when the throw rethrows from a catch
 * or jumps to a catch of the same method (it sits in a try block), when the method
 * has already written to the Infolog or called a validate/check method that may
 * have, and when the if that guards it calls a method (which may have logged).
 */
function checkThrowWithoutMessage(code: string): ValidationViolation[] {
  const masked = maskStringsAndComments(code);
  if (!/\bthrow\s+Exception\s*::/i.test(masked)) return [];
  const violations: ValidationViolation[] = [];
  for (const block of methodBlocks(masked)) {
    for (const m of block.text.matchAll(/\bthrow\s+Exception\s*::\s*(Error|Info|Warning)\s*;/gi)) {
      const at = block.offset + (m.index ?? 0);
      // A rethrow from a catch, or a jump to this method's own catch.
      if (insideBlock(masked, at, CATCH_HEADER) || insideBlock(masked, at, TRY_HEADER)) continue;
      if (INFOLOG_WRITE.test(block.text.slice(0, m.index))) continue;
      // `if (!this.canDo()) throw Exception::Error;` — the method called may have logged.
      const condition = guardingIfCondition(masked, at);
      if (condition && /[A-Za-z_]\w*\s*\(/.test(condition)) continue;
      violations.push({
        rule: 'EXC001',
        severity: 'warning',
        line: lineNumber(code, at),
        excerpt: m[0].replace(/\s+/g, ' '),
        fix:
          `throw Exception::${m[1]} writes nothing to the Infolog, so the user sees the operation fail with no ` +
          'reason. Write the message and throw in one step: throw error("@Model:LabelId"). ' +
          `See ${LEARN_XPP}xpp-exceptions.`,
      });
    }
  }
  return violations;
}

/**
 * EXC002 — an empty catch block.
 *
 * It swallows the exception and every message logged since the try began is the
 * only trace left; the caller carries on as if the work was done. A catch that
 * holds only a comment is taken as a documented decision and left alone.
 */
function checkEmptyCatch(code: string): ValidationViolation[] {
  const masked = maskStringsAndComments(code);
  const violations: ValidationViolation[] = [];
  for (const m of masked.matchAll(/\bcatch\b\s*(?:\([^()]*\))?\s*\{(\s*)\}/gi)) {
    const bodyStart = (m.index ?? 0) + m[0].length - m[1].length - 1;
    if (/\/\/|\/\*/.test(code.slice(bodyStart, bodyStart + m[1].length + 1))) continue;
    violations.push({
      rule: 'EXC002',
      severity: 'warning',
      line: lineNumber(code, m.index ?? 0),
      excerpt: m[0].replace(/\s+/g, ' ').trim(),
      fix:
        'This catch swallows the exception: the caller carries on as if the work succeeded. Handle it ' +
        '(log with error(...) and recover, or rethrow), or, when ignoring it is right, say why in a comment ' +
        `inside the block. See ${LEARN_XPP}xpp-exceptions.`,
    });
  }
  return violations;
}

/**
 * TYP002 — `conPeek(c, 0)`. Containers are 1-based: position 0 returns an empty
 * value silently (runtime-confirmed), so the code reads nothing and goes on.
 */
function checkConPeekZero(code: string): ValidationViolation[] {
  const masked = maskStringsAndComments(code);
  const violations: ValidationViolation[] = [];
  for (const m of masked.matchAll(/\bconPeek\s*\(/gi)) {
    const open = (m.index ?? 0) + m[0].length - 1;
    const args = callArguments(masked, open);
    if (!args || args.length !== 2 || args[1] !== '0') continue;
    violations.push({
      rule: 'TYP002',
      severity: 'warning',
      line: lineNumber(code, m.index ?? 0),
      excerpt: code.slice(m.index ?? 0, closingBracket(masked, open) + 1).replace(/\s+/g, ' '),
      fix:
        'Containers are 1-based: conPeek(c, 0) returns an empty value without an error. Use conPeek(c, 1) for ' +
        `the first element. See ${LEARN_XPP}xpp-data-composite#container.`,
    });
  }
  return violations;
}

/**
 * COL001 — a Map constructed with one type.
 *
 * A Map needs the key type AND the value type. Given one, it compiles and fails
 * when the map is used. (Types::AnyType as an element type was in the proposal
 * too and is not here: Microsoft ships it 569 times, in List, Set, Array and Map
 * values, so it is not a defect in general.)
 */
function checkCollectionConstructor(code: string): ValidationViolation[] {
  const masked = maskStringsAndComments(code);
  if (!/\bnew\s+Map\s*\(/i.test(masked)) return [];
  const violations: ValidationViolation[] = [];
  for (const m of masked.matchAll(/\bnew\s+(Map)\s*\(/gi)) {
    const open = (m.index ?? 0) + m[0].length - 1;
    const args = callArguments(masked, open);
    if (!args) continue;
    if (args.length !== 1 || !/^Types\s*::/i.test(args[0])) continue;
    violations.push({
      rule: 'COL001',
      severity: 'error',
      line: lineNumber(code, m.index ?? 0),
      excerpt: code.slice(m.index ?? 0, closingBracket(masked, open) + 1).replace(/\s+/g, ' '),
      fix:
        'A Map needs two types, the key type and the value type: new Map(Types::String, Types::Integer). ' +
        `See ${LEARN_XPP}xpp-data-collection.`,
    });
  }
  return violations;
}

/**
 * EVT003 — a delegate that is not void, or whose body is not empty.
 *
 * A delegate only defines the contract its subscribers share: it never returns a
 * value (results come back through an EventHandlerResult parameter), and its body
 * never runs. Code written there is dead.
 */
function checkDelegateShape(code: string): ValidationViolation[] {
  const masked = maskStringsAndComments(code);
  const violations: ValidationViolation[] = [];
  for (const m of masked.matchAll(/\bdelegate\s+([A-Za-z_]\w*)\s+([A-Za-z_]\w*)\s*\(/gi)) {
    const open = (m.index ?? 0) + m[0].length - 1;
    const close = closingBracket(masked, open);
    if (close < 0) continue;
    const braceAt = /^\s*\{/.exec(masked.slice(close + 1));
    let bodyText = '';
    if (braceAt) {
      const bodyOpen = close + 1 + braceAt[0].length - 1;
      const bodyClose = closingBracket(masked, bodyOpen);
      // The masker keeps comment delimiters, so drop them: a comment is not code.
      if (bodyClose > 0) bodyText = masked.slice(bodyOpen + 1, bodyClose).replace(/\/\/|\/\*|\*\//g, '').trim();
    }
    const notVoid = !/^void$/i.test(m[1]);
    if (!notVoid && !bodyText) continue;
    violations.push({
      rule: 'EVT003',
      severity: 'error',
      line: lineNumber(code, m.index ?? 0),
      excerpt: `delegate ${m[1]} ${m[2]}(…)`,
      fix:
        (notVoid
          ? `A delegate never returns a value: declare it "delegate void ${m[2]}(…)" and pass an EventHandlerResult ` +
            'parameter for subscribers to fill. '
          : '') +
        (bodyText ? 'A delegate body never runs: leave it empty and put the logic in a subscriber. ' : '') +
        `See ${LEARN_XPP}xpp-data-composite#delegates-as-data-types.`,
    });
  }
  return violations;
}

/**
 * The rules that need the members of the class: its fields, its methods and their
 * headers. One group, so the source is read once.
 */
function checkCompileShapes(code: string): ValidationViolation[] {
  const violations: ValidationViolation[] = [];
  const masked = maskStringsAndComments(code);
  const members = readMembers(masked);
  const report = reporter(code, violations);
  checkMemberShapes(members, report);
  checkStatementShapes(masked, members, report);
  checkExtensionShapes(members, report);
  checkFlow(members, report);
  checkTypes(members, report);
  checkSelectLists(masked, report);
  checkTokenShapes(code, masked, report);
  return violations;
}

const XPP_RULES: Array<(code: string, ctx?: RuleContext) => ValidationViolation[]> = [
  checkTodayDeprecated,
  checkNextAfterFirstOnly,
  checkWhileSelectWithoutFieldCondition,
  checkUpdateInOtherTtsBlock,
  checkThrowWithoutMessage,
  checkEmptyCatch,
  checkConPeekZero,
  checkCollectionConstructor,
  checkDelegateShape,
  checkUpdateWithoutForUpdate,
  checkCollectionChangedWhileEnumerating,
  checkDocCommentXml,
  checkSetBasedWithoutWhere,
  checkMixedBooleanOperators,
  checkOperators,
  checkForceLiterals,
  checkDirectSqlConcatenation,
  checkCrossCompanyPlacement,
  checkNestedWhileSelect,
  checkFunctionInWhere,
  checkCocDefaultParam,
  checkExtensionOfNotFinal,
  checkExtensionOfNaming,
  checkCocNextUnconditional,
  checkGlobalFunctionOnTableBuffer,
  checkRecordReReadInTableCoc,
  checkEnumSymbolInMessage,
  checkBuiltinArity,
  checkHardcodedStrings,
  checkDoMethods,
  checkGenericDocComment,
  checkUnbalancedTts,
  checkDevArtifacts,
  checkCSharpIsms,
  checkCatchInsideTts,
  checkUnguardedRetry,
  checkIndexHint,
  checkForeignJoinSyntax,
  checkReportDpShape,
  checkRemovedStatements,
  checkMacroDirectiveForm,
  checkSelectClauseOrder,
  checkInOperatorLiteral,
  checkSelectExpressionAndValidTimeState,
  checkDateArithmetic,
  checkDeleteFromJoin,
  checkInsertRecordsetLiteral,
  checkSelectExpressionJoin,
  checkExclusiveLockHints,
  checkAttributeArguments,
  checkExtensionMethodClassShape,
  checkInterfaceMethodBody,
  checkMethodHeaders,
  checkUpdateRecordsetAggregates,
  checkStackedMethodAttributes,
  checkAssertExpectedException,
  checkTestMethodWithoutBase,
  checkTestMethodWithoutAssert,
  checkReservedIdentifiers,
  checkVarAndConstDeclarations,
  checkCompileShapes,
];

const REPORT_XML_RULES = [
  checkReportHasDesign,
  checkReportDatasetShape,
  checkReportParameterVisibility,
];

/**
 * Collect the names of the direct children of the document root, in document order.
 *
 * Skips CDATA / comments / PIs in a single forward scan rather than stripping them with
 * chained `.replace()`. Two reasons that matters: removing one region can splice its
 * neighbours into a NEW delimiter (`<!<!-- -->--` leaves `<!--`), and a non-greedy
 * `<!--[\s\S]*?-->` does not match an UNTERMINATED comment at all, so it survives intact.
 * Skipping in place can do neither. CDATA is what makes this necessary in the first place:
 * X++ inside `<Source><![CDATA[…]]></Source>` is full of `<` that would read as tags.
 */
function rootChildElements(xml: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let i = 0;

  /** End of a skipped region; an unterminated one runs to EOF. */
  const skipTo = (from: number, terminator: string): number => {
    const end = xml.indexOf(terminator, from);
    return end === -1 ? xml.length : end + terminator.length;
  };

  const tagRe = /<(\/?)([A-Za-z_][\w.-]*)([^>]*?)(\/?)>/y;

  while (i < xml.length) {
    const lt = xml.indexOf('<', i);
    if (lt === -1) break;

    // Order matters: the longer delimiters must be tested before the `<!` catch-all.
    if (xml.startsWith('<![CDATA[', lt)) { i = skipTo(lt + 9, ']]>'); continue; }
    if (xml.startsWith('<!--', lt)) { i = skipTo(lt + 4, '-->'); continue; }
    if (xml.startsWith('<?', lt)) { i = skipTo(lt + 2, '?>'); continue; }
    if (xml.startsWith('<!', lt)) { i = skipTo(lt + 2, '>'); continue; }

    tagRe.lastIndex = lt;
    const m = tagRe.exec(xml);
    if (!m) {
      i = lt + 1;
      continue;
    }
    if (m[1] === '/') {
      depth--;
    } else {
      if (depth === 1) out.push(m[2]);
      if (m[4] !== '/') depth++;
    }
    i = lt + m[0].length;
  }
  return out;
}

/**
 * XML006 — AxTable elements out of canonical order.
 *
 * The AOT deserializer drops a misordered property SILENTLY: xppbp then reports
 * BPErrorLabelNotDefined / BPErrorTableTitleField1NotDeclared /
 * BPErrorDeveloperDocumentationNotDefined for properties that are physically in
 * the file, and this validator used to answer "no violations" on exactly that
 * document (the 2026-07-21 eval sweep, finding #13).
 */
function checkTableElementOrder(code: string): ValidationViolation[] {
  if (!/<AxTable[\s>]/.test(code)) return [];
  const children = rootChildElements(code).filter(
    n => axTableElementRank(n) !== Number.MAX_SAFE_INTEGER,
  );
  const violations: ValidationViolation[] = [];
  for (let i = 1; i < children.length; i++) {
    const prev = children[i - 1];
    const cur = children[i];
    if (axTableElementRank(cur) >= axTableElementRank(prev)) continue;
    violations.push({
      rule: 'XML006',
      severity: 'error',
      line: lineNumber(code, code.indexOf(`<${cur}`)),
      excerpt: `<${cur}> appears after <${prev}>`,
      fix:
        `AxTable XML is order-sensitive and a misordered element is dropped SILENTLY ` +
        `(the build stays green, xppbp then reports the property as missing). ` +
        `Move <${cur}> before <${prev}>. Canonical order: ` +
        `${AX_TABLE_ELEMENT_ORDER.join(' → ')}.`,
    });
    break; // one report per document — fixing the order fixes them all
  }
  return violations;
}

/**
 * XML007 — a table-level property that does not exist in the AxTable model.
 * `<AlternateKey>` at table level is the common one: it reads naturally, is
 * accepted by every writer, and does nothing at all (findings #13).
 */
function checkNonExistentTableProperties(code: string): ValidationViolation[] {
  if (!/<AxTable[\s>]/.test(code)) return [];
  const violations: ValidationViolation[] = [];
  for (const name of new Set(rootChildElements(code))) {
    const explanation = AX_TABLE_NON_EXISTENT_PROPERTIES[name];
    if (!explanation) continue;
    violations.push({
      rule: 'XML007',
      severity: 'error',
      line: lineNumber(code, code.indexOf(`<${name}`)),
      excerpt: `<${name}> is not an AxTable property`,
      fix: `${explanation} As written this element is ignored by the deserializer — silently.`,
    });
  }
  return violations;
}

/**
 * XML008 — an AxTableExtension carrying a `<Methods>` element.
 *
 * It reads perfectly and it is not a thing: not one shipped table extension in
 * ApplicationSuite has `<Methods>`, and the deserializer ignores the block, so
 * the build stays green and the method simply does not exist. The failure then
 * lands somewhere else entirely — at the call site, as "the method is not found".
 *
 * Display, edit and helper methods for a table you do not own belong in an
 * `[ExtensionOf(tableStr(…))] final class`. This cost a captured eval case its
 * first run (G-VM, 2026-08-30).
 */
function checkTableExtensionMethods(code: string): ValidationViolation[] {
  if (!/<AxTableExtension[\s>]/.test(code)) return [];
  const at = code.search(/<Methods\b/);
  if (at < 0) return [];
  const name = /<Name>([^<]+)<\/Name>/.exec(code)?.[1] ?? 'the extension';
  return [{
    rule: 'XML008',
    severity: 'error',
    line: lineNumber(code, at),
    excerpt: '<Methods> inside an AxTableExtension',
    fix:
      'An AxTableExtension has no <Methods> element — the deserializer drops the block SILENTLY, ' +
      'the build stays green, and the method is missing only at its call site. Put the methods in ' +
      `an extension class instead: [ExtensionOf(tableStr(${name.split('.')[0]}))] final class ` +
      `${name.replace(/\./g, '')}_Extension. Display and edit methods work there too.`,
  }];
}

/**
 * XML009 — a form control bound to a field group the table does not declare.
 *
 * `<DataGroup>Overview</DataGroup>` on a grid names a field group by string. If
 * the table has no such group the AOT reports
 * "Field group 'Overview' does not exist" — but only on a FULL build. An
 * incremental build passes it, which is how this survived several captures
 * before it was found (PR #967).
 *
 * The rule can only see what is in front of it: a single document naming a group
 * cannot be checked without the table. What it CAN catch is the shape that
 * actually shipped broken — a generated document that declares the table's field
 * groups AND references a different one.
 */
function checkDataGroupDeclared(code: string): ValidationViolation[] {
  if (!/<DataGroup>/.test(code)) return [];
  // Only decidable when the same document declares the groups (a table + its form,
  // or a table document). Otherwise stay quiet rather than guess.
  const groupBlock = /<FieldGroups>([\s\S]*?)<\/FieldGroups>/.exec(code);
  if (!groupBlock) return [];
  const declared = new Set(
    [...groupBlock[1].matchAll(/<AxTableFieldGroup>[\s\S]*?<Name>([^<]+)<\/Name>/g)].map(m => m[1]),
  );
  if (declared.size === 0) return [];

  const violations: ValidationViolation[] = [];
  const seen = new Set<string>();
  for (const m of code.matchAll(/<DataGroup>([^<]+)<\/DataGroup>/g)) {
    const group = m[1].trim();
    if (!group || declared.has(group) || seen.has(group)) continue;
    seen.add(group);
    violations.push({
      rule: 'XML009',
      severity: 'error',
      line: lineNumber(code, m.index ?? 0),
      excerpt: `<DataGroup>${group}</DataGroup>`,
      fix:
        `The table declares no field group named "${group}" (it has: ` +
        `${[...declared].join(', ')}). A full build answers "Field group '${group}' does not exist"; ` +
        'an INCREMENTAL build passes it silently, so this is easy to ship. Either add the group to ' +
        'the table or point the control at one that exists.',
    });
  }
  return violations;
}

/**
 * XML010 — a form control element written out of the order shipped metadata uses.
 *
 * Same failure as XML006 one level down, and with the same silence: the
 * deserializer skips the misplaced element and carries on. When the element is a
 * container's `<Controls>`, every control under it is in the file and invisible
 * to the platform — verified against the live metadata provider in #979, where a
 * scaffolded form held 16 controls of which the compiler could reach 14.
 *
 * The canonical order is not written here. It is mined per control `i:type` from
 * 309,668 shipped controls by scripts/capture-form-element-order.ts; over that
 * whole corpus this rule fires three times, each on a file where Microsoft
 * itself put an element where the deserializer drops it.
 *
 * Only the `order` kind is reported. The checker's weaker `unknown` kind ("no
 * shipped control of this type carries this element") is useful in the scaffold
 * self-test but too soft for a caller-facing validator.
 */
function checkFormControlElementOrder(code: string): ValidationViolation[] {
  if (!/<(?:AxFormControl|FormControl)[\s>]/.test(code)) return [];
  return findControlElementOrderViolations(code)
    .filter(v => v.kind === 'order')
    .map(v => ({
      rule: 'XML010',
      severity: 'error' as const,
      line: v.line,
      excerpt: `${v.controlType} "${v.controlName}": <${v.element}> is written after <${v.beforeElement}>`,
      fix:
        `AxForm XML is order-sensitive and a misordered element is dropped SILENTLY — ` +
        `anything under a dropped <Controls> is in the file and invisible to the compiler. ` +
        `Move <${v.element}> BEFORE <${v.beforeElement}> (equivalently: move <${v.beforeElement}> ` +
        `down past it). The canonical sequence per control ` +
        `type is in src/validation/formControlElementOrder.generated.ts (e.g. on a group ` +
        `control, <DataGroup> and <DataSource> come AFTER </Controls>).`,
    }));
}

const XML_RULES = [
  checkMissingAlternateKey,
  checkTableElementOrder,
  checkNonExistentTableProperties,
  checkTableExtensionMethods,
  checkDataGroupDeclared,
  checkEntityChildRelations,
  checkEntityDeclaration,
  checkStagingAlternateKey,
  checkIndexOnUnsavedField,
];

/**
 * Rules for a form document. The table rules do not apply, and the X++ keyword
 * rules would only produce noise over metadata XML.
 */
const FORM_XML_RULES = [
  checkFormControlElementOrder,
  checkDataGroupDeclared,
];

const XML_PROPERTY_RULES = [
  checkTableProperties,
  checkFieldEdt,
];

/**
 * The index-backed lookups the rules may use for this code. COC004 asks whether a
 * wrapped method is [Replaceable]; only code that extends something gets the lookup,
 * so ordinary validation never touches the database. Shared by validate_code and the
 * note a d365fo_file write appends, so both judge the same wrapper the same way.
 */
export function ruleContextFor(
  code: string,
  symbolIndex?: { getReadDb?: () => DbLike },
): RuleContext | undefined {
  if (!/\[\s*ExtensionOf\s*\(/i.test(code)) return undefined;
  try {
    const db = symbolIndex?.getReadDb?.();
    return db ? { isReplaceable: replaceableLookup(db), declaresMethod: declaredMethodLookup(db) } : undefined;
  } catch {
    return undefined; // index unavailable: COC004 says it cannot tell
  }
}

/**
 * The X++ of an object's XML (table, class, form) on the lines it has there: everything
 * outside the CDATA sections is left out, and the class ends after its last method. The X++
 * rules read text, and the XML around it is no X++ (`<![CDATA[` is an unclosed bracket).
 */
export function xppOfTableXml(xml: string): string {
  // Only the line ends: some rules take quadratic time on a long run of spaces.
  const lineEnds = (s: string) => s.replace(/[^\n]+/g, '');
  let out = '';
  let pos = 0;
  let open = false;
  for (const m of xml.matchAll(/<!\[CDATA\[([\s\S]*?)\]\]>/g)) {
    let source = m[1];
    if (xml.slice(0, m.index).endsWith('<Declaration>')) {
      const end = source.lastIndexOf('}');
      if (end >= 0 && source.includes('{')) {
        source = source.slice(0, end) + source.slice(end + 1);
        open = true;
      }
    }
    out += lineEnds(xml.slice(pos, m.index)) + source;
    pos = m.index + m[0].length;
  }
  return out + (open ? '}' : '') + lineEnds(xml.slice(pos));
}

export function runRules(
  code: string,
  codeType: 'xpp' | 'xml-table' | 'xml-form' | 'xml-any' | 'xml-report',
  stats?: PropertyStatsProvider,
  ctx?: RuleContext,
): ValidationViolation[] {
  const violations: ValidationViolation[] = [];
  if (codeType === 'xpp') {
    for (const rule of XPP_RULES) {
      violations.push(...rule(code, ctx));
    }
  } else if (codeType === 'xml-report') {
    // AxReport XML embeds RDL in CDATA — running the X++ keyword rules over it
    // would only produce noise, so the report document gets its own rule set.
    for (const rule of REPORT_XML_RULES) {
      violations.push(...rule(code));
    }
  } else if (codeType === 'xml-form') {
    // The route an agent needs to check a form BEFORE handing it to
    // d365fo_file(action="create"), which now refuses this shape (#989).
    for (const rule of FORM_XML_RULES) {
      violations.push(...rule(code));
    }
  } else if (codeType === 'xml-table') {
    const xpp = xppOfTableXml(code);
    for (const rule of XPP_RULES) {
      violations.push(...rule(xpp, ctx));
    }
    for (const rule of XML_RULES) {
      violations.push(...rule(code));
    }
    for (const rule of XML_PROPERTY_RULES) {
      violations.push(...rule(code, stats));
    }
  } else {
    for (const rule of XML_RULES) {
      violations.push(...rule(code));
    }
    for (const rule of XML_PROPERTY_RULES) {
      violations.push(...rule(code, stats));
    }
  }
  return violations;
}

// Tool handler

/**
 * XML012 needs a second document, the entity's staging table. It is read from the
 * packages roots on disk (a staging table generated moments ago is there before it is
 * indexed); a table that cannot be found is no finding, never a guess.
 */
function checkEntityStagingKey(
  code: string,
  readTableXml: ((table: string) => string | undefined) | undefined,
): ValidationViolation[] {
  const staging = entityStagingTableName(code);
  if (!staging) return [];
  let xml: string | undefined;
  try {
    if (readTableXml) {
      xml = readTableXml(staging);
    } else {
      // The AxTable listing is cached per root: a staging table generated after the
      // first lookup is not in it, so a miss re-reads the listing once before giving up.
      let file = findTableXmlPath(staging);
      if (!file) {
        resetTableXmlIndexCache();
        file = findTableXmlPath(staging);
      }
      xml = file ? fs.readFileSync(file, 'utf8') : undefined;
    }
  } catch {
    return [];
  }
  return xml ? checkStagingKeyCoversEntityKey(code, xml) : [];
}

export async function validateXppTool(
  request: any,
  serverContext?: {
    symbolIndex?: PropertyStatsProvider & { getReadDb?: () => DbLike };
    /** Test seam for XML012: the XML of a table by name. Defaults to the packages roots. */
    readTableXml?: (table: string) => string | undefined;
  },
): Promise<any> {
  const raw = request?.params?.arguments ?? request;
  const parsed = validateXppArgsSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      isError: true,
      content: [{ type: 'text', text: `❌ Invalid parameters: ${parsed.error.message}` }],
    };
  }

  const { code, codeType = 'xpp', context } = parsed.data;
  const stats = typeof serverContext?.symbolIndex?.getPropertyPresenceRatio === 'function'
    ? serverContext.symbolIndex
    : undefined;
  const ctx = codeType === 'xpp' || codeType === 'xml-table'
    ? ruleContextFor(code, serverContext?.symbolIndex)
    : undefined;
  let violations = runRules(code, codeType, stats, ctx);
  if (codeType !== 'xpp') violations.push(...checkEntityStagingKey(code, serverContext?.readTableXml));
  // BP002 in a test class the source alone does not reveal (a method of a class that
  // reaches SysTestCase through a base such as a module's own test case).
  if (codeType === 'xpp' && violations.some(v => v.rule === 'BP002')) {
    try {
      const db = serverContext?.symbolIndex?.getReadDb?.();
      if (db && isTestClassInIndex(db, maskStringsAndComments(code), context)) {
        violations = violations.filter(v => v.rule !== 'BP002');
      }
    } catch { /* index unavailable: keep the warning */ }
  }

  const errors = violations.filter(v => v.severity === 'error');
  const warnings = violations.filter(v => v.severity === 'warning');

  if (violations.length === 0) {
    return {
      content: [{
        type: 'text',
        text: `✅ validate_code(syntax): no violations found${context ? ` in ${context}` : ''}.\n` +
          `Checked ${XPP_RULES.length + (codeType !== 'xpp' ? XML_RULES.length + XML_PROPERTY_RULES.length : 0)} rule groups` +
          `${codeType !== 'xpp' && stats ? ' (property rules driven by mined standard-model statistics)' : ''}.`,
      }],
    };
  }

  const lines: string[] = [];
  lines.push(
    `${errors.length > 0 ? '❌' : '⚠️'} validate_code(syntax): ` +
    `${errors.length} error(s), ${warnings.length} warning(s)` +
    (context ? ` in ${context}` : ''),
  );
  lines.push('');

  violations.forEach((v, idx) => {
    const icon = v.severity === 'error' ? '🔴' : '🟡';
    const lineInfo = v.line ? ` (line ${v.line})` : '';
    lines.push(`${icon} [${v.rule}]${lineInfo} — ${v.severity.toUpperCase()}`);
    lines.push(`   Excerpt : \`${v.excerpt}\``);
    lines.push(`   Fix     : ${v.fix}`);
    if (idx < violations.length - 1) lines.push('');
  });

  lines.push('');
  lines.push(
    errors.length > 0
      ? '⛔ Fix all errors before calling d365fo_file(action="create") or d365fo_file(action="modify").'
      : '⚠️  Address warnings where practical, then proceed.',
  );

  return {
    isError: errors.length > 0,
    content: [{ type: 'text', text: lines.join('\n') }],
  };
}
