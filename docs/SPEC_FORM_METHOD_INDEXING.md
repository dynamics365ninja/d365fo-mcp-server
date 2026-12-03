# Spec: index form code, expose it only through find_references (draft v4, slim first step)

Status: draft. Nothing is implemented. v4 folds in three review rounds (checked against HEAD 66cdac72). Form code is indexed under new single-token `type` values, kept out of every default path, and exposed only through `find_references` with an opt-in flag. Declaration rows, a `get_object_info`/`get_method_source` form path and changes to other tools are deferred (section 3).

## 1. Problem

The symbol index (`symbols` + `symbols_fts`) holds no form code.

- `indexForms` (`src/metadata/symbolIndex.ts` ~2897) writes one `type='form'` row (name, caption), `form_patterns` and `form_datasources`. It never reads `formData.methods`.
- `XmlParser.extractFormMethods` (`xmlParser.ts` ~714-744) already returns `source`/`sourceSnippet` per form-class method, including the form's `classDeclaration` (a method under `SourceCode > Methods`). `extract-metadata.ts:1129-1134` already writes the whole `formInfo` JSON including these methods.
- Datasource method bodies are not extracted. They live under `SourceCode > DataSources > DataSource(Name) > Methods > Method` (documented at `knowledge/formPatterns/methodStubs.ts:184-195`). `extractFormDataSources` reads `AxFormDataSource/Methods` of the top-level `<DataSources>` (`xmlParser.ts:696-703`), which is empty in real files, so it extracts nothing today. (`formInfo.ts:514` has a separate parser with the same bug; out of scope.)
- `src/tools/sdlc/updateSymbolIndex.ts:743-756` writes only the `form` row (no caption, no transaction) and skips `form_patterns`/`form_datasources`; build and incremental paths already drift.

Consequence for a deployment with only the FTS and metadata index (for example an Azure-hosted helper without the DYNAMICSXREFDB bridge): the `find_references` fallback filters `symbols.type = 'method'` (`findReferences.ts:655`), so a call made from form code is invisible.

## 2. Goals

1. Form-class methods (including `classDeclaration`) and datasource methods are indexed with source under new types.
2. No existing default path returns the new types: they are excluded from every type-agnostic query. Untyped `search` ranking may shift slightly (bm25 corpus statistics change with the extra rows).
3. `find_references` can include them on request (`includeForms`), in the FTS fallback only.
4. Old databases keep working; the new-DB-on-old-server limitation is stated (4.6).

## 3. Non-goals (deferred)

- A separate `form-declaration` row type (the declaration arrives as the form-method named `classDeclaration`; only its first 10 lines are FTS-searchable).
- Datasource field methods (`DataSource > Fields > Field > Methods`) and control-level methods.
- `get_object_info` / `get_method` / `get_method_source` form support (`METHOD_OWNER_TYPES` at `getObjectInfo.ts:169,299-308`, `OBJECT_TYPES` at `getMethodSource.ts:29`, the signature tool).
- Indexing `source` into `symbols_fts`.
- Bridge behaviour; `find_event_handlers`, `find_coc_extensions`, `analyze_extension_points`.
- `targetType: 'form'` stays unsearchable in the fallback (`describeUnsearchableType`, `findReferences.ts:449`) even with the flag on.

## 4. Design

### 4.1 New symbol types, no schema change

| type | parent_name | what |
|---|---|---|
| `formmethod` | `<Form>` | method of the form class, including `classDeclaration` |
| `formdsmethod` | `<Form>.<DataSource>` | method of a datasource |

Single-token names on purpose: `symbols_fts` indexes `type` with the default tokenizer (`symbolIndex.ts:571-582`), so `form-method` would tokenize into `form`+`method` and make every query containing "form"/"method"/"datasource" match all new rows. `formmethod`/`formdsmethod` collide with no existing token. Prefix queries still match them: `sanitizeFtsQuery` (`symbolIndex.ts:1679-1683`) emits `"tok"*` over `{name type parent_name signature description tags}`, so the tokens `fo`, `for`, `form`, `formm...`, `formd...` prefix-match the new rows. Results stay correct because the SQL exclusion drops them, but they pass through FTS5 `ORDER BY rank` first; the cost is measured in section 6. `lookupSymbolsNocase` is unaffected (phrase match, no `*`, plus `parent_name IS NULL`).

Exported constant `FORM_CODE_TYPES = ['formmethod','formdsmethod']` lives in `symbolLookup.ts` (already imported by the other call sites; a new file would be a 13th); `symbolIndex.ts`, `metadataResolver.ts`, `edtInfo.ts` and `findReferences.ts` import it. Every exclusion and the flag-on query use it, no literals.

