/**
 * Tool-schema token budget — a regression ratchet on the cost of the ListTools
 * payload, which is sent to the model on (at least) every new session and is
 * the server's largest fixed token cost.
 *
 * Rationale: the 20 tool schemas are verbose on purpose (the descriptions encode
 * hard-won D365FO patterns that prevent failed/retried calls), so the goal is
 * NOT to minimise blindly — it is to make the size *visible and bounded* so it
 * cannot creep upward unnoticed. Lower these ceilings whenever the schema is
 * trimmed; raise them only deliberately (e.g. a new tool), the same way
 * toolInventory.test.ts guards the tool *count*.
 *
 * Measured against the REAL serialized payload (not the source), because that
 * is what the client bills. We pull the registered `tools/list` handler off the
 * constructed server rather than standing up a transport — the handler ignores
 * its request/extra args, so a direct call returns the exact wire payload.
 */

import { describe, it, expect, vi } from 'vitest';
import { createXppMcpServer } from '../../src/server/mcpServer';

// ~4 chars/token is the usual rough conversion for English+JSON; only used for
// the human-readable log line, never for assertions.
const CHARS_PER_TOKEN = 4;

// Ceilings in characters of serialized JSON.
//
// Ratcheted down hard by issue #825: `d365fo_file` (9,888 -> 4,781) and
// `generate_object` (8,602 -> 3,135) stopped inlining a discriminated union of
// every operation and its parameters. Both now publish the DISCRIMINATORS only
// — action/objectType/operation/mode/pattern as closed enums — and the
// parameter contract behind the one the agent picks is fetched once from
// get_knowledge(kind="op-spec"), backed by d365foFileOpSpecs.ts and
// generateObjectOpSpecs.ts. get_knowledge paid ~490 chars for that lookup.
//
// What is left in those two schemas is close to the floor: the two closed enums
// in d365fo_file alone are ~1,185 chars, and the remaining prose is the
// behavioural warnings (immediate apply, isError=false, never hand-build the
// prefix) that stop failed calls — which cost far more than the bytes do.
//
// Ratcheted again by the round-trip work, which needed headroom it did not have:
// 53,450 of 53,500 chars were used, and `labels` sat 3 chars under its per-tool
// cap, so no change could be paid for. Three trims, ~3,850 chars:
//   • get_method and suggest_edt unpublished. Both were folded into a tool that
//     already had the object in hand — get_object_info(options.method) and
//     prepare(fieldsHint) — and get_method's mandated chain (search →
//     get_object_info → get_method) spent a round trip to read one signature.
//     Their handlers stay routable, so an agent holding the old name still gets
//     an answer instead of an unrecoverable "unknown tool".
//   • `labels` write plumbing — 13 knobs (packagePath, languages, sortLabels, …)
//     that are auto-resolved on the normal path — moved behind
//     get_knowledge(kind="op-spec", topic="labels"), the same trade #825 made
//     for d365fo_file. labels: 6,197 -> 4,465.
//   Net after re-spending some of it on the folded get_method contract: 53,450 -> 49,776.
//   • the 23-value object-type enum was inlined THREE times in `search`; the two
//     nested copies now point at the top-level one.
//
// Raised DELIBERATELY, by 451 chars, to spend part of that headroom on
// d365fo_file's operations[] (4,781 -> 5,232): several edits to one object in a
// single call. This is the trade the trim was for — the description costs ~450
// chars once per session, and it removes six or more round trips from every
// ordinary table change, each of which re-bills the entire cached context.
//
// Raised again by ~200 chars for prepare's `operation`, which makes prepare
// return the write contract itself. Deferring those contracts out of the schema
// (#825) had traded bytes for a discovery hop — get_knowledge(kind="op-spec")
// on nearly every write flow — and this buys the hop back for a fraction of
// what inlining them cost.
//
// Headroom is small on purpose so creep is caught early: both ceilings are the
// next round hundred above the measured payload.
//
// Phase 1.7 (reader payloads) added ~50 chars to get_object_info's `options`
// description to name the new pagination knobs — table fieldsOffset/fieldFilter
// and form maxControls. That is not optional text: a knob the model cannot see
// does not shrink anything, so those chars buy back thousands per call. Against
// main alone it needed the ceiling at 53_700; combined with the Phase 1.5 trim
// it fits far below, so the ceiling is set from the real measured payload.
//
// Raised by ~1,000 chars for get_knowledge's new kind="bp-moniker": validate an
// exact BP-check moniker, search by scenario when there is no moniker yet, or
// render a _BPSuppressions.xml <Diagnostic> block — all backed by names/text
// extracted from a real D365FO install (src/knowledge/bpMonikers/), not typed
// from memory. A moniker guessed wrong and only caught by reading the xppc log
// by hand is the failure this buys back. Only the four fields a caller cannot
// work without are published (action, moniker, path, justification); the rest —
// limit, message, severity, itemSpecific, and the elementType/elementName
// fallback for deriving a path — stay in the zod handler schema, the same trade
// already made for `labels`.
//
// Raised DELIBERATELY by ~350 chars for the three removal capabilities d365fo_file
// was missing: the `delete` action (an object's XML plus its .rnrproj entry) and
// the remove-control / remove-entry-point operations. All three are enum values
// plus one line of prose for the action — the parameters stay behind
// get_knowledge(kind="op-spec"), as #825 requires. An operation the model cannot
// see is an operation it works around by rewriting the whole object with
// action="create", overwrite=true, which costs orders of magnitude more than the
// enum value does and loses metadata as well.
//
// Raised by ~50 chars for add-query-range / remove-query-range — two XML-only
// operations for inserting/removing ViewMetadata filter ranges on data entities.
// Lowered to bank the removal of build_d365fo_project.buildReferencedModels, a
// parameter whose handler hard-codes `false` and ignores it (buildProject.ts).
// The ratchet only works in this direction: fit the change to the budget, never
// the budget to the change.
// Lowered again after unpublishing parameters no caller passed in 273 sampled
// tool calls (search: workspacePath/includeWorkspace/globalTypeFilter/deduplicate/
// crossReference; labels: the list/list-files and limit aliases; trigger_db_sync:
// tableName) and de-duplicating prose the tool description already carried. Every
// one of those keys is still accepted by its handler — only the advertisement is
// gone. Measured payload after the trim: 49_210.
// Lowered again after de-duplicating prose that two schemas stated twice:
// undo_last_modification carried the story of how it got its name, and
// find_references spelled the "Owner.method or it over-reports" rule out in full
// both in its description and in the parameter that rule applies to. Measured
// payload after: 48_904.
// Lowered again by the 2026-08-25 round-trip audit. prepare's `operation` now
// takes SEVERAL operations comma-separated, so ONE prepare returns every write
// contract an ordinary table change needs (add-field + add-index +
// add-field-to-field-group) instead of one — measured over 1,400 real MCP calls,
// get_knowledge was called 186 times against only 81 prepares, nearly all of them
// op-spec lookups a prepare could have answered. That clause was paid for inside
// the two schemas it belongs to, and then some: `prepare.mode` and
// `get_knowledge.kind` restated the enum bullet lists their own tool descriptions
// already carry, and `get_knowledge.topic` listed twelve example topics the
// description had already named. Measured payload after: 48_436.
// Lowered again by the same audit's post-build tools. verify_d365fo_project and
// run_bp_check now say WHEN they are worth calling — after a BUILD, not after a
// write, because d365fo_file already verifies its own write inline and
// build_d365fo_project(bpCheck:true) already folds the BP check into the build.
// That is what the 1,400-call sample shows being got wrong: 39 run_bp_check and
// 35 verify_d365fo_project calls, largely right after writes. Paid for inside
// those three schemas and then some, by unpublishing parameters that were never
// worth their bytes: run_bp_check's targetFilter/targetElementType (the
// single-object spelling of the objects[] the schema itself calls "preferred",
// passed 0 times in 273 sampled calls), verify's auto-resolved packageName/
// packagePath, and build's self-described "(Legacy)" projectPath. All five are
// still accepted by their handlers — only the advertisement is gone. Net across
// the three schemas, measured in isolation against HEAD: 48,904 -> 48,502.
// Measured payload for the whole tree after: 48_034.
// Lowered again by the same audit's Phase C, which folded three tools into the
// tools that already owned their subject and paid for the folds with trims —
// 23 published tools -> 20:
//   • undo_last_modification -> d365fo_file(action="undo"). `filePath` was
//     already on d365fo_file, the tool is already annotated destructive, and the
//     "discards ALL uncommitted changes to the file, not just the last edit"
//     warning moved with it.
//   • review_workspace_changes -> get_workspace_info(changes=true). Both LOCAL,
//     both read-only, both about one workspace. Its published description also
//     promised "BP violations, missing labels, CoC patterns" while the handler
//     ran `git diff HEAD --unified=3`; the folded knob says what it returns.
//   • trigger_db_sync -> build_d365fo_project(dbSync), on the `bpCheck`
//     precedent: a sync always follows a successful build.
// Paid for inside the schemas that grew, and then some: d365fo_file bought its
// `undo` enum value back out of its own prose (5,676 -> 5,649, still the largest
// tool), get_object_info stopped inlining the object-type enum a second time in
// objects[] (`search` already solved this the same way), four discriminator
// parameters stopped restating the bullet list their own tool description
// carries (generate_object.mode, security_info.mode, object_patterns.domain,
// validate_code.mode), and update_symbol_index dropped the half of its
// description that was an essay rather than the two facts the inventory test
// pins. All three retired names stay ROUTABLE, so an agent holding one still
// gets an answer. Measured payload after: 44_919.
// Then the three report-extension patterns (report-dataset-extension,
// report-custom-design, report-menu-redirect) were published, and paid for
// twice over inside generate_object's own schema, on the same principle: its
// `pattern` description opened with a roll-call of five values printed verbatim
// in the enum immediately above it, and its `params` description repeated the
// op-spec pointer that the tool description already carries. 73 chars of new
// enum, 138 chars of restatement removed. Measured payload after: 44_936 —
// below where it stood before the patterns were added.
//
// Then `prepare` published the five extension objectTypes (#983 — the handler
// accepted them while the tool list did not offer them), paid for the same way
// inside prepare's own schema: `operation` said the parameter contracts come
// back in this response AND "so no separate op-spec call", and `objectName`
// carried a cross-reference to d365fo_file that an agent at that point in the
// flow does not need. ~100 chars of new enum, ~150 of restatement and prose
// removed. Measured payload after: 44_951.
//
// Then d365fo_file published objectType "model-descriptor" and the operations
// add-/remove-module-reference: +67 serialized chars (5_640 -> 5_707), the cost
// of giving the model descriptor a write path at all. It was the ONE file under
// src/Metadata the server could read and not write, so every <ModuleReferences>
// entry — a mandatory step before code that names a type from another model —
// was a hand-edited XML carve-out. Parameters stay in the op-spec registry.
//
// Then find_references published the targetTypes #1064 had taught its handler
// (data-entity, map, menu-item: +32 chars) and paid for them inside its own
// schema: targetType's description repeated the label rule the tool description
// already states, the tool description closed on "Essential for impact analysis
// before refactoring", and targetType advertised `default: 'all'` — untrue, since
// an omitted targetType takes the untyped path, which is NOT 'all' (a bare method
// name is resolved to its declaring types, and with 'all' it is not).
// Measured payload after: 45_015. The ceiling stays where it is on purpose: the
// 85 chars under it are what the index/field-group targetTypes need next.
// They took 63 of them (#1067): the two enum values and the "Table.Name" form in
// targetType's description. Measured payload after: 45_078.
//
// d365fo_file's undo line gained "outside git, only if created this session": it
// said "untracked → deleted", and on a TFVC workspace — every file untracked as far
// as git can see — an agent read that as "undo deletes any file it is pointed at"
// and would not use undo at all. Paid for in the same description ("returns the
// contract for the one you picked" → "returns its contract"), so the ceiling holds.
//
// validate_object_naming published `baseObjectType` (the extended object's type,
// which picks the extension class name format) and paid for it inside its own
// schema: objectType's "Type of the D365FO object" restated its enum, and the tool,
// baseObjectName and modelPrefix descriptions said the same in fewer words.
// Measured payload after: 45_076 (was 45_096). The ceiling holds.
//
// build_d365fo_project published `deploy` (UDE: deploy the built package to the
// cloud runtime tests run in) and the UDE meaning of `dbSync` with it, ~220 chars.
// Paid for in the same schema — `wait` restated the tool description's "Blocks
// until done — call ONCE", `waitTimeoutMs` said its part in fewer words — and by
// leaving out `openWorldHint: false` on the two tools that do reach the cloud
// (true is the spec default). Measured payload after: 45_083. The ceiling holds.
//
// get_object_info's objectType enum gained security-privilege, the new read path
// for AxSecurityPrivilege: label, tags, entry-point permissions, and the duties
// that reference it. The enum value appears once in objectType's enum array and
// once in the tool description. No new tool, no new parameter. Measured payload
// after: 45_117. Ceiling raised DELIBERATELY to the next round hundred: 45_200.
//
// d365fo_file's operation enum gained add-duty, remove-duty, add-privilege and
// remove-privilege (+60). Paid for in `properties`, whose description listed example
// properties the op-spec it points to returns, and said "creation" under a [create]
// tag (-68). Measured payload after: 45_070, with `deploy` above. The ceiling holds.
//
// get_object_info's objectType enum gained menu and menu-extension. Paid for in its
// description, which spelled out the six *-extension types its own enum already
// lists. Measured payload after: 45_020 (was 45_072). The ceiling holds.
//
// run_systest_class's className says that on UDE it takes several classes of one model,
// comma-separated, sent as one run (+40, no new parameter, the type stays string). Its
// description says "classes". Measured payload after: 45_060. The ceiling holds.
//
// get_object_info's options name methodOffset for forms too, now that form methods
// are paged like a class's (+13, no new parameter). Measured payload after: 45_089
// (was 45_076). The ceiling holds.
//
// build_d365fo_project published `xref` (refresh the cross-reference database with an
// xppc -xrefonly pass after a successful build), ~140 chars. Paid for in the same schema:
// the tool description's "(wait:false = legacy polling mode)" restated `wait`, bpCheck's
// round-trip sentence and waitTimeoutMs's "still running" snapshot said their part in
// fewer words, and `force` lost "any … processes". Measured payload after: 45_098. The
// ceiling holds.
//
// verify_d365fo_project's `objects` takes an entry "git:<ref>": the wiring of every object
// changed since the ref (project, menu item security chain, label ids, sync), no new
// parameter, the same magic entry run_bp_check takes. Paid for in the same schema: `objects`
// no longer restates the tool description's "omit to verify the entire project", and
// objectType/objectName lost "Type of D365FO object" and "Name of the object", which say
// what the enum and the key already do. Measured payload after: 45_065. The ceiling holds.
//
// `labels` gained the `delete-file` action, paid for inside the same tool: a one-line
// bullet, and `model`/`labelFileId` lost an action tag that listed nearly every action.
// The ceiling holds.
//
// get_object_info gained the `ignore-diagnostic-list` type (the enum, twice). Paid for in the
// same schema: the description no longer says the sections come back per object, which
// the plural form already implies, and `options` no longer says it applies to every objects[]
// entry (the plural form's own `options` text says so) to make room for the path/moniker
// filters. The ceiling holds.
//
// d365fo_file's objectType enum gained workflow-category, workflow-type and
// workflow-approval (+56), the create path for workflow metadata that agents used to
// hand-write. Paid for in the same schema: objectName and modelName no longer restate
// the description's "Model + prefix auto-applied." Measured payload after: 45_093. The
// ceiling holds.
//
// Thirteen parameter descriptions lost what their type, their enum or the tool's own text already
// says: 45_095 -> 44_726, and the ceiling follows it down.
//
// d365fo_file's operation enum gained add-part (+11), the writer for a form's <Parts>. Paid for in
// the same schema: the operation description drops "using" and "surgical", which the text around
// them already says (-15). The ceiling holds.
// It gained remove-part (+14), the counterpart that takes a part out of <Parts>. Within the ceiling.
// Raised DELIBERATELY by 200 for get_workspace_info's `deepLink` (+176): the URL that opens a
// menu item or runs a class on the dev environment. Agents spelled `?mi=` by hand and got the
// `action:` prefix and SysClassRunner wrong; one string parameter is the whole contract.
// Raised DELIBERATELY by 200 for get_workspace_info's `base` and the AOT summary of `changes`
// (+178): the change set of a branch per object and element (fields, methods, controls), which
// replaced reading a whole-branch `git diff` of AOT XML.
// Raised DELIBERATELY by 300 for run_systest_class's `changedSince` and `listOnly` (+224): the
// tests of a change set, picked from the repository, instead of the agent guessing which test
// classes cover the objects it changed. `className` is no longer required (+-2).
//
// Raised DELIBERATELY by 300 for analyze_code mode="impact" (+226): a change set's DB sync
// level, its users, what still names a removed field or method, and its unprivileged entry
// points in one read, before a deploy rather than after a failed one.
// validate_code `objects` (stored objects by AOT name, file path or "git:<ref>") is paid for inside
// validate_code's own schema: its description lost the rule list the syntax bullet repeated, and
// code/context lost words their names say. Measured payload after: 44_796. The ceiling holds.
// Raised DELIBERATELY by 200 for analyze_code mode="integration" (+205): a model's OData and DMF
// readiness (public names, keys, staging tables) and its services and business events, which
// otherwise took one get_object_info per entity and a hand comparison of their names.
// d365fo_file's objectType enum gained form-part (+12), the create path for AxFormPart. Paid for
// in the same schema: `overwrite` lost its description ("Allow overwriting."), which its name and
// xmlContent's "+overwrite=true rewrites an object" already say. Measured payload after: 44_755
// (was 44_778). The ceiling holds.
// d365fo_file's objectType enum gained cue and cue-group (+18), the create path for AxPartCue
// and AxPartCueGroup. Paid for in the same schema: modelName drops "(source models)", which
// "NEVER from search results" already covers, and xmlContent says "(overwrite=true to replace)".
// Measured payload after: 44_771 (was 44_778). The ceiling holds.
// d365fo_file's objectType enum gained resource (+11), the create path for AxResource and its
// content file. Paid for in the same schema: createBackup's "[modify] Back up first." keeps only
// "[modify]", which its name already completes. Measured payload after: 44_774 (was 44_778). The
// ceiling holds.
// d365fo_file's objectType enum gained view-extension (+17). Paid for in the same schema:
// filePath says "no index lookup (objects just created)" in fewer words. Measured payload
// after: 44_777. The ceiling holds.
// d365fo_file's objectType enum gained workflow-task and workflow-automated-task (+42). Paid for
// in the same schema: operations[] says how a create runs them and what comes back in fewer
// words. Measured payload after: 44_781. The ceiling holds.
// d365fo_file's objectType enum gained composite-data-entity (+24). Paid for in the same schema:
// `params` says "per its op-spec" instead of "per the op-spec lookup above". Measured payload
// after: 44_779. The ceiling holds.
// d365fo_file's objectType enum gained aggregate-dimension and aggregate-data-entity (+46). Paid
// for in the same schema: addToProject no longer says "keep the default" (the default says it)
// and projectPath is shorter. Measured payload after: 44_791. The ceiling holds.
// Merged together (2026-12-22 merge train), the five deliberate raises above add up: 44_800 +
// 200 + 200 + 300 + 300 + 200 = 46_000. Measured payload with every PR of that train: 45_812.
// d365fo_file's objectType enum gained the four workflow provider kinds (+120). Paid for in the
// same schema: objectType, sourceCode, operations[] and params say the same in fewer words.
// Measured payload after: 45_992 (was 45_999). The ceiling holds.
const TOTAL_BUDGET = 46_000;
// axdb_sql is published only once SQL is configured, so TOTAL_BUDGET above —
// the payload every default install sends — does not carry it. A configured
// install does: measured 324 chars for the tool (its schema, description and
// annotations), 45,078 -> 45,402. That is an allowance for an opt-in surface,
// not headroom for the default one: it is asserted separately below.
// 330 -> 365: the description now says that rows go to the AI provider. Measured 358 chars.
const SQL_CONFIGURED_ALLOWANCE = 365;
// trace_d365fo likewise: published only once trace.enabled is true, so it is an
// allowance for an opt-in surface asserted on its own, not part of TOTAL_BUDGET.
// Measured 381 chars for the tool (schema, description, annotations).
const TRACE_ENABLED_ALLOWANCE = 400;
// tfvc likewise: published only once tfvc.enabled is true. Its parameters live in its contract
// (action=contract), so the published surface is the action enum, description and annotations.
// Measured 457 chars with history and view in the action enum.
const TFVC_ENABLED_ALLOWANCE = 500;
const LARGEST_TOOL_BUDGET = 5_800;

