<sub>[README](../README.md) › [Docs](README.md) › Tool reference</sub>

# 🧰 Tool reference — 23 tools

Every tool the server exposes, grouped by purpose. The AI agent picks tools automatically — the
*example prompts* show what to ask to trigger them; you never name tools yourself. The optional
`axdb_sql`, `trace_d365fo` and `tfvc` count toward the total but are published only once configured — see
[SDLC & Build](#️-sdlc--build-7).

| Area | Tools |
|---|---|
| [🔍 Search & Discovery](#-search--discovery-1) | `search` |
| [📊 Advanced Object Info](#-advanced-object-info-2) | `get_object_info` · `find_references` |
| [🏷️ Label Management](#️-label-management-1) | `labels` |
| [🧠 Code Intelligence](#-code-intelligence-2) | `get_knowledge` · `analyze_code` |
| [🎨 Code Generation](#-code-generation-1) | `generate_object` |
| [📈 Pattern Analysis](#-pattern-analysis-1) | `object_patterns` |
| [📝 File Operations](#-file-operations-1) | `d365fo_file` |
| [🔐 Security & Extensions](#-security--extensions-5) | `security_info` · `extension_info` · `validate_object_naming` · `get_workspace_info` · `verify_d365fo_project` |
| [🏗️ SDLC & Build](#️-sdlc--build-7) | `build_d365fo_project` · `run_bp_check` · `run_systest_class` · `axdb_sql` · `trace_d365fo` · `tfvc` · `update_symbol_index` |
| [✅ Quality & Grounding](#-quality--grounding-2) | `prepare` · `validate_code` |

> [!TIP]
> Several tools are **unified** behind a discriminator parameter (`action` / `mode` / `domain` / `kind` / `objectType` / `include`) instead of one tool per variant — e.g. `search`, `d365fo_file`, `analyze_code`, `object_patterns`, `prepare`, `security_info`, `extension_info`, `get_knowledge`, `labels`, `get_object_info`, `generate_object`, `validate_code`. Fewer tools to choose from, same coverage.

> [!NOTE]
> **C# bridge first:** on Windows D365FO VMs, the bridge-backed read tools (marked †) query the live `IMetadataProvider` (always-fresh metadata) and `DYNAMICSXREFDB` (compiler-resolved cross-references), falling back to SQLite transparently on Azure/Linux. Without the bridge, the xref-backed tools read a SQLite export of `DYNAMICSXREFDB` when `D365FO_XREF_SQLITE_PATH` names one (as current as that export; the `_Source:` line gives its date). All write operations go exclusively through the bridge. See [ARCHITECTURE.md](ARCHITECTURE.md).
>
> **Server modes:** `full` = all 23 tools · `read-only` (Azure) = everything except the nine local build/verify tools · `write-only` (hybrid companion) = those nine local tools plus the four always-on ones (`get_object_info`, `labels`, `d365fo_file`, `find_references`). Independently, **`MCP_TOOL_PROFILE=core`** publishes only the 18-tool create-and-build loop, for workspaces that already run other MCP servers. See [MCP_CONFIG.md](MCP_CONFIG.md).

---

## Recommended workflows

The grounding chain is what makes generated code compile on the first try:

```mermaid
flowchart LR
    subgraph Extend["Extending existing code"]
        A1["prepare<br/>(mode=change)"] --> A2[generate code]
        A2 --> A3["validate_code<br/>(mode=both)"]
        A3 --> A4["d365fo_file<br/>(action=modify)"]
    end
    subgraph Create["New objects"]
        B1["prepare<br/>(mode=create)"] --> B2[generate code]
        B2 --> B3["validate_code<br/>(mode=both)"]
        B3 --> B4["d365fo_file<br/>(action=create)"]
    end
    subgraph Forms["New forms"]
        C1["object_patterns<br/>(domain=form, action=analyze)"] --> C2["object_patterns<br/>(domain=form, action=spec)"]
        C2 --> C3["generate_object<br/>(mode=scaffold, objectType=form, cloneFrom)"]
        C3 --> C4["object_patterns<br/>(domain=form, action=validate)"]
        C4 --> C5["d365fo_file<br/>(action=create)"]
    end

    classDef gate fill:#bc4c00,stroke:#bc4c00,color:#ffffff
    classDef write fill:#1a7f37,stroke:#1a7f37,color:#ffffff
    class A3,B3,C4 gate
    class A4,B4,C5 write
```

<sub>🟧 gate — the write is refused until it passes · 🟩 write</sub>

| Workflow | Chain | Gate |
|----------|-------|------|
| CoC / event handler / extension | `prepare(mode="change")` → generate → `validate_code(mode="both")` → `d365fo_file(action="modify")` | grounding token + reference proof |
| New class / table / enum | `prepare(mode="create")` → generate → `validate_code(mode="both")` → `d365fo_file(action="create")` | grounding token + collision check |
| A rule, test first | `prepare(mode="test")` → `generate_object(pattern="systest")` → `d365fo_file(action="create")` → `build_d365fo_project` (must COMPILE) → `run_systest_class` (expect RED) → implement → build → run again (expect green) | the red run is the proof the assertion is not empty |
| New form | `object_patterns(domain="form", action="analyze", recommend)` → `object_patterns(domain="form", action="spec")` → `generate_object(mode="scaffold", objectType="form", cloneFrom)` → `object_patterns(domain="form", action="validate")` → `d365fo_file(action="create")` | structural pattern gate (FP000–FP011) |

---

## 🔍 Search & Discovery (1)

| Tool | What it does | Example prompt |
|------|--------------|----------------|
| `search` † | Search 580K+ symbols by name or keyword (FTS5, < 10 ms). `queries[]` runs up to 10 searches in parallel; `scope="extensions"` limits to custom/ISV models (filters out Microsoft code). `types` also takes `tile`, `kpi`, `cue`, `cue-group`, `aggregate-measurement`, `aggregate-dimension`, `aggregate-data-entity`, `skill`, `resource`, `form-part`, `composite-entity`, the workflow kinds (`workflow-category`, `workflow-type`, `workflow-approval`, `workflow-task`, `workflow-automated-task`, `workflow-participant-provider`, `workflow-hierarchy-provider`, `workflow-queue-provider`, `workflow-due-date-provider`), `menu` and `business-event` (the classes deriving from `BusinessEventsBase`) | *"Find classes related to sales order posting"* · *"Look up CustTable, SalesLine and PaymTerm at once"* · *"What extensions do we have on VendTable?"* |

† = bridge-first on Windows D365FO VMs

## 📊 Advanced Object Info (2)

One unified reader covers every object type via `objectType`; type-specific flags go in `options`.

| Tool | What it does | Example prompt |
|------|--------------|----------------|
| `get_object_info` † | One unified reader for every AOT type — structure, fields, methods, properties; reads up to 10 objects in one call | *"Show the structure of SalesFormLetter"* · *"Get full details of CustTable, SalesLine and CustInvoiceJour"* · *"Methods on SalesTable starting with calc"* |
| `find_references` † | Where-used analysis, xref-enriched (reference type, caller class/method). Also does **label where-used** — `targetType="label"` or an `@…` id (e.g. `@WAX2194`, `@ApplicationPlatform:AbortButtonText`) — returning every referencing object type (tables, forms, EDTs, enums, reports, menu items, …), grouped by source type. `targetType="menu"` lists the X++ code that names a menu and the menus that include it. Label uses that database does not record (`literalStr()`, attributes, report expressions, some properties) come from the symbol index and are listed apart; without the database the whole answer comes from the index. In `write-only` mode (hybrid companion) it answers from `DYNAMICSXREFDB` only, with no name-based fallback: a bare method name needs `Owner.method`, and anything the cross-reference database cannot answer is pointed to the shared server's `find_references` | *"Where is updateInventory called from?"* · *"What references label @SYS9694?"* |

`get_object_info` in detail:

- **`objectType`** — `class`, `table`, `form`, `query`, `view`, `enum`, `edt`, `report`, `data-entity`, `menu-item`, `menu` (the submenu tree with items; `{"submenusOnly": true}` for submenus alone), `service`, `map`, `config-key`, `security-policy`, `macro`, plus the extension variants (`table-extension`, `class-extension`, `form-extension`, `enum-extension`, `edt-extension`, `data-entity-extension`, `menu-extension` — a full extension name shows that one, a base menu name all of them, `name="*"` with `options={"modelName":"<model>"}` those of one model; `query-extension`, `view-extension` and `menu-item-extension` show what each extension adds or changes). `workflow` (a workflow category, type, approval, task, automated task or provider, found by name; a workflow type also lists the participant, hierarchy, queue and due date providers it can use), `tile`, `kpi`, `cue` (a cue or cue group), `aggregate` (an aggregate measurement, dimension or data entity), `skill` and `service-group` render the object's properties and lists, label texts resolved. `business-event` reads a class with `[BusinessEvents]` that extends `BusinessEventsBase`: its contract, name and description labels, module, and the contract's `[DataMember]` payload. These read the XML through the index, or the package folders when the index has no row. `menu-item` also lists the menus and menu extensions that place it, with the parent submenu; `find_references` with `targetType="menu-item"` adds the same section.
- **Batch** — for 2+ objects pass `objects: [{objectType, objectName}, …]` (max 10): one call, all lookups in parallel, per-object sections back (absorbs the former `batch_get_info`). A top-level `options` applies to every entry.
- **Objects without AOT files** — on a host that has only the database (the Azure read-only instance), forms, views, data entities, maps, queries and reports are read from the copy the index stored when it was built, and `options: {include: "xml"}` returns the whole XML of any stored object (paged), `data-entity` and `class-extension` included. The answer says it is a stored copy and when it was written; a file on the host always wins over it. Extensions are not stored. Needs a database built from metadata extracted by this version or later (see [SETUP_AZURE.md](SETUP_AZURE.md)).
- **Type-specific `options`** — `{includeRdl}` (report), `{searchControl}` (form), `{compact: false}` (class), `{mode: "hierarchy"}` (edt), `{filter}` (macro).
- **Class members** — `{members: "names"}` (optional `{prefix}`) returns a fast IntelliSense-style member-name list; `{method: "validateWrite", include: "signature"}` returns ONE method, where `include` is `signature` (exact signature, **mandatory before CoC**), `source` (full X++ body) or `both` (default). Absorbs the former `get_method`.

## 🏷️ Label Management (1)

One unified tool covers all label operations via `action` (mirrors the `get_object_info` pattern).

| Tool | What it does | Example prompt |
|------|--------------|----------------|
| `labels` | `action=search` — full-text query across 20M+ label rows, all languages; with `exact=true` (op-spec, flat or in `params`) the labels whose text *equals* a given text (case, NFC and whitespace ignored), several languages per call via `texts=[{language, text}]`, each with its other translations, custom models listed first, `maxMatches` (default 20) per text plus a per-model/label-file count of all matches, outside the search-call budget · `action=list` — page the labels of one label file (`model` + `labelFileId`), one line each; filters `idPrefix` / `comment` / `missingLanguage` in `params`; `maxResults` + `offset` paging with the total reported; with `audit=true` (in `params`, `labelFileId` optional) an audit of every label file of the model: missing translations, texts equal to en-US, empty and repeated en-US texts, labels no custom-model file refers to, and references to ids the file does not define; with `export="xliff"` (and `targetLanguage`) or `export="csv"` in `params` the label file is exported for translation, to `outputPath` or inline · `action=update` with `importFile` in `params` imports a translated `.xlf` / `.csv` back (only existing labels, never blanks a text, `dryRun=true` previews) · `action=info` — all translations of a labelId (or list label files when omitted) · `action=create` — add a label to all language files of a model · `action=update` — overwrite the text of an existing label (same arguments as create, with the corrected translations; languages you do not supply keep their text and comment) · `action=rename` — rename a label ID across .label.txt, X++ and XML · `action=create` with `externalize` in `params` (an object's XML path, or its name with `objectType`) — move the object's hard-coded strings (raw label properties, double-quoted `info`/`warning`/`error`/`checkFailed` texts) into labels, reusing a label with the same text; a dry run unless `dryRun=false` | *"Is there a label for 'payment terms'?"* · *"Which label says exactly 'Posting'?"* · *"Audit the labels of MyModel"* · *"Show translations of @SYS12345"* · *"Create label 'Priority tier' in en-US, cs, de"* · *"Fix the typo in @MyModel:PriorityTier"* · *"Rename label MyOldId to MyNewId everywhere"* |

> [!TIP]
> **Label where-used** (which objects reference a label) is not a `labels` action — use `find_references` with `targetType="label"` or an `@…` id. See Advanced Object Info above.

## 🧠 Code Intelligence (2)

| Tool | What it does | Example prompt |
|------|--------------|----------------|
| `get_knowledge` | `kind="knowledge"` — queryable X++ rulebook: the language core (data types, declarations, reserved words, operator precedence, switch/loops, attributes, intrinsic functions, date-effective tables), select grammar, CoC, SysDa, FormRun lifecycle, form patterns, SSRS contracts / RDP pre-process / UI builder, reading Excel/CSV files, parallel batch, direct SQL, AX2012→D365FO migration · `kind="error"` — compiler / runtime / BP errors explained with concrete fixes · `kind="op-spec"` — the parameter contract for one `d365fo_file` operation/objectType or one `generate_object` mode (`topic="add-index"`, `"table"`, `"scaffold:form"`, …); those two tools keep their parameters out of the wire schema, so this is where they come from · `kind="bp-moniker"` — validate an exact BP-check moniker, search monikers by scenario, or render a `_BPSuppressions.xml` `<Diagnostic>` block, backed by names extracted from a real D365FO install (never invents a moniker). `topics: ["add-index", "add-field"]` answers SEVERAL lookups in one call (max 10) — a run typically needs 4-8 contracts and used to spend a round trip on each | *"What are the rules for crossCompany selects?"* · *"How do I read an uploaded Excel file in X++?"* · *"Explain error 'object not initialized' in batch"* · *"Is BPErrorPrivilegeNotCoveredByDuty a real moniker?"* |
| `analyze_code` † | `mode="patterns"` — common patterns for a scenario · `mode="implementations"` — real implementations of a similar method · `mode="completeness"` — missing standard methods on a class · `mode="api-usage"` — how an API is initialized and called (compiler-resolved callers) | *"How are number sequences usually implemented here?"* · *"How do other classes implement validateWrite?"* · *"What standard methods is my service class missing?"* |

## 🎨 Code Generation (1)

| Tool | What it does | Example prompt |
|------|--------------|----------------|
| `generate_object` | Grounded code generation, from single-pattern skeletons to whole objects — pick a `mode` | *"Generate a SysOperation skeleton for VendRecalc"* · *"Create an audit log table with SalesId, PostedAt, PostedBy"* · *"Create a SimpleList form for MyRentalGroup by cloning CustGroup"* · *"Add find/exists methods to MyOrderTable"* · *"Generate table relations for the EDT fields on MyOrderLine"* |

`generate_object` modes:

- **`pattern`** — named X++ skeleton from a pattern enum (text only): SysOperation, CoC, event handler, business event, custom service, lookup form, `systest` (a `SysTestCase` subclass whose methods end in `this.fail(...)`, so the first run is red on purpose — six shapes via `testTargetType`: `class`, `table`, `coc`, `event-handler`, `service`, `report-dp`, because each observes the behaviour somewhere different), …
- **`scaffold`** — pattern-aware whole-object generation: `objectType=table` (EDT suggestions), `objectType=form` (**clones reference forms** via `cloneFrom` + `tableMapping`, patterns/sub-patterns preserved, optional `includeMethodStubs`), `objectType=report` (complete SSRS stack: TmpTable + Contract + DP + Controller + AxReport/RDL; `uiBuilder=true` adds a `SrsReportDataContractUIBuilder` subclass bound on the contract, and `aotQuery` / `callerTableName` / `preProcess` / `controllerType` pick the report shape).
- **`find-methods`** — static `find()`/`findRecId()`/`exists()` for a table, keyed on its primary/unique index.
- **`relation-xpp`** — a table's relations → X++ `select` + `QueryBuildRange` snippets.
- **`fields`** — a field-name list → `AxTableField` XML with auto-resolved EDTs (+ optional field group).
- **`table-relation`** — EDT-referencing fields → `AxTableRelation` XML (the inverse of `relation-xpp`).

Mode-specific parameters go in a single `params` object (flat top-level keys still accepted) and come from `get_knowledge(kind="op-spec", topic="<mode>")`; a missing required one returns the complete per-mode spec (source: `generateObjectOpSpecs.ts`).

> [!NOTE]
> `suggest_edt` was retired: EDT suggestions come from `prepare(mode="create", fieldsHint=[...])`, which returns them alongside the collision check, naming and mined property defaults in the same call. Its handler stays routable under the old name.

## 📈 Pattern Analysis (1)

| Tool | What it does | Example prompt |
|------|--------------|----------------|
| `object_patterns` | Mined + curated structure patterns: `domain="table"` for table shapes, `domain="form"` for the full form-pattern toolkit, `domain="report"` for SSRS implementation recipes, `domain="mobile-app"` for warehouse-app screens (which of the two frameworks owns the flow, then create or modify one screen) | *"What do parameter tables typically look like?"* · *"Which form pattern fits a header+lines order entity?"* · *"Validate this form XML before I create it"* · *"Repair the missing controls on MyInquiryForm"* · *"What objects does a pre-processed SSRS report need?"* · *"Add a field to a warehouse mobile app screen"* |

`object_patterns` in detail:

- **`domain="table"`** — field/index/relation patterns for table groups.
- **`domain="form"`, `action="analyze"`** — pattern advisor: pass `recommend={entityKind, fieldCount, usageIntent, tableName}` to get the right pattern + reference forms to clone; also analyzes existing forms.
- **`domain="form"`, `action="spec"`** — full pattern spec: required containers/ordering, sub-patterns, versions, lifecycle.
- **`domain="form"`, `action="validate"`** — validation FP001–FP011 against the platform's own pattern definitions (names, versions, parts, order, required property values); errors **block form writes** via `FORM_PATTERN_ENFORCE`.
- **`domain="form"`, `action="repair"`** — auto-fill a form's **missing required controls** from its declared pattern (turns the FP003 report into a fix; existing controls preserved verbatim).
- **`domain="report"`** — SSRS implementation recipes (7 patterns: SimpleList, GroupedWithTotals, HeaderDetail, PreProcess, PrintMgmtFormLetter, QueryBased, UIBuilderDialog). Unlike a form pattern there is no pattern XML to validate, so each is a *recipe*: the object roster with its base classes, the one `generate_object` scaffold call that produces it, method guidance, and the checks to run afterwards. `pattern=<id>` returns a single recipe.
- **`domain="mobile-app"`** — warehouse-app (mobile device / scanner) screen recipes. The list view leads with the decision the platform forces on you: the SAME screens are built by **two frameworks** — `ProcessGuide` (current: controller → step → page builder → data processor → navigation agent → action, every one an extension point) and the legacy `WHSWorkExecuteDisplay` hierarchy (one `displayForm()` per mode doing all of it) — and picking the wrong one is a rewrite. 7 recipes: `processguide-flow` (create a flow), `processguide-page-control` (add a control to a standard screen), `processguide-page-replace`, `processguide-step-insert`, `app-step-identity` (the step ID, icon and title the app shows), `legacy-workexecutedisplay`, `gs1-scan-input` (scanning is configuration, not a hand-written parser). Each ships copy-ready X++ that is gated by the offline BP validator in CI.

## 📝 File Operations (1)

| Tool | What it does | Example prompt |
|------|--------------|----------------|
| `d365fo_file` | The single write tool — create / modify / delete / undo AOT objects, or preview the XML without writing | *"Create the class file in my project"* · *"Add the field to the General tab of the form extension"* · *"Show me the XML for this enum without creating it"* · *"Undo that last change"* |

`d365fo_file` actions:

- **`create`** — create any of 58 AOT object types in the correct location + register in `.rnrproj` (gated by grounding token and form-pattern validation).
- **`modify`** — safe metadata edits via the C# bridge, 60 operations: add-field, add-control, remove-control, rename-control, remove-field-from-field-group, add-entry-point, add-method, replace-code, modify-property, report-design, … plus the ones the bridge has no concept of and a direct-XML writer serves: `add-`/`remove-diagnostic-suppression` on `objectType="ignore-diagnostic-list"`, `add-`/`remove-module-reference` on `objectType="model-descriptor"`, `add-`/`remove-duty` on `objectType="security-role"` / `"security-role-extension"`, `add-data-entity-permission` on `objectType="security-privilege"`, `add-`/`remove-service-operation` on `objectType="service"`, `add-`/`remove-privilege` on those and `"security-duty"` / `"security-duty-extension"`, and `add-submenu`, `remove-menu-element` (and `add-menu-item-to-menu` into a submenu) on `objectType="menu"` / `"menu-extension"`, and `move-control` / `wrap-controls` on `objectType="form"`, and `add-part` / `remove-part` (a FactBox, info part or form part in `<Parts>`) on `objectType="form"` / `"form-extension"`, and `add-query-field` on `objectType="query"` (appends a field as the last entry of one or more data sources' explicit `<Fields>` list — `dataSource` or `dataSources[]`, optional `fieldAlias`; splices the file, so every other byte is preserved), and `add-data-source`, `add-query-field` and `add-query-range` on `objectType="query-extension"` (a joined data source, a field or a range on a data source of the base query or on one the extension adds). `add-field` on `data-entity` / `data-entity-extension` takes either a mapped binding (`dataField` + `dataSource`) or, with a type (`fieldType` / `fieldBaseType` / `fieldEnumType`) and no binding, an unmapped field (`AxDataEntityViewUnmappedField<Type>`; `unmapped=true` makes it explicit; the DMF staging table needs the same column).
- **`delete`** — remove an object's XML and un-register it from every `.rnrproj` of the model that lists it (irreversible; guarded against standard-model and cross-model targets).
- **`undo`** — roll `filePath` back: git-tracked → `git checkout HEAD`, which discards ALL uncommitted changes to that file, not just the last edit; untracked → deleted only if this session created it, otherwise refused; the symbol/label index is re-synced either way.
- **`generate`** — XML preview without writing (cloud-friendly).

**Non-AOT write targets.** Two files under `src/Metadata/{Model}/` are not AOT objects and have no C# bridge path — they are written straight to XML through the same `action="modify"` gate:

| objectType | File | Operations |
|---|---|---|
| `ignore-diagnostic-list` | `{Model}/AxIgnoreDiagnosticList/{Model}_BPSuppressions.xml` | `add-diagnostic-suppression`, `remove-diagnostic-suppression` |
| `model-descriptor` | `{Package}/Descriptor/{Model}.xml` | `add-module-reference`, `remove-module-reference`, `modify-property` — and `action="create"` / `action="delete"` for the model itself, see [MODEL_LIFECYCLE.md](MODEL_LIFECYCLE.md) |

`<ModuleReferences>` is the only statement of what a model may see — xppc resolves types against the referenced packages and nothing else — so adding an entry is a mandatory step BEFORE writing code that names a type from another model; a missing one is a `classStr`/`delegateStr`/"type not found" error at compile time, not a code bug. Add is idempotent by refusal (a duplicate is reported, never written twice), the referenced package is probed on disk and a miss is warned about rather than refused, and NOTHING is created implicitly: a model with no descriptor, or a descriptor with no `<ModuleReferences>` element, is reported as such. A descriptor change needs a **full** build to take effect. Read the current list with `get_workspace_info(diagnostics=true)`.

Neither type participates in grounding: `prepare` has no mode that produces a token for a file with no base object, so gating them would make them unreachable under `GROUNDING_ENFORCE=true`. Both are still held to path containment, and only the active model's own descriptor is writable (or that of a model on the cross-model allow-list).

**Models.** `objectType="model-descriptor"` also creates and deletes whole models — `action="create"` writes the descriptor and the model folder (Id, layer and publisher defaulted and collision-checked, module references validated), `action="delete"` removes one (dry run first; refused while it holds objects or other models reference it). `get_object_info(objectType="model", name="*")` lists the models with their references, dependents and reference problems. Rename is deliberately not offered. Details: [MODEL_LIFECYCLE.md](MODEL_LIFECYCLE.md).

Two things shared by `create` and `modify`:

- **Parameters are fetched, not inlined.** Op-specific parameters go in a single `params` object (flat top-level keys still accepted) and come from `get_knowledge(kind="op-spec", topic="<operation>")` — for `action=create`, the per-objectType `properties` contract from `topic="<objectType>"`. A missing/wrong parameter returns that same complete per-op spec (error-driven guidance, source: `d365foFileOpSpecs.ts`).
- **Batching.** `operations: [{operation, …}]` (max 20) applies SEVERAL edits to the same object in ONE call — on `action=modify` and on `action=create`, where they run against the object just created under the name it ACTUALLY got. Applied in order, stopped at the first failure (the entries before it stay applied unless the call passes `atomic: true`, which restores each changed file to its bytes from before the call), and each section of the report is capped so one call cannot return a context window.

## 🔐 Security & Extensions (5)

| Tool | What it does | Example prompt |
|------|--------------|----------------|
| `security_info` | `mode="artifact"` — privilege / duty / role details + full hierarchy · `mode="coverage"` — which roles reach a form/table/menu item (Role → Duty → Privilege → Entry Point) + OLS policies. Covers security objects in code only: changes made in the client (**Security configuration** page) are stored in the database and not included | *"What does the duty VendPaymentTermsMaintain contain?"* · *"Who has access to the VendPaymTerms form?"* |
| `extension_info` † | Unified extensibility analyzer. `mode="coc"` — existing CoC wrappers of a method (**check before writing a new one**) · `mode="events"` — all `[SubscribesTo]` handlers for an event · `mode="table-merge"` — all extensions of a table (fields, indexes, methods) + effective merged schema · `mode="points"` — CoC-eligible methods, delegates, events on an object · `mode="strategy"` — best extensibility mechanism for a goal | *"Is SalesFormLetter.run already wrapped by CoC?"* · *"What subscribes to CustTable onInserted?"* · *"What fields have we added to CustTable?"* · *"What can I extend on SalesFormLetter?"* · *"How should I customize sales confirmation posting?"* |
| `validate_object_naming` | Naming conventions + symbol-index collision check. Under [extension name formats](CUSTOM_EXTENSIONS.md#extension-name-formats) it requires the format's exact name; `baseObjectType` (class/table/form/…) picks the class format. For `objectType="report"` it also warns when the AxReport name carries a companion-class suffix (DP/Contract/Controller/UIBuilder/Tmp) and hands back the full companion roster | *"Is MY_VendPaymTermsMaintain a valid name?"* · *"Is MyAgingReportDP a good name for the report itself?"* |
| `get_workspace_info` | Detected paths, model, project, server mode + **index staleness warning** — call first in every session · on UDE, once signed in, what the environment is running, how the last deploy ended and which database sync it asked for · `diagnostics: true` additionally lists the model's `<ModuleReferences>` — the packages xppc will resolve types against · `changes: true` returns the uncommitted X++ diff (`git diff HEAD`) plus per-file rollback hints instead of the configuration, and says so plainly when the workspace is not a git work tree | *"Check my workspace configuration"* · *"Review my changes"* |
| `verify_d365fo_project` | Objects exist on disk and in the `.rnrproj` | *"Verify everything we created is in the project"* |

## 🏗️ SDLC & Build (7)

**On UDE, `build_d365fo_project` also accepts `deploy: true`.** A UDE runs its code, and the tests `run_systest_class` sends there, in the environment's cloud runtime, so a change counts only once it is deployed. After a successful build, `deploy: true` deploys the package that holds the model (only that package) through Power Platform Tools for Visual Studio, the library Visual Studio deploys with, signed in with the same Dataverse sign-in as `run_systest_class` (`environment.dataverseUrl`), which on Windows is kept between sessions (`D365FO_DATAVERSE_TOKEN_CACHE`). The default is a Dev package without a database sync, about 3 minutes. With `dbSync: true` as well it is a Release package with a full sync in the environment, about 20 minutes, needed after a table, view, data entity, enum or EDT change. Without `dbSync`, a project whose `.rnrproj` has both *Deploy changes to online environment* and *Synchronize database on build* set (`DeployOnline` and `DBSyncInBuild` `True`, as Visual Studio writes them) is deployed the way Visual Studio deploys it: a Dev package with an incremental sync of the project's own objects, about 5 to 7 minutes on a test environment. Its tables, views, data entities, table extensions, security objects, menu items, forms and reports are synced; objects of the model outside the project are deployed as code but not synced. The project is the workspace's project (the one `get_workspace_info` reports) and must belong to the model being built. `dbSync: true` or `false` still decides for itself. On a development VM, where the database is local, nothing changes. Requirements: Power Platform Tools for Visual Studio and Windows PowerShell 5.1, both present on a UDE machine. The full status log is saved next to the build log, and its path is in the result. Example: *"Build and deploy, then run ContosoRentEquipmentTest"*.

`build_d365fo_project` also accepts `restartAos: true`, with the local environment root in `aosUrl` — optional on a classic AOSService VM, where it defaults to `Infrastructure.HostUrl` from `AosService\WebRoot\web.config`. After successful compilation, runtime metadata generation and requested database synchronization, it restarts the matching IIS/IIS Express AOS and checks host readiness. This is opt-in; the default `wait: true` behavior is unchanged. Collecting a completed result does not repeat the restart, and a blocked or unsuccessful restart is reported explicitly. See [Optional AOS restart](AOS_RUNTIME_RESTART.md) for requirements and limitations.

**OData actions need a full build.** xppc writes a package's OData resources to `bin\Dynamics.AX.<Package>.ODataExtends.runtime`, one entry per data entity, and the AOS reads the actions from it at startup. An incremental compile rewrites the entry of every entity it recompiles *without its actions*; a full build — like Visual Studio's — writes them. So when an incremental build would recompile an entity, entity extension or class that declares a `SysODataActionAttribute` action, or an entity's entry already lacks one, `build_d365fo_project` runs a full build instead and says why (`full build, switched from incremental`). A successful build whose entries still lack a declared action reports `⚠️ Build succeeded; OData actions missing`, and after an incremental build `restartAos` is withheld until a full build has written them.

**A changed table, EDT or enum needs a full build.** An incremental compile recompiles only the elements whose own source changed, so code that uses a changed table, EDT or enum is not checked and the build can report 0 errors where a full build fails. When a table, table extension, EDT, EDT extension, enum or enum extension of the target model changed since its last build, `build_d365fo_project` runs a full build instead and names what changed (`full build, switched from incremental`). A model that was never built is built as asked.

**Form patterns are checked after every successful build.** A pipeline build (MSBuild and Microsoft's BuildTask) compiles the whole package and rejects a form whose controls break their pattern, for example a `FieldsFieldGroups` container without `ColumnsMode` `Fill`. An incremental xppc build does not report those errors for forms it does not recompile, so `build_d365fo_project` runs the form pattern validator (the platform's own pattern definitions, the same rules as `object_patterns(domain="form", action="validate")`) over every form of the package once xppc succeeds. Errors turn the result into `❌ Compiled; form pattern errors a pipeline build rejects`, listing `AxForm/<form>: <control path>: <finding> (<rule>)`. With `FORM_PATTERN_ENFORCE=false` they are listed under `⚠️ Build succeeded; form pattern errors` and the result is not an error.

> [!IMPORTANT]
> Local-only — these tools require a Windows D365FO VM (or UDE) and are excluded from the Azure
> `read-only` mode.

| Tool | What it does | Example prompt |
|------|--------------|----------------|
| `build_d365fo_project` | MSBuild compilation with structured xppc diagnostics (severity, object, line, fix hints for the first errors). `bpCheck: true` appends the best-practice report to a GREEN build, saving the usual follow-up `run_bp_check`; advisory, never fails the build. `dbSync: true` runs the database sync (SyncEngine.exe) on a GREEN build — partial over the project's syncable objects, full-model when it has none; `dbSync: ["CustTable"]` syncs exactly those. Also advisory. `xref: true` refreshes the cross-reference database `find_references` reads with an `xppc -xrefonly` pass over the whole model after a GREEN build (slower, so opt-in; a failure only warns). Use it when that database is empty, after a platform update, or out of date. In `structuredContent`, `steps` says how each step a green build was asked for ended: `ok`, `findings`, `failed`, `notRun` or `unconfirmed`, with the reason and the log file where there is something to act on. On a green build `warnings` counts the new compiler warnings and `knownWarnings` those that an earlier green build already had. A green build returns its diagnostics and summary rather than the raw phase-timing table | *"Build the project and show the errors"* · *"Build and sync the database"* |
| `run_bp_check` | Microsoft Best Practices (xppbp.exe) analysis — `objects: [{objectType, objectName}]` checks several objects in one call (shared preamble once, findings grouped per object) | *"Run a BP check on my model"* · *"BP check the table, its extension class and the enum"* |
| `run_systest_class` | Execute SysTest unit tests via `SysTestConsole.exe`, or the versioned `SysTestConsole.<version>.exe` current platforms ship, run with `/unattended` and reported per method. Reads the red-first phase off the results rather than asking for a flag: while the scaffold's `this.fail(...)` lines are still there it reports **Red phase confirmed**, and if every method passes on a class created in this session it warns that a test passing on its first run has proven nothing about its assertion. When the runner cannot start at all, it names the assembly-binding fault behind it instead of blaming the test model. On UDE, where SysTestConsole has no local AOS to run against, it runs the tests in the environment's cloud runtime the way Visual Studio does — against the code deployed there, with `testMethod` running one method alone — after `environment.dataverseUrl` is set and you sign in once in the browser. On Windows that sign-in is kept encrypted for your user (`D365FO_DATAVERSE_TOKEN_CACHE`), so later sessions and an unattended agent renew it silently. There, `className` also takes several classes of one model, comma-separated, and sends them as one run: the environment runs one test operation at a time at about a minute each, so a model's classes one call each queue up, and one run reports a line per class plus the methods that failed | *"Run the MyServiceTest class"*, *"Run MyServiceTest, MyHelperTest and MyBatchTest"* |
| `axdb_sql` | **Optional — published only once SQL is configured.** Read-only live SQL against AxDB on the development VM, through the bridge with Windows authentication: `contract` (strict schema and rules), `status`, `schema` (physical columns, keys, defaults), `query` (one parameterized SELECT, bounded rows, run in a transaction that is always rolled back). For debugging persisted data — data is changed through the application or X++. ⚠️ Rows are sent to your AI provider; sensitive data is blocked unless you allow it. [Setup and policy](AXDB_SQL.md) | *"What did my posting class write to CUSTTRANS for USMF?"* |
| `trace_d365fo` | **Optional — published only once `trace.enabled` is true.** Measures where X++ and SQL time goes with an ETW capture on the development VM, instead of timer code or CoC wrappers: `contract`, `start` (`mode: auto` — the agent reproduces the scenario itself, e.g. through a browser extension; `mode: manual` — the user does it in the client while the capture runs), `stop`, `status`, `analyze` (runs the bridge binary in its own process: per-thread method enter/exit pairing, exclusive/inclusive time, SQL time by statement and by caller, statements repeated in loops, row fetch; never parameter values) and `delete`. Captures stop by themselves at a time and size limit. Without a folder, or without space on it, `start` lists the drives and the chosen folder is remembered. [Setup and accuracy](TRACE.md) | *"Trace the BOM calculation batch for a minute and tell me where the time goes"* |
| `tfvc` | **Optional — published only once `tfvc.enabled` is true.** Team Foundation Version Control for a local workspace on the VM: `contract`, `status` (pending and detected changes), `add`, `delete`, `undo`, `diff` (also against older versions), `history` and `view` (a file's changesets and its content at a version), `checkin` (comment required, dry run by default; links work items and resolves them to the state Visual Studio would, via the REST API) and `workitem`, plus `tfignore` (a suggested `.tfignore`, never written). Every path must be inside the active model, its descriptor, the active project folder or a configured extra folder — never the PackagesLocalDirectory root. [Setup](TFVC.md) | *"Check in my changes for work item 1234 and resolve it"* |
| `update_symbol_index` | Re-index file(s) changed **outside** this server, without a restart — `d365fo_file` create/modify already refresh the index themselves, so no follow-up call is needed after a write | *"I edited that table in Visual Studio — re-index it"* |

## ✅ Quality & Grounding (2)

| Tool | What it does | When it runs |
|------|--------------|--------------|
| `prepare` | `mode="change"` — one call before extending: signature + existing CoC wrappers + eligibility + strategy + **grounding token** · `mode="create"` — one call before creating: collision check + naming + EDT/label suggestions + property defaults + **grounding token** · `mode="test"` — one call before writing a SysTest: the target's methods worth covering with their real signatures, the test classes that already cover it, whether the model references `TestEssentials`, the ready-made scaffold call and the red-first order + **grounding token**. It also picks the test's SHAPE — class, table, `coc`, `event-handler`, `service` or `report-dp` — and reduces an extension name to the object it extends, because a CoC wrapper is transparent to a test and one that names the `_Extension` class passes with `next` never reached | automatically, before modifications / new objects / a test |
| `validate_code` | `mode="both"` — runs both checks below in ONE call and merges them; prefer it, since both are wanted before every write · `mode="references"` — proves every type/field/method/label in generated code against the index (anti-hallucination gate) · `mode="syntax"` — offline BP validator, < 50 ms: static rules (deprecated APIs, CoC correctness, select and transaction anti-patterns, C#-isms that cannot compile in X++, SSRS report wiring) plus XML property rules mined from standard models — the full roster is in [ARCHITECTURE.md § Quality gates](ARCHITECTURE.md#quality-gates--the-grounding-chain). `codeType` picks the dialect: `xpp` (default), `xml-table`, `xml-report`, `xml-any`. Instead of `code`, `objects` checks stored objects: names, `{objectType, objectName}` (needed when several objects share the name, such as a form and its menu item), file paths or `git:<ref>` | automatically, after generation |

> [!IMPORTANT]
> **Grounding enforcement:** `prepare` issues a SHA-256 provenance token (30-min TTL) **bound to the object it was issued for**. When enforcement is on (`behavior.groundingEnforce` in the config, env `GROUNDING_ENFORCE=true`):
> - extension patterns in `generate_object(mode="pattern")` and extension objectTypes in `d365fo_file(action="create"/"modify")` require a valid token for the target object, and
> - X++ source passed to `d365fo_file(action="create"/"modify")` is run through `validate_code(mode="references")` — the write is rejected while any identifier cannot be proven against the index.
>
> This ensures generated code is grounded in your actual codebase, not AI training data.

> [!WARNING]
> **Hybrid deployment note:** grounding tokens live in the issuing process's memory by default. In `write-only` mode (local companion) `prepare` is not exposed and in-memory tokens issued by the read-only/Azure instance cannot be validated locally, so `GROUNDING_ENFORCE=true` is **ignored** there (with a startup warning) — otherwise the agent would loop forever between the two servers. To enforce grounding end-to-end in a hybrid deployment, set the same `GROUNDING_SECRET` on **both** instances: tokens are then HMAC-signed and the companion validates them statelessly.

---

## Beyond tools: MCP prompts & resources

The server also publishes **8 MCP prompts** (invoked manually from the client's prompt picker — they are *not* loaded automatically, which is why the instruction file is mandatory): `xpp_system_instructions` (full workflow rules), `xpp_create_file`, `xpp_code_review`, `xpp_explain_class`, `xpp_extension_guide`, `xpp_security_guide`, `xpp_sysoperation_guide`, `xpp_data_entity_guide`.

And **5 workspace resources** (read-only JSON for clients that consume MCP resources): `workspace://context` (model/project snapshot + index freshness), `workspace://active` (most recently modified X++ object), `workspace://stats`, `workspace://files`, `workspace://recent-changes` — plus the `xpp://class/{className}` template serving X++ source.

---

## 💡 Tips

- **Describe goals, not tools.** The instruction files route requests automatically — *"add a priority field to CustTable and show it on the form"* triggers the whole chain.
- **Let the gates work.** `FORM_PATTERN_ENFORCE` (default on) rejects structurally invalid form writes, and `GROUNDING_ENFORCE` (default **off** — see [CONFIGURATION.md](CONFIGURATION.md)) rejects writes that were never grounded in a `prepare` call. Turn grounding enforcement on once your workflow reliably calls `prepare` first; that's the feature, not friction.
- **Verify after writing.** `verify_d365fo_project` confirms disk + project registration in one call.
- **Full conversations:** [USAGE_EXAMPLES.md](USAGE_EXAMPLES.md) shows five real multi-tool scenarios end to end.
