# Hardening ledger

Maintained by `/harden` (.claude/commands/harden.md). Numbers are measured; an entry without
evidence is marked as a hypothesis.

## Baseline

### 2026-12-16 · branch point b82c1024 (v1.27.1 + unreleased), Windows VM, Node 24.13

| Measure | Value |
| --- | --- |
| typecheck / lint | clean / 0 errors, 14 warnings |
| format:check | 1,207 errors; not a CI gate by decision (ci.yml "LINT ONLY") |
| vitest | 9,546 passed, 1 failed, 6 skipped of 9,553 (698 files, 504 s, with other disk load) |
| the failure | tests/knowledge/apiSymbols.test.ts, 120 s timeout against the live index; passes without the load |
| coverage (after run 1) | statements 81.22, branches 73.06, functions 84.45, lines 83.16 % |
| integration | 3 passed, 2 skipped |
| tools/list | 20 tools, 45,095 chars (ceiling 45,100). Largest: d365fo_file 5,715, labels 3,772, object_patterns 3,737, extension_info 2,964, generate_object 2,939 |
| systemInstructions.ts / copilot-instructions.md | 16,980 / 11,683 bytes |
| cold start to first tools/list | median 3,117 ms (3,014–3,178), 7 runs, `scripts/bench-startup.ts`, dist 1.27.1, write-only |
| first get_workspace_info after start | median 11,188 ms (8,487–11,487), same runs |
| eval report | 11 of 12 passed (claude-sonnet-5-5); entity-security failed (MODEL_ERROR) |
| knowledge audit | 484 references covered by the snapshot; 100 of 108 entries still without sources |

Least-covered files under src/tools (statements %): smart/suggestEdt 7.8, smart/suggestImplementation 8.4,
knowledge/formPattern 14.3, knowledge/getTablePatterns 16.7, xml/generateMetadata 21.6, sdlc/tfvc/tfExe 22.6,
knowledge/apiUsagePatterns 23.8, xml/generateTableRelation 26.1, sdlc/dbSync 28.4, readers/completion 38.1,
smart/generateRelationXpp 48.1, xml/xmlTemplateGenerator 50.5, write/ops/methods/methods 54.0,
xml/generateTableFields 54.2, knowledge/analyzeExtensionPoints 54.9.

Not measured yet: p50 per tool against an index, EXPLAIN QUERY PLAN of the hot queries, peak RSS.

### 2026-12-16 · run 2, commit 9f5852cb

vitest 9,610 passed, 0 failed, 6 skipped (701 files); coverage statements 81.29, branches 73.18, functions 84.50,
lines 83.22 %; typecheck clean, lint 0 errors, 14 warnings. Startup and tools/list not measured again: no schema change.

### 2026-12-16 · run 3

vitest 9,641 passed, 0 failed, 6 skipped (701 files); coverage statements 81.38, branches 73.28, functions 84.58,
lines 83.31 %; typecheck clean, lint 0 errors, 14 warnings. tools/list and startup not measured again: no schema change.

### 2026-12-16 · run 4

vitest 9,683 passed, 0 failed, 6 skipped (703 files); coverage statements 81.39, branches 73.30, functions 84.58,
lines 83.32 %; typecheck clean, lint 0 errors, 14 warnings. modifyD365File.ts ceiling 3,188 → 3,106 lines.
tools/list and startup not measured again: no schema change. Evals extensions,
change-lifecycle and data-model passed (claude-opus-5-5) on a dist with runs 1-3, without the commits of run 4; the
records name the HEAD of the repository (f0486601), not the build that ran.

### 2026-12-16 · run 5

vitest 9,693 passed, 0 failed, 6 skipped (704 files); coverage statements 81.41, branches 73.37, functions 84.59,
lines 83.33 %; typecheck clean, lint 0 errors, 14 warnings. Label query on the full index: 11–76 ms → 9–115 ms for
nine words, 707 → 762 ms for "the" (single runs). tools/list and startup not measured again: no schema change. Evals
change-lifecycle and extensions passed (claude-opus-5-5) on a dist with runs 1-4, without this run's commit.

### 2026-12-16 · run 6

vitest 9,712 passed, 0 failed, 6 skipped (706 files); coverage statements 81.42, branches 73.39, functions 84.59,
lines 83.35 %; typecheck clean, lint 0 errors, 14 warnings. Bridge built and attested against metamodel 7.0.7996.33 (this
VM; the previous attestation was made on 7.0.8358.21). tools/list and startup not measured: no schema change. No eval run.

### 2026-12-16 · run 7