async function getTools(): Promise<Array<{ name: string }>> {
  const ctx: any = { symbolIndex: {}, parser: {} };
  const server: any = createXppMcpServer(ctx);
  const handler = server._requestHandlers?.get('tools/list');
  if (!handler) throw new Error('tools/list handler not registered on the server');
  const res = await handler({ method: 'tools/list' }, {});
  return res.tools;
}

describe('tool schema token budget', () => {
  it('adds no more than the SQL allowance once AxDB SQL is configured', async () => {
    vi.stubEnv('D365FO_SQL_ENABLED', 'true');
    vi.stubEnv('D365FO_SQL_SERVER', 'localhost');
    try {
      const tools = await getTools();
      expect(tools.map(t => t.name)).toContain('axdb_sql');
      expect(tools.length).toBe(21);
      expect(JSON.stringify(tools).length).toBeLessThan(TOTAL_BUDGET + SQL_CONFIGURED_ALLOWANCE);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('adds no more than the trace allowance once tracing is enabled', async () => {
    vi.stubEnv('D365FO_TRACE_ENABLED', 'true');
    try {
      const tools = await getTools();
      expect(tools.map(t => t.name)).toContain('trace_d365fo');
      expect(tools.length).toBe(21);
      const traceChars = JSON.stringify(tools.find(t => t.name === 'trace_d365fo')).length;
      // eslint-disable-next-line no-console
      console.error(`[tool-budget] trace_d365fo ${traceChars} chars`);
      expect(JSON.stringify(tools).length).toBeLessThan(TOTAL_BUDGET + TRACE_ENABLED_ALLOWANCE);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('adds no more than the tfvc allowance once TFVC is enabled', async () => {
    vi.stubEnv('D365FO_TFVC_ENABLED', 'true');
    try {
      const tools = await getTools();
      expect(tools.map(t => t.name)).toContain('tfvc');
      expect(tools.length).toBe(21);
      const tfvcChars = JSON.stringify(tools.find(t => t.name === 'tfvc')).length;
      // eslint-disable-next-line no-console
      console.error(`[tool-budget] tfvc ${tfvcChars} chars`);
      expect(JSON.stringify(tools).length).toBeLessThan(TOTAL_BUDGET + TFVC_ENABLED_ALLOWANCE);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('total ListTools payload stays within the token budget', async () => {
    const tools = await getTools();
    const chars = JSON.stringify(tools).length;
    // eslint-disable-next-line no-console
    console.error(
      `[tool-budget] ${tools.length} tools · ${chars} chars ≈ ${Math.round(chars / CHARS_PER_TOKEN)} tokens ` +
      `(budget ${TOTAL_BUDGET} chars)`,
    );
    expect(tools.length).toBe(20);
    expect(chars).toBeLessThan(TOTAL_BUDGET);
  });

  it('no single tool dominates the payload beyond its cap', async () => {
    const tools = await getTools();
    const sizes = tools
      .map(t => ({ name: t.name, chars: JSON.stringify(t).length }))
      .sort((a, b) => b.chars - a.chars);
    // eslint-disable-next-line no-console
    console.error('[tool-budget] top 5: ' + sizes.slice(0, 5).map(s => `${s.name}=${s.chars}`).join(', '));

    const largest = sizes[0];
    expect(
      largest.chars,
      `largest tool schema '${largest.name}' (${largest.chars} chars) exceeds the per-tool cap`,
    ).toBeLessThan(LARGEST_TOOL_BUDGET);
  });

  it('keeps the two discriminated-union tools off the inline-parameter path', async () => {
    // Issue #825: d365fo_file and generate_object were a quarter of the payload
    // because each inlined every operation's parameters. The guard is a size cap
    // per tool PLUS the reason the size holds — both point at the op-spec lookup,
    // so an agent that no longer sees the params still knows where they live.
    const tools = await getTools();
    const byName = new Map(tools.map(t => [t.name, t]));

    // Action "project" (create/delete/add-object/remove-object — the .rnrproj and
    // .sln entry were the last hand-written files in the flow) cost ~117 serialized
    // chars and was paid for inside d365fo_file's own schema, not with a cap raise:
    // the opening line re-listed the actions its bullets list, create named its file
    // encoding, delete and the Windows note restated what the bullets already say,
    // objectType said [delete] takes the enum it is published with, and properties
    // restated the op-spec paragraph. d365fo_file 5,715 -> 5,705; payload 45,093.
    //
    // d365fo_file's cap moved 5,700 -> 5,780 when objectType "model-descriptor"
    // and operations add-/remove-module-reference were published (5,640 -> 5,707
    // serialized chars: 19 for the objectType, 48 for the two operations). That
    // is ~67 chars on EVERY request, for the write path that closes the last
    // hand-edited-XML hole under src/Metadata — a model descriptor was the only
    // file the server could read but not write. The parameters stay out of the
    // schema, in the op-spec registry, like every other operation's.
    //
    // 5,780 -> 5,800 for operation "move-object" (15 chars in the enum, 5,780
    // measured). Its parameters (targetModel, dryRun) live in the op-spec too.
    for (const [name, cap] of [['d365fo_file', 5_800], ['generate_object', 3_400]] as const) {
      const tool: any = byName.get(name);
      expect(tool, `${name} is not published`).toBeDefined();
      const chars = JSON.stringify(tool).length;
      expect(chars, `${name} (${chars} chars) grew past its post-#825 cap`).toBeLessThan(cap);
      expect(tool.description, `${name} must name the op-spec lookup`).toContain('kind="op-spec"');
      expect(tool.inputSchema.properties.params, `${name} must expose a loose params object`).toMatchObject({
        type: 'object',
        additionalProperties: true,
      });
    }
  });
});