`type` is part of `idx_symbols_unique (name, type, COALESCE(parent_name,''), model)` (`symbolIndex.ts:594-595`), so a form `SalesTable.init` cannot collide with a table's. Method names are unique per owner and datasource names per form. `addSymbol`, its cached statement and the FTS triggers need no change. No migration.

### 4.2 Parser

- New field on the parsed form: `dataSourceMethods: Array<{ dataSource, methods[] }>`; `dataSources[].methods` (`string[]`) stays as is.
- Walk `ensureArray(axForm.SourceCode?.DataSources?.DataSource)`. The `<DataSources>` collection carries `xmlns=""`; with `mergeAttrs` + `explicitArray:false` (`xmlParser.ts:122-126`) an empty collection parses as `{ xmlns: '' }`, hence the `ensureArray` on a possibly missing key. Read each datasource's `Methods > Method` only; do not descend into `Fields`.
- Each datasource method: `name`, `source`, `sourceSnippet` (first 10 lines), `returnType`, `parameters`, `parametersUnknown` (same shape as `extractFormMethods`). The parser does not render signatures.
- `extractFormMethods` unchanged (visibility stays hard-coded `public`). Its JSON has no signature field either, so signatures are rendered by the writer (4.3), which is what lets form-method rows need only a re-index.

### 4.3 Writer: one shared helper

`writeFormSymbols(formData, model, { recordStats })`, used by `indexForms` (build, `recordStats: true`) and `updateSymbolIndex` (`recordStats: false`; `recordPropertyStat` is flushed only per model in the build via `flushPropertyStats()`, ~2487). Writes the `form` row (with description, which the incremental path currently drops), the new method rows, `form_datasources` and `form_patterns`.

- Renders signatures (`renderMethodSignature`) for both kinds from the JSON method fields (`returnType`, `parameters`, `parametersUnknown`); `classDeclaration` gets a NULL signature (it would render `void classDeclaration(...)`). A missing `dataSourceMethods` (JSON from before the re-extract) is treated as `[]`.
- Runs inside one `db.transaction` (nested calls use SAVEPOINT, `sqlite.ts:149-155`). `removeSymbolsByFile` runs before, and outside, that transaction, so remove plus write is not atomic; accepted, same as today.
- Dedupes method names per owner inside the writer. The server connection never sets `recursive_triggers` (only the `ftsStrategy:'incremental'` build does, ~2340/2519), so a row displaced by `INSERT OR REPLACE` would leave an FTS orphan; the incremental path is safe only because `removeSymbolsByFile` runs first.
- Rows carry `source`, `source_snippet`, `signature`; `used_types`, `method_calls`, `related_methods`, tags and usage columns stay NULL (this is what keeps `getSymbolsByTerm` from returning them).
- `filePath` is the same value the existing `form` row uses (build: JSON `sourcePath`, relative for custom models per `extract-metadata.ts:124`; incremental: absolute path). `filePathForms` matches both.
- `removeSymbolsByFile` (~1588-1602): its pre-delete SELECT must return `name, type, model` (today only `name`), and delete `form_datasources`/`form_patterns` rows by `(form_name, model)` **only for rows with `type='form'`** (keep `objectNames` deduped and the existing `AND parent_name IS NULL` at ~1594), so deleting a table file named like a form never wipes that form's rows. Five callers are covered by hooking here: `updateSymbolIndex.ts:370, 416, 482`, `deleteD365File.ts:301`, `undoLastModification.ts:271`. The build path's `clearModels` makes the delete redundant but harmless there.
- `form_datasources` has no unique key, so its existing `INSERT OR REPLACE` never replaces; the delete above is what prevents duplicates.

### 4.4 Mandatory exclusions (new types must not appear in any default path)

Add `s.type NOT IN (<FORM_CODE_TYPES>)` (when `types` is undefined/empty, for the search functions) at:

- `searchSymbols` (`symbolIndex.ts` ~1756, filter ~1774), `likeFallbackSearch` (~1845, ~1885), `searchByPrefix` (~1911, untyped when `types` empty; no callers in src, filter anyway), `searchCustomModelSymbols` (~3912; both the FTS query ~3929 and the LIKE fallback ~3950), `searchCustomExtensions` (~3823, `parent_name LIKE '%.%Extension'` at ~3850).
- `computeSymbolNameCandidates`/`getAllSymbolNames` (~4426-4500): three queries, ~4446 (no-query branch), ~4475 (FTS prefix join), ~4492 (LIKE prefix).
- `getAllSymbolsForAnalysis` (~4550; `OR parent_name IS NOT NULL`, no callers): filter or document as dead.
- `distinctSymbolTypesNocase` (`symbolLookup.ts:131-153`): filter both the exact-case query (~135) and the outer WHERE of the FTS query (~147). The inner `SELECT rowid FROM symbols_fts ... LIMIT 3000` (~145) has no `s.type` to filter on and `NOT {type}:` inside FTS was measured slower (comment ~76-79), so accept that the 3000-row cap is diluted by new rows.
- **Query plans:** the `NOT IN` predicate flips the LIKE fallback (`~1882`) and the name-candidate no-query (`~4446`) and LIKE-prefix (`~4492`) scans from `COVERING INDEX idx_symbols_name` to `idx_name_type`, which `indexWarmupWorker.ts:72-89` never warms (the comment at ~1857-1864 ties this path's cold cost to that warm-up). Keep the plan with `INDEXED BY idx_symbols_name` plus the predicate, or add `idx_name_type` to the warm-up; add an `EXPLAIN QUERY PLAN` assertion test. `searchCustomExtensions` keeps `idx_model_type_name`; use `+type NOT IN` there (comment ~3857-3861).
- `detectObjectTypeInDb` (`metadataResolver.ts:207-214`): extend `NOT IN ('method','field')`. Required: otherwise a form method named `init` makes a bare method name look like a type name and degrades `find_references` bridge scoping (`findReferences.ts:427`).
- `edtInfo.ts:242`: harmless (already sees method/field rows); exclude for consistency.

Not changed, with reasons: `readModelObjectNames` (regular band requires `parent_name IS NULL`, extension band `LIKE '%-extension'`; leave its planner-sensitive SQL alone), `lookupSymbolsNocase`/`resolveIndexedObject` (`parent_name IS NULL`), `getCompletions` (`IN ('method','field')`), `getSymbolsByTerm` (safe only because of the NULL columns rule in 4.3), `lookupChildSymbolsNocase` (only caller `prepareCreate.ts:207` probes dotted names; a method name never has a dot), `buildBridgeMetaResolver` (`search.ts:232`, `parent_name IS NULL`), the AxMap queries added since 0b1dcf35 (all filter on type).

Do NOT add the new types to the `search`/`batchSearch` enums (`search.ts:144`, `batchSearch.ts:13`, `toolSchemas/search.ts:27`); that keeps them unreachable through typed search. `getSymbolCounts`/`get_workspace_info` `byType` will list them (expected; document). Add them to the `types.ts` (~159) union only where the TypeScript type of `XppSymbol.type` needs it.

### 4.5 find_references

- New arg `includeForms` (boolean, default `false`) in the Zod schema (`findReferences.ts:15-25`) and the JSON schema (`src/server/toolSchemas/findReferences.ts`). **Budget:** the full-mode tool-schema payload is 45,098 chars against a strict `< 45,100` (1 char of real headroom, `toolSchemaBudget.test.ts:256-260`) and `toolSchemaBudget.test.ts` states "fit the change to the budget, never the budget to the change". The property costs ~120-200 chars; pay for it by trimming `find_references`' own description/property text in the same change, and run the budget tests with `MCP_SERVER_MODE=full` (the local `.env` mode publishes only 9 tools and fails 4 of 5). Add an explicit `includeForms` assertion to `toolSchemaAgreement.test.ts` (it compares only the `targetType` enum today).
- FTS fallback only; the bridge path ignores it.
- Flag off: `ftsMethodSearch` keeps the literal `s.type = 'method'` (route-by-regex test stubs such as `findReferencesIndexedScan.test.ts:48-60` depend on it) and the `find_references` row set is identical to today's on the same DB. The guarantee is the row set, not bm25 values of other searches.
- Flag on: `ftsMethodSearch` gains a `types` parameter; `includeForms` is threaded through all six callers (`findReferences.ts:782` method, `855`/`871` class, `896` table, `918` field, `940` enum). The form query is an extra `ftsMethodSearch(..., FORM_CODE_TYPES)` call per finder (not a re-run of whole finders, which would copy `findClassReferences`' extends/implements rows into the form section), collected into a separate array, deduped by caller across finders (`findClassReferences` calls `ftsMethodSearch` twice with the same term, ~855/871), with its own stated LIMIT (the method finder uses `limit * 3`). Hits render in their own "Form code" section with their own count and cap, so the final `references.slice(0, limit)` (~516) can neither drop them nor be crowded by them. The zero-result branch (~558, "No references found ... not evidence it is unused") keys on both arrays, and the spec for "Total References Found" is: method/class/etc. hits only, with the form count on its own line. `scanDeclaringTypeSource` and `declaringMethodPaths` stay `type='method'`.
- Caller prints as `Form.method` / `Form.DataSource.method` (existing `${parent_name}.${name}` rendering, ~798).
- Discoverability: with the flag off and form rows present, add one note under the name-based-scan banner: form code is not searched, pass `includeForms: true`. Probe: `SELECT 1 FROM symbols WHERE type='formmethod' LIMIT 1` run with `.get()` (every findReferences test stub returns `undefined` from `get`, e.g. `findReferencesIndexedScan.test.ts:61`; an `.all` probe could be routed to rows by the regex stubs). EXPLAIN shows it uses `idx_symbols_type`.
- Table targets, flag on: canonicalize the name (`canonicalSymbolName(db, name, ['table'])`, the comparison is BINARY), then `SELECT form_name, datasource_name, model FROM form_datasources WHERE table_name = ? LIMIT ?` (index `idx_form_datasources_table`) with its own cap and an "N more" count, in the `tableTarget` block (~544-550). That block's warning ("form data sources ... only in the cross-reference database") must be reworded when the flag is on. The fallback does no scoping (every finder takes `_scope`; the JSON schema does not publish `scope`). This listing, not method text, is the reliable table-to-form signal (the context extractor is case-sensitive and form code often uses the implicit datasource variable `custTable`).

### 4.6 Compatibility

- Old DB, new server: no schema difference; no form rows until re-index; the flag has no effect and the note is not shown.
- New DB, old server: the new rows are **not** ignored. Old untyped `search`, `detectObjectTypeInDb` and `distinctSymbolTypesNocase` see them, and an old `update_symbol_index` on a new DB deletes a form's code rows and writes back only the `form` row. Server and database must be updated together. No `_index_meta` marker (it holds one key, `last_indexed_at`; an old server cannot read a new one and an old-built DB updated incrementally would hold rows without it); the row probe is the signal.
- Rollout: form-method rows need only a re-index (the JSON already carries `methods` with source); datasource methods need a metadata re-extract first (blob-downloaded JSON included), then a re-index.

## 5. Tests

- Parser: datasource methods from a hand-built `SourceCode > DataSources > DataSource > Methods` fixture in the `methodStubs` shape (no eval golden has datasource methods); empty `<DataSources>` (`{xmlns:''}`) yields nothing; `classDeclaration` present as a form method with NULL signature.
- Writer: build and incremental paths produce identical rows (form, formmethod, formdsmethod, `form_datasources`, `form_patterns`), comparing everything except `file_path`; re-index leaves no duplicates or stale rows; deleting the form file removes all; deleting a table file named like a form leaves the form's `form_*` rows intact; duplicate method names are deduped, no FTS orphan.
- Collision: form and table both named `SalesTable` with `init`; both rows survive; default `find_references`/`search`/`detectObjectTypeInDb` unchanged.
- Exclusions: untyped `search("SalesTable")`, `search("form")`, `search("init")` return no new-type rows; typed search cannot reach them; `distinctSymbolTypesNocase` and the name-candidate pools exclude them; `find_references("init")` without `targetType` produces the same `bridgeTargets` as before.
- find_references fallback: flag off returns the pre-change row set plus the note; flag on shows form hits in their own section even when method hits fill `limit`; the table-target datasource listing appears with a reworded warning; the note appears only with form rows present and flag off; `targetType:'form'` still reports unsearchable.
- Schema: `toolSchemaAgreement.test.ts` asserts `includeForms`; `toolSchemaBudget.test.ts` passes under `MCP_SERVER_MODE=full`.
- Regression: existing `findReferences*`, `search*`, `updateSymbolIndex*`, `formPatternMiner`, `formCloner` suites pass unmodified.

## 6. Rollout and measurement

- Before/after: DB size, `symbols` row count (rough prior: the local DB has 9,188 `form` rows and 620,851 `method` rows, so form + datasource methods could add on the order of 100k+ rows plus full `source` bodies; the "forms (46k)" figure in the `indexedMethodSource.ts` comment is not a form count), FTS size, re-index time, and search latency for "form", "for", "sales form", "SalesTable" and "init" plus typed `search("form", type="form")` (prefix queries pull the new rows through FTS5 `ORDER BY rank` before the exclusion drops them).
- Fix the `indexedMethodSource.ts:12-13` comment claiming "forms (46k)" method rows exist (contradicts `indexForms`; verify on the production DB).
- Docs: `docs/MCP_TOOLS.md` (row ~63), `CHANGELOG.md`.
- Estimate: ~280-380 production lines across ~11-13 files (`xmlParser.ts`, `symbolIndex.ts`, `updateSymbolIndex.ts`, `findReferences.ts`, `toolSchemas/findReferences.ts`, `metadataResolver.ts`, `symbolLookup.ts`, `edtInfo.ts`, `types.ts`, `indexedMethodSource.ts` comment, `docs/MCP_TOOLS.md`, `CHANGELOG.md`, plus the budget test comment if touched) and a larger test diff. One PR.

## 7. Risks

- DB/FTS growth (to be measured).
- A missed type-agnostic reader: the 4.4 list comes from review greps, not an exhaustive proof; the collision and exclusion tests are the guard.
- Old-server-on-new-DB leak (4.6).
- Schema budget has 1 char of headroom; the trim that pays for `includeForms` must be agreed first.
- Declaration variables are findable only within the first 10 lines of `classDeclaration`.