vitest 9,732 passed, 0 failed, 6 skipped (707 files); coverage statements 81.45, branches 73.44, functions 84.63,
lines 83.38 %; typecheck clean, lint 0 errors, 14 warnings. tools/list and startup not measured: no schema change. No eval run.

### 2026-12-16 · run 8

vitest 9,777 passed, 0 failed, 6 skipped (708 files); coverage statements 81.48, branches 73.49, functions 84.66,
lines 83.4 %; typecheck clean, lint 0 errors, 14 warnings. tools/list and startup not measured: no schema change. No eval run.

### 2026-12-16 · run 9

vitest 9,797 passed, 0 failed, 6 skipped (708 files); coverage statements 81.5, branches 73.53, functions 84.67,
lines 83.42 %; typecheck clean, lint 0 errors, 14 warnings. Two earlier full runs failed on different tests while the
VM was loaded (8, then 1 by its 120 s timeout); each of those files passed alone, and two full runs after that were
green. tools/list and startup not measured: no schema change. No eval run.

### 2026-12-16 · run 10

vitest 9,842 passed, 0 failed, 6 skipped (709 files); coverage statements 81.58, branches 73.68, functions 84.75,
lines 83.51 %; typecheck clean, lint 0 errors, 14 warnings. tools/list and startup not measured: no schema change.
No eval run.

### 2026-12-16 · run 11

vitest 9,963 passed, 0 failed, 6 skipped (710 files); coverage statements 81.62, branches 73.78, functions 84.79,
lines 83.54 %; typecheck clean, lint 0 errors, 14 warnings. tools/list and startup not measured: no schema change.
No eval run.

### 2026-12-16 · run 12

vitest 9,999 passed, 0 failed, 6 skipped (711 files); coverage statements 81.66, branches 73.85, functions 84.85,
lines 83.57 %; typecheck clean, lint 0 errors, 14 warnings. tools/list and startup not measured: no schema change.
No eval run.

### 2026-12-16 · run 13

vitest 10,043 passed, 0 failed, 6 skipped (712 files); coverage statements 81.69, branches 73.91, functions 84.94,
lines 83.61 %; typecheck clean, lint 0 errors, 14 warnings. tools/list and startup not measured: no schema change.
No eval run.

### 2026-12-16 · run 14

vitest 10,055 passed, 0 failed, 6 skipped (712 files); coverage statements 81.69, branches 73.91, functions 84.94,
lines 83.61 %; typecheck clean, lint 0 errors, 14 warnings. tools/list and startup not measured: no schema change.
No eval run.

### 2026-12-16 · run 15 (branch claude/harden-prompts, after the merge of #1463)

vitest 10,071 passed, 0 failed, 6 skipped; coverage statements 81.74, branches 73.97, functions 85, lines 83.66 %;
typecheck clean, lint 0 errors, 14 warnings. tools/list and startup not measured: no schema change. No eval run.

### 2026-12-16 · run 16 (branch claude/harden-staging-copy, on top of #1464)

vitest 10,079 passed, 0 failed, 6 skipped; coverage statements 81.74, branches 73.97, functions 85.00, lines 83.66 %;
typecheck clean, lint 0 errors, 14 warnings. tools/list and startup not measured: no schema change. No eval run.

### 2026-12-16 · run 17 (branch claude/harden-config-bom, on top of #1465)

vitest 10,103 passed, 0 failed, 6 skipped; coverage statements 81.74, branches 73.97, functions 85.01, lines 83.67 %;
typecheck clean, lint 0 errors, 14 warnings. tools/list and startup not measured: no schema change. No eval run.

### 2026-12-17 · run 18 (branch claude/harden-scalar-properties, on top of #1470)

vitest 10,152 passed, 0 failed, 6 skipped; coverage statements 81.76, branches 74.02, functions 85.04, lines 83.69 %;
typecheck clean, lint 0 errors, 14 warnings. tools/list and startup not measured: no schema change. No eval run.

### 2026-12-17 · run 19 (branch claude/harden-property-path, on top of #1471)

vitest 10,205 passed, 0 failed, 6 skipped; coverage statements 81.81, branches 74.09, functions 85.09, lines 83.73 %;
typecheck clean, lint 0 errors, 14 warnings. tools/list and startup not measured: only op-spec text changed. No eval run.

## Coverage matrix

✅ only where an eval task passed or a test named here proves the path. ❓ means nobody has checked
in a hardening run, not that it is broken.

