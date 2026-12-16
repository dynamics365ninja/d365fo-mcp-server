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

## Coverage matrix

✅ only where an eval task passed or a test named here proves the path. ❓ means nobody has checked
in a hardening run, not that it is broken.

| Scenario | Path | Status | Evidence |
| --- | --- | --- | --- |
| Enum, EDT, configuration key, table | create → build → BP | ✅ | eval data-model |
| Table index flags, included columns, valid-time-state | create / add-index / modify-index | ⚠️ | createSpecValues, indexParameterHonesty, directXmlModifyIndex; no VM run since the change |
| Table relations | add-relation | ⚠️ | relationParameterHonesty; no VM run since the change |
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
| H-007 | S2 | false assertion | Found in review: modify-* / remove-* on a missing extension creates an empty one, then fails "not found" | Auto-create only for add-* operations |
| H-008 | S2 | half write | Found in review: create with operations[] creates the object before the values of its operations are checked | Ask `refuse` for every entry before the create |
| H-009 | S3 | performance | First get_workspace_info 11.2 s median after start, against 3.1 s for tools/list | Profile; bridge start suspected, not shown |
| H-010 | S3 | tokens | tools/list is 5 chars under its ceiling | Trim before the next schema addition |
| H-011 | S4 | accounting | Found in review: an in-place relation edit that changes nothing is counted as applied in a batch | Set `skipped` |
| H-012 | S4 | contract | Found in review: add-index on a table-extension prefixes the name, so modify-index with the short name later in the same batch misses it | Apply the same prefix rule |
| H-013 | S4 | static | tests/ and scripts/ under tsc: 2,015 errors, 1,394 of them TS2835 (missing .js suffix). Those in scripts/ include real type errors (oracles/aotMembers.ts 132–175) | Type-check scripts/ first |
| H-015 | S1 | false assertion | Keys of a nested create spec that no writer reads are dropped under a success reply: without the bridge `fields[].stringSize: 37` and `indexes[].enabled: false` leave nothing in the XML and nothing in the reply (run against buildAxTableXml + reconcile); the bridge payload has no `enabled` either | Write both, then name every unread nested key in the reply |

## Closed findings

| ID | Sev | Commit subject | Test | Before → after |
| --- | --- | --- | --- | --- |
| H-001 | S1 | modify-index writes AlternateKey in serializer order | directXmlModifyIndex | platform serializer read AlternateKey=No → element in front of Fields, read as Yes. Unreleased code |
| H-002 | S2 | modify-index is accepted by the argument schema | modifyOperationRegistry (parity) | every call refused → works. Published, documented and validated operations now held equal. Unreleased code |
| H-003 | S1 | add-index writes indexEnabled and refuses values it cannot write | indexParameterHonesty (17) | indexEnabled had 0 readers; bad flags meant "default" → written or refused |
| H-004 | S1 | add-relation refuses enum values the metamodel does not have | relationParameterHonesty (5) | "Many" written verbatim by the on-disk writer → refused. Unreleased code |
| H-005 | S1 (was S2) | create reads "No" as No in properties flags | createSpecValues | live bridge: "could not be converted to System.Boolean"; the template then wrote "No" as Yes (index flags, mandatory, enum isExtensible, security policy enabled) → converted once for both writers, unreadable values refused |
| H-014 | S1 | create keeps includedColumn, valid-time-state and alternateKey=false | createSpecValues (index values …) | dropped or overridden in 4 of 6 cases → on disk in all 6 |

Techniques used in run 1: contract audit of op-spec parameters against their readers, SDK serializer
probe, census of 24,581 shipped indexes, removal of the check as a mutation, one adversarial review.

Run 2 (focus H-005): live bridge probe against a model that does not exist, census of 18,504 shipped tables
(2,344 of 14,515 unique indexes are not alternate keys; 41 of 9,361 ReplacementKeys name one), mutation of the
two lines in d365foFile.ts, one adversarial review (5 defects, all fixed before the commits).

## Rejected ideas

| What | Why | Reopen when |
| --- | --- | --- |
| Write a sort direction on index fields | AxTableIndexField has no such property (SDK reflection; 0 of 60,797 shipped fields) | The metamodel gains one |
| Validate relationOnDelete / validate earlier | Already refused before the write; tested in run 1 | |
| Enforce `biome format` | ci.yml keeps it off by decision | The maintainer asks |
