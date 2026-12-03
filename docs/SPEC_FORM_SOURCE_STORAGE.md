# Spec: store form source in the index, list forms that use a table (v4)

Status: draft, ready to implement per the third Opus review (no blocking findings; its two should-fix items and nits are folded in). Nothing is implemented. v4 folds in three Opus reviews (checked against HEAD 66cdac72). It replaces the direction of `SPEC_FORM_METHOD_INDEXING.md`, which indexed form methods as `symbols` rows; that design was dropped as too wide for the need (section 9). This spec adds one table and two read paths. It changes `removeSymbolsByFile`, `clear()`/`clearModels` and the incremental form branch (all listed in 4.3), and rewords two lines of `find_references` fallback output (4.4). It adds no tool parameter and changes no tool schema text.

## 1. Problem

A deployment that has only the database (for example the Azure-hosted helper: no AOT XML, no extracted JSON, no DYNAMICSXREFDB bridge) cannot show a consultant how a form works.

- `get_object_info(form)` formats its answer from the form's original XML, obtained from the bridge or from `readIndexedXml` (`src/utils/indexedXmlLookup.ts:262`), which reads the file at the path recorded in the index. On a database-only host `resolveIndexedObject` still finds the symbol row, but `resolveLocalPath` fails (the Windows path does not exist and the remap fails), so `localPath` is null and `readIndexedXml` returns null at `:269`; `sourceFileMissing` is false there (`:217-237`).
- The default form output is a **summary**, not the source: `extractMethods` keeps only the first line of each method (`formInfo.ts:602-621`, rendered `:673-678`), datasource methods show names only (`:653-657`), control methods are not rendered, datasource fields cap at 20 and controls at `maxControls`. The only `get_object_info` path that returns the full XML is `options.include="xml"` (a third reader, `findBaseFormXml`, is named in section 3) (`getObjectInfo.ts:278-291` -> `objectXml.ts:110-133` -> `objectFileLookup.ts:317-370` `findD365FileViaIndex`, which checks `fs.access` on the stored path and never touches `readIndexedXml`). On a database-only host it answers `objectXmlNotFound` with a misleading "index row is stale" hint (`objectXml.ts:95-98`).
- `form_datasources` already holds the table-to-form relation, but the `find_references` fallback warns that form datasources are "recorded only in the cross-reference database" (`findReferences.ts` ~546-550).

## 2. Goals

1. A consultant can list which forms use a table as a datasource, from the index alone.
2. A consultant can retrieve the form's whole XML via `get_object_info(form, options.include="xml")` (paged: 40,000 chars by default, `startLine`/`endLine`/`maxChars` for more, `objectXml.ts:19`) and the usual structured summary via the default call, both from the index alone. Each page gunzips the whole blob (<= 10 ms measured).
3. Only these outputs change: the table where-used section and two reworded lines (4.4), the stored-copy footer on the structured form summary and the stored-copy header on `include="xml"` (4.4), and the `description` on incrementally indexed `form` rows (4.3). No new tool parameter or schema text.
4. The database follows form changes without a full rebuild (decision 2 in section 8).

## 3. Non-goals

- Finding which forms call a class or method, or reference a table only in code (no method-level indexing, no text search over form source).
- Form extensions: datasources and code added by `AxFormExtension` are not indexed (`indexForms` reads `forms/` only; 1,117 form-extension symbols in the reference instance), and the stored XML is the base form only.
- Forms that reach a table only through a view, map or query; view/data-entity/map targets get no section.
- Reports and queries (the new table holds forms only).
- Form support in `get_method_source`, `find_event_handlers`, `find_coc_extensions`; bridge behaviour.
- The "bridge connected but provider failed" error text on a database-only host (`formInfo.ts:188-192`), and the `objectXmlNotFound` "index row is stale" hint when no stored row exists (`objectXml.ts:95-98`; optionally say "file not reachable on this host" when `indexedPathIsMissing` is false).
- `findBaseFormXml` (`src/utils/baseObjectXml.ts:21-88`; reached by `generate_object`/`d365fo_file` generate `cloneFrom` at `generateSmartForm.ts:674`, `formDataSourceNote.ts:57`, `modifyD365File.ts` form-extension helpers): it reads the stored path, the remap and a disk scan and bypasses both new fallbacks, so `cloneFrom` of a form on a database-only host still cannot read it. Bringing it in scope would be a few lines in `findBaseObjectXml` for `objectType === 'form'`; deliberately left out here.
- `scripts/db-maintenance.mjs` repair (:264-324) copies DDL but only `symbols`, `code_patterns`, `_build_progress` rows, so `form_source` (like `form_datasources` today) comes back empty after a repair; accepted.