| Scenario | Path | Status | Evidence |
| --- | --- | --- | --- |
| Enum, EDT, configuration key, table | create → build → BP | ✅ | eval data-model |
| Table index flags, included columns, valid-time-state | create / add-index / modify-index | ⚠️ | createSpecValues, indexParameterHonesty, directXmlModifyIndex; create built on the VM in run 3, add-index / modify-index not |
| Table relations | create / add-relation | ⚠️ | createSpecValues, relationParameterHonesty; create built on the VM in run 3, add-relation not |
| Query, view, tile | create | ✅ | eval query-view-tile |
| Maps, table inheritance, TempDB, aggregate entities | create / modify | ❓ | |
| CoC, data event, delegate | extension_info → class | ✅ | eval coc-events |
| Table, form, EDT, enum extensions | *-extension | ✅ | eval extensions |
| X++ collections, strings, SysTest | class + run_systest_class | ✅ | eval xpp-logic |
| Set-based operations, transactions and retry, .NET interop | knowledge + validate_code | ❓ | |
| SysOperation batch with dialog | class | ✅ | eval batch |
| RunBase, parallel batch tasks, retryable batch | knowledge | ❓ | |
| Form patterns, controls, menu wiring | form create / modify | ✅ | eval forms |
| Header/lines document with number sequence | table + form + security | ✅ | eval document-slice |
| Workspaces, KPIs, lookups | create | ❓ | |
| SSRS report with parameter | report | ✅ | eval report (passed, classed TOOL_DEFECT) |
| Electronic Reporting, Office templates | | ❓ | |
| Custom service, business event | create | ✅ | eval integration |
| Data entity behind a security chain | data-entity + security-* | ⚠️ | eval entity-security failed on a duplicate label (H-006) |
| OData actions, virtual entities, dual-write | knowledge | ❓ | |
| XDS policy, license code, segregation of duties | create / security_info | ❓ | |
| Labels | labels | ❓ | |
| Modify, remove, delete | d365fo_file | ✅ | eval change-lifecycle |
| Workflow category / type / approval | create | ❓ | unreleased |
| TFVC, tracing, AXDB SQL | opt-in tools | ❓ | |
| UDE, Azure read-only deployment | | ❓ | |

Totals: ✅ 11 / ⚠️ 3 / ❌ 0 / ❓ 11

## Open findings

