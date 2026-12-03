# Spec: store every object's source in the index (`object_source`)

Status: v2, implemented on `feat/object-source-storage`. v2 includes one independent review, checked against the code. It builds on 0f96704b "feat(forms): store form source in the index" (#1178, `SPEC_FORM_SOURCE_STORAGE.md`) and generalizes `form_source` from forms to every AOT object type the index knows, and it puts the data-entity reader in scope: storing the XML alone does not fix the motivating case. Line numbers are approximate.

## 1. Problem

On a host that has only the database (the Azure App Service in `read-only` mode: no AOT XML, no extracted JSON, no C# bridge), `get_object_info` answers most object types from **symbol rows**, which is too little for the assistant to give a reliable answer.

Example: asked which data entities expose customer payment timing (due date vs settlement date), a database-only host named the right entities, but:

- every field read `AccountNum → AccountNum`. `indexViews` stores only `field.dataMethod || field.dataField` as the field signature (`symbolIndex.ts:~3186`) and drops `dataSource`, so `formatViewFromSymbols` (`viewInfo.ts:213`) cannot say which table a field comes from;
- none of the entity-level properties appeared: public entity/collection name, OData, DMF, category, data sources. It recommended an entity that is not OData-enabled;
- labels appeared as IDs, and field EDTs were missing.

Each reader on a database-only host falls back like this: bridge (absent) → extracted JSON (not shipped) → XML at `ref.localPath` (the path doesn't exist and the remap fails) → symbol rows. `form_source` fixed the third step for forms only (`readIndexedXml`, `indexedXmlLookup.ts:315`; `objectXml.ts:146`).

There is a second gap, and it exists **even on hosts that have the files**. The view parser and formatter don't read or print entity properties: `XppViewInfo` (`types.ts:144-157`) and `parseViewFile` (`xmlParser.ts:262-274`) carry only `IsPublic`, `IsReadOnly`, `PrimaryKey`, fields, relations and methods, and `formatViewLike` (`viewInfo.ts:163-210`) prints only those, with `label` as an ID. Stored XML alone would therefore reproduce today's thin file-host output, not the bridge output.

## 2. Direction (decided)

- **Stored XML:** store the original XML of every indexed object, gzipped, and give every reader the same lookup (file first, stored copy second). The readers then use their existing XML parsing.
- **Fix the reader where the XML path is thin:** in v1 that means data entities.
- **Index scope:** the index stays the place for **search, cross-object queries, validation and property stats**. A property goes into it only when something needs to search or filter on it (section 10). Not chosen: adding properties to `symbols` until the index can render objects by itself. Every property would need extractor, indexer, schema and renderer changes plus a rebuild, and each type would keep a second, poorer renderer (`formatViewFromSymbols` vs `formatViewLike`).

## 3. Goals

1. `get_object_info(data-entity | view)` on a database-only host shows public entity/collection name, OData (`IsPublic`), DMF enabled, entity category, read-only, data source tree, and every field with its data source and data field. Label text is resolved for the entity and its fields. Hosts with the files get the same output.
2. `get_object_info(..., options.include="xml")` returns the stored XML for every stored type, including `data-entity`.
3. `findBaseObjectXml` (`baseObjectXml.ts:31`) can read the stored copy, so `cloneFrom` and extension generation work for any base object on a database-only host, with the same deleted-file guard as the readers.
4. Incremental indexing, delete, undo, `clear()` and `clearModels` keep `object_source` in step, as `form_source` is today. Only database-only hosts read it, but upkeep costs about 15–20 lines and keeps one rule: the stored copy always matches the last indexed file.
5. No startup migration and no `form_source` fallback: a database built before this change has no stored copies (forms included) until it is rebuilt. An old `form_source` table is ignored.

## 4. Design

### 4.1 Table

```
object_source(
  object_type TEXT NOT NULL,                 -- symbols.type of the top-level row ('table', 'view', 'form', 'table-extension', …)
  name        TEXT NOT NULL,
  model       TEXT NOT NULL COLLATE NOCASE,
  xml_gz      BLOB NOT NULL,                 -- gzipSync of the original XML, as read (BOM kept)
  indexed_at  TEXT NOT NULL,
  PRIMARY KEY (object_type, name, model)
)
```

- **Type in the key:** `object_type` is part of the key because names repeat across types (form and table `CustTable`; views and entities named after their table).
- **Model collation:** `NOCASE` on the column makes the key and the lookups agree without per-query collation.
- **Not stored:** extensions (`*-extension` rows carry `parent_name` = base object, so `resolveIndexedObject`, which looks up top-level rows only, never reaches them; a stored copy would be dead weight). `class-extension` in particular: that record is synthesized from the class JSON (`writeClassExtensionRecord`, `extract-metadata.ts:1037-1057`), there is no AxClassExtension folder, and the incremental path writes only `'class'`. The lookup falls back from `class-extension` to `class` for the same name and model.

### 4.2 No migration, no `form_source` fallback

Decided after implementation: the fallback below was dropped. Every stored copy needs a re-extract and rebuild anyway, `form_source` existed in one release only, and running the pipelines before the App Service restarts closes the gap. The original plan is kept for reference.

The server opens the database through the `XppSymbolIndex` constructor, which always runs `initializeDatabase()` on a writer connection (`index.ts:323`, `symbolIndex.ts:398`), and `startupIndexWorker.ts:51` opens a second writer the same way. A copy-and-drop migration would therefore run at startup on the downloaded database, possibly in two threads at once. Instead:

- **DDL:** `CREATE TABLE IF NOT EXISTS object_source` only. New builds stop writing `form_source`.
- **Read fallback:** `readStoredObjectXml` reads `object_source` and, for `'form'` only, falls back to `form_source`. Any error (missing table, corrupt blob) is a miss.
- **Removal:** remove the `form_source` fallback and its DDL one release after the pipelines have rebuilt every blob database.

### 4.3 Extractor

Every `extractXxx` in `scripts/extract-metadata.ts` sets `raw` on its JSON, as `extractForms` (~:1134) and `extractEnums` (:1270) already do. One helper `withRaw(filePath, data)` reads the file a second time (it's in the OS cache). The class-extension record and `extractExtensions` get no `raw`.

Parser: only the readers that move get a string entry point in v1, `parseViewXml` and `parseMapXml`, each wrapped by its unchanged `parseXxxFile`.

`readXmlFile` already unwraps `{ raw }` JSON (`indexedXmlLookup.ts:~258`).

### 4.4 Indexer

- **Shared writer:** `writeObjectSource(objectType, name, model, xml)` replaces the `form_source` insert in `writeFormSymbols` (`symbolIndex.ts:~3123`). It does nothing when `xml` is not a string (JSON written before this change).
- **Build:** every `indexXxx` calls it with `data.raw`. All of them already run inside the per-model transaction (`symbolIndex.ts:2473`), so the write joins it.
- **Incremental:** `indexOneFile` (`updateSymbolIndex.ts:349`) already knows the model before it branches by type (:400). Read the file once there and call `writeObjectSource` after the branch. The form branch's own second read (~:745-760) goes away.
- **Cleanup:** `removeSymbolsByFile` (~:1681) already selects `name, model` for forms before deleting. Drop the `type = 'form'` filter and also select `type`, then delete `object_source` for every row and call `deleteFormSideRows` (now `form_datasources`/`form_patterns` only) for forms, all in the same transaction. Undo and delete go through these two functions. `clear()` (~:4481) and `clearModels` (~:4523) delete from `object_source`, and from `form_source` while it exists.

### 4.5 Lookup

- **`IndexedObjectRef` gets `type`:** `resolveIndexedObject` copies `hit.type` (`indexedXmlLookup.ts:30-78`; `SymbolHit.type`, `symbolLookup.ts:31`).
- **`readIndexedXml`:** (`:303`) drops the `types.includes('form')` condition and calls `readStoredObjectXml(db, ref.type, ref.name, ref.indexedModel)`. The `sourceFileMissing` guard stays.
- **Object type mapping:** one `symbolTypeFor(objectType)` maps `get_object_info` types to symbol types (`data-entity` → `view`; extension types unchanged). It is used by `objectXml` and by `findBaseObjectXml`.

### 4.6 Readers

Order for every reader that changes: **bridge → extracted JSON → file → stored copy → symbol rows**. The extracted JSON stays ahead of the file where a reader uses it today (`viewInfo.ts:120`).

| Reader | Change in v1 |
|---|---|
| `viewInfo.ts` / `dataEntityInfo.ts` | the file and stored-copy steps go through `readIndexedXml(['view'])` → `parseViewXml`. `XppViewInfo` and `parseViewXml` gain `publicEntityName`, `publicCollectionName`, `dataManagementEnabled`, `entityCategory`, and the data source tree (`ViewMetadata/DataSources`: name, table, join, parent). Field `labelId` is kept. `formatViewLike` prints them all and resolves label text through `symbolIndex.labelsDb` for the entity label and field labels. |
| `queryInfo.ts`, `reportInfo.ts` | already use `readIndexedXml`. Label the source `stored copy in the index` when `source === 'stored'` (today they print `XML: ${localPath}`, which would be `XML: null`; `queryInfo.ts:66`, `reportInfo.ts:145`), as `formInfo` does (:162, :297). |
| `objectXml.ts` | drop the `objectType === 'form'` check (:146) and call `readIndexedXml(db, name, [symbolTypeFor(objectType)])`. |
| `baseObjectXml.ts` `findBaseObjectXml` | replace step 1 (the exact-case `type = ? AND name = ?` query with no model, :55-57) with `readIndexedXml(db, name, [symbolTypeFor(type)])`. That adds the case-insensitive lookup, the remap, the stored copy and the `sourceFileMissing` guard. Keep the disk scan after it. |
| `mapInfo.ts` | reads `symbol.file_path`, then `findD365FileOnDisk` (:62-71). Move to `readIndexedXml(['map'])`. |

Not in v1:

- **Tables:** the symbol path (`tableInfo.ts:76-84`, :198-223) shows EDTs, sizes and methods. The inline XML renderer (:87-108) has none of those, so routing tables through XML would be a regression. Tables get the stored copy only through `include="xml"` and `findBaseObjectXml`. A shared table formatter is a follow-up.
- **Enums, EDTs, classes, `getMethodSource`:** `edt_metadata`, the enum symbol rows and `symbols.source` already cover display. These types get the stored copy through `include="xml"` and `findBaseObjectXml` only.

`formatViewFromSymbols` is kept for databases built without stored copies. Its footer says so (`_rebuild the index to get the full definition_`). Remove it one release after the rebuild.

### 4.7 Where the table lives

- **Recommendation: same database.** It keeps one connection and one transaction per model.
- **Separate `xpp-source.db`:** possible only with per-file atomicity. In WAL mode (`symbolIndex.ts:363-366`) and the build's MEMORY journal, SQLite doesn't guarantee atomic commits across `ATTACH`ed files. Losing the stored copy is harmless (it is a miss), so per-file atomicity would be acceptable. The labels DB is the precedent: a separate connection, not `ATTACH` (:359).
- **Decision:** choose separate only if section 8 shows the gzipped XML meaningfully slows the cold-start download. In that case add `sourceDbPath` to `settings.ts`, default empty in `full`/`write-only` mode (those hosts have the files) and the downloaded path in `read-only` mode.

## 5. Non-goals

- **Extensions:** neither stored (4.1) nor merged into the base object.
- **Label text outside the view formatter:** label text for tables, enums, forms and other readers is a follow-up.
- **Full-text search** over stored XML.
- **Table reader rewrite** (4.6).
- **`AxLabelFile` and resources.**
- **`scripts/db-maintenance.mjs` repair:** a repair copies only `symbols`, `code_patterns` and `_build_progress`, so `object_source` comes back empty, now for every type on a database-only host. The recovery is a rebuild or a re-download.

## 6. Tests

- **Parser:** `parseViewXml` on a data-entity fixture returns the new entity properties and the data source tree. Keep one round-trip check that `parseXxxFile` delegates to `parseXxxXml`, and no per-type deep-equal suite.
- **Data-entity reader on a database-only fixture** (no files, no bridge; add a small synthetic AxDataEntityView fixture with two data sources): output shows public entity/collection name, OData, DMF, category, data sources, `DataSource.DataField` per field, and resolved label text. The same fixture read from a file gives identical output apart from the source line.
- **Build:** JSON with `raw` gives one `object_source` row per object, JSON without `raw` gives none, and `class-extension` never gets a row.
- **Cleanup:** `removeSymbolsByFile`, `clear` and `clearModels` remove the rows. A table file named like a form does not remove the form's stored copy.
- **Incremental:** editing a non-form file and running `update_symbol_index` replaces its stored copy. Deleting it removes the copy.
- **Lookup:** a missing `localPath` with a stored row returns `source: 'stored'` for view, query and map. `sourceFileMissing` returns null. With the same name in two types, the right type's row answers. `class-extension` falls back to `class`.
- **Fallback:** a database with only `form_source` still answers forms. A database with neither table gives a miss, not an error.
- **`include="xml"`:** returns the stored copy for a non-form type and for `data-entity`.
- **Query and report:** both label the stored copy as such, never `XML: null`.
- **`findBaseObjectXml`:** returns the stored copy when no file is reachable, and null when the file is known to be deleted.

## 7. Risks

- **Two writers at startup:** the server and the startup index worker both run `initializeDatabase`. The DDL is `IF NOT EXISTS` only, which is safe. Never add data changes there (4.2).
- **Memory in the largest model's transaction:** gzipped XML for every object in one model's transaction (ApplicationSuite is the largest) adds to its memory peak. Measure it (section 8).
- **Synchronous gzip:** `gzipSync` runs synchronously in the build loop. The CPU cost across all types is measured in section 8.

## 8. Measure first

Measured on one standard install (186,880 stored-type files): 1,795 MiB raw, **328 MiB gzipped**, 86 s gzip CPU. By type (gzipped): reports 120 MiB (largest file 18.8 MiB), classes 95, tables 37, forms 36, data entities 10, everything else under 8 each. Cold-start download time is not measured yet.

On one instance with all standard models:

1. **Size per type:** raw and gzipped. Forms are known: 347 MB raw, 37.5 MB gzipped.
2. **Extracted JSON growth with `raw`:** class JSON already holds method source, so `raw` roughly doubles it.
3. **Build time:** total `gzipSync` CPU across all types, and the peak memory of the largest model's transaction.
4. **Cold start:** App Service download time with the stored XML included. This decides 4.7.

The results also decide whether class XML is stored in v1. It is the largest duplicate, and the only v1 consumers are `include="xml"` and `findBaseObjectXml`.

## 9. Rollout

1. **Reader changes, no storage change:**
   - `IndexedObjectRef.type`, `symbolTypeFor`, and `readStoredObjectXml` reading `form_source` only;
   - the `objectXml`, `findBaseObjectXml`, `mapInfo` and query/report labelling changes;
   - the data-entity parser and formatter work, with label text.
   
   This improves hosts that have the files right away. Run the reader golden tests against a host with the files in this step.
2. **Storage:** the `object_source` DDL, `writeObjectSource` in the build and in `indexOneFile`, type-aware cleanup, and `readStoredObjectXml` reading `object_source` first.
3. **Extractor:** `raw` on every type.
4. **Pipelines:**
   - order: platform pipeline **with extraction**, then custom with extraction, then upgrade;
   - `skipExtraction` runs get stored copies only if the blob JSON already carries `raw`.
5. **Clean-up, one release later:** remove the `form_source` fallback and `formatViewFromSymbols`.

## 10. Follow-up: properties worth indexing (search, not display)

- **Data entity:** public entity name, public collection name, OData, DMF, root data source table. Answers "which entities expose table X over OData".
- **View/entity field:** data source, stored as the `DataSource.DataField` signature.
- **Menu item:** target object and type (partly in `security_privilege_entries`).
- **Shared table formatter** for the XML path, as rich as the symbol path, so tables can move to stored XML.
