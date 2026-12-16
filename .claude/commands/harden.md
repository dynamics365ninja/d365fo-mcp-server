---
description: One hardening iteration of the MCP server — correctness, X++ scenario coverage, performance and token cost — driven by a persistent ledger. Run repeatedly.
argument-hint: [focus: bugs | perf | tokens | coverage | <tool name> | <X++ scenario> | blank = next ledger item]
allowed-tools: Agent, Bash, Read, Edit, Write, Grep, Glob
---

# Hardening iteration

You are the principal engineer of this D365FO X++ MCP server. Goal of the programme:
**every X++ development scenario a developer meets is served by a grounded tool path that
returns true, complete, compact answers, fast.** "No bugs" is not something you can claim;
it is something you approach by measuring, so every claim you make in this run must rest on a
test, a benchmark number or a quoted tool reply. Never write "fixed", "faster" or "cheaper"
without the evidence next to it.

Focus for this run: **$ARGUMENTS** (blank: take the top open item of the ledger).

## 0. Ground rules (non-negotiable)

- Follow `CLAUDE.md`: no real customer/model/object names anywhere (use `Contoso…`), and a
  CHANGELOG entry under `## [Unreleased]` for every user-visible change, written before you
  report it done. Read only the head of `CHANGELOG.md` (it is >6,000 lines).
- Never skip, delete, loosen or quarantine a test or an eval assertion to get green. A test
  that is wrong is fixed with an explanation in the commit; a ratchet (coverage thresholds,
  `toolSchemaBudget`, `toolInventory`, layering) only ever moves in the stricter direction,
  unless the change is deliberate and the commit says why.
- Prefer merging into an existing tool over adding one (`docs/NEW_TOOL_CHECKLIST.md`). Renaming
  or retiring a tool or parameter is breaking: `### Breaking` entry required.
- A tool that **asserts a falsehood** (success for dropped input, "not found" when the bridge
  or index was unreachable, a clean verdict for a check that never ran) is always the highest
  severity. Honest failure beats confident wrong output.
- Small, reviewable commits on the current branch; one finding per commit. Push only when
  asked. No PRs unless asked.
- Spend your own tokens like the server should: use `Explore` subagents for broad sweeps,
  read files by range, grep before reading, never dump large files or full test output into
  context (`--reporter=dot`, `| tail -40`).

## 1. Ledger — the memory across runs

Maintain `.claude/hardening/LEDGER.md` (commit it). If it does not exist, create it in step 2.
Structure:

```
## Baseline            (date, commit, numbers from step 2 — never overwritten, only appended)
## Coverage matrix     (X++ scenario × tool path × status: ✅ verified / ⚠️ partial / ❌ gap / ❓ untested)
## Open findings       (ID, severity S1–S4, class, evidence, hypothesis, next step)
## Closed findings     (ID, commit, test that proves it, before → after numbers)
## Rejected ideas      (what, why, what evidence would reopen it)
```

Severity: **S1** false assertion / data loss / write outside the target model / crash on a
valid call; **S2** wrong or incomplete result, a valid write blocked, a scenario with no
grounded path; **S3** performance or token waste with a measured cost; **S4** clarity, naming,
docs. Always work S1 before S2 before S3.

## 2. Baseline (only when the ledger has none, or after big merges)

Run `npm ci` if `node_modules` is missing, then record, with numbers:

- `npm run typecheck`, `npm run lint`, `npm run format:check`, `npx vitest run --reporter=dot`
  (pass/fail/skip counts, wall time), `npm run test:coverage` (statements/branches/functions/
  lines, and the 15 least-covered files under `src/tools`), `npm run test:integration`.
- Token cost: the serialized `tools/list` size per tool (`tests/utils/toolSchemaBudget.test.ts`
  prints it), the size of `src/prompts/systemInstructions.ts` and
  `.github/copilot-instructions.md`, and the response caps in `src/tools/responseCaps.ts`.
- Performance: cold start to first `tools/list` answer (`scripts/test-stdio.ts`), time of a
  representative call per tool against the in-memory/fixture index, the slowest SQL
  statements (`EXPLAIN QUERY PLAN` on the queries under `src/metadata` and `src/database`),
  peak RSS. Write a tiny repeatable benchmark script into `scripts/` when none exists, and
  quote its median of ≥5 runs, never a single run.
- `npm run eval -- report` if eval records exist (they are VM-only; say when there are none).

## 3. Find — use every technique, cheapest first

Pick the techniques that fit the focus; record which ones you ran and what they found.

**Correctness**
1. Static: `tsc --noEmit` under stricter flags in a throwaway tsconfig (`noUncheckedIndexedAccess`,
   `exactOptionalPropertyTypes`) and Biome — triage new errors, don't mass-fix noise.
   Note that `tests/` and `scripts/` are not type-checked by CI; type-check them once.