| ID | Sev | Class | Evidence | Next step |
| --- | --- | --- | --- | --- |
| H-006 | S2 | VALIDATOR_GAP | eval entity-security: an entity reusing a standard entity's label got no warning; xppbp raised DataEntityDuplicateLabelCheck | Check the label against indexed entities on create |
| H-008 | S2 | half write | Found in review: create with operations[] creates the object before the values of its operations are checked | Ask `refuse` for every entry before the create |
| H-009 | S3 | performance | First get_workspace_info 11.2 s median after start, against 3.1 s for tools/list | Profile; bridge start suspected, not shown |
| H-010 | S3 | tokens | tools/list is 5 chars under its ceiling | Trim before the next schema addition |
| H-011 | S4 | accounting | Found in review: an in-place relation edit that changes nothing is counted as applied in a batch | Set `skipped` |
| H-012 | S4 | contract | Found in review: add-index on a table-extension prefixes the name, so modify-index with the short name later in the same batch misses it | Apply the same prefix rule |
| H-013 | S4 | static | tests/ and scripts/ under tsc: 2,015 errors, 1,394 of them TS2835 (missing .js suffix). Those in scripts/ include real type errors (oracles/aotMembers.ts 132–175) | Type-check scripts/ first |
| H-017 | S2 | false assertion | Nested keys are only checked on table, table-extension, enum and enum-extension. Map, view, query, service, report, tile and business-event lists are not audited | Same check per builder |
| H-018 | S4 | clarity | create with `xmlContent` and `properties` writes the XML as it is and says nothing about the ignored lists (table extension, enum); `sourceCode` on a table extension not checked either | One line in the reply |
| H-022 | S2 | false assertion | Review: modify-property Label on a data-entity-extension falls back to the XML writer, which overwrites the first <Label> of the file, e.g. a field's. Read from the code, not reproduced | Reproduce with an added field; write the pair or refuse |
| H-023 | S2 | incomplete result | eval change-lifecycle: add-index with indexAlternateKey leaves ReplacementKey unset and says nothing; BPTableWithRecIdIndexMissingReplacementKey at build. ReplacementKey works but is not in the op-spec's table names | Name it in the reply and the spec |
| H-024 | S2 | wrong guidance | eval extensions: prepare(mode=change) for an EDT or enum offers a class extension, never the edt-/enum-extension | Add the metadata extension per type |
| H-025 | S4 | false assertion | eval change-lifecycle: the BP summary says "printed no element path" for a rule whose path is in the same output; delete speaks of "project entries removed above" when none were; the batch field-group hint names a field the batch removed | One fix per text |
| H-026 | S4 | clarity | eval extensions: raw helpText stays text with no note while raw label becomes a label id; the hint "autoCorrect=false" suggests all raw text was handled | Same treatment or a note |
| H-027 | S4 | half write | Review: an atomic batch whose later operation fails leaves the empty extension it created (said in the reply); the claim check can also be satisfied by an equal pair under FieldModifications, and misfires on a form-extension data source property removed because it is the default | Take the file back in the batch rollback; anchor the pair |
| H-028 | S2 | wrong guidance | eval data-model: the op-spec says configuration-key takes no extra properties, yet `label` works and is needed; the table contract omits configurationKey, and create writes ReplacementKey, SubscriberAccessLevel and AutoLookup defaults it does not report | Correct the contracts; list the defaults |
| H-029 | S2 | wrong guidance | eval data-model / extensions: prepare(mode=create) looks labels up by object name ("no matching labels"), names unpublished get_table_info / get_class_info; "TableGroup: set by 0% of standard tables" next to "Main (49%)" | Search by goal text; name published tools |
| H-030 | S4 | error text | eval data-model: labels delete without model answers with a raw validation dump although the schema calls model optional; a raw label equal to a SYS text creates a duplicate without saying only the own model was searched | Default the model; say what was searched |
| H-031 | S4 | eval | Eval records stamp the repository HEAD as serverSha, not the build the server runs | Stamp the sha into dist at build |
| H-032 | S4 | stale cache | Review: a module reference added outside the server stays unknown to getModelVisibility until a restart, so label search and resolve_references judge by the old set; resolverModelVisibility also knows only roots named PackagesLocalDirectory | Key the cache by descriptor mtime; use the configured roots |
| H-033 | S4 | incomplete result | Review: label queries with `%` or `_` go to a LIKE scan without an order, so the cap cuts at random (said as "only the 200 best matches were judged") | Exact-first order, measured |
| H-035 | S2 | incomplete result | eval change-lifecycle, third run in a row: modify-property TitleField1 to the field TitleField2 already holds leaves both equal without a word; xppbp then raises BPErrorTableTitleField2NotDeclared | Note in the reply |
| H-037 | S4 | wrong guidance | eval extensions: searchControl advises adding a control inside a String control; create replies refer to "the first create in this session" that a new agent never saw | Containers only; self-contained text |
| H-071 | S4 | wording | An ENV_FILE naming a file that is not there is not reported; without any other configuration the first-run hint says "run setup", which is true but does not name the variable. JSON-only instances may set such an ENV_FILE, so it cannot simply count as unreadable | Name ENV_FILE in the first-run hint |
| H-072 | S3 | encoding | A .env or JSON saved in the ANSI code page (Set-Content default in PowerShell 5.1) loses its non-ASCII characters, and an edit of the .env writes the loss back. By reading, not run | Refuse to rewrite a file that is not valid UTF-8 |
| H-052 | S2 | unreadable write | Review of H-050: without the bridge, an EDT with edtType "Reel" gets i:type="Reel"; `<TableGroup></TableGroup>` in xmlContent passes the check; edt-extension stringSize and menu item extension values are written unchecked. Run on the builders, not against the platform | Check the base type; ask the metamodel what it does with an empty element |
| H-053 | S2 | false assertion | create on a table calls occEnabled and aosAuthorization "not a known AxTable property"; the metamodel has both | Take the known names and the element order from the metamodel |
| H-049 | S2 | valid write impossible | modify-property on a class accepts extends, isAbstract and isFinal, the bridge reports success and the declaration never changes (the metamodel does not serialize them; live, 5 of 5). The reply says failed, also for isAbstract=false on a class that is not abstract, where it is wrong | Edit the class header in the declaration, or refuse and name the way that works |
| H-069 | S4 | knowledge | The ttsLevel rule says a record is updated only in the transaction scope that selected it. A forupdate select BEFORE any ttsbegin, then update inside, ran without an error (SysTest); Learn's example is two tts blocks | Probe both shapes, say which one fails |
| H-067 | S4 | audit gap | knowledgeRefs.ts does not read attributes in a bracket that holds `::`, short attribute names after a comma, fieldStr(Table, ...), nor static calls to instance methods (SecurityRights::hasTableAccess passed as ok) | Extend the extractor and the lookup one by one; each may surface defects |
| H-042 | S4 | wrong figures | The extensible-enums figures (688 extensible, six unnumbered) are of an older install (2,158 and seven here). The false "Restored after the write: UseEnumValue=Yes" note is gone since H-040 | Recount |
| H-045 | S2 | incomplete result | xppbp processes 0 existing enums of Ledger, GeneralLedger, Tax, Currency, Dimensions and SourceDocumentationTypes, but all of Leave, PersonnelCore and the sandbox; also some services and a configuration key. Reported as INCOMPLETE since H-036, cause unknown | Find what those modules share; a custom model may be hit too |
| H-046 | S4 | wrong guidance | run_bp_check on an explicit type xppbp lacks (view-extension, tile, …) advises "pass xppbp's own element name", which does not exist for it; only enum and EDT extensions get a real explanation | One sentence for every unsupported kind |
| H-078 | S2 | stored without effect | An EDT extension takes a property of any EDT type: NoOfDecimals on the extension of a string EDT passes the check of H-077 (resolver run, not built) | Read the type of the base EDT in validateEdtExtensionChange |
| H-079 | S2 | valid write impossible | A path sets only what the file states: Relations.X.Validate on a relation without it is refused, and a form takes 12 Design properties, others (HideToolbar) only when they are there already | Place absent members by the metamodel order, as rootElementOrder does for roots |
| H-080 | S3 | token waste | A nested path first asks the bridge, which refuses it: the reply of a successful write carries the bridge's list of supported names and a "bridge errored" warning (live) | Do not send a path to the bridge, except for Relations on a table extension |