## 4. Design

### 4.1 Measured size (one reference instance with all standard models, 9,502 forms)

Original XML: 347.1 MB (331.0 MiB) raw, about 37.5 MB gzip, largest form 2.45 MB (2.34 MiB, `TaxServiceTaxFeatureSetup`), 42 files with a BOM; against a 2.9 GB database about +1.3%. Extracted form JSON today: 215.8 MiB; with the JSON-escaped XML added (+405.6 MiB) about 621 MiB. One instance; re-measure on the Azure build.

### 4.2 New table `form_source`

```
form_source(
  form_name  TEXT NOT NULL,
  model      TEXT NOT NULL,
  xml_gz     BLOB NOT NULL,     -- gzipSync of the original AxForm XML, as read
  indexed_at TEXT NOT NULL,     -- ISO time this row was written
  PRIMARY KEY (form_name, model)
)
```

- `CREATE TABLE IF NOT EXISTS` in `initializeDatabase` (writer connection, ~330, before the read pool ~337), so an old database gains an empty table; no change to `symbols` or its unique index. Read-only openers (doctor, download, eval audit, warm-up workers) never touch it.
- `indexed_at` per row: `_index_meta.last_indexed_at` is per database and incremental runs bump it.
- `gzipSync`/`gunzipSync` from `node:zlib`.

### 4.3 Feeding it (build, incremental, cleanup)