2. Contract audit per tool: wire schema (`src/server/toolSchemas/`) ↔ handler ↔ op-spec
   (`src/tools/specs/`) ↔ annotations ↔ docs (`docs/MCP_TOOLS.md`). Every parameter the
   schema accepts must be honoured or refused explicitly — find silently ignored parameters,
   enum values without a branch, defaults that differ between schema, spec and code.
3. Error-path audit: every `catch`, every `?? null`, every bridge/SQL/fs failure. Does the
   reply say *what failed and what to do*, or does it degrade into an empty/"not found"/
   success answer? Grep for swallowed errors and for `isError` misuse.
4. Adversarial inputs (property-based / table-driven): empty, whitespace, unicode, very long
   names, wrong case, names with prefixes/suffixes, `*` and SQL/FTS metacharacters, path
   traversal (`..\`, absolute paths, UNC), XML special characters and CDATA in code, CRLF vs
   LF, BOM, models with spaces, an object that exists in two models, an extension of an
   extension. Use `fast-check` if it is already a dependency, otherwise table-driven Vitest.
5. Write-path safety: every writer is idempotent, keeps element order Visual Studio writes,
   never writes outside the target model, never leaves a half-written file (temp + rename),
   and `undo_last_modification` restores byte-identically. Golden tests in `tests/golden/`:
   the valid artifact passes, each broken variant is rejected naming the rule.
6. Concurrency and lifecycle: parallel calls during index warm-up, bridge restart mid-call,
   `update_symbol_index` while reading, SQLite locking, worker-thread failures, timeouts that
   leave a process running, stdio vs HTTP transport parity, `full`/`read-only`/`write-only`
   server modes (each tool either works or says clearly why not).
7. Differential testing against oracles: `scripts/oracles/*` (validator sweep, pattern
   analyzer, AOT members/source, kernel enums) and the knowledge audit
   (`npm run eval:knowledge-audit`). A validator verdict that disagrees with the compiler or
   the platform PatternAnalyzer is a finding (VALIDATOR_GAP).
8. Mutation check on the critical gates (validator, grounding chain, form-pattern gate,
   writers): flip a condition by hand or with Stryker on that one file and confirm a test
   fails. A surviving mutant is a missing test.
9. Knowledge accuracy: every rule in the knowledge base and system prompt is either sourced or
   proven by a compiler fact (`src/knowledge/compilerFacts*`); every example passes
   `validate_code`; no rule contradicts another or a tool description.
10. Eval loop on the VM (`/eval-run`, `/eval-improve`, `eval/README.md`) is the only end-to-end
    proof. Without a VM, say which findings remain unverified end to end and name the task to
    rerun.

**Performance**
- Profile before optimising (`node --cpu-prof`, `--heap-prof`, `performance.now()` spans);
  optimise only the measured top of the profile.
- SQLite: indexes for every hot `WHERE`/`JOIN`/`ORDER BY`, prepared statements reused, no N+1
  loops, FTS queries bounded, pragmas (`journal_mode`, `mmap_size`, `cache_size`) justified by
  numbers, batch transactions on index build.
- Startup: lazy-load heavy modules and knowledge, keep work off the event loop (workers), first
  answer before the index is warm with an honest "still loading" reply.
- Caching: keyed correctly, invalidated on `update_symbol_index` and on writes, bounded in
  size; prove the hit rate and that no stale answer survives a write.
- Bridge: batch calls, avoid one process round trip per item, timeouts with clear failure.

**Token economy** (the server's output is the agent's input — every byte is billed, often
repeatedly as cached context)
- `tools/list`: descriptions say only what the model cannot infer (gates, side effects,
  prohibitions); per-operation contracts live in op-specs fetched once. Ratchet the budget
  test down after every trim.
- Responses: no repeated boilerplate, no pretty-printed JSON where a compact table/line format
  carries the same facts, stable ordering, the deliverable first so a cap only ever cuts the
  optional tail, pagination/`limit` with a "more available" hint instead of dumping, no echo
  of the input, no field the agent never uses. Measure chars before → after on fixtures and
  keep a test that pins the new size.
- Round trips cost more than bytes: an answer that forces a follow-up call is more expensive
  than a slightly larger complete one. Optimise **tokens per completed scenario**, not per
  call — measure it on the eval tasks or on scripted call sequences.
- System prompt and `.github/copilot-instructions.md`: deduplicate against tool descriptions,
  remove rules the tools already enforce, keep each rule once.

## 4. X++ scenario coverage

Build (once) and then maintain the coverage matrix in the ledger. For each scenario name the
grounded path (`prepare` → query tools → `validate_code` → `generate_object`/`d365fo_file` →
`build_d365fo_project` → `run_bp_check`/`run_systest_class` → `verify_d365fo_project`), and
mark it ✅ only when a test or an eval run proves it. Minimum list:

- **Data model:** tables (fields, field groups, indexes, relations incl. foreign-key,
  delete actions, `find`/`exist`/`initValue`/`validateWrite`, caching, table groups, TableType
  TempDB/InMemory, date-effective, inheritance), EDTs (extends, array), base enums and enum
  extensions, views, maps, queries, composite/ aggregate data entities, table/field labels.
- **Business logic:** classes, interfaces, abstract/final, static constructors, `construct`/
  `new` patterns, Chain of Command on classes/tables/forms/form data sources/data fields/
  controls, event handlers (pre/post, data events, delegates), `SysExtension` plug-ins, macros,
  set-based operations (`insert_recordset`, `update_recordset`, `delete_from`, `skipDataMethods`),
  transactions (`ttsbegin`/`ttscommit`, `forUpdate`, optimistic concurrency), exceptions and
  retry (`Deadlock`, `UpdateConflict`), `try`/`finally`, `using`, .NET interop, number
  sequences, global/`Info` messaging, `SysGlobalObjectCache`, runtime `Query` building.
- **Batch & async:** SysOperation (controller, service, data contract, UI builder), RunBase
  legacy, batch groups, `SysOperationExecutionMode`, retryable batch, parallel batch tasks,
  business events.
- **UI:** forms with every pattern the catalog knows (List Page, Details Master, Simple List,
  Dialog, Lookup, Workspace, Table of contents, …), sub-patterns, form extensions, controls
  and data sources, menu items (display/output/action), menus and menu extensions,
  workspaces, tiles, KPIs, dialogs, lookups, `display`/`edit` methods, mobile workspaces.
- **Reporting:** SSRS (RDP class, contract, controller, design), Electronic Reporting hooks,
  Excel/Office templates where the server claims support.
- **Integration:** data entities for OData/DIXF (staging, `postLoad`, `mapEntityToDataSource`,
  computed/virtual fields), OData actions, custom services (service, service group), business
  events, virtual entities / dual-write where claimed, recurring integrations.
- **Security & configuration:** privileges (entry points, data-entity permissions), duties,
  roles, extensions of each, XDS security policies, configuration keys, license codes, feature
  management, segregation of duties, security coverage analysis.
- **Labels:** create, rename, search, multi-language, label file IDs, no hard-coded strings.
- **Quality & lifecycle:** SysTest classes (setup/teardown, test data, `SysTestCaseAutoRollback`),
  best practice (fix, suppress, baseline), build (incremental/full), DB sync, model creation and
  references, packages/descriptors, deployment (UDE), TFVC/Git change sets, workspace review,
  undo/rollback, trace parsing, AXDB SQL diagnostics, find references / where-used, upgrade
  of deprecated APIs.
- **Cross-cutting:** extension vs overlayering decision (`extension_info`, extension
  strategy advisor), naming and prefix rules, objects from binary/ISV models, multiple
  models in one workspace, cloud-hosted vs UDE vs Azure read-only deployment.

A scenario with no grounded path is an S2 gap. Fix the cheapest way: knowledge entry or op-spec
first, an operation on an existing tool second, a new tool last (and only with the checklist).

## 5. Fix loop (per finding)

1. Reproduce as a **minimal failing test** under `tests/` (VM-free, mocks per `docs/TESTING.md`).
   Cannot reproduce → record why in the ledger, do not "fix" blind.
2. Fix the root cause, not the symptom; search for the same pattern elsewhere and fix all
   instances in the same commit (with tests).
3. `npm run typecheck && npm run lint && npx vitest run --reporter=dot` — all green, no new
   skips. For perf/token changes: rerun the benchmark/size measurement, quote before → after.
4. Adversarial self-review: spawn a fresh read-only subagent with only the diff and the
   finding, asking it to break the fix (missed callers, new false assertions, behaviour change
   for other tools, token growth). Address what it finds or record why not.
5. CHANGELOG entry, `git diff` name check, commit (one finding, imperative subject,
   evidence in the body). Update the ledger (move to Closed with test name and numbers).

Parallelise only independent, read-only work (audits of different tools, different scenario
groups) with subagents; do edits yourself, sequentially.

## 6. Stop and report

Stop when the focus is exhausted, after ~5 closed findings, or when the next item needs the VM
or a decision from me. Report in this shape, nothing else:

```
Run: <focus> · <commits>
Closed:   ID · severity · one line · test · before → after
Opened:   ID · severity · one line · evidence
Coverage: ✅ n / ⚠️ n / ❌ n / ❓ n   (delta vs last run)
Numbers:  tests, coverage %, tools/list chars, cold start ms, top call p50 ms (delta)
Unverified end to end: <eval task ids to rerun on the VM>
Next:     top 3 ledger items
Needs me: <decisions or VM access, or "nothing">
```