## Closed findings

| ID | Sev | Commit subject | Test | Before → after |
| --- | --- | --- | --- | --- |
| H-001 | S1 | modify-index writes AlternateKey in serializer order | directXmlModifyIndex | platform serializer read AlternateKey=No → element in front of Fields, read as Yes. Unreleased code |
| H-002 | S2 | modify-index is accepted by the argument schema | modifyOperationRegistry (parity) | every call refused → works. Published, documented and validated operations now held equal. Unreleased code |
| H-003 | S1 | add-index writes indexEnabled and refuses values it cannot write | indexParameterHonesty (17) | indexEnabled had 0 readers; bad flags meant "default" → written or refused |
| H-004 | S1 | add-relation refuses enum values the metamodel does not have | relationParameterHonesty (5) | "Many" written verbatim by the on-disk writer → refused. Unreleased code |
| H-005 | S1 (was S2) | create reads "No" as No in properties flags | createSpecValues | live bridge: "could not be converted to System.Boolean"; the template then wrote "No" as Yes (index flags, mandatory, enum isExtensible, security policy enabled) → converted once for both writers, unreadable values refused |
| H-014 | S1 | create keeps includedColumn, valid-time-state and alternateKey=false | createSpecValues (index values …) | dropped or overridden in 4 of 6 cases → on disk in all 6 |
| H-015 | S1 | create writes or names every value inside its lists | createSpecValues (values inside the lists …) | stringSize, enabled, cardinalities, methods and others gone without a word → on disk, the rest listed as NOT written; live bridge + full build, 0 errors |
| H-016 | S1 | same commit | createSpecValues (a field that only names its EDT) | without the bridge AmountMST, TransDate → AxTableFieldString; now Real, Date (live `generate` reply) |
| H-007 | S2 | modify leaves no empty extension behind when it had nothing to edit | missingExtension, modifyExtensionAutoCreate (the operation fails on …) | live matrix: 11 operations left an empty extension → 0; an operation that fails later takes the file back (3 of 3 live) |
| H-019 | S1 | modify-property on an extension stops calling a good write failed | claimCheckExtensions (9) | "NOT in the file … Treat this write as failed" on table, enum and EDT extensions, value on disk → no such line in the live rerun |
| H-020 | S2 | modify finds the base of an EDT, data entity or menu extension | missingExtension (finds a base …) | "File not found" → extension created and edited in one call (live) |
| H-021 | S1 | labels search lists usable labels first and judges all of them | labelSearchUsableFirst (10) | live, "Draft" / "Closed" / "Status" with 4 rows: "Nothing reusable here" → usable exact texts; 14,236 → 8,091 bytes for the same four calls |
| H-034 | S1 | get_object_info(enum) reports the stored number, not the position | enumStoredValues | bridge reply against the XML of 8,228 shipped enums: 2,894 of 37,415 members wrong → 0. Needs the rebuilt bridge |
| H-039 | S1 | modify-enum-value stops calling a good write failed | claimCheckEnumValue | live: value 0 and rename + number answered "Treat this write as failed" → pass; found in review of H-034 |
| H-043 | S2 | run_bp_check passes xppbp the element types it accepts | bpElementTypes | EDT by name: "The element type 'edt' is invalid" → checked (Currency 48 of 48 EDTs); menu items, privileges, duties, roles found by name |
| H-044 | S1 | run_bp_check stops reading the enabled rules as findings | runBpCheckFailedRun | two clean EDTs live: "2 with findings" → "0 with findings"; about 3,000 characters less per object |
| H-036 | S1 | a model-wide BP check names what xppbp did not check | runBpCheckFailedRun, runBpCheckBaseline | sandbox build with an enum extension: pass without a word → "NOT checked, xppbp does not check: AxEnumExtension …"; 8 of 15 shipped models now INCOMPLETE |
| H-040 | S1 | modify-property stops calling a written default failed | claimCheckSerializerDefaults | live matrix of 45 writes: 19 wrongly "Treat this write as failed" → 0 |
| H-047 | S1 | modify-property refuses or respells a value the platform cannot read | modifyPropertyValueGate | live: tableGroup=99 left 520 bytes of the table → refused, file untouched; needsRecord=true written as `true` → `Yes` |
| H-048 | S1 | a write that breaks off halfway puts the original file back | modifyPropertyValueGate | cut-off file kept on disk → original bytes restored; mocked bridge only, its one known live trigger is closed by H-047 (same commit) |
| H-050 | S1 | create refuses a value the platform cannot read | createSpecValues, code-generation | live matrix of 70 creates: 6 unreadable files answered "Created" → refused, nothing written; shipped files refused by the check: 0 of 174,300 |
| H-051 | S1 | create names every property it did not write | createKeyAccounting, createSpecValues | 25 successful live creates over as many types, each with a misspelled scalar, a misspelled list and a nested block: 1 reply named all three → all do; EDT baseType Real: string EDT → AxEdtReal |
| H-054 | S1 | create refuses a list it cannot read | createListSpecs, createSpecValues | 301 combinations of type, list and wrong shape on the builders: 238 silent, garbage or TypeError → 0; live through the bridge, 13 creates: 11 → 0 |
| H-056 | S1 | create writes or names every key of a list entry | createEntryKeys, createSpecValues | 20 lists times 12 keys on the builders: 233 of 240 silent → 0 (21 written, 218 named, 1 refused); query, view, data entity and policy created live, full xppc build clean |
| H-057 | S1 | a created security policy constrains the tables it lists | createEntryKeys | no `<Constrained>` on any listed table (the metamodel's default is No) → Yes on each, unless constrained: false; live, full xppc build clean, rows not tested at runtime |
| H-041 | S1 | topic sysextension names the framework ExportMetadata belongs to | entryIntegrity | one rule taught the attribute, another denied it → both frameworks told apart; example compiled, SysTest 3 of 3; 1,558 uses in 1,349 classes, 0 of them SysExtension |
| H-059 | S1 | no topic, template or prompt uses an obsolete call | obsoleteApis | SysEntryPointAttribute called right or required in 5 places → 0; systemDateGet in 2, SysDa next() in 3 → 0; xppc and xppbp warn on the first two |
| H-060 | S1 | compile probes write to the sandbox model by default | none (contributor scripts) | 2 scripts defaulted to a model with real work → ContosoEvalSandbox; probe run without PROBE_MODEL left nothing behind |
| H-061 | S1 | a generated report contract's validate() runs | generateSmartReport, entryIntegrity | no `implements SysOperationValidatable`, so never called → implemented; read from the platform source, not run on a deployed report |
| H-062 | S1 | topics name only APIs the compiler accepts | entryIntegrity | 8 wrong forms taught → 0; 16 probes, 0 surprises; `return error()` yields true (SysTest 1 of 1) |
| H-063 | S1 | twelve contradictions between topics settled | entryIntegrity | 12 pairs of opposite rules → 0 (the 12 rows fail on the old topics); decided by 8 SysTest methods, xppc, an AOT count, platform source and Learn; e608d122 |
| H-064 | S1 | prompts show X++ that compiles and names that exist | promptContent, knowledgeAudit, apiSymbols | audited references 491 → 524, defects 0; 20 xppc probes, 0 surprises; 7 test rows fail on the old prompts; 5511b2b6 |
| H-065 | S1 | generated code shows a label that says something else, or no label | standardLabels | 6 wrong ids → 0, each read in the en-US SYS file; 4670aba4 |
| H-066 | S1 | the staging pattern generates a copy that an import calls | dataEntityStagingPattern | instance method nobody calls → static method on the entity, dispatched by DMFEntityBase in a SysTest: 3 rows give [1,1], then [1,2]; 92af21ef |
| H-068 | S2 | the service pattern validates on update and delete | serviceClassPattern | 2 of 3 writes unchecked → 0; the OData claim is gone; generated service ran in a SysTest; 981b6b90 |
| H-058 | S2 | configuration saved by Windows PowerShell is read | userFileEncoding | 8 of the first 13 cases failed → 0; a UTF-16 .env parsed to nothing without an error; mixed encodings are reported; 1ded66be |
| H-070 | S1 | an unreadable configuration is reported to the agent | firstRunHint, workspaceInfoNotSetUp | live server with a broken file: "not set up yet, run setup" → names the file; 3ef001bb |
| H-055 | S2 | any plain-value property of an object can be written | rootScalarWrite | live: 8 of 16 properties refused → 10 modified and 10 objects created in one live run, platform reader lost 0, full build 0 errors; 41cd9063 |
| H-073 | S1 | elements are placed in the platform's order | rootElementOrder | platform reader: Modules on a table lost ModifiedBy and ModifiedDateTime, Visible=No and an EDT's Extends were lost → all read; 2057669f |
| H-074 | S1 | any plain-value property of an object can be written | rootScalarWrite | Visible on a table rewrote its field's Visible under a success → the table's own, or refused; 41cd9063 |
| H-075 | S2 | a project file changed twice in one instant is read again | projectMembership.action | cached by mtime alone, a test failed once in a full run → keyed on the text; 2d643493 |
| H-076 | S1 | a property path and an extension's property name are checked | elementPath | live: Fields.A.Mandatory changed field B, Design.Grid.Caption the form's caption, as a success → refused, the full path writes the named element; 3a240c38 |
| H-077 | S1 | a property path and an extension's property name are checked | rootScalarWrite, elementPath | live: ContosoBogus, Fields.Name.Mandatory, Grid/Visible stored and built with no diagnostic → refused; 0 of 48 shipped names refused; 3a240c38 |

Techniques used in run 1: contract audit of op-spec parameters against their readers, SDK serializer
probe, census of 24,581 shipped indexes, removal of the check as a mutation, one adversarial review.

Run 2 (focus H-005): live bridge probe against a model that does not exist, census of 18,504 shipped tables
(2,344 of 14,515 unique indexes are not alternate keys; 41 of 9,361 ReplacementKeys name one), mutation of the
two lines in d365foFile.ts, one adversarial review (5 defects, all fixed before the commits).

Run 3 (focus H-015): SDK reflection of the list types, census of all shipped StringSize fields (12,202, all on
string fields) and enum values, two live sandbox runs of the working tree over stdio (`tsx src/index.ts` with the
eval config; the connected eval server runs the older dist), one adversarial review (7 defects: 6 fixed, 1 is H-018).

Run 4 (focus H-007): live matrix of 23 modify calls on missing extensions, before and after; mutation of the atomic
rollback; two adversarial reviews (10 defects: 8 fixed or folded into the design, rest H-022 and H-027); evals.

Run 5 (focus H-021): rank census of ten words on the full label index, live replies before and after, xppbp probe of
11 labels in X++ and 3 on EDTs (all 5 of referenced packages accepted; of 4 unreferenced, none reported in X++, the
one tried on an EDT reported; enum value labels are not checked at all), one adversarial review (9 defects: 7 fixed,
rest H-032 and H-033).

Run 6 (focus H-034): three oracles for an enum member's value: constants in shipped assemblies (four closed enums),
AXDB EnumValueTable (10,936 of 11,021 uniquely numbered members of extensible enums as stored), xppc probe on the
sandbox with two unnumbered members (UseEnumValue absent: "Duplicate value '0' detected"; No: both compile to 0;
extensible: builds). Live replies with the new bridge, two adversarial reviews (H-034: 4 defects, one fixed, one closed as
H-039, the advice on an ISV's enum left because the write guard refuses it, the figures are H-042; H-039: one
regression fixed, the other is H-040).

Run 7 (focus H-036): oracle is xppbp itself: the type list it prints when it refuses one, `<type>:*` per kind, and "N
elements processed" of `-all` against the files of 15 shipped models; live replies before and after; a sandbox build with
an EDT, an enum and an enum extension; one adversarial review of the three fixes (4 defects, all fixed).

Run 8 (focus H-040): oracle is the metamodel: every enum, bool and int property of 23 root types set to each value and
put through DataContractSerializer; live matrix of 63 modify-property calls before and after, sandbox build clean; two
adversarial reviews (H-040: 5 points, 4 fixed, one is H-049; H-047/H-048: 7 defects, all fixed).

Run 9 (focus H-050): live matrix of 70 creates over 11 object types before and after; census of the XML check over
all shipped files of the covered types; one adversarial review (6 defects: 5 fixed, the rest of one is H-052; the XML
preview relies on the check of `properties` alone).

Run 10 (focus H-051): live creates of 27 object types before and after; live modify-property on 16 of the dropped
properties (8 written, 8 refused); one adversarial review (4 false alarms, 9 remaining drops, 3 wrong texts: fixed
except H-054 and a modelName inside `properties`, which is still ignored without a note).

Run 11 (focus H-054): table of 43 lists times 7 wrong shapes, before and after; live creates through the bridge, 13
before and 17 after; one adversarial review (10 points: 9 fixed, one is H-056). Not checked: the payloads that
generate_object builds itself (generateSmartTable, generateSmartReport), which skip this check.

Run 12 (focus H-056): 240 combinations of list and entry key, before and after; element order and defaults by
reflection from the platform's serializer; live creates and a full build; one adversarial review (7 points, all fixed,
not reviewed again). Opened and closed H-057, opened H-058. Not checked: whether a policy filters rows at runtime.