- **One helper, `writeFormSymbols(formData, model, filePath, xml?, { recordStats })`** (`recordStats` true only from the build; calling the stats code on the incremental path would leave an unflushed buffer and double-count `property_stats`), extracted from `indexForms` (~2897) and used by both the build and the incremental branch. It runs in **one transaction** that first deletes `form_datasources`, `form_patterns` and `form_source` rows for `(form_name, model)` and then writes the `form` row (with its description, which the incremental branch drops today), `form_datasources`, `form_patterns` (property stats only when `recordStats`) and, when `xml` is a string, `form_source`. Routing the incremental branch through it also gives incrementally indexed `form` rows their `description`, which `search` shows. Deleting by key inside the helper matters: `form_datasources` has `id AUTOINCREMENT` and no unique key, so `INSERT OR REPLACE` there is a plain INSERT, and if `removeSymbolsByFile` misses a row because the stored path spelling differs (a build-agent `/home/vsts/...` path cannot map onto `K:\`, `filePathForms` ~1540), every edit would duplicate datasource rows. Note (pre-existing): `form_patterns` has PK `(form_name, node_path)` without model, so a same-named form in a second model overwrites it; the reference instance has no such case.
- **Extractor:** `parseFormFile` reads the XML internally (`xmlParser.ts:604`) and does not return it, and `extractForms` (`extract-metadata.ts:1115-1134`) never sees the content. With `parseFormFile` unchanged, `extractForms` re-reads the file (OS-cached, cheap) and sets `raw` on the form JSON, the convention enums use; `readXmlFile` already unwraps `raw` and `writeMetadataJson` passes it through unchanged. BOM is harmless: xml2js strips it, store the string as read.
- **Build** (`indexForms`): passes `formData.raw` as `xml`. JSON written before this change has no `raw`: those forms get no `form_source` row and keep today's behaviour until re-extracted.
- **Incremental** (`updateSymbolIndex.ts` ~743-756): the file is parsed from XML; read it once more and call the helper with that string. Today this branch writes only the `form` row, no transaction, no `form_datasources`/`form_patterns`. The model comes from `extractModelFromPath` (folder before `AxForm`), matching the build's model-dir key. Every create/modify path (`createD365File`, `modifyD365File`, `d365foFile`, `generateSmartForm`) reaches it through `indexOneFile` and `inlineIndexUpsert.ts:37` (best-effort, errors become a "Written, but..." note, `:38-51`); startup indexing (`index.ts:390-402`) goes through `indexForms`. There is no file watcher and no other form writer. Writer vs read pool: WAL + `busy_timeout 5000`, synchronous, gzip of the largest form took 9.2 ms; no new locking risk.
- **Cleanup:** `removeSymbolsByFile` (~1588-1602) keeps its current SELECT and return contract (`objectNames` stays *all* top-level names; asserted for non-forms in `tests/metadata/symbolIndex-removeByFile.test.ts:50,59` and `symbolIndexStaleRowCase.test.ts:61`). Add a second SELECT `name, model` for `type='form' AND parent_name IS NULL` and delete `form_source`, `form_datasources`, `form_patterns` rows by `(form_name, model)`; run the symbols DELETE and these DELETEs in one `db.transaction`. Callers covered: `updateSymbolIndex.ts:370/416/482`, `deleteD365File.ts:301`, `undoLastModification.ts:271` (undo then re-runs `indexOneFile`). Also delete from `form_source` in `clear()` (~4331-4350) and `clearModels` (~4373-4390, inside its transaction).

### 4.4 Reading it

- **`readIndexedXml`** (`indexedXmlLookup.ts:262`): when `types` includes `'form'` and the file read yields nothing (`!ref?.localPath` at `:269`, or `readXmlFile` null at `:270-271`), fall back to `form_source`.
  - No fallback when `ref.sourceFileMissing` is true (a dev box whose AOT root is populated and the file was deleted): a leftover row would present a deleted form as fact.
  - The fallback needs a non-null `ref` (`!ref?.localPath` is also true when there is no row at all). `IndexedObjectRef.model` is `modelName || hit.model` (`:66`) and the ref has no other model field. Add `indexedModel: hit.model` to `IndexedObjectRef` (one line) and look up `WHERE form_name = ? AND model = ? COLLATE NOCASE` with it (NOCASE covers the build's model directory vs `extractModelFromPath`). Never serve another model's row: no `ORDER BY model` fallback. A row without a Buffer `xml_gz` is a miss.
  - Return `{ ref, xml, source: 'file' | 'stored', storedAt? }`. Existing callers (`formInfo.ts:153`, `queryInfo.ts:61`, `reportInfo.ts:140`) ignore the new fields and are unaffected; the `types` guard keeps query and report from ever querying the table. Any error in the lookup yields the existing result (null). `searchControl` and the other include options go through `readIndexedXml`, so the stored copy covers them.
- **`formInfo.ts`** (~156-161): `parseAndFormatForm` renders no provenance today; when `source === 'stored'` append "from the index's stored copy, written <storedAt>; may differ from the live AOT".
- **`include="xml"` path** (`readObjectXml`, `objectXml.ts` ~110-133), objectType `form`: when the index row's file is not reachable, when `findD365FileViaIndex` misses, resolve the row NOCASE (honouring `options.modelName`, `AND model = ?`, as `objectFileLookup.ts:334` does; `findD365FileViaIndex` is BINARY `name = ?`, `:333`, and a Linux host has no case-insensitive filesystem to cover for it), then try its remapped local path (`resolveLocalPath`/`resolveDbPathLocally`, as `readIndexedXml` does; `findD365FileViaIndex` only does `fs.access` on the stored path, `:358-368`, so on a dev box holding a CI-built database the live file would otherwise be skipped), then fall back to `form_source` unless `indexedPathIsMissing(row.file_path)` (`indexedXmlLookup.ts:313`) is true. Simplest: reuse `readIndexedXml` for forms with a model filter. Use a variant of `renderObjectXml` that takes the XML string (it strips the BOM at `:48`); print the indexed path plus "(stored copy, written <storedAt>)" instead of `**File:**`; never emit the "index row is stale" hint in that case.
- **Table where-used** (`findReferences.ts` fallback, `tableTarget` block ~544-550; render after the warning and before the "No references found" block ~558):
  - Query `SELECT form_name, model, group_concat(datasource_name) FROM form_datasources WHERE table_name = ? COLLATE NOCASE GROUP BY form_name, model ORDER BY form_name LIMIT ?` with `ftsName` as the parameter. NOCASE is required: 34 rows (28 distinct names, e.g. `InventDIm`, `BudgetPlanheader`) store a mis-cased `table_name`, so a canonical-or-raw BINARY match misses them (measured: `InventDim` gives 831 rows BINARY, 837 NOCASE across 614 distinct forms, losing e.g. `BOMDesigner`; `SalesTable` 93 rows / 82 forms; `CustTable` 158 rows / 141 forms). It is a scan of about 21k rows (3.8-5.3 ms measured); an optional `CREATE INDEX ... ON form_datasources(table_name COLLATE NOCASE)` removes it. `canonicalSymbolName` (`symbolLookup.ts:118`) is used for the section heading only. Rows are per datasource (one form can bind a table twice), so the cap and the "N more" line count **forms**, using the existing `limit`; the total comes from its own `SELECT COUNT(*) FROM (SELECT 1 ... GROUP BY form_name, model)`.
  - Shown only for `targetType=table` or an untyped name that resolves to Tables. The `tableTarget` gate (`findReferences.ts:544-545`) is also true for a typed `table` target given as an AOT path such as `/Tables/CustTable`, which gets the section too; untyped AOT paths, view, data-entity and map targets get none (`describeUnsearchableType` returns early at ~449). No `scope` filtering (every fallback finder ignores `_scope`).
  - Empty vs zero: probe `SELECT EXISTS(SELECT 1 FROM form_datasources)`, inside the same try/catch as the section (the `edt-references.test.ts:36` fake has no `.get`, and its table-target loop at `:121` would otherwise throw). If empty or the lookup errors, say "no form datasources indexed"; if indexed but zero, say "no base forms use this table as a datasource (form extensions are not indexed)".
  - When the forms section is non-empty and code references are 0, reword the existing "No references found ... not evidence that it is unused" block (~558-570) to "No X++ code references found" and keep "Total References Found" code-only.
  - Keep the phrases `'For a table this counts X++ code only'` and `'form data sources'` in the reworded warning, or update `tests/tools/findReferencesFallbackHonesty.test.ts:78-79` deliberately; its fake DB returns `[]`/`undefined` for unknown SQL, so the new section takes the "not indexed" branch there.

### 4.5 Compatibility and rollout

- Old DB, new server: empty/absent `form_source`; every new path degrades to today's output. New DB, old server: the extra table is ignored; no default query reads it.
- Existing JSON has no `raw`; a re-extract then re-index fills `form_source`. `form_datasources` is already filled on current builds.
- **Decided (option A):** keep `raw` in the form JSON. The alternative, gzipping `formData.sourcePath` in `indexForms` when no `raw` is present (the platform pipeline extracts and builds in one job with the AOT unzipped, custom builds against its Git checkout), would avoid the JSON growth but loses rows for skipExtraction rebuilds; it stays a possible later optimisation.
- **Pipelines:** extracted JSON is uploaded to blob (`upload-standard`, `d365fo-mcp-data-extract-and-build-platform.yml:121`; `upload-custom`, custom pipeline `:257`) and azcopy-downloaded by the custom pipeline's standard/all/skipExtraction runs (`:101-132`). Form JSON grows about 2.9x (to about 621 MiB), costing blob storage and download time.
- The platform pipeline's own skipExtraction mode also azcopy-downloads standard blob JSON (`d365fo-mcp-data-extract-and-build-platform.yml:130-179`): after one extracting run it yields standard rows too, and pays the larger download.
- **Order:** custom-mode builds download the existing database (`custom.yml:85-95`) and call `clearModels(customModels)` (`build-database.ts:127-191`), so standard rows survive and custom rows are replaced once `form_source` is in `clearModels`; standard `form_source` rows exist only after the platform pipeline has re-run **with extraction**. `d365fo-mcp-data-platform-upgrade.yml` rebuilds standard and custom from blob JSON (`download-custom`, `:116`): custom forms get rows there only if the custom pipeline has re-run **with extraction** after this change (`SETUP_AZURE.md:197` already says to run the custom pipeline first; repeat it for `raw`). Custom skipExtraction runs (`custom.yml:132,171`) rebuild every model from blob JSON with no DB download and get rows only if both blob sets carry `raw`. Nothing in the pipelines copies a fixed table list or validates the schema. Update `docs/SETUP_AZURE.md`.

## 5. Tests

- Extractor: form JSON carries `raw` equal to the XML.
- `writeFormSymbols`/cleanup: row decompresses to the exact XML; re-index replaces; an edit where the old row's stored path differs leaves **no duplicate** `form_datasources`; removing the form file or model removes all three tables' rows; a table file named like a form does not remove the form's rows; `removeSymbolsByFile` `objectNames` unchanged for non-form files; `clear()` and `clearModels` empty `form_source`.
- Incremental: creating, editing and deleting a form through the write tools updates `form`, `form_datasources`, `form_patterns`, `form_source`.
- `readIndexedXml` (new test file; none exists today): file present -> `source:'file'`; no `localPath` and row present -> stored; `sourceFileMissing` true -> no fallback; table missing, row missing or non-Buffer row -> null without throwing; non-form types never query the table; the hit's model is used when the caller's `modelName` has different case.
- `get_object_info(form)` on a database-only fixture: summary equals the file-based output plus the stored-copy footer. `include="xml"`: whole XML paged, stored-copy header, no "index row is stale" hint; with `indexedPathIsMissing` true no stored copy; `options.modelName` and name case honoured.
- `find_references`: forms from NOCASE matches (`InventDim` returns `BOMDesigner`), grouped by form with datasource names, cap and "N more" count forms, placement before "No references found", "No X++ code references found" wording when only forms match, empty-index versus zero wording, totals code-only, non-table targets unchanged, `findReferencesFallbackHonesty.test.ts` passes or is updated deliberately.
- Schema budget and agreement tests unchanged and passing under `MCP_SERVER_MODE=full`.
- A build from JSON without `raw` leaves `form`, `form_datasources` and `form_patterns` unchanged and writes no `form_source` row; an incremental parse failure (the `tx()` fallback, `updateSymbolIndex.ts:754-756`) leaves no stale `form_*`/`form_source` rows; a helper throw rolls back only that form.
- Regression: existing `formInfo`, `updateSymbolIndex`, `formPatternMiner`, `symbolIndex-removeByFile` suites, and every `find_references` test with a table target (`findReferencesFallbackHonesty.test.ts`, `edt-references.test.ts`).

## 6. Rollout and measurement

- Record DB size before/after (expected about +37.5 MB), JSON size before/after, extraction and index time.
- Verify on the Azure database: `form_datasources` count (the reference instance has 20,896; the old root-level April data on a dev machine has 0) and `form_patterns`.
- Docs: `docs/MCP_TOOLS.md` (get_object_info form note), `docs/SETUP_AZURE.md` (pipeline order, `raw`), `CHANGELOG.md`. Optionally have `doctor` report the `form_source` row count.
- Estimate (a guess, not measured): about 230-300 production lines across 7 code files (`extract-metadata.ts`, `symbolIndex.ts` including `clearModels`, `updateSymbolIndex.ts`, `indexedXmlLookup.ts`, `formInfo.ts`, `objectXml.ts`, `findReferences.ts`; plus `objectFileLookup.ts` if the row lookup lands there) plus 3 docs and 3-4 new test files (readIndexedXml, writeFormSymbols/removeSymbolsByFile, find_references forms section, include="xml" stored).

## 7. Risks

- Form JSON roughly triples (about +400 MiB per full extract) and is shipped through blob storage.
- `readIndexedXml` is shared with report and query readers; the `types` guard and tests must prove they are unaffected.
- The stored copy can be older than the live AOT; the footers and per-row `indexed_at` mitigate, they do not remove it.
- Coverage gaps a consultant may expect covered: form extensions, views/maps, classes used only in code (non-goals, stated in the output text where feasible).
- Pre-existing, out of scope: when a path spelling mismatch makes `removeSymbolsByFile` miss a row, `addSymbol`'s `INSERT OR REPLACE` replaces the old `symbols` row without firing the `symbols_ad` trigger (`recursive_triggers` is OFF in the server and ON only in the incremental-FTS build, `symbolIndex.ts:2340`), leaving an orphan `symbols_fts` row. The helper's own deletes cover the three new tables, not `symbols_fts`.
- Routing the incremental form branch through the shared helper widens what an incremental index does for a form (decided, section 8); it fixes a pre-existing drift.

## 8. Decisions taken

1. Keep `raw` in the form JSON (option A, 4.5).
2. The database must follow form changes outside a full rebuild: the incremental path (4.3) is in scope of this change. A created, changed or deleted form updates its `form` row, `form_datasources`, `form_patterns` and `form_source` rows on the next incremental index, with no full rebuild. Pipeline rebuilds remain the source for standard models; the custom pipeline rebuilds custom models from Git.

## 9. Why not the earlier design

`SPEC_FORM_METHOD_INDEXING.md` indexed form methods as `symbols` rows. Four review rounds showed that doing it safely needs new type values excluded from about 10 query sites, FTS tokenisation and query-plan work, a tool-schema budget with 1 character of headroom, and 280-380 lines across 12-13 files. It answers "which forms call this class", not the first need, and does not give a whole-form read. It stays a possible follow-up for class-usage search.