Run 13 (focus H-041): AOT census of 94,817 files; three scripted searches for a name one rule denies or forbids and
another uses; full builds, 4 SysTest methods and 16 compile probes in the sandbox; one adversarial review of H-041,
H-059 and H-060 (it found H-061, H-062 and H-063). Not reviewed: H-061, H-062 and the second half of H-059.

Run 14 (focus H-063): Learn pages, platform source, a count of 5,856 entities, 8 SysTest methods and 3 compile probes;
the new SQL and batch examples executed. One adversarial review of H-061, H-062 and H-063 (9 points on H-063, all
fixed, not reviewed again; of the H-062 diff it read only the first part). Opened H-064. Not tested: code running with
a configuration key switched off.

Run 15 (focus H-064): prompts read as knowledge entries, 20 compile probes, one adversarial review (9 points: 7 fixed
under H-064, one closed as H-065, one opened as H-066; its gate gaps partly fixed, the rest is H-067). The fixes after
the review and H-065 were not reviewed again. CI of #1463 found two defects Windows hides: a read by the display path,
and a regex that hangs (bda6b7ba). Run CI before calling a run done.

Run 16 (focus H-066): platform source, 25 shipped entities, 5 SysTest runs on a real table, entity and staging table.
The first run showed that validateWrite does not check relations. One adversarial review (7 points: 6 fixed, rows
selected by hand only described in a comment); it opened H-068. Its claim that a select before ttsbegin fails was
refuted by running it. The fixes after the review ran in the SysTest but were not reviewed again. Not tested: a whole
import through Data management.

Run 17 (focus H-058): files written by PowerShell 5.1 on the VM, a live stdio server before and after, two adversarial
reviews (one per finding). They found: plain lines appended to a UTF-16 .env (fixed), JSON.parse quoting a secret into the
hint (fixed), claims too strong for secrets.json and .env (reworded), get_workspace_info losing its diagnostics (fixed).
The fixes after the reviews have tests but were not reviewed again. An HTTP server only logs an unreadable file. Left as it is: the CLI refuses on a
mixed .env even when the JSON is complete. Opened H-070 to H-072, closed H-070.

Run 18 (focus H-055): metamodel order by reflection, census over about 90,000 shipped files, the platform's own reader
on written files, a live stdio server with the bridge, full build, one adversarial review. The review found: "Nothing is granted"
beside granted entry points, an unescaped table property, StateMachine ahead of SubscriberAccessLevel, names outside the
metamodel still matched in a field, Extends lost by the EDT template (all fixed and tested, not reviewed again).
Opened H-073 to H-076, closed all but H-076. Not repaired: files that earlier versions wrote out of order.

Run 19 (focus H-076): every step of modify-property read for use of the last path part, a live server before and after,
a census of property names in shipped extensions, full build, one adversarial review. It found ten defects; fixed: a label
that reads "No" taken for a Yes/No, exact paths called ambiguous, a skipped level writing to a range, Controls taken for a
control, unchecked values on form extensions and relations, hints at operations that cannot do it, clearing what is absent.
Its EDT type point is H-078. The fixes after the review ran live but were not reviewed again. SubscriberAccessLevel on a
table extension is refused now (the metamodel holds it as child elements); whether the platform took the text is not known.

## Rejected ideas

| What | Why | Reopen when |
| --- | --- | --- |
| Write a sort direction on index fields | AxTableIndexField has no such property (SDK reflection; 0 of 60,797 shipped fields) | The metamodel gains one |
| Validate relationOnDelete / validate earlier | Already refused before the write; tested in run 1 | |
| Enforce `biome format` | ci.yml keeps it off by decision | The maintainer asks |
